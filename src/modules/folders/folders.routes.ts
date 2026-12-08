import { Router } from "express";
import { z } from "zod";
import { currentUser } from "../../http/middleware/authenticate.js";
import { idParamsSchema, uuidSchema } from "../../lib/schemas.js";
import { parse } from "../../lib/validation.js";
import type { FolderService } from "./folders.service.js";

const folderName = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((value) => !/[\\/]/.test(value), "must not contain slashes");

export const createFolderSchema = z.object({
  name: folderName,
  parentId: uuidSchema.nullish(),
});
export const renameFolderSchema = z.object({ name: folderName });
const listQuerySchema = z.object({ parentId: uuidSchema.optional() });

export function foldersRouter(folders: FolderService): Router {
  const router = Router();

  router.get("/", async (req, res) => {
    const { parentId } = parse(listQuerySchema, req.query);
    res.json({ items: await folders.list(currentUser(req).id, parentId ?? null) });
  });

  router.post("/", async (req, res) => {
    const body = parse(createFolderSchema, req.body);
    const folder = await folders.create(currentUser(req).id, body.name, body.parentId ?? null);
    res.status(201).json(folder);
  });

  router.get("/:id", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    res.json(await folders.get(currentUser(req).id, id));
  });

  router.patch("/:id", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const { name } = parse(renameFolderSchema, req.body);
    res.json(await folders.rename(currentUser(req).id, id, name));
  });

  router.delete("/:id", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    await folders.delete(currentUser(req).id, id);
    res.status(204).end();
  });

  return router;
}
