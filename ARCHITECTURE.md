# Architecture Summary

Primary database: **PostgreSQL (Supabase)**

Short rationale
- The application contains an explicit Postgres connection pool at `src/config/db.js` that requires `DATABASE_URL` / `SUPABASE_DB_URL` and logs a successful connection to a Supabase/Postgres database.
- There is a `src/config/supabase.js` client and `supabase/schema.sql` with instructions in `supabase/README.md` indicating the project has migrated its data model to Postgres/Supabase.
- Mongoose models and MongoDB scripts still exist (legacy) and should be migrated to Postgres queries or an ORM that targets Postgres.

Implications
- Treat Postgres/Supabase as the canonical, primary datastore for new development and deployments.
- Keep MongoDB as a legacy/compatibility store only during migration; avoid relying on it for new features.

Quick migration checklist
1. Set `DATABASE_URL` (or `SUPABASE_DB_URL`) in production `.env` to point at the Supabase/Postgres instance.
2. Apply `supabase/schema.sql` to create required tables and triggers.
3. Convert route/model usage from Mongoose queries to Postgres/Supabase queries (see `src/models` and `src/routes` for references).
4. Run thorough integration tests for critical flows (login, admissions, payments) after migration.
5. When confident, remove Mongoose/MongoDB-dependent code and scripts.

Uploads and object storage
- Currently, the app stores uploads on the local filesystem (`Pictures/uploads/*`) via `multer` in several routes. For horizontal scaling and load tests, migrate uploads to object storage (S3-compatible) and serve via CDN.
- Recommended approach:
  - Add an abstracted storage adapter (default: local disk).
  - Implement an S3-compatible adapter and enable via `STORAGE_PROVIDER=s3` with `AWS_S3_BUCKET`, `AWS_REGION`, and credentials in env.
  - Update `multer` strategies to stream directly to the storage adapter or accept uploads and forward them to the adapter immediately.

Short-term operational recommendations (1,000-user goal)
- Primary DB: PostgreSQL (Supabase) — document and enforce in onboarding docs.
- Move uploads to object storage before load testing.
- Remove duplicate frontend folders (`Public/`, `Pictures/`) and historical files like `server.js.before-route-security` to reduce confusion. Backups are stored in `archive/`.
- Run targeted load tests hitting write-heavy endpoints: login, attendance submission, fee payment.

Environment variables (recommended)
- `DATABASE_URL` or `SUPABASE_DB_URL` — primary Postgres connection string (required).
- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` — for direct Supabase client access where needed.
- `STORAGE_PROVIDER` — `local` (default) or `s3`.
- `AWS_S3_BUCKET`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` — when using S3.

Where to document this
- This file is the canonical architecture note. Also copy the short primary DB decision into `DEPLOYMENT.md` and `SCALABILITY_GUIDE.md` under a "Primary datastore" section to avoid divergence.

Next actions I can take for you
- Implement a storage adapter and begin migrating `multer` usage to S3-compatible uploads.
- Produce an endpoint catalog from `src/routes` and a migration checklist per route.
- Remove duplicate static folders and the `server.js.before-route-security` file when you confirm.
