# Contributing

## Development setup

```bash
npm ci
cp .env.example .env          # fill in local values
npx prisma generate
npx prisma migrate deploy     # applies migrations to DATABASE_URL
npm run dev
```

You need PostgreSQL 16+ with two databases: one for development and one whose name ends
in `_test`. The test suite drops and recreates the `_test` database's schema on every
run, and it refuses to run against any other database.

## Quality gates

Every change must pass the same checks CI runs:

```bash
npm run lint
npm run format:check
npm run typecheck
npm run test:coverage   # fails below the thresholds in vitest.config.ts
npm audit --audit-level=high
```

## Conventions

- **Commits** follow [Conventional Commits](https://www.conventionalcommits.org/).
- **Layers**:
  - Routers only parse input with Zod and call a service.
  - Services hold the business and permission rules.
  - Prisma is used only from services.
- **Schema changes**: edit `prisma/schema.prisma`, then create a migration with
  `npx prisma migrate dev --name <change>` and review the generated SQL.
- **Uploads**: never trust client-supplied names or content types. Add new formats to
  `src/lib/file-inspection.ts` together with tests.
- Never commit secrets. `.env` is git-ignored; document new settings in `.env.example`.
