const token = localStorage.getItem('token') || localStorage.getItem('teacherToken');
if (!token) {
  window.location.href = '/teachers/login.html';
}

// ==================== SUBJECT CONFIG ====================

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

const PRIMARY_SUBJECTS = [
  { name: 'Mathematics', label: 'Math', defaultMax: 100 },
  { name: 'English', label: 'ENG', defaultMax: 100 },
  { name: 'Kiswahili', label: 'KISW', defaultMax: 100 },
  { name: 'Science and Technology', label: 'SCI', defaultMax: 100 },
  { name: 'Social Studies', label: 'SST', defaultMax: 100 },
  { name: 'Agriculture', label: 'AGRI', defaultMax: 70 },
  { name: 'Home Science', label: 'H/SC', defaultMax: 70 },
  { name: 'Creative Arts', label: 'C/ARTS', defaultMax: 100 },
  { name: 'Physical and Health Education', label: 'PHE', defaultMax: 100 },
  { name: 'Religious Education', label: 'CRE/IRE', defaultMax: 100 }
];

function getSubjectsByClass(classLevel) {
  if (!classLevel) return PRIMARY_SUBJECTS;
  const earlyChildhoodClasses = ['Playgroup', 'PP1', 'PP2', 'PP3'];
  return earlyChildhoodClasses.includes(classLevel) ? EARLY_CHILDHOOD_SUBJECTS : PRIMARY_SUBJECTS;
}

// GLOBAL VARIABLES

const CURRENT_YEAR = 2026;
let currentStudents = [];
let isPastDueDate = false;
let lockedSubjects = new Set();

let autoSaveEnabled = true;
let autoSaveTimeout = null;
const AUTO_SAVE_DELAY = 1200; // 1.2 seconds

