const token = localStorage.getItem('token');
if (!token) window.location.href = '/portal/admin/login.html';

const elements = {
  logoutBtn: document.getElementById('logoutBtn'),
  body: document.getElementById('studentsBody'),
  search: document.getElementById('search'),
  searchBtn: document.getElementById('searchBtn')
};

// Logout
elements.logoutBtn?.addEventListener('click', () => {
  localStorage.removeItem('token');
  localStorage.removeItem('adminToken'); // backwards-compat
  window.location.href = '/portal/admin/login.html';
});

// Load students
async function loadStudents(query = '') {
  try {
    const url = query ? `/api/students?search=${encodeURIComponent(query)}` : '/api/students';
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error('Failed to load students');
    const data = await res.json();
    renderStudents(data.data || data); // support both paginated and plain arrays
  } catch (err) {
    console.error(err);
    elements.body.innerHTML = `<tr><td colspan="5" style="color:red;text-align:center;">${err.message}</td></tr>`;
  }
}

function renderParentContact(parent) {
  const contact = parent && typeof parent === 'object' ? parent : {};
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);

  return `<div style="line-height:1.5;">
    <strong>${escapeHtml(contact.name || 'N/A')}</strong><br>
    Phone: ${escapeHtml(contact.phone || 'Not provided')}<br>
    Email: ${escapeHtml(contact.email || 'Not provided')}
  </div>`;
}

