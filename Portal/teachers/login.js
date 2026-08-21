const API_BASE = '';
const form = document.getElementById('loginForm');
const errEl = document.getElementById('err');

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  errEl.style.display = 'none';
  const teacherCode = document.getElementById('teacherCode').value.trim();
  const password = document.getElementById('password').value;

  try {
    const res = await fetch(`${API_BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ teacherCode, password })
    });

    if (!res.ok) {
      const body = await res.json().catch(()=>({}));
      throw new Error(body.message || 'Login failed');
    }

    const data = await res.json();
    if (data.user?.role !== 'teacher') {
      throw new Error('This login is only for teachers.');
    }

    localStorage.setItem('token', data.token);
    localStorage.setItem('user', JSON.stringify(data.user));
    if (data.user?.mustChangePassword) {
      localStorage.setItem('redirectAfterPasswordChange', '/teachers/dashboard.html');
      window.location.href = '/change-password.html';
      return;
    }
    window.location.href = '/teachers/dashboard.html';
  } catch (err) {
    errEl.textContent = err.message;
    errEl.style.display = 'block';
  }
});
