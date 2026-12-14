const token = localStorage.getItem('token') || localStorage.getItem('teacherToken');
if (!token) {
  window.location.href = '/portal/teachers/login.html';
}

const JUNIOR_AND_UPPER_PRIMARY_SUBJECTS = [
  { name: 'Mathematics', label: 'Mathematics', defaultMax: 100 },
  { name: 'English Paper 1', label: 'Eng P1', defaultMax: 50 },
  { name: 'English Paper 2', label: 'Eng P2', defaultMax: 50 },
  { name: 'ENGLISH TOTAL', label: 'ENG TOTAL', defaultMax: 100, computed: true, from: ['English Paper 1', 'English Paper 2'] },
  { name: 'Science', label: 'Science', defaultMax: 50 },
  { name: 'Kiswahili Paper 1', label: 'Kisw P1', defaultMax: 50 },
  { name: 'Kiswahili Paper 2', label: 'Kisw P2', defaultMax: 50 },
  { name: 'KISWAHILI TOTAL', label: 'KISW TOTAL', defaultMax: 100, computed: true, from: ['Kiswahili Paper 1', 'Kiswahili Paper 2'] },
  { name: 'Agriculture', label: 'Agriculture', defaultMax: 50 },
  { name: 'Creative Arts', label: 'Creative Arts', defaultMax: 50 },
  { name: 'Social Studies', label: 'Social Studies', defaultMax: 50 },
  { name: 'CRE', label: 'CRE', defaultMax: 50 },
  { name: 'Pre-Technical Studies', label: 'Pre-Tech', defaultMax: 50 }
  // TOTAL / POSITION are handled as dedicated columns (grand total out of 600)
];

const EARLY_CHILDHOOD_SUBJECTS = [
  { name: 'Mathematical Activities', label: 'Math Act.', defaultMax: 100 },
  { name: 'English Activities', label: 'English', defaultMax: 100 },
  { name: 'Kiswahili Activities', label: 'Kiswahili', defaultMax: 100 },
  { name: 'Environmental Activities', label: 'Env. Act.', defaultMax: 100 },
  { name: 'Hygiene and Nutrition', label: 'Hygiene', defaultMax: 100 },
  { name: 'Psychomotor Activities', label: 'Psychomotor', defaultMax: 100 },
  { name: 'Creative Activities', label: 'Creative', defaultMax: 100 },
  { name: 'Religious Activities', label: 'Religious', defaultMax: 100 }
];

// Lower primary (Grade 1–3) — simpler single-paper layout
const LOWER_PRIMARY_SUBJECTS = [
  { name: 'Mathematics', label: 'Math', defaultMax: 100 },
  { name: 'English', label: 'English', defaultMax: 100 },
  { name: 'Kiswahili', label: 'Kiswahili', defaultMax: 100 },
  { name: 'Science and Technology', label: 'Science', defaultMax: 50 },
  { name: 'Social Studies', label: 'SST', defaultMax: 50 },
  { name: 'Creative Arts', label: 'C/Arts', defaultMax: 50 },
  { name: 'Religious Education', label: 'CRE', defaultMax: 50 },
  { name: 'Agriculture', label: 'Agri', defaultMax: 50 }
];

