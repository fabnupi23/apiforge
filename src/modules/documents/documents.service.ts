import { createHash, randomUUID } from "node:crypto";
import type { Readable } from "node:stream";
import { detectMimeType, sanitizeFilename } from "../../lib/file-inspection.js";
import { ForbiddenError, NotFoundError, ValidationError } from "../../lib/errors.js";
import type { Logger } from "../../lib/logger.js";
import type { Prisma, PrismaClient } from "../../lib/prisma.js";
import type { FileStorage } from "../../storage/file-storage.js";
import type {
  CreateDocumentInput,
  ListDocumentsQuery,
  ShareInput,
  UpdateDocumentInput,
} from "./documents.schemas.js";

export type Access = "owner" | "editor" | "viewer";
const RANK: Record<Access, number> = { viewer: 1, editor: 2, owner: 3 };

export interface UploadedFile {
  buffer: Buffer;
  originalName: string;
}

const documentSelect = {
  id: true,
  ownerId: true,
  folderId: true,
  title: true,
  description: true,
  tags: true,
  mimeType: true,
  sizeBytes: true,
  currentVersion: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.DocumentSelect;

const versionSelect = {
  id: true,
  version: true,
  originalName: true,
  mimeType: true,
  sizeBytes: true,
  sha256: true,
  createdAt: true,
  uploadedBy: { select: { id: true, name: true } },
} as const satisfies Prisma.DocumentVersionSelect;

type DocumentRow = Prisma.DocumentGetPayload<{ select: typeof documentSelect }>;
export type DocumentView = DocumentRow & { access: Access };
export type VersionView = Prisma.DocumentVersionGetPayload<{ select: typeof versionSelect }>;

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface Download {
  version: VersionView;
  stream: Readable;
}

interface StoredFile {
  storageKey: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
}

function accessFor(
  row: { ownerId: string; shares: { role: "VIEWER" | "EDITOR" }[] },
  userId: string,
): Access | undefined {
  if (row.ownerId === userId) {
    return "owner";
  }
  const share = row.shares[0];
  if (!share) {
    return undefined;
  }
  return share.role === "EDITOR" ? "editor" : "viewer";
}

function toView(row: DocumentRow & { shares?: unknown }, access: Access): DocumentView {
  const { shares: _shares, ...document } = row;
  return { ...document, access };
}

export class DocumentService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly storage: FileStorage,
    private readonly logger: Logger,
  ) {}

  /**
   * Loads a document the user can access with at least `required` rights. Documents the user
   * cannot see at all produce 404 rather than 403, so their existence is not revealed.
   */
  private async resolve(
    userId: string,
    id: string,
    required: Access,
  ): Promise<{ document: DocumentRow; access: Access }> {
    const row = await this.prisma.document.findUnique({
      where: { id },
      select: { ...documentSelect, shares: { where: { userId }, select: { role: true } } },
    });
    const access = row ? accessFor(row, userId) : undefined;
    if (!row || !access) {
      throw new NotFoundError("Document not found");
    }
    if (RANK[access] < RANK[required]) {
      throw new ForbiddenError(`This action requires ${required} access to the document`);
    }
    return { document: toView(row, access), access };
  }

  private async assertFolderOwned(ownerId: string, folderId: string): Promise<void> {
    const folder = await this.prisma.folder.findFirst({
      where: { id: folderId, ownerId },
      select: { id: true },
    });
    if (!folder) {
      throw new NotFoundError("Folder not found");
    }
  }

  private async storeFile(file: UploadedFile): Promise<StoredFile> {
    const originalName = sanitizeFilename(file.originalName);
    const mimeType = await detectMimeType(file.buffer, originalName);
    const storageKey = randomUUID();
    await this.storage.save(storageKey, file.buffer);
    return {
      storageKey,
      originalName,
      mimeType,
      sizeBytes: file.buffer.length,
      sha256: createHash("sha256").update(file.buffer).digest("hex"),
    };
  }

  private async discard(storageKeys: string[]): Promise<void> {
    for (const key of storageKeys) {
      try {
        await this.storage.delete(key);
      } catch (error) {
        // An orphaned blob is harmless; log it for cleanup instead of failing the request.
        this.logger.warn({ err: error, storageKey: key }, "failed to delete stored file");
      }
    }
  }

  async create(
    userId: string,
    input: CreateDocumentInput,
    file: UploadedFile,
  ): Promise<DocumentView> {
    if (input.folderId) {
      await this.assertFolderOwned(userId, input.folderId);
    }
    const stored = await this.storeFile(file);
    try {
      const document = await this.prisma.document.create({
        data: {
          ownerId: userId,
          folderId: input.folderId ?? null,
          title: input.title ?? stored.originalName,
          description: input.description,
          tags: input.tags,
          mimeType: stored.mimeType,
          sizeBytes: stored.sizeBytes,
          versions: { create: { version: 1, uploadedById: userId, ...stored } },
        },
        select: documentSelect,
      });
      return toView(document, "owner");
    } catch (error) {
      await this.discard([stored.storageKey]);
      throw error;
    }
  }

  async list(userId: string, query: ListDocumentsQuery): Promise<Page<DocumentView>> {
    const visibility: Prisma.DocumentWhereInput =
      query.scope === "owned"
        ? { ownerId: userId }
        : query.scope === "shared"
          ? { shares: { some: { userId } } }
          : { OR: [{ ownerId: userId }, { shares: { some: { userId } } }] };

    const filters: Prisma.DocumentWhereInput[] = [visibility];
    if (query.folderId) filters.push({ folderId: query.folderId });
    if (query.tag) filters.push({ tags: { has: query.tag } });
    if (query.mimeType) filters.push({ mimeType: query.mimeType });
    if (query.q) {
      filters.push({
        OR: [
          { title: { contains: query.q, mode: "insensitive" } },
          { description: { contains: query.q, mode: "insensitive" } },
        ],
      });
    }
    if (query.createdFrom || query.createdTo) {
      filters.push({ createdAt: { gte: query.createdFrom, lte: query.createdTo } });
    }

    const rows = await this.prisma.document.findMany({
      where: { AND: filters },
      select: { ...documentSelect, shares: { where: { userId }, select: { role: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });

    const page = rows.slice(0, query.limit);
    return {
      items: page.map((row) => toView(row, accessFor(row, userId) ?? "viewer")),
      nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
    };
  }

  async get(userId: string, id: string): Promise<DocumentView> {
    const { document, access } = await this.resolve(userId, id, "viewer");
    return toView(document, access);
  }

  async update(userId: string, id: string, patch: UpdateDocumentInput): Promise<DocumentView> {
    const { access } = await this.resolve(userId, id, "editor");
    if (patch.folderId !== undefined) {
      if (access !== "owner") {
        throw new ForbiddenError("Only the owner can move a document between folders");
      }
      if (patch.folderId !== null) {
        await this.assertFolderOwned(userId, patch.folderId);
      }
    }
    const document = await this.prisma.document.update({
      where: { id },
      data: patch,
      select: documentSelect,
    });
    return toView(document, access);
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.resolve(userId, id, "owner");
    const versions = await this.prisma.documentVersion.findMany({
      where: { documentId: id },
      select: { storageKey: true },
    });
    await this.prisma.document.delete({ where: { id } });
    await this.discard(versions.map((version) => version.storageKey));
  }

  async addVersion(userId: string, id: string, file: UploadedFile): Promise<VersionView> {
    await this.resolve(userId, id, "editor");
    const stored = await this.storeFile(file);
    try {
      // The UPDATE takes a row lock, so concurrent uploads get distinct version numbers.
      return await this.prisma.$transaction(async (tx) => {
        const document = await tx.document.update({
          where: { id },
          data: {
            currentVersion: { increment: 1 },
            mimeType: stored.mimeType,
            sizeBytes: stored.sizeBytes,
          },
          select: { currentVersion: true },
        });
        return tx.documentVersion.create({
          data: {
            documentId: id,
            version: document.currentVersion,
            uploadedById: userId,
            ...stored,
          },
          select: versionSelect,
        });
      });
    } catch (error) {
      await this.discard([stored.storageKey]);
      throw error;
    }
  }

  async listVersions(userId: string, id: string): Promise<VersionView[]> {
    await this.resolve(userId, id, "viewer");
    return this.prisma.documentVersion.findMany({
      where: { documentId: id },
      select: versionSelect,
      orderBy: { version: "desc" },
    });
  }

  async openDownload(userId: string, id: string, version?: number): Promise<Download> {
    const { document } = await this.resolve(userId, id, "viewer");
    const row = await this.prisma.documentVersion.findUnique({
      where: {
        documentId_version: { documentId: id, version: version ?? document.currentVersion },
      },
      select: { ...versionSelect, storageKey: true },
    });
    if (!row) {
      throw new NotFoundError("Version not found");
    }
    const { storageKey, ...meta } = row;
    return { version: meta, stream: this.storage.read(storageKey) };
  }

  async listShares(userId: string, id: string) {
    await this.resolve(userId, id, "owner");
    const shares = await this.prisma.documentShare.findMany({
      where: { documentId: id },
      select: {
        role: true,
        createdAt: true,
        user: { select: { id: true, email: true, name: true } },
      },
      orderBy: { createdAt: "asc" },
    });
    return shares.map((share) => ({
      user: share.user,
      role: share.role === "EDITOR" ? "editor" : "viewer",
      createdAt: share.createdAt,
    }));
  }

  async share(userId: string, id: string, input: ShareInput) {
    await this.resolve(userId, id, "owner");
    const target = await this.prisma.user.findUnique({
      where: { email: input.email },
      select: { id: true, email: true, name: true },
    });
    if (!target) {
      throw new NotFoundError("User not found");
    }
    if (target.id === userId) {
      throw new ValidationError("You cannot share a document with yourself");
    }
    const role = input.role === "editor" ? "EDITOR" : "VIEWER";
    const share = await this.prisma.documentShare.upsert({
      where: { documentId_userId: { documentId: id, userId: target.id } },
      create: { documentId: id, userId: target.id, role },
      update: { role },
      select: { createdAt: true },
    });
    return { user: target, role: input.role, createdAt: share.createdAt };
  }

  async revokeShare(userId: string, id: string, targetUserId: string): Promise<void> {
    await this.resolve(userId, id, "owner");
    const { count } = await this.prisma.documentShare.deleteMany({
      where: { documentId: id, userId: targetUserId },
    });
    if (count === 0) {
      throw new NotFoundError("Share not found");
    }
  }
}
