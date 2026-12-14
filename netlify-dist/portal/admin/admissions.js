// public/admin/admissions.js
// Updated version – January 2026

const token = localStorage.getItem('token');
if (!token) {
  window.location.href = '/portal/admin/login.html';
}

const API_BASE = '';
const tbody = document.getElementById('applicationsBody');
const table = document.getElementById('applicationsTable');
const loading = document.getElementById('loading');
const empty = document.getElementById('empty');
const statusFilter = document.getElementById('statusFilter');
const admissionDialog = document.getElementById('admissionDialog');
const admissionDetails = document.getElementById('admissionDetails');
const closeAdmissionDialog = document.getElementById('closeAdmissionDialog');
let loadedApplications = [];

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function formatDate(dateStr) {
  if (!dateStr || Number.isNaN(new Date(dateStr).getTime())) return '-';
  return new Date(dateStr).toLocaleDateString('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric'
  });
}

async function loadApplications(status = 'pending') {
  try {
    loading.style.display = 'block';
    table.style.display = 'none';
    empty.style.display = 'none';

    const url = status === 'all'
      ? `${API_BASE}/api/admissions`
      : `${API_BASE}/api/admissions?status=${status}`;

    const res = await fetch(url, {
      headers: { 'Authorization': `Bearer ${token}` }
    });

    if (!res.ok) throw new Error('Failed to load applications');

    const data = await res.json();
    const apps = Array.isArray(data) ? data : (data.applications || data.data || []);
    loadedApplications = apps;

    tbody.innerHTML = '';

    if (!apps || apps.length === 0) {
      empty.style.display = 'block';
      return;
    }

    apps.forEach(app => {
      const row = document.createElement('tr');
      row.innerHTML = `
        <td><strong>${escapeHtml(app.studentName || app.student_name || '-')}</strong></td>
        <td>${escapeHtml(app.parentName || app.parent_name || '-')}<br><small>${escapeHtml(app.email || '-')}</small></td>
        <td>${escapeHtml(app.phone || '-')}</td>
        <td>${escapeHtml(app.classApplied || app.class_applied || '-')}</td>
        <td>${formatDate(app.submittedAt)}</td>
        <td><span class="status ${escapeHtml(app.status || 'pending')}">${escapeHtml(app.status || 'pending')}</span></td>
        <td class="actions">
          <button class="btn btn-view" data-id="${escapeHtml(app._id || app.id)}" data-action="view">
            <i class="fa-solid fa-eye"></i> View
          </button>
          ${app.status === 'pending' ? `
            <button class="btn btn-approve" data-id="${escapeHtml(app._id || app.id)}" data-action="accept">
              <i class="fa-solid fa-check"></i> Approve
            </button>
            <button class="btn btn-reject" data-id="${escapeHtml(app._id || app.id)}" data-action="reject">
              <i class="fa-solid fa-times"></i> Reject
            </button>
          ` : '<em>Processed</em>'}
        </td>
      `;
      tbody.appendChild(row);
    });

    table.style.display = 'table';

    // ✅ Attach action handlers after rendering
    tbody.querySelectorAll('button[data-action]').forEach(btn => {
      const id = btn.dataset.id;
      const action = btn.dataset.action;

      if (action === 'view') {
        btn.addEventListener('click', () => viewApplication(id));
      } else if (action === 'accept') {
        btn.addEventListener('click', () => updateStatus(id, 'accepted'));
      } else if (action === 'reject') {
        btn.addEventListener('click', () => updateStatus(id, 'rejected'));
      }
    });

  } catch (err) {
    alert('Error loading applications: ' + err.message);
  } finally {
    loading.style.display = 'none';
  }
}

async function updateStatus(id, newStatus) {
  const action = newStatus === 'accepted' ? 'approve' : 'reject';
  if (!confirm(`Are you sure you want to ${action} this application?`)) return;

  const application = loadedApplications.find((item) => String(item._id || item.id) === String(id));
  const allocation = {};
  if (newStatus === 'accepted') {
    const classLevel = prompt('Confirm the learner’s allocated class:', application?.classApplied || application?.class_applied || '');
    if (classLevel === null || !classLevel.trim()) return;
    const stream = prompt('Enter the stream (leave blank if none):', application?.stream || '');
    if (stream === null) return;
    const academicYear = prompt('Enter the academic year (YYYY or YYYY-YYYY):', application?.academicYear || String(new Date().getFullYear()));
    if (academicYear === null || !/^\d{4}(?:-\d{4})?$/.test(academicYear.trim())) {
      alert('Enter a valid academic year.');
      return;
    }
    allocation.classLevel = classLevel.trim();
    allocation.stream = stream.trim();
    allocation.academicYear = academicYear.trim();
  }

  try {
    const res = await fetch(`${API_BASE}/api/admissions/${id}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ status: newStatus, ...allocation })
    });

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.message || 'Update failed');
    }

    const result = await res.json();
    if (newStatus === 'accepted') {
      const studentName = result.student?.name || 'Student';
      const admissionNumber = result.login?.username || 'created';
      const parentMessage = result.parentAccount?.verificationPending
        ? `A guardian verification and password setup email will be sent to ${result.parentAccount.email}. The parent can access this learner after confirming the relationship.`
        : result.parentAccount?.linked
          ? 'The verified parent account is linked to this learner.'
          : 'No parent account was linked.';
      const feeEmailMessage = `The approved class's configured 2027 Term 1 grade-group fee structure will be emailed to ${result.parentAccount?.email || 'the parent/guardian email on the application'}.`;
      alert(`Application accepted. ${studentName}'s student account is ready. Login ID: ${admissionNumber}; initial password: ${result.login?.password || admissionNumber}. ${parentMessage} ${feeEmailMessage} ${result.generatedBills || 0} fee bill(s) were created.`);
    } else {
      alert(`Application ${action}d successfully!`);
    }
    loadApplications(statusFilter.value);
  } catch (err) {
    alert('Error: ' + err.message);
  }
}

function viewApplication(id) {
  const application = loadedApplications.find((item) => String(item._id || item.id) === String(id));
  if (!application || !admissionDialog || !admissionDetails) return;

  admissionDetails.replaceChildren();
  const details = [
    ['Student', application.studentName || application.student_name],
    ['Class applied', application.classApplied || application.class_applied],
    ['Gender', application.gender],
    ['Date of birth', application.dob],
    ['Parent / guardian', application.parentName || application.parent_name],
    ['Relationship', application.relationship],
    ['Phone', application.phone],
    ['Email', application.email],
    ['Previous school', application.previousSchool || application.previous_school],
    ['Medical information', application.medicalInfo || application.medical_info],
    ['Status', application.status],
    ['Submitted', formatDate(application.submittedAt || application.submitted_at || application.createdAt)],
  ];

  details.forEach(([label, value]) => {
    if (value == null || value === '') return;
    const wrapper = document.createElement('div');
    const term = document.createElement('dt');
    const description = document.createElement('dd');
    wrapper.className = 'admission-detail';
    term.textContent = label;
    description.textContent = value;
    wrapper.append(term, description);
    admissionDetails.appendChild(wrapper);
  });

  admissionDialog.showModal();
}

closeAdmissionDialog?.addEventListener('click', () => admissionDialog.close());
admissionDialog?.addEventListener('click', (event) => {
  if (event.target === admissionDialog) admissionDialog.close();
});

// Filter change
statusFilter.addEventListener('change', (e) => {
  const status = e.target.value === 'all' ? 'all' : e.target.value;
  loadApplications(status);
});

// Initial load
loadApplications('pending');