function normalizeClass(classLevel) {
  return String(classLevel || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function getSubjectsByClass(classLevel) {
  const c = normalizeClass(classLevel);
  const early = ['playgroup', 'play group', 'pp1', 'pp2', 'pp3'];
  if (early.includes(c)) return EARLY_CHILDHOOD_SUBJECTS;

  // Grade 4–6 and Grade 7–9 (incl. 7X/7Y/8X/8Y)
  if (/^grade\s*[4-9]/.test(c) || /^g\s*[4-9]/.test(c) || c === 'j.s.s' || c === 'jss') {
    return JUNIOR_AND_UPPER_PRIMARY_SUBJECTS;
  }

  // Grade 1–3
  if (/^grade\s*[1-3]/.test(c) || /^g\s*[1-3]/.test(c)) {
    return LOWER_PRIMARY_SUBJECTS;
  }

  // Default to upper primary / junior sheet
  return JUNIOR_AND_UPPER_PRIMARY_SUBJECTS;
}

function isComputedSubject(subject) {
  return !!(subject && subject.computed);
}

function entrySubjects(subjects) {
  return subjects.filter(s => !isComputedSubject(s));
}

function grandTotalMax(subjects) {
  // Sum of entry max scores only (papers), matching sheet "TOTAL out of 600"
  return entrySubjects(subjects).reduce((sum, s) => sum + (Number(s.defaultMax) || 0), 0);
}

// GLOBAL VARIABLES

let activeAcademicYear = String(new Date().getFullYear());
let currentStudents = [];
let allowedSubjectNames = null;
let isPastDueDate = false;
let lockedSubjects = new Set();

let autoSaveEnabled = true;
let autoSaveTimeout = null;
const AUTO_SAVE_DELAY = 1200; // 1.2 seconds
let saveFailCount = 0;
const MAX_AUTO_SAVE_FAILURES = 2;

const elements = {
  classSelect: document.getElementById('classSelect'),
  termSelect: document.getElementById('termSelect'),
  examSelect: document.getElementById('examSelect'),
  loadBtn: document.getElementById('loadBtn'),
  submitBtn: document.getElementById('submitClassBtn'),
  clearBtn: document.getElementById('clearBtn'),
  logoutBtn: document.getElementById('logoutBtn'),
  studentsSection: document.getElementById('studentsSection'),
  classTitle: document.getElementById('classTitle'),
  headerRow: document.getElementById('headerRow'),
  outOfRow: document.getElementById('outOfRow'),
  studentsBody: document.getElementById('studentsBody'),
  message: document.getElementById('message'),
  notificationsSection: document.getElementById('notificationsSection'),
  notificationsList: document.getElementById('notificationsList')
};

// Load auto-save preference
function loadAutoSavePreference() {
  const saved = localStorage.getItem('autoSaveEnabled');
  if (saved !== null) autoSaveEnabled = saved === 'true';
  const toggle = document.getElementById('autoSaveToggle');
  if (toggle) toggle.checked = autoSaveEnabled;
}

// Auto-save toggle
function toggleAutoSave(enabled) {
  autoSaveEnabled = enabled;
  localStorage.setItem('autoSaveEnabled', enabled);
}

// UI HELPERS

function showMessage(text, type = 'info') {
  if (!elements.message) return;
  elements.message.textContent = text;
  elements.message.className = `message ${type}`;
  elements.message.style.display = 'block';
  setTimeout(() => {
    if (elements.message) elements.message.style.display = 'none';
  }, 7000);
}

// Visual Auto-save Indicator
function showSaveStatus(message, type = 'info') {
  let indicator = document.getElementById('autoSaveIndicator');
  if (!indicator) {
    indicator = document.createElement('div');
    indicator.id = 'autoSaveIndicator';
    indicator.style.cssText = `
      position: fixed; top: 20px; right: 20px; z-index: 10000;
      background: rgba(0,0,0,0.85); color: white; padding: 10px 16px;
      border-radius: 8px; font-size: 14px; font-weight: 500;
      box-shadow: 0 4px 12px rgba(0,0,0,0.3); display: none;
      align-items: center; gap: 8px; transition: all 0.3s ease;
    `;
    document.body.appendChild(indicator);
  }

  let icon = '';
  if (type === 'saving') icon = '⟳';
  else if (type === 'success') icon = '✓';
  else if (type === 'error') icon = '⚠';

  indicator.innerHTML = `${icon} ${message}`;
  indicator.style.display = 'flex';
  indicator.style.opacity = '1';

  if (type === 'success') {
    setTimeout(() => {
      indicator.style.opacity = '0';
      setTimeout(() => {
        indicator.style.display = 'none';
        indicator.style.opacity = '1';
      }, 300);
    }, 3000);
  }
}

function authHeaders() {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`
  };
}

function unwrapList(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.data)) return data.data;
  if (data && Array.isArray(data.students)) return data.students;
  if (data && Array.isArray(data.learners)) return data.learners;
  return [];
}


/** Combined term key sent to API, e.g. "Term 1 - Opener Exam" */
function getAssessmentKey() {
  const term = elements.termSelect?.value?.trim() || '';
  const exam = elements.examSelect?.value?.trim() || '';
  if (!term || !exam) return null;
  return term + ' - ' + exam;
}

function getAssessmentLabel() {
  return getAssessmentKey() || '';
}

// Enable exam only after term is chosen
elements.termSelect?.addEventListener('change', function () {
  const exam = elements.examSelect;
  if (!exam) return;
  if (this.value) {
    exam.disabled = false;
  } else {
    exam.value = '';
    exam.disabled = true;
  }
  // Hide grid when selection changes
  if (elements.studentsSection) elements.studentsSection.style.display = 'none';
});
elements.examSelect?.addEventListener('change', function () {
  if (elements.studentsSection) elements.studentsSection.style.display = 'none';
});

// SAVE FUNCTION

async function saveResults(isAuto = false) {
  if (isPastDueDate || (isAuto && !autoSaveEnabled)) return;

  const cls = elements.classSelect.value?.trim();
  const termOnly = elements.termSelect?.value?.trim() || '';
  const examOnly = elements.examSelect?.value?.trim() || '';
  const term = getAssessmentKey();
  if (!cls || !term) return;

  const maxScores = getMaxScoresFromHeader();
  const scoreInputs = document.querySelectorAll('.score-input:not(:disabled)');

  const byStudent = new Map();
  const skipped = [];

  // Only allow IDs that belong to currently loaded learners
  const validIds = new Set(
    (currentStudents || [])
      .map((s) => String(s._id || s.id || s.studentId || ''))
      .filter(Boolean)
  );

  scoreInputs.forEach((input) => {
    let studentId = input.dataset.student;
    const subjectName = input.dataset.subject;
    if (!studentId || !subjectName) return;

    studentId = String(studentId).trim();

    // Reject empty / placeholder / non-loaded IDs (prevents FK violations)
    if (!studentId || studentId === 'undefined' || studentId === 'null') {
      skipped.push({ reason: 'empty id', subject: subjectName });
      return;
    }
    if (validIds.size && !validIds.has(studentId)) {
      skipped.push({ reason: 'unknown studentId', studentId, subject: subjectName });
      return;
    }

    const max = maxScores.get(subjectName) ?? 100;
    const raw = input.value.trim();
    // Skip blank cells on auto-save so we don't flood DB with zeros
    if (raw === '' && isAuto) return;
    const score = raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(score)) return;

    if (!byStudent.has(studentId)) byStudent.set(studentId, []);
    byStudent.get(studentId).push({ name: subjectName, score, maxScore: max });
  });

  if (byStudent.size === 0) {
    if (!isAuto && skipped.length) {
      showMessage(
        'No valid student scores to save. Reload the class (IDs may be missing).',
        'error'
      );
    }
    return;
  }

  if (skipped.length) {
    console.warn('Skipped score rows (FK safety):', skipped);
  }

  const payload = {
    classLevel: cls,
    term,
    academicTerm: termOnly,
    examType: examOnly,
    exam: examOnly,
    academicYear: activeAcademicYear,
    results: Array.from(byStudent.entries()).map(([studentId, subjects]) => ({
      studentId,
      student_id: studentId, // some backends expect snake_case
      subjects
    }))
  };

  console.log('Saving results-grid payload', {
    classLevel: cls,
    term,
    studentCount: byStudent.size,
    sampleIds: Array.from(byStudent.keys()).slice(0, 3)
  });

  showSaveStatus(isAuto ? 'Auto-saving...' : 'Saving...', 'saving');

  try {
    const res = await fetch('/api/teachers/results-grid', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      const msg =
        errData.message ||
        errData.error ||
        errData.detail ||
        (typeof errData === 'string' ? errData : null) ||
        `Failed to save results (${res.status})`;
      // Surface FK issues clearly
      if (/foreign key|student_id/i.test(msg)) {
        throw new Error(
          'Student ID not found in database. Reload learners and try again. (' + msg + ')'
        );
      }
      throw new Error(msg);
    }

    const data = await res.json();
    saveFailCount = 0;
    showSaveStatus(
      `✓ Saved ${data.saved != null ? data.saved : byStudent.size} results`,
      'success'
    );
    if (!isAuto) {
      showMessage(`Saved results for ${cls} · ${term}`, 'success');
    }
  } catch (err) {
    console.error('Save error:', err);
    showSaveStatus(`Save failed: ${err.message}`, 'error');
    if (!isAuto) showMessage(err.message, 'error');
    saveFailCount += 1;
    if (isAuto && saveFailCount >= MAX_AUTO_SAVE_FAILURES) {
      autoSaveEnabled = false;
      const toggle = document.getElementById('autoSaveToggle');
      if (toggle) toggle.checked = false;
      showMessage('Auto-save paused after repeated server errors. Fix IDs or click Save manually.', 'error');
    }
  }
}

// Debounced Auto-save
function triggerAutoSave() {
  if (!autoSaveEnabled || isPastDueDate) return;
  clearTimeout(autoSaveTimeout);
  autoSaveTimeout = setTimeout(() => saveResults(true), AUTO_SAVE_DELAY);
}

// ==================== VALIDATION & COMPUTE ====================

function validateScoreInput(input, max) {
  const val = input.value.trim();
  if (val === '') {
    input.style.borderColor = '';
    input.setCustomValidity('');
    return;
  }
  const num = Number(val);
  if (isNaN(num) || num < 0 || num > max) {
    input.style.borderColor = 'red';
    input.setCustomValidity(`Score must be 0–${max}`);
  } else {
    input.style.borderColor = '';
    input.setCustomValidity('');
  }
}

function getMaxScoresFromHeader() {
  const map = new Map();
  document.querySelectorAll('.outof-input').forEach(input => {
    const subject = input.dataset.subject;
    let max = Number(input.value);
    map.set(subject, Number.isFinite(max) && max > 0 ? max : 100);
  });
  return map;
}

function computeTotalsAndPositions() {
  const rows = Array.from(elements.studentsBody.querySelectorAll('tr'));
  const cls = elements.classSelect?.value?.trim() || '';
  const subjects = getSubjectsByClass(cls);

  rows.forEach(row => {
    // Paper totals (English TOTAL, Kiswahili TOTAL)
    subjects.filter(isComputedSubject).forEach(sub => {
      const cell = row.querySelector('[data-computed="' + sub.name.replace(/"/g, '\\') + '"]');
      if (!cell) return;
      let sum = 0;
      (sub.from || []).forEach(srcName => {
        const input = row.querySelector('.score-input[data-subject="' + srcName.replace(/"/g, '\\') + '"]');
        if (!input) return;
        const val = input.value.trim();
        sum += val === '' ? 0 : (Number(val) || 0);
      });
      cell.textContent = sum;
    });

    // Grand TOTAL = sum of all entry (non-computed) scores
    let total = 0;
    row.querySelectorAll('.score-input').forEach(input => {
      const val = input.value.trim();
      total += val === '' ? 0 : (Number(val) || 0);
    });
    const totalCell = row.querySelector('[data-total]');
    if (totalCell) totalCell.textContent = total;
  });

  // Position ranking by grand total (highest first); ties share position style simply sequential
  const sortedRows = [...rows].sort((a, b) => {
    const ta = Number(a.querySelector('[data-total]')?.textContent) || 0;
    const tb = Number(b.querySelector('[data-total]')?.textContent) || 0;
    return tb - ta;
  });

  let lastScore = null;
  let lastPos = 0;
  sortedRows.forEach((row, idx) => {
    const score = Number(row.querySelector('[data-total]')?.textContent) || 0;
    const posCell = row.querySelector('[data-position]');
    if (!posCell) return;
    if (score === lastScore) {
      posCell.textContent = lastPos;
    } else {
      lastPos = idx + 1;
      lastScore = score;
      posCell.textContent = lastPos;
    }
  });
}

// LOAD NOTIFICATIONS

async function loadNotifications() {
  try {
    const res = await fetch('/api/teachers/result-due', {
      headers: { Authorization: `Bearer ${token}` }
    });

    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        localStorage.removeItem('token');
        localStorage.removeItem('teacherToken');
        window.location.href = '/portal/teachers/login.html';
      }
      return;
    }

    const dueDates = await res.json();
    const list = Array.isArray(dueDates) ? dueDates : unwrapList(dueDates);
    const now = new Date();
    const upcoming = list.filter(dd => dd.dueDate && new Date(dd.dueDate) > now);

    if (upcoming.length === 0) {
      if (elements.notificationsSection) elements.notificationsSection.style.display = 'none';
      return;
    }

    upcoming.sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate));

    const html = upcoming.slice(0, 5).map(dd => {
      const due = new Date(dd.dueDate);
      const days = Math.ceil((due - now) / 86400000);
      const isUrgent = days <= 3;
      const isOverdue = days < 0;

      let cls = 'notification-item';
      if (isOverdue) cls += ' danger';
      else if (isUrgent) cls += ' warning';

      return `
        <div class="${cls}">
          <div class="notification-content">
            <h4>${dd.subject ? `Due: ${dd.subject}` : `Class ${dd.classLevel || 'All'} Results`}</h4>
            <p>Due by ${due.toLocaleDateString()}</p>
          </div>
          <div class="notification-date">
            ${isOverdue ? 'Overdue' : days === 0 ? 'Today' : `${days} day${days !== 1 ? 's' : ''}`}
          </div>
        </div>`;
    }).join('');

    elements.notificationsList.innerHTML = html;
    elements.notificationsSection.style.display = 'block';
  } catch (err) {
    console.error('Notifications error:', err);
    if (elements.notificationsSection) elements.notificationsSection.style.display = 'none';
  }
}

// ==================== RENDER TABLE ====================

function renderTable(className, term) {
  const configuredSubjects = getSubjectsByClass(className);
  const subjects = Array.isArray(allowedSubjectNames)
    ? configuredSubjects.filter((subject) => (
        subject.computed
          ? subject.from.every((name) => allowedSubjectNames.some((allowed) => allowed.toLowerCase() === name.toLowerCase()))
          : allowedSubjectNames.some((allowed) => allowed.toLowerCase() === subject.name.toLowerCase())
      ))
    : configuredSubjects;
  const totalMax = grandTotalMax(subjects);

  elements.classTitle.textContent = `${className} • ${term} • ${activeAcademicYear}`;

  // Header row
  elements.headerRow.innerHTML = `
    <th class="sticky-col">Student's Name</th>
    ${subjects.map(s => `
      <th class="${s.computed ? 'computed-col' : ''}" title="${s.name}">
        ${s.label || s.name}
      </th>
    `).join('')}
    <th class="total-col">TOTAL</th>
    <th class="pos-col">POSITION</th>
  `;

  // OUT OF row
  if (elements.outOfRow) {
    elements.outOfRow.innerHTML = `
      <th class="sticky-col">OUT OF</th>
      ${subjects.map(s => {
        if (s.computed) {
          return `<th class="computed-col"><span class="outof-readonly">${s.defaultMax}</span></th>`;
        }
        return `<th>
          <input type="number" min="1" step="1" class="outof-input"
            data-subject="${s.name}" value="${s.defaultMax}" />
        </th>`;
      }).join('')}
      <th class="total-col"><span class="outof-readonly">${totalMax}</span></th>
      <th class="pos-col"></th>
    `;
  }

  // Student rows
  elements.studentsBody.innerHTML = currentStudents.map(student => {
    const sid = student._id || student.id;
    const existing = student.existingSubjects || [];
    const byName = {};
    existing.forEach(x => {
      const n = x.name || x.subject || x.subjectName;
      if (n) byName[n] = x;
    });

    const cells = subjects.map(s => {
      if (s.computed) {
        return `<td class="computed-col" data-computed="${s.name}">0</td>`;
      }
      const prev = byName[s.name];
      const val = prev && (prev.score != null || prev.marks != null)
        ? (prev.score ?? prev.marks)
        : '';
      const locked = lockedSubjects.has(s.name) || isPastDueDate;
      return `<td>
        <input type="number" min="0" step="1" class="score-input"
          data-student="${sid}"
          data-subject="${s.name}"
          value="${val === '' || val == null ? '' : val}"
          ${locked ? 'disabled' : ''}
          inputmode="numeric"
        />
      </td>`;
    }).join('');

    return `<tr data-student="${sid}">
      <td class="sticky-col student-name">${student.name || '—'}</td>
      ${cells}
      <td class="total-col" data-total>0</td>
      <td class="pos-col" data-position>—</td>
    </tr>`;
  }).join('');

  // Wire score inputs
  document.querySelectorAll('.score-input').forEach(input => {
    input.addEventListener('input', () => {
      const maxMap = getMaxScoresFromHeader();
      const max = maxMap.get(input.dataset.subject) ?? 100;
      validateScoreInput(input, max);
      computeTotalsAndPositions();
      if (autoSaveEnabled && !isPastDueDate) triggerAutoSave();
    });
    input.addEventListener('blur', () => {
      const maxMap = getMaxScoresFromHeader();
      const max = maxMap.get(input.dataset.subject) ?? 100;
      validateScoreInput(input, max);
    });
  });

  document.querySelectorAll('.outof-input').forEach(input => {
    input.addEventListener('change', () => {
      computeTotalsAndPositions();
      document.querySelectorAll(`.score-input[data-subject="${input.dataset.subject}"]`).forEach(si => {
        const max = Number(input.value) || 100;
        validateScoreInput(si, max);
      });
      if (autoSaveEnabled && !isPastDueDate) triggerAutoSave();
    });
  });

  computeTotalsAndPositions();
}

// ==================== LOAD CLASS DATA ====================

elements.loadBtn?.addEventListener('click', async () => {
  const cls = elements.classSelect.value?.trim();
  const termOnly = elements.termSelect?.value?.trim() || '';
  const examOnly = elements.examSelect?.value?.trim() || '';
  const term = getAssessmentKey();
  if (!cls) {
    showMessage('Please select a class.', 'error');
    return;
  }
  if (!termOnly) {
    showMessage('Please select a term first (Term 1, 2 or 3).', 'error');
    return;
  }
  if (!examOnly) {
    showMessage('Please select the exam (Opener, Midterm or End Term).', 'error');
    return;
  }

  showMessage('Loading learners...', 'loading');
  elements.loadBtn.disabled = true;

  try {
    // Load the scoped class and subject view from the teacher endpoint.
    let students = [];
    let meta = {};

    try {
      const res = await fetch(
        `/api/teachers/results-grid?classLevel=${encodeURIComponent(cls)}&term=${encodeURIComponent(term)}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (res.ok) {
        const data = await res.json();
        students = unwrapList(data.students || data);
        activeAcademicYear = String(data.academicYear || activeAcademicYear);
        allowedSubjectNames = Array.isArray(data.allowedSubjects) ? data.allowedSubjects : null;
        if (data.isPastDueDate != null) isPastDueDate = !!data.isPastDueDate;
        if (Array.isArray(data.lockedSubjects)) {
          lockedSubjects = new Set(data.lockedSubjects);
        }
        meta = data;
      } else if (res.status === 401) {
        localStorage.removeItem('token');
        localStorage.removeItem('teacherToken');
        window.location.href = '/portal/teachers/login.html';
        return;
      } else if (res.status === 403) {
        const error = await res.json().catch(() => ({}));
        showMessage(error.message || 'You are not assigned to this class.', 'error');
        elements.studentsSection.style.display = 'none';
        return;
      } else if (!res.ok) {
        const error = await res.json().catch(() => ({}));
        showMessage(error.message || 'Failed to load the class results grid.', 'error');
        elements.studentsSection.style.display = 'none';
        return;
      }
    } catch (err) {
      showMessage(`Error loading class: ${err.message}`, 'error');
      elements.studentsSection.style.display = 'none';
      return;
    }

    if (!students.length && !elements.message?.textContent) {
      showMessage('No learners found for this class and academic year.', 'info');
    }

    if (Array.isArray(allowedSubjectNames) && allowedSubjectNames.length === 0) {
      showMessage('You do not have a subject assignment for this class.', 'error');
      elements.studentsSection.style.display = 'none';
      return;
    }

    currentStudents = students.map(s => {
      // Prefer DB primary key fields in order — must match results.student_id FK
      const sid =
        s.studentId ||
        s.student_id ||
        s._id ||
        s.id ||
        s.uuid ||
        null;
      if (!sid) {
        console.warn('Learner missing primary key; scores will not save for:', s);
      }
      return {
        ...s,
        _id: sid,
        id: sid,
        name:
          s.name ||
          s.fullName ||
          [s.firstName, s.lastName].filter(Boolean).join(' ') ||
          '—',
        existingSubjects: s.existingSubjects || s.subjects || s.results || []
      };
    }).filter(s => s._id);

    if (!currentStudents.length) {
      showMessage('No learners found for this class.', 'error');
      elements.studentsSection.style.display = 'none';
      return;
    }

    renderTable(cls, term);
    elements.studentsSection.style.display = 'block';
    showMessage(`Loaded ${currentStudents.length} learner(s).`, 'success');
  } catch (err) {
    console.error(err);
    showMessage(`Error loading data: ${err.message}`, 'error');
  } finally {
    elements.loadBtn.disabled = false;
  }
});

// Clear Button
elements.clearBtn?.addEventListener('click', () => {
  if (!confirm('Clear all scores on this page?')) return;
  document.querySelectorAll('.score-input:not(:disabled)').forEach(i => {
    i.value = '';
  });
  computeTotalsAndPositions();
  if (autoSaveEnabled && !isPastDueDate) triggerAutoSave();
});

// Logout
elements.logoutBtn?.addEventListener('click', () => {
  if (confirm('Log out?')) {
    localStorage.removeItem('token');
    localStorage.removeItem('teacherToken');
    window.location.href = '/portal/teachers/login.html';
  }
});

loadAutoSavePreference();
loadNotifications();

document.getElementById('autoSaveToggle')?.addEventListener('change', (e) => {
  toggleAutoSave(e.target.checked);
});

console.log('Enter Results grid loaded');
