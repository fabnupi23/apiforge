import { pipeline } from "node:stream/promises";
import { Router, type Response } from "express";
import { currentUser } from "../../http/middleware/authenticate.js";
import { singleFileUpload, uploadedFile } from "../../http/middleware/upload.js";
import { idParamsSchema } from "../../lib/schemas.js";
import { parse } from "../../lib/validation.js";
import {
  createDocumentSchema,
  listDocumentsSchema,
  shareParamsSchema,
  shareSchema,
  updateDocumentSchema,
  versionQuerySchema,
} from "./documents.schemas.js";
import type { DocumentService, VersionView } from "./documents.service.js";

function contentDisposition(filename: string): string {
  const asciiFallback = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

function setDownloadHeaders(res: Response, version: VersionView): void {
  res.set({
    "Content-Type": version.mimeType,
    "Content-Length": String(version.sizeBytes),
    "Content-Disposition": contentDisposition(version.originalName),
    ETag: `"${version.sha256}"`,
    "Cache-Control": "private, no-cache",
    // Downloaded content must never be rendered in the API's origin.
    "Content-Security-Policy": "default-src 'none'; sandbox",
  });
}

export function documentsRouter(documents: DocumentService, maxUploadBytes: number): Router {
  const router = Router();
  const upload = singleFileUpload(maxUploadBytes);

  router.get("/", async (req, res) => {
    const query = parse(listDocumentsSchema, req.query);
    res.json(await documents.list(currentUser(req).id, query));
  });

  router.post("/", upload, async (req, res) => {
    const file = uploadedFile(req);
    const input = parse(createDocumentSchema, req.body);
    const document = await documents.create(currentUser(req).id, input, file);
    res.status(201).location(`${req.baseUrl}/${document.id}`).json(document);
  });

  router.get("/:id", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    res.json(await documents.get(currentUser(req).id, id));
  });

  router.patch("/:id", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const patch = parse(updateDocumentSchema, req.body);
    res.json(await documents.update(currentUser(req).id, id, patch));
  });

  router.delete("/:id", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    await documents.remove(currentUser(req).id, id);
    res.status(204).end();
  });

  router.get("/:id/versions", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    res.json({ items: await documents.listVersions(currentUser(req).id, id) });
  });

  router.post("/:id/versions", upload, async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const file = uploadedFile(req);
    res.status(201).json(await documents.addVersion(currentUser(req).id, id, file));
  });

  router.get("/:id/download", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const { version } = parse(versionQuerySchema, req.query);
    const download = await documents.openDownload(currentUser(req).id, id, version);
    setDownloadHeaders(res, download.version);
    await pipeline(download.stream, res);
  });

  router.get("/:id/shares", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    res.json({ items: await documents.listShares(currentUser(req).id, id) });
  });

  router.put("/:id/shares", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const input = parse(shareSchema, req.body);
    res.json(await documents.share(currentUser(req).id, id, input));
  });

  router.delete("/:id/shares/:userId", async (req, res) => {
    const { id, userId } = parse(shareParamsSchema, req.params);
    await documents.revokeShare(currentUser(req).id, id, userId);
    res.status(204).end();
  });

  return router;
}
