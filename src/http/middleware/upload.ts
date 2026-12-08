import type { Request, RequestHandler } from "express";
import multer from "multer";
import { ValidationError } from "../../lib/errors.js";
import type { UploadedFile } from "../../modules/documents/documents.service.js";

/**
 * Accepts exactly one file in the `file` field. The file is buffered in memory (bounded by
 * `maxBytes`) so its content can be inspected before anything is written to storage.
 */
export function singleFileUpload(maxBytes: number): RequestHandler {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes, files: 1, fields: 10, fieldSize: 16 * 1024, parts: 12 },
  }).single("file");
}

/**
 * Busboy decodes multipart filenames as latin1, but browsers and HTTP clients send raw UTF-8.
 * Re-decode when the bytes form valid UTF-8, otherwise keep the latin1 interpretation.
 */
export function decodeFilename(name: string): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(name, "latin1"));
  } catch {
    return name;
  }
}

export function uploadedFile(req: Request): UploadedFile {
  if (!req.file) {
    throw new ValidationError("A file is required in the multipart field 'file'");
  }
  return { buffer: req.file.buffer, originalName: decodeFilename(req.file.originalname) };
}