// Render students grouped by class
function renderStudents(students) {
  if (!students.length) {
    elements.body.innerHTML = `<tr><td colspan="5" style="text-align:center;">No students found</td></tr>`;
    return;
  }

  // Group students by classLevel
  const groupedByClass = {};
  students.forEach(student => {
    const classLevel = student.classLevel || 'Unassigned';
    if (!groupedByClass[classLevel]) {
      groupedByClass[classLevel] = [];
    }
    groupedByClass[classLevel].push(student);
  });

  // Sort classes (you can customize this order)
  const classOrder = ['PlayGroup', 'PP1X', 'PP1Y', 'PP2X', 'PP2Y', 'Grade 1X', 'Grade 1Y', 'Grade 2X', 'Grade 2Y', 'Grade 2Z', 'Grade 3X', 'Grade 3Y', 
                      'Grade 4X', 'Grade 4Y', 'Grade 4Z', 'Grade 5X', 'Grade 5Y', 'Grade 5Z', 'Grade 6X', 'Grade 6Y', 'Grade7X', 'Grade 7Y', 'Grade 8X', 'Grade 8Y', 'Grade 9', 'Unassigned'];
  const sortedClasses = Object.keys(groupedByClass).sort((a, b) => {
    const indexA = classOrder.indexOf(a);
    const indexB = classOrder.indexOf(b);
    if (indexA === -1 && indexB === -1) return a.localeCompare(b);
    if (indexA === -1) return 1;
    if (indexB === -1) return -1;
    return indexA - indexB;
  });

  // Build HTML with grouped sections
  let html = '';
  sortedClasses.forEach(classLevel => {
    const classStudents = groupedByClass[classLevel];
    // Add class header row
    html += `
      <tr style="background-color: #e3f2fd; font-weight: bold;">
        <td colspan="5" style="padding: 12px; font-size: 1.1em;">
          <i class="fa-solid fa-users"></i> ${classLevel} (${classStudents.length} student${classStudents.length !== 1 ? 's' : ''})
        </td>
      </tr>
    `;
    // Add students in this class
    classStudents.forEach(s => {
      html += `
        <tr>
          <td>${s.admissionNumber || 'N/A'}</td>
          <td>${s.name}</td>
          <td>${s.classLevel}</td>
          <td>${renderParentContact(s.parent)}</td>
          <td style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn view-btn" data-id="${s._id}">View</button>
            <a class="btn edit-btn" data-id="${s._id}" href="/portal/admin/edit-student.html?id=${encodeURIComponent(s._id)}">Edit</a>
            <button class="btn fees-btn" data-id="${s._id}" data-name="${s.name}">Fees</button>
            <button class="btn delete-btn" data-id="${s._id}">Delete</button>
          </td>
        </tr>
      `;
    });
  });

  elements.body.innerHTML = html;

  // Attach event listeners to view buttons
  document.querySelectorAll('.view-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      window.open(`/portal/admin/student-profile.html?id=${id}`, '_blank');
    });
  });

  // Fees balance editor
  document.querySelectorAll('.fees-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.id;
      const name = btn.dataset.name || 'Student';
      await openFeesEditor(id, name);
    });
  });

  // Permanently delete student and associated non-financial records
  document.querySelectorAll('.delete-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.id;
      if (!confirm('Permanently delete this student and their academic, guardian, and admission records? Their linked student login will also be deleted unless it is used by another school relationship. Deletion is blocked if bills or payments exist. This cannot be undone.')) return;
      try {
        const res = await fetch(`/api/students/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || 'Failed to delete student');
        await loadStudents(elements.search?.value?.trim() || '');
      } catch (err) {
        alert(err.message);
      }
    });
  });
}

async function openFeesEditor(studentId, studentName) {
  try {
    const studentRes = await fetch(`/api/students/${encodeURIComponent(studentId)}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!studentRes.ok) throw new Error('Failed to load student details');
    const studentPayload = await studentRes.json();
    const student = studentPayload.data || studentPayload;
    const academicYear = student.academicYear || String(new Date().getFullYear());
    const res = await fetch(`/api/bills?studentId=${encodeURIComponent(studentId)}&academicYear=${encodeURIComponent(academicYear)}&limit=1`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) throw new Error('Failed to load student bills');
    const data = await res.json();
    const bills = data.data || data || [];
    const bill = bills[0];

    if (!bill) {
      const classLevel = student.classLevel;
      const fsRes = await fetch(`/api/fee-structures?academicYear=${encodeURIComponent(academicYear)}&classLevel=${encodeURIComponent(classLevel)}`, { headers: { Authorization: `Bearer ${token}` } });
      if (!fsRes.ok) throw new Error('Failed to load fee structures');
      const feeStructures = await fsRes.json();
      const matches = (feeStructures || []).filter(f => f.classLevel === classLevel && f.academicYear === academicYear);
      if (!matches.length) {
        alert('No fee structure found for this student\'s class. Create one first.');
        return;
      }
      const structure = matches[0];
      if (!confirm(`No invoice found for ${academicYear}. Create one for ${studentName} using fee structure ${structure.term} (${structure.amount})?`)) return;

      // Create bill
      const createRes = await fetch('/api/bills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ studentId, feeStructureId: structure.id, description: structure.description || 'Tuition' })
      });
      const created = await createRes.json().catch(() => ({}));
      if (!createRes.ok) throw new Error(created.message || 'Failed to create bill');

      alert(created.alreadyExists ? 'The invoice already exists for this learner and fee structure.' : 'Invoice created successfully. You can now view it or apply payments.');
      // Reload students list to reflect changes
      await loadStudents(elements.search?.value?.trim() || '');
      return;
    }

    const currentAmount = Number(bill.amount || 0);
    const termLabel = bill.term ? ` (${bill.term})` : '';
    const input = prompt(
      `Update invoice amount for ${studentName}${termLabel}\nCurrent amount: ${currentAmount}`,
      String(currentAmount)
    );
    if (input === null) return;

    const nextAmount = Number(input);
    if (!Number.isFinite(nextAmount) || nextAmount <= 0) {
      alert('Enter a valid invoice amount greater than zero.');
      return;
    }

    const patchRes = await fetch(`/api/bills/${encodeURIComponent(bill._id)}/adjust`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ amount: nextAmount })
    });
    const patchData = await patchRes.json().catch(() => ({}));
    if (!patchRes.ok) throw new Error(patchData.message || 'Failed to update balance');

    alert('Invoice amount updated. Recorded payments remain unchanged.');
  } catch (err) {
    console.error(err);
    alert(err.message);
  }
}

// Search
elements.searchBtn?.addEventListener('click', () => {
  const q = elements.search.value.trim();
  loadStudents(q);
});

// Initial load
loadStudents();
