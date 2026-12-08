import { createHash } from "node:crypto";
import { readdir } from "node:fs/promises";
import path from "node:path";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type Account,
  type TestContext,
  bearer,
  createTestContext,
  fixtures,
  signUp,
} from "../support/context.js";

let ctx: TestContext;
let owner: Account;
let other: Account;

beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  owner = await signUp(ctx.app, "owner@example.com", "Owner");
  other = await signUp(ctx.app, "other@example.com", "Other");
});
afterAll(async () => {
  await ctx.close();
});

interface DocumentBody {
  id: string;
  title: string;
  tags: string[];
  access: string;
  currentVersion: number;
  mimeType: string;
}

function upload(
  account: Account,
  file: Buffer = fixtures.pdf,
  filename = "report.pdf",
  fields: Record<string, string> = {},
) {
  let req = request(ctx.app).post("/api/v1/documents").set(bearer(account));
  for (const [key, value] of Object.entries(fields)) {
    req = req.field(key, value);
  }
  return req.attach("file", file, filename);
}

async function uploadOk(
  account: Account,
  fields: Record<string, string> = {},
  filename = "report.pdf",
) {
  const response = await upload(account, fixtures.pdf, filename, fields).expect(201);
  return response.body as DocumentBody;
}

async function countStoredFiles(): Promise<number> {
  const entries = await readdir(ctx.storageDir, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).length;
}

async function share(document: DocumentBody, email: string, role: "viewer" | "editor") {
  return request(ctx.app)
    .put(`/api/v1/documents/${document.id}/shares`)
    .set(bearer(owner))
    .send({ email, role })
    .expect(200);
}

describe("upload", () => {
  it("stores a validated file and creates version 1", async () => {
    const response = await upload(owner, fixtures.pdf, "Q4 Report.pdf", {
      description: "Quarterly figures",
      tags: "Finance, q4,finance",
    }).expect(201);
    expect(response.body).toMatchObject({
      title: "Q4 Report.pdf",
      description: "Quarterly figures",
      tags: ["finance", "q4"],
      mimeType: "application/pdf",
      sizeBytes: fixtures.pdf.length,
      currentVersion: 1,
      access: "owner",
    });
    expect(response.headers.location).toBe(`/api/v1/documents/${response.body.id}`);
    expect(await countStoredFiles()).toBe(1);
  });

  it("ignores the client-declared content type", async () => {
    const response = await request(ctx.app)
      .post("/api/v1/documents")
      .set(bearer(owner))
      .attach("file", fixtures.exe, { filename: "harmless.pdf", contentType: "application/pdf" })
      .expect(415);
    expect(response.body.error.code).toBe("unsupported_media_type");
    expect(await countStoredFiles()).toBe(0);
  });

  it("rejects files above the size limit", async () => {
    const big = Buffer.alloc(ctx.env.MAX_UPLOAD_BYTES + 1, "a");
    const response = await upload(owner, big, "big.txt").expect(413);
    expect(response.body.error.code).toBe("payload_too_large");
  });

  it("requires a file and valid fields", async () => {
    await request(ctx.app)
      .post("/api/v1/documents")
      .set(bearer(owner))
      .field("title", "x")
      .expect(400);
    await upload(owner, fixtures.pdf, "a.pdf", { tags: "bad tag!" }).expect(400);
    await request(ctx.app)
      .post("/api/v1/documents")
      .set(bearer(owner))
      .attach("attachment", fixtures.pdf, "a.pdf")
      .expect(400);
  });

  it("only files into the uploader's own folders", async () => {
    const folder = await request(ctx.app)
      .post("/api/v1/folders")
      .set(bearer(other))
      .send({ name: "Theirs" });
    await upload(owner, fixtures.pdf, "a.pdf", { folderId: folder.body.id }).expect(404);
  });

  it("requires authentication", async () => {
    await request(ctx.app)
      .post("/api/v1/documents")
      .attach("file", fixtures.pdf, "a.pdf")
      .expect(401);
  });
});

