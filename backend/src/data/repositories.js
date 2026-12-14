const bcrypt = require('bcryptjs');
const { getDB } = require('../config/db');
const { randomUUID, randomBytes, createHash } = require('crypto');
const { getFeeBreakdown, parseFeeSchedule } = require('../utils/term1FeeStructure2027');

const CONFIGURED_TERM1_ACADEMIC_YEARS = ['2027', '2027-2028'];
const CONFIGURED_TERM1_TERM = 'Term 1';
const CONFIGURED_TERM1_FEE_GROUPS = [
  { key: 'grade1To3', label: 'Grades 1–3', classLevels: ['Grade 1', 'Grade 2', 'Grade 3'] },
  { key: 'grade4To6', label: 'Grades 4–6', classLevels: ['Grade 4', 'Grade 5', 'Grade 6'] },
  { key: 'jss', label: 'JSS (Grades 7–9)', classLevels: ['Grade 7', 'Grade 8', 'Grade 9'] },
];
const CONFIGURED_TERM1_CLASS_LEVELS = CONFIGURED_TERM1_FEE_GROUPS.flatMap((group) => group.classLevels);

function db() {
  return getDB();
}

async function query(text, params = []) {
  return db().query(text, params);
}

const tableColumnCache = new Map();

async function getExistingColumn(tableName, columnNames) {
  const cacheKey = `${tableName}:${columnNames.join('|')}`;
  if (tableColumnCache.has(cacheKey)) return tableColumnCache.get(cacheKey);

  const result = await query(
    `
    select column_name
    from information_schema.columns
    where table_schema = 'public'
      and table_name = $1
      and column_name = any($2::text[])
    `,
    [tableName, columnNames]
  );

  const existing = new Set(result.rows.map((row) => row.column_name));
  const column = columnNames.find((name) => existing.has(name)) || null;
  tableColumnCache.set(cacheKey, column);
  return column;
}
async function createStudentAccount(student, client = null) {
    const executor = client || db();
    const admissionNumber = student.admissionNumber || student.admission_number;

    if (!student.id || !student.name || !admissionNumber) {
        throw new Error('Student id, name, and admission number are required to create a student login account.');
    }

    const passwordHash = await bcrypt.hash(
        admissionNumber,
        12
    );

    const user = await executor.query(
        `
        INSERT INTO public.users
        (
            id,
            name,
            email,
            password_hash,
            role,
            is_active,
            must_change_password,
            created_at,
            updated_at
        )
        VALUES
        ($1,$2,$3,$4,'student',true,false,NOW(),NOW())
        RETURNING id
        `,
        [
            randomUUID(),
            student.name,
            admissionNumber,
            passwordHash
        ]
    );

    await executor.query(
        `
        UPDATE public.students
        SET user_id=$1
        WHERE id=$2
        `,
        [
            user.rows[0].id,
            student.id
        ]
    );

    return user.rows[0];
}

function normalizeAcademicYear(value) {
  const year = String(value || new Date().getFullYear()).trim();
  if (!/^\d{4}(?:-\d{4})?$/.test(year)) {
    const error = new Error('academicYear must be YYYY or YYYY-YYYY');
    error.status = 400;
    throw error;
  }
  return year;
}

async function ensureStudentEnrollment(data, client = null) {
  const executor = client || db();
  const academicYear = normalizeAcademicYear(data.academicYear);
  const existing = await executor.query(
    `select * from public.student_enrollments where student_id = $1 and academic_year = $2 for update`,
    [data.studentId, academicYear]
  );
  if (existing.rows[0]) {
    const enrollment = existing.rows[0];
    if (enrollment.status !== 'active'
        || enrollment.class_level !== data.classLevel
        || String(enrollment.stream || '') !== String(data.stream || '')) {
      const error = new Error('An enrolment already exists for this student and academic year. Use the promotion workflow to change allocation.');
      error.status = 409;
      throw error;
    }
    return enrollment;
  }

  const result = await executor.query(
    `insert into public.student_enrollments (student_id, academic_year, class_level, stream, status, created_by)
     values ($1, $2, $3, $4, 'active', $5)
     returning *`,
    [data.studentId, academicYear, data.classLevel, data.stream || null, data.createdBy || null]
  );
  return result.rows[0];
}

async function createPendingGuardianRelationship(data, client) {
  const executor = client || db();
  const existingResult = await executor.query(
    `select * from public.guardian_relationships
     where student_id = $1 and guardian_user_id = $2 for update`,
    [data.studentId, data.guardianUserId]
  );
  const existing = existingResult.rows[0];
  if (existing?.status === 'verified') return { status: 'verified', token: null };

  const token = randomBytes(32).toString('hex');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  await executor.query(
    `insert into public.guardian_relationships (
       student_id, guardian_user_id, relationship, status, verification_token_hash,
       verification_expires_at, verified_at, verified_by, verification_method
     ) values ($1, $2, $3, 'pending', $4, now() + interval '24 hours', null, null, null)
     on conflict (student_id, guardian_user_id) do update
       set relationship = excluded.relationship,
           status = 'pending',
           verification_token_hash = excluded.verification_token_hash,
           verification_expires_at = excluded.verification_expires_at,
           verified_at = null,
           verified_by = null,
           verification_method = null`,
    [data.studentId, data.guardianUserId, data.relationship || 'Guardian', tokenHash]
  );
  return { status: 'pending', token };
}

async function setVerifiedGuardian(data, client = null) {
  const executor = client || db();
  const guardianResult = await executor.query(
    `select id, role, is_active from public.users where id = $1 for update`,
    [data.guardianUserId]
  );
  const guardian = guardianResult.rows[0];
  if (!guardian || guardian.role !== 'parent' || !guardian.is_active) {
    const error = new Error('Guardian must be an active parent account.');
    error.status = 400;
    throw error;
  }

  const studentResult = await executor.query(
    `select id, parent_id from public.students where id = $1 for update`,
    [data.studentId]
  );
  const student = studentResult.rows[0];
  if (!student) {
    const error = new Error('Student not found.');
    error.status = 404;
    throw error;
  }

  const previousGuardianId = student.parent_id;
  const otherVerifiedResult = await executor.query(
    `select guardian_user_id from public.guardian_relationships
     where student_id = $1 and guardian_user_id <> $2 and status = 'verified'
     for update`,
    [student.id, data.guardianUserId]
  );
  if ((previousGuardianId && String(previousGuardianId) !== String(data.guardianUserId)) || otherVerifiedResult.rows.length) {
    if (data.method === 'email_invitation') {
      const error = new Error('This learner already has a verified guardian. Contact the school to update the relationship.');
      error.status = 409;
      throw error;
    }
    if (previousGuardianId && String(previousGuardianId) !== String(data.guardianUserId)) {
      await executor.query(`update public.students set parent_id = null where id = $1`, [student.id]);
    }
    await executor.query(
      `update public.guardian_relationships set status = 'revoked' where student_id = $1 and guardian_user_id <> $2 and status = 'verified'`,
      [student.id, data.guardianUserId]
    );
    for (const relationship of otherVerifiedResult.rows) {
      await users.removeChild(relationship.guardian_user_id, student.id, executor);
    }
    if (previousGuardianId && String(previousGuardianId) !== String(data.guardianUserId)
        && !otherVerifiedResult.rows.some((item) => String(item.guardian_user_id) === String(previousGuardianId))) {
      await users.removeChild(previousGuardianId, student.id, executor);
    }
  }

  await executor.query(
    `insert into public.guardian_relationships (
       student_id, guardian_user_id, relationship, status, verification_token_hash,
       verification_expires_at, verified_at, verified_by, verification_method
     ) values ($1, $2, $3, 'verified', null, null, now(), $4, $5)
     on conflict (student_id, guardian_user_id) do update
       set relationship = excluded.relationship,
           status = 'verified',
           verification_token_hash = null,
           verification_expires_at = null,
           verified_at = now(),
           verified_by = excluded.verified_by,
           verification_method = excluded.verification_method`,
    [data.studentId, data.guardianUserId, data.relationship || 'Guardian', data.verifiedBy || null, data.method || 'school_admin']
  );
  await executor.query(`update public.students set parent_id = $2 where id = $1`, [student.id, data.guardianUserId]);
  await users.addChild(data.guardianUserId, student.id, executor);
  return { studentId: student.id, guardianUserId: data.guardianUserId, previousGuardianId };
}

