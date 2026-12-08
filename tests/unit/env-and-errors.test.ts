import multer from "multer";
import { describe, expect, it } from "vitest";
import { loadEnv } from "../../src/config/env.js";
import { NotFoundError } from "../../src/lib/errors.js";
import { toErrorBody } from "../../src/http/middleware/error-handler.js";
import { decodeFilename } from "../../src/http/middleware/upload.js";
import { LocalFileStorage } from "../../src/storage/local-storage.js";

const base = {
  DATABASE_URL: "postgresql://user:pass@localhost:5432/db",
  JWT_SECRET: "x".repeat(32),
};

describe("loadEnv", () => {
  it("applies defaults and parses CORS origins", () => {
    const env = loadEnv({ ...base, CORS_ORIGINS: "https://a.example, https://b.example ," });
    expect(env.PORT).toBe(3000);
    expect(env.MAX_UPLOAD_BYTES).toBe(10 * 1024 * 1024);
    expect(env.CORS_ORIGINS).toEqual(["https://a.example", "https://b.example"]);
  });

  it("rejects weak secrets and non-PostgreSQL URLs without echoing values", () => {
    expect(() => loadEnv({ ...base, JWT_SECRET: "short-secret" })).toThrow(/JWT_SECRET/);
    try {
      loadEnv({ ...base, DATABASE_URL: "mysql://root:hunter2@db/x" });
      expect.unreachable();
    } catch (error) {
      expect(String(error)).toMatch(/DATABASE_URL/);
      expect(String(error)).not.toMatch(/hunter2/);
    }
  });
});

describe("toErrorBody", () => {
  it("maps application errors", () => {
    expect(toErrorBody(new NotFoundError("Gone"))).toEqual({
      status: 404,
      code: "not_found",
      message: "Gone",
    });
  });

  it("maps upload limit errors", () => {
    expect(toErrorBody(new multer.MulterError("LIMIT_FILE_SIZE")).status).toBe(413);
    expect(toErrorBody(new multer.MulterError("LIMIT_UNEXPECTED_FILE")).status).toBe(400);
    expect(toErrorBody(Object.assign(new Error("x"), { storageErrors: [] })).status).toBe(400);
    expect(toErrorBody(Object.assign(new Error("x"), { type: "entity.too.large" })).status).toBe(
      413,
    );
  });

  it("hides the details of unexpected errors", () => {
    const body = toErrorBody(new Error("connection string postgres://secret@db"));
    expect(body).toEqual({ status: 500, code: "internal_error", message: "Internal server error" });
  });
});

describe("LocalFileStorage", () => {
  it("rejects keys that could escape the storage root", () => {
    const storage = new LocalFileStorage("./unused");
    expect(() => storage.read("../../etc/passwd")).toThrow(/Invalid storage key/);
  });
});

describe("decodeFilename", () => {
  it("recovers UTF-8 names that the multipart parser decoded as latin1", () => {
    const mangled = Buffer.from("año.pdf", "utf8").toString("latin1");
    expect(decodeFilename(mangled)).toBe("año.pdf");
  });

  it("keeps names that are not valid UTF-8", () => {
    expect(decodeFilename("café.txt")).toBe("café.txt");
  });
});
