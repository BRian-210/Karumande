create extension if not exists pgcrypto;

create table if not exists public.users (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null unique,
  phone text,
  password_hash text not null,
  role text not null default 'student' check (role in ('admin', 'parent', 'teacher', 'student')),
  children jsonb not null default '[]'::jsonb,
  password_reset_token text,
  password_reset_expires timestamptz,
  is_active boolean not null default true,
  must_change_password boolean not null default false,
  last_login_at timestamptz,
  failed_login_attempts integer not null default 0,
  locked_until timestamptz,
  profile_photo text,
  employee_id text,
  subjects jsonb not null default '[]'::jsonb,
  classes_assigned jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.users add column if not exists employee_id text;
alter table public.users add column if not exists subjects jsonb not null default '[]'::jsonb;
alter table public.users add column if not exists classes_assigned jsonb not null default '[]'::jsonb;

create index if not exists idx_users_role on public.users(role);
alter table public.users drop constraint if exists users_role_check;
alter table public.users add constraint users_role_check
  check (role in ('admin', 'accountant', 'staff', 'parent', 'teacher', 'student'));

create table if not exists public.staff (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.users(id) on delete set null,
  name text not null,
  position text not null,
  subject text,
  department text,
  classes_assigned jsonb not null default '[]'::jsonb,
  phone text,
  email text not null default '',
  employee_no text,
  basic_pay numeric(12, 2) not null default 0,
  allowances numeric(12, 2) not null default 0,
  status text not null default 'active',
  date_joined date,
  active boolean not null default true,
  type text not null default 'staff' check (type in ('staff', 'non-staff', 'teaching', 'non-teaching')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_staff_type_active on public.staff(type, active);

create table if not exists public.students (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  admission_number text unique,
  user_id uuid unique references public.users(id) on delete set null,
  class_level text not null,
  stream text,
  gender text not null check (gender in ('Male', 'Female', 'Other')),
  dob date not null,
  parent_id uuid references public.users(id) on delete set null,
  status text not null default 'active' check (status in ('active', 'graduated', 'transferred', 'suspended')),
  active boolean not null default true,
  photo text,
  previous_school text,
  medical_info text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_students_parent_id on public.students(parent_id);
create index if not exists idx_students_user_id on public.students(user_id);
create index if not exists idx_students_class_active on public.students(class_level, active);
alter table public.students drop constraint if exists students_user_id_fkey;
alter table public.students add constraint students_user_id_fkey
  foreign key (user_id) references public.users(id) on delete restrict;

create table if not exists public.student_enrollments (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete restrict,
  academic_year text not null,
  class_level text not null,
  stream text,
  status text not null default 'active' check (status in ('active', 'completed', 'withdrawn')),
  enrolled_at date not null default current_date,
  ended_at date,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(student_id, academic_year)
);

insert into public.student_enrollments (student_id, academic_year, class_level, stream, status)
select id,
       extract(year from current_date)::int::text,
       class_level,
       stream,
       case when active then 'active' else 'withdrawn' end
from public.students
on conflict (student_id, academic_year) do nothing;

create unique index if not exists idx_student_enrollments_one_active
  on public.student_enrollments(student_id) where status = 'active';
create index if not exists idx_student_enrollments_class_year
  on public.student_enrollments(class_level, academic_year, status);

create table if not exists public.guardian_relationships (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete restrict,
  guardian_user_id uuid not null references public.users(id) on delete restrict,
  relationship text not null default 'Guardian',
  status text not null default 'pending' check (status in ('pending', 'verified', 'revoked')),
  verification_token_hash text,
  verification_expires_at timestamptz,
  verified_at timestamptz,
  verified_by uuid references public.users(id) on delete set null,
  verification_method text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(student_id, guardian_user_id)
);

update public.students s
set parent_id = null
where parent_id is not null
  and not exists (
    select 1 from public.users u
    where u.id = s.parent_id and u.role = 'parent' and u.is_active = true
  );

insert into public.guardian_relationships (
  student_id, guardian_user_id, relationship, status, verified_at, verification_method
)
select s.id, s.parent_id, 'Guardian', 'verified', now(), 'existing_school_link'
from public.students s
join public.users u on u.id = s.parent_id and u.role = 'parent' and u.is_active = true
on conflict (student_id, guardian_user_id) do update
  set status = 'verified', verified_at = coalesce(public.guardian_relationships.verified_at, now()),
      verification_method = coalesce(public.guardian_relationships.verification_method, 'existing_school_link');

create unique index if not exists idx_guardian_relationship_one_verified
  on public.guardian_relationships(student_id) where status = 'verified';
create index if not exists idx_guardian_relationship_guardian
  on public.guardian_relationships(guardian_user_id, status);

create table if not exists public.teacher_assignments (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.users(id) on delete restrict,
  subject text not null,
  class_level text not null,
  active boolean not null default true,
  assigned_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(teacher_id, subject, class_level)
);

insert into public.teacher_assignments (teacher_id, subject, class_level)
select u.id, trim(subject.value), trim(class.value)
from public.users u
cross join lateral jsonb_array_elements_text(coalesce(u.subjects, '[]'::jsonb)) with ordinality as subject(value, ordinal)
join lateral jsonb_array_elements_text(coalesce(u.classes_assigned, '[]'::jsonb)) with ordinality as class(value, ordinal)
  on class.ordinal = subject.ordinal
where u.role = 'teacher' and trim(subject.value) <> '' and trim(class.value) <> ''
on conflict (teacher_id, subject, class_level) do nothing;

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.users(id) on delete set null,
  actor_role text,
  action text not null,
  entity_type text not null,
  entity_id text,
  before_data jsonb,
  after_data jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_logs_entity on public.audit_logs(entity_type, entity_id, created_at desc);
create index if not exists idx_audit_logs_actor on public.audit_logs(actor_id, created_at desc);

create table if not exists public.admissions (
  id uuid primary key default gen_random_uuid(),
  parent_name text not null,
  phone text not null,
  email text not null,
  relationship text,
  student_name text not null,
  gender text not null default 'other' check (gender in ('male', 'female', 'other')),
  dob date,
  class_applied text,
  stream text,
  academic_year text,
  previous_school text,
  medical_info text,
  photo jsonb not null default '{"original":null,"thumbnail":null,"medium":null}'::jsonb,
  birth_certificate text,
  transfer_letter text,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references public.users(id) on delete set null,
  student_id uuid references public.students(id) on delete set null,
  admission_number text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.admissions add column if not exists stream text;
alter table public.admissions add column if not exists academic_year text;
create unique index if not exists idx_admissions_student_id_unique
  on public.admissions(student_id) where student_id is not null;
create unique index if not exists idx_admissions_admission_number_unique
  on public.admissions(admission_number) where admission_number is not null;

create table if not exists public.bills (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete restrict,
  academic_year text not null default extract(year from current_date)::int::text,
  term text,
  description text,
  amount numeric(12, 2) not null check (amount >= 0),
  amount_paid numeric(12, 2) not null default 0 check (amount_paid >= 0),
  balance numeric(12, 2) not null default 0 check (balance >= 0),
  status text not null default 'pending' check (status in ('pending', 'partial', 'paid')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete restrict,
  bill_id uuid not null references public.bills(id) on delete restrict,
  transaction_id text unique,
  merchant_request_id text,
  checkout_request_id text,
  phone text,
  amount numeric(12, 2) not null check (amount >= 0),
  status text not null default 'pending' check (status in ('pending', 'success', 'failed')),
  raw_callback jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_payments_merchant_request_id on public.payments(merchant_request_id);
create index if not exists idx_payments_checkout_request_id on public.payments(checkout_request_id);
create unique index if not exists idx_payments_merchant_request_id_unique
  on public.payments(merchant_request_id) where merchant_request_id is not null;

alter table public.bills add column if not exists academic_year text;
update public.bills
set academic_year = extract(year from created_at)::int::text
where academic_year is null;
alter table public.bills alter column academic_year set default extract(year from current_date)::int::text;
alter table public.bills alter column academic_year set not null;
alter table public.bills drop constraint if exists bills_student_id_fkey;
alter table public.bills add constraint bills_student_id_fkey
  foreign key (student_id) references public.students(id) on delete restrict;

update public.payments p
set student_id = b.student_id
from public.bills b
where p.student_id is null and p.bill_id = b.id;
do $$
begin
  if exists (select 1 from public.payments where student_id is null or bill_id is null) then
    raise exception 'Payments contain rows without a valid student and fee bill; reconcile them before applying this schema update.';
  end if;
end;
$$;
alter table public.payments alter column student_id set not null;
alter table public.payments alter column bill_id set not null;
alter table public.payments drop constraint if exists payments_student_id_fkey;
alter table public.payments add constraint payments_student_id_fkey
  foreign key (student_id) references public.students(id) on delete restrict;
alter table public.payments drop constraint if exists payments_bill_id_fkey;
alter table public.payments add constraint payments_bill_id_fkey
  foreign key (bill_id) references public.bills(id) on delete restrict;
create unique index if not exists idx_bills_id_student_unique on public.bills(id, student_id);
alter table public.payments drop constraint if exists payments_bill_student_fkey;
alter table public.payments add constraint payments_bill_student_fkey
  foreign key (bill_id, student_id) references public.bills(id, student_id) on delete restrict;

create table if not exists public.assessments (
  id uuid primary key default gen_random_uuid(),
  class_level text not null,
  academic_year text not null,
  term text not null,
  status text not null default 'open' check (status in ('open', 'closed')),
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(class_level, academic_year, term)
);

create table if not exists public.cbc_assessment_frameworks (
  id uuid primary key default gen_random_uuid(),
  class_level text not null,
  learning_area text not null,
  criteria jsonb not null check (jsonb_typeof(criteria) = 'object'),
  active boolean not null default true,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(class_level, learning_area)
);

create table if not exists public.cbc_assessments (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  enrollment_id uuid not null references public.student_enrollments(id) on delete cascade,
  teacher_id uuid not null references public.users(id) on delete restrict,
  framework_id uuid references public.cbc_assessment_frameworks(id) on delete set null,
  class_level text not null,
  learning_area text not null,
  assessment_type text not null check (length(trim(assessment_type)) > 0),
  assessment_date date not null,
  term text,
  strand text,
  sub_strand text,
  activity text,
  method text,
  criteria_results jsonb not null default '[]'::jsonb check (jsonb_typeof(criteria_results) = 'array'),
  framework_snapshot jsonb not null check (jsonb_typeof(framework_snapshot) = 'object'),
  observation text,
  evidence_reference text,
  status text not null default 'draft' check (status in ('draft', 'submitted')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_cbc_frameworks_class_area_active
  on public.cbc_assessment_frameworks(class_level, learning_area, active);
create index if not exists idx_cbc_assessments_student_date
  on public.cbc_assessments(student_id, assessment_date desc);
create index if not exists idx_cbc_assessments_class_area_date
  on public.cbc_assessments(class_level, learning_area, assessment_date desc);
create index if not exists idx_cbc_assessments_teacher_status
  on public.cbc_assessments(teacher_id, status, updated_at desc);

create table if not exists public.results (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  enrollment_id uuid not null references public.student_enrollments(id) on delete restrict,
  assessment_id uuid not null references public.assessments(id) on delete restrict,
  academic_year text not null,
  term text not null,
  subjects jsonb not null default '[]'::jsonb,
  total numeric(8, 2),
  grade text,
  comments text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.results add column if not exists enrollment_id uuid;
alter table public.results add column if not exists assessment_id uuid;
alter table public.results add column if not exists academic_year text;

insert into public.student_enrollments (
  student_id, academic_year, class_level, stream, status, enrolled_at, ended_at
)
select distinct r.student_id,
       coalesce(r.academic_year, extract(year from r.created_at)::int::text),
       s.class_level,
       s.stream,
       case
         when coalesce(r.academic_year, extract(year from r.created_at)::int::text) = extract(year from current_date)::int::text and s.active then 'active'
         when s.active then 'completed'
         else 'withdrawn'
       end,
       coalesce(r.created_at::date, current_date),
       case
         when coalesce(r.academic_year, extract(year from r.created_at)::int::text) = extract(year from current_date)::int::text and s.active then null
         else coalesce(r.created_at::date, current_date)
       end
from public.results r
join public.students s on s.id = r.student_id
on conflict (student_id, academic_year) do nothing;

insert into public.assessments (class_level, academic_year, term)
select distinct e.class_level,
       coalesce(r.academic_year, extract(year from r.created_at)::int::text),
       r.term
from public.results r
join public.student_enrollments e
  on e.student_id = r.student_id
 and e.academic_year = coalesce(r.academic_year, extract(year from r.created_at)::int::text)
where nullif(trim(r.term), '') is not null
on conflict (class_level, academic_year, term) do nothing;

update public.results r
set academic_year = coalesce(r.academic_year, extract(year from r.created_at)::int::text),
    enrollment_id = e.id,
    assessment_id = a.id
from public.student_enrollments e
join public.assessments a
  on a.class_level = e.class_level
 and a.academic_year = e.academic_year
where e.student_id = r.student_id
  and e.academic_year = coalesce(r.academic_year, extract(year from r.created_at)::int::text)
  and a.term = r.term
  and (r.enrollment_id is null or r.assessment_id is null or r.academic_year is null);

do $$
begin
  if exists (select 1 from public.results where enrollment_id is null or assessment_id is null or academic_year is null) then
    raise exception 'Academic results could not be linked to an enrolment and assessment; reconcile them before applying this schema update.';
  end if;
end;
$$;
alter table public.results alter column enrollment_id set not null;
alter table public.results alter column assessment_id set not null;
alter table public.results alter column academic_year set not null;
alter table public.results drop constraint if exists results_student_id_term_key;
create unique index if not exists idx_results_enrollment_assessment
  on public.results(enrollment_id, assessment_id);

alter table public.results drop constraint if exists results_student_id_fkey;
alter table public.results add constraint results_student_id_fkey
  foreign key (student_id) references public.students(id) on delete restrict;
alter table public.results drop constraint if exists results_enrollment_id_fkey;
alter table public.results add constraint results_enrollment_id_fkey
  foreign key (enrollment_id) references public.student_enrollments(id) on delete restrict;
alter table public.results drop constraint if exists results_assessment_id_fkey;
alter table public.results add constraint results_assessment_id_fkey
  foreign key (assessment_id) references public.assessments(id) on delete restrict;

create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text not null,
  audience text not null default 'public' check (audience in ('public', 'parents', 'students', 'staff')),
  start_date timestamptz,
  end_date timestamptz,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.content_blocks (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  value text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.fee_structures (
  id uuid primary key default gen_random_uuid(),
  class_level text not null,
  academic_year text not null default extract(year from current_date)::int::text,
  term text not null,
  amount numeric(12, 2) not null check (amount >= 0),
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(class_level, academic_year, term)
);

alter table public.fee_structures add column if not exists academic_year text;
update public.fee_structures
set academic_year = extract(year from current_date)::int::text
where academic_year is null;
alter table public.fee_structures alter column academic_year set default extract(year from current_date)::int::text;
alter table public.fee_structures alter column academic_year set not null;
alter table public.fee_structures drop constraint if exists fee_structures_class_level_term_key;
create unique index if not exists idx_fee_structures_class_year_term
  on public.fee_structures(class_level, academic_year, term);

alter table public.bills
  add column if not exists fee_structure_id uuid references public.fee_structures(id) on delete set null;
alter table public.bills drop constraint if exists bills_fee_structure_id_fkey;
alter table public.bills add constraint bills_fee_structure_id_fkey
  foreign key (fee_structure_id) references public.fee_structures(id) on delete restrict;

with invoice_candidates as (
  select b.id as bill_id, f.id as fee_structure_id,
         row_number() over (partition by b.student_id, f.id order by b.created_at, b.id) as position
  from public.bills b
  join public.student_enrollments e
    on e.student_id = b.student_id and e.academic_year = b.academic_year
  join public.fee_structures f
    on f.class_level = e.class_level
   and f.academic_year = b.academic_year
   and f.term = b.term
  where b.fee_structure_id is null
)
update public.bills b
set fee_structure_id = candidates.fee_structure_id
from invoice_candidates candidates
where candidates.position = 1 and candidates.bill_id = b.id;

create unique index if not exists idx_bills_student_fee_structure
  on public.bills(student_id, fee_structure_id);

create unique index if not exists idx_payments_checkout_request_id_unique
  on public.payments(checkout_request_id)
  where checkout_request_id is not null;
create unique index if not exists idx_payments_transaction_id_unique
  on public.payments(transaction_id)
  where transaction_id is not null;

create table if not exists public.attendance_records (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  enrollment_id uuid not null references public.student_enrollments(id) on delete restrict,
  attendance_date date not null,
  status text not null check (status in ('present', 'absent', 'late', 'excused')),
  notes text,
  recorded_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(student_id, attendance_date)
);

alter table public.attendance_records add column if not exists enrollment_id uuid;
alter table public.attendance_records drop constraint if exists attendance_records_student_id_fkey;
alter table public.attendance_records add constraint attendance_records_student_id_fkey
  foreign key (student_id) references public.students(id) on delete restrict;
insert into public.student_enrollments (student_id, academic_year, class_level, stream, status)
select distinct s.id,
       extract(year from a.attendance_date)::int::text,
       s.class_level,
       s.stream,
       case when extract(year from a.attendance_date)::int = extract(year from current_date)::int and s.active then 'active'
            when s.active then 'completed' else 'withdrawn' end
from public.attendance_records a
join public.students s on s.id = a.student_id
on conflict (student_id, academic_year) do nothing;
update public.attendance_records a
set enrollment_id = e.id
from public.student_enrollments e
where e.student_id = a.student_id
  and e.academic_year = extract(year from a.attendance_date)::int::text
  and a.enrollment_id is null;
do $$
begin
  if exists (select 1 from public.attendance_records where enrollment_id is null) then
    raise exception 'Attendance records could not be linked to a student enrolment; reconcile them before applying this schema update.';
  end if;
end;
$$;
alter table public.attendance_records alter column enrollment_id set not null;
alter table public.attendance_records drop constraint if exists attendance_records_enrollment_id_fkey;
alter table public.attendance_records add constraint attendance_records_enrollment_id_fkey
  foreign key (enrollment_id) references public.student_enrollments(id) on delete restrict;

update public.users u
set children = coalesce((
  select jsonb_agg(g.student_id::text order by g.student_id)
  from public.guardian_relationships g
  where g.guardian_user_id = u.id and g.status = 'verified'
), '[]'::jsonb)
where u.role = 'parent';

create index if not exists idx_attendance_date_student
  on public.attendance_records(attendance_date desc, student_id);
create index if not exists idx_attendance_recorded_by
  on public.attendance_records(recorded_by);

create table if not exists public.gallery_images (
  id uuid primary key default gen_random_uuid(),
  title text,
  description text,
  image_url text not null,
  storage_bucket text,
  storage_path text,
  uploaded_by uuid references public.users(id) on delete set null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.gallery_images add column if not exists storage_bucket text;
alter table public.gallery_images add column if not exists storage_path text;

create table if not exists public.result_due_dates (
  id uuid primary key default gen_random_uuid(),
  class_level text,
  term text not null,
  subject text,
  due_date timestamptz not null,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique nulls not distinct (class_level, term, subject)
);

create table if not exists public.site_configs (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  value text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.validate_result_context()
returns trigger
language plpgsql
as $$
declare
  enrollment public.student_enrollments%rowtype;
  assessment public.assessments%rowtype;
begin
  select * into enrollment from public.student_enrollments where id = new.enrollment_id;
  select * into assessment from public.assessments where id = new.assessment_id;
  if enrollment.id is null or assessment.id is null
     or enrollment.student_id <> new.student_id
     or enrollment.academic_year <> new.academic_year
     or assessment.academic_year <> new.academic_year
     or assessment.class_level <> enrollment.class_level
     or assessment.term <> new.term then
    raise exception 'Result must reference the matching student enrolment and assessment.';
  end if;
  return new;
end;
$$;

drop trigger if exists validate_result_context on public.results;
create trigger validate_result_context
before insert or update of student_id, enrollment_id, assessment_id, academic_year, term
on public.results for each row execute function public.validate_result_context();

create or replace function public.validate_attendance_enrollment()
returns trigger
language plpgsql
as $$
declare
  enrolled_student uuid;
begin
  select student_id into enrolled_student
  from public.student_enrollments where id = new.enrollment_id;
  if enrolled_student is null or enrolled_student <> new.student_id then
    raise exception 'Attendance must reference the selected student enrolment.';
  end if;
  return new;
end;
$$;

drop trigger if exists validate_attendance_enrollment on public.attendance_records;
create trigger validate_attendance_enrollment
before insert or update of student_id, enrollment_id
on public.attendance_records for each row execute function public.validate_attendance_enrollment();

create or replace function public.validate_student_guardian()
returns trigger
language plpgsql
as $$
begin
  if new.parent_id is not null and not exists (
    select 1 from public.guardian_relationships g
    join public.users u on u.id = g.guardian_user_id
    where g.student_id = new.id
      and g.guardian_user_id = new.parent_id
      and g.status = 'verified'
      and u.role = 'parent'
      and u.is_active = true
  ) then
    raise exception 'Student parent link requires a verified active guardian relationship.';
  end if;
  return new;
end;
$$;

create or replace function public.validate_student_account()
returns trigger
language plpgsql
as $$
begin
  if new.user_id is not null and not exists (
    select 1 from public.users u where u.id = new.user_id and u.role = 'student'
  ) then
    raise exception 'A student profile can only be linked to a student account.';
  end if;
  return new;
end;
$$;

drop trigger if exists validate_student_account on public.students;
create trigger validate_student_account
before insert or update of user_id on public.students
for each row execute function public.validate_student_account();

drop trigger if exists validate_student_guardian on public.students;
create trigger validate_student_guardian
before insert or update of parent_id on public.students
for each row execute function public.validate_student_guardian();

create or replace function public.validate_guardian_relationship()
returns trigger
language plpgsql
as $$
begin
  if new.status = 'verified' and not exists (
    select 1 from public.users u
    where u.id = new.guardian_user_id and u.role = 'parent' and u.is_active = true
  ) then
    raise exception 'A verified guardian relationship requires an active parent account.';
  end if;
  return new;
end;
$$;

drop trigger if exists validate_guardian_relationship on public.guardian_relationships;
create trigger validate_guardian_relationship
before insert or update of guardian_user_id, status
on public.guardian_relationships for each row execute function public.validate_guardian_relationship();

create or replace function public.validate_teacher_assignment()
returns trigger
language plpgsql
as $$
begin
  if not exists (
    select 1 from public.users u
    where u.id = new.teacher_id and u.role = 'teacher' and u.is_active = true
  ) then
    raise exception 'Teacher assignment requires an active teacher account.';
  end if;
  return new;
end;
$$;

drop trigger if exists validate_teacher_assignment on public.teacher_assignments;
create trigger validate_teacher_assignment
before insert or update of teacher_id, active
on public.teacher_assignments for each row execute function public.validate_teacher_assignment();

create or replace function public.validate_payment_student_account()
returns trigger
language plpgsql
as $$
begin
  if not exists (
    select 1
    from public.students s
    join public.users u on u.id = s.user_id and u.role = 'student'
    where s.id = new.student_id
  ) then
    raise exception 'A payment requires a student linked to a valid student account.';
  end if;
  return new;
end;
$$;

drop trigger if exists validate_payment_student_account on public.payments;
create trigger validate_payment_student_account
before insert or update of student_id, bill_id on public.payments
for each row execute function public.validate_payment_student_account();

create or replace function public.prevent_financial_record_delete()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Financial records are immutable; use an audited reversal or adjustment.';
end;
$$;

drop trigger if exists prevent_payment_delete on public.payments;
create trigger prevent_payment_delete before delete on public.payments
for each row execute function public.prevent_financial_record_delete();
drop trigger if exists prevent_bill_delete on public.bills;
create trigger prevent_bill_delete before delete on public.bills
for each row execute function public.prevent_financial_record_delete();

create or replace function public.prevent_audit_log_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Audit log records are immutable.';
end;
drop trigger if exists prevent_audit_log_update on public.audit_logs;
create trigger prevent_audit_log_update before update or delete on public.audit_logs
for each row execute function public.prevent_audit_log_mutation();

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists set_users_updated_at on public.users;
create trigger set_users_updated_at before update on public.users for each row execute function public.set_updated_at();

drop trigger if exists set_students_updated_at on public.students;
create trigger set_students_updated_at before update on public.students for each row execute function public.set_updated_at();

drop trigger if exists set_student_enrollments_updated_at on public.student_enrollments;
create trigger set_student_enrollments_updated_at before update on public.student_enrollments for each row execute function public.set_updated_at();

drop trigger if exists set_guardian_relationships_updated_at on public.guardian_relationships;
create trigger set_guardian_relationships_updated_at before update on public.guardian_relationships for each row execute function public.set_updated_at();

drop trigger if exists set_teacher_assignments_updated_at on public.teacher_assignments;
create trigger set_teacher_assignments_updated_at before update on public.teacher_assignments for each row execute function public.set_updated_at();

drop trigger if exists set_admissions_updated_at on public.admissions;
create trigger set_admissions_updated_at before update on public.admissions for each row execute function public.set_updated_at();

drop trigger if exists set_bills_updated_at on public.bills;
create trigger set_bills_updated_at before update on public.bills for each row execute function public.set_updated_at();

drop trigger if exists set_payments_updated_at on public.payments;
create trigger set_payments_updated_at before update on public.payments for each row execute function public.set_updated_at();

drop trigger if exists set_attendance_records_updated_at on public.attendance_records;
create trigger set_attendance_records_updated_at before update on public.attendance_records for each row execute function public.set_updated_at();

drop trigger if exists set_results_updated_at on public.results;
create trigger set_results_updated_at before update on public.results for each row execute function public.set_updated_at();

drop trigger if exists set_announcements_updated_at on public.announcements;
create trigger set_announcements_updated_at before update on public.announcements for each row execute function public.set_updated_at();

drop trigger if exists set_content_blocks_updated_at on public.content_blocks;
create trigger set_content_blocks_updated_at before update on public.content_blocks for each row execute function public.set_updated_at();

drop trigger if exists set_fee_structures_updated_at on public.fee_structures;
create trigger set_fee_structures_updated_at before update on public.fee_structures for each row execute function public.set_updated_at();

drop trigger if exists set_assessments_updated_at on public.assessments;
create trigger set_assessments_updated_at before update on public.assessments for each row execute function public.set_updated_at();
drop trigger if exists set_cbc_assessment_frameworks_updated_at on public.cbc_assessment_frameworks;
create trigger set_cbc_assessment_frameworks_updated_at before update on public.cbc_assessment_frameworks for each row execute function public.set_updated_at();
drop trigger if exists set_cbc_assessments_updated_at on public.cbc_assessments;
create trigger set_cbc_assessments_updated_at before update on public.cbc_assessments for each row execute function public.set_updated_at();

drop trigger if exists set_gallery_images_updated_at on public.gallery_images;
create trigger set_gallery_images_updated_at before update on public.gallery_images for each row execute function public.set_updated_at();

drop trigger if exists set_result_due_dates_updated_at on public.result_due_dates;
create trigger set_result_due_dates_updated_at before update on public.result_due_dates for each row execute function public.set_updated_at();

drop trigger if exists set_site_configs_updated_at on public.site_configs;
create trigger set_site_configs_updated_at before update on public.site_configs for each row execute function public.set_updated_at();
