import path from "node:path";
import { fileTypeFromBuffer } from "file-type";
import { UnsupportedMediaTypeError, ValidationError } from "./errors.js";

/** Binary formats, identified by their magic bytes, with the extensions allowed for each. */
const BINARY_TYPES: ReadonlyMap<string, readonly string[]> = new Map([
  ["application/pdf", [".pdf"]],
  ["image/png", [".png"]],
  ["image/jpeg", [".jpg", ".jpeg"]],
  ["image/webp", [".webp"]],
  ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", [".docx"]],
  ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", [".xlsx"]],
]);

/** Plain-text formats have no magic bytes: accepted only when the content is valid UTF-8. */
const TEXT_TYPES: ReadonlyMap<string, string> = new Map([
  [".txt", "text/plain"],
  [".csv", "text/csv"],
  [".md", "text/markdown"],
]);

export const ALLOWED_EXTENSIONS = [...BINARY_TYPES.values()].flat().concat([...TEXT_TYPES.keys()]);

function isUtf8Text(content: Buffer): boolean {
  if (content.includes(0)) {
    return false;
  }
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(content);
    return true;
  } catch {
    return false;
  }
}

/**
 * Determines the real MIME type from the file content. The client-supplied Content-Type is
 * ignored, and the extension must agree with the detected type.
 */
export async function detectMimeType(content: Buffer, originalName: string): Promise<string> {
  if (content.length === 0) {
    throw new ValidationError("The uploaded file is empty");
  }
  const extension = path.extname(originalName).toLowerCase();
  const detected = await fileTypeFromBuffer(content);

  if (detected) {
    const extensions = BINARY_TYPES.get(detected.mime);
    if (!extensions) {
      throw new UnsupportedMediaTypeError(`File type ${detected.mime} is not allowed`);
    }
    if (!extensions.includes(extension)) {
      throw new UnsupportedMediaTypeError(
        `File extension "${extension || "(none)"}" does not match its content (${detected.mime})`,
      );
    }
    return detected.mime;
  }

  const textType = TEXT_TYPES.get(extension);
  if (textType && isUtf8Text(content)) {
    return textType;
  }
  throw new UnsupportedMediaTypeError(
    `File type is not allowed. Allowed extensions: ${ALLOWED_EXTENSIONS.join(", ")}`,
  );
}

/** Reduces a client-supplied filename to a safe display name (never used as a storage path). */
export function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const cleaned = base
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/[<>:"|?*]/g, "_")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 255);
  return cleaned || "file";
}