describe("listing", () => {
  it("paginates with a cursor, newest first", async () => {
    const created: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      created.push((await uploadOk(owner, { title: `Doc ${i}` })).id);
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const url: string = `/api/v1/documents?limit=2${cursor ? `&cursor=${cursor}` : ""}`;
      const page = await request(ctx.app).get(url).set(bearer(owner)).expect(200);
      expect(page.body.items.length).toBeLessThanOrEqual(2);
      seen.push(...page.body.items.map((d: DocumentBody) => d.id));
      cursor = page.body.nextCursor as string | null;
    } while (cursor);
    expect(seen).toEqual([...created].reverse());
  });

  it("filters by tag, text, type, folder and date", async () => {
    const folder = await request(ctx.app)
      .post("/api/v1/folders")
      .set(bearer(owner))
      .send({ name: "F" });
    await uploadOk(owner, { title: "Invoice March", tags: "invoice" });
    await uploadOk(owner, {
      title: "Contract",
      description: "Signed invoice terms",
      folderId: folder.body.id,
    });
    await upload(owner, fixtures.png, "photo.png", { title: "Photo" }).expect(201);

    const titles = async (query: string) => {
      const response = await request(ctx.app)
        .get(`/api/v1/documents?${query}`)
        .set(bearer(owner))
        .expect(200);
      return (response.body.items as DocumentBody[]).map((d) => d.title).sort();
    };
    expect(await titles("tag=invoice")).toEqual(["Invoice March"]);
    expect(await titles("q=INVOICE")).toEqual(["Contract", "Invoice March"]);
    expect(await titles("mimeType=image/png")).toEqual(["Photo"]);
    expect(await titles(`folderId=${folder.body.id}`)).toEqual(["Contract"]);
    expect(await titles("createdTo=2000-01-01T00:00:00Z")).toEqual([]);
    expect(await titles("createdFrom=2000-01-01T00:00:00Z")).toHaveLength(3);
  });

  it("separates owned and shared documents", async () => {
    await uploadOk(owner, { title: "Mine" });
    const theirs = await uploadOk(other, { title: "Theirs" });
    await request(ctx.app)
      .put(`/api/v1/documents/${theirs.id}/shares`)
      .set(bearer(other))
      .send({ email: owner.email, role: "viewer" })
      .expect(200);

    const list = async (scope: string) =>
      (await request(ctx.app).get(`/api/v1/documents?scope=${scope}`).set(bearer(owner))).body
        .items as DocumentBody[];
    expect((await list("owned")).map((d) => d.title)).toEqual(["Mine"]);
    expect((await list("shared")).map((d) => [d.title, d.access])).toEqual([["Theirs", "viewer"]]);
    expect(await list("all")).toHaveLength(2);
  });

  it("validates query parameters", async () => {
    for (const query of [
      "limit=0",
      "limit=101",
      "cursor=abc",
      "scope=everything",
      "createdFrom=2026-02-01&createdTo=2026-01-01",
    ]) {
      await request(ctx.app).get(`/api/v1/documents?${query}`).set(bearer(owner)).expect(400);
    }
  });
});

describe("metadata", () => {
  it("updates title, description and tags", async () => {
    const document = await uploadOk(owner);
    const response = await request(ctx.app)
      .patch(`/api/v1/documents/${document.id}`)
      .set(bearer(owner))
      .send({ title: "Renamed", tags: ["A", "a", "b"] })
      .expect(200);
    expect(response.body).toMatchObject({ title: "Renamed", tags: ["a", "b"] });
  });

  it("moves documents between the owner's folders", async () => {
    const document = await uploadOk(owner);
    const folder = await request(ctx.app)
      .post("/api/v1/folders")
      .set(bearer(owner))
      .send({ name: "F" });
    const moved = await request(ctx.app)
      .patch(`/api/v1/documents/${document.id}`)
      .set(bearer(owner))
      .send({ folderId: folder.body.id })
      .expect(200);
    expect(moved.body.folderId).toBe(folder.body.id);
    const back = await request(ctx.app)
      .patch(`/api/v1/documents/${document.id}`)
      .set(bearer(owner))
      .send({ folderId: null })
      .expect(200);
    expect(back.body.folderId).toBeNull();
  });

  it("rejects empty and unknown fields", async () => {
    const document = await uploadOk(owner);
    await request(ctx.app)
      .patch(`/api/v1/documents/${document.id}`)
      .set(bearer(owner))
      .send({})
      .expect(400);
    await request(ctx.app)
      .patch(`/api/v1/documents/${document.id}`)
      .set(bearer(owner))
      .send({ ownerId: other.id })
      .expect(400);
  });
});

