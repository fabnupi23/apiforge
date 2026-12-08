# Architecture

APIForge is an Express 5 application written in strict TypeScript (ES modules) and backed
by PostgreSQL through Prisma 7. File contents live in a pluggable blob store; the local
disk implementation is the default.

```mermaid
flowchart TB
    subgraph HTTP["HTTP layer (src/http, src/modules/*/*.routes.ts)"]
        MW[Middleware<br/>request id · pino-http · helmet · CORS · JSON limit]
        AUTHN[authenticate<br/>JWT → user from DB]
        UP[multer<br/>single file · size limit · memory]
        R[Routers<br/>auth · folders · documents]
        ERR[Error handler<br/>uniform JSON errors]
    end
    subgraph SVC["Services (business and permission rules)"]
        AS[AuthService]
        FS[FolderService]
        DS[DocumentService]
    end
    subgraph LIB["Libraries"]
        FI[file-inspection<br/>magic bytes · filename sanitising]
        ZOD[Zod schemas]
    end
    DB[(PostgreSQL)]
    ST[(FileStorage<br/>LocalFileStorage)]

    MW --> AUTHN --> R
    UP --> R
    R --> ZOD
    R --> SVC
    DS --> FI
    SVC -->|Prisma| DB
    DS --> ST
    R -.errors.-> ERR
```

`createApp(dependencies)` receives the configuration, the Prisma client, the storage
and the logger. Tests build isolated apps with a temporary storage directory and a
dedicated database.

## Database design

```mermaid
erDiagram
    users ||--o{ folders : owns
    users ||--o{ documents : owns
    folders ||--o{ folders : contains
    folders ||--o{ documents : contains
    documents ||--|{ document_versions : "has history"
    documents ||--o{ document_shares : "shared via"
    users ||--o{ document_shares : "granted"
    users ||--o{ document_versions : uploaded

    users {
        uuid id PK
        varchar email UK
        text password_hash "Argon2id"
        varchar name
    }
    folders {
        uuid id PK
        uuid owner_id FK
        uuid parent_id FK "nullable"
        varchar name
    }
    documents {
        uuid id PK
        uuid owner_id FK
        uuid folder_id FK "nullable"
        varchar title
        varchar description
        text_array tags "GIN index"
        varchar mime_type "of current version"
        int size_bytes "of current version"
        int current_version
    }
    document_versions {
        uuid id PK
        uuid document_id FK
        int version "unique per document"
        varchar storage_key UK "server-generated UUID"
        varchar original_name "sanitised"
        varchar mime_type "detected from content"
        int size_bytes
        char sha256
    }
    document_shares {
        uuid document_id PK
        uuid user_id PK
        enum role "VIEWER | EDITOR"
    }
```

- The MIME type and size of the current version are denormalised onto `documents`, so
  listings and filters need no join.
- The composite index `(owner_id, created_at DESC, id DESC)` supports the default sort,
  and a GIN index supports tag filters.
- Deleting a folder that still has children or documents is refused (`ON DELETE
RESTRICT` plus a service-level check), so nothing is deleted implicitly.

## Upload flow

```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant M as multer
    participant S as DocumentService
    participant F as FileStorage
    participant D as PostgreSQL
    C->>M: multipart/form-data (file + fields)
    M-->>C: 413 if larger than MAX_UPLOAD_BYTES
    M->>S: buffer + original name
    S->>S: sanitise name, detect type from magic bytes,<br/>check extension, SHA-256
    S-->>C: 415 if type not allowed / mismatched
    S->>F: save(random UUID key)
    S->>D: insert document + version 1
    alt database error
        S->>F: delete(key) — no orphaned files
    end
    S-->>C: 201 Created + Location
```

New versions use the same pipeline. The version number comes from
`UPDATE … SET current_version = current_version + 1` inside a transaction. The row lock
serialises concurrent uploads, and a unique `(document_id, version)` constraint
guarantees consistency.

## Pagination

Lists are ordered by `(created_at DESC, id DESC)` and use keyset (cursor) pagination.
The API returns `nextCursor`, the id of the last item, and the client passes it back as
`?cursor=`. Unlike offset pagination, results stay stable when new documents are
uploaded between requests.

## Known limitations

- Uploads are buffered in memory up to `MAX_UPLOAD_BYTES` (10 MiB by default) so the
  content can be inspected before anything is stored. Much larger files would need a
  streaming pipeline that inspects the first bytes.
- The rate limiter keeps its counters in process memory. Several replicas would need a
  shared store such as Redis.
- `LocalFileStorage` needs a persistent volume. An S3-compatible `FileStorage`
  implementation would make the API stateless.
