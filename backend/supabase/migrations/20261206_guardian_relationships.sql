begin;

create table if not exists public.guardian_relationships (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete restrict,
  guardian_user_id uuid not null references public.users(id) on delete restrict,
  relationship text not null default 'Guardian',
  status text not null default 'pending'
    check (status in ('pending', 'verified', 'revoked')),
  verification_token_hash text,
  verification_expires_at timestamptz,
  verified_at timestamptz,
  verified_by uuid references public.users(id) on delete set null,
  verification_method text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(student_id, guardian_user_id)
);

create unique index if not exists idx_guardian_relationship_one_verified
  on public.guardian_relationships(student_id)
  where status = 'verified';

create index if not exists idx_guardian_relationship_guardian
  on public.guardian_relationships(guardian_user_id, status);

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
on public.guardian_relationships
for each row execute function public.validate_guardian_relationship();

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists set_guardian_relationships_updated_at on public.guardian_relationships;
create trigger set_guardian_relationships_updated_at
before update on public.guardian_relationships
for each row execute function public.set_updated_at();

commit;