describe("versions and download", () => {
  it("adds versions and downloads any of them", async () => {
    const document = await uploadOk(owner, {}, "notes.pdf");
    const v2 = await request(ctx.app)
      .post(`/api/v1/documents/${document.id}/versions`)
      .set(bearer(owner))
      .attach("file", fixtures.text, "notes.txt")
      .expect(201);
    expect(v2.body).toMatchObject({
      version: 2,
      mimeType: "text/plain",
      uploadedBy: { name: "Owner" },
    });

    const meta = await request(ctx.app)
      .get(`/api/v1/documents/${document.id}`)
      .set(bearer(owner))
      .expect(200);
    expect(meta.body).toMatchObject({ currentVersion: 2, mimeType: "text/plain" });

    const versions = await request(ctx.app)
      .get(`/api/v1/documents/${document.id}/versions`)
      .set(bearer(owner))
      .expect(200);
    expect(versions.body.items.map((v: { version: number }) => v.version)).toEqual([2, 1]);

    const latest = await request(ctx.app)
      .get(`/api/v1/documents/${document.id}/download`)
      .set(bearer(owner))
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(Buffer.compare(latest.body as Buffer, fixtures.text)).toBe(0);
    expect(latest.headers["content-type"]).toMatch(/^text\/plain/);
    expect(latest.headers["content-disposition"]).toContain('filename="notes.txt"');
    expect(latest.headers.etag).toBe(
      `"${createHash("sha256").update(fixtures.text).digest("hex")}"`,
    );
    expect(latest.headers["x-content-type-options"]).toBe("nosniff");

    const first = await request(ctx.app)
      .get(`/api/v1/documents/${document.id}/download?version=1`)
      .set(bearer(owner))
      .expect(200);
    expect(first.headers["content-type"]).toBe("application/pdf");
    expect(first.headers["content-length"]).toBe(String(fixtures.pdf.length));

    await request(ctx.app)
      .get(`/api/v1/documents/${document.id}/download?version=9`)
      .set(bearer(owner))
      .expect(404);
  });

  it("encodes non-ASCII filenames safely", async () => {
    const document = await uploadOk(owner, {}, "informe año.pdf");
    const response = await request(ctx.app)
      .get(`/api/v1/documents/${document.id}/download`)
      .set(bearer(owner))
      .expect(200);
    expect(response.headers["content-disposition"]).toBe(
      `attachment; filename="informe a_o.pdf"; filename*=UTF-8''informe%20a%C3%B1o.pdf`,
    );
  });

  it("rejects invalid version uploads without storing them", async () => {
    const document = await uploadOk(owner);
    await request(ctx.app)
      .post(`/api/v1/documents/${document.id}/versions`)
      .set(bearer(owner))
      .attach("file", fixtures.exe, "update.pdf")
      .expect(415);
    expect(await countStoredFiles()).toBe(1);
  });
});

describe("deletion", () => {
  it("removes the document, its versions and stored files", async () => {
    const document = await uploadOk(owner);
    await request(ctx.app)
      .post(`/api/v1/documents/${document.id}/versions`)
      .set(bearer(owner))
      .attach("file", fixtures.pdf, "v2.pdf")
      .expect(201);
    expect(await countStoredFiles()).toBe(2);

    await request(ctx.app)
      .delete(`/api/v1/documents/${document.id}`)
      .set(bearer(owner))
      .expect(204);
    await request(ctx.app).get(`/api/v1/documents/${document.id}`).set(bearer(owner)).expect(404);
    expect(await countStoredFiles()).toBe(0);
    expect(await ctx.prisma.documentVersion.count()).toBe(0);
  });
});

