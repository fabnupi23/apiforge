# API reference

The running service publishes its own documentation:

- Swagger UI: `http://localhost:3000/docs`
- OpenAPI 3.1 document: `http://localhost:3000/openapi.json`

All endpoints except `/health`, `/docs` and `/openapi.json` live under `/api/v1`.
Authenticated endpoints expect `Authorization: Bearer <accessToken>`.

## Endpoints

### Auth

| Method | Path             | Description                                                     |
| ------ | ---------------- | --------------------------------------------------------------- |
| POST   | `/auth/register` | `{ email, password, name }` → `201` user                        |
| POST   | `/auth/login`    | `{ email, password }` → `{ accessToken, tokenType, expiresIn }` |
| GET    | `/auth/me`       | Current user                                                    |

### Folders (private to their owner)

| Method | Path                 | Description                                                           |
| ------ | -------------------- | --------------------------------------------------------------------- |
| GET    | `/folders?parentId=` | Root folders, or the children of `parentId`                           |
| POST   | `/folders`           | `{ name, parentId? }`. Names are unique per parent (case-insensitive) |
| GET    | `/folders/{id}`      | One folder                                                            |
| PATCH  | `/folders/{id}`      | `{ name }`                                                            |
| DELETE | `/folders/{id}`      | Only when empty, otherwise `409`                                      |

### Documents

| Method | Path                                | Access | Description                                                                                            |
| ------ | ----------------------------------- | ------ | ------------------------------------------------------------------------------------------------------ |
| GET    | `/documents`                        | —      | Your documents and those shared with you. See the query parameters below                               |
| POST   | `/documents`                        | —      | `multipart/form-data`: `file` (required), `title`, `description`, `tags` (comma-separated), `folderId` |
| GET    | `/documents/{id}`                   | viewer | Metadata, including your `access` level                                                                |
| PATCH  | `/documents/{id}`                   | editor | `{ title?, description?, tags?, folderId? }`. Changing `folderId` requires owner access                |
| DELETE | `/documents/{id}`                   | owner  | Deletes the document, every version and the stored files                                               |
| GET    | `/documents/{id}/versions`          | viewer | Version history, newest first                                                                          |
| POST   | `/documents/{id}/versions`          | editor | `multipart/form-data` with `file`                                                                      |
| GET    | `/documents/{id}/download?version=` | viewer | Streams the current version, or the one given by `version`                                             |

**List query parameters:**

| Parameter                  | Description                                      |
| -------------------------- | ------------------------------------------------ |
| `limit`                    | 1–100, default 20                                |
| `cursor`                   | The `nextCursor` value from the previous page    |
| `scope`                    | `all` (default), `owned` or `shared`             |
| `folderId`                 | Only documents in this folder                    |
| `tag`                      | Only documents with this tag                     |
| `mimeType`                 | Exact match, e.g. `application/pdf`              |
| `q`                        | Case-insensitive search in title and description |
| `createdFrom`, `createdTo` | ISO 8601 dates                                   |

### Sharing (owner only)

| Method | Path                              | Description                                                                    |
| ------ | --------------------------------- | ------------------------------------------------------------------------------ |
| GET    | `/documents/{id}/shares`          | Users with access and their roles                                              |
| PUT    | `/documents/{id}/shares`          | `{ email, role: "viewer" \| "editor" }`. Creates the share or changes the role |
| DELETE | `/documents/{id}/shares/{userId}` | Revokes access                                                                 |

### Uploads

| Allowed extension     | Detected type     |
| --------------------- | ----------------- |
| `.pdf`                | `application/pdf` |
| `.png`                | `image/png`       |
| `.jpg`, `.jpeg`       | `image/jpeg`      |
| `.webp`               | `image/webp`      |
| `.docx`               | Word (OOXML)      |
| `.xlsx`               | Excel (OOXML)     |
| `.txt`, `.csv`, `.md` | UTF-8 text        |

The default size limit is 10 MiB; change it with `MAX_UPLOAD_BYTES`.

## Errors

```json
{
  "error": {
    "code": "validation_error",
    "message": "Request validation failed",
    "details": [{ "path": "password", "message": "must be at least 12 characters" }],
    "requestId": "9907ff3f-3a68-483c-bd9a-b872981ee95c"
  }
}
```

| Status | `code`                             | Typical cause                                                     |
| ------ | ---------------------------------- | ----------------------------------------------------------------- |
| 400    | `validation_error`, `invalid_json` | Invalid body, query or path parameter; missing file               |
| 401    | `unauthorized`                     | Missing, invalid or expired token; bad credentials                |
| 403    | `forbidden`                        | Your access level is too low (viewer editing, editor deleting, …) |
| 404    | `not_found`                        | Does not exist **or** is not visible to you                       |
| 409    | `conflict`                         | Duplicate email or folder name; folder not empty                  |
| 413    | `payload_too_large`                | File above the limit, or JSON body above 100 KB                   |
| 415    | `unsupported_media_type`           | File type not allowed, or extension and content mismatch          |
| 429    | `rate_limited`                     | Too many authentication attempts                                  |
| 500    | `internal_error`                   | Unexpected; details are logged server-side only                   |

## Example

```bash
TOKEN=$(curl -s -X POST localhost:3000/api/v1/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"ada@example.com","password":"correct-horse-battery"}' | jq -r .accessToken)

curl -X POST localhost:3000/api/v1/documents -H "Authorization: Bearer $TOKEN" \
  -F "file=@report.pdf" -F "tags=finance,q4" -F "description=Quarterly report"

curl "localhost:3000/api/v1/documents?tag=finance&limit=10" -H "Authorization: Bearer $TOKEN"

curl -OJ "localhost:3000/api/v1/documents/<id>/download" -H "Authorization: Bearer $TOKEN"
```
