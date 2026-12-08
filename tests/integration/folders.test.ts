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
  owner = await signUp(ctx.app, "owner@example.com");
  other = await signUp(ctx.app, "other@example.com");
});
afterAll(async () => {
  await ctx.close();
});

const createFolder = (account: Account, body: object) =>
  request(ctx.app).post("/api/v1/folders").set(bearer(account)).send(body);

describe("folders", () => {
  it("creates nested folders and lists each level", async () => {
    const root = await createFolder(owner, { name: "Projects" }).expect(201);
    await createFolder(owner, { name: "Archive" }).expect(201);
    const child = await createFolder(owner, { name: "2026", parentId: root.body.id }).expect(201);
    expect(child.body).toMatchObject({ name: "2026", parentId: root.body.id });

    const rootLevel = await request(ctx.app).get("/api/v1/folders").set(bearer(owner)).expect(200);
    expect(rootLevel.body.items.map((f: { name: string }) => f.name)).toEqual([
      "Archive",
      "Projects",
    ]);

    const children = await request(ctx.app)
      .get(`/api/v1/folders?parentId=${root.body.id}`)
      .set(bearer(owner))
      .expect(200);
    expect(children.body.items).toHaveLength(1);
  });

  it("rejects duplicate names in the same parent (case-insensitive) and slashes", async () => {
    await createFolder(owner, { name: "Invoices" }).expect(201);
    await createFolder(owner, { name: "invoices" }).expect(409);
    await createFolder(owner, { name: "a/b" }).expect(400);
    await createFolder(other, { name: "Invoices" }).expect(201); // other users are independent
  });

  it("renames folders and guards against name clashes", async () => {
    const a = await createFolder(owner, { name: "A" }).expect(201);
    await createFolder(owner, { name: "B" }).expect(201);
    await request(ctx.app)
      .patch(`/api/v1/folders/${a.body.id}`)
      .set(bearer(owner))
      .send({ name: "B" })
      .expect(409);
    const renamed = await request(ctx.app)
      .patch(`/api/v1/folders/${a.body.id}`)
      .set(bearer(owner))
      .send({ name: "C" })
      .expect(200);
    expect(renamed.body.name).toBe("C");
  });

  it("hides other users' folders", async () => {
    const folder = await createFolder(owner, { name: "Private" }).expect(201);
    await request(ctx.app).get(`/api/v1/folders/${folder.body.id}`).set(bearer(other)).expect(404);
    await createFolder(other, { name: "Sneaky", parentId: folder.body.id }).expect(404);
    await request(ctx.app)
      .delete(`/api/v1/folders/${folder.body.id}`)
      .set(bearer(other))
      .expect(404);
  });

  it("only deletes empty folders", async () => {
    const parent = await createFolder(owner, { name: "Parent" }).expect(201);
    const child = await createFolder(owner, { name: "Child", parentId: parent.body.id }).expect(
      201,
    );
    await request(ctx.app)
      .delete(`/api/v1/folders/${parent.body.id}`)
      .set(bearer(owner))
      .expect(409);

    await request(ctx.app)
      .post("/api/v1/documents")
      .set(bearer(owner))
      .field("folderId", child.body.id)
      .attach("file", fixtures.pdf, "doc.pdf")
      .expect(201);
    await request(ctx.app)
      .delete(`/api/v1/folders/${child.body.id}`)
      .set(bearer(owner))
      .expect(409);
  });

  it("deletes an empty folder", async () => {
    const folder = await createFolder(owner, { name: "Temp" }).expect(201);
    await request(ctx.app)
      .delete(`/api/v1/folders/${folder.body.id}`)
      .set(bearer(owner))
      .expect(204);
    await request(ctx.app).get(`/api/v1/folders/${folder.body.id}`).set(bearer(owner)).expect(404);
  });

  it("validates ids", async () => {
    const response = await request(ctx.app)
      .get("/api/v1/folders/not-a-uuid")
      .set(bearer(owner))
      .expect(400);
    expect(response.body.error.details[0].path).toBe("id");
  });
});
