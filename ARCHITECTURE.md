# Karumande Link School architecture

## Current implementation

The website is a Node.js and Express application that serves both static school pages and JSON APIs. Netlify builds the static frontend into `netlify-dist`, while the Express process serves public pages and protected portal pages and proxies `/api/*` traffic in deployed environments.

```mermaid
flowchart TD
  Visitor[Visitor or signed-in user] --> CDN[Netlify static CDN]
  CDN --> Public[Public website<br/>frontend/Public/*]
  CDN --> Portal[Role portals<br/>frontend/Portal/parents, student, teachers, admin]
  CDN -->|/api/* proxy| API[Express API server<br/>backend/server.js]
  CDN -->|/submit-form proxy| API

  API --> Auth[JWT authentication<br/>and role middleware]
  API --> Routes[Feature routes<br/>auth, admissions, students, bills,
fee structures, results, staff, reports,
announcements, gallery, content, settings,
messages, users, payments]

  Auth --> Repositories[PostgreSQL repositories<br/>backend/src/data/repositories.js]
  Routes --> Repositories
  Repositories --> DB[(Supabase PostgreSQL)]

  API --> LocalFiles[Local/static upload files]
  API --> Email[SMTP email service]
  API --> SMS[SMS provider]
  API --> Payments[Stripe/Razorpay webhooks]
```

### Runtime responsibilities

| Area | Implementation | Notes |
|---|---|---|
| Public frontend | Static HTML, CSS, and JavaScript under `frontend/Public/` | Copied by `netlify-build.sh` into `netlify-dist/` for Netlify |
| Portals | Static role-specific pages under `frontend/Portal/` | Parent, student, teacher, staff, and admin views |
| API entry point | `backend/server.js` | Loads route modules, applies security, rate limiting, CORS, authentication, and static fallbacks |
| Authentication | JWT Bearer tokens plus role middleware | Tokens expire after 24 hours; password-change enforcement is applied to protected routes |
| Public API groups | `/api/auth`, `/api/admissions`, `/api/announcements`, `/api/gallery`, `/api/public/settings`, `/submit-form` | Admission submission and public school imagery/settings do not require authentication |
| Protected API groups | `/api/students`, `/api/bills`, `/api/results`, `/api/reports`, `/api/settings`, and related routes | Routes add role authorization after JWT verification |
| Data access | Repository functions in `backend/src/data/repositories.js` | Uses `pg.Pool` and SQL transactions through the Supabase configuration |
| Database | Supabase PostgreSQL | Configured from `DATABASE_URL`, `SUPABASE_DB_URL`, or `POSTGRES_URL` |
| File handling | Multer and the storage utilities | Admission and settings uploads are handled by the API process |
| Integrations | SMTP, SMS, Stripe, Razorpay/Daraja-related services | External delivery and payment callbacks are initiated from the API |

### Request flow

1. Netlify serves `netlify-dist` and the role portal pages.
2. Browser JavaScript sends same-origin requests to `/api/...` or `/submit-form`.
3. Netlify redirects those paths to the configured backend host.
4. Express applies compression, CORS, security headers, rate limits, JSON parsing, and route-specific middleware.
5. Public routes run without authentication; protected routes verify a JWT and authorize the role.
6. Feature routes call repository functions, which execute SQL against the PostgreSQL pool.
7. The API returns JSON to public pages and role portals.

### Security boundaries

- JWT verification is local to each Express process; every replica must share `JWT_SECRET`.
- Protected route middleware checks roles such as `admin`, `accountant`, `teacher`, `staff`, `parent`, and `student`.
- Protected account routes also block users with `must_change_password` until the password is changed.
- Admission uploads and JSON request bodies are size-limited, with additional route-specific validation.
- Payment webhook signatures are provider-specific and must be verified before event processing.
- CORS allows the configured frontend hosts. Production deployment should replace the remaining fixed Render origins with the final Railway/domain configuration.

### Deployment layout

