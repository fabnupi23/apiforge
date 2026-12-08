import "dotenv/config";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Express } from "express";
import request from "supertest";
import { createApp } from "../../src/app.js";
import { type Env, loadEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/lib/logger.js";
import { createPrismaClient, type PrismaClient } from "../../src/lib/prisma.js";
import { LocalFileStorage } from "../../src/storage/local-storage.js";

export const PASSWORD = "correct-horse-battery-staple";
export const TEST_JWT_SECRET = "test-only-jwt-secret-with-enough-entropy-0123456789";

export interface TestContext {
  app: Express;
  prisma: PrismaClient;
  env: Env;
  storageDir: string;
  reset(): Promise<void>;
  close(): Promise<void>;
}

export async function createTestContext(
  overrides: Record<string, string> = {},
): Promise<TestContext> {
  const storageDir = await mkdtemp(path.join(tmpdir(), "apiforge-test-"));
  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    JWT_SECRET: TEST_JWT_SECRET,
    STORAGE_DIR: storageDir,
    LOG_LEVEL: "silent",
    MAX_UPLOAD_BYTES: String(64 * 1024),
    AUTH_RATE_LIMIT: "1000",
    ...overrides,
  });
  const prisma = createPrismaClient(env.DATABASE_URL);
  const app = createApp({
    env,
    prisma,
    storage: new LocalFileStorage(storageDir),
    logger: createLogger(env.LOG_LEVEL),
  });
  return {
    app,
    prisma,
    env,
    storageDir,
    async reset() {
      await prisma.$executeRawUnsafe(
        "TRUNCATE users, folders, documents, document_versions, document_shares CASCADE",
      );
      for (const entry of await readdir(storageDir)) {
        await rm(path.join(storageDir, entry), { recursive: true, force: true });
      }
    },
    async close() {
      await prisma.$disconnect();
      await rm(storageDir, { recursive: true, force: true });
    },
  };
}

export interface Account {
  id: string;
  email: string;
  token: string;
}

export async function signUp(app: Express, email: string, name = "Test User"): Promise<Account> {
  const registered = await request(app)
    .post("/api/v1/auth/register")
    .send({ email, password: PASSWORD, name })
    .expect(201);
  const login = await request(app)
    .post("/api/v1/auth/login")
    .send({ email, password: PASSWORD })
    .expect(200);
  return {
    id: (registered.body as { id: string }).id,
    email,
    token: (login.body as { accessToken: string }).accessToken,
  };
}

export const bearer = (account: Account) => ({ Authorization: `Bearer ${account.token}` });

export const fixtures = {
  pdf: Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< >>\n%%EOF\n"),
  png: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "base64",
  ),
  exe: Buffer.concat([Buffer.from("MZ"), Buffer.alloc(256, 0x90)]),
  text: Buffer.from("quarterly report\nrevenue,100\n", "utf8"),
};
