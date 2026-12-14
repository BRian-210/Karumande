(() => {
  const token = localStorage.getItem('token');
  if (!token) {
    window.location.replace('/portal/login.html');
    return;
  }

  const form = document.getElementById('changePasswordForm');
  const button = document.getElementById('submitButton');
  const message = document.getElementById('formMessage');
  const currentPassword = document.getElementById('currentPassword');
  const newPassword = document.getElementById('newPassword');
  const confirmPassword = document.getElementById('confirmPassword');

  function showMessage(text, type) {
    message.textContent = text;
    message.className = `message show ${type}`;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    message.className = 'message';

    if (newPassword.value.length < 8) {
      showMessage('Your new password must contain at least 8 characters.', 'error');
      return;
    }
    if (newPassword.value !== confirmPassword.value) {
      showMessage('The new password and confirmation do not match.', 'error');
      confirmPassword.focus();
      return;
    }

    button.disabled = true;
    button.textContent = 'Updating…';

    try {
      const response = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          currentPassword: currentPassword.value,
          newPassword: newPassword.value,
        }),
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        const validationMessage = Array.isArray(data.errors)
          ? data.errors.map((error) => error.msg || error.message).filter(Boolean).join(' ')
          : '';
        throw new Error(data.message || validationMessage || 'Could not update your password. Please try again.');
      }

      showMessage('Password updated. Opening your dashboard…', 'success');
      const requestedPath = localStorage.getItem('redirectAfterPasswordChange');
      localStorage.removeItem('redirectAfterPasswordChange');
      const allowedPaths = [
        '/portal/admin/Dashboard.html',
        '/portal/teachers/dashboard.html',
        '/portal/parents/students-dashboard.html',
        '/portal/student/student-dashboard.html',
      ];
      let user = {};
      try { user = JSON.parse(localStorage.getItem('user') || '{}'); } catch { /* use the student fallback */ }
      const safePath = allowedPaths.includes(requestedPath)
        ? requestedPath
        : dashboardForRole(user.role);
      window.setTimeout(() => window.location.replace(safePath), 650);
    } catch (error) {
      showMessage(error.message || 'Could not update your password. Please try again.', 'error');
      button.disabled = false;
      button.textContent = 'Update password';
    }
  });

  document.getElementById('logoutLink').addEventListener('click', (event) => {
    event.preventDefault();
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    localStorage.removeItem('teacherToken');
    localStorage.removeItem('redirectAfterPasswordChange');
    window.location.replace('/portal/login.html');
  });

  function dashboardForRole(role) {
    const routes = {
      admin: '/portal/admin/Dashboard.html',
      teacher: '/portal/teachers/dashboard.html',
      staff: '/portal/teachers/dashboard.html',
      parent: '/portal/parents/students-dashboard.html',
      student: '/portal/student/student-dashboard.html',
    };
    return routes[String(role || '').toLowerCase()] || '/portal/login.html';
  }
})();
