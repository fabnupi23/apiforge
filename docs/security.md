# Security model

## Authentication

- Passwords are hashed with **Argon2id** (`@node-rs/argon2`).
- Password policy: 12–128 characters, not blank, and at least 4 distinct characters.
- Login returns the same `401 Invalid email or password` for an unknown email and for a
  wrong password. For unknown emails a dummy Argon2 verification still runs, so response
  time does not reveal which accounts exist.
- Access tokens are JWTs signed with HS256. The secret must be at least 32 characters
  and is validated at startup. Tokens carry `sub`, `iss=apiforge`, `aud=apiforge-api`
  and `exp` (1 hour by default).
- Verification pins the algorithm, which rejects `alg: none` and algorithm-confusion
  tokens, and checks issuer, audience and expiry. Each request reloads the user from
  the database, so a token for a deleted account stops working immediately.
- `/auth/register` and `/auth/login` are rate-limited per client IP. Responses include
  the `RateLimit-*` headers; when the limit is exceeded the API returns `429`.

## Authorization

| Action                                        | Owner | Editor | Viewer | Anyone else |
| --------------------------------------------- | :---: | :----: | :----: | :---------: |
| Read metadata, list versions, download        |  ✅   |   ✅   |   ✅   |     404     |
| Edit title/description/tags, upload a version |  ✅   |   ✅   |  403   |     404     |
| Move to another folder                        |  ✅   |  403   |  403   |     404     |
| Delete, manage shares                         |  ✅   |  403   |  403   |     404     |

- Users with no access get **404**, not 403, so the API does not reveal that a document
  exists.
- Folders are private to their owner. A document can only be filed into a folder the
  owner controls.
- Every route parses `req.params`, `req.query` and `req.body` with Zod. Update schemas
  are strict, so unknown fields such as `ownerId` are rejected instead of being ignored.

## File uploads

| Risk                                         | Control                                                                                                                                       |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Executable or script disguised as a document | The type is detected from **magic bytes** (`file-type`); the client `Content-Type` is ignored                                                 |
| Polyglot or misnamed files                   | The extension must match the detected type (`photo.pdf` containing a PNG → 415)                                                               |
| Binary payload posing as text                | `.txt/.csv/.md` accepted only when the content is valid UTF-8 without NUL bytes                                                               |
| Path traversal through the filename          | Files are stored under a server-generated UUID key; keys are validated before any filesystem access                                           |
| Header injection through the filename        | Names are sanitised (control and bidi characters stripped) and encoded with RFC 6266 / RFC 5987 in `Content-Disposition`                      |
| Resource exhaustion                          | Size limit (`MAX_UPLOAD_BYTES`), exactly one file, and limits on field count and size; JSON bodies limited to 100 KB                          |
| Stored XSS through downloads                 | Downloads use `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox` |
| Orphaned files                               | Blobs are removed if the database write fails and when a document is deleted                                                                  |

Every version also stores a SHA-256 digest, which is returned as the download `ETag`
for integrity checks.

## HTTP and operations

- `helmet` sets the security headers and `x-powered-by` is disabled. CORS is off unless
  `CORS_ORIGINS` is set.
- Errors share one JSON shape. Unexpected errors return a generic `500 internal_error`,
  and the details are logged server-side with the request ID.
- The logs redact the `Authorization` and `Cookie` headers and password fields. Request
  logs contain only method, URL, status and timing.
- Configuration is validated with Zod at startup. Error messages name the invalid
  variable but never print its value.
- The container runs as the unprivileged `node` user. Production dependencies are
  installed with `--ignore-scripts`.
- CI runs `npm audit`. A high-severity ReDoS in a transitive dependency of the Prisma
  CLI (`effect`) is fixed with an `overrides` entry.
- TLS termination and HSTS are expected at the reverse proxy. Set `TRUST_PROXY` so that
  rate limiting uses the real client IP.

## Reporting a vulnerability

Please do not open a public issue. Contact the maintainer through the GitHub profile
instead.
