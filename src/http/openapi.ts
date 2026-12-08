import { z } from "zod";
import { ALLOWED_EXTENSIONS } from "../lib/file-inspection.js";
import { loginSchema, registerSchema } from "../modules/auth/auth.schemas.js";
import { createFolderSchema, renameFolderSchema } from "../modules/folders/folders.routes.js";
import { shareSchema, updateDocumentSchema } from "../modules/documents/documents.schemas.js";

type JsonSchema = Record<string, unknown>;

const fromZod = (schema: z.ZodType): JsonSchema => {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, {
    io: "input",
    unrepresentable: "any",
  }) as JsonSchema;
  return rest;
};

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: JsonSchema) => ({ "application/json": { schema } });
const jsonBody = (name: string) => ({ required: true, content: json(ref(name)) });
const ok = (description: string, schema?: JsonSchema) =>
  schema ? { description, content: json(schema) } : { description };
const error = (description: string) => ({ description, content: json(ref("Error")) });

const idParam = {
  name: "id",
  in: "path",
  required: true,
  schema: { type: "string", format: "uuid" },
};
const secured = [{ bearerAuth: [] }];
const commonErrors = {
  "400": error("Validation error"),
  "401": error("Missing or invalid token"),
  "404": error("Not found (or not visible to you)"),
};

const multipart = (titleFields: boolean) => ({
  required: true,
  content: {
    "multipart/form-data": {
      schema: {
        type: "object",
        required: ["file"],
        properties: {
          file: {
            type: "string",
            format: "binary",
            description: `Allowed: ${ALLOWED_EXTENSIONS.join(", ")}. Type is detected from content.`,
          },
          ...(titleFields
            ? {
                title: { type: "string", maxLength: 200 },
                description: { type: "string", maxLength: 2000 },
                tags: { type: "string", description: "Comma-separated, e.g. `invoice,2026`" },
                folderId: { type: "string", format: "uuid" },
              }
            : {}),
        },
      },
    },
  },
});

