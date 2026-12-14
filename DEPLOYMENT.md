# Production deployment guide

Use the target topology and scale-up constraints in [ARCHITECTURE.md](ARCHITECTURE.md). This checklist describes the Railway + Netlify + Supabase deployment.

## Configure Railway API service

Deploy the Express service as one Railway service and attach a public API domain. Keep it in a region with acceptable latency to the Supabase project. Start with at least two replicas if the deployment must remain available after one API replica fails. Railway distributes public requests across service replicas.

Set production environment variables in Railway's service settings (never commit secrets):

```text
NODE_ENV=production
DATABASE_URL=<Supabase Supavisor transaction-pooler connection string>
DB_POOL_MAX=4
JWT_SECRET=<strong shared signing secret>
REDIS_URL=<managed Redis connection URL>
STORAGE_PROVIDER=s3
AWS_S3_BUCKET=<private uploads bucket>
AWS_REGION=<bucket region>
AWS_ACCESS_KEY_ID=<storage access key>
AWS_SECRET_ACCESS_KEY=<storage secret>
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<server-only Supabase service role key>
SUPABASE_PUBLIC_BUCKET=school-public
SUPABASE_PRIVATE_BUCKET=school-private
DARAJA_CONSUMER_KEY=<Daraja consumer key>
DARAJA_CONSUMER_SECRET=<Daraja consumer secret>
DARAJA_SHORT_CODE=<M-Pesa paybill or till>
DARAJA_PASSKEY=<Daraja passkey>
DARAJA_CALLBACK_SECRET=<long random callback token>
DARAJA_CALLBACK_URL=https://<Railway public API domain>/api/payments/callback
DARAJA_ALLOWED_IPS=<optional comma-separated Daraja source IPs>
FRONTEND_URL=https://<school frontend domain>
EMAIL_USER=<school email sender>
EMAIL_APP_PASSWORD=<SMTP app password>
```

Treat `DB_POOL_MAX=4` as an initial value to measure, not a universal setting. It applies independently to each API process; coordinate the total possible client connections with the Supabase pooler size and compute limits. Add any mail, SMS, or payment credentials required by the enabled routes. Keep all replicas on the same `JWT_SECRET`.

Create the `school-public` Storage bucket with public reads for the school logo and gallery images. Create `school-private` as a private bucket for student profile photos; do not add a public-read policy to it. Photo uploads always use Supabase Storage, while `STORAGE_PROVIDER` continues to select storage for admission documents and other non-photo uploads. The Supabase service role key is server-only and must never be exposed to browser code.

Apply `backend/supabase/schema.sql` so gallery image URLs, storage bucket/path metadata, titles, descriptions, and uploader details are persisted in Supabase PostgreSQL. Student photo storage references are also persisted with their student/admission records; authorized student endpoints return short-lived signed URLs for private images. Admins can upload the logo and gallery images in Site Settings and student profile photos in the student profile page.

Before adding replicas, wire OTP and rate-limit state to the shared Redis service. Confirm object uploads go to shared S3-compatible storage and do not silently fall back to local disk in production. Configure the Railway deployment health path to the API readiness endpoint and add an external uptime monitor for ongoing availability.

Set `DARAJA_CALLBACK_URL` to the public API domain so M-Pesa confirmations reach the fee settlement handler. The API appends the callback token from `DARAJA_CALLBACK_SECRET` to each Daraja request. Keep the secret private; optionally restrict the callback further with `DARAJA_ALLOWED_IPS`. The mail settings deliver password setup links for newly created parent portal accounts.

## Configure Netlify frontend

Set the Netlify site's custom domain and publish the static frontend as usual. Update both the `/api/*` and `/submit-form` rewrites in `netlify.toml` to point to the Railway public API domain, keeping status `200` so the browser retains the frontend URL. Update the backend's CORS allowlist for the actual production frontend origin; the proxy request still carries the browser's origin. Verify login, cookies or bearer headers as applicable, uploads, payment callbacks, contact form submissions, and downloads through the public domain.

Both current rewrites point to `https://karumande.onrender.com`. Do not route production traffic there after the Railway API endpoint is enabled.

## Release and operate

1. Apply `backend/supabase/schema.sql` and all pending SQL migrations in filename order before deploying code that depends on them. The 20261212 migration aligns existing Grade 1–3 records; `20261213_configured_term1_grade_group_fees.sql` then synchronizes all 2027 Term 1 Grade 1–3, Grade 4–6, and Grade 7–9 fee structures with their configured schedule groups. It updates unpaid bills without payment history and preserves bills with payments. The 20261213 migration requires the saved `term1FeeStructure2027` site configuration; if absent, it does not invent amounts. Avoid destructive schema changes in the same rollout as the app change.
2. Confirm Railway replicas start, pass readiness, and connect to PostgreSQL, Redis, and object storage.
3. Monitor application logs and per-replica CPU, memory, request latency, HTTP errors, PostgreSQL query and connection usage, and Redis errors.
4. Alert on API downtime, sustained 5xx/latency, exhausted database connections, and failed backups. Set Supabase backup and recovery settings appropriate for the school's data-retention needs.
5. Exercise the staging workload and one-replica failure case before claiming support for the 3,000-user target. See [ARCHITECTURE.md](ARCHITECTURE.md#scale-up-plan) for the workload dimensions to record.

## Capacity check

The repository includes `backend/scripts/load_test.js` for staging traffic generation. Use it only against a staging deployment with representative endpoints and request data; a single generic endpoint test does not establish capacity for authenticated pages, uploads, writes, payments, and reports. Record the tested requests per second, endpoint mix, replica count, latency percentiles, errors, and database pool usage with each result.
