import { describe, expect, it } from "vitest";
import { detectMimeType, sanitizeFilename } from "../../src/lib/file-inspection.js";
import { UnsupportedMediaTypeError, ValidationError } from "../../src/lib/errors.js";
import { fixtures } from "../support/context.js";

describe("detectMimeType", () => {
  it("identifies binary formats from their content", async () => {
    await expect(detectMimeType(fixtures.pdf, "report.pdf")).resolves.toBe("application/pdf");
    await expect(detectMimeType(fixtures.png, "logo.PNG")).resolves.toBe("image/png");
  });

  it("rejects an extension that does not match the content", async () => {
    await expect(detectMimeType(fixtures.png, "invoice.pdf")).rejects.toThrow(
      /does not match its content/,
    );
  });

  it("rejects disallowed binary types even when renamed", async () => {
    await expect(detectMimeType(fixtures.exe, "notes.txt")).rejects.toBeInstanceOf(
      UnsupportedMediaTypeError,
    );
  });

  it("accepts UTF-8 text only for text extensions", async () => {
    await expect(detectMimeType(fixtures.text, "data.csv")).resolves.toBe("text/csv");
    await expect(detectMimeType(fixtures.text, "readme.md")).resolves.toBe("text/markdown");
    await expect(detectMimeType(fixtures.text, "script.sh")).rejects.toBeInstanceOf(
      UnsupportedMediaTypeError,
    );
  });

  it("rejects binary garbage and invalid UTF-8 posing as text", async () => {
    await expect(detectMimeType(Buffer.from([0x61, 0x00, 0x62]), "a.txt")).rejects.toThrow();
    await expect(detectMimeType(Buffer.from([0xc3, 0x28]), "a.txt")).rejects.toThrow();
  });

  it("rejects empty files", async () => {
    await expect(detectMimeType(Buffer.alloc(0), "empty.txt")).rejects.toBeInstanceOf(
      ValidationError,
    );
  });
});

describe("sanitizeFilename", () => {
  it.each([
    ["../../etc/passwd", "passwd"],
    ["C:\\Users\\me\\report.pdf", "report.pdf"],
    ["inv<oice>?.pdf", "inv_oice__.pdf"],
    ["\u0000evil\u202e.txt", "evil.txt"],
    ["...hidden", "hidden"],
    ["", "file"],
    ["Informe año 2026.pdf", "Informe año 2026.pdf"],
  ])("sanitizes %j to %j", (input, expected) => {
    expect(sanitizeFilename(input)).toBe(expected);
  });

  it("truncates very long names", () => {
    expect(sanitizeFilename(`${"a".repeat(400)}.txt`)).toHaveLength(255);
  });
});
