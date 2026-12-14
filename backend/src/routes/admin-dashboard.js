const express = require('express');
const { query, siteConfigs } = require('../data/repositories');
const { TERMS } = require('../constants/school');

const router = express.Router();

router.get('/', async (req, res) => {
  try {
    const [yearConfig, termConfig, billYearColumnResult] = await Promise.all([
      siteConfigs.findByKey('academicYear'),
      siteConfigs.findByKey('academicTerm'),
      query(
        `select exists (
           select 1
           from information_schema.columns
           where table_schema = 'public'
             and table_name = 'bills'
             and column_name = 'academic_year'
         ) as present`
      ),
    ]);
    const configuredYear = String(yearConfig?.value || '');
    const academicYear = /^\d{4}(?:-\d{4})?$/.test(configuredYear)
      ? configuredYear
      : String(new Date().getFullYear());
    const configuredTerm = String(termConfig?.value || '');
    const academicTerm = TERMS.includes(configuredTerm) ? configuredTerm : null;
    const billsHaveAcademicYear = billYearColumnResult.rows[0]?.present === true;
    const billYearFilter = billsHaveAcademicYear
      ? 'b.academic_year = $1'
      : 'b.created_at >= make_date($1::int, 1, 1) and b.created_at < make_date($2::int + 1, 1, 1)';
    const billTermParameter = billsHaveAcademicYear ? 2 : 3;
    const billPeriodFilter = `${billYearFilter} and ($${billTermParameter}::text is null or b.term = $${billTermParameter})`;
    const billPeriodParams = billsHaveAcademicYear
      ? [academicYear, academicTerm]
      : [Number(academicYear.slice(0, 4)), Number(academicYear.slice(-4)) || Number(academicYear.slice(0, 4)), academicTerm];

    const dashboardQueries = [
      () => query(
        `select
           (select count(*)::int from public.students where status is distinct from 'inactive') as learners,
           (select count(*)::int from public.users where role = 'parent' and is_active = true) as parents,
           (select count(*)::int from (
             select coalesce(user_id, id)::text as teacher_id
             from public.staff
             where active = true and status = 'active'
               and type in ('staff', 'teaching')
               and (position ilike '%teacher%' or lower(position) = 'director')
             union
             select id::text as teacher_id
             from public.users
             where role = 'teacher' and is_active = true
           ) active_teachers) as teachers,
           (select count(distinct class_level)::int
            from (
              select coalesce(current_enrollment.class_level, s.class_level) as class_level
              from public.students s
              left join lateral (
                select enrollment.class_level
                from public.student_enrollments enrollment
                where enrollment.student_id = s.id and enrollment.status = 'active'
                order by enrollment.academic_year desc, enrollment.created_at desc
                limit 1
              ) current_enrollment on true
              where s.status is distinct from 'inactive'
            ) active_classes) as classes,
           (select count(*)::int
            from public.admissions
            where lower(status) = 'pending') as pending_admissions,
           (select coalesce(sum(amount_paid), 0)::numeric(14, 2)
            from public.bills b
            where ${billPeriodFilter}) as fees_collected,
           (select coalesce(sum(balance), 0)::numeric(14, 2)
            from public.bills b
            where ${billPeriodFilter}) as outstanding_balance`,
        billPeriodParams
      ),
      () => query(
        `select
           count(a.id)::int as recorded,
           count(a.id) filter (where a.status = 'present')::int as present,
           count(a.id) filter (where a.status = 'late')::int as late,
           count(a.id) filter (where a.status = 'absent')::int as absent,
           count(a.id) filter (where a.status = 'excused')::int as excused
         from public.attendance_records a
           join public.students s on s.id = a.student_id and s.status is distinct from 'inactive'
         where a.attendance_date = current_date`
      ),
      () => query(
        `select coalesce(current_enrollment.class_level, s.class_level) as "classLevel",
             count(*)::int as total
           from public.students s
           left join lateral (
             select enrollment.class_level
             from public.student_enrollments enrollment
             where enrollment.student_id = s.id and enrollment.status = 'active'
             order by enrollment.academic_year desc, enrollment.created_at desc
             limit 1
           ) current_enrollment on true
           where s.status is distinct from 'inactive'
           group by coalesce(current_enrollment.class_level, s.class_level)
           order by coalesce(current_enrollment.class_level, s.class_level)`
      ),
      () => query(
        `select distinct coalesce(current_enrollment.class_level, s.class_level) as "classLevel"
         from public.attendance_records a
           join public.students s on s.id = a.student_id and s.status is distinct from 'inactive'
           left join lateral (
             select enrollment.class_level
             from public.student_enrollments enrollment
             where enrollment.student_id = s.id and enrollment.status = 'active'
             order by enrollment.academic_year desc, enrollment.created_at desc
             limit 1
           ) current_enrollment on true
         where a.attendance_date = current_date`
      ),
      () => query(
        `select days.day::date::text as date,
           count(a.id)::int as recorded,
           count(a.id) filter (where a.status = 'present')::int as present,
           count(a.id) filter (where a.status = 'late')::int as late,
           count(a.id) filter (where a.status = 'absent')::int as absent
         from generate_series(current_date - 6, current_date, interval '1 day') as days(day)
         left join public.attendance_records a on a.attendance_date = days.day::date
           and exists (
             select 1 from public.students s
             where s.id = a.student_id and s.status is distinct from 'inactive'
           )
         group by days.day
         order by days.day`
      ),
      () => query(
        `select s.class_level as "classLevel",
           coalesce(sum(b.amount), 0)::numeric(14, 2) as billed,
           coalesce(sum(b.amount_paid), 0)::numeric(14, 2) as collected,
           coalesce(sum(b.balance), 0)::numeric(14, 2) as balance
         from public.bills b
         join public.students s on s.id = b.student_id
           where ${billPeriodFilter}
         group by s.class_level
         order by s.class_level`,
        billPeriodParams
      ),
      () => query(
        `select e.class_level as "classLevel",
           round(avg(r.total)::numeric, 1) as average,
           count(r.id)::int as records
         from public.results r
         join public.student_enrollments e on e.id = r.enrollment_id
         where r.academic_year = $1
           and ($2::text is null or r.term = $2)
           and r.total is not null
         group by e.class_level
         order by e.class_level`,
        [academicYear, academicTerm]
      ),
      () => query(
        `select coalesce(u.name, 'System') as actor,
           a.action,
           a.entity_type as "entityType",
           a.created_at as "createdAt"
         from public.audit_logs a
         left join public.users u on u.id = a.actor_id
         order by a.created_at desc, a.id desc
         limit 8`
      ),
      () => query(
        `select student_name as "studentName",
           parent_name as "parentName",
           class_applied as "classApplied",
           status,
           submitted_at as "submittedAt"
         from public.admissions
         where submitted_at >= current_date - interval '7 days'
         order by submitted_at desc
         limit 8`
      ),
    ];
    const dashboardResults = [];
    for (let index = 0; index < dashboardQueries.length; index += 2) {
      dashboardResults.push(
        ...await Promise.all(dashboardQueries.slice(index, index + 2).map((runQuery) => runQuery()))
      );
    }
    const [summaryResult, attendanceResult, enrollmentResult, attendanceClassesResult, attendanceTrendResult, feesResult, resultsResult, activityResult, admissionsResult] = dashboardResults;

    const summary = summaryResult.rows[0] || {};
    const attendance = attendanceResult.rows[0] || {};
    const totalLearners = Number(summary.learners || 0);
    const attendanceRecorded = Number(attendance.recorded || 0);
    const present = Number(attendance.present || 0);
    const late = Number(attendance.late || 0);
    const classesWithAttendance = new Set(attendanceClassesResult.rows.map((row) => row.classLevel));
    const classesWithNoRegister = enrollmentResult.rows.filter((row) => !classesWithAttendance.has(row.classLevel)).length;

    return res.json({
      generatedAt: new Date().toISOString(),
      period: { academicYear, academicTerm },
      summary: {
        learners: totalLearners,
        teachers: Number(summary.teachers || 0),
        parents: Number(summary.parents || 0),
        classes: Number(summary.classes || 0),
        pendingAdmissions: Number(summary.pending_admissions || 0),
        feesCollected: Number(summary.fees_collected || 0),
        outstandingBalance: Number(summary.outstanding_balance || 0),
        attendanceRate: totalLearners ? Number((((present + late) / totalLearners) * 100).toFixed(1)) : 0,
        attendanceRecorded,
        unmarkedLearners: Math.max(totalLearners - attendanceRecorded, 0),
        unmarkedClasses: classesWithNoRegister,
        teachersAbsent: null,
        unpublishedResults: null,
      },
      attendanceToday: {
        present,
        late,
        absent: Number(attendance.absent || 0),
        excused: Number(attendance.excused || 0),
      },
      enrollmentByClass: enrollmentResult.rows.map((row) => ({ ...row, total: Number(row.total || 0) })),
      attendanceTrend: attendanceTrendResult.rows.map((row) => ({
        ...row,
        recorded: Number(row.recorded || 0),
        present: Number(row.present || 0),
        late: Number(row.late || 0),
        absent: Number(row.absent || 0),
      })),
      feesByClass: feesResult.rows.map((row) => ({
        ...row,
        billed: Number(row.billed || 0),
        collected: Number(row.collected || 0),
        balance: Number(row.balance || 0),
      })),
      academicPerformance: resultsResult.rows.map((row) => ({
        ...row,
        average: Number(row.average || 0),
        records: Number(row.records || 0),
      })),
      recentActivity: activityResult.rows,
      recentAdmissions: admissionsResult.rows,
      tracking: {
        teacherAttendance: false,
        resultPublication: false,
      },
    });
  } catch (error) {
    console.error('Admin dashboard summary error:', error.message);
    return res.status(500).json({ message: 'Failed to load dashboard overview' });
  }
});

module.exports = router;