describe("sharing and permissions", () => {
  it("hides unshared documents from other users entirely", async () => {
    const document = await uploadOk(owner);
    for (const suffix of ["", "/versions", "/download", "/shares"]) {
      await request(ctx.app)
        .get(`/api/v1/documents/${document.id}${suffix}`)
        .set(bearer(other))
        .expect(404);
    }
    await request(ctx.app)
      .delete(`/api/v1/documents/${document.id}`)
      .set(bearer(other))
      .expect(404);
  });

  it("lets viewers read and download but not modify", async () => {
    const document = await uploadOk(owner);
    await share(document, other.email, "viewer");

    const meta = await request(ctx.app)
      .get(`/api/v1/documents/${document.id}`)
      .set(bearer(other))
      .expect(200);
    expect(meta.body.access).toBe("viewer");
    await request(ctx.app)
      .get(`/api/v1/documents/${document.id}/download`)
      .set(bearer(other))
      .expect(200);

    await request(ctx.app)
      .patch(`/api/v1/documents/${document.id}`)
      .set(bearer(other))
      .send({ title: "Hijacked" })
      .expect(403);
    await request(ctx.app)
      .post(`/api/v1/documents/${document.id}/versions`)
      .set(bearer(other))
      .attach("file", fixtures.pdf, "x.pdf")
      .expect(403);
    await request(ctx.app)
      .delete(`/api/v1/documents/${document.id}`)
      .set(bearer(other))
      .expect(403);
  });

  it("lets editors edit and add versions, but not move, delete or share", async () => {
    const document = await uploadOk(owner);
    await share(document, other.email, "editor");

    await request(ctx.app)
      .patch(`/api/v1/documents/${document.id}`)
      .set(bearer(other))
      .send({ title: "Edited" })
      .expect(200);
    await request(ctx.app)
      .post(`/api/v1/documents/${document.id}/versions`)
      .set(bearer(other))
      .attach("file", fixtures.pdf, "v2.pdf")
      .expect(201);
    await request(ctx.app)
      .patch(`/api/v1/documents/${document.id}`)
      .set(bearer(other))
      .send({ folderId: null })
      .expect(403);
    await request(ctx.app)
      .delete(`/api/v1/documents/${document.id}`)
      .set(bearer(other))
      .expect(403);
    await request(ctx.app)
      .put(`/api/v1/documents/${document.id}/shares`)
      .set(bearer(other))
      .send({ email: owner.email, role: "viewer" })
      .expect(403);
  });

  it("manages the share list", async () => {
    const document = await uploadOk(owner);
    await share(document, other.email, "viewer");
    const upgraded = await share(document, other.email, "editor");
    expect(upgraded.body).toMatchObject({ role: "editor", user: { id: other.id } });

    const list = await request(ctx.app)
      .get(`/api/v1/documents/${document.id}/shares`)
      .set(bearer(owner))
      .expect(200);
    expect(list.body.items).toEqual([
      expect.objectContaining({
        role: "editor",
        user: expect.objectContaining({ email: other.email }),
      }),
    ]);

    await request(ctx.app)
      .delete(`/api/v1/documents/${document.id}/shares/${other.id}`)
      .set(bearer(owner))
      .expect(204);
    await request(ctx.app).get(`/api/v1/documents/${document.id}`).set(bearer(other)).expect(404);
    await request(ctx.app)
      .delete(`/api/v1/documents/${document.id}/shares/${other.id}`)
      .set(bearer(owner))
      .expect(404);
  });

  it("validates share targets", async () => {
    const document = await uploadOk(owner);
    await request(ctx.app)
      .put(`/api/v1/documents/${document.id}/shares`)
      .set(bearer(owner))
      .send({ email: "ghost@example.com", role: "viewer" })
      .expect(404);
    await request(ctx.app)
      .put(`/api/v1/documents/${document.id}/shares`)
      .set(bearer(owner))
      .send({ email: owner.email, role: "viewer" })
      .expect(400);
    await request(ctx.app)
      .put(`/api/v1/documents/${document.id}/shares`)
      .set(bearer(owner))
      .send({ email: other.email, role: "admin" })
      .expect(400);
  });
});

describe("storage layout", () => {
  it("never uses client filenames as storage paths", async () => {
    await upload(owner, fixtures.pdf, "../../escape.pdf").expect(201);
    const entries = await readdir(ctx.storageDir, { recursive: true });
    expect(entries.some((entry) => entry.includes("escape"))).toBe(false);
    expect(entries.every((entry) => !path.isAbsolute(entry))).toBe(true);
  });
});