- **Netlify:** builds and distributes static assets.
- **Express backend:** runs through `npm start` and `backend/server.js`, normally on a Node 18+ host.
- **Project layout:** backend code and runtime uploads are under `backend/`; static public pages and role portals are under `frontend/`. The root `package.json` provides backend commands, while `netlify-dist/` remains generated deployment output.
- **Supabase:** stores users, students, admissions, bills, fees, results, announcements, settings, messages, and related records.
- **External integrations:** SMTP, SMS, and payment providers are called over HTTPS.
- **Uploads:** shared persistent object storage is required before horizontal replicas can safely serve them; the current process is not replica-safe for shared upload state.

## Goal and capacity boundary

This is the target design for the existing Netlify, Railway, and Supabase stack. It is intended to support 3,000 simultaneous signed-in and anonymous users, with a path to 5,000–10,000. The design does not claim a measured capacity: concurrent users are not requests per second. Capacity depends on how often users refresh dashboards, submit attendance, upload admissions, make payments, and generate reports. Validate a realistic workload before promising a launch capacity.

The availability target here is resilience to one Railway API replica failing. Two or more replicas in one Railway region do not protect against a region-wide outage or a Supabase outage.

## Request path

```mermaid
flowchart LR
  U[Parents, students, teachers, staff] --> CF[Cloudflare DNS and WAF<br/>optional proxy]
  CF --> NF[Netlify frontend CDN<br/>static site]
  NF -->|/api/* rewrite| RL[Railway public API endpoint<br/>replica load balancing]
  RL --> A1[Express API replica 1]
  RL --> A2[Express API replica 2]
  RL --> A3[Express API replica 3<br/>add as measured]
  A1 --> POOL[Supabase Supavisor<br/>transaction pooler]
  A2 --> POOL
  A3 --> POOL
  POOL --> PG[(Supabase PostgreSQL)]
  A1 <--> RD[(Managed Redis<br/>OTP, shared limits, selected cache)]
  A2 <--> RD
  A3 <--> RD
  A1 --> SOBJ[(Supabase Storage<br/>public school/gallery images<br/>private student photos)]
  A2 --> SOBJ
  A3 --> SOBJ
  A1 --> OBJ[(S3-compatible documents)]
  A2 --> OBJ
  A3 --> OBJ
  A1 --> OBS[Logs, metrics, alerts]
  A2 --> OBS
  A3 --> OBS
```

### Responsibilities

- **Cloudflare:** DNS and optional WAF/DDoS protection. Keep static delivery on Netlify. If Cloudflare is only providing DNS, use DNS-only records; enable proxying only after validating the Netlify custom-domain setup and API headers. Cloudflare is not the API replica balancer.
- **Netlify:** serves the static frontend. The `/api/*` and `/submit-form` rewrites proxy browser requests to the API while retaining same-origin calls. Both currently point to Render and must be switched to the Railway API domain together during migration. The rewrite is a proxy; Railway still distributes requests to its replicas.
- **Railway:** runs one stateless Express service with multiple replicas and one public service domain. Railway distributes public requests between replicas in the configured region; it does not provide sticky sessions. Set the horizontal replica count based on load and availability needs; the count is configured manually. Start with two replicas for single-replica failure tolerance, then use three as the initial 3,000-user target if measurement requires it. Each remaining replica must be load-tested to carry the required traffic after one replica is lost.
- **Supabase:** primary PostgreSQL datastore. Connect the persistent Node service through Supavisor's transaction pooler, with a bounded `pg.Pool` per replica. Use the database's own limits and query performance as scaling constraints, not just API CPU.
- **Redis:** shared ephemeral state for OTP challenges and distributed rate-limit counters. The Redis helper currently requires the `redis` package, which is not an explicit dependency in `package.json`; add and pin the client before wiring it into the API. Add cache-aside entries only for measured, safe read-heavy endpoints. Do not cache payment, fee, or other user-specific records without a clear authorization and invalidation design. A signed JWT does not need Redis-backed session affinity.
- **Object storage:** school logos and gallery images use the public Supabase Storage bucket; student profile photos use the private bucket and are served through short-lived signed URLs after API authorization. Their URLs or storage references and related metadata are persisted in Supabase PostgreSQL. Admission documents and other non-photo uploads continue to use the configured storage adapter. Local container filesystems are not shared between replicas and may be ephemeral.
- **Monitoring:** collect CPU, memory, request count, latency, error rate, DB pool wait time, and Redis failures. Railway's replica metrics are aggregated, so include `RAILWAY_REPLICA_ID` in structured logs and add per-replica APM if that detail is needed. Start with Railway's built-in logs/metrics and an external uptime check; add paid APM only when the built-in view no longer answers operational questions. Railway's configured health check gates deployment activation but is not a continuous health monitor.

