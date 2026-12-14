# Supabase Migration

This project previously used MongoDB with Mongoose. The database bootstrap has been moved to PostgreSQL so the app can target a Supabase database.

## Environment

Set these values in your `.env` file:

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `DATABASE_URL`

`DATABASE_URL` should be the pooled Supabase Postgres connection string.

## Apply the schema

1. Open your Supabase project SQL editor.
2. Paste the contents of `backend/supabase/schema.sql`.
3. Run the script to create the base tables, indexes, and `updated_at` triggers. It also applies additive schema updates such as fee invoice links and attendance records when rerun.

For the admission, fee, payment, and attendance workflows, run the current `backend/supabase/schema.sql` against an existing project before deploying the API. It adds `bills.fee_structure_id`, the `attendance_records` table, and the uniqueness needed to avoid duplicate generated invoices and payment callbacks.

For an existing project, also run `backend/supabase/migrations/20261206_staff_categories.sql` to add the staff fields used by the portal and separate teaching staff from non-teaching employees. Existing positions are categorized as teaching for known teacher/leadership roles and non-teaching otherwise.

Run `backend/supabase/migrations/20261206_fee_year_invoice_linkage.sql` on existing projects before approving admissions. It adds academic years to fee structures and bills, then links existing bills to matching fee structures where possible.

Run `backend/supabase/migrations/20261206_guardian_relationships.sql` on existing projects before approving admissions. It creates the guardian-verification table and constraints without changing existing student records.

Run `backend/supabase/migrations/20261213_teacher_cbc_assessments.sql` on existing projects before using the teacher CBC assessment module. Administrators configure grade-and-learning-area frameworks in the teacher portal; teachers can save drafts and submit assessments only for their assigned class/learning-area pairs. Framework criteria and outcome options are stored per framework, and each assessment keeps a snapshot so later framework changes do not rewrite historical records.

## Important note

The app code still contains Mongoose-style model usage in the route layer. The new Postgres foundation is now in place, but each model and route needs to be moved from Mongoose queries to Supabase/Postgres queries before the application is fully database-runtime compatible.
