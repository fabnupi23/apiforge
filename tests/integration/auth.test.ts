import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  PASSWORD,
  TEST_JWT_SECRET,
  type TestContext,
  bearer,
  createTestContext,
  signUp,
} from "../support/context.js";

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
});
afterAll(async () => {
  await ctx.close();
});

describe("registration", () => {
  it("creates an account without exposing the password hash", async () => {
    const response = await request(ctx.app)
      .post("/api/v1/auth/register")
      .send({ email: "Ada@Example.com", password: PASSWORD, name: "Ada" })
      .expect(201);
    expect(response.body).toMatchObject({ email: "ada@example.com", name: "Ada" });
    expect(JSON.stringify(response.body)).not.toMatch(/hash|argon/i);
    const stored = await ctx.prisma.user.findUniqueOrThrow({ where: { email: "ada@example.com" } });
    expect(stored.passwordHash).toMatch(/^\$argon2id\$/);
  });

  it("rejects duplicate emails case-insensitively", async () => {
    await signUp(ctx.app, "dup@example.com");
    const response = await request(ctx.app)
      .post("/api/v1/auth/register")
      .send({ email: "DUP@example.com", password: PASSWORD, name: "Dup" })
      .expect(409);
    expect(response.body.error.code).toBe("conflict");
  });

  it.each([
    [{ email: "not-an-email", password: PASSWORD, name: "X" }, "email"],
    [{ email: "a@example.com", password: "short", name: "X" }, "password"],
    [{ email: "a@example.com", password: "aaaaaaaaaaaaaaaa", name: "X" }, "password"],
    [{ email: "a@example.com", password: PASSWORD, name: "" }, "name"],
  ])("validates input %#", async (body, field) => {
    const response = await request(ctx.app).post("/api/v1/auth/register").send(body).expect(400);
    expect(response.body.error.code).toBe("validation_error");
    expect(response.body.error.details.map((d: { path: string }) => d.path)).toContain(field);
  });
});

describe("login", () => {
  it("issues a bearer token that is not cached", async () => {
    await signUp(ctx.app, "bob@example.com");
    const response = await request(ctx.app)
      .post("/api/v1/auth/login")
      .send({ email: "bob@example.com", password: PASSWORD })
      .expect(200);
    expect(response.body).toMatchObject({ tokenType: "Bearer", expiresIn: 3600 });
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("returns the same error for a wrong password and an unknown email", async () => {
    await signUp(ctx.app, "carol@example.com");
    const wrong = await request(ctx.app)
      .post("/api/v1/auth/login")
      .send({ email: "carol@example.com", password: "wrong-password-123" })
      .expect(401);
    const unknown = await request(ctx.app)
      .post("/api/v1/auth/login")
      .send({ email: "nobody@example.com", password: "wrong-password-123" })
      .expect(401);
    expect(wrong.body.error.message).toBe("Invalid email or password");
    expect(unknown.body.error.message).toBe(wrong.body.error.message);
  });
});

describe("authenticated requests", () => {
  it("returns the current user", async () => {
    const account = await signUp(ctx.app, "dan@example.com", "Dan");
    const response = await request(ctx.app).get("/api/v1/auth/me").set(bearer(account)).expect(200);
    expect(response.body).toMatchObject({ id: account.id, email: "dan@example.com", name: "Dan" });
  });

  it.each([
    ["missing header", {}],
    ["wrong scheme", { Authorization: "Basic abc" }],
    ["garbage token", { Authorization: "Bearer not-a-jwt" }],
  ])("rejects %s", async (_label, headers) => {
    const response = await request(ctx.app).get("/api/v1/auth/me").set(headers).expect(401);
    expect(response.body.error.code).toBe("unauthorized");
  });

  it("rejects forged, expired and wrong-audience tokens", async () => {
    const account = await signUp(ctx.app, "eve@example.com");
    const sign = (secret: string, options: jwt.SignOptions) =>
      jwt.sign({}, secret, {
        subject: account.id,
        issuer: "apiforge",
        audience: "apiforge-api",
        ...options,
      });
    const forged = sign("another-secret-that-is-long-enough-to-pass-0000", {});
    const wrongAudience = sign(TEST_JWT_SECRET, { audience: "other-api" });
    const expired = sign(TEST_JWT_SECRET, { expiresIn: -10 });
    const none = jwt.sign({ sub: account.id }, "", { algorithm: "none" });

    for (const token of [forged, wrongAudience, none]) {
      await request(ctx.app)
        .get("/api/v1/auth/me")
        .set({ Authorization: `Bearer ${token}` })
        .expect(401);
    }
    const response = await request(ctx.app)
      .get("/api/v1/auth/me")
      .set({ Authorization: `Bearer ${expired}` })
      .expect(401);
    expect(response.body.error.message).toBe("Token has expired");
  });

  it("rejects tokens of deleted users", async () => {
    const account = await signUp(ctx.app, "gone@example.com");
    await ctx.prisma.user.delete({ where: { id: account.id } });
    await request(ctx.app).get("/api/v1/auth/me").set(bearer(account)).expect(401);
  });
});

describe("rate limiting", () => {
  it("throttles repeated login attempts", async () => {
    const limited = await createTestContext({ AUTH_RATE_LIMIT: "3" });
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await request(limited.app)
          .post("/api/v1/auth/login")
          .send({ email: "x@example.com", password: "wrong-password-1" })
          .expect(401);
      }
      const response = await request(limited.app)
        .post("/api/v1/auth/login")
        .send({ email: "x@example.com", password: "wrong-password-1" })
        .expect(429);
      expect(response.body.error.code).toBe("rate_limited");
      expect(response.headers).toHaveProperty("ratelimit-policy");
    } finally {
      await limited.close();
    }
  });
});
