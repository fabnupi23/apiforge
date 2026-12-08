import { z } from "zod";
import { emailSchema } from "../auth/auth.schemas.js";
import { uuidSchema } from "../../lib/schemas.js";

const tag = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9_-]{0,31}$/, "tags are 1-32 chars: letters, digits, '-' or '_'");

/** Multipart fields arrive as strings: tags are comma-separated. */
const tagsField = z
  .string()
  .max(1000)
  .transform((value) =>
    value
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
  )
  .pipe(z.array(tag).max(20))
  .transform((tags) => [...new Set(tags)]);

export const createDocumentSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(2000).default(""),
  tags: tagsField.default([]),
  folderId: uuidSchema.optional(),
});

export const updateDocumentSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(2000).optional(),
    tags: z
      .array(tag)
      .max(20)
      .transform((tags) => [...new Set(tags)])
      .optional(),
    folderId: uuidSchema.nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "provide at least one field to update");

export const listDocumentsSchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: uuidSchema.optional(),
    scope: z.enum(["all", "owned", "shared"]).default("all"),
    folderId: uuidSchema.optional(),
    tag: tag.optional(),
    mimeType: z.string().max(127).optional(),
    q: z.string().trim().min(1).max(200).optional(),
    createdFrom: z.coerce.date().optional(),
    createdTo: z.coerce.date().optional(),
  })
  .refine(
    (value) => !value.createdFrom || !value.createdTo || value.createdFrom <= value.createdTo,
    { message: "createdFrom must not be after createdTo", path: ["createdFrom"] },
  );

export const versionQuerySchema = z.object({
  version: z.coerce.number().int().min(1).optional(),
});

export const shareSchema = z.object({
  email: emailSchema,
  role: z.enum(["viewer", "editor"]),
});

export const shareParamsSchema = z.object({ id: uuidSchema, userId: uuidSchema });

export type CreateDocumentInput = z.infer<typeof createDocumentSchema>;
export type UpdateDocumentInput = z.infer<typeof updateDocumentSchema>;
export type ListDocumentsQuery = z.infer<typeof listDocumentsSchema>;
export type ShareInput = z.infer<typeof shareSchema>;
