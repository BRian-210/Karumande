const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');
const {
  audit,
  query,
  students,
  teacherAssignments,
  withTransaction,
} = require('../data/repositories');

const router = express.Router();

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function cleanText(value, label, { required = false, max = 5000 } = {}) {
  const text = String(value ?? '').trim();
  if (required && !text) throw httpError(400, `${label} is required.`);
  if (text.length > max) throw httpError(400, `${label} must be ${max} characters or fewer.`);
  return text;
}

function normalizeAssessment(payload = {}) {
  const classLevel = cleanText(payload.classLevel, 'Class', { required: true, max: 120 });
  const studentId = cleanText(payload.studentId, 'Learner', { required: true, max: 80 });
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(studentId)) {
    throw httpError(400, 'Learner ID is invalid.');
  }
  const learningArea = cleanText(payload.learningArea, 'Learning area', { required: true, max: 160 });
  const assessmentDate = cleanText(payload.assessmentDate, 'Assessment date', { required: true, max: 10 });
  const parsedDate = new Date(`${assessmentDate}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(assessmentDate)
      || Number.isNaN(parsedDate.getTime())
      || parsedDate.toISOString().slice(0, 10) !== assessmentDate) {
    throw httpError(400, 'Assessment date must be a valid YYYY-MM-DD date.');
  }
  const status = cleanText(payload.status || 'draft', 'Status', { required: true, max: 20 });
  if (!['draft', 'submitted'].includes(status)) throw httpError(400, 'Status must be draft or submitted.');
  if (!Array.isArray(payload.criteriaResults)) throw httpError(400, 'Criterion results must be an array.');

  return {
    classLevel,
    studentId,
    learningArea,
    assessmentDate,
    assessmentType: cleanText(payload.assessmentType, 'Assessment type', { required: true, max: 160 }),
    term: cleanText(payload.term, 'Term', { max: 80 }) || null,
    strand: cleanText(payload.strand, 'Strand', { max: 250 }) || null,
    subStrand: cleanText(payload.subStrand, 'Sub-strand', { max: 250 }) || null,
    activity: cleanText(payload.activity, 'Activity', { max: 1000 }) || null,
    method: cleanText(payload.method, 'Assessment method', { max: 160 }) || null,
    observation: cleanText(payload.observation, 'Observation', { max: 5000 }) || null,
    evidenceReference: cleanText(payload.evidenceReference, 'Evidence reference', { max: 2000 }) || null,
    status,
    criteriaResults: payload.criteriaResults,
  };
}

function normalizeFramework(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.criteria)) {
    throw httpError(400, 'Framework must contain a criteria array.');
  }
  if (value.criteria.length < 1 || value.criteria.length > 50) {
    throw httpError(400, 'A framework must contain between 1 and 50 criteria.');
  }
  const ids = new Set();
  const criteria = value.criteria.map((item, index) => {
    const id = cleanText(item?.id, `Criterion ${index + 1} ID`, { required: true, max: 80 });
    const label = cleanText(item?.label, `Criterion ${index + 1} label`, { required: true, max: 250 });
    const category = cleanText(item?.category, `Criterion ${index + 1} category`, { max: 160 }) || null;
    if (!/^[a-zA-Z0-9_-]+$/.test(id) || ids.has(id)) {
      throw httpError(400, `Criterion ${index + 1} has an invalid or duplicate ID.`);
    }
    ids.add(id);
    if (!Array.isArray(item.options) || item.options.length < 1 || item.options.length > 30) {
      throw httpError(400, `Criterion "${label}" must have between 1 and 30 configurable options.`);
    }
    const options = [...new Set(item.options.map((option) => cleanText(option, 'Criterion option', { required: true, max: 160 })))];
    if (options.length !== item.options.length) {
      throw httpError(400, `Criterion "${label}" contains duplicate options.`);
    }
    return { id, label, category, options };
  });
  return { criteria };
}

function normalizeCriterionResults(results, framework, status) {
  const criteria = framework.criteria || [];
  const frameworkById = new Map(criteria.map((item) => [item.id, item]));
  const seen = new Set();
  const normalized = results.map((item) => {
    const criterionId = cleanText(item?.criterionId, 'Criterion ID', { required: true, max: 80 });
    const criterion = frameworkById.get(criterionId);
    if (!criterion || seen.has(criterionId)) {
      throw httpError(400, 'Criterion results must refer to unique criteria in the configured framework.');
    }
    seen.add(criterionId);
    const value = cleanText(item.value, 'Criterion outcome', { max: 160 });
    if (value && !criterion.options.includes(value)) {
      throw httpError(400, `The outcome for "${criterion.label}" is not in its configured options.`);
    }
    if (status === 'submitted' && !value) {
      throw httpError(400, `Complete the outcome for "${criterion.label}" before submitting.`);
    }
    return {
      criterionId,
      label: criterion.label,
      category: criterion.category,
      value: value || null,
      comment: cleanText(item.comment, 'Criterion comment', { max: 1000 }) || null,
    };
  });
  if (status === 'submitted' && criteria.some((criterion) => !seen.has(criterion.id))) {
    throw httpError(400, 'Complete every configured criterion before submitting.');
  }
  return normalized;
}

async function assertAssigned(user, classLevel, learningArea, client = null) {
  if (user.role !== 'teacher') return;
  const assignments = await teacherAssignments.listForTeacher(user.id, client);
  const assigned = assignments.some((item) => (
    String(item.classLevel).toLowerCase() === classLevel.toLowerCase()
      && String(item.subject).toLowerCase() === learningArea.toLowerCase()
  ));
  if (!assigned) throw httpError(403, 'You are not assigned to this class and learning area.');
}

function mapAssessment(row) {
  return {
    id: row.id,
    studentId: row.student_id,
    learnerName: row.student_name,
    admissionNumber: row.admission_number,
    classLevel: row.class_level,
    learningArea: row.learning_area,
    assessmentType: row.assessment_type,
    assessmentDate: row.assessment_date,
    term: row.term,
    strand: row.strand,
    subStrand: row.sub_strand,
    activity: row.activity,
    method: row.method,
    criteriaResults: row.criteria_results,
    frameworkSnapshot: row.framework_snapshot,
    observation: row.observation,
    evidenceReference: row.evidence_reference,
    status: row.status,
    teacherId: row.teacher_id,
    teacherName: row.teacher_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function listAssessments(user, filters = {}) {
  const values = [];
  const where = [];
  let index = 1;
  if (user.role === 'teacher') {
    const assignments = await teacherAssignments.listForTeacher(user.id);
    if (!assignments.length) return [];
    const assignmentClauses = assignments.map((assignment) => {
      values.push(assignment.classLevel, assignment.subject);
      const classParam = `$${index++}`;
      const areaParam = `$${index++}`;
      return `(ca.class_level = ${classParam} and lower(ca.learning_area) = lower(${areaParam}))`;
    });
    where.push(`(${assignmentClauses.join(' or ')})`);
  }
  for (const [field, value] of Object.entries(filters)) {
    if (value === undefined || value === null || value === '') continue;
    const column = {
      classLevel: 'ca.class_level',
      learningArea: 'ca.learning_area',
      studentId: 'ca.student_id',
      term: 'ca.term',
      status: 'ca.status',
    }[field];
    if (!column) continue;
    values.push(value);
    where.push(`${column} = $${index++}`);
  }
  values.push(Math.min(Math.max(Number(filters.limit) || 100, 1), 500));
  const result = await query(
    `select ca.*, s.name as student_name, s.admission_number, u.name as teacher_name
     from public.cbc_assessments ca
     join public.students s on s.id = ca.student_id
     left join public.users u on u.id = ca.teacher_id
     ${where.length ? `where ${where.join(' and ')}` : ''}
     order by ca.assessment_date desc, ca.created_at desc
     limit $${index}`,
    values
  );
  return result.rows.map(mapAssessment);
}

async function saveAssessment(user, payload, client, existing = null) {
  const data = normalizeAssessment(payload);
  await assertAssigned(user, data.classLevel, data.learningArea, client);
  const frameworkResult = await client.query(
    `select id, class_level, learning_area, criteria
     from public.cbc_assessment_frameworks
     where class_level = $1 and learning_area = $2 and active = true
     limit 1 for share`,
    [data.classLevel, data.learningArea]
  );
  const framework = frameworkResult.rows[0];
  if (!framework) throw httpError(409, 'No active assessment framework is configured for this class and learning area.');
  const criteriaResults = normalizeCriterionResults(data.criteriaResults, framework.criteria, data.status);
  const enrollment = await students.findEnrollmentForDate(data.studentId, data.assessmentDate, client);
  if (!enrollment) throw httpError(409, 'No enrollment exists for this learner on the assessment date.');
  if (String(enrollment.class_level).toLowerCase() !== data.classLevel.toLowerCase()) {
    throw httpError(403, 'The learner is not enrolled in the selected class on the assessment date.');
  }

  if (existing) {
    const result = await client.query(
      `update public.cbc_assessments
       set student_id = $2, enrollment_id = $3, framework_id = $4, class_level = $5,
           learning_area = $6, assessment_type = $7, assessment_date = $8, term = $9,
           strand = $10, sub_strand = $11, activity = $12, method = $13,
           criteria_results = $14::jsonb, framework_snapshot = $15::jsonb,
           observation = $16, evidence_reference = $17, status = $18
       where id = $1 returning *`,
      [
        existing.id,
        data.studentId,
        enrollment.id,
        framework.id,
        data.classLevel,
        data.learningArea,
        data.assessmentType,
        data.assessmentDate,
        data.term,
        data.strand,
        data.subStrand,
        data.activity,
        data.method,
        JSON.stringify(criteriaResults),
        JSON.stringify({ id: framework.id, criteria: framework.criteria.criteria }),
        data.observation,
        data.evidenceReference,
        data.status,
      ]
    );
    return result.rows[0];
  }
  const result = await client.query(
    `insert into public.cbc_assessments (
       student_id, enrollment_id, teacher_id, framework_id, class_level, learning_area, assessment_type,
       assessment_date, term, strand, sub_strand, activity, method, criteria_results,
       framework_snapshot, observation, evidence_reference, status
     ) values (
       $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15::jsonb, $16, $17, $18
     ) returning *`,
    [
      data.studentId,
      enrollment.id,
      user.id,
      framework.id,
      data.classLevel,
      data.learningArea,
      data.assessmentType,
      data.assessmentDate,
      data.term,
      data.strand,
      data.subStrand,
      data.activity,
      data.method,
      JSON.stringify(criteriaResults),
      JSON.stringify({ id: framework.id, criteria: framework.criteria.criteria }),
      data.observation,
      data.evidenceReference,
      data.status,
    ]
  );
  return result.rows[0];
}

router.get('/framework', requireAuth, requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const classLevel = cleanText(req.query.classLevel, 'Class', { required: true, max: 120 });
    const learningArea = cleanText(req.query.learningArea, 'Learning area', { required: true, max: 160 });
    await assertAssigned(req.user, classLevel, learningArea);
    const result = await query(
      `select id, class_level, learning_area, criteria, active, updated_at
       from public.cbc_assessment_frameworks
       where class_level = $1 and learning_area = $2
       limit 1`,
      [classLevel, learningArea]
    );
    const row = result.rows[0];
    return res.json({
      data: row ? {
        id: row.id,
        classLevel: row.class_level,
        learningArea: row.learning_area,
        criteria: row.criteria.criteria,
        active: row.active,
        updatedAt: row.updated_at,
      } : null,
    });
  } catch (error) {
    console.error('Get CBC assessment framework error:', error.message);
    return res.status(error.status || 500).json({ message: error.status ? error.message : 'Failed to load assessment framework.' });
  }
});

router.put('/framework', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    const classLevel = cleanText(req.body?.classLevel, 'Class', { required: true, max: 120 });
    const learningArea = cleanText(req.body?.learningArea, 'Learning area', { required: true, max: 160 });
    const criteria = normalizeFramework(req.body?.framework);
    const saved = await withTransaction(async (client) => {
      const result = await client.query(
        `insert into public.cbc_assessment_frameworks
           (class_level, learning_area, criteria, active, created_by)
         values ($1, $2, $3::jsonb, true, $4)
         on conflict (class_level, learning_area) do update
           set criteria = excluded.criteria, active = true
         returning *`,
        [classLevel, learningArea, JSON.stringify(criteria), req.user.id]
      );
      await audit.record({
        actorId: req.user.id,
        actorRole: req.user.role,
        action: 'cbc_assessment_framework.saved',
        entityType: 'cbc_assessment_framework',
        entityId: result.rows[0].id,
        after: { classLevel, learningArea, criteria },
      }, client);
      return result.rows[0];
    });
    return res.json({
      data: {
        id: saved.id,
        classLevel: saved.class_level,
        learningArea: saved.learning_area,
        criteria: saved.criteria.criteria,
        active: saved.active,
        updatedAt: saved.updated_at,
      },
    });
  } catch (error) {
    console.error('Save CBC assessment framework error:', error.message);
    return res.status(error.status || 500).json({ message: error.status ? error.message : 'Failed to save assessment framework.' });
  }
});

router.get('/', requireAuth, requireRole('admin', 'teacher'), async (req, res) => {
  try {
    if (req.query.status && !['draft', 'submitted'].includes(String(req.query.status))) {
      return res.status(400).json({ message: 'Status must be draft or submitted.' });
    }
    const data = await listAssessments(req.user, {
      classLevel: req.query.classLevel ? String(req.query.classLevel) : undefined,
      learningArea: req.query.learningArea ? String(req.query.learningArea) : undefined,
      studentId: req.query.studentId ? String(req.query.studentId) : undefined,
      term: req.query.term ? String(req.query.term) : undefined,
      status: req.query.status ? String(req.query.status) : undefined,
      limit: req.query.limit,
    });
    return res.json({ data });
  } catch (error) {
    console.error('List CBC assessments error:', error.message);
    return res.status(error.status || 500).json({ message: error.status ? error.message : 'Failed to load CBC assessments.' });
  }
});

router.post('/', requireAuth, requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const data = await withTransaction(async (client) => {
      const saved = await saveAssessment(req.user, req.body, client);
      await audit.record({
        actorId: req.user.id,
        actorRole: req.user.role,
        action: saved.status === 'submitted' ? 'cbc_assessment.submitted' : 'cbc_assessment.drafted',
        entityType: 'cbc_assessment',
        entityId: saved.id,
        after: {
          studentId: saved.student_id,
          classLevel: saved.class_level,
          learningArea: saved.learning_area,
          status: saved.status,
          criteriaResults: saved.criteria_results,
        },
      }, client);
      return saved;
    });
    return res.status(201).json(data);
  } catch (error) {
    console.error('Create CBC assessment error:', error.message);
    return res.status(error.status || 500).json({ message: error.status ? error.message : 'Failed to save CBC assessment.' });
  }
});

router.patch('/:id', requireAuth, requireRole('teacher'), async (req, res) => {
  try {
    if (req.user.role !== 'teacher') {
      return res.status(403).json({ message: 'Only teachers can edit their own CBC drafts.' });
    }
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(req.params.id)) {
      return res.status(400).json({ message: 'Assessment ID is invalid.' });
    }
    const saved = await withTransaction(async (client) => {
      const found = await client.query(
        `select * from public.cbc_assessments where id = $1 for update`,
        [req.params.id]
      );
      const existing = found.rows[0];
      if (!existing) throw httpError(404, 'CBC assessment not found.');
      if (String(existing.teacher_id) !== String(req.user.id)) {
        throw httpError(403, 'You can only edit CBC assessments that you created.');
      }
      if (existing.status === 'submitted') {
        throw httpError(409, 'Submitted assessments cannot be edited.');
      }
      const updated = await saveAssessment(req.user, req.body, client, existing);
      await audit.record({
        actorId: req.user.id,
        actorRole: req.user.role,
        action: updated.status === 'submitted' ? 'cbc_assessment.submitted' : 'cbc_assessment.updated',
        entityType: 'cbc_assessment',
        entityId: updated.id,
        before: { status: existing.status, criteriaResults: existing.criteria_results },
        after: { status: updated.status, criteriaResults: updated.criteria_results },
      }, client);
      return updated;
    });
    return res.json(saved);
  } catch (error) {
    console.error('Update CBC assessment error:', error.message);
    return res.status(error.status || 500).json({ message: error.status ? error.message : 'Failed to update CBC assessment.' });
  }
});

module.exports = router;
