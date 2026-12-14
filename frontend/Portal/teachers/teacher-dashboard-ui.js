(() => {
  const token = localStorage.getItem('token') || localStorage.getItem('teacherToken') || '';
  const name = localStorage.getItem('teacherName') || localStorage.getItem('adminName') || 'Teacher';
  let assignedClasses = [];
  let learnersByClass = new Map();
  let teachingAssignments = [];
  let currentSessionRole = '';
  let currentUserId = '';
  let cbcAssessments = [];
  let assessmentFramework = null;
  let editingAssessmentId = '';

  const titleMap = {
    dashboard: 'Teacher Dashboard',
    classes: 'My Classes',
    learners: 'My Learners',
    learning: 'Curriculum and Learning Areas',
    attendance: 'Daily Attendance',
    assessment: 'CBC Competency Assessment',
    portfolios: 'Learner Portfolios',
    planning: 'Lesson Planning',
    assignments: 'Assignments',
    timetable: 'Timetable',
    results: 'Exams and Results',
    reports: 'CBC Report Cards',
  };

  function authHeaders() {
    return { Authorization: token ? `Bearer ${token}` : '', 'Content-Type': 'application/json' };
  }

  async function api(path, options = {}) {
    const response = await fetch(path, { ...options, headers: { ...authHeaders(), ...(options.headers || {}) } });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.message || `Request failed (${response.status})`);
    return body;
  }

  function unwrap(data) {
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.data)) return data.data;
    if (Array.isArray(data?.learners)) return data.learners;
    if (Array.isArray(data?.students)) return data.students;
    return [];
  }

  function normalizeClasses(value) {
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value);
      } catch {
        return value.trim() ? [value.trim()] : [];
      }
      if (typeof value === 'string') return value.trim() ? [value.trim()] : [];
    }
    return Array.isArray(value) ? [...new Set(value.map((item) => String(item || '').trim()).filter(Boolean))] : [];
  }

  function normalizeTeacher(record) {
    const classes = normalizeClasses(record.classesAssigned ?? record.classes_assigned);
    const subject = String(record.subject || record.department || '').trim();
    const assignments = Array.isArray(record.assignments)
      ? record.assignments.filter((item) => item?.classLevel).map((item) => ({
          classLevel: String(item.classLevel).trim(),
          subject: String(item.subject || '').trim(),
        }))
      : [];
    classes.forEach((classLevel) => {
      if (!assignments.some((item) => item.classLevel === classLevel)) {
        assignments.push({ classLevel, subject });
      }
    });
    const uniqueAssignments = [...new Map(assignments.map((item) => [
      `${item.classLevel}\u0000${item.subject}`,
      item,
    ])).values()];
    return {
      id: record.id || record._id || record.user_id || record.userId,
      email: record.email || '',
      name: record.name || 'Teacher',
      position: record.position || '',
      assignments: uniqueAssignments,
      classesAssigned: [...new Set([...classes, ...uniqueAssignments.map((item) => item.classLevel)])],
    };
  }

  function mergeTeacherRecords(teacherRecords, staffRecords) {
    const teachers = [];
    const identities = new Map();
    [...teacherRecords, ...staffRecords].forEach((record) => {
      const teacher = normalizeTeacher(record);
      const keys = [
        teacher.id && `id:${teacher.id}`,
        (record.user_id || record.userId) && `id:${record.user_id || record.userId}`,
        teacher.email && `email:${teacher.email.trim().toLowerCase()}`,
      ].filter(Boolean);
      let existing = keys.map((key) => identities.get(key)).find(Boolean);
      if (!existing) {
        existing = teacher;
        teachers.push(existing);
      } else {
        existing.assignments = [...new Map([...existing.assignments, ...teacher.assignments].map((item) => [
          `${item.classLevel}\u0000${item.subject}`,
          item,
        ])).values()];
        existing.classesAssigned = [...new Set([
          ...existing.classesAssigned,
          ...teacher.classesAssigned,
          ...existing.assignments.map((item) => item.classLevel),
        ])];
        existing.name = existing.name === 'Teacher' ? teacher.name : existing.name;
        existing.email ||= teacher.email;
        existing.position ||= teacher.position;
      }
      keys.forEach((key) => identities.set(key, existing));
    });
    return teachers;
  }

  function switchView(view) {
    document.querySelectorAll('.teacher-view').forEach((section) => section.classList.toggle('active', section.id === `view-${view}`));
    document.querySelectorAll('.teacher-nav button[data-view]').forEach((button) => button.classList.toggle('active', button.dataset.view === view));
    document.getElementById('topbarTitle').innerHTML = `${titleMap[view] || 'Teacher Workspace'} <span>Karumande Link School</span>`;
    document.getElementById('teacherSidebar')?.classList.remove('open');
  }

  document.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => switchView(button.dataset.view)));
  document.querySelectorAll('[data-view-jump]').forEach((button) => button.addEventListener('click', () => switchView(button.dataset.viewJump)));
  document.getElementById('teacherMenu')?.addEventListener('click', () => document.getElementById('teacherSidebar')?.classList.toggle('open'));

  const nameNode = document.getElementById('teacherName');
  const avatarNode = document.getElementById('teacherAvatar');
  if (nameNode) nameNode.textContent = name;
  if (avatarNode) avatarNode.textContent = name.trim().charAt(0).toUpperCase() || 'T';
  document.getElementById('dashboardGreeting').textContent = `${new Date().getHours() < 12 ? 'Good morning' : new Date().getHours() < 18 ? 'Good afternoon' : 'Good evening'}, ${name.split(' ')[0]}`;
  document.getElementById('dashboardDate').textContent = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });

  async function loadTeacherData() {
    try {
      const session = await api('/api/auth/me');
      const isAdmin = session.user?.role === 'admin';
      currentSessionRole = session.user?.role || '';
      currentUserId = session.user?.id || '';
      const [teacherResponse, staffResponse] = isAdmin
        ? await Promise.all([api('/api/teachers'), api('/api/staff?type=staff')])
        : [await api('/api/teachers'), null];
      const teachers = isAdmin
        ? mergeTeacherRecords(unwrap(teacherResponse), unwrap(staffResponse))
        : unwrap(teacherResponse).map(normalizeTeacher);
      const assignments = teachers.flatMap((teacher) => teacher.assignments);
      teachingAssignments = assignments.filter((item) => item.classLevel && item.subject);
      assignedClasses = [...new Set(teachers.flatMap((teacher) => teacher.classesAssigned))];
      learnersByClass.clear();
      document.getElementById('kpiClasses').textContent = String(assignedClasses.length || 0);

      const classDescription = document.getElementById('teacherClassesDescription');
      if (classDescription) {
        classDescription.textContent = isAdmin
          ? 'Teaching staff and their assigned classes and learning areas'
          : 'Classes and learning areas assigned to you';
      }

      const classBodies = [
        document.getElementById('attendanceClass'),
        document.getElementById('learnerClass'),
        document.getElementById('planClass'),
        document.getElementById('assignmentClass'),
        document.getElementById('assessmentClass'),
      ];
      classBodies.forEach((select) => {
        if (!select) return;
        select.innerHTML = '<option value="">Select class</option>';
        assignedClasses.forEach((cls) => select.add(new Option(cls, cls)));
      });
      document.getElementById('frameworkAdminPanel').style.display = isAdmin ? '' : 'none';

      const classTable = document.getElementById('teacherClassesBody');
      if (classTable) {
        classTable.innerHTML = teachers.length
          ? teachers.map((teacher) => {
              const rows = teacher.classesAssigned.length
                ? teacher.classesAssigned.map((cls) => {
                    const subjects = [...new Set(teacher.assignments.filter((item) => item.classLevel === cls).map((item) => item.subject).filter(Boolean))];
                    return `<tr><td>${escapeHtml(teacher.name)}</td><td><strong>${escapeHtml(cls)}</strong></td><td>${escapeHtml(subjects.join(', ') || 'Assigned learning area')}</td><td><span class="status-pill blue">${escapeHtml(teacher.position || 'Teacher')}</span></td><td><button class="btn btn-ghost teacher-open-class" data-class="${escapeAttribute(cls)}">Open learners</button></td></tr>`;
                  })
                : [`<tr><td>${escapeHtml(teacher.name)}</td><td colspan="4">No classes assigned</td></tr>`];
              return rows.join('');
            }).join('')
          : '<tr><td colspan="5">No active teachers found.</td></tr>';
      }

      await Promise.all(assignedClasses.map(async (cls) => {
        try {
          const result = unwrap(await api(`/api/students?classLevel=${encodeURIComponent(cls)}&active=true&limit=100&offset=0`));
          learnersByClass.set(cls, result);
        } catch (_) {
          learnersByClass.set(cls, []);
        }
      }));

      const allLearners = [...new Set([...learnersByClass.values()].flat().map((learner) => learner.id).filter(Boolean))];
      document.getElementById('kpiLearners').textContent = String(allLearners.length);
      renderLearnerSelectors();
      renderLearningAreas(assignments);
      await loadCbcAssessments();
    } catch (error) {
      document.getElementById('kpiClasses').textContent = '0';
      document.getElementById('kpiLearners').textContent = '0';
      document.getElementById('teacherClassesBody').innerHTML = `<tr><td colspan="5">${escapeHtml(error.message)}</td></tr>`;
    }
  }

  function renderLearnerSelectors() {
    const learners = [...new Set([...learnersByClass.values()].flat().map((learner) => JSON.stringify({ id: learner.id, name: learner.name })))]
      .map((item) => JSON.parse(item));
    ['portfolioLearner', 'reportLearner'].forEach((id) => {
      const select = document.getElementById(id);
      if (!select) return;
      select.innerHTML = '<option value="">Select learner</option>';
      learners.forEach((learner) => select.add(new Option(learner.name, learner.id)));
    });
  }

  function renderLearningAreas(assignments) {
    const target = document.getElementById('learningAreas');
    if (!target) return;
    if (!assignedClasses.length) {
      target.innerHTML = '<p>No assigned learning areas yet.</p>';
      return;
    }
    target.innerHTML = assignedClasses.map((cls) => {
      const subjects = [...new Set(assignments.filter((item) => item.classLevel === cls).map((item) => item.subject).filter(Boolean))];
      return `<div class="record-item"><strong>${escapeHtml(cls)}</strong><span>${escapeHtml(subjects.join(' • ') || 'Learning areas pending curriculum configuration')}</span></div>`;
    }).join('');
  }

  function escapeHtml(value) {
    return String(value || '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
  }
  function escapeAttribute(value) {
    return escapeHtml(value).replace(/`/g, '&#96;');
  }
  function localDateString(date = new Date()) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  document.addEventListener('click', (event) => {
    const button = event.target.closest('.teacher-open-class');
    if (!button) return;
    switchView('learners');
    const select = document.getElementById('learnerClass');
    select.value = button.dataset.class;
    select.dispatchEvent(new Event('change'));
  });

  document.getElementById('learnerClass')?.addEventListener('change', (event) => {
    const rows = document.getElementById('learnerRows');
    const learners = learnersByClass.get(event.target.value) || [];
    rows.innerHTML = learners.length
      ? learners.map((learner) => `<tr><td><strong>${escapeHtml(learner.name)}</strong></td><td>${escapeHtml(learner.admissionNumber || '-')}</td><td>${escapeHtml(learner.gender || '-')}</td><td><span class="status-pill green">${escapeHtml(learner.status || 'Active')}</span></td></tr>`).join('')
      : '<tr><td colspan="4">No active learners found.</td></tr>';
  });

  function renderAssessmentLearners() {
    const classLevel = document.getElementById('assessmentClass').value;
    const select = document.getElementById('assessmentLearner');
    const learners = learnersByClass.get(classLevel) || [];
    select.innerHTML = '<option value="">Select learner</option>';
    learners.forEach((learner) => select.add(new Option(learner.name, learner.id)));
  }

  function renderAssessmentAreas() {
    const classLevel = document.getElementById('assessmentClass').value;
    const select = document.getElementById('assessmentArea');
    const areas = [...new Set(teachingAssignments
      .filter((item) => item.classLevel === classLevel)
      .map((item) => item.subject))];
    select.innerHTML = '<option value="">Select learning area</option>';
    areas.forEach((area) => select.add(new Option(area, area)));
    assessmentFramework = null;
    renderAssessmentCriteria(null);
  }

  function renderAssessmentCriteria(framework, savedResults = []) {
    const target = document.getElementById('assessmentCriteria');
    if (!framework?.criteria?.length) {
      target.innerHTML = '<p>No framework is configured for this class and learning area. Contact an administrator.</p>';
      return;
    }
    const savedById = new Map(savedResults.map((item) => [item.criterionId, item]));
    target.innerHTML = framework.criteria.map((criterion) => {
      const saved = savedById.get(criterion.id) || {};
      const options = criterion.options.map((option) => (
        `<option value="${escapeAttribute(option)}" ${saved.value === option ? 'selected' : ''}>${escapeHtml(option)}</option>`
      )).join('');
      return `<div class="record-item assessment-criterion-row" data-criterion-id="${escapeAttribute(criterion.id)}"><strong>${escapeHtml(criterion.label)}</strong>${criterion.category ? `<span>${escapeHtml(criterion.category)}</span>` : ''}<select class="assessment-criterion-value"><option value="">Select configured outcome</option>${options}</select><textarea class="assessment-criterion-comment" placeholder="Criterion comment (optional)">${escapeHtml(saved.comment || '')}</textarea></div>`;
    }).join('');
  }

  async function loadAssessmentFramework() {
    const classLevel = document.getElementById('assessmentClass').value;
    const learningArea = document.getElementById('assessmentArea').value;
    assessmentFramework = null;
    if (!classLevel || !learningArea) {
      renderAssessmentCriteria(null);
      return;
    }
    try {
      const response = await api(`/api/cbc-assessments/framework?classLevel=${encodeURIComponent(classLevel)}&learningArea=${encodeURIComponent(learningArea)}`);
      assessmentFramework = response.data;
      renderAssessmentCriteria(assessmentFramework);
    } catch (error) {
      renderAssessmentCriteria(null);
      showToast(error.message);
    }
  }

  document.getElementById('assessmentClass')?.addEventListener('change', () => {
    renderAssessmentLearners();
    renderAssessmentAreas();
    loadCbcAssessments();
  });
  document.getElementById('assessmentArea')?.addEventListener('change', () => {
    loadAssessmentFramework();
    loadCbcAssessments();
  });

  async function loadAttendance() {
    const cls = document.getElementById('attendanceClass').value;
    const date = document.getElementById('attendanceDate').value;
    if (!cls || !date) return showToast('Select a class and date.');
    try {
      const learners = await api(`/api/students?classLevel=${encodeURIComponent(cls)}&active=true&limit=100&offset=0`);
      const records = await api(`/api/attendance?classLevel=${encodeURIComponent(cls)}&date=${encodeURIComponent(date)}&limit=500`);
      const list = unwrap(learners);
      const existing = new Map(unwrap(records).map((record) => [record.studentId, record]));
      document.getElementById('attendanceRegister').innerHTML = `<table class="data-table"><thead><tr><th>Admission no.</th><th>Learner</th><th>Status</th><th>Reason / note</th></tr></thead><tbody>${list.map((learner) => {
        const record = existing.get(learner.id) || { status: 'present', notes: '' };
        return `<tr data-id="${escapeAttribute(learner.id)}"><td>${escapeHtml(learner.admissionNumber || '-')}</td><td>${escapeHtml(learner.name)}</td><td><select class="attendance-status"><option value="present" ${record.status === 'present' ? 'selected' : ''}>Present</option><option value="absent" ${record.status === 'absent' ? 'selected' : ''}>Absent</option><option value="late" ${record.status === 'late' ? 'selected' : ''}>Late</option><option value="excused" ${record.status === 'excused' ? 'selected' : ''}>Excused</option></select></td><td><input class="attendance-note" value="${escapeAttribute(record.notes || '')}" placeholder="Optional reason" /></td></tr>`;
      }).join('')}</tbody></table>`;
      document.getElementById('attendanceSave').disabled = !list.length;
      document.getElementById('kpiAttendance').textContent = list.length ? `${existing.size}/${list.length}` : '0';
    } catch (error) {
      showToast(error.message);
    }
  }

  document.getElementById('attendanceDate').value = new Date().toISOString().slice(0, 10);
  document.getElementById('attendanceLoad')?.addEventListener('click', loadAttendance);
  document.getElementById('attendanceSave')?.addEventListener('click', async () => {
    const cls = document.getElementById('attendanceClass').value;
    const date = document.getElementById('attendanceDate').value;
    const records = [...document.querySelectorAll('#attendanceRegister tbody tr')].map((row) => ({
      studentId: row.dataset.id,
      status: row.querySelector('.attendance-status').value,
      notes: row.querySelector('.attendance-note').value.trim(),
    }));
    if (!records.length) return;
    try {
      await api('/api/attendance/batch', { method: 'PUT', body: JSON.stringify({ classLevel: cls, date, records }) });
      showToast('Attendance saved successfully.');
    } catch (error) {
      showToast(error.message);
    }
  });

  const storage = {
    read(key, fallback = []) {
      try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch (_) { return fallback; }
    },
    write(key, value) { localStorage.setItem(key, JSON.stringify(value)); },
  };

  function showToast(message) {
    const toast = document.getElementById('message');
    if (!toast) return;
    toast.textContent = message;
    toast.className = 'message success';
    toast.style.display = 'block';
    clearTimeout(window.teacherToastTimer);
    window.teacherToastTimer = setTimeout(() => { toast.style.display = 'none'; }, 2600);
  }

  function renderRecords(containerId, records, formatter) {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.innerHTML = records.length ? records.slice().reverse().map(formatter).join('') : 'No records added.';
  }

  function renderCbcAssessments() {
    const target = document.getElementById('assessmentRecords');
    if (!target) return;
    document.getElementById('kpiAssessments').textContent = String(cbcAssessments.length);
    if (!cbcAssessments.length) {
      target.innerHTML = '<p>No assessments recorded for your assigned classes.</p>';
      return;
    }
    target.innerHTML = cbcAssessments.map((item) => {
      const outcomes = (item.criteriaResults || [])
        .filter((criterion) => criterion.value)
        .map((criterion) => `${criterion.label}: ${criterion.value}`)
        .join(' • ');
      const editButton = currentSessionRole === 'teacher'
        && item.teacherId === currentUserId
        && item.status === 'draft'
        ? `<button type="button" class="btn btn-ghost assessment-edit" data-id="${escapeAttribute(item.id)}">Edit draft</button>`
        : '';
      return `<div class="record-item"><strong>${escapeHtml(item.learnerName)} — ${escapeHtml(item.learningArea)}</strong><span>${escapeHtml(item.classLevel)} • ${escapeHtml(item.assessmentType)} • ${escapeHtml(item.assessmentDate)} • ${escapeHtml(item.status)}</span>${outcomes ? `<span>${escapeHtml(outcomes)}</span>` : ''}${item.observation ? `<span>${escapeHtml(item.observation)}</span>` : ''}${editButton}</div>`;
    }).join('');
  }

  async function loadCbcAssessments(filters = {}) {
    const params = new URLSearchParams();
    const classLevel = filters.classLevel ?? document.getElementById('assessmentClass').value;
    const learningArea = filters.learningArea ?? document.getElementById('assessmentArea').value;
    const studentId = filters.studentId || '';
    const term = filters.term || '';
    if (classLevel) params.set('classLevel', classLevel);
    if (learningArea) params.set('learningArea', learningArea);
    if (studentId) params.set('studentId', studentId);
    if (term) params.set('term', term);
    try {
      const queryString = params.toString();
      cbcAssessments = unwrap(await api(`/api/cbc-assessments${queryString ? `?${queryString}` : ''}`));
      renderCbcAssessments();
      return true;
    } catch (error) {
      cbcAssessments = [];
      renderCbcAssessments();
      showToast(error.message);
      return false;
    }
  }

  function assessmentPayload(status) {
    return {
      classLevel: document.getElementById('assessmentClass').value,
      studentId: document.getElementById('assessmentLearner').value,
      learningArea: document.getElementById('assessmentArea').value,
      assessmentType: document.getElementById('assessmentType').value.trim(),
      assessmentDate: document.getElementById('assessmentDate').value,
      term: document.getElementById('assessmentTerm').value,
      strand: document.getElementById('assessmentStrand').value.trim(),
      subStrand: document.getElementById('assessmentSubstrand').value.trim(),
      activity: document.getElementById('assessmentActivity').value.trim(),
      method: document.getElementById('assessmentMethod').value.trim(),
      observation: document.getElementById('assessmentObservation').value.trim(),
      evidenceReference: document.getElementById('assessmentEvidence').value.trim(),
      criteriaResults: [...document.querySelectorAll('.assessment-criterion-row')].map((row) => ({
        criterionId: row.dataset.criterionId,
        value: row.querySelector('.assessment-criterion-value').value,
        comment: row.querySelector('.assessment-criterion-comment').value.trim(),
      })),
      status,
    };
  }

  async function saveAssessment(status) {
    const payload = assessmentPayload(status);
    if (!payload.classLevel || !payload.studentId || !payload.learningArea) {
      return showToast('Select an assigned class, learner and learning area.');
    }
    if (!payload.assessmentType || !payload.assessmentDate) {
      return showToast('Enter the assessment type and date.');
    }
    if (!assessmentFramework) return showToast('An assessment framework must be configured before saving.');
    try {
      const saved = await api(
        editingAssessmentId ? `/api/cbc-assessments/${encodeURIComponent(editingAssessmentId)}` : '/api/cbc-assessments',
        { method: editingAssessmentId ? 'PATCH' : 'POST', body: JSON.stringify(payload) }
      );
      if (status === 'draft') editingAssessmentId = saved.id;
      else editingAssessmentId = '';
      if (await loadCbcAssessments()) {
        showToast(status === 'submitted' ? 'Assessment submitted.' : 'Draft saved.');
      }
    } catch (error) {
      showToast(error.message);
    }
  }

  document.getElementById('assessmentDate').value = localDateString();
  document.getElementById('saveAssessmentDraft')?.addEventListener('click', () => saveAssessment('draft'));
  document.getElementById('submitAssessment')?.addEventListener('click', () => saveAssessment('submitted'));
  document.getElementById('assessmentRecords')?.addEventListener('click', async (event) => {
    const button = event.target.closest('.assessment-edit');
    if (!button) return;
    const record = cbcAssessments.find((item) => item.id === button.dataset.id);
    if (!record) return;
    editingAssessmentId = record.id;
    const classSelect = document.getElementById('assessmentClass');
    classSelect.value = record.classLevel;
    renderAssessmentLearners();
    renderAssessmentAreas();
    document.getElementById('assessmentLearner').value = record.studentId;
    document.getElementById('assessmentArea').value = record.learningArea;
    await loadAssessmentFramework();
    document.getElementById('assessmentType').value = record.assessmentType || '';
    document.getElementById('assessmentDate').value = String(record.assessmentDate).slice(0, 10);
    document.getElementById('assessmentTerm').value = record.term || '';
    document.getElementById('assessmentStrand').value = record.strand || '';
    document.getElementById('assessmentSubstrand').value = record.subStrand || '';
    document.getElementById('assessmentActivity').value = record.activity || '';
    document.getElementById('assessmentMethod').value = record.method || '';
    document.getElementById('assessmentObservation').value = record.observation || '';
    document.getElementById('assessmentEvidence').value = record.evidenceReference || '';
    renderAssessmentCriteria(assessmentFramework, record.criteriaResults || []);
    showToast('Draft loaded for editing.');
  });

  document.getElementById('loadFramework')?.addEventListener('click', async () => {
    const classLevel = document.getElementById('frameworkClass').value.trim();
    const learningArea = document.getElementById('frameworkArea').value.trim();
    if (!classLevel || !learningArea) return showToast('Enter a class and learning area.');
    try {
      const response = await api(`/api/cbc-assessments/framework?classLevel=${encodeURIComponent(classLevel)}&learningArea=${encodeURIComponent(learningArea)}`);
      if (!response.data) {
        document.getElementById('frameworkStatus').textContent = 'No saved framework found.';
        return;
      }
      document.getElementById('frameworkJson').value = JSON.stringify({ criteria: response.data.criteria }, null, 2);
      document.getElementById('frameworkStatus').textContent = 'Framework loaded.';
    } catch (error) {
      document.getElementById('frameworkStatus').textContent = error.message;
    }
  });

  document.getElementById('saveFramework')?.addEventListener('click', async () => {
    const classLevel = document.getElementById('frameworkClass').value.trim();
    const learningArea = document.getElementById('frameworkArea').value.trim();
    try {
      const framework = JSON.parse(document.getElementById('frameworkJson').value);
      const response = await api('/api/cbc-assessments/framework', {
        method: 'PUT',
        body: JSON.stringify({ classLevel, learningArea, framework }),
      });
      document.getElementById('frameworkStatus').textContent = 'Framework saved.';
      if (classLevel === document.getElementById('assessmentClass').value
          && learningArea === document.getElementById('assessmentArea').value) {
        assessmentFramework = response.data;
        renderAssessmentCriteria(assessmentFramework);
      }
    } catch (error) {
      document.getElementById('frameworkStatus').textContent = error instanceof SyntaxError
        ? 'Framework JSON is invalid.'
        : error.message;
    }
  });

  document.getElementById('savePortfolio')?.addEventListener('click', () => {
    const learner = document.getElementById('portfolioLearner');
    if (!learner.value) return showToast('Select a learner.');
    const fileInput = document.getElementById('portfolioFile');
    const record = { learnerId: learner.value, learnerName: learner.options[learner.selectedIndex].text, type: document.getElementById('portfolioType').value, title: document.getElementById('portfolioTitle').value, fileName: fileInput.files[0]?.name || 'No file attached', date: new Date().toISOString() };
    const records = storage.read('teacherPortfolios');
    records.push(record);
    storage.write('teacherPortfolios', records);
    renderRecords('portfolioRecords', records, (item) => `<div class="record-item"><strong>${escapeHtml(item.title || item.type)}</strong><span>${escapeHtml(item.learnerName)} • ${escapeHtml(item.type)} • ${escapeHtml(item.fileName)}</span></div>`);
    showToast('Portfolio evidence saved.');
  });

  document.getElementById('savePlan')?.addEventListener('click', () => {
    const record = { cls: document.getElementById('planClass').value, date: document.getElementById('planDate').value, area: document.getElementById('planArea').value, strand: document.getElementById('planStrand').value, objective: document.getElementById('planObjective').value, activities: document.getElementById('planActivities').value };
    if (!record.cls || !record.date || !record.area) return showToast('Add class, date and learning area.');
    const records = storage.read('teacherLessonPlans');
    records.push(record);
    storage.write('teacherLessonPlans', records);
    renderRecords('planRecords', records, (item) => `<div class="record-item"><strong>${escapeHtml(item.area)} — ${escapeHtml(item.cls)}</strong><span>${escapeHtml(item.date)} • ${escapeHtml(item.strand)} • ${escapeHtml(item.objective)}</span></div>`);
    showToast('Lesson plan saved.');
  });

  document.getElementById('saveAssignment')?.addEventListener('click', () => {
    const record = { cls: document.getElementById('assignmentClass').value, title: document.getElementById('assignmentTitle').value, due: document.getElementById('assignmentDue').value };
    if (!record.cls || !record.title) return showToast('Select a class and enter an assignment title.');
    const records = storage.read('teacherAssignments');
    records.push(record);
    storage.write('teacherAssignments', records);
    renderRecords('assignmentRecords', records, (item) => `<div class="record-item"><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.cls)} • Due ${escapeHtml(item.due || 'not set')}</span></div>`);
    showToast('Assignment created.');
  });

  function renderStoredViews() {
    renderRecords('portfolioRecords', storage.read('teacherPortfolios'), (item) => `<div class="record-item"><strong>${escapeHtml(item.title || item.type)}</strong><span>${escapeHtml(item.learnerName)} • ${escapeHtml(item.type)} • ${escapeHtml(item.fileName)}</span></div>`);
    renderRecords('planRecords', storage.read('teacherLessonPlans'), (item) => `<div class="record-item"><strong>${escapeHtml(item.area)} — ${escapeHtml(item.cls)}</strong><span>${escapeHtml(item.date)} • ${escapeHtml(item.strand)}</span></div>`);
    renderRecords('assignmentRecords', storage.read('teacherAssignments'), (item) => `<div class="record-item"><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.cls)} • Due ${escapeHtml(item.due || 'not set')}</span></div>`);
  }

  const timetable = document.getElementById('timetableGrid');
  if (timetable) {
    const days = ['Time', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
    timetable.innerHTML = days.map((day) => `<div class="head">${day}</div>`).join('');
    ['8:00', '9:00', '10:00', '11:00', '12:00', '2:00'].forEach((time) => {
      timetable.insertAdjacentHTML('beforeend', `<div class="head">${time}</div>`);
      for (let day = 0; day < 5; day += 1) timetable.insertAdjacentHTML('beforeend', '<div>—</div>');
    });
  }

  document.getElementById('loadReport')?.addEventListener('click', async () => {
    const learner = document.getElementById('reportLearner');
    if (!learner.value) return showToast('Select a learner.');
    const term = document.getElementById('reportTerm').value;
    try {
      const params = new URLSearchParams({ studentId: learner.value, term, status: 'submitted' });
      const records = unwrap(await api(`/api/cbc-assessments?${params}`));
      const preview = document.getElementById('reportPreview');
      preview.innerHTML = `<div class="report-learner"><strong>${escapeHtml(learner.options[learner.selectedIndex].text)}</strong><span>${escapeHtml(term)}</span></div><div class="report-competencies">${records.length ? records.map((item) => {
        const outcomes = (item.criteriaResults || []).filter((criterion) => criterion.value)
          .map((criterion) => `${criterion.label}: ${criterion.value}`).join(' • ');
        const strandPath = [item.strand, item.subStrand].filter(Boolean).map(escapeHtml).join(' → ');
        return `<div class="record-item"><strong>${escapeHtml(item.learningArea)} — ${escapeHtml(item.assessmentDate)}</strong>${strandPath ? `<span>Strand: ${strandPath}</span>` : ''}<span>${escapeHtml(item.assessmentType)} • ${escapeHtml(outcomes || 'No outcomes recorded')}</span><span>${escapeHtml(item.observation || 'No teacher observation recorded.')}</span></div>`;
      }).join('') : '<div class="record-item"><strong>No competency records</strong><span>Add CBC assessments to build this report.</span></div>'}</div>`;
    } catch (error) {
      showToast(error.message);
    }
  });

  document.getElementById('teacherSearch')?.addEventListener('input', (event) => {
    const term = event.target.value.trim().toLowerCase();
    document.querySelectorAll('.teacher-nav button[data-view]').forEach((button) => {
      button.style.display = !term || button.textContent.toLowerCase().includes(term) ? '' : 'none';
    });
  });

  renderStoredViews();
  loadTeacherData();
})();
