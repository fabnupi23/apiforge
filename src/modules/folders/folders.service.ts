import { ConflictError, NotFoundError } from "../../lib/errors.js";
import type { PrismaClient } from "../../lib/prisma.js";

export interface FolderView {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: Date;
}

const folderSelect = { id: true, name: true, parentId: true, createdAt: true } as const;

/** Folders are private to their owner; other users always get 404. */
export class FolderService {
  constructor(private readonly prisma: PrismaClient) {}

  async get(ownerId: string, id: string): Promise<FolderView> {
    const folder = await this.prisma.folder.findFirst({
      where: { id, ownerId },
      select: folderSelect,
    });
    if (!folder) {
      throw new NotFoundError("Folder not found");
    }
    return folder;
  }

  async list(ownerId: string, parentId: string | null): Promise<FolderView[]> {
    if (parentId) {
      await this.get(ownerId, parentId);
    }
    return this.prisma.folder.findMany({
      where: { ownerId, parentId },
      select: folderSelect,
      orderBy: { name: "asc" },
    });
  }

  async create(ownerId: string, name: string, parentId: string | null): Promise<FolderView> {
    if (parentId) {
      await this.get(ownerId, parentId);
    }
    await this.assertNameAvailable(ownerId, parentId, name);
    return this.prisma.folder.create({
      data: { ownerId, name, parentId },
      select: folderSelect,
    });
  }

  async rename(ownerId: string, id: string, name: string): Promise<FolderView> {
    const folder = await this.get(ownerId, id);
    if (folder.name !== name) {
      await this.assertNameAvailable(ownerId, folder.parentId, name);
    }
    return this.prisma.folder.update({ where: { id }, data: { name }, select: folderSelect });
  }

  /** Only empty folders can be deleted, so nothing is ever removed implicitly. */
  async delete(ownerId: string, id: string): Promise<void> {
    await this.get(ownerId, id);
    const [children, documents] = await Promise.all([
      this.prisma.folder.count({ where: { parentId: id } }),
      this.prisma.document.count({ where: { folderId: id } }),
    ]);
    if (children > 0 || documents > 0) {
      throw new ConflictError("Folder is not empty");
    }
    await this.prisma.folder.delete({ where: { id } });
  }

  private async assertNameAvailable(
    ownerId: string,
    parentId: string | null,
    name: string,
  ): Promise<void> {
    const clash = await this.prisma.folder.findFirst({
      where: { ownerId, parentId, name: { equals: name, mode: "insensitive" } },
      select: { id: true },
    });
    if (clash) {
      throw new ConflictError("A folder with this name already exists here");
    }
  }
}
