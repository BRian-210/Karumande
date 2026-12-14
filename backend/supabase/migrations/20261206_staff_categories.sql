begin;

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
  type text not null default 'staff',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.staff
  add column if not exists subject text,
  add column if not exists classes_assigned jsonb not null default '[]'::jsonb,
  add column if not exists basic_pay numeric(12, 2) not null default 0,
  add column if not exists allowances numeric(12, 2) not null default 0,
  add column if not exists status text not null default 'active',
  add column if not exists date_joined date,
  add column if not exists type text;

update public.staff
set subject = department
where subject is null and department is not null;

update public.staff
set type = case
  when lower(trim(position)) in (
    'teacher',
    'head teacher',
    'headteacher',
    'deputy head',
    'deputy head teacher',
    'deputy headteacher',
    'senior teacher',
    'class teacher',
    'subject teacher',
    'director',
    'manager'
  ) then 'staff'
  else 'non-staff'
end
where type is null or trim(type) = '';

update public.staff set active = true where active is null;
alter table public.staff alter column type set default 'staff';
alter table public.staff alter column type set not null;
alter table public.staff alter column active set default true;
alter table public.staff alter column active set not null;
alter table public.staff alter column email set default '';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.staff'::regclass
      and conname = 'staff_type_check'
  ) then
    alter table public.staff
      add constraint staff_type_check
      check (type in ('staff', 'non-staff', 'teaching', 'non-teaching'));
  end if;
end
$$;

create index if not exists idx_staff_type_active on public.staff(type, active);

commit;
