(async function () {
  const token = localStorage.getItem('token');
  if (!token) {
    window.location.href = '/portal/admin/login.html';
    return;
  }

  const API_BASE = '';

  const params = new URLSearchParams(window.location.search);
  const id = params.get('id');
  if (!id) {
    document.getElementById('studentName').textContent = 'Student ID missing';
    return;
  }

  // Show loading state
  const loadingEls = [document.getElementById('studentName'), document.getElementById('resultsList')];
  loadingEls.forEach(el => {
    if (el) el.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Loading...';
  });

  let student;
  const photoPreview = document.getElementById('studentPhotoPreview');
  const formatCurrency = value => {
    const amount = Number(value);
    return (Number.isFinite(amount) ? amount : 0).toLocaleString('en-KE', {
      style: 'currency',
      currency: 'KES',
    });
  };
  const appendCell = (row, value) => {
    const cell = document.createElement('td');
    cell.textContent = value == null || value === '' ? '-' : String(value);
    row.appendChild(cell);
    return cell;
  };
  const appendStatusCell = (row, value, labels = {}) => {
    const status = String(value || 'unknown').toLowerCase();
    const allowedStatuses = ['paid', 'partial', 'pending', 'success', 'failed'];
    const badge = document.createElement('span');
    badge.className = `fee-status fee-status--${allowedStatuses.includes(status) ? status : 'unknown'}`;
    badge.textContent = labels[status] || status;
    const cell = document.createElement('td');
    cell.appendChild(badge);
    row.appendChild(cell);
  };
  let selectedCashBill = null;
  let selectedCashAvailableBalance = 0;
  const cashPaymentModal = document.getElementById('cashPaymentModal');
  const cashPaymentForm = document.getElementById('cashPaymentForm');
  const cashPaymentAmount = document.getElementById('cashPaymentAmount');
  const cashPaymentStatus = document.getElementById('cashPaymentStatus');
  const cashPaymentSubmit = document.getElementById('submitCashPayment');

  function closeCashPaymentModal() {
    cashPaymentModal.hidden = true;
    selectedCashBill = null;
    selectedCashAvailableBalance = 0;
    cashPaymentForm.reset();
    cashPaymentStatus.textContent = '';
    cashPaymentSubmit.disabled = false;
  }

  function openCashPaymentModal(bill, availableBalance) {
    selectedCashBill = bill;
    selectedCashAvailableBalance = availableBalance;
    document.getElementById('cashBillSummary').textContent =
      `${bill.term || 'Bill'} — outstanding: ${formatCurrency(bill.balance)}`;
    cashPaymentAmount.max = String(Math.floor(availableBalance));
    cashPaymentAmount.value = String(Math.floor(availableBalance));
    cashPaymentAmount.disabled = availableBalance < 1;
    cashPaymentSubmit.disabled = availableBalance < 1;
    cashPaymentStatus.textContent = availableBalance < 1
      ? 'No amount is currently available to record against this bill.'
      : '';
    cashPaymentModal.hidden = false;
    cashPaymentAmount.focus();
  }

  async function deleteUnpaidBill(bill) {
    if (!confirm(`Delete the unpaid ${bill.term || ''} bill? Bills with payment activity cannot be deleted.`)) return;
    const feesStatus = document.getElementById('feesStatus');
    feesStatus.textContent = '';
    try {
      const response = await fetch(`${API_BASE}/api/bills/${encodeURIComponent(bill.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || 'Failed to delete bill');
      window.location.reload();
    } catch (error) {
      feesStatus.textContent = error.message;
    }
  }

  cashPaymentForm.addEventListener('submit', async event => {
    event.preventDefault();
    const amount = Number(cashPaymentAmount.value);
    if (!selectedCashBill || !Number.isInteger(amount) || amount < 1) {
      cashPaymentStatus.textContent = 'Enter a whole-number cash amount greater than zero.';
      return;
    }
    if (amount > selectedCashAvailableBalance) {
      cashPaymentStatus.textContent = 'The cash amount cannot exceed the available balance for this bill.';
      return;
    }

    cashPaymentSubmit.disabled = true;
    cashPaymentStatus.textContent = 'Recording payment...';
    try {
      const reference = document.getElementById('cashPaymentReference').value.trim();
      const note = document.getElementById('cashPaymentNote').value.trim();
      const response = await fetch(`${API_BASE}/api/payments`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          studentId: id,
          billId: selectedCashBill.id,
          amount,
          method: 'cash',
          ...(reference && { reference }),
          ...(note && { note }),
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || 'Failed to record cash payment');
      window.location.reload();
    } catch (error) {
      cashPaymentStatus.textContent = error.message;
      cashPaymentSubmit.disabled = false;
    }
  });

  document.getElementById('cancelCashPayment').addEventListener('click', closeCashPaymentModal);
  cashPaymentModal.addEventListener('click', event => {
    if (event.target === cashPaymentModal) closeCashPaymentModal();
  });

  try {
    const res = await fetch(`${API_BASE}/api/students/dashboard/${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store' // Prevent stale data for fees/results
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || `HTTP ${res.status}`);
    }

    const payload = await res.json();
    student = payload && payload.student ? payload.student : (payload && payload.data ? payload.data : null);
    if (!student) throw new Error(payload && payload.message ? payload.message : 'No student data');

    const s = student;

    // Populate basic info
    document.getElementById('studentName').textContent = s.name || 'Unknown Student';
    document.getElementById('admissionNumber').textContent = s.admissionNumber || 'N/A';
    document.getElementById('classLevel').textContent = s.classLevel || 'N/A';
    document.getElementById('stream').textContent = s.stream || '-';
    if (s.photo) {
      photoPreview.src = s.photo;
      photoPreview.hidden = false;
    }

    if (s.parent) {
      document.getElementById('parentName').textContent = s.parent.name || '-';
      document.getElementById('parentEmail').textContent = s.parent.email || '-';
      document.getElementById('parentPhone').textContent = s.parent.phone || '-';
    }

    // Fees
    const fees = payload.fees || {};
    const bills = Array.isArray(fees.bills)
      ? fees.bills
      : Array.isArray(fees.recentBills) ? fees.recentBills : [];
    const payments = Array.isArray(fees.recentPayments)
      ? fees.recentPayments
      : Array.isArray(fees.payments) ? fees.payments : [];
    const totalBilled = fees.totalBilled == null
      ? bills.reduce((sum, bill) => sum + Number(bill.amount || 0), 0)
      : Number(fees.totalBilled);
    const totalPaid = fees.totalPaid == null
      ? payments.filter(payment => payment.status === 'success').reduce((sum, payment) => sum + Number(payment.amount || 0), 0)
      : Number(fees.totalPaid);
    const balance = fees.balance == null
      ? Number(fees.totalDue ?? bills.reduce((sum, bill) => sum + Number(bill.balance || 0), 0))
      : Number(fees.balance);
    document.getElementById('totalBilled').textContent = formatCurrency(totalBilled);
    document.getElementById('totalPaid').textContent = formatCurrency(totalPaid);
    document.getElementById('balance').textContent = formatCurrency(balance);

    const billTableBody = document.getElementById('billTableBody');
    billTableBody.replaceChildren();
    if (!bills.length) {
      const row = document.createElement('tr');
      const cell = appendCell(row, 'No bills have been issued for this learner.');
      cell.colSpan = 8;
      billTableBody.appendChild(row);
    } else {
      bills.forEach(bill => {
        const row = document.createElement('tr');
        appendCell(row, bill.academicYear);
        appendCell(row, bill.term);
        appendCell(row, bill.description || 'School fees');
        appendCell(row, formatCurrency(bill.amount));
        appendCell(row, formatCurrency(bill.amountPaid));
        appendCell(row, formatCurrency(bill.balance));
        appendStatusCell(row, bill.status);

        const actionCell = document.createElement('td');
        const actionGroup = document.createElement('div');
        actionGroup.className = 'fee-actions';
        const viewLink = document.createElement('a');
        viewLink.className = 'btn';
        viewLink.textContent = 'View bill';
        viewLink.href = `/portal/admin/bill-details.html?studentId=${encodeURIComponent(id)}&billId=${encodeURIComponent(bill.id)}`;
        actionGroup.appendChild(viewLink);

        const billPayments = payments.filter(payment => {
          const paymentBillId = payment.bill?.id || payment.bill?._id || payment.bill;
          return String(paymentBillId || '') === String(bill.id);
        });
        const pendingAmount = billPayments
          .filter(payment => payment.status === 'pending')
          .reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
        const availableBalance = Math.max(Number(bill.balance || 0) - pendingAmount, 0);
        const cashButton = document.createElement('button');
        cashButton.type = 'button';
        cashButton.className = 'btn';
        cashButton.textContent = 'Record cash';
        cashButton.disabled = availableBalance < 1;
        cashButton.addEventListener('click', () => openCashPaymentModal(bill, availableBalance));
        actionGroup.appendChild(cashButton);

        const hasPaymentActivity = Number(bill.amountPaid || 0) > 0 || billPayments.length > 0;
        const deleteButton = document.createElement('button');
        deleteButton.type = 'button';
        deleteButton.className = 'btn fee-delete-button';
        deleteButton.textContent = 'Delete bill';
        deleteButton.disabled = hasPaymentActivity;
        deleteButton.title = hasPaymentActivity ? 'Bills with payment activity cannot be deleted.' : 'Delete this unpaid bill';
        deleteButton.addEventListener('click', () => deleteUnpaidBill(bill));
        actionGroup.appendChild(deleteButton);

        actionCell.appendChild(actionGroup);
        row.appendChild(actionCell);
        billTableBody.appendChild(row);
      });
    }

    const paymentsTableBody = document.getElementById('paymentsTableBody');
    paymentsTableBody.replaceChildren();
    const recentPayments = payments.slice(0, 10);
    if (!recentPayments.length) {
      const row = document.createElement('tr');
      const cell = appendCell(row, 'No payments have been recorded for this learner.');
      cell.colSpan = 5;
      paymentsTableBody.appendChild(row);
    } else {
      recentPayments.forEach(payment => {
        const row = document.createElement('tr');
        const paymentDate = payment.createdAt ? new Date(payment.createdAt) : null;
        const dateText = paymentDate && !Number.isNaN(paymentDate.getTime())
          ? paymentDate.toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' })
          : '-';
        appendCell(row, dateText);
        appendCell(row, formatCurrency(payment.amount));
        appendCell(row, payment.method);
        appendCell(row, payment.transactionId || payment.checkoutRequestId);
        appendStatusCell(row, payment.status, { success: 'Successful' });
        paymentsTableBody.appendChild(row);
      });
    }
    document.getElementById('feesStatus').textContent = '';

    // Results (CBC-style if available)
    const resultsEl = document.getElementById('resultsList');
    const results = (payload.results || []).slice(0, 10);
    if (!results.length) {
      resultsEl.textContent = 'No results recorded yet';
    } else {
      resultsEl.innerHTML = '';
      results.forEach(r => {
        const div = document.createElement('div');
        div.style.borderBottom = '1px solid #eee';
        div.style.padding = '8px 0';
        div.innerHTML = `<strong>${r.term || 'Term ?'}</strong> — Total Marks: ${r.totalMarks ?? r.total ?? '-'} | Grade: ${r.grade || '-'}<br>` +
                        `${(r.subjects || []).map(sub => `${sub.name}: ${sub.score}${sub.outOf ? '/' + sub.outOf : ''}`).join(' | ')}`;
        resultsEl.appendChild(div);
      });
    }

  } catch (err) {
    console.error('Student dashboard error:', err);
    document.getElementById('studentName').textContent = 'Error loading student';
    document.getElementById('resultsList').innerHTML = `<p style="color: var(--danger);">Failed: ${err.message}</p>`;
    document.getElementById('feesStatus').textContent = `Unable to load bills and fee details: ${err.message}`;
  }

  // Create bill button (now safe)
  const createBtn = document.getElementById('createBillBtn');
  if (createBtn && student) {
    createBtn.addEventListener('click', () => createBillForStudent(id, student.name || 'this student'));
  }

  const uploadPhotoBtn = document.getElementById('uploadStudentPhoto');
  if (uploadPhotoBtn && student) {
    uploadPhotoBtn.addEventListener('click', async () => {
      const fileInput = document.getElementById('studentPhotoFile');
      const status = document.getElementById('studentPhotoStatus');
      const file = fileInput.files && fileInput.files[0];
      if (!file) {
        status.textContent = 'Select a photo to upload.';
        return;
      }

      const formData = new FormData();
      formData.append('photo', file);
      uploadPhotoBtn.disabled = true;
      status.textContent = 'Uploading photo…';
      try {
        const response = await fetch(`/api/students/${encodeURIComponent(id)}/photo`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: formData,
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.message || 'Photo upload failed.');
        student.photo = payload.data.photo;
        if (student.photo) {
          photoPreview.src = student.photo;
          photoPreview.hidden = false;
        }
        fileInput.value = '';
        status.textContent = 'Profile photo updated.';
      } catch (error) {
        status.textContent = error.message;
      } finally {
        uploadPhotoBtn.disabled = false;
      }
    });
  }
})();

// Improved createBill function (scoped better, uses API_BASE)
async function createBillForStudent(studentId, studentName) {
  const token = localStorage.getItem('token');
  if (!token) return;

  const API_BASE = ''; // match above

  try {
    const studentRes = await fetch(`${API_BASE}/api/students/${encodeURIComponent(studentId)}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!studentRes.ok) throw new Error('Cannot load student details');
    const studentPayload = await studentRes.json();
    const foundStudent = studentPayload && studentPayload.data ? studentPayload.data : null;
    const classLevel = foundStudent && foundStudent.classLevel ? foundStudent.classLevel : null;

    // Load fee structures
    const academicYear = foundStudent.academicYear || String(new Date().getFullYear());
    const fsRes = await fetch(`${API_BASE}/api/fee-structures?academicYear=${encodeURIComponent(academicYear)}&classLevel=${encodeURIComponent(classLevel)}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!fsRes.ok) throw new Error('Cannot load fee structures');

    const feeStructures = await fsRes.json();
    const matches = (feeStructures || []).filter(f => f.classLevel === classLevel && f.academicYear === academicYear);

    if (!matches.length) {
      alert("No matching fee structure for this student's class/level. Please create one in settings first.");
      return;
    }

    const structure = matches[0];

    if (!confirm(`Create bill for ${studentName} using ${structure.term || 'current term'} fee structure (${Number(structure.amount || 0).toLocaleString('en-KE', { style: 'currency', currency: 'KES' })})?`)) {
      return;
    }

    const createRes = await fetch(`${API_BASE}/api/bills`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        studentId,
        feeStructureId: structure.id,
        description: structure.description || 'Tuition / CBC Fees'
      })
    });

    if (!createRes.ok) {
      const errData = await createRes.json().catch(() => ({}));
      throw new Error(errData.message || 'Bill creation failed');
    }

    const created = await createRes.json().catch(() => ({}));
    alert(created.alreadyExists ? 'Invoice already exists for this learner and fee structure.' : 'Invoice created successfully!');
    window.location.reload(); // Refresh to show new bill

  } catch (err) {
    console.error(err);
    alert(`Error: ${err.message}`);
  }
}

// Logout & back (unchanged, but add preventDefault if needed)
document.getElementById('logoutBtn')?.addEventListener('click', (e) => {
  e.preventDefault();
  localStorage.removeItem('token');
  window.location.href = '/portal/admin/login.html';
});

document.getElementById('backBtn')?.addEventListener('click', (e) => {
  e.preventDefault();
  history.back();
});
