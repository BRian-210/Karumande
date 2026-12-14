begin;

create temporary table configured_term1_grade_fees on commit drop as
with configured_schedule as (
  select value::jsonb as schedule
  from public.site_configs
  where key = 'term1FeeStructure2027'
),
class_groups as (
  select * from (values
    ('grade1To3', 'Grade 1'),
    ('grade1To3', 'Grade 2'),
    ('grade1To3', 'Grade 3'),
    ('grade4To6', 'Grade 4'),
    ('grade4To6', 'Grade 5'),
    ('grade4To6', 'Grade 6'),
    ('jss', 'Grade 7'),
    ('jss', 'Grade 8'),
    ('jss', 'Grade 9')
  ) as classes(group_key, class_level)
),
years as (
  select * from (values ('2027'), ('2027-2028')) as academic_years(academic_year)
)
select years.academic_year,
       classes.class_level,
       classes.group_key,
       (configured_schedule.schedule #>> array['groups', classes.group_key, 'tuition'])::numeric
         + (configured_schedule.schedule #>> array['groups', classes.group_key, 'meals'])::numeric
         + (configured_schedule.schedule #>> array['groups', classes.group_key, 'transport'])::numeric
         + (configured_schedule.schedule #>> array['groups', classes.group_key, 'reamPaper'])::numeric
         + (configured_schedule.schedule #>> array['groups', classes.group_key, 'activityFee'])::numeric
         + (configured_schedule.schedule #>> array['groups', classes.group_key, 'assessmentBook'])::numeric as amount
from configured_schedule
cross join class_groups classes
cross join years
where configured_schedule.schedule #>> array['groups', classes.group_key, 'tuition'] is not null
  and configured_schedule.schedule #>> array['groups', classes.group_key, 'meals'] is not null
  and configured_schedule.schedule #>> array['groups', classes.group_key, 'transport'] is not null
  and configured_schedule.schedule #>> array['groups', classes.group_key, 'reamPaper'] is not null
  and configured_schedule.schedule #>> array['groups', classes.group_key, 'activityFee'] is not null
  and configured_schedule.schedule #>> array['groups', classes.group_key, 'assessmentBook'] is not null;

create temporary table configured_grade_fee_structures_before on commit drop as
select id, class_level, academic_year, term, amount, description
from public.fee_structures
where class_level = any(array[
    'Grade 1', 'Grade 2', 'Grade 3',
    'Grade 4', 'Grade 5', 'Grade 6',
    'Grade 7', 'Grade 8', 'Grade 9'
  ]::text[])
  and academic_year = any(array['2027', '2027-2028']::text[])
  and term = 'Term 1';

insert into public.fee_structures as target (class_level, academic_year, term, amount, description)
select configured.class_level,
       configured.academic_year,
       'Term 1',
       configured.amount,
       case configured.group_key
         when 'grade1To3' then 'Shared Grades 1–3 fee structure'
         when 'grade4To6' then 'Shared Grades 4–6 fee structure'
         else 'Shared JSS Grades 7–9 fee structure'
       end
from configured_term1_grade_fees configured
on conflict (class_level, academic_year, term)
do update set amount = excluded.amount
where target.amount is distinct from excluded.amount;

insert into public.audit_logs (
  actor_role, action, entity_type, entity_id, before_data, after_data, metadata
)
select 'system',
       case when previous.id is null then 'fee_structure.created' else 'fee_structure.updated' end,
       'fee_structure',
       updated_structure.id::text,
       case when previous.id is null then null else jsonb_build_object(
         'classLevel', previous.class_level,
         'academicYear', previous.academic_year,
         'term', previous.term,
         'amount', previous.amount,
         'description', previous.description
       ) end,
       jsonb_build_object(
         'classLevel', updated_structure.class_level,
         'academicYear', updated_structure.academic_year,
         'term', updated_structure.term,
         'amount', updated_structure.amount,
         'description', updated_structure.description
       ),
       jsonb_build_object(
         'sharedGroup', configured.group_key,
         'migration', '20261213_configured_term1_grade_group_fees'
       )
from public.fee_structures updated_structure
join configured_term1_grade_fees configured
  on configured.class_level = updated_structure.class_level
 and configured.academic_year = updated_structure.academic_year
left join configured_grade_fee_structures_before previous
  on previous.class_level = updated_structure.class_level
 and previous.academic_year = updated_structure.academic_year
 and previous.term = updated_structure.term
where updated_structure.term = 'Term 1'
  and (
    previous.id is null
    or previous.amount is distinct from updated_structure.amount
  );

create temporary table configured_grade_unpaid_bills_before on commit drop as
select b.id,
       b.student_id,
       b.academic_year,
       b.term,
       b.amount,
       b.amount_paid,
       b.balance,
       b.status,
       b.fee_structure_id,
       configured.class_level,
       configured.group_key,
       configured.amount as configured_amount
from public.bills b
left join public.fee_structures fee_structure
  on fee_structure.id = b.fee_structure_id
 and fee_structure.academic_year = b.academic_year
 and fee_structure.term = b.term
join configured_term1_grade_fees configured
  on configured.academic_year = b.academic_year
 and configured.class_level = coalesce(
   fee_structure.class_level,
   (
     select enrollment.class_level
     from public.student_enrollments enrollment
     where enrollment.student_id = b.student_id
       and enrollment.academic_year = b.academic_year
     order by case when enrollment.status = 'active' then 0 else 1 end
     limit 1
   )
 )
where b.term = 'Term 1'
  and b.amount_paid = 0
  and not exists (
    select 1 from public.payments payment where payment.bill_id = b.id
  );

update public.bills bill
set amount = previous.configured_amount,
    balance = previous.configured_amount,
    status = 'pending'
from configured_grade_unpaid_bills_before previous
where bill.id = previous.id
  and (
    previous.amount is distinct from previous.configured_amount
    or previous.balance is distinct from previous.configured_amount
    or previous.status is distinct from 'pending'
  );

insert into public.audit_logs (
  actor_role, action, entity_type, entity_id, before_data, after_data, metadata
)
select 'system',
       'bill.standardized',
       'bill',
       updated_bill.id::text,
       jsonb_build_object(
         'amount', previous.amount,
         'amountPaid', previous.amount_paid,
         'balance', previous.balance,
         'status', previous.status,
         'feeStructureId', previous.fee_structure_id
       ),
       jsonb_build_object(
         'amount', updated_bill.amount,
         'amountPaid', updated_bill.amount_paid,
         'balance', updated_bill.balance,
         'status', updated_bill.status,
         'feeStructureId', updated_bill.fee_structure_id
       ),
       jsonb_build_object(
         'classLevel', previous.class_level,
         'academicYear', previous.academic_year,
         'term', previous.term,
         'sharedGroup', previous.group_key,
         'migration', '20261213_configured_term1_grade_group_fees'
       )
from public.bills updated_bill
join configured_grade_unpaid_bills_before previous on previous.id = updated_bill.id
where previous.amount is distinct from previous.configured_amount
   or previous.balance is distinct from previous.configured_amount
   or previous.status is distinct from 'pending';

commit;
