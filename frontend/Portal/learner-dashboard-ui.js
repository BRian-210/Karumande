(() => {
  const isParent = document.body.classList.contains('parent-dashboard');
  const isStudent = document.body.classList.contains('student-dashboard');
  if (!isParent && !isStudent) return;

  const iconPaths = {
    dashboard: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    learner: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    timetable: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M8 2v4M16 2v4M3 10h18"/>',
    assignments: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>',
    cbc: '<path d="M3 3v18h18"/><path d="m7 16 4-5 3 3 5-7"/>',
    portfolio: '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="m8 15 2-2 2 2 4-4"/>',
    attendance: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M8 2v4M16 2v4M3 10h18M8 14l2 2 4-4"/>',
    reports: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h8"/>',
    fees: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M7 15h2"/>',
    messages: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    announcements: '<path d="M3 11l18-5v12L3 13z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-1.8 1.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2H12v-.2a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L7.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 6 14H5.8v-2.6H6a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L7.2 8.4 9 6.6l.1.1a1.7 1.7 0 0 0 1.9.3A1.7 1.7 0 0 0 12 5.4v-.2H15v.2a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1 1.8 1.8-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2V15z"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  };
  function icon(name) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconPaths[name] || iconPaths.dashboard}</svg>`;
  }
  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[character]));
  }
  function storage(key, fallback = []) {
    try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch (_) { return fallback; }
  }
  function saveStorage(key, value) { localStorage.setItem(key, JSON.stringify(value)); }

  const header = document.querySelector('header');
  const mainContainer = document.querySelector('.container');
  if (!header || !mainContainer) return;

  const navItems = [
    { view:'dashboard', label:'Dashboard', icon:'dashboard', group:'Overview' },
    { view:'learner', label:isParent ? 'My Children' : 'My Learning', icon:'learner', group:'Learning' },
    { view:'timetable', label:'Timetable', icon:'timetable' },
    { view:'assignments', label:'Assignments', icon:'assignments' },
    { view:'cbc', label:'CBC Progress', icon:'cbc' },
    { view:'portfolio', label:'Learning Portfolio', icon:'portfolio' },
    { view:'attendance', label:'Attendance', icon:'attendance' },
    { view:'reports', label:'Report Cards', icon:'reports' },
  ];
  if (isParent) navItems.push({ view:'fees', label:'Fees & Payments', icon:'fees', group:'Account' });
  navItems.push(
    { view:'messages', label:'Messages', icon:'messages', group:'Communication' },
    { view:'announcements', label:'Announcements', icon:'announcements' },
    { view:'settings', label:'Settings', icon:'settings', group:'Account' }
  );

  const shell = document.createElement('div');
  shell.className = 'learner-shell';
  const sidebar = document.createElement('aside');
  sidebar.className = 'learner-sidebar';
  sidebar.innerHTML = `
    <div class="learner-sidebar-inner">
      <div class="learner-brand">
        <div class="learner-brand-mark"><img src="/images/optimized/brand.webp" alt="Karumande Link School logo" style="width:100%;height:100%;object-fit:contain;padding:2px;" /></div>
        <div class="learner-brand-copy"><strong>Karumande Link</strong><span>${isParent ? 'Parent workspace' : 'Student workspace'}</span></div>
      </div>
      <nav class="learner-nav" aria-label="${isParent ? 'Parent' : 'Student'} navigation"></nav>
      <div class="learner-sidebar-footer"><nav class="learner-nav"><button type="button" data-view="logout">${icon('logout')}<span>Log out</span></button></nav></div>
    </div>`;

  const nav = sidebar.querySelector('.learner-nav');
  let lastGroup = '';
  navItems.forEach((item) => {
    if (item.group && item.group !== lastGroup) {
      const group = document.createElement('div');
      group.className = 'learner-nav-group';
      group.textContent = item.group;
      nav.appendChild(group);
      lastGroup = item.group;
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.view = item.view;
    button.innerHTML = `${icon(item.icon)}<span>${item.label}</span>`;
    nav.appendChild(button);
  });

  const main = document.createElement('div');
  main.className = 'learner-main';
  mainContainer.parentNode.insertBefore(shell, mainContainer);
  shell.appendChild(sidebar);
  main.appendChild(mainContainer);
  shell.appendChild(main);

  const titleLine = document.createElement('div');
  titleLine.className = 'learner-topline';
  titleLine.innerHTML = `
    <div style="display:flex;align-items:center">
      <button type="button" class="learner-menu-toggle" aria-label="Collapse sidebar">${icon('menu')}</button>
      <div class="learner-title-wrap"><h1 id="learnerPageTitle">Dashboard</h1><p id="learnerPageSubtitle">Your school overview</p></div>
    </div>`;
  mainContainer.prepend(titleLine);

  const cards = mainContainer.querySelector('#summaryCards');
  const selector = mainContainer.querySelector('.child-selector');
  if (cards) cards.dataset.views = 'dashboard learner';
  if (selector) selector.dataset.views = 'learner';

  mainContainer.querySelectorAll(':scope > section').forEach((section) => {
    const heading = section.querySelector('h2');
    const text = (heading?.textContent || section.textContent).toLowerCase();
    if (text.includes('fee') || text.includes('payment')) section.dataset.views = 'fees';
    else if (text.includes('result') || text.includes('exam')) section.dataset.views = 'cbc';
    else if (text.includes('attendance')) section.dataset.views = 'attendance';
    else if (text.includes('announcement')) section.dataset.views = 'announcements';
  });

  function createWorkspace(view, title, html) {
    const section = document.createElement('section');
    section.className = 'learner-workspace-card';
    section.dataset.views = view;
    section.innerHTML = `<h3>${title}</h3>${html}`;
    mainContainer.appendChild(section);
    return section;
  }

  createWorkspace('dashboard', 'Quick actions', `
    <div class="learner-actions">
      <button class="learner-action" data-jump="learner">${icon('learner')}<strong>${isParent ? 'View children' : 'My profile'}</strong><span>${isParent ? 'Select a learner' : 'Current profile'}</span></button>
      <button class="learner-action" data-jump="timetable">${icon('timetable')}<strong>Timetable</strong><span>Daily and weekly lessons</span></button>
      <button class="learner-action" data-jump="assignments">${icon('assignments')}<strong>Assignments</strong><span>Tasks and submissions</span></button>
      <button class="learner-action" data-jump="cbc">${icon('cbc')}<strong>CBC progress</strong><span>Competencies and evidence</span></button>
      <button class="learner-action" data-jump="attendance">${icon('attendance')}<strong>Attendance</strong><span>Present and absence history</span></button>
      ${isParent ? `<button class="learner-action" data-jump="fees">${icon('fees')}<strong>Fees & payments</strong><span>Balances and records</span></button>` : `<button class="learner-action" data-jump="messages">${icon('messages')}<strong>Messages</strong><span>Teacher communication</span></button>`}
    </div>`);

  createWorkspace('timetable', 'Weekly timetable', `
    <div class="learner-timetable" id="learnerTimetable">
      ${['Time','Monday','Tuesday','Wednesday','Thursday','Friday'].map((day) => `<div class="head">${day}</div>`).join('')}
      ${['8:00','9:00','10:00','11:00','12:00','2:00'].map((time) => `<div class="head">${time}</div>${'<div>—</div>'.repeat(5)}`).join('')}
    </div>`);

  createWorkspace('attendance', 'Attendance records', '<div id="learnerAttendanceRecords" class="learner-empty">Loading attendance records...</div>');

  createWorkspace('assignments', 'Assignments and submissions', `
    <div class="learner-form-grid">
      <div><label>Assignment title</label><input id="assignmentTitle" placeholder="e.g. Mathematics practice" /></div>
      <div><label>Due date</label><input id="assignmentDue" type="date" /></div>
      <div class="full"><label>Submission note or link</label><textarea id="assignmentSubmission" placeholder="Add a note or project link"></textarea></div>
    </div>
    <button type="button" class="btn primary" id="saveAssignment" style="margin-top:12px">Save submission</button>
    <div class="learner-record-grid" id="assignmentRecords" style="margin-top:12px"></div>`);

  createWorkspace('portfolio', 'Learning portfolio', `
    <div class="learner-form-grid">
      <div><label>Evidence title</label><input id="portfolioTitle" placeholder="e.g. Counting objects project" /></div>
      <div><label>Evidence type</label><select id="portfolioType"><option>Project</option><option>Practical activity</option><option>Assignment</option><option>Photograph</option><option>Written work</option></select></div>
      <div class="full"><label>Achievement summary</label><textarea id="portfolioSummary" placeholder="Describe the learner achievement"></textarea></div>
    </div>
    <button type="button" class="btn primary" id="savePortfolio" style="margin-top:12px">Add to portfolio</button>
    <div class="learner-record-grid" id="portfolioRecords" style="margin-top:12px"></div>`);

  createWorkspace('messages', 'Teacher communication', `
    <div class="learner-form-grid">
      <div><label>Subject</label><input id="messageSubject" placeholder="Message subject" /></div>
      <div><label>Recipient</label><select id="messageRecipient"><option>Class teacher</option><option>Head teacher</option><option>School administration</option></select></div>
      <div class="full"><label>Message</label><textarea id="messageBody" placeholder="Write your message"></textarea></div>
    </div>
    <button type="button" class="btn primary" id="sendMessage" style="margin-top:12px">Save message inquiry</button>
    <div class="learner-record-grid" id="messageRecords" style="margin-top:12px"></div>`);

  createWorkspace('announcements', 'School notices', '<div id="learnerAnnouncementPreview" class="learner-empty">Announcements appear here.</div>');
  createWorkspace('settings', 'Profile and account', `
    <div class="learner-form-grid">
      <div><label>Display name</label><input id="settingsName" /></div>
      <div><label>Account email</label><input id="settingsEmail" type="email" /></div>
      <div class="full"><a class="btn primary" href="/change-password.html" style="text-decoration:none">Change password</a></div>
    </div>`);
  createWorkspace('reports', 'Report card preview', '<div id="reportCardPreview" class="learner-empty">Select a learner to preview the report card.</div>');

  // A report preview can use the live results table once the dashboard data loads.
  if (cards) {
    const dashboardCopy = mainContainer.querySelector('[data-jump="learner"]');
  }

  function setVisibleView(view) {
    const titleMap = {
      dashboard:'Dashboard', learner:isParent?'My Children':'My Learning', timetable:'Timetable',
      assignments:'Assignments', cbc:'CBC Progress', portfolio:'Learning Portfolio',
      attendance:'Attendance', reports:'Report Cards', fees:'Fees & Payments',
      messages:'Messages', announcements:'Announcements', settings:'Settings'
    };
    document.getElementById('learnerPageTitle').textContent = titleMap[view] || 'Dashboard';
    document.getElementById('learnerPageSubtitle').textContent = view === 'dashboard'
      ? 'Your school overview'
      : 'Manage and review this area';

    mainContainer.querySelectorAll('[data-views]').forEach((element) => {
      const views = element.dataset.views.split(/\s+/);
      element.classList.toggle('learner-view-hidden', !views.includes(view));
    });
    mainContainer.querySelectorAll('[data-view]').forEach((button) => {});
    document.querySelectorAll('.learner-nav button[data-view]').forEach((button) => button.classList.toggle('active', button.dataset.view === view));
    document.querySelectorAll('.learner-bottom-nav button').forEach((button) => button.classList.toggle('active', button.dataset.view === view));

    if (view === 'announcements') syncAnnouncements();
    if (view === 'attendance') syncAttendance();
    if (view === 'reports') syncReportPreview();
  }

  document.querySelectorAll('.learner-nav button[data-view], .learner-action[data-jump]').forEach((button) => {
    button.addEventListener('click', () => {
      if (button.dataset.view === 'logout') {
        if (confirm('Log out?')) {
          localStorage.removeItem('token');
          localStorage.removeItem('user');
          window.location.href = isParent ? '/portal/login.html' : '/portal/login.html';
        }
        return;
      }
      setVisibleView(button.dataset.view || button.dataset.jump);
    });
  });

  const collapse = titleLine.querySelector('.learner-menu-toggle');
  collapse?.addEventListener('click', () => shell.classList.toggle('sidebar-collapsed'));

  const bottomViews = isParent
    ? ['dashboard','learner','cbc','attendance','fees']
    : ['dashboard','learner','cbc','attendance','messages'];
  const bottomLabels = { dashboard:'Home', learner:isParent?'Children':'Learn', cbc:'CBC', attendance:'Attendance', fees:'Fees', messages:'Messages' };
  const bottom = document.createElement('nav');
  bottom.className = 'learner-bottom-nav';
  bottomViews.forEach((view) => {
    const item = navItems.find((entry) => entry.view === view);
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.view = view;
    button.innerHTML = `${icon(item?.icon || view)}<span>${bottomLabels[view]}</span>`;
    bottom.appendChild(button);
  });
  document.body.appendChild(bottom);
  bottom.querySelectorAll('button').forEach((button) => button.addEventListener('click', () => setVisibleView(button.dataset.view)));

  function renderRecords(containerId, records, formatter) {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.innerHTML = records.length
      ? records.slice().reverse().map(formatter).join('')
      : '<div class="learner-empty" style="grid-column:1/-1">No records added yet.</div>';
  }

  document.getElementById('saveAssignment')?.addEventListener('click', () => {
    const title = document.getElementById('assignmentTitle').value.trim();
    if (!title) return;
    const record = { title, due: document.getElementById('assignmentDue').value, submission: document.getElementById('assignmentSubmission').value.trim(), date:new Date().toISOString() };
    const records = storage('learnerAssignments');
    records.push(record); saveStorage('learnerAssignments', records);
    renderRecords('assignmentRecords', records, (item) => `<div class="learner-record"><strong>${escapeHtml(item.title)}</strong><span>Due ${escapeHtml(item.due || 'not set')}</span><span>${escapeHtml(item.submission || 'Saved for later')}</span></div>`);
  });
  document.getElementById('savePortfolio')?.addEventListener('click', () => {
    const title = document.getElementById('portfolioTitle').value.trim();
    if (!title) return;
    const record = { title, type:document.getElementById('portfolioType').value, summary:document.getElementById('portfolioSummary').value.trim(), date:new Date().toISOString() };
    const records = storage('learnerPortfolio');
    records.push(record); saveStorage('learnerPortfolio', records);
    renderRecords('portfolioRecords', records, (item) => `<div class="learner-record"><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.type)}</span><span>${escapeHtml(item.summary || 'Achievement evidence')}</span></div>`);
  });
  document.getElementById('sendMessage')?.addEventListener('click', () => {
    const subject = document.getElementById('messageSubject').value.trim();
    const body = document.getElementById('messageBody').value.trim();
    if (!subject || !body) return;
    const record = { subject, recipient:document.getElementById('messageRecipient').value, body, date:new Date().toISOString() };
    const records = storage('learnerMessages');
    records.push(record); saveStorage('learnerMessages', records);
    renderRecords('messageRecords', records, (item) => `<div class="learner-record"><strong>${escapeHtml(item.subject)}</strong><span>To ${escapeHtml(item.recipient)}</span><span>${escapeHtml(item.body)}</span></div>`);
  });

  renderRecords('assignmentRecords', storage('learnerAssignments'), (item) => `<div class="learner-record"><strong>${escapeHtml(item.title)}</strong><span>Due ${escapeHtml(item.due || 'not set')}</span><span>${escapeHtml(item.submission || 'Saved for later')}</span></div>`);
  renderRecords('portfolioRecords', storage('learnerPortfolio'), (item) => `<div class="learner-record"><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.type)}</span><span>${escapeHtml(item.summary || 'Achievement evidence')}</span></div>`);
  renderRecords('messageRecords', storage('learnerMessages'), (item) => `<div class="learner-record"><strong>${escapeHtml(item.subject)}</strong><span>To ${escapeHtml(item.recipient)}</span><span>${escapeHtml(item.body)}</span></div>`);

  const storedName = localStorage.getItem('adminName') || localStorage.getItem('userName') || '';
  if (document.getElementById('settingsName')) document.getElementById('settingsName').value = storedName;

  function syncAnnouncements() {
    const source = document.getElementById('dashboardAnnouncementsContainer');
    const target = document.getElementById('learnerAnnouncementPreview');
    if (source && target) target.innerHTML = source.innerHTML || '<div class="learner-empty">No announcements at the moment.</div>';
  }
  async function syncAttendance() {
    const target = document.getElementById('learnerAttendanceRecords');
    if (!target) return;
    const sourceRows = document.getElementById('attendanceTableBody');
    if (sourceRows) {
      target.innerHTML = `<div class="learner-workspace-card" style="box-shadow:none;padding:0;overflow-x:auto"><table style="width:100%;border-collapse:collapse"><thead><tr><th>Date</th><th>Status</th><th>Notes</th></tr></thead><tbody>${sourceRows.innerHTML}</tbody></table></div>`;
      return;
    }
    try {
      const token = localStorage.getItem('token') || '';
      const studentsResponse = await fetch('/api/students', { headers:{ Authorization:`Bearer ${token}` } });
      const studentsBody = await studentsResponse.json();
      const students = Array.isArray(studentsBody) ? studentsBody : (studentsBody.data || []);
      if (!students.length) {
        target.innerHTML = '<div class="learner-empty">No learner profile is linked to this account.</div>';
        return;
      }
      const studentId = students[0].id || students[0]._id;
      const attendanceResponse = await fetch(`/api/attendance?studentId=${encodeURIComponent(studentId)}&limit=30`, { headers:{ Authorization:`Bearer ${token}` } });
      const attendanceBody = await attendanceResponse.json();
      const records = attendanceBody.data || attendanceBody || [];
      if (!records.length) {
        target.innerHTML = '<div class="learner-empty">No attendance records found.</div>';
        return;
      }
      target.innerHTML = `<div class="learner-workspace-card" style="box-shadow:none;padding:0;overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:12px"><thead><tr><th style="text-align:left;padding:10px">Date</th><th style="text-align:left;padding:10px">Status</th><th style="text-align:left;padding:10px">Notes</th></tr></thead><tbody>${records.map((record) => `<tr><td style="padding:10px;border-bottom:1px solid #edf1f5">${escapeHtml(String(record.date || '').slice(0,10) || '—')}</td><td style="padding:10px;border-bottom:1px solid #edf1f5">${escapeHtml(record.status || '—')}</td><td style="padding:10px;border-bottom:1px solid #edf1f5">${escapeHtml(record.notes || '—')}</td></tr>`).join('')}</tbody></table></div>`;
    } catch (error) {
      target.innerHTML = `<div class="learner-empty">${escapeHtml(error.message || 'Unable to load attendance.')}</div>`;
    }
  }
  function syncReportPreview() {
    const studentName = document.getElementById('studentName')?.textContent || 'Learner';
    const studentClass = document.getElementById('studentClass')?.textContent || 'Class';
    const results = document.getElementById('resultsTableBody')?.innerHTML || '';
    const preview = document.getElementById('reportCardPreview');
    if (!preview) return;
    preview.innerHTML = `<div class="learner-workspace-card" style="box-shadow:none"><h3>${escapeHtml(studentName)} · ${escapeHtml(studentClass)}</h3>${results.includes('No results') ? '<div class="learner-empty">No report-card results are available yet.</div>' : '<div class="learner-empty">CBC report-card subjects and progress are shown in CBC Progress.</div>'}</div>`;
  }

  setVisibleView('dashboard');
})();
