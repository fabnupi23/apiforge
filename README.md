# APIForge

[![CI](https://github.com/fabnupi23/apiforge/actions/workflows/ci.yml/badge.svg)](https://github.com/fabnupi23/apiforge/actions/workflows/ci.yml)
![Node.js](https://img.shields.io/badge/node-22%20%7C%2024-339933)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Prisma%207-336791)
![License](https://img.shields.io/badge/license-MIT-green)

**APIForge is a document and file management REST API built with Node.js, TypeScript,
Express 5, PostgreSQL and Prisma.**

Users organise documents in folders, upload files, and keep a full version history of
each document. They can share documents with other users as viewers or editors. Every
upload is validated against its actual content before it is stored.

---

## Table of contents

1. [Objectives](#objectives)
2. [Features](#features)
3. [Architecture](#architecture)
4. [Technology stack](#technology-stack)
5. [Getting started](#getting-started)
6. [Configuration](#configuration)
7. [API overview](#api-overview)
8. [Demo](#demo)
9. [Database design](#database-design)
10. [Security](#security)
11. [Testing and quality](#testing-and-quality)
12. [Project structure](#project-structure)
13. [Roadmap](#roadmap)
14. [License](#license)

## Objectives

- Design a clean, versioned REST API for a realistic domain: documents with versions,
  folders and sharing.
- Handle file uploads safely. That means no trust in client-supplied names or content
  types, bounded resource use, and no orphaned files.
- Enforce per-resource authorization without leaking information.
- Build it with the practices expected in a production Node.js codebase:
  - strict TypeScript;
  - input validation at every boundary;
  - structured logging;
  - migrations;
  - integration tests against a real database;
  - containerised delivery.

## Features

| Area          | What is implemented                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------------------ |
| REST API      | Versioned under `/api/v1`, OpenAPI 3.1 document and Swagger UI                                         |
| Documents     | Title, description and tags; create, read, update and delete; streamed downloads with integrity `ETag` |
| Versioning    | Unlimited versions per document; any version can be downloaded; concurrency-safe numbering             |
| Uploads       | Type detected from magic bytes, extension/content check, size limit, sanitised names                   |
| Folders       | Nested, private to their owner, deleted only when empty                                                |
| Permissions   | Owner / editor / viewer per document; inaccessible documents return 404                                |
| Listing       | Cursor pagination, filters by folder, tag, MIME type, full text and creation date                      |
| Auth          | Registration and login with Argon2id and JWT, rate-limited                                             |
| Observability | pino JSON logs with request IDs and redaction, `/health` with a database check                         |
| Delivery      | Multi-stage non-root Docker image, docker compose (API + migrations + PostgreSQL), GitHub Actions      |

## Architecture

```mermaid
flowchart LR
    Client([Client]) -->|HTTPS| MW

    subgraph APIForge["APIForge (Express 5)"]
        MW[Middleware<br/>request id · logging · helmet · CORS] --> R[Routers /api/v1<br/>Zod validation]
        R --> S[Services<br/>Auth · Folders · Documents<br/>permission rules]
        S --> FI[File inspection<br/>magic bytes · sanitising]
    end

    S -->|Prisma 7 + pg adapter| DB[(PostgreSQL)]
    S --> ST[(FileStorage<br/>local disk · pluggable)]
```

- **Routers** parse and validate input with Zod.
- **Services** hold the business and authorization rules.
- **Persistence** goes through Prisma.
- **File bytes** go through a `FileStorage` interface, so the local-disk implementation
  can be swapped for S3-compatible storage.
- **The application factory** receives every dependency, so each test builds an isolated
  instance.

The upload sequence diagram and the design decisions are in
[docs/architecture.md](docs/architecture.md).

## Technology stack

| Concern              | Technology                                                                 |
| -------------------- | -------------------------------------------------------------------------- |
| Runtime and language | Node.js 22/24, TypeScript 6 (strict, ES modules)                           |
| Web framework        | Express 5, helmet, cors, express-rate-limit                                |
| Persistence          | PostgreSQL 16+, Prisma 7 (`prisma-client` generator, `@prisma/adapter-pg`) |
| Validation           | Zod 4 (also generates the OpenAPI request schemas)                         |
| Uploads              | multer, file-type                                                          |
| Security             | @node-rs/argon2 (Argon2id), jsonwebtoken                                   |
| Logging              | pino, pino-http                                                            |
| Testing              | Vitest, supertest, V8 coverage                                             |
| Quality              | ESLint (typescript-eslint, type-aware), Prettier, npm audit                |
| Delivery             | Docker (multi-stage, non-root), docker compose, GitHub Actions             |

## Getting started

### Option A: Docker compose

```bash
cp .env.example .env
# Edit .env: set POSTGRES_PASSWORD and JWT_SECRET to random values
docker compose up --build
```

The stack has three services:

- `db`: PostgreSQL.
- `migrate`: a one-shot job that runs `prisma migrate deploy`.
- `api`: the API, available at <http://localhost:3000/docs>.

### Option B: Local Node.js

Prerequisites: Node.js 22+ and PostgreSQL 16+.

```bash
npm ci
cp .env.example .env            # point DATABASE_URL at your database
npx prisma generate
npx prisma migrate deploy
npm run dev                     # or: npm run build && npm start
```

## Configuration

All settings are environment variables. They are validated at startup, and invalid
values stop the process with a message naming the variable.

| Variable                                        | Default         | Description                                     |
| ----------------------------------------------- | --------------- | ----------------------------------------------- |
| `DATABASE_URL`                                  | _required_      | `postgresql://user:password@host:5432/db`       |
| `JWT_SECRET`                                    | _required_      | At least 32 characters                          |
| `JWT_TTL_SECONDS`                               | `3600`          | Access-token lifetime                           |
| `PORT`                                          | `3000`          | HTTP port                                       |
| `STORAGE_DIR`                                   | `./storage`     | Where uploaded files are written                |
| `MAX_UPLOAD_BYTES`                              | `10485760`      | Maximum file size (10 MiB)                      |
| `AUTH_RATE_LIMIT` / `AUTH_RATE_LIMIT_WINDOW_MS` | `10` / `900000` | Auth requests allowed per IP per window         |
| `CORS_ORIGINS`                                  | _(empty)_       | Comma-separated allow-list; empty disables CORS |
| `TRUST_PROXY`                                   | `0`             | Reverse-proxy hops to trust for the client IP   |
| `LOG_LEVEL`                                     | `info`          | pino log level                                  |

See [.env.example](.env.example) for the full list.

## API overview

| Method             | Path                                          | Access                         |
| ------------------ | --------------------------------------------- | ------------------------------ |
| POST               | `/api/v1/auth/register`, `/api/v1/auth/login` | public (rate-limited)          |
| GET                | `/api/v1/auth/me`                             | authenticated                  |
| GET, POST          | `/api/v1/folders`                             | owner                          |
| GET, PATCH, DELETE | `/api/v1/folders/{id}`                        | owner                          |
| GET, POST          | `/api/v1/documents`                           | authenticated                  |
| GET                | `/api/v1/documents/{id}`                      | viewer                         |
| PATCH              | `/api/v1/documents/{id}`                      | editor (moving requires owner) |
| DELETE             | `/api/v1/documents/{id}`                      | owner                          |
| GET                | `/api/v1/documents/{id}/versions`             | viewer                         |
| POST               | `/api/v1/documents/{id}/versions`             | editor                         |
| GET                | `/api/v1/documents/{id}/download?version=`    | viewer                         |
| GET, PUT           | `/api/v1/documents/{id}/shares`               | owner                          |
| DELETE             | `/api/v1/documents/{id}/shares/{userId}`      | owner                          |
| GET                | `/health`, `/openapi.json`, `/docs`           | public                         |

Request and response formats, the error catalogue and examples are in
[docs/api.md](docs/api.md).

## Demo

This output was captured from the compiled server (`node dist/server.js`) running
against PostgreSQL 17. IDs and hashes are shortened.

```console
$ curl -s localhost:3000/health
{"status":"ok","database":"ok","version":"1.0.0"}

$ curl -s -X POST localhost:3000/api/v1/documents -H "Authorization: Bearer $TOKEN" \
    -F "file=@smoke.pdf" -F "tags=demo,smoke"
{"id":"c211d318-…","ownerId":"1f879834-…","folderId":null,"title":"smoke.pdf","description":"",
 "tags":["demo","smoke"],"mimeType":"application/pdf","sizeBytes":35,"currentVersion":1,
 "createdAt":"2026-12-08T02:43:09.909Z","updatedAt":"2026-12-08T02:43:09.909Z","access":"owner"}

$ curl -s -D - -o out.pdf localhost:3000/api/v1/documents/c211d318-…/download -H "Authorization: Bearer $TOKEN"
HTTP/1.1 200 OK
X-Request-ID: 9907ff3f-3a68-483c-bd9a-b872981ee95c
Content-Type: application/pdf
Content-Disposition: attachment; filename="smoke.pdf"; filename*=UTF-8''smoke.pdf
ETag: "14fb1bb0a3f76503…"

# A Windows executable renamed to .pdf is rejected by content inspection:
$ curl -s -X POST localhost:3000/api/v1/documents -H "Authorization: Bearer $TOKEN" -F "file=@evil.pdf"
{"error":{"code":"unsupported_media_type","message":"File type application/x-msdownload is not allowed",
 "requestId":"6a3c1d08-506d-489c-98e1-bee9ac5c5393"}}
```

Each request produces one structured log line. Credentials are never logged:

```json
{
  "level": 40,
  "time": "2026-12-08T02:43:10.632Z",
  "service": "apiforge",
  "req": { "id": "6a3c1d08-…", "method": "POST", "url": "/api/v1/documents" },
  "res": { "statusCode": 415 },
  "responseTime": 4,
  "msg": "request completed"
}
```

## Database design

```mermaid
erDiagram
    users ||--o{ folders : owns
    users ||--o{ documents : owns
    folders ||--o{ folders : contains
    folders ||--o{ documents : contains
    documents ||--|{ document_versions : "has history"
    documents ||--o{ document_shares : "shared via"
    users ||--o{ document_shares : granted
```

- Each `document_versions` row points to a blob through a server-generated `storage_key`
  and stores the file's SHA-256 digest.
- `document_shares` holds the role (`VIEWER` or `EDITOR`) for each user.
- Tags are a PostgreSQL `text[]` column with a GIN index.
- The full column-level model is in
  [docs/architecture.md](docs/architecture.md#database-design).

## Security

| Threat                          | Mitigation                                                                                                                                            |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Malware disguised as a document | The file type is detected from content, the declared `Content-Type` is ignored, the extension must match, and only an allow-list of types is accepted |
| Path traversal                  | Files are stored under a random UUID key; the client filename is used only for display, after sanitising                                              |
| Stored XSS through uploads      | Downloads use `attachment` + `nosniff` + a sandbox CSP                                                                                                |
| Resource exhaustion             | Size limit, one file per request, limits on multipart fields, a 100 KB limit on JSON bodies                                                           |
| Information disclosure          | Users with no access get 404; unexpected errors return a generic 500                                                                                  |
| Privilege escalation            | Viewer, editor and owner checks in the services; strict schemas reject unknown fields such as `ownerId`                                               |
| Credential attacks              | Argon2id, identical errors and timing for unknown emails, rate-limited auth endpoints                                                                 |
| Token forgery                   | The JWT algorithm is pinned, issuer and audience are checked, and the user is reloaded on every request                                               |
| Secret leakage                  | Configuration comes from the environment only, logs are redacted, and the container runs as a non-root user                                           |

The full model is in [docs/security.md](docs/security.md).

## Testing and quality

The suite has 73 tests in Vitest:

- **Unit tests** cover file inspection (magic bytes, mismatches, text validation,
  filename sanitising), configuration validation, error mapping, storage-key validation
  and filename decoding.
- **Integration tests** cover every endpoint through supertest against a real PostgreSQL
  database migrated with Prisma. They include:
  - the owner, editor and viewer permission matrix;
  - cursor pagination;
  - every filter;
  - version history;
  - byte-exact downloads;
  - upload rejections, with checks that no file is left on disk;
  - rate limiting;
  - CORS.

```bash
# Requires TEST_DATABASE_URL pointing at a database whose name ends in "_test".
npm run test:coverage
```

The last local run gave 73 passed, with 97.1% statement and 91.6% branch coverage.
CI fails if coverage drops below the thresholds in
[vitest.config.ts](vitest.config.ts).

The CI pipeline ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs:

1. ESLint (type-aware), the Prettier check, `tsc` and `npm audit`.
2. The tests on Node 22 and 24 with a PostgreSQL service, followed by the production
   build.
3. A Docker image build and a docker compose smoke test (register, login, upload,
   byte-exact download, non-root check).

## Project structure

```text
apiforge/
├── prisma/
│   ├── schema.prisma           # data model
│   └── migrations/             # SQL migrations
├── src/
│   ├── app.ts                  # application factory
│   ├── server.ts               # bootstrap + graceful shutdown
│   ├── config/env.ts           # Zod-validated configuration
│   ├── http/                   # middleware (auth, upload, errors, logging), OpenAPI
│   ├── modules/
│   │   ├── auth/               # schemas · service · routes
│   │   ├── folders/
│   │   └── documents/
│   ├── lib/                    # errors, validation, Prisma, logger, file inspection
│   └── storage/                # FileStorage interface + local implementation
├── tests/{unit,integration,support}/
├── docs/                       # architecture, API and security documentation
├── Dockerfile · docker-compose.yml
└── .github/workflows/ci.yml
```

## Roadmap

- An S3-compatible `FileStorage` implementation, such as MinIO for local development.
- Streaming uploads for large files, with inspection of the leading bytes only.
- Full-text search with PostgreSQL `tsvector` and text extraction from PDF and DOCX.
- Antivirus scanning hook (ClamAV) before files are accepted.
- Soft delete with a retention period, and an audit trail of access.

## License

Released under the [MIT License](LICENSE).
