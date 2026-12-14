begin;

alter table public.fee_structures
  add column if not exists academic_year text;

update public.fee_structures
set academic_year = extract(year from current_date)::int::text
where academic_year is null;

alter table public.fee_structures
  alter column academic_year set default extract(year from current_date)::int::text,
  alter column academic_year set not null;

alter table public.fee_structures
  drop constraint if exists fee_structures_class_level_term_key;

create unique index if not exists idx_fee_structures_class_year_term
  on public.fee_structures(class_level, academic_year, term);

alter table public.bills
  add column if not exists academic_year text;

update public.bills
set academic_year = extract(year from created_at)::int::text
where academic_year is null;

alter table public.bills
  alter column academic_year set default extract(year from current_date)::int::text,
  alter column academic_year set not null;

alter table public.bills
  add column if not exists fee_structure_id uuid;

alter table public.bills
  drop constraint if exists bills_fee_structure_id_fkey;

alter table public.bills
  add constraint bills_fee_structure_id_fkey
  foreign key (fee_structure_id) references public.fee_structures(id) on delete restrict;

with invoice_candidates as (
  select b.id as bill_id,
         f.id as fee_structure_id,
         row_number() over (
           partition by b.student_id, f.id
           order by b.created_at, b.id
         ) as position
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

commit;
