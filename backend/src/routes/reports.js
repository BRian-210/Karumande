const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');
const { query } = require('../data/repositories');
const { csvValue } = require('../utils/csv');

const router = express.Router();

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function sendCsv(res, name, columns, rows) {
  const lines = [
    columns.map((column) => csvValue(column.label)).join(','),
    ...rows.map((row) => columns.map((column) => csvValue(row[column.key])).join(',')),
  ];
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
  res.send(`\ufeff${lines.join('\n')}`);
}

router.get('/:type', requireAuth, requireRole('admin', 'accountant'), async (req, res) => {
  try {
    const type = req.params.type;
    const classLevel = req.query.classLevel ? String(req.query.classLevel).trim() : '';
    const term = req.query.term ? String(req.query.term).trim() : '';
    const from = req.query.from === undefined ? '' : String(req.query.from);
    const to = req.query.to === undefined ? '' : String(req.query.to);

    if (from && !isValidDate(from)) {
      return res.status(400).json({ message: 'from must be a valid YYYY-MM-DD date.' });
    }
    if (to && !isValidDate(to)) {
      return res.status(400).json({ message: 'to must be a valid YYYY-MM-DD date.' });
    }
    if (from && to && from > to) {
      return res.status(400).json({ message: 'from must be on or before to.' });
    }

    if (type === 'admissions') {
      const values = [];
      const where = [];
      if (classLevel) {
        values.push(classLevel);
        where.push(`class_applied = $${values.length}`);
      }
      const result = await query(
        `select student_name, parent_name, phone, email, class_applied, status, submitted_at
         from public.admissions
         ${where.length ? `where ${where.join(' and ')}` : ''}
         order by submitted_at desc`,
        values
      );
      return sendCsv(res, 'admissions-report',
        [{ key: 'student_name', label: 'Student' }, { key: 'parent_name', label: 'Parent' }, { key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' }, { key: 'class_applied', label: 'Class' }, { key: 'status', label: 'Status' }, { key: 'submitted_at', label: 'Submitted' }],
        result.rows);
    }

    if (type === 'students') {
      const values = [];
      const where = ['active = true'];
      if (classLevel) {
        values.push(classLevel);
        where.push(`class_level = $${values.length}`);
      }
      const result = await query(
        `select name, admission_number, class_level, stream, gender, status
         from public.students
         where ${where.join(' and ')}
         order by class_level, name`,
        values
      );
      return sendCsv(res, 'students-report',
        [{ key: 'name', label: 'Student' }, { key: 'admission_number', label: 'Admission Number' }, { key: 'class_level', label: 'Class' }, { key: 'stream', label: 'Stream' }, { key: 'gender', label: 'Gender' }, { key: 'status', label: 'Status' }],
        result.rows);
    }

    if (type === 'fees') {
      const values = [];
      const where = [];
      if (classLevel) {
        values.push(classLevel);
        where.push(`s.class_level = $${values.length}`);
      }
      const result = await query(
        `select s.name as student_name, s.admission_number, s.class_level, b.academic_year, b.term,
                b.description, b.amount, b.amount_paid, b.balance, b.status
         from public.bills b
         join public.students s on s.id = b.student_id
         ${where.length ? `where ${where.join(' and ')}` : ''}
         order by b.academic_year desc, s.class_level, s.name`,
        values
      );
      return sendCsv(res, 'fees-report',
        [{ key: 'student_name', label: 'Student' }, { key: 'admission_number', label: 'Admission Number' }, { key: 'class_level', label: 'Class' }, { key: 'academic_year', label: 'Academic Year' }, { key: 'term', label: 'Term' }, { key: 'description', label: 'Description' }, { key: 'amount', label: 'Billed' }, { key: 'amount_paid', label: 'Paid' }, { key: 'balance', label: 'Balance' }, { key: 'status', label: 'Status' }],
        result.rows);
    }

    if (type === 'payments') {
      const values = [];
      const where = [];
      if (classLevel) {
        values.push(classLevel);
        where.push(`s.class_level = $${values.length}`);
      }
      const result = await query(
        `select s.name as student_name, s.admission_number, s.class_level, p.transaction_id,
                p.phone, p.amount, p.status, p.created_at
         from public.payments p
         join public.students s on s.id = p.student_id
         ${where.length ? `where ${where.join(' and ')}` : ''}
         order by p.created_at desc`,
        values
      );
      return sendCsv(res, 'payments-report',
        [{ key: 'student_name', label: 'Student' }, { key: 'admission_number', label: 'Admission Number' }, { key: 'class_level', label: 'Class' }, { key: 'transaction_id', label: 'Transaction ID' }, { key: 'phone', label: 'Phone' }, { key: 'amount', label: 'Amount' }, { key: 'status', label: 'Status' }, { key: 'created_at', label: 'Date' }],
        result.rows);
    }

    if (type === 'results') {
      const values = [];
      const where = [];
      if (classLevel) {
        values.push(classLevel);
        where.push(`s.class_level = $${values.length}`);
      }
      if (term) {
        values.push(term);
        where.push(`r.term = $${values.length}`);
      }
      const result = await query(
        `select s.name as student_name, s.admission_number, s.class_level, r.academic_year,
                r.term, r.subjects, r.total, r.grade, r.comments
         from public.results r
         join public.students s on s.id = r.student_id
         ${where.length ? `where ${where.join(' and ')}` : ''}
         order by s.class_level, r.total desc nulls last, s.name`,
        values
      );
      return sendCsv(res, 'results-report',
        [{ key: 'student_name', label: 'Student' }, { key: 'admission_number', label: 'Admission Number' }, { key: 'class_level', label: 'Class' }, { key: 'academic_year', label: 'Academic Year' }, { key: 'term', label: 'Term' }, { key: 'subjects', label: 'Subjects' }, { key: 'total', label: 'Total' }, { key: 'grade', label: 'Grade' }, { key: 'comments', label: 'Comments' }],
        result.rows);
    }

    if (type === 'attendance') {
      const values = [];
      const where = [];
      if (classLevel) {
        values.push(classLevel);
        where.push(`e.class_level = $${values.length}`);
      }
      if (from) {
        values.push(from);
        where.push(`a.attendance_date >= $${values.length}::date`);
      }
      if (to) {
        values.push(to);
        where.push(`a.attendance_date <= $${values.length}::date`);
      }
      const result = await query(
        `select s.name as student_name, s.admission_number, e.class_level,
                a.attendance_date, a.status, a.notes
         from public.attendance_records a
         join public.students s on s.id = a.student_id
         join public.student_enrollments e on e.id = a.enrollment_id
         ${where.length ? `where ${where.join(' and ')}` : ''}
         order by a.attendance_date desc, s.name`,
        values
      );
      return sendCsv(res, 'attendance-report',
        [{ key: 'student_name', label: 'Student' }, { key: 'admission_number', label: 'Admission Number' }, { key: 'class_level', label: 'Class' }, { key: 'attendance_date', label: 'Date' }, { key: 'status', label: 'Status' }, { key: 'notes', label: 'Reason' }],
        result.rows);
    }

    return res.status(400).json({ message: 'Unknown report type' });
  } catch (error) {
    console.error('Generate report error:', error.message);
    return res.status(500).json({ message: 'Failed to generate report' });
  }
});

module.exports = router;