async function createOrFindParentAccount(parent, client) {
  const email = String(parent.email || '').trim().toLowerCase();
  if (!email) throw new Error('A parent email is required to link the student to a parent account.');

  await client.query('select pg_advisory_xact_lock(hashtext($1))', [email]);
  const existingResult = await client.query(
    `select * from public.users where lower(email) = $1 limit 1 for update`,
    [email]
  );
  const existing = existingResult.rows[0];
  if (existing) {
    if (existing.role !== 'parent' || !existing.is_active) {
      const error = new Error('The admission contact email is already used by a non-parent or inactive account.');
      error.status = 409;
      throw error;
    }
    return {
      id: existing.id,
      name: existing.name,
      email: existing.email,
      created: false,
    };
  }

  const passwordHash = await bcrypt.hash(randomBytes(32).toString('hex'), 12);
  const createdResult = await client.query(
    `insert into public.users (
       id, name, email, phone, password_hash, role, is_active,
       must_change_password
     ) values ($1, $2, $3, $4, $5, 'parent', true, true)
     returning id, name, email`,
    [randomUUID(), parent.name, email, parent.phone || null, passwordHash]
  );
  return { ...createdResult.rows[0], created: true };
}
async function withTransaction(callback) {
  const client = await db().connect();
  try {
    await client.query('begin');
    const result = await callback(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

const audit = {
  async record(event, client = null) {
    const executor = client || db();
    const result = await executor.query(
      `insert into public.audit_logs (
         actor_id, actor_role, action, entity_type, entity_id,
         before_data, after_data, metadata
       ) values ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb)
       returning id`,
      [
        event.actorId || null,
        event.actorRole || null,
        event.action,
        event.entityType,
        event.entityId == null ? null : String(event.entityId),
        event.before == null ? null : JSON.stringify(event.before),
        event.after == null ? null : JSON.stringify(event.after),
        JSON.stringify(event.metadata || {}),
      ]
    );
    return result.rows[0];
  },
  async list(filters = {}) {
    const values = [];
    const where = [];
    let index = 1;
    if (filters.entityType) {
      where.push(`entity_type = $${index++}`);
      values.push(filters.entityType);
    }
    if (filters.entityId) {
      where.push(`entity_id = $${index++}`);
      values.push(String(filters.entityId));
    }
    if (filters.action) {
      where.push(`action = $${index++}`);
      values.push(filters.action);
    }
    const result = await query(
      `select * from public.audit_logs
       ${where.length ? `where ${where.join(' and ')}` : ''}
       order by created_at desc, id desc
       limit $${index++} offset $${index}`,
      [...values, Math.min(500, Math.max(1, Number(filters.limit) || 100)), Math.max(0, Number(filters.offset) || 0)]
    );
    return result.rows;
  },
};

async function ensureStudentBills(studentId, classLevel, academicYear, client = null, actor = {}) {
  const executor = client || db();
  const year = normalizeAcademicYear(academicYear);
  if (CONFIGURED_TERM1_ACADEMIC_YEARS.includes(year) && CONFIGURED_TERM1_CLASS_LEVELS.includes(classLevel)) {
    await syncConfiguredTerm1FeeStructures(executor, actor);
  }
  const structures = await executor.query(
    `select id, class_level, academic_year, term, amount, description
     from public.fee_structures
     where class_level = $1 and academic_year = $2
     order by term asc`,
    [classLevel, year]
  );
  if (!structures.rows.length) {
    const error = new Error(`No fee structure is configured for ${classLevel} in academic year ${year}.`);
    error.status = 409;
    throw error;
  }

  const created = [];
  for (const structure of structures.rows) {
    const result = await executor.query(
      `insert into public.bills (
         student_id, academic_year, term, description, amount, amount_paid, balance, status, fee_structure_id
       ) values ($1, $2, $3, $4, $5, 0, $5, 'pending', $6)
       on conflict (student_id, fee_structure_id) do nothing
       returning *`,
      [
        studentId,
        structure.academic_year,
        structure.term,
        structure.description || `School fees — ${structure.term}`,
        structure.amount,
        structure.id,
      ]
    );
    if (result.rows[0]) {
      created.push(mapBill(result.rows[0]));
      await audit.record({
        actorId: actor.actorId,
        actorRole: actor.actorRole,
        action: 'bill.generated',
        entityType: 'bill',
        entityId: result.rows[0].id,
        after: { studentId, academicYear: year, classLevel, term: structure.term, amount: Number(structure.amount), feeStructureId: structure.id },
      }, executor);
    }
  }
  return created;
}

async function syncConfiguredTerm1FeeStructures(client, actor = {}) {
  const configResult = await client.query(
    `select value from public.site_configs where key = $1 limit 1`,
    ['term1FeeStructure2027']
  );
  const schedule = parseFeeSchedule(configResult.rows[0]?.value);
  const groupAmounts = Object.fromEntries(
    CONFIGURED_TERM1_FEE_GROUPS.map((group) => [
      group.key,
      getFeeBreakdown(group.classLevels[0], schedule).total,
    ])
  );
  let updatedBillCount = 0;
  for (const academicYear of CONFIGURED_TERM1_ACADEMIC_YEARS) {
    for (const group of CONFIGURED_TERM1_FEE_GROUPS) {
      const sharedAmount = groupAmounts[group.key];
      const feeStructuresResult = await client.query(
        `select * from public.fee_structures
         where class_level = any($1::text[])
           and academic_year = $2
           and term = $3
         order by array_position($1::text[], class_level)
         for update`,
        [group.classLevels, academicYear, CONFIGURED_TERM1_TERM]
      );
      const feeStructuresByClass = new Map(
        feeStructuresResult.rows.map((structure) => [structure.class_level, structure])
      );

      for (const classLevel of group.classLevels) {
        const existing = feeStructuresByClass.get(classLevel);
        let structure = existing;

        if (!existing) {
          const inserted = await client.query(
            `insert into public.fee_structures (class_level, academic_year, term, amount, description)
             values ($1, $2, $3, $4, $5)
             on conflict (class_level, academic_year, term)
             do update set amount = excluded.amount
             returning *`,
            [
              classLevel,
              academicYear,
              CONFIGURED_TERM1_TERM,
              sharedAmount,
              `Shared ${group.label} fee structure`,
            ]
          );
          structure = inserted.rows[0];
        } else if (Number(existing.amount) !== sharedAmount) {
          const updated = await client.query(
            `update public.fee_structures set amount = $2 where id = $1 returning *`,
            [existing.id, sharedAmount]
          );
          structure = updated.rows[0];
        }

        if (!existing || Number(existing.amount) !== sharedAmount) {
          await audit.record({
            actorId: actor.actorId,
            actorRole: actor.actorRole || 'system',
            action: existing ? 'fee_structure.updated' : 'fee_structure.created',
            entityType: 'fee_structure',
            entityId: structure.id,
            before: existing ? {
              classLevel,
              academicYear,
              term: CONFIGURED_TERM1_TERM,
              amount: Number(existing.amount),
              description: existing.description,
            } : null,
            after: {
              classLevel,
              academicYear,
              term: CONFIGURED_TERM1_TERM,
              amount: sharedAmount,
              description: structure.description,
            },
            metadata: { sharedGroup: group.key },
          }, client);
        }
      }

      const billsResult = await client.query(
        `select b.*,
              coalesce(
                fs.class_level,
                (
                  select enrollment.class_level
                  from public.student_enrollments enrollment
                  where enrollment.student_id = b.student_id
                    and enrollment.academic_year = b.academic_year
                  order by case when enrollment.status = 'active' then 0 else 1 end
                  limit 1
                )
              ) as fee_class_level
         from public.bills b
         left join public.fee_structures fs
           on fs.id = b.fee_structure_id
          and fs.academic_year = b.academic_year
          and fs.term = b.term
         where b.academic_year = $1
           and b.term = $2
           and b.amount_paid = 0
           and (
             fs.class_level = any($3::text[])
             or (
               b.fee_structure_id is null
               and exists (
                 select 1
                 from public.student_enrollments enrollment
                 where enrollment.student_id = b.student_id
                   and enrollment.academic_year = b.academic_year
                   and enrollment.class_level = any($3::text[])
               )
             )
           )
           and not exists (
             select 1 from public.payments payment where payment.bill_id = b.id
           )
         order by b.id
         for update of b`,
        [academicYear, CONFIGURED_TERM1_TERM, group.classLevels]
      );
      for (const bill of billsResult.rows) {
        if (
          Number(bill.amount) === sharedAmount
          && Number(bill.balance) === sharedAmount
          && bill.status === 'pending'
        ) {
          continue;
        }

        const updatedResult = await client.query(
          `update public.bills
           set amount = $2, balance = $2, status = 'pending'
           where id = $1
           returning *`,
          [bill.id, sharedAmount]
        );
        const updated = updatedResult.rows[0];
        await audit.record({
          actorId: actor.actorId,
          actorRole: actor.actorRole || 'system',
          action: 'bill.standardized',
          entityType: 'bill',
          entityId: bill.id,
          before: {
            amount: Number(bill.amount),
            amountPaid: Number(bill.amount_paid),
            balance: Number(bill.balance),
            status: bill.status,
          },
          after: {
            amount: Number(updated.amount),
            amountPaid: Number(updated.amount_paid),
            balance: Number(updated.balance),
            status: updated.status,
          },
          metadata: {
            classLevel: bill.fee_class_level,
            academicYear: bill.academic_year,
            term: bill.term,
            sharedGroup: group.key,
          },
        }, client);
        updatedBillCount += 1;
      }
    }
  }

  return { amounts: groupAmounts, updatedBillCount };
}

async function syncFeeStructureBills(structureId, client = null, actor = {}) {
  const executor = client || db();
  const structureResult = await executor.query(
    `select * from public.fee_structures where id = $1 limit 1`,
    [structureId]
  );
  const structure = structureResult.rows[0];
  if (!structure) return null;

  const studentsResult = await executor.query(
    `select s.id
     from public.students s
     join public.student_enrollments e on e.student_id = s.id and e.status = 'active'
     where s.active = true and e.class_level = $1 and e.academic_year = $2`,
    [structure.class_level, structure.academic_year]
  );
  for (const student of studentsResult.rows) {
    const inserted = await executor.query(
      `insert into public.bills (
         student_id, academic_year, term, description, amount, amount_paid, balance, status, fee_structure_id
       ) values ($1, $2, $3, $4, $5, 0, $5, 'pending', $6)
       on conflict (student_id, fee_structure_id) do nothing
       returning id`,
      [
        student.id,
        structure.academic_year,
        structure.term,
        structure.description || `School fees — ${structure.term}`,
        structure.amount,
        structure.id,
      ]
    );
    if (inserted.rows[0]) {
      await audit.record({
        actorId: actor.actorId,
        actorRole: actor.actorRole,
        action: 'bill.generated',
        entityType: 'bill',
        entityId: inserted.rows[0].id,
        after: { studentId: student.id, academicYear: structure.academic_year, classLevel: structure.class_level, term: structure.term, amount: Number(structure.amount), feeStructureId: structure.id },
      }, executor);
    }
  }
  return studentsResult.rowCount;
}

function mapUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    passwordHash: row.password_hash,
    role: row.role,
    children: Array.isArray(row.children) ? row.children : [],
    passwordResetToken: row.password_reset_token,
    passwordResetExpires: row.password_reset_expires,
    isActive: row.is_active,
    mustChangePassword: row.must_change_password,
    lastLoginAt: row.last_login_at,
    failedLoginAttempts: row.failed_login_attempts,
    lockedUntil: row.locked_until,
    profilePhoto: row.profile_photo,
    employeeId: row.employee_id || row.teacher_code,
    teacherCode: row.teacher_code || row.employee_id,
    subjects: Array.isArray(row.subjects) ? row.subjects : [],
    classesAssigned: Array.isArray(row.classes_assigned) ? row.classes_assigned : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapStudent(row) {
  if (!row) return null;
  const student = {
    id: row.id,
    _id: row.id,
    userId: row.user_id, 
    name: row.name,
    admissionNumber: row.admission_number,
    classLevel: row.current_class_level || row.class_level,
    stream: row.current_stream || row.stream,
    academicYear: row.academic_year || null,
    enrollmentId: row.active_enrollment_id || row.enrollment_id || null,
    gender: row.gender,
    dob: row.dob ? new Date(row.dob) : null,
    parent: row.parent_id || null,
    status: row.status,
    active: row.active,
    photo: row.photo,
    previousSchool: row.previous_school,
    medicalInfo: row.medical_info,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };

  if (row.parent_name || row.parent_email || row.parent_role || row.parent_phone) {
    student.parent = {
      id: row.parent_id,
      _id: row.parent_id,
      name: row.parent_name,
      email: row.parent_email,
      phone: row.parent_phone,
      role: row.parent_role,
    };
  }

  return student;
}

function mapAdmission(row) {
  if (!row) return null;
  const photo = typeof row.photo === 'string' ? JSON.parse(row.photo) : row.photo;
  const admission = {
    id: row.id,
    _id: row.id,
    parentName: row.parent_name,
    phone: row.phone,
    email: row.email,
    relationship: row.relationship,
    studentName: row.student_name,
    gender: row.gender,
    dob: row.dob ? new Date(row.dob) : null,
    classApplied: row.class_applied,
    stream: row.stream || null,
    academicYear: row.academic_year || null,
    previousSchool: row.previous_school,
    medicalInfo: row.medical_info,
    photo,
    birthCertificate: row.birth_certificate,
    transferLetter: row.transfer_letter,
    status: row.status,
    submittedAt: row.submitted_at,
    reviewedAt: row.reviewed_at,
    reviewedBy: row.reviewed_by,
    student: row.student_id,
    admissionNumber: row.admission_number,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };

  if (row.reviewed_by_name || row.reviewed_by_email) {
    admission.reviewedBy = {

      id: row.reviewed_by,
      _id: row.reviewed_by,
      name: row.reviewed_by_name,
      email: row.reviewed_by_email,
    };
  }

  if (row.linked_student_name || row.linked_student_class_level || row.linked_student_admission_number) {
    admission.student = {
      id: row.student_id,
      _id: row.student_id,
      name: row.linked_student_name,
      admissionNumber: row.linked_student_admission_number,
      classLevel: row.linked_student_class_level,
      gender: row.linked_student_gender,
      dob: row.linked_student_dob ? new Date(row.linked_student_dob) : null,
      photo: row.linked_student_photo,
    };
  }

  return admission;
}

function mapBill(row) {
  if (!row) return null;
  const bill = {
    id: row.id,
    _id: row.id,
    student: row.student_id,
    academicYear: row.academic_year || null,
    term: row.term,
    description: row.description,
    amount: Number(row.amount),
    amountPaid: Number(row.amount_paid),
    balance: Number(row.balance),
    status: row.status,
    feeStructureId: row.fee_structure_id || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (row.student_name || row.student_class_level || row.student_parent_id) {
    bill.student = {
      id: row.student_id,
      _id: row.student_id,
      name: row.student_name,
      classLevel: row.student_class_level,
      parent: row.student_parent_id,
    };
  }
  return bill;
}

function mapPayment(row) {
  if (!row) return null;
  return {
    id: row.id,
    _id: row.id,
    student: row.student_id ? {
      id: row.student_id,
      _id: row.student_id,
      name: row.student_name,
      classLevel: row.student_class_level,
      parent: row.student_parent_id,
    } : row.student_id,
    bill: row.bill_id ? {
      id: row.bill_id,
      _id: row.bill_id,
      term: row.bill_term,
    } : row.bill_id,
    transactionId: row.transaction_id,
    merchantRequestId: row.merchant_request_id,
    checkoutRequestId: row.checkout_request_id,
    phone: row.phone,
    amount: Number(row.amount),
    status: row.status,
    method: row.raw_callback?.method || 'M-Pesa',
    note: row.raw_callback?.note || null,
    rawCallback: row.raw_callback,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapResult(row) {
  if (!row) return null;
  const result = {
    id: row.id,
    _id: row.id,
    student: row.student_id,
    enrollmentId: row.enrollment_id,
    assessmentId: row.assessment_id,
    academicYear: row.academic_year,
    classLevel: row.enrollment_class_level || null,
    term: row.term,
    subjects: Array.isArray(row.subjects) ? row.subjects : [],
    total: row.total === null ? null : Number(row.total),
    grade: row.grade,
    comments: row.comments,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (row.student_name || row.student_class_level || row.student_admission_number) {
    result.student = {
      id: row.student_id,
      _id: row.student_id,
      name: row.student_name,
      classLevel: row.enrollment_class_level || row.student_class_level,
      parent: row.student_parent_id,
      admissionNumber: row.student_admission_number,
      userId: row.student_user_id,
    };
  }
  return result;
}

function mapAnnouncement(row) {
  if (!row) return null;
  return {
    id: row.id,
    _id: row.id,
    title: row.title,
    body: row.body,
    audience: row.audience,
    startDate: row.start_date,
    endDate: row.end_date,
    active: row.active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapFeeStructure(row) {
  if (!row) return null;
  return {
    id: row.id,
    _id: row.id,
    classLevel: row.class_level,
    academicYear: row.academic_year,
    term: row.term,
    amount: Number(row.amount),
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapContentBlock(row) {
  if (!row) return null;
  return {
    id: row.id,
    _id: row.id,
    key: row.key,
    value: row.value,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapGalleryImage(row) {
  if (!row) return null;
  return {
    id: row.id,
    _id: row.id,
    title: row.title,
    description: row.description,
    imageUrl: row.image_url,
    storageBucket: row.storage_bucket,
    storagePath: row.storage_path,
    uploadedBy: row.uploaded_by,
    active: row.active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapResultDueDate(row) {
  if (!row) return null;
  return {
    id: row.id,
    _id: row.id,
    classLevel: row.class_level,
    term: row.term,
    subject: row.subject,
    dueDate: row.due_date,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSiteConfig(row) {
  if (!row) return null;
  return {
    id: row.id,
    _id: row.id,
    key: row.key,
    value: row.value,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const users = {
  async findById(id, options = {}) {
    const includePasswordHash = options.includePasswordHash === true;
    const result = await query(
      `select * from public.users where id = $1 limit 1`,
      [id]
    );
    const user = mapUser(result.rows[0]);
    if (!user) return null;
    if (!includePasswordHash) delete user.passwordHash;
    return user;
  },

  async findByEmail(email, options = {}) {
    const includePasswordHash = options.includePasswordHash === true;
    const result = await query(
      `select * from public.users where lower(email) = lower($1) limit 1`,
      [email]
    );
    const user = mapUser(result.rows[0]);
    if (!user) return null;
    if (!includePasswordHash) delete user.passwordHash;
    return user;
  },

  async findByPhone(phone, options = {}) {
    const includePasswordHash = options.includePasswordHash === true;
    const normalized = String(phone || '').trim();
    if (!normalized) return null;

    const result = await query(
      `select * from public.users where phone = $1 limit 1`,
      [normalized]
    );
    const user = mapUser(result.rows[0]);
    if (!user) return null;
    if (!includePasswordHash) delete user.passwordHash;
    return user;
  },

  async findByTeacherCode(teacherCode, options = {}) {
    const includePasswordHash = options.includePasswordHash === true;
    const normalized = String(teacherCode || '').trim();
    if (!normalized) return null;
    const teacherCodeColumn = await getExistingColumn('users', ['teacher_code', 'employee_id']);

    if (!teacherCodeColumn) {
      throw new Error('Teacher login is not configured: users.teacher_code column is missing.');
    }

    const result = await query(
      `select *
       from public.users
       where role = 'teacher'
         and lower(${teacherCodeColumn}) = lower($1)
       limit 1`,
      [normalized]
    );

    const user = mapUser(result.rows[0]);
    if (!user) return null;
    if (!includePasswordHash) delete user.passwordHash;
    return user;
  },

  // ✅ NEW: Added for password reset
   async findByResetToken(token) {
    if (!token) return null;

    const result = await query(
      `SELECT * FROM public.users 
       WHERE password_reset_token = $1 
         AND password_reset_expires > NOW() 
         AND is_active = true 
       LIMIT 1`,
      [token]
    );

    const user = mapUser(result.rows[0]);
    return user;
  },

  async create(data, client = null) {
    const executor = client || db();
    const passwordHash = await bcrypt.hash(data.passwordHash, 12);
    const result = await executor.query(
      `insert into public.users (
         name, email, phone, password_hash, role, children, is_active, 
         must_change_password, profile_photo, employee_id, subjects, classes_assigned
       ) values ($1, lower($2), $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11::jsonb, $12::jsonb)
       returning *`,
      [
        data.name,
        data.email,
        data.phone || null,
        passwordHash,
        data.role || 'student',
        JSON.stringify(data.children || []),
        data.isActive !== false,
        data.mustChangePassword === true,
        data.profilePhoto || null,
        data.employeeId || null,
        JSON.stringify(data.subjects || []),
        JSON.stringify(data.classesAssigned || []),
      ]
    );
    return mapUser(result.rows[0]);
  },

  async countActiveAdmins() {
    const result = await query(
      `select count(*)::int as count
       from public.users
       where role = 'admin' and is_active = true`
    );
    return result.rows[0]?.count || 0;
  },

  async updateLastLogin(id, client = null) {
    const executor = client || db();
    await executor.query(
      `update public.users
       set last_login_at = now()
       where id = $1`,
      [id]
    );
  },

  async updatePassword(id, newPassword, options = {}, client = null) {
    const executor = client || db();
    const passwordHash = await bcrypt.hash(newPassword, 12);
    const result = await executor.query(
      `update public.users
       set password_hash = $2,
           must_change_password = $3
       where id = $1
       returning *`,
      [id, passwordHash, options.mustChangePassword === true]
    );
    return mapUser(result.rows[0]);
  },

  async update(id, patch, client = null) {
    const executor = client || db();
    const fields = [];
    const values = [id];
    let index = 2;
    const map = {
      name: 'name',
      email: 'email',
      phone: 'phone',
      role: 'role',
      children: 'children',
      isActive: 'is_active',
      mustChangePassword: 'must_change_password',
      profilePhoto: 'profile_photo',
      employeeId: 'employee_id',
      subjects: 'subjects',
      classesAssigned: 'classes_assigned',
      password_reset_token: 'password_reset_token',
      password_reset_expires: 'password_reset_expires',
    };
    for (const [key, column] of Object.entries(map)) {
      if (patch[key] !== undefined) {
        fields.push(`${column} = $${index}`);
        values.push(
          key === 'children' || key === 'subjects' || key === 'classesAssigned'
            ? JSON.stringify(patch[key] || [])
            : patch[key]
        );
        index += 1;
      }
    }
    if (patch.passwordHash !== undefined) {
      fields.push(`password_hash = $${index}`);
      values.push(await bcrypt.hash(patch.passwordHash, 12));
      index += 1;
    }
    if (fields.length === 0) {
      return this.findById(id, { includePasswordHash: true });
    }
    const result = await executor.query(
      `update public.users
       set ${fields.join(', ')}
       where id = $1
       returning *`,
      values
    );
    return mapUser(result.rows[0]);
  },

  async addChild(parentId, studentId, client = null) {
    const executor = client || db();
    await executor.query(
      `update public.users
       set children = case
         when children @> jsonb_build_array($2::text) then children
         else children || jsonb_build_array($2::text)
       end
       where id = $1 and role = 'parent' and is_active = true`,
      [parentId, String(studentId)]
    );
  },
  async removeChild(parentId, studentId, client = null) {
    const executor = client || db();
    await executor.query(
      `update public.users
       set children = coalesce((
         select jsonb_agg(child.value)
         from jsonb_array_elements_text(coalesce(public.users.children, '[]'::jsonb)) as child(value)
         where child.value <> $2::text
       ), '[]'::jsonb)
       where id = $1`,
      [parentId, String(studentId)]
    );
  },
};

const teacherAssignments = {
  async listForTeacher(teacherId, client = null) {
    const executor = client || db();
    const result = await executor.query(
      `select ta.id, ta.teacher_id, ta.subject, ta.class_level, ta.active, ta.assigned_by, ta.created_at
       from public.teacher_assignments ta
       join public.users teacher on teacher.id = ta.teacher_id and teacher.role = 'teacher' and teacher.is_active = true
       where ta.teacher_id = $1 and ta.active = true
       order by ta.class_level asc, ta.subject asc`,
      [teacherId]
    );
    return result.rows.map((row) => ({
      id: row.id,
      teacherId: row.teacher_id,
      subject: row.subject,
      classLevel: row.class_level,
      active: row.active,
      assignedBy: row.assigned_by,
      createdAt: row.created_at,
    }));
  },
  async assign({ teacherId, subject, classLevel, assignedBy }, client = null) {
    const executor = client || db();
    const result = await executor.query(
      `insert into public.teacher_assignments (teacher_id, subject, class_level, active, assigned_by)
       values ($1, $2, $3, true, $4)
       on conflict (teacher_id, subject, class_level) do update
         set active = true, assigned_by = excluded.assigned_by
       returning *`,
      [teacherId, subject, classLevel, assignedBy || null]
    );
    return result.rows[0];
  },
  async revoke(id, teacherId, client = null) {
    const executor = client || db();
    const result = await executor.query(
      `update public.teacher_assignments set active = false
       where id = $1 and teacher_id = $2 and active = true returning *`,
      [id, teacherId]
    );
    return result.rows[0] || null;
  },
};

const students = {
  async findById(id, options = {}) {
    const withParent = options.withParent === true;
    const includeAdmissionParentContacts = options.includeAdmissionParentContacts === true;
    const admissionContactJoin = includeAdmissionParentContacts
      ? `left join public.admissions admission_contact
           on admission_contact.student_id = s.id and admission_contact.status = 'accepted'`
      : '';
    const parentName = includeAdmissionParentContacts
      ? `coalesce(nullif(btrim(admission_contact.parent_name), ''), u.name)`
      : 'u.name';
    const parentEmail = includeAdmissionParentContacts
      ? `coalesce(nullif(btrim(admission_contact.email), ''), u.email)`
      : 'u.email';
    const parentPhone = includeAdmissionParentContacts
      ? `coalesce(nullif(btrim(admission_contact.phone), ''), u.phone)`
      : 'u.phone';
    const executor = options.client || db();
    const result = await executor.query(
      `select s.*,
              e.id as active_enrollment_id,
              e.academic_year,
              e.class_level as current_class_level,
              e.stream as current_stream,
              u.id as parent_id,
              ${parentName} as parent_name,
              ${parentEmail} as parent_email,
              ${parentPhone} as parent_phone,
              u.role as parent_role
       from public.students s
       left join public.student_enrollments e on e.student_id = s.id and e.status = 'active'
       left join public.users u on u.id = s.parent_id and u.role = 'parent' and u.is_active = true
       ${admissionContactJoin}
       where s.id = $1
       limit 1`,
      [id]
    );
    const student = mapStudent(result.rows[0]);
    if (!student) return null;
    if (!withParent && student.parent && typeof student.parent === 'object') {
      student.parent = student.parent.id;
    }
    return student;
  },

  async findByAdmissionNumber(admissionNumber) {
    const result = await query(
      `select *
       from public.students
       where admission_number = $1
       limit 1`,
      [admissionNumber]
    );
    return mapStudent(result.rows[0]);
  },

  async list(filters = {}) {
    const values = [];
    const where = [];
    let index = 1;
    const includeAdmissionParentContacts = filters.includeAdmissionParentContacts === true;
    const admissionContactJoin = includeAdmissionParentContacts
      ? `left join public.admissions admission_contact
           on admission_contact.student_id = s.id and admission_contact.status = 'accepted'`
      : '';
    const parentName = includeAdmissionParentContacts
      ? `coalesce(nullif(btrim(admission_contact.parent_name), ''), u.name)`
      : 'u.name';
    const parentEmail = includeAdmissionParentContacts
      ? `coalesce(nullif(btrim(admission_contact.email), ''), u.email)`
      : 'u.email';
    const parentPhone = includeAdmissionParentContacts
      ? `coalesce(nullif(btrim(admission_contact.phone), ''), u.phone)`
      : 'u.phone';

    if (filters.active !== undefined) {
      where.push(`s.active = $${index++}`);
      values.push(filters.active);
    }
    if (filters.parentId) {
      where.push(`exists (
        select 1 from public.guardian_relationships g
        join public.users guardian on guardian.id = g.guardian_user_id and guardian.role = 'parent' and guardian.is_active = true
        where g.student_id = s.id and g.guardian_user_id = $${index++} and g.status = 'verified'
      )`);
      values.push(filters.parentId);
    }
    if (filters.classLevel) {
      where.push(`coalesce(e.class_level, s.class_level) = $${index++}`);
      values.push(filters.classLevel);
    }
    if (filters.classLevels) {
      if (filters.classLevels.length) {
        where.push(`coalesce(e.class_level, s.class_level) = any($${index++}::text[])`);
        values.push(filters.classLevels);
      } else {
        where.push('false');
      }
    }
    if (filters.studentId) {
      where.push(`s.id = $${index++}`);
      values.push(filters.studentId);
    }
    if (filters.userId) {
      where.push(`s.user_id = $${index++}`);
      values.push(filters.userId);
    }
    if (filters.search) {
      where.push(`(s.name ilike $${index} or coalesce(s.admission_number, '') ilike $${index})`);
      values.push(`%${filters.search}%`);
      index += 1;
    }
    if (filters.ids?.length) {
      where.push(`s.id = any($${index}::uuid[])`);
      values.push(filters.ids);
      index += 1;
    }

    const allowedOrderBy = {
      name: 's.name asc',
      name_desc: 's.name desc',
      newest: 's.created_at desc',
    };
    const orderBy = allowedOrderBy[filters.orderBy] || 's.name asc';
    const safeLimit = Number.isFinite(filters.limit)
      ? Math.max(1, Math.min(100, Math.trunc(filters.limit)))
      : 50;
    const safeOffset = Number.isFinite(filters.offset)
      ? Math.max(0, Math.trunc(filters.offset))
      : 0;
    const limit = ` limit ${safeLimit}`;
    const offset = ` offset ${safeOffset}`;
    const result = await query(
      `select s.*,
              e.id as active_enrollment_id,
              e.academic_year,
              e.class_level as current_class_level,
              e.stream as current_stream,
              u.id as parent_id,
              ${parentName} as parent_name,
              ${parentEmail} as parent_email,
              ${parentPhone} as parent_phone,
              u.role as parent_role
       from public.students s
       left join public.student_enrollments e on e.student_id = s.id and e.status = 'active'
       left join public.users u on u.id = s.parent_id and u.role = 'parent' and u.is_active = true
       ${admissionContactJoin}
       ${where.length ? `where ${where.join(' and ')}` : ''}
       order by ${orderBy}${limit}${offset}`,
      values
    );
    return result.rows.map(mapStudent);
  },

  async count(filters = {}) {
    const values = [];
    const where = [];
    let index = 1;
    if (filters.active !== undefined) {
      where.push(`active = $${index++}`);
      values.push(filters.active);
    }
    if (filters.parentId) {
      where.push(`exists (
        select 1 from public.guardian_relationships g
        join public.users guardian on guardian.id = g.guardian_user_id and guardian.role = 'parent' and guardian.is_active = true
        where g.student_id = public.students.id and g.guardian_user_id = $${index++} and g.status = 'verified'
      )`);
      values.push(filters.parentId);
    }
    if (filters.classLevel) {
      where.push(`class_level = $${index++}`);
      values.push(filters.classLevel);
    }
    if (filters.search) {
      where.push(`(name ilike $${index} or coalesce(admission_number, '') ilike $${index})`);
      values.push(`%${filters.search}%`);
      index += 1;
    }
    if (filters.ids?.length) {
      where.push(`id = any($${index}::uuid[])`);
      values.push(filters.ids);
      index += 1;
    }
    const result = await query(
      `select count(*)::int as count
       from public.students
       ${where.length ? `where ${where.join(' and ')}` : ''}`,
      values
    );
    return result.rows[0]?.count || 0;
  },

  async create(data, client = null) {
    const executor = client || db();
    const result = await executor.query(
      `insert into public.students (
         name, admission_number, class_level, stream, gender, dob, parent_id, status, active, photo, previous_school, medical_info
       ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       returning *`,
      [
        data.name,
        data.admissionNumber || null,
        data.classLevel,
        data.stream || null,
        data.gender,
        data.dob,
        data.parent || null,
        data.status || 'active',
        data.active !== false,
        data.photo || null,
        data.previousSchool || null,
        data.medicalInfo || null,
      ]
    );
    return mapStudent(result.rows[0]);
  },

  async update(id, patch, client = null) {
    const executor = client || db();
    const fields = [];
    const values = [id];
    let index = 2;
    const map = {
      name: 'name',
      admissionNumber: 'admission_number',
      classLevel: 'class_level',
      stream: 'stream',
      gender: 'gender',
      dob: 'dob',
      parent: 'parent_id',
      status: 'status',
      active: 'active',
      photo: 'photo',
      previousSchool: 'previous_school',
      medicalInfo: 'medical_info',
    };
    Object.entries(map).forEach(([key, column]) => {
      if (patch[key] !== undefined) {
        fields.push(`${column} = $${index++}`);
        values.push(patch[key]);
      }
    });
    if (!fields.length) return this.findById(id, { client });
    const result = await executor.query(
      `update public.students
       set ${fields.join(', ')}
       where id = $1
       returning *`,
      values
    );
    return mapStudent(result.rows[0]);
  },

  async distinctIdsByParent(parentId) {
    const result = await query(
      `select s.id
       from public.students s
       join public.guardian_relationships g on g.student_id = s.id and g.status = 'verified'
       join public.users u on u.id = g.guardian_user_id and u.role = 'parent' and u.is_active = true
       where g.guardian_user_id = $1`,
      [parentId]
    );
    return result.rows.map((row) => row.id);
  },
  async findActiveEnrollment(studentId, client = null) {
    const executor = client || db();
    const result = await executor.query(
      `select * from public.student_enrollments
       where student_id = $1 and status = 'active'
       limit 1 for update`,
      [studentId]
    );
    return result.rows[0] || null;
  },
  async findEnrollmentForYear(studentId, academicYear, client = null) {
    const executor = client || db();
    const year = normalizeAcademicYear(academicYear);
    const result = await executor.query(
      `select * from public.student_enrollments
       where student_id = $1 and academic_year = $2 and status = 'active'
       limit 1 for update`,
      [studentId, year]
    );
    return result.rows[0] || null;
  },
  async findEnrollmentForDate(studentId, date, client = null) {
    const executor = client || db();
    const year = Number(String(date).slice(0, 4));
    const result = await executor.query(
      `select * from public.student_enrollments
       where student_id = $1 and status in ('active', 'completed')
         and (academic_year = $2::text
           or split_part(academic_year, '-', 1)::int = $2
           or (position('-' in academic_year) > 0 and split_part(academic_year, '-', 2)::int = $2))
       order by (status = 'active') desc, created_at desc
       limit 1 for update`,
      [studentId, year]
    );
    return result.rows[0] || null;
  },

  async summaryCounts(year) {
    const result = await query(
      `select
         count(*) filter (where active = true)::int as total,
         count(*) filter (where active = true and gender = 'Male')::int as boys,
         count(*) filter (where active = true and gender = 'Female')::int as girls,
         count(*) filter (
           where active = true
             and created_at >= make_timestamptz($1, 1, 1, 0, 0, 0)
             and created_at < make_timestamptz($1 + 1, 1, 1, 0, 0, 0)
         )::int as new_this_year
       from public.students`,
      [year]
    );
    return result.rows[0];
  },

  async byGrade() {
    const result = await query(
      `select class_level, gender, count(*)::int as count
       from public.students
       where active = true
       group by class_level, gender`
    );
    return result.rows;
  },
};

const announcements = {
  async listActive({ audience, limit, offset }) {
    const values = [new Date()];
    let where = `where active = true
      and (start_date is null or start_date <= $1)
      and (end_date is null or end_date >= $1)`;
    if (audience) {
      values.push(audience);
      where += ` and audience = $${values.length}`;
    }
    const items = await query(
      `select *
       from public.announcements
       ${where}
       order by created_at desc
       limit ${Number(limit)} offset ${Number(offset)}`,
      values
    );
    const total = await query(
      `select count(*)::int as count
       from public.announcements
       ${where}`,
      values
    );
    return { items: items.rows.map(mapAnnouncement), total: total.rows[0]?.count || 0 };
  },
  async create(data) {
    const result = await query(
      `insert into public.announcements (title, body, audience, start_date, end_date, active)
       values ($1, $2, $3, $4, $5, coalesce($6, true))
       returning *`,
      [data.title, data.body, data.audience || 'public', data.startDate || null, data.endDate || null, data.active]
    );
    return mapAnnouncement(result.rows[0]);
  },
  async update(id, patch) {
    const fields = [];
    const values = [id];
    let index = 2;
    const map = { title: 'title', body: 'body', audience: 'audience', startDate: 'start_date', endDate: 'end_date', active: 'active' };
    Object.entries(map).forEach(([key, column]) => {
      if (patch[key] !== undefined) {
        fields.push(`${column} = $${index++}`);
        values.push(patch[key]);
      }
    });
    if (!fields.length) {
      const existing = await query(`select * from public.announcements where id = $1 limit 1`, [id]);
      return mapAnnouncement(existing.rows[0]);
    }
    const result = await query(`update public.announcements set ${fields.join(', ')} where id = $1 returning *`, values);
    return mapAnnouncement(result.rows[0]);
  },
  async delete(id) {
    const result = await query(`delete from public.announcements where id = $1 returning *`, [id]);
    return mapAnnouncement(result.rows[0]);
  },
};

const feeStructures = {
  async syncConfiguredTerm1(client, actor = {}) {
    return syncConfiguredTerm1FeeStructures(client, actor);
  },
  async list(filters = {}) {
    const values = [];
    const where = [];
    if (filters.academicYear) {
      values.push(normalizeAcademicYear(filters.academicYear));
      where.push(`academic_year = $${values.length}`);
    }
    if (filters.classLevel) {
      values.push(filters.classLevel);
      where.push(`class_level = $${values.length}`);
    }
    const result = await query(
      `select * from public.fee_structures ${where.length ? `where ${where.join(' and ')}` : ''}
       order by academic_year desc, class_level asc, term asc`, values
    );
    return result.rows.map(mapFeeStructure);
  },
  async findOne({ classLevel, term, academicYear }) {
    const year = normalizeAcademicYear(academicYear);
    const result = await query(
      `select * from public.fee_structures where class_level = $1 and term = $2 and academic_year = $3 limit 1`,
      [classLevel, term, year]
    );
    return mapFeeStructure(result.rows[0]);
  },
  async findAnyByClass(classLevel, academicYear) {
    const year = normalizeAcademicYear(academicYear);
    const result = await query(
      `select * from public.fee_structures where class_level = $1 and academic_year = $2 order by updated_at desc limit 1`,
      [classLevel, year]
    );
    return mapFeeStructure(result.rows[0]);
  },
  async create(data) {
    return withTransaction(async (client) => {
      const result = await client.query(
        `insert into public.fee_structures (class_level, academic_year, term, amount, description)
         values ($1, $2, $3, $4, $5)
         returning *`,
        [data.classLevel, normalizeAcademicYear(data.academicYear), data.term, data.amount, data.description || null]
      );
      await syncFeeStructureBills(result.rows[0].id, client, { actorId: data.actorId, actorRole: data.actorRole });
      await audit.record({
        actorId: data.actorId,
        actorRole: data.actorRole,
        action: 'fee_structure.created',
        entityType: 'fee_structure',
        entityId: result.rows[0].id,
        after: { classLevel: result.rows[0].class_level, academicYear: result.rows[0].academic_year, term: result.rows[0].term, amount: Number(result.rows[0].amount) },
      }, client);
      if (
        CONFIGURED_TERM1_ACADEMIC_YEARS.includes(result.rows[0].academic_year)
        && result.rows[0].term === CONFIGURED_TERM1_TERM
        && CONFIGURED_TERM1_CLASS_LEVELS.includes(result.rows[0].class_level)
      ) {
        await syncConfiguredTerm1FeeStructures(client, { actorId: data.actorId, actorRole: data.actorRole });
      }
      const current = await client.query(`select * from public.fee_structures where id = $1 limit 1`, [result.rows[0].id]);
      return mapFeeStructure(current.rows[0]);
    });
  },
  async update(id, patch) {
    return withTransaction(async (client) => {
      const beforeResult = await client.query(`select * from public.fee_structures where id = $1 for update`, [id]);
      if (!beforeResult.rows[0]) return null;
      const before = beforeResult.rows[0];
      const fields = [];
      const values = [id];
      let index = 2;
      if (patch.amount !== undefined) {
        fields.push(`amount = $${index++}`);
        values.push(patch.amount);
      }
      if (patch.description !== undefined) {
        fields.push(`description = $${index++}`);
        values.push(patch.description);
      }
      const result = fields.length
        ? await client.query(`update public.fee_structures set ${fields.join(', ')} where id = $1 returning *`, values)
        : beforeResult;
      await syncFeeStructureBills(id, client, { actorId: patch.actorId, actorRole: patch.actorRole });
      await audit.record({
        actorId: patch.actorId,
        actorRole: patch.actorRole,
        action: 'fee_structure.updated',
        entityType: 'fee_structure',
        entityId: id,
        before: { classLevel: before.class_level, academicYear: before.academic_year, term: before.term, amount: Number(before.amount), description: before.description },
        after: { classLevel: result.rows[0].class_level, academicYear: result.rows[0].academic_year, term: result.rows[0].term, amount: Number(result.rows[0].amount), description: result.rows[0].description },
      }, client);
      if (
        CONFIGURED_TERM1_ACADEMIC_YEARS.includes(result.rows[0].academic_year)
        && result.rows[0].term === CONFIGURED_TERM1_TERM
        && CONFIGURED_TERM1_CLASS_LEVELS.includes(result.rows[0].class_level)
      ) {
        await syncConfiguredTerm1FeeStructures(client, { actorId: patch.actorId, actorRole: patch.actorRole });
      }
      const current = await client.query(`select * from public.fee_structures where id = $1 limit 1`, [id]);
      return mapFeeStructure(current.rows[0]);
    });
  },
};

const contentBlocks = {
  async findByKey(key) {
    const result = await query(`select * from public.content_blocks where key = $1 limit 1`, [key]);
    return mapContentBlock(result.rows[0]);
  },
  async upsert(key, value) {
    const result = await query(
      `insert into public.content_blocks (key, value)
       values ($1, $2)
       on conflict (key) do update set value = excluded.value
       returning *`,
      [key, value]
    );
    return mapContentBlock(result.rows[0]);
  },
};

const galleryImages = {
  async listActive() {
    const result = await query(
      `select * from public.gallery_images where active = true order by created_at desc`
    );
    return result.rows.map(mapGalleryImage);
  },
  async create(data, client = null) {
    const executor = client || db();
    const result = await executor.query(
      `insert into public.gallery_images (
         title, description, image_url, storage_bucket, storage_path, uploaded_by, active
       ) values ($1, $2, $3, $4, $5, $6, $7)
       returning *`,
      [
        data.title || null,
        data.description || null,
        data.imageUrl,
        data.storageBucket || null,
        data.storagePath || null,
        data.uploadedBy || null,
        data.active !== false,
      ]
    );
    return mapGalleryImage(result.rows[0]);
  },
  async update(id, patch, client = null) {
    const executor = client || db();
    const fields = [];
    const values = [id];
    let index = 2;
    const map = {
      title: 'title',
      description: 'description',
      imageUrl: 'image_url',
      storageBucket: 'storage_bucket',
      storagePath: 'storage_path',
      uploadedBy: 'uploaded_by',
      active: 'active',
    };
    Object.entries(map).forEach(([key, column]) => {
      if (patch[key] !== undefined) {
        fields.push(`${column} = $${index++}`);
        values.push(patch[key]);
      }
    });
    if (!fields.length) {
      const existing = await executor.query(`select * from public.gallery_images where id = $1 limit 1`, [id]);
      return mapGalleryImage(existing.rows[0]);
    }
    const result = await executor.query(`update public.gallery_images set ${fields.join(', ')} where id = $1 returning *`, values);
    return mapGalleryImage(result.rows[0]);
  },
};

const siteConfigs = {
  async list() {
    const result = await query(`select * from public.site_configs order by key asc`);
    return result.rows.map(mapSiteConfig);
  },
  async findByKey(key, client = null, forUpdate = false) {
    const executor = client || db();
    const result = await executor.query(
      `select * from public.site_configs where key = $1 limit 1${forUpdate ? ' for update' : ''}`,
      [key]
    );
    return mapSiteConfig(result.rows[0]);
  },
  async upsert(key, value, client = null) {
    const executor = client || db();
    const result = await executor.query(
      `insert into public.site_configs (key, value)
       values ($1, $2)
       on conflict (key) do update set value = excluded.value
       returning *`,
      [key, value]
    );
    return mapSiteConfig(result.rows[0]);
  },
};

const resultDueDates = {
  async findList(filters = {}) {
    const where = [];
    const values = [];
    let index = 1;
    if (filters.classLevel !== undefined) {
      where.push(`class_level ${filters.classLevel === null ? 'is null' : `= $${index++}`}`);
      if (filters.classLevel !== null) values.push(filters.classLevel);
    }
    if (filters.term) {
      where.push(`term = $${index++}`);
      values.push(filters.term);
    }
    if (filters.subject !== undefined) {
      where.push(`subject ${filters.subject === null ? 'is null' : `= $${index++}`}`);
      if (filters.subject !== null) values.push(filters.subject);
    }
    if (filters.subjects?.length) {
      where.push(`subject = any($${index++}::text[])`);
      values.push(filters.subjects);
    }
    const result = await query(
      `select *
       from public.result_due_dates
       ${where.length ? `where ${where.join(' and ')}` : ''}
       order by due_date asc`,
      values
    );
    return result.rows.map(mapResultDueDate);
  },
  async findOne(filters = {}) {
    const items = await this.findList(filters);
    return items[0] || null;
  },
  async upsert({ classLevel = null, term, subject = null, dueDate, createdBy, actorId, actorRole }, client = null) {
    if (!client) return withTransaction((transaction) => this.upsert({ classLevel, term, subject, dueDate, createdBy, actorId, actorRole }, transaction));
    const previous = await client.query(
      `select * from public.result_due_dates
       where class_level is not distinct from $1 and term = $2 and subject is not distinct from $3
       limit 1 for update`,
      [classLevel, term, subject]
    );
    const result = await client.query(
      `insert into public.result_due_dates (class_level, term, subject, due_date, created_by)
       values ($1, $2, $3, $4, $5)
       on conflict (class_level, term, subject)
       do update set due_date = excluded.due_date, created_by = excluded.created_by
       returning *`,
      [classLevel, term, subject, dueDate, createdBy]
    );
    await audit.record({
      actorId,
      actorRole,
      action: previous.rows[0] ? 'assessment_due_date.updated' : 'assessment_due_date.created',
      entityType: 'result_due_date',
      entityId: result.rows[0].id,
      before: previous.rows[0] ? { classLevel: previous.rows[0].class_level, term: previous.rows[0].term, subject: previous.rows[0].subject, dueDate: previous.rows[0].due_date } : null,
      after: { classLevel: result.rows[0].class_level, term: result.rows[0].term, subject: result.rows[0].subject, dueDate: result.rows[0].due_date },
    }, client);
    return mapResultDueDate(result.rows[0]);
  },
  async delete(id, actor = {}) {
    return withTransaction(async (client) => {
      const previous = await client.query(`select * from public.result_due_dates where id = $1 for update`, [id]);
      if (!previous.rows[0]) return null;
      const result = await client.query(`delete from public.result_due_dates where id = $1 returning *`, [id]);
      await audit.record({
        actorId: actor.actorId,
        actorRole: actor.actorRole,
        action: 'assessment_due_date.deleted',
        entityType: 'result_due_date',
        entityId: id,
        before: { classLevel: previous.rows[0].class_level, term: previous.rows[0].term, subject: previous.rows[0].subject, dueDate: previous.rows[0].due_date },
      }, client);
      return mapResultDueDate(result.rows[0]);
    });
  },
};

const bills = {
  async list(filters = {}) {
    const values = [];
    const where = [];
    let index = 1;
    if (filters.studentIds?.length) {
      where.push(`b.student_id = any($${index++}::uuid[])`);
      values.push(filters.studentIds);
    }
    if (filters.studentId) {
      where.push(`b.student_id = $${index++}`);
      values.push(filters.studentId);
    }
    if (filters.term) {
      where.push(`b.term = $${index++}`);
      values.push(filters.term);
    }
    if (filters.academicYear) {
      where.push(`b.academic_year = $${index++}`);
      values.push(normalizeAcademicYear(filters.academicYear));
    }
    const result = await query(
      `select b.*,
              s.name as student_name,
              s.class_level as student_class_level,
              s.parent_id as student_parent_id
       from public.bills b
       left join public.students s on s.id = b.student_id
       ${where.length ? `where ${where.join(' and ')}` : ''}
       order by b.updated_at desc
       ${Number.isFinite(filters.limit) ? `limit ${Number(filters.limit)}` : ''}
       ${Number.isFinite(filters.offset) ? `offset ${Number(filters.offset)}` : ''}`,
      values
    );
    return result.rows.map(mapBill);
  },
  async count(filters = {}) {
    const values = [];
    const where = [];
    let index = 1;
    if (filters.studentIds?.length) {
      where.push(`student_id = any($${index++}::uuid[])`);
      values.push(filters.studentIds);
    }
    if (filters.studentId) {
      where.push(`student_id = $${index++}`);
      values.push(filters.studentId);
    }
    if (filters.term) {
      where.push(`term = $${index++}`);
      values.push(filters.term);
    }
    if (filters.academicYear) {
      where.push(`academic_year = $${index++}`);
      values.push(normalizeAcademicYear(filters.academicYear));
    }
    const result = await query(
      `select count(*)::int as count from public.bills ${where.length ? `where ${where.join(' and ')}` : ''}`,
      values
    );
    return result.rows[0]?.count || 0;
  },
  async findById(id, client = null) {
    const executor = client || db();
    const result = await executor.query(
      `select b.*,
              s.name as student_name,
              s.class_level as student_class_level,
              s.parent_id as student_parent_id
       from public.bills b
       left join public.students s on s.id = b.student_id
       where b.id = $1
       limit 1`,
      [id]
    );
    return mapBill(result.rows[0]);
  },
  async findOne(filters = {}) {
    const list = await this.list({ ...filters, limit: 1, offset: 0 });
    return list[0] || null;
  },
  async findOutstandingForPayment(studentId, amount, client, billId = null) {
    const result = await client.query(
      `select b.*,
              coalesce(p.pending_amount, 0)::numeric(12,2) as pending_amount
       from public.bills b
       left join lateral (
         select sum(amount) as pending_amount
         from public.payments
         where bill_id = b.id and status = 'pending'
       ) p on true
       where b.student_id = $1 and b.balance > 0
         and ($2::uuid is null or b.id = $2)
       order by b.created_at asc, b.id asc
       for update of b`,
      [studentId, billId]
    );
    const paymentAmount = Number(amount);
    return result.rows.find((bill) => (
      Number(bill.balance) - Number(bill.pending_amount || 0) >= paymentAmount
    )) || null;
  },
  async create(data, client = null) {
    if (!client) return withTransaction((transaction) => this.create(data, transaction));
    if (!data.feeStructureId) {
      const error = new Error('Select a fee structure to generate an invoice.');
      error.status = 400;
      throw error;
    }
    const enrollmentResult = await client.query(
      `select e.*, s.active from public.student_enrollments e
       join public.students s on s.id = e.student_id
       where e.student_id = $1 and e.status = 'active'
       limit 1 for update of e, s`,
      [data.student]
    );
    const enrollment = enrollmentResult.rows[0];
    if (!enrollment || !enrollment.active) {
      const error = new Error('Invoice generation requires an active student enrollment.');
      error.status = 409;
      throw error;
    }
    const structureResult = await client.query(
      `select * from public.fee_structures
       where id = $1 and class_level = $2 and academic_year = $3
       limit 1 for share`,
      [data.feeStructureId, enrollment.class_level, enrollment.academic_year]
    );
    const structure = structureResult.rows[0];
    if (!structure) {
      const error = new Error('The selected fee structure does not match this learner’s class and academic year.');
      error.status = 409;
      throw error;
    }
    const result = await client.query(
      `insert into public.bills (student_id, academic_year, term, description, amount, amount_paid, balance, status, fee_structure_id)
       values ($1, $2, $3, $4, $5, 0, $5, 'pending', $6)
       on conflict (student_id, fee_structure_id) do nothing
       returning *`,
      [data.student, structure.academic_year, structure.term, data.description || structure.description || `School fees — ${structure.term}`, structure.amount, structure.id]
    );
    const created = Boolean(result.rows[0]);
    const billRow = result.rows[0] || (await client.query(
      `select * from public.bills where student_id = $1 and fee_structure_id = $2 limit 1`,
      [data.student, structure.id]
    )).rows[0];
    if (created) {
      await audit.record({
        actorId: data.actorId,
        actorRole: data.actorRole,
        action: 'bill.created',
        entityType: 'bill',
        entityId: billRow.id,
        after: { studentId: data.student, academicYear: structure.academic_year, term: structure.term, amount: Number(structure.amount), feeStructureId: structure.id },
      }, client);
    }
    return { ...mapBill(billRow), created, alreadyExists: !created };
  },
  async update(id, patch, client = null) {
    if (patch.amountPaid !== undefined || patch.balance !== undefined || patch.status !== undefined || patch.student !== undefined || patch.amount !== undefined) {
      const error = new Error('Invoice balances and payment status are derived from immutable financial transactions.');
      error.status = 409;
      throw error;
    }
    if (patch.description === undefined) return this.findById(id, client);
    const executor = client || db();
    const result = await executor.query(`update public.bills set description = $2 where id = $1 returning *`, [id, patch.description]);
    return mapBill(result.rows[0]);
  },
};

const payments = {
  async list(filters = {}) {
    const values = [];
    const where = [];
    let index = 1;
    if (filters.studentIds?.length) {
      where.push(`p.student_id = any($${index++}::uuid[])`);
      values.push(filters.studentIds);
    }
    if (filters.studentId) {
      where.push(`p.student_id = $${index++}`);
      values.push(filters.studentId);
    }
    if (filters.billId) {
      where.push(`p.bill_id = $${index++}`);
      values.push(filters.billId);
    }
    if (filters.status) {
      where.push(`p.status = $${index++}`);
      values.push(filters.status);
    }
    const result = await query(
      `select p.*,
              s.name as student_name,
              s.class_level as student_class_level,
              s.parent_id as student_parent_id,
              b.term as bill_term
       from public.payments p
       left join public.students s on s.id = p.student_id
       left join public.bills b on b.id = p.bill_id
       ${where.length ? `where ${where.join(' and ')}` : ''}
       order by p.created_at desc
       ${Number.isFinite(filters.limit) ? `limit ${Number(filters.limit)}` : ''}
       ${Number.isFinite(filters.offset) ? `offset ${Number(filters.offset)}` : ''}`,
      values
    );
    return result.rows.map(mapPayment);
  },
  async count(filters = {}) {
    const values = [];
    const where = [];
    let index = 1;
    if (filters.studentIds?.length) {
      where.push(`student_id = any($${index++}::uuid[])`);
      values.push(filters.studentIds);
    }
    if (filters.studentId) {
      where.push(`student_id = $${index++}`);
      values.push(filters.studentId);
    }
    if (filters.billId) {
      where.push(`bill_id = $${index++}`);
      values.push(filters.billId);
    }
    if (filters.status) {
      where.push(`status = $${index++}`);
      values.push(filters.status);
    }
    const result = await query(`select count(*)::int as count from public.payments ${where.length ? `where ${where.join(' and ')}` : ''}`, values);
    return result.rows[0]?.count || 0;
  },
  async findById(id) {
    const result = await query(
      `select p.*,
              s.name as student_name,
              s.class_level as student_class_level,
              s.parent_id as student_parent_id,
              b.term as bill_term
       from public.payments p
       left join public.students s on s.id = p.student_id
       left join public.bills b on b.id = p.bill_id
       where p.id = $1
       limit 1`,
      [id]
    );
    return mapPayment(result.rows[0]);
  },
  async create(data, client = null) {
    const executor = client || db();
    const result = await executor.query(
      `insert into public.payments (student_id, bill_id, transaction_id, merchant_request_id, checkout_request_id, phone, amount, status, raw_callback)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       returning *`,
      [
        data.student || null,
        data.bill || null,
        data.transactionId || null,
        data.merchantRequestId || null,
        data.checkoutRequestId || null,
        data.phone || null,
        data.amount,
        data.status || 'pending',
        data.rawCallback || null,
      ]
    );
    return mapPayment(result.rows[0]);
  },
  async createPendingForStudent(data) {
    return withTransaction(async (client) => {
      await client.query('select pg_advisory_xact_lock(hashtext($1))', [`student-payment-${data.student}`]);
      const account = await client.query(
        `select s.id from public.students s
         join public.users u on u.id = s.user_id and u.role = 'student' and u.is_active = true
         where s.id = $1 and s.active = true for update of s`, [data.student]
      );
      if (!account.rows[0]) {
        const error = new Error('A payment requires an active student account.');
        error.status = 409;
        throw error;
      }
      const bill = await bills.findOutstandingForPayment(data.student, data.amount, client);
      if (!bill) {
        const error = new Error('No fee bill has enough available balance for this payment.');
        error.status = 409;
        throw error;
      }
      const payment = await this.create({
        ...data,
        bill: bill.id,
        status: 'pending',
      }, client);
      await audit.record({
        actorId: data.actorId,
        actorRole: data.actorRole,
        action: 'payment.initiated',
        entityType: 'payment',
        entityId: payment.id,
        after: { studentId: data.student, billId: bill.id, amount: Number(data.amount), status: 'pending' },
      }, client);
      return payment;
    });
  },
  async createManualPayment(data) {
    return withTransaction(async (client) => {
      await client.query('select pg_advisory_xact_lock(hashtext($1))', [`student-payment-${data.student}`]);
      if (data.reference) {
        const duplicate = await client.query(
          `select id from public.payments where transaction_id = $1 limit 1`, [data.reference]
        );
        if (duplicate.rows[0]) {
          const error = new Error('This payment reference has already been used.');
          error.status = 409;
          throw error;
        }
      }
      const bill = await bills.findOutstandingForPayment(data.student, data.amount, client, data.billId || null);
      if (!bill) {
        const error = new Error('No fee bill has enough available balance for this payment.');
        error.status = 409;
        throw error;
      }

      const payment = await this.create({
        student: data.student,
        bill: bill.id,
        transactionId: data.reference || `MANUAL-${randomUUID()}`,
        amount: data.amount,
        phone: data.phone || null,
        status: 'success',
        rawCallback: { method: data.method || 'manual', note: data.note || null },
      }, client);

      const amountPaid = Number(bill.amount_paid) + Number(data.amount);
      const balance = Math.max(Number(bill.balance) - Number(data.amount), 0);
      await client.query(
        `update public.bills
         set amount_paid = $2,
             balance = $3,
             status = case when $3 = 0 then 'paid' when $2 > 0 then 'partial' else 'pending' end
         where id = $1`,
        [bill.id, amountPaid, balance]
      );
      await audit.record({
        actorId: data.actorId,
        actorRole: data.actorRole || 'accountant',
        action: 'payment.recorded',
        entityType: 'payment',
        entityId: payment.id,
        after: { studentId: data.student, billId: bill.id, amount: Number(data.amount), reference: payment.transactionId, method: data.method || 'manual' },
      }, client);
      return payment;
    });
  },
  async processDarajaCallback({ checkoutRequestId, resultCode, transactionId, amount, rawCallback }) {
    return withTransaction(async (client) => {
      const paymentResult = await client.query(
        `select * from public.payments where checkout_request_id = $1 limit 1 for update`,
        [checkoutRequestId]
      );
      const payment = paymentResult.rows[0];
      if (!payment) return null;
      if (payment.status === 'success' || payment.status === 'failed') return mapPayment(payment);

      if (Number(resultCode) !== 0) {
        const failed = await client.query(
          `update public.payments
           set status = 'failed', raw_callback = $2::jsonb
           where id = $1 returning *`,
          [payment.id, JSON.stringify(rawCallback || {})]
        );
        await audit.record({
          actorRole: 'system',
          action: 'payment.failed',
          entityType: 'payment',
          entityId: payment.id,
          before: { status: payment.status },
          after: { status: 'failed' },
        }, client);
        return mapPayment(failed.rows[0]);
      }

      const settledAmount = amount == null ? Number(payment.amount) : Number(amount);
      if (!Number.isFinite(settledAmount) || settledAmount <= 0 || settledAmount > Number(payment.amount)) {
        throw new Error('Daraja callback amount does not match the initiated payment.');
      }

      const billResult = await client.query(
        `select * from public.bills where id = $1 for update`,
        [payment.bill_id]
      );
      const bill = billResult.rows[0];
      if (!bill || Number(bill.balance) < settledAmount) {
        throw new Error('The linked fee bill no longer has enough balance to settle this payment.');
      }

      const amountPaid = Number(bill.amount_paid) + settledAmount;
      const balance = Math.max(Number(bill.balance) - settledAmount, 0);
      await client.query(
        `update public.bills
         set amount_paid = $2,
             balance = $3,
             status = case when $3 = 0 then 'paid' when $2 > 0 then 'partial' else 'pending' end
         where id = $1`,
        [bill.id, amountPaid, balance]
      );

      const settled = await client.query(
        `update public.payments
         set status = 'success', amount = $2, transaction_id = $3, raw_callback = $4::jsonb
         where id = $1 returning *`,
        [payment.id, settledAmount, transactionId || null, JSON.stringify(rawCallback || {})]
      );
      await audit.record({
        actorRole: 'system',
        action: 'payment.settled',
        entityType: 'payment',
        entityId: payment.id,
        before: { status: payment.status, billBalance: Number(bill.balance) },
        after: { status: 'success', amount: settledAmount, transactionId: transactionId || null, billBalance: balance },
      }, client);
      return mapPayment(settled.rows[0]);
    });
  },
  async update(id, patch, client = null) {
    if (!client) return withTransaction((transaction) => this.update(id, patch, transaction));
    const previous = await client.query(`select * from public.payments where id = $1 for update`, [id]);
    if (!previous.rows[0]) return null;
    const fields = [];
    const values = [id];
    let index = 2;
    if (patch.student !== undefined || patch.bill !== undefined || patch.transactionId !== undefined
        || patch.phone !== undefined || patch.amount !== undefined || patch.rawCallback !== undefined
        || (patch.status !== undefined && (patch.status !== 'failed' || previous.rows[0].status !== 'pending'))) {
      const error = new Error('Payment details and successful payment state can only be changed by a verified payment callback.');
      error.status = 409;
      throw error;
    }
    const map = { merchantRequestId: 'merchant_request_id', checkoutRequestId: 'checkout_request_id', status: 'status' };
    Object.entries(map).forEach(([key, column]) => {
      if (patch[key] !== undefined) {
        fields.push(`${column} = $${index++}`);
        values.push(key === 'rawCallback' && patch[key] != null ? JSON.stringify(patch[key]) : patch[key]);
        if (key === 'rawCallback') fields[fields.length - 1] += `::jsonb`;
      }
    });
    const result = fields.length
      ? await client.query(`update public.payments set ${fields.join(', ')} where id = $1 returning *`, values)
      : previous;
    const before = previous.rows[0];
    const after = result.rows[0];
    if (fields.length) {
      await audit.record({
        actorId: patch.actorId,
        actorRole: patch.actorRole || 'system',
        action: before.status !== after.status ? `payment.${after.status}` : 'payment.updated',
        entityType: 'payment',
        entityId: id,
        before: { status: before.status, transactionId: before.transaction_id, amount: Number(before.amount) },
        after: { status: after.status, transactionId: after.transaction_id, amount: Number(after.amount) },
      }, client);
    }
    return mapPayment(after);
  },
  async upsertByCheckoutRequestId(checkoutRequestId, patch, client = null) {
    const executor = client || db();
    if (!patch.student || !patch.bill) {
      const error = new Error('Payment requests must reference a valid student and fee bill.');
      error.status = 400;
      throw error;
    }
    const existing = await executor.query(
      `select * from public.payments where checkout_request_id = $1 limit 1`,
      [checkoutRequestId]
    );
    if (existing.rows[0]) {
      if (String(existing.rows[0].student_id) !== String(patch.student) || String(existing.rows[0].bill_id) !== String(patch.bill)) {
        const error = new Error('This payment callback reference is already linked to a different fee transaction.');
        error.status = 409;
        throw error;
      }
      return mapPayment(existing.rows[0]);
    }
    const result = await executor.query(
      `insert into public.payments (checkout_request_id, merchant_request_id, transaction_id, status, amount, raw_callback, student_id, bill_id, phone)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       on conflict (checkout_request_id) where checkout_request_id is not null do nothing
       returning *`,
      [
        checkoutRequestId,
        patch.merchantRequestId || null,
        patch.transactionId || null,
        patch.status || 'pending',
        patch.amount ?? null,
        patch.rawCallback || null,
        patch.student || null,
        patch.bill || null,
        patch.phone || null,
      ]
    );
    if (result.rows[0]) return mapPayment(result.rows[0]);
    const retry = await executor.query(`select * from public.payments where checkout_request_id = $1 limit 1`, [checkoutRequestId]);
    if (retry.rows[0] && (String(retry.rows[0].student_id) !== String(patch.student) || String(retry.rows[0].bill_id) !== String(patch.bill))) {
      const error = new Error('This payment callback reference is already linked to a different fee transaction.');
      error.status = 409;
      throw error;
    }
    return mapPayment(retry.rows[0]);
  },
};

const assessmentsRepo = {
  async findOrCreate({ classLevel, academicYear, term, createdBy }, client = null) {
    const executor = client || db();
    const year = normalizeAcademicYear(academicYear);
    const result = await executor.query(
      `insert into public.assessments (class_level, academic_year, term, created_by)
       values ($1, $2, $3, $4)
       on conflict (class_level, academic_year, term) do nothing
       returning *`,
      [classLevel, year, term, createdBy || null]
    );
    if (result.rows[0]) return result.rows[0];
    const existing = await executor.query(
      `select * from public.assessments
       where class_level = $1 and academic_year = $2 and term = $3
       limit 1 for update`,
      [classLevel, year, term]
    );
    return existing.rows[0] || null;
  },
};

const resultsRepo = {
  async list(filters = {}) {
    const values = [];
    const where = [];
    let index = 1;
    if (filters.term) {
      where.push(`r.term = $${index++}`);
      values.push(filters.term);
    }
    if (filters.academicYear) {
      where.push(`r.academic_year = $${index++}`);
      values.push(normalizeAcademicYear(filters.academicYear));
    }
    if (filters.assessmentId) {
      where.push(`r.assessment_id = $${index++}`);
      values.push(filters.assessmentId);
    }
    if (filters.studentId) {
      where.push(`r.student_id = $${index++}`);
      values.push(filters.studentId);
    }
    if (filters.studentIds?.length) {
      where.push(`r.student_id = any($${index++}::uuid[])`);
      values.push(filters.studentIds);
    }
    if (filters.classLevel) {
      where.push(`e.class_level = $${index++}`);
      values.push(filters.classLevel);
    }
    if (filters.classLevels) {
      if (filters.classLevels.length) {
        where.push(`e.class_level = any($${index++}::text[])`);
        values.push(filters.classLevels);
      } else {
        where.push('false');
      }
    }
    const result = await query(
      `select r.*,
              s.name as student_name,
              e.class_level as enrollment_class_level,
              e.stream as enrollment_stream,
              s.parent_id as student_parent_id,
              s.admission_number as student_admission_number,
              s.user_id as student_user_id,
              a.status as assessment_status
       from public.results r
       left join public.students s on s.id = r.student_id
       left join public.student_enrollments e on e.id = r.enrollment_id
       left join public.assessments a on a.id = r.assessment_id
       ${where.length ? `where ${where.join(' and ')}` : ''}
       order by r.created_at desc
       ${Number.isFinite(filters.limit) ? `limit ${Number(filters.limit)}` : ''}
       ${Number.isFinite(filters.offset) ? `offset ${Number(filters.offset)}` : ''}`,
      values
    );
    return result.rows.map(mapResult);
  },
  async count(filters = {}) {
    const values = [];
    const where = [];
    let index = 1;
    if (filters.term) {
      where.push(`term = $${index++}`);
      values.push(filters.term);
    }
    if (filters.academicYear) {
      where.push(`academic_year = $${index++}`);
      values.push(normalizeAcademicYear(filters.academicYear));
    }
    if (filters.assessmentId) {
      where.push(`assessment_id = $${index++}`);
      values.push(filters.assessmentId);
    }
    if (filters.studentId) {
      where.push(`student_id = $${index++}`);
      values.push(filters.studentId);
    }
    if (filters.studentIds?.length) {
      where.push(`student_id = any($${index++}::uuid[])`);
      values.push(filters.studentIds);
    }
    if (filters.classLevel) {
      where.push(`e.class_level = $${index++}`);
      values.push(filters.classLevel);
    }
    if (filters.classLevels) {
      if (filters.classLevels.length) {
        where.push(`e.class_level = any($${index++}::text[])`);
        values.push(filters.classLevels);
      } else {
        where.push('false');
      }
    }
    const result = await query(
      `select count(*)::int as count
       from public.results r
       left join public.students s on s.id = r.student_id
       left join public.student_enrollments e on e.id = r.enrollment_id
       ${where.length ? `where ${where.join(' and ')}` : ''}`,
      values
    );
    return result.rows[0]?.count || 0;
  },
  async findById(id) {
    const result = await query(
      `select r.*,
              s.name as student_name,
              e.class_level as enrollment_class_level,
              e.stream as enrollment_stream,
              s.parent_id as student_parent_id,
              s.admission_number as student_admission_number,
              s.user_id as student_user_id,
              a.status as assessment_status
       from public.results r
       left join public.students s on s.id = r.student_id
       left join public.student_enrollments e on e.id = r.enrollment_id
       left join public.assessments a on a.id = r.assessment_id
       where r.id = $1
       limit 1`,
      [id]
    );
    return mapResult(result.rows[0]);
  },
  async findOne(filters = {}) {
    const list = await this.list({ ...filters, limit: 1, offset: 0 });
    return list[0] || null;
  },
  async upsert(data, client = null) {
    const executor = client || db();
    const result = await executor.query(
      `insert into public.results (student_id, enrollment_id, assessment_id, academic_year, term, subjects, total, grade, comments)
       values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9)
       on conflict (enrollment_id, assessment_id) do update
         set subjects = excluded.subjects,
             total = excluded.total,
             grade = excluded.grade,
             comments = excluded.comments
       returning *`,
      [
        data.student,
        data.enrollmentId,
        data.assessmentId,
        normalizeAcademicYear(data.academicYear),
        data.term,
        JSON.stringify(data.subjects || []),
        data.total ?? null,
        data.grade || null,
        data.comments || null,
      ]
    );
    return mapResult(result.rows[0]);
  },
  async mergeAssignedSubjects(data, allowedSubjects, client) {
    const normalizedAllowed = new Set(allowedSubjects.map((subject) => String(subject).trim().toLowerCase()));
    const currentResult = await client.query(
      `select * from public.results where enrollment_id = $1 and assessment_id = $2 for update`,
      [data.enrollmentId, data.assessmentId]
    );
    const current = currentResult.rows[0];
    const subjects = Array.isArray(current?.subjects) ? [...current.subjects] : [];
    for (const incoming of data.subjects || []) {
      const name = String(incoming.name || incoming.subject || incoming.subjectName || '').trim();
      const key = name.toLowerCase();
      if (!name || !normalizedAllowed.has(key)) {
        const error = new Error(`Teacher is not assigned to subject "${name}" for this class.`);
        error.status = 403;
        throw error;
      }
      const index = subjects.findIndex((existing) => (
        String(existing.name || existing.subject || existing.subjectName || '').trim().toLowerCase() === key
      ));
      if (index >= 0) subjects[index] = incoming;
      else subjects.push(incoming);
    }
    return this.upsert({
      ...data,
      subjects,
      total: current?.total ?? data.total ?? null,
      grade: current?.grade ?? data.grade ?? null,
      comments: current?.comments ?? data.comments ?? null,
    }, client);
  },
  async update(id, patch, client = null) {
    const executor = client || db();
    const fields = [];
    const values = [id];
    let index = 2;
    if (patch.subjects !== undefined) {
      fields.push(`subjects = $${index++}::jsonb`);
      values.push(JSON.stringify(patch.subjects || []));
    }
    if (patch.total !== undefined) {
      fields.push(`total = $${index++}`);
      values.push(patch.total);
    }
    if (patch.grade !== undefined) {
      fields.push(`grade = $${index++}`);
      values.push(patch.grade);
    }
    if (patch.comments !== undefined) {
      fields.push(`comments = $${index++}`);
      values.push(patch.comments);
    }
    if (!fields.length) {
      return this.findById(id);
    }
    const result = await executor.query(`update public.results set ${fields.join(', ')} where id = $1 returning *`, values);
    return mapResult(result.rows[0]);
  },
};

const attendance = {
  async list(filters = {}) {
    const values = [];
    const where = [];
    let index = 1;
    if (filters.studentId) {
      where.push(`a.student_id = $${index++}`);
      values.push(filters.studentId);
    }
    if (filters.studentIds) {
      if (filters.studentIds.length) {
        where.push(`a.student_id = any($${index++}::uuid[])`);
        values.push(filters.studentIds);
      } else {
        where.push('false');
      }
    }
    if (filters.classLevel) {
      where.push(`e.class_level = $${index++}`);
      values.push(filters.classLevel);
    }
    if (filters.classLevels) {
      if (filters.classLevels.length) {
        where.push(`e.class_level = any($${index++}::text[])`);
        values.push(filters.classLevels);
      } else {
        where.push('false');
      }
    }
    if (filters.date) {
      where.push(`a.attendance_date = $${index++}::date`);
      values.push(filters.date);
    }
    if (filters.from) {
      where.push(`a.attendance_date >= $${index++}::date`);
      values.push(filters.from);
    }
    if (filters.to) {
      where.push(`a.attendance_date <= $${index++}::date`);
      values.push(filters.to);
    }
    const result = await query(
      `select a.*, s.name as student_name, s.admission_number as student_admission_number,
              e.class_level as student_class_level, e.academic_year as enrollment_academic_year,
              e.stream as enrollment_stream
       from public.attendance_records a
       join public.students s on s.id = a.student_id
       join public.student_enrollments e on e.id = a.enrollment_id
       ${where.length ? `where ${where.join(' and ')}` : ''}
       order by a.attendance_date desc, s.name asc
       ${Number.isFinite(filters.limit) ? `limit ${Number(filters.limit)}` : ''}`,
      values
    );
    return result.rows.map((row) => ({
      id: row.id,
      studentId: row.student_id,
      studentName: row.student_name,
      admissionNumber: row.student_admission_number,
      classLevel: row.student_class_level,
      stream: row.enrollment_stream,
      academicYear: row.enrollment_academic_year,
      enrollmentId: row.enrollment_id,
      date: row.attendance_date,
      status: row.status,
      notes: row.notes,
      recordedBy: row.recorded_by,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  },
  async findForStudentDate(studentId, date, client = null) {
    const executor = client || db();
    const result = await executor.query(
      `select * from public.attendance_records
       where student_id = $1 and attendance_date = $2::date
       limit 1 for update`,
      [studentId, date]
    );
    return result.rows[0] || null;
  },
  async upsert(data, client = null) {
    const executor = client || db();
    const result = await executor.query(
      `insert into public.attendance_records (student_id, enrollment_id, attendance_date, status, notes, recorded_by)
       values ($1, $2, $3, $4, $5, $6)
       on conflict (student_id, attendance_date) do update
         set enrollment_id = excluded.enrollment_id,
             status = excluded.status,
             notes = excluded.notes,
             recorded_by = excluded.recorded_by
       returning *`,
      [data.studentId, data.enrollmentId, data.date, data.status, data.notes || null, data.recordedBy || null]
    );
    return result.rows[0];
  },
};

const admissions = {
  async create(data, client = null) {
    const executor = client || db();
    const photoValue = typeof data.photo === 'string'
      ? { original: data.photo, thumbnail: null, medium: null }
      : data.photo;
    const result = await executor.query(
      `insert into public.admissions (
         parent_name, phone, email, relationship, student_name, gender, dob, class_applied,
         stream, academic_year, previous_school, medical_info, photo, birth_certificate, transfer_letter, status, submitted_at
       ) values ($1, $2, lower($3), $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14, $15, $16, $17)
       returning *`,
      [
        data.parentName,
        data.phone,
        data.email,
        data.relationship || null,
        data.studentName,
        data.gender || 'other',
        data.dob || null,
        data.classApplied || null,
        data.stream || null,
        data.academicYear || null,
        data.previousSchool || null,
        data.medicalInfo || null,
        JSON.stringify(photoValue || { original: null, thumbnail: null, medium: null }),
        data.birthCertificate || null,
        data.transferLetter || null,
        data.status || 'pending',
        data.submittedAt || new Date(),
      ]
    );
    return mapAdmission(result.rows[0]);
  },
  async list(filters = {}) {
    const values = [];
    const where = [];
    let index = 1;
    if (filters.withStudent === true) {
      where.push(`a.student_id is not null`);
    }
    if (filters.status && filters.status !== 'all') {
      where.push(`a.status = $${index++}`);
      values.push(filters.status);
    }
    if (filters.classApplied) {
      where.push(`a.class_applied = $${index++}`);
      values.push(filters.classApplied);
    }
    if (filters.id) {
      where.push(`a.id = $${index++}`);
      values.push(filters.id);
    }
    const result = await query(
      `select a.*,
              reviewer.name as reviewed_by_name,
              reviewer.email as reviewed_by_email,
              s.name as linked_student_name,
              s.admission_number as linked_student_admission_number,
              s.class_level as linked_student_class_level,
              s.gender as linked_student_gender,
              s.dob as linked_student_dob,
              s.photo as linked_student_photo
       from public.admissions a
       left join public.users reviewer on reviewer.id = a.reviewed_by
       left join public.students s on s.id = a.student_id
       ${where.length ? `where ${where.join(' and ')}` : ''}
       order by a.submitted_at desc
       ${Number.isFinite(filters.limit) ? `limit ${Number(filters.limit)}` : ''}
       ${Number.isFinite(filters.offset) ? `offset ${Number(filters.offset)}` : ''}`,
      values
    );
    return result.rows.map(mapAdmission);
  },
  async count(filters = {}) {
    const values = [];
    const where = [];
    let index = 1;
    if (filters.status && filters.status !== 'all') {
      where.push(`status = $${index++}`);
      values.push(filters.status);
    }
    const result = await query(`select count(*)::int as count from public.admissions ${where.length ? `where ${where.join(' and ')}` : ''}`, values);
    return result.rows[0]?.count || 0;
  },
  async findById(id) {
    const list = await this.list({ id, limit: 1, offset: 0 });
    return list[0] || null;
  },
    async update(id, patch, client = null) {
    const executor = client || db();
    const fields = [];
    const values = [id];
    let index = 2;

    const map = {
      name: 'name',
      email: 'email',
      phone: 'phone',
      role: 'role',
      children: 'children',
      isActive: 'is_active',
      mustChangePassword: 'must_change_password',
      profilePhoto: 'profile_photo',
      password_reset_token: 'password_reset_token',
      password_reset_expires: 'password_reset_expires',
    };

    for (const [key, column] of Object.entries(map)) {
      if (patch[key] !== undefined) {
        fields.push(`${column} = $${index}`);
        values.push(key === 'children' ? JSON.stringify(patch[key] || []) : patch[key]);
        index += 1;
      }
    }

    if (fields.length === 0) {
    return this.findById(id);
}

const result = await executor.query(
    `UPDATE public.admissions
     SET ${fields.join(', ')},
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    values
);

return mapAdmission(result.rows[0]);
},
};
  const staff = {
    async list(filters = {}) {
      let sql = `
        SELECT *
        FROM public.staff
        WHERE active = true
      `;
      const params = [];
      const type = String(filters.type || '').trim().toLowerCase();

      if (['staff', 'teaching'].includes(type)) {
        params.push(['staff', 'teaching']);
        sql += ` AND lower(coalesce(type, 'staff')) = ANY($${params.length}::text[])`;
      } else if (['non-staff', 'non-teaching'].includes(type)) {
        params.push(['non-staff', 'non-teaching']);
        sql += ` AND lower(coalesce(type, '')) = ANY($${params.length}::text[])`;
      }

      if (filters.position) {
        params.push(filters.position);
        sql += ` AND position = $${params.length}`;
      }

      if (filters.search) {
        params.push(`%${String(filters.search).trim()}%`);
        sql += ` AND (name ILIKE $${params.length} OR position ILIKE $${params.length} OR phone ILIKE $${params.length})`;
      }

      sql += `
        ORDER BY
          CASE position
            WHEN 'Director' THEN 1
            WHEN 'Manager' THEN 2
            WHEN 'Headteacher' THEN 3
            WHEN 'Deputy Headteacher' THEN 4
            WHEN 'Senior Teacher' THEN 5
            ELSE 6
          END,
          name
      `;

      const result = await query(sql, params);
      return result.rows;
    }
      ,
      async create(data, client = null) {
        const executor = client || db();
        const id = data.id || randomUUID();
        const classes = JSON.stringify(data.classes || data.assignedClasses || data.classLevels || []);
        const result = await executor.query(
          `INSERT INTO public.staff (
            id, name, position, subject, department, classes_assigned, phone, email,
            employee_no, basic_pay, allowances, status, date_joined, active, created_at, updated_at, type
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, coalesce($14, true), NOW(), NOW(), $15)
          RETURNING *`,
          [
            id,
            data.name || null,
            data.position || data.role || null,
            data.subject || null,
            data.department || null,
            classes,
            data.phone || null,
            data.email || '',
            data.employeeNo || data.employee_no || null,
            data.basicPay || data.salary || 0,
            data.allowances || 0,
            data.status || 'active',
            data.dateJoined || null,
            data.active,
            data.type || 'staff'
          ]
        );
        return result.rows[0];
      },
      async update(id, patch, client = null) {
        const executor = client || db();
        const fields = [];
        const values = [id];
        let index = 2;

        const map = {
          name: 'name',
          position: 'position',
          subject: 'subject',
          department: 'department',
          phone: 'phone',
          email: 'email',
          employeeNo: 'employee_no',
          basicPay: 'basic_pay',
          allowances: 'allowances',
          status: 'status',
          dateJoined: 'date_joined',
          active: 'active',
          type: 'type'
        };

        for (const [key, column] of Object.entries(map)) {
          if (patch[key] !== undefined) {
            fields.push(`${column} = $${index++}`);
            values.push(patch[key]);
          }
        }

        if (patch.classes !== undefined || patch.assignedClasses !== undefined || patch.classLevels !== undefined) {
          fields.push(`classes_assigned = $${index++}`);
          const classes = patch.classes || patch.assignedClasses || patch.classLevels || [];
          values.push(JSON.stringify(classes));
        }

        if (!fields.length) {
          const existing = await executor.query(`select * from public.staff where id = $1 limit 1`, [id]);
          return existing.rows[0] || null;
        }

        const result = await executor.query(
          `update public.staff set ${fields.join(', ')}, updated_at = NOW() where id = $1 returning *`,
          values
        );
        return result.rows[0];
      },
      async delete(id, client = null) {
        const executor = client || db();
        const result = await executor.query(`delete from public.staff where id = $1 returning *`, [id]);
        return result.rows[0];
      }
};
module.exports = {
  withTransaction,
  query,
  createStudentAccount,
  createOrFindParentAccount,
  createPendingGuardianRelationship,
  setVerifiedGuardian,
  ensureStudentEnrollment,
  ensureStudentBills,
  syncFeeStructureBills,
  audit,
  users,
  students,
  teacherAssignments,
  announcements,
  admissions,
  bills,
  payments,
  results: resultsRepo,
  assessments: assessmentsRepo,
  attendance,
  resultDueDates,
  feeStructures,
  contentBlocks,
  galleryImages,
  siteConfigs,
  staff,
};