const elements = {
  classSelect: document.getElementById('classSelect'),
  termSelect: document.getElementById('termSelect'),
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

// SAVE FUNCTION

async function saveResults(isAuto = false) {
  if (isPastDueDate || (isAuto && !autoSaveEnabled)) return;

  const cls = elements.classSelect.value?.trim();
  const term = elements.termSelect.value?.trim();
  if (!cls || !term) return;

  const maxScores = getMaxScoresFromHeader();
  const scoreInputs = document.querySelectorAll('.score-input:not(:disabled)');

  const byStudent = new Map();

  scoreInputs.forEach(input => {
    const studentId = input.dataset.student;
    const subjectName = input.dataset.subject;
    if (!studentId || !subjectName) return;

    const max = maxScores.get(subjectName) ?? 100;
    const raw = input.value.trim();
    const score = raw === '' ? 0 : Number(raw);

    if (!Number.isFinite(score)) return;

    if (!byStudent.has(studentId)) byStudent.set(studentId, []);
    byStudent.get(studentId).push({ name: subjectName, score, maxScore: max });
  });

  if (byStudent.size === 0) return;

  const payload = {
    classLevel: cls,
    term,
    results: Array.from(byStudent.entries()).map(([studentId, subjects]) => ({
      studentId,
      subjects
    }))
  };

  showSaveStatus(isAuto ? 'Auto-saving...' : 'Saving...', 'saving');

  try {
    const res = await fetch('/api/teachers/results-grid', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.message || `Server error (${res.status})`);
    }

    const data = await res.json();
    showSaveStatus(`✓ Saved ${data.saved != null ? data.saved : byStudent.size} results`, 'success');
    if (!isAuto) {
      showMessage(`Saved results for ${cls} · ${term}`, 'success');
    }
  } catch (err) {
    console.error('Save error:', err);
    showSaveStatus(`Save failed: ${err.message}`, 'error');
    if (!isAuto) showMessage(err.message, 'error');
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

  rows.forEach(row => {
    let total = 0;
    row.querySelectorAll('.score-input').forEach(input => {
      const val = input.value.trim();
      total += val === '' ? 0 : (Number(val) || 0);
    });
    const totalCell = row.querySelector('[data-total]');
    if (totalCell) totalCell.textContent = total;
  });

  // Position ranking
  const sortedRows = [...rows].sort((a, b) => {
    const ta = Number(a.querySelector('[data-total]')?.textContent) || 0;
    const tb = Number(b.querySelector('[data-total]')?.textContent) || 0;
    return tb - ta;
  });

  sortedRows.forEach((row, idx) => {
    const posCell = row.querySelector('[data-position]');
    if (posCell) posCell.textContent = idx + 1;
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
        window.location.href = '/teachers/login.html';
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
  const subjects = getSubjectsByClass(className);
  elements.classTitle.textContent = `${className} — ${term} ${CURRENT_YEAR}`;

  // Header
  elements.headerRow.innerHTML = `
    <th style="min-width:200px; text-align:left;">Learner Name</th>
    ${subjects.map(s => `<th style="min-width:88px; text-align:center;">${s.label}</th>`).join('')}
    <th style="min-width:80px; text-align:center;">TOTAL</th>
    <th style="min-width:90px; text-align:center;">POSITION</th>
  `;

  // Out Of Row
  elements.outOfRow.innerHTML = `
    <th>OUT OF</th>
    ${subjects.map(s => `
      <th style="text-align:center;">
        <input type="number" class="outof-input" data-subject="${s.name}"
               value="${s.defaultMax}" min="1"
               ${isPastDueDate ? 'disabled' : ''}>
      </th>
    `).join('')}
    <th></th><th></th>
  `;

  // Students
  elements.studentsBody.innerHTML = currentStudents.map(student => {
    const existingSubjects = student.existingSubjects || student.subjects || [];
    const existingMap = new Map(
      (Array.isArray(existingSubjects) ? existingSubjects : []).map(sub => [sub.name, sub])
    );
    const name = student.name || student.fullName || '—';
    const id = student._id || student.id || '';

    return `
      <tr data-student-id="${id}">
        <td style="font-weight:600;">${name}</td>
        ${subjects.map(s => {
          const ex = existingMap.get(s.name);
          const locked = isPastDueDate || lockedSubjects.has(s.name);
          return `
            <td style="text-align:center;">
              <input type="number" min="0" step="1" class="score-input"
                data-student="${id}" data-subject="${s.name}"
                value="${ex?.score ?? ''}" placeholder="—"
                ${locked ? 'disabled' : ''}>
              <input type="hidden" class="maxscore-hidden"
                data-student="${id}" data-subject="${s.name}"
                value="${ex?.maxScore ?? s.defaultMax}">
            </td>`;
        }).join('')}
        <td data-total style="text-align:center; font-weight:700;">0</td>
        <td data-position style="text-align:center; font-weight:700;">-</td>
      </tr>`;
  }).join('');

  // Event Listeners
  document.querySelectorAll('.score-input').forEach(input => {
    input.addEventListener('input', () => {
      const max = getMaxScoresFromHeader().get(input.dataset.subject) ?? 100;
      validateScoreInput(input, max);
      computeTotalsAndPositions();
      triggerAutoSave();
    });
  });

  document.querySelectorAll('.outof-input').forEach(input => {
    input.addEventListener('input', () => {
      computeTotalsAndPositions();
      document.querySelectorAll(`.score-input[data-subject="${input.dataset.subject}"]`).forEach(si => {
        const max = Number(input.value) || 100;
        validateScoreInput(si, max);
      });
    });
  });

  computeTotalsAndPositions();

  // Submit Button
  if (elements.submitBtn) {
    elements.submitBtn.disabled = isPastDueDate;
    elements.submitBtn.innerHTML = isPastDueDate
      ? 'Submission closed'
      : '<i class="fa-solid fa-floppy-disk"></i> Save all results';
    elements.submitBtn.onclick = () => {
      clearTimeout(autoSaveTimeout);
      saveResults(false);
    };
  }
}

// ==================== LOAD CLASS DATA ====================

elements.loadBtn?.addEventListener('click', async () => {
  const cls = elements.classSelect.value?.trim();
  const term = elements.termSelect.value?.trim();
  if (!cls || !term) {
    showMessage('Please select Class and Term.', 'error');
    return;
  }

  showMessage('Loading learners...', 'loading');
  elements.loadBtn.disabled = true;

  try {
    // Prefer teacher grid endpoint, then fall back to students list
    let students = [];
    let meta = {};

    // First, try to load students directly by classLevel (preferred)
    try {
      const paths = [
        `/api/students?classLevel=${encodeURIComponent(cls)}`,
        `/api/students?class=${encodeURIComponent(cls)}`,
        '/api/students'
      ];
      for (const path of paths) {
        try {
          const res = await fetch(path, { headers: { Authorization: `Bearer ${token}` } });
          if (!res.ok) {
            if (res.status === 401 || res.status === 403) {
              localStorage.removeItem('token');
              localStorage.removeItem('teacherToken');
              window.location.href = '/teachers/login.html';
              return;
            }
            continue;
          }
          const data = await res.json();
          let all = unwrapList(data);
          const want = cls.toLowerCase().replace(/\s/g, '');
          const filtered = all.filter(s => {
            const c = String(s.classLevel || s.class || '').toLowerCase().replace(/\s/g, '');
            return c === want;
          });
          students = filtered.length ? filtered : (path.includes('class') ? all : filtered);
          if (students.length) break;
        } catch (_) {}
      }
    } catch (_) { }

    // If we found students, try to load existing results for them for this term
    if (students.length) {
      try {
        const ids = students.map(s => s._id || s.id).filter(Boolean);
        if (ids.length) {
          const res = await fetch(`/api/results?term=${encodeURIComponent(term)}&studentIds=${ids.join(',')}`, {
            headers: { Authorization: `Bearer ${token}` }
          });
          if (res.ok) {
            const data = await res.json();
            const items = unwrapList(data.data || data);
            const map = new Map((items || []).map(r => [r.student && (r.student._id || r.student.id) || r.student || r.student_id, r]));
            // attach existingSubjects onto student objects
            students = students.map(s => ({
              ...s,
              existingSubjects: (map.get(s._id || s.id) || {}).subjects || []
            }));
          }
        }
      } catch (_) {}
    } else {
      // Fallback: try teachers results-grid endpoint (may return students/results metadata)
      try {
        const res = await fetch(
          `/api/teachers/results-grid?classLevel=${encodeURIComponent(cls)}&term=${encodeURIComponent(term)}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (res.ok) {
          const data = await res.json();
          students = unwrapList(data.students || data);
          if (data.isPastDueDate != null) isPastDueDate = !!data.isPastDueDate;
          if (Array.isArray(data.lockedSubjects)) lockedSubjects = new Set(data.lockedSubjects);
          meta = data;
        } else if (res.status === 401 || res.status === 403) {
          localStorage.removeItem('token');
          localStorage.removeItem('teacherToken');
          window.location.href = '/teachers/login.html';
          return;
        }
      } catch (_) {}
    }

    currentStudents = students.map(s => {
      // Normalize student id from various response shapes:
      // - direct student object (s.id / s._id)
      // - result object with nested student (s.student.id or s.student._id)
      const nested = s.student || s.student_id || null;
      const idFromNested = nested && (nested.id || nested._id || nested);
      const id = idFromNested || s._id || s.id || '';
      const name = (nested && (nested.name || nested.fullName)) || s.name || s.fullName || [s.firstName, s.lastName].filter(Boolean).join(' ') || '—';
      const existingSubjects = s.existingSubjects || s.subjects || s.results || (s.subjects && Array.isArray(s.subjects) ? s.subjects : []);
      return {
        ...s,
        _id: id,
        name,
        existingSubjects
      };
    });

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
    window.location.href = '/teachers/login.html';
  }
});

// ==================== INITIALIZE ====================

loadAutoSavePreference();
loadNotifications();

document.getElementById('autoSaveToggle')?.addEventListener('change', (e) => {
  toggleAutoSave(e.target.checked);
});

console.log('Enter Results grid loaded');
