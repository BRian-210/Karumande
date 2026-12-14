begin;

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

drop trigger if exists set_cbc_assessment_frameworks_updated_at on public.cbc_assessment_frameworks;
create trigger set_cbc_assessment_frameworks_updated_at
before update on public.cbc_assessment_frameworks
for each row execute function public.set_updated_at();

drop trigger if exists set_cbc_assessments_updated_at on public.cbc_assessments;
create trigger set_cbc_assessments_updated_at
before update on public.cbc_assessments
for each row execute function public.set_updated_at();

commit;
