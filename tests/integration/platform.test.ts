import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { createLogger } from "../../src/lib/logger.js";
import type { PrismaClient } from "../../src/lib/prisma.js";
import { LocalFileStorage } from "../../src/storage/local-storage.js";
import { type TestContext, createTestContext } from "../support/context.js";

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestContext({ CORS_ORIGINS: "https://app.example" });
});
afterAll(async () => {
  await ctx.close();
});

describe("platform", () => {
  it("reports health with security headers and a request id", async () => {
    const response = await request(ctx.app).get("/health").expect(200);
    expect(response.body).toEqual({ status: "ok", database: "ok", version: "1.0.0" });
    expect(response.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["x-powered-by"]).toBeUndefined();
  });

  it("propagates well-formed request ids only", async () => {
    const kept = await request(ctx.app).get("/health").set("X-Request-ID", "trace-123");
    expect(kept.headers["x-request-id"]).toBe("trace-123");
    const replaced = await request(ctx.app)
      .get("/health")
      .set("X-Request-ID", "bad id\twith spaces");
    expect(replaced.headers["x-request-id"]).not.toBe("bad id\twith spaces");
  });

  it("reports 503 when the database is unreachable", async () => {
    const brokenPrisma = {
      $queryRaw: () => Promise.reject(new Error("connect ECONNREFUSED")),
    } as unknown as PrismaClient;
    const app = createApp({
      env: ctx.env,
      prisma: brokenPrisma,
      storage: new LocalFileStorage(ctx.storageDir),
      logger: createLogger("silent"),
    });
    const response = await request(app).get("/health").expect(503);
    expect(response.body.database).toBe("unavailable");
    expect(response.text).not.toContain("ECONNREFUSED");
  });

  it("returns JSON errors for unknown routes and malformed bodies", async () => {
    const missing = await request(ctx.app).get("/api/v1/nope").expect(404);
    expect(missing.body.error).toMatchObject({ code: "not_found" });
    expect(missing.body.error.requestId).toBeTruthy();

    const malformed = await request(ctx.app)
      .post("/api/v1/auth/login")
      .set("Content-Type", "application/json")
      .send("{not json")
      .expect(400);
    expect(malformed.body.error.code).toBe("invalid_json");
  });

  it("applies the CORS allow-list", async () => {
    const allowed = await request(ctx.app).get("/health").set("Origin", "https://app.example");
    expect(allowed.headers["access-control-allow-origin"]).toBe("https://app.example");
    const denied = await request(ctx.app).get("/health").set("Origin", "https://evil.example");
    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("serves the OpenAPI document and Swagger UI", async () => {
    const spec = await request(ctx.app).get("/openapi.json").expect(200);
    expect(spec.body.openapi).toBe("3.1.0");
    expect(Object.keys(spec.body.paths)).toContain("/api/v1/documents/{id}/download");
    expect(spec.body.components.schemas.Register.properties.password.minLength).toBe(12);
    const ui = await request(ctx.app).get("/docs/").expect(200);
    expect(ui.text).toContain("swagger-ui");
  });
});
