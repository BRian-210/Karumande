(() => {
  const token = localStorage.getItem('token') || localStorage.getItem('adminToken') || '';
  let refreshing = false;

  let currentUser = {};
  try {
    currentUser = JSON.parse(localStorage.getItem('user') || '{}');
  } catch (error) {
    console.error('Unable to read the signed-in admin profile:', error);
  }

  const adminName = localStorage.getItem('adminName') || currentUser.name || 'Admin';
  document.getElementById('adminName').textContent = adminName;
  document.getElementById('welcomeName').textContent = adminName;

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[character]));
  }

  function formatCurrency(value) {
    return `KSh ${Number(value || 0).toLocaleString('en-KE', {
      maximumFractionDigits: 0,
    })}`;
  }

  function showMessage(message) {
    const status = document.getElementById('dashboardStatus');
    status.textContent = message;
    status.style.display = 'block';
  }

  async function getDashboardData() {
    const response = await fetch('/api/admin/dashboard', {
      headers: {
        Authorization: token ? `Bearer ${token}` : '',
        Accept: 'application/json',
      },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.message || `Dashboard request failed (${response.status})`);
    }
    return payload;
  }

  function renderBarRows(targetId, rows, { label, value, maximum, display, title }) {
    const target = document.getElementById(targetId);
    if (!rows.length) {
      target.innerHTML = '<div class="analytics-empty">No records available for this period.</div>';
      return;
    }
    target.innerHTML = rows.map((row) => {
      const amount = Math.max(0, Number(value(row) || 0));
      const percent = maximum > 0 ? Math.min((amount / maximum) * 100, 100) : 0;
      const rowLabel = String(label(row) ?? '');
      const rowDisplay = String(display(row) ?? '');
      return `<div class="overview-bar-row" title="${escapeHtml(title ? title(row) : rowDisplay)}">
        <span class="overview-bar-label">${escapeHtml(rowLabel)}</span>
        <span class="overview-bar-track"><span class="overview-bar-fill" style="width:${percent.toFixed(1)}%"></span></span>
        <span class="overview-bar-value">${escapeHtml(rowDisplay)}</span>
      </div>`;
    }).join('');
  }

  function renderEnrollment(data) {
    const rows = data.enrollmentByClass || [];
    const maximum = Math.max(0, ...rows.map((row) => Number(row.total || 0)));
    renderBarRows('enrollmentChart', rows, {
      label: (row) => row.classLevel,
      value: (row) => row.total,
      maximum,
      display: (row) => Number(row.total || 0).toLocaleString('en-KE'),
    });
  }

  function renderAttendance(data) {
    const learnerCount = Number(data.summary.learners || 0);
    const rows = (data.attendanceTrend || []).map((day) => {
      const date = new Date(`${day.date}T00:00:00`);
      return {
        ...day,
        label: date.toLocaleDateString('en-KE', { weekday: 'short' }),
        rate: learnerCount
          ? Number((((Number(day.present || 0) + Number(day.late || 0)) / learnerCount) * 100).toFixed(1))
          : 0,
      };
    });
    renderBarRows('attendanceChart', rows, {
      label: (row) => row.label,
      value: (row) => row.rate,
      maximum: 100,
      display: (row) => `${row.rate}%`,
      title: (row) => `${row.label}: ${row.present} present, ${row.late} late, ${row.absent} absent`,
    });
  }

  function renderFinances(data) {
    const rows = data.feesByClass || [];
    const period = [data.period.academicYear, data.period.academicTerm].filter(Boolean).join(' · ')
      || `${data.period.academicYear} · all terms`;
    document.getElementById('financialChartPeriod').textContent = `Collected against billed fees · ${period}`;
    renderBarRows('financialChart', rows, {
      label: (row) => row.classLevel,
      value: (row) => row.billed > 0 ? (row.collected / row.billed) * 100 : 0,
      maximum: 100,
      display: (row) => `${formatCurrency(row.collected)} · ${formatCurrency(row.balance)} due`,
      title: (row) => `${formatCurrency(row.collected)} collected of ${formatCurrency(row.billed)} billed`,
    });
  }

  function renderAcademicPerformance(data) {
    const rows = data.academicPerformance || [];
    const maximum = Math.max(0, ...rows.map((row) => Number(row.average || 0)));
    const period = [data.period.academicYear, data.period.academicTerm].filter(Boolean).join(' · ')
      || `${data.period.academicYear} · all terms`;
    document.getElementById('academicChartPeriod').textContent = `Assessment averages · ${period}`;
    renderBarRows('academicChart', rows, {
      label: (row) => row.classLevel,
      value: (row) => row.average,
      maximum,
      display: (row) => `${Number(row.average || 0).toLocaleString('en-KE')} avg · ${row.records} records`,
    });
  }

  function renderAlerts(data) {
    const summary = data.summary;
    const alerts = [];
    if (summary.pendingAdmissions > 0) {
      alerts.push({
        title: `${summary.pendingAdmissions} admission${summary.pendingAdmissions === 1 ? '' : 's'} awaiting review`,
        detail: 'Review applications and update their admission status.',
        href: '/portal/admin/admissions.html',
        action: 'Review',
      });
    }
    if (summary.unmarkedClasses > 0) {
      alerts.push({
        title: `${summary.unmarkedClasses} class${summary.unmarkedClasses === 1 ? '' : 'es'} without a register today`,
        detail: `${summary.unmarkedLearners} active learners do not yet have attendance marked.`,
        href: '/portal/admin/attendance.html',
        action: 'Attendance',
      });
    }
    if (summary.outstandingBalance > 0) {
      alerts.push({
        title: `${formatCurrency(summary.outstandingBalance)} in outstanding fees`,
        detail: 'Open the finance workspace to review balances for the current academic period.',
        href: '/portal/admin/finance.html',
        action: 'Finance',
      });
    }
    if (!data.tracking.teacherAttendance) {
      alerts.push({
        title: 'Teacher attendance is not tracked',
        detail: 'Staff absence counts are unavailable until staff attendance tracking is configured.',
        href: '/portal/admin/settings.html',
        action: 'Settings',
      });
    }
    if (!data.tracking.resultPublication) {
      alerts.push({
        title: 'Result publication status is not tracked',
        detail: 'The current results records do not include a publication status.',
        href: '/portal/admin/results.html',
        action: 'Results',
      });
    }
    const target = document.getElementById('dashboardAlerts');
    target.innerHTML = alerts.length
      ? alerts.map((alert) => `<div class="dashboard-alert"><span class="alert-dot"></span><div><strong>${escapeHtml(alert.title)}</strong>${escapeHtml(alert.detail)}</div><a href="${alert.href}">${alert.action}</a></div>`).join('')
      : '<div class="analytics-empty">No pending admissions, unmarked class registers or outstanding fees.</div>';
  }

  function formatDateTime(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? 'Date unavailable'
      : date.toLocaleString('en-KE', { dateStyle: 'medium', timeStyle: 'short' });
  }

  function renderRecentActivity(items) {
    const target = document.getElementById('recentActivityList');
    target.innerHTML = items.length
      ? items.map((item) => {
          const action = String(item.action || 'updated').replace(/[._-]+/g, ' ');
          const entity = String(item.entityType || 'record').replace(/[._-]+/g, ' ');
          return `<div class="activity-item"><span class="alert-dot"></span><div><strong>${escapeHtml(item.actor || 'System')} · ${escapeHtml(action)}</strong>${escapeHtml(entity)}<time>${escapeHtml(formatDateTime(item.createdAt))}</time></div></div>`;
        }).join('')
      : '<div class="analytics-empty">No administrative activity recorded yet.</div>';
  }

  function renderRecentAdmissions(items) {
    const target = document.getElementById('recentAdmissionsBody');
    target.innerHTML = items.length
      ? items.map((item) => {
          const status = String(item.status || 'pending').toLowerCase();
          const statusClass = status === 'accepted' ? 'approved' : ['pending', 'rejected'].includes(status) ? status : 'pending';
          const submittedAt = new Date(item.submittedAt);
          const submittedDate = Number.isNaN(submittedAt.getTime())
            ? '—'
            : submittedAt.toLocaleDateString('en-KE');
          return `<tr>
            <td>${escapeHtml(item.studentName || '—')}</td>
            <td>${escapeHtml(item.parentName || '—')}</td>
            <td>${escapeHtml(item.classApplied || '—')}</td>
            <td><span class="badge ${statusClass}">${escapeHtml(status)}</span></td>
            <td>${escapeHtml(submittedDate)}</td>
            <td><a class="btn-sm" href="/portal/admin/admissions.html">View</a></td>
          </tr>`;
        }).join('')
      : '<tr><td colspan="6" style="text-align:center;padding:20px">No admission applications in the last 7 days.</td></tr>';
  }

  function renderDashboard(data) {
    const { summary, period } = data;
    document.getElementById('statAdmissions').textContent = Number(summary.pendingAdmissions || 0).toLocaleString('en-KE');
    document.getElementById('statStudents').textContent = Number(summary.learners || 0).toLocaleString('en-KE');
    document.getElementById('statAttendance').textContent = `${Number(summary.attendanceRate || 0)}%`;
    document.getElementById('attendanceNote').textContent =
      `${summary.attendanceRecorded} marked · ${summary.unmarkedLearners} unmarked`;
    document.getElementById('statFees').textContent = formatCurrency(summary.feesCollected);
    document.getElementById('statTeachers').textContent = Number(summary.teachers || 0).toLocaleString('en-KE');
    document.getElementById('statParents').textContent = Number(summary.parents || 0).toLocaleString('en-KE');
    document.getElementById('statClasses').textContent = Number(summary.classes || 0).toLocaleString('en-KE');
    document.getElementById('statOutstanding').textContent = formatCurrency(summary.outstandingBalance);
    document.getElementById('feesNote').textContent = [period.academicYear, period.academicTerm].filter(Boolean).join(' · ')
      || `${period.academicYear} · all terms`;
    document.getElementById('pageDate').textContent =
      `Academic overview · ${period.academicYear}${period.academicTerm ? ` · ${period.academicTerm}` : ''} · ${new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' })}`;
    renderEnrollment(data);
    renderAttendance(data);
    renderFinances(data);
    renderAcademicPerformance(data);
    renderAlerts(data);
    renderRecentActivity(data.recentActivity || []);
    renderRecentAdmissions(data.recentAdmissions || []);
  }

  async function refreshDashboard() {
    if (refreshing) return;
    refreshing = true;
    const button = document.getElementById('dashboardRefresh');
    button.disabled = true;
    try {
      const data = await getDashboardData();
      renderDashboard(data);
      document.getElementById('dashboardStatus').style.display = 'none';
      document.getElementById('dashboardUpdated').textContent =
        `Updated ${new Date(data.generatedAt || Date.now()).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' })}`;
    } catch (error) {
      console.error('Dashboard refresh failed:', error);
      showMessage(`Dashboard data could not be refreshed: ${error.message}`);
      document.getElementById('dashboardUpdated').textContent = 'Refresh failed';
    } finally {
      refreshing = false;
      button.disabled = false;
    }
  }

  document.getElementById('dashboardRefresh').addEventListener('click', refreshDashboard);
  document.getElementById('burger').addEventListener('click', () => {
    document.getElementById('sidebar').classList.toggle('open');
  });
  document.getElementById('dashboardSearch').addEventListener('input', (event) => {
    const value = event.target.value.trim().toLowerCase();
    document.querySelectorAll('.module-card').forEach((card) => {
      card.style.display = !value || card.textContent.toLowerCase().includes(value) ? '' : 'none';
    });
  });

  window.logout = function logout() {
    if (!confirm('Log out of Admin Panel?')) return false;
    ['token', 'adminToken', 'adminName', 'user'].forEach((key) => localStorage.removeItem(key));
    window.location.href = '/portal/admin/login.html';
    return true;
  };

  refreshDashboard();
  window.setInterval(refreshDashboard, 30000);
})();
