# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and the project uses [Semantic Versioning](https://semver.org/).

## [1.0.0] - 2026-12-07

### Added

- Versioned REST API (`/api/v1`) with an OpenAPI 3.1 document and Swagger UI.
- Account registration and login with Argon2id password hashing and JWT bearer tokens.
- Folders (nested, private to their owner, delete only when empty).
- Documents with metadata, tags, version history and streamed downloads.
- Upload validation by content (magic bytes), with an extension/content consistency check,
  a size limit and UTF-8 validation for text formats.
- Per-document sharing with `viewer` and `editor` roles; inaccessible documents return 404.
- Cursor pagination and filtering by folder, tag, MIME type, text and creation date.
- Structured JSON logging (pino) with request IDs and credential redaction.
- Rate limiting of the authentication endpoints, security headers (helmet), CORS allow-list.
- Prisma migrations, multi-stage non-root Docker image, docker compose stack and CI.