export function buildOpenApiDocument(version: string) {
  return {
    openapi: "3.1.0",
    info: {
      title: "APIForge",
      version,
      description:
        "Document and file management API: folders, versioned documents with validated uploads, " +
        "and per-document sharing (viewer / editor).",
      license: { name: "MIT", identifier: "MIT" },
    },
    servers: [{ url: "/" }],
    tags: [
      { name: "Auth" },
      { name: "Folders" },
      { name: "Documents" },
      { name: "Sharing" },
      { name: "Health" },
    ],
    components: {
      securitySchemes: { bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" } },
      schemas: {
        Register: fromZod(registerSchema),
        Login: fromZod(loginSchema),
        CreateFolder: fromZod(createFolderSchema),
        RenameFolder: fromZod(renameFolderSchema),
        UpdateDocument: fromZod(updateDocumentSchema),
        Share: fromZod(shareSchema),
        User: {
          type: "object",
          properties: {
            id: { type: "string", format: "uuid" },
            email: { type: "string", format: "email" },
            name: { type: "string" },
            createdAt: { type: "string", format: "date-time" },
          },
        },
        Token: {
          type: "object",
          properties: {
            accessToken: { type: "string" },
            tokenType: { const: "Bearer" },
            expiresIn: { type: "integer", description: "Seconds" },
          },
        },
        Folder: {
          type: "object",
          properties: {
            id: { type: "string", format: "uuid" },
            name: { type: "string" },
            parentId: { type: ["string", "null"], format: "uuid" },
            createdAt: { type: "string", format: "date-time" },
          },
        },
        Document: {
          type: "object",
          properties: {
            id: { type: "string", format: "uuid" },
            ownerId: { type: "string", format: "uuid" },
            folderId: { type: ["string", "null"], format: "uuid" },
            title: { type: "string" },
            description: { type: "string" },
            tags: { type: "array", items: { type: "string" } },
            mimeType: { type: "string" },
            sizeBytes: { type: "integer" },
            currentVersion: { type: "integer" },
            access: { enum: ["owner", "editor", "viewer"] },
            createdAt: { type: "string", format: "date-time" },
            updatedAt: { type: "string", format: "date-time" },
          },
        },
        DocumentPage: {
          type: "object",
          properties: {
            items: { type: "array", items: ref("Document") },
            nextCursor: {
              type: ["string", "null"],
              description: "Pass as `cursor` for the next page",
            },
          },
        },
        Version: {
          type: "object",
          properties: {
            id: { type: "string", format: "uuid" },
            version: { type: "integer" },
            originalName: { type: "string" },
            mimeType: { type: "string" },
            sizeBytes: { type: "integer" },
            sha256: { type: "string" },
            createdAt: { type: "string", format: "date-time" },
            uploadedBy: {
              type: "object",
              properties: { id: { type: "string" }, name: { type: "string" } },
            },
          },
        },
        ShareEntry: {
          type: "object",
          properties: {
            user: ref("User"),
            role: { enum: ["viewer", "editor"] },
            createdAt: { type: "string", format: "date-time" },
          },
        },
        Error: {
          type: "object",
          properties: {
            error: {
              type: "object",
              required: ["code", "message"],
              properties: {
                code: { type: "string" },
                message: { type: "string" },
                details: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: { path: { type: "string" }, message: { type: "string" } },
                  },
                },
                requestId: { type: "string" },
              },
            },
          },
        },
      },
    },
    paths: {
      "/health": {
        get: {
          tags: ["Health"],
          summary: "Liveness and database check",
          responses: { "200": ok("Healthy"), "503": ok("Database unavailable") },
        },
      },
      "/api/v1/auth/register": {
        post: {
          tags: ["Auth"],
          summary: "Create an account",
          requestBody: jsonBody("Register"),
          responses: {
            "201": ok("Created", ref("User")),
            "400": error("Validation error"),
            "409": error("Email already registered"),
            "429": error("Rate limited"),
          },
        },
      },
      "/api/v1/auth/login": {
        post: {
          tags: ["Auth"],
          summary: "Exchange credentials for an access token",
          requestBody: jsonBody("Login"),
          responses: {
            "200": ok("Token issued", ref("Token")),
            "401": error("Invalid email or password"),
            "429": error("Rate limited"),
          },
        },
      },
      "/api/v1/auth/me": {
        get: {
          tags: ["Auth"],
          summary: "Current user",
          security: secured,
          responses: { "200": ok("Profile", ref("User")), "401": error("Unauthorized") },
        },
      },
      "/api/v1/folders": {
        get: {
          tags: ["Folders"],
          summary: "List your folders (root level, or children of parentId)",
          security: secured,
          parameters: [
            { name: "parentId", in: "query", schema: { type: "string", format: "uuid" } },
          ],
          responses: { "200": ok("Folders"), ...commonErrors },
        },
        post: {
          tags: ["Folders"],
          summary: "Create a folder",
          security: secured,
          requestBody: jsonBody("CreateFolder"),
          responses: {
            "201": ok("Created", ref("Folder")),
            "409": error("Name already used in this folder"),
            ...commonErrors,
          },
        },
      },
      "/api/v1/folders/{id}": {
        parameters: [idParam],
        get: {
          tags: ["Folders"],
          summary: "Get a folder",
          security: secured,
          responses: { "200": ok("Folder", ref("Folder")), ...commonErrors },
        },
        patch: {
          tags: ["Folders"],
          summary: "Rename a folder",
          security: secured,
          requestBody: jsonBody("RenameFolder"),
          responses: {
            "200": ok("Renamed", ref("Folder")),
            "409": error("Name taken"),
            ...commonErrors,
          },
        },
        delete: {
          tags: ["Folders"],
          summary: "Delete an empty folder",
          security: secured,
          responses: { "204": ok("Deleted"), "409": error("Folder is not empty"), ...commonErrors },
        },
      },
      "/api/v1/documents": {
        get: {
          tags: ["Documents"],
          summary: "List documents you own or that are shared with you (cursor pagination)",
          security: secured,
          parameters: [
            {
              name: "limit",
              in: "query",
              schema: { type: "integer", minimum: 1, maximum: 100, default: 20 },
            },
            { name: "cursor", in: "query", schema: { type: "string", format: "uuid" } },
            {
              name: "scope",
              in: "query",
              schema: { enum: ["all", "owned", "shared"], default: "all" },
            },
            { name: "folderId", in: "query", schema: { type: "string", format: "uuid" } },
            { name: "tag", in: "query", schema: { type: "string" } },
            { name: "mimeType", in: "query", schema: { type: "string" } },
            {
              name: "q",
              in: "query",
              description: "Search in title and description",
              schema: { type: "string" },
            },
            { name: "createdFrom", in: "query", schema: { type: "string", format: "date-time" } },
            { name: "createdTo", in: "query", schema: { type: "string", format: "date-time" } },
          ],
          responses: { "200": ok("Page of documents", ref("DocumentPage")), ...commonErrors },
        },
        post: {
          tags: ["Documents"],
          summary: "Upload a new document (version 1)",
          security: secured,
          requestBody: multipart(true),
          responses: {
            "201": ok("Created", ref("Document")),
            "413": error("File too large"),
            "415": error("File type not allowed or extension/content mismatch"),
            ...commonErrors,
          },
        },
      },
      "/api/v1/documents/{id}": {
        parameters: [idParam],
        get: {
          tags: ["Documents"],
          summary: "Get document metadata (viewer+)",
          security: secured,
          responses: { "200": ok("Document", ref("Document")), ...commonErrors },
        },
        patch: {
          tags: ["Documents"],
          summary: "Update metadata (editor+; moving between folders requires owner)",
          security: secured,
          requestBody: jsonBody("UpdateDocument"),
          responses: {
            "200": ok("Updated", ref("Document")),
            "403": error("Insufficient access"),
            ...commonErrors,
          },
        },
        delete: {
          tags: ["Documents"],
          summary: "Delete the document and all its versions (owner)",
          security: secured,
          responses: { "204": ok("Deleted"), "403": error("Insufficient access"), ...commonErrors },
        },
      },
      "/api/v1/documents/{id}/versions": {
        parameters: [idParam],
        get: {
          tags: ["Documents"],
          summary: "Version history, newest first (viewer+)",
          security: secured,
          responses: { "200": ok("Versions"), ...commonErrors },
        },
        post: {
          tags: ["Documents"],
          summary: "Upload a new version (editor+)",
          security: secured,
          requestBody: multipart(false),
          responses: {
            "201": ok("Created", ref("Version")),
            "403": error("Insufficient access"),
            "413": error("File too large"),
            "415": error("File type not allowed"),
            ...commonErrors,
          },
        },
      },
      "/api/v1/documents/{id}/download": {
        parameters: [idParam],
        get: {
          tags: ["Documents"],
          summary: "Download the current or a specific version (viewer+)",
          security: secured,
          parameters: [{ name: "version", in: "query", schema: { type: "integer", minimum: 1 } }],
          responses: {
            "200": {
              description: "File content (streamed as an attachment)",
              content: {
                "application/octet-stream": { schema: { type: "string", format: "binary" } },
              },
            },
            ...commonErrors,
          },
        },
      },
      "/api/v1/documents/{id}/shares": {
        parameters: [idParam],
        get: {
          tags: ["Sharing"],
          summary: "List who the document is shared with (owner)",
          security: secured,
          responses: { "200": ok("Shares"), "403": error("Owner only"), ...commonErrors },
        },
        put: {
          tags: ["Sharing"],
          summary: "Share with a user or change their role (owner)",
          security: secured,
          requestBody: jsonBody("Share"),
          responses: {
            "200": ok("Shared", ref("ShareEntry")),
            "403": error("Owner only"),
            ...commonErrors,
          },
        },
      },
      "/api/v1/documents/{id}/shares/{userId}": {
        parameters: [
          idParam,
          {
            name: "userId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
        delete: {
          tags: ["Sharing"],
          summary: "Revoke a user's access (owner)",
          security: secured,
          responses: { "204": ok("Revoked"), "403": error("Owner only"), ...commonErrors },
        },
      },
    },
  };
}