## Authentication and shared state

The current API issues 24-hour JWTs signed with `JWT_SECRET` and verifies them locally. All Railway replicas must receive the same strong secret during a rotation; then any replica can verify a token without sticky routing or a session table. Keep the key out of source control and rotate it deliberately because rotation invalidates outstanding tokens. Use short-lived access tokens or a revocation strategy if immediate logout/revocation becomes a requirement.

The OTP challenge store in `backend/src/routes/auth.js` is currently a process-local `Map`. A challenge created on one replica cannot be verified on another and disappears when its process restarts. Move challenges to Redis with a short TTL and atomic single-use consumption before enabling multiple replicas for OTP login. The rate limiters in `backend/server.js` also use process-local defaults; configure a shared Redis store so limits apply across replicas. Keep per-IP limits high enough for school networks where many users share an address, and apply stricter limits to login and OTP endpoints.

If Redis is unavailable, JWT-protected requests should continue without Redis, caches should be bypassed, and OTP verification should return a controlled temporary error. Alert on the Redis failure; do not silently fall back to per-replica OTP or rate-limit state.

Do not use in-memory maps for any other state that must survive requests landing on different replicas. The module-level repository column cache is an optimization only and can be independently rebuilt by each replica.

## PostgreSQL protection and capacity

Use the Supabase transaction pooler connection string (normally port `6543`) for the `pg` application pool as the initial horizontally scaled setup. Transaction pooling reuses a smaller number of PostgreSQL backend connections across many clients. Avoid session-dependent features and named prepared statements when using the shared transaction pooler. Set the pooler URL from the Supabase dashboard rather than constructing it manually. If measurements show the shared pooler's latency or throughput is a bottleneck, evaluate Supabase's dedicated pooler where the project plan supports it.

`DB_POOL_MAX` is per API process, not a project-wide number. Budget the aggregate as:

```text
maximum API pool clients = maximum API replicas × DB_POOL_MAX
```

Include workers and one-off jobs in that total. Begin with a small per-replica pool (for example, 4) and raise it only when measurements show requests are queueing for a client and Supabase has headroom. Keep Supavisor's backend pool below Supabase's available connection budget, leaving capacity for Supabase Auth, Storage, and internal services. Pooling protects connection counts; it does not make expensive SQL cheap.

Protect query capacity with indexed filters and joins, pagination on all large lists, bounded report ranges, request timeouts, and limits on expensive exports. Cache only measured hot reads. Push long-running report generation, email, and SMS work to a background queue if request latency or traffic bursts justify a worker service. Do not scale API replicas past the database's tested query throughput.

Admission uploads currently use Multer memory storage, with up to 10 MB per file. During upload bursts, concurrent file buffers can use substantial memory on each API replica. Keep strict size and request concurrency limits, or move large uploads to direct, signed object-storage uploads so the API does not buffer every file in memory.

The repository config defaults `DB_POOL_MAX` to 12; set the production value explicitly in Railway. Check that the configured Supabase pooler host, port, TLS settings, and connection string are valid from Railway before deployment.

## Failure and deployment behavior

- Run at least two API replicas when the one-replica failure requirement applies. For a three-replica target, test that two remaining replicas sustain the agreed peak workload.
- Keep replicas in a region with acceptable latency to both users and Supabase. Cross-region replicas can reduce user latency but add database round-trip time and should be measured before use.
- Configure Railway's deployment health path to a readiness endpoint that returns `2xx` only after the process can serve requests. Keep startup checks bounded. Add an external monitor for ongoing availability because the deployment health check is not continuously polled after activation.
- Handle `SIGTERM` by stopping new requests, allowing in-flight work to finish, and closing PostgreSQL/Redis connections. Background jobs must be safe to retry.
- Avoid shared writable files or session affinity. Database transactions and payment callbacks need idempotency so retrying a request does not create duplicate records.
- Store uploads outside Railway replicas. A local disk upload or a Railway volume is not a substitute for shared object storage when replicas receive requests interchangeably.

