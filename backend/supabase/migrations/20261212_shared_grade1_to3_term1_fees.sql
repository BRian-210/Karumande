begin;

create temporary table shared_grade1_to3_fee_amount on commit drop as
select distinct on (academic_year)
       academic_year,
       amount
from public.fee_structures
where class_level = any(array['Grade 1', 'Grade 2', 'Grade 3']::text[])
  and academic_year = any(array['2027', '2027-2028']::text[])
  and term = 'Term 1'
order by academic_year,
         array_position(array['Grade 1', 'Grade 2', 'Grade 3']::text[], class_level);

create temporary table grade1_to3_fee_structures_before on commit drop as
select id, class_level, academic_year, term, amount, description
from public.fee_structures
where class_level = any(array['Grade 1', 'Grade 2', 'Grade 3']::text[])
  and academic_year = any(array['2027', '2027-2028']::text[])
  and term = 'Term 1';

insert into public.fee_structures as target (class_level, academic_year, term, amount, description)
select class_levels.class_level,
       shared.academic_year,
       'Term 1',
       shared.amount,
       'Shared Grades 1–3 fee structure'
from shared_grade1_to3_fee_amount shared
cross join (values ('Grade 1'), ('Grade 2'), ('Grade 3')) as class_levels(class_level)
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
       jsonb_build_object('sharedGroup', 'grade1To3', 'migration', '20261212_shared_grade1_to3_term1_fees')
from public.fee_structures updated_structure
left join grade1_to3_fee_structures_before previous
  on previous.class_level = updated_structure.class_level
 and previous.academic_year = updated_structure.academic_year
 and previous.term = updated_structure.term
join shared_grade1_to3_fee_amount shared
  on shared.academic_year = updated_structure.academic_year
where updated_structure.class_level = any(array['Grade 1', 'Grade 2', 'Grade 3']::text[])
  and updated_structure.term = 'Term 1'
  and (
    previous.id is null
    or previous.amount is distinct from updated_structure.amount
  );

create temporary table grade1_to3_unpaid_bills_before on commit drop as
select b.id,
       b.student_id,
       b.academic_year,
       b.term,
       b.amount,
       b.amount_paid,
       b.balance,
       b.status,
       b.fee_structure_id,
       coalesce(
         fee_structure.class_level,
         (
           select enrollment.class_level
           from public.student_enrollments enrollment
           where enrollment.student_id = b.student_id
             and enrollment.academic_year = b.academic_year
           order by case when enrollment.status = 'active' then 0 else 1 end
           limit 1
         )
       ) as class_level
from public.bills b
left join public.fee_structures fee_structure
  on fee_structure.id = b.fee_structure_id
 and fee_structure.academic_year = b.academic_year
 and fee_structure.term = b.term
where b.academic_year = any(array['2027', '2027-2028']::text[])
  and b.term = 'Term 1'
  and b.amount_paid = 0
  and (
    fee_structure.class_level = any(array['Grade 1', 'Grade 2', 'Grade 3']::text[])
    or (
      b.fee_structure_id is null
      and exists (
        select 1
        from public.student_enrollments enrollment
        where enrollment.student_id = b.student_id
          and enrollment.academic_year = b.academic_year
          and enrollment.class_level = any(array['Grade 1', 'Grade 2', 'Grade 3']::text[])
      )
    )
  )
  and exists (
    select 1
    from shared_grade1_to3_fee_amount shared
    where shared.academic_year = b.academic_year
  )
  and not exists (
    select 1 from public.payments payment where payment.bill_id = b.id
  );

update public.bills b
set amount = shared.amount,
    balance = shared.amount,
    status = 'pending'
from grade1_to3_unpaid_bills_before previous
join shared_grade1_to3_fee_amount shared
  on shared.academic_year = previous.academic_year
where b.id = previous.id
  and (
    previous.amount is distinct from shared.amount
    or previous.balance is distinct from shared.amount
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
         'sharedGroup', 'grade1To3',
         'migration', '20261212_shared_grade1_to3_term1_fees'
       )
from public.bills updated_bill
join grade1_to3_unpaid_bills_before previous on previous.id = updated_bill.id
join shared_grade1_to3_fee_amount shared
  on shared.academic_year = previous.academic_year
where previous.amount is distinct from shared.amount
   or previous.balance is distinct from shared.amount
   or previous.status is distinct from 'pending';

commit;
