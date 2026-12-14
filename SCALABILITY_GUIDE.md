# Scalability guide

The production target architecture and rollout plan are documented in [ARCHITECTURE.md](ARCHITECTURE.md). This guide summarizes how to scale the existing Node/Express API without treating concurrent users as a direct measure of requests per second.

## Before adding replicas

Make all request-critical state shared or stateless:

- Keep authentication stateless with one `JWT_SECRET` across every API replica.
- Move OTP challenges out of the local `Map` in `backend/src/routes/auth.js` and into shared Redis with expiry and single-use consumption.
- Configure API and authentication rate limits with a Redis-backed store; the current default counters are per process.
- Store uploaded files in S3-compatible object storage instead of per-replica local disk.
- Set a deliberate `DB_POOL_MAX` for each replica and connect through the Supabase pooler. The total possible app-side connections are the replica count multiplied by the per-process pool size.
- Add graceful shutdown and test the configured health/readiness path.

## Capacity method

Define the workload as requests per second and endpoint mix, then run it against staging. Model public reads, dashboard reads, login and OTP, attendance writes, admissions uploads, payments, and report generation separately. Track p50/p95/p99 latency, error rate, CPU and memory per replica, database query latency, database pool wait time, pooler connections, and Redis health.

Run the one-replica failure scenario at the target peak rate. The remaining replicas must meet the chosen latency and error objectives. Increase replica count or instance resources only after identifying API saturation; increasing API replicas can increase simultaneous database demand.

## Database protection

Use pagination and appropriate indexes, bound report date ranges and export sizes, and cache only measured high-volume reads whose privacy and invalidation behavior are clear. Set the application pool size and Supabase pooler backend size from their shared connection budget, reserving connections for Supabase services. If reports, email, or SMS block API responses, move them to a retry-safe background worker and queue.

## Railway and availability

Railway routes public traffic across replicas in a region and does not provide sticky sessions. Use two replicas as the minimum for surviving one replica failure; use three or more when peak-load measurements require the additional capacity. Configure a deployment health check, but also use an external uptime monitor because Railway's deployment health check is not a continuous monitor.

This project has no measured benchmark establishing a supported 3,000 or 10,000 concurrent-user limit yet. Document results with the tested workload, region, replica count, pool settings, and observed bottleneck before publishing a capacity claim.