## Scale-up plan

1. **Make the app replica-safe:** shared OTP storage, Redis-backed rate limiting, Supabase Storage for images, shared storage for documents, consistent JWT configuration, bounded database pools, graceful shutdown, and health/readiness checks.
2. **Establish a baseline:** measure representative public browsing and authenticated dashboard activity, then separately exercise login/OTP, attendance, admissions uploads, payments, and reports. Capture requests per second, latency percentiles, errors, per-replica resource use, DB query latency, and pool saturation.
3. **Start with two replicas:** verify normal operation and remove one replica during a staging run. If the remaining replica cannot carry the required load, tune the bottleneck or use three or larger replicas before launch.
4. **Launch with controlled limits:** agree on a peak requests-per-second profile and response-time/error objectives. Set alerts before opening traffic; increase replicas only when measured API saturation requires it and verify Supabase remains below its connection and query limits.
5. **Grow toward 5,000–10,000:** repeat the same workload at increased rates, tune indexes and hot queries, and scale the database only after evidence identifies it as the bottleneck. Revisit the design if multi-region failover, higher availability, or sustained background processing becomes necessary.

## Current implementation gaps to close

- `backend/src/routes/auth.js` stores OTP challenges in a local `Map`.
- `backend/server.js` configures in-memory rate limits; the Redis helper exists but is not wired into OTP or limiter storage.
- `backend/src/utils/storage.js` sends image uploads directly to Supabase Storage; the general upload adapter still defaults to local disk and its S3 client currently targets AWS endpoints. Set up and validate both required storage paths before running multiple replicas; configure a custom endpoint if another S3-compatible provider is selected.
- Admission uploads use in-memory buffering (up to 10 MB per file); cap upload concurrency or move large files to signed direct uploads to control per-replica memory use.
- Student photo reads use Supabase signed URLs; document retrieval still needs an authorized or signed read path for the configured non-photo storage provider.
- `backend/src/config/redis.js` requires `redis`, but the root `package.json` does not declare it. Add the dependency and wire shared OTP and rate-limit storage before relying on Redis.
- `netlify.toml` currently proxies `/api/*` and `/submit-form` to `karumande.onrender.com`; change both destinations to the production Railway endpoint during deployment.
- `backend/src/config/db.js` currently defaults to a pool maximum of 12. Set `DB_POOL_MAX` explicitly based on the maximum replica count and Supabase pool budget.
- The JWT design is already stateless, but production replicas must use the same `JWT_SECRET`.
- The current `/api/health` response reports process status without checking dependencies. Use a bounded readiness check for deployment activation and monitor database/Redis dependency health separately; Railway does not continuously poll its deployment health check.
- The repository contains legacy Mongoose model files alongside PostgreSQL repositories. Confirm every production route and scheduled script uses the intended PostgreSQL schema before treating Supabase as the sole source of truth.

## Cost approach

Keep Netlify static hosting and the current Supabase project while measuring; avoid adding a separate load-balancer service because Railway already distributes traffic among replicas. Run the minimum replica count that satisfies the availability target, use one shared Redis service, Supabase Storage for images, and shared object storage for documents. Add paid database compute or extra replicas only when monitoring and load results show the need. Two replicas have a real availability cost; a single replica cannot meet the one-instance-failure requirement.

## Platform references

- [Railway scaling and replica load balancing](https://docs.railway.com/deployments/scaling)
- [Railway health checks](https://docs.railway.com/deployments/healthchecks)
- [Supabase connection pooling and limits](https://supabase.com/docs/guides/database/connecting-to-postgres/pooling-and-limits)
- [Supabase connection methods](https://supabase.com/docs/guides/database/connecting-to-postgres)
- [Netlify rewrites and proxying](https://docs.netlify.com/manage/routing/redirects/rewrites-proxies/)
