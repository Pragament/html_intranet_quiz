document.addEventListener('DOMContentLoaded', async () => {
  window.lucide?.createIcons();
  const login = document.getElementById('admin-login');
  const googleLogin = document.getElementById('admin-google-login');
  const signOut = document.getElementById('admin-sign-out');
  const records = document.getElementById('admin-records');
  const heading = document.getElementById('admin-heading');
  const list = document.getElementById('admin-list');
  const status = document.getElementById('admin-status');
  const back = document.getElementById('admin-back');
  const previous = document.getElementById('admin-prev');
  const next = document.getElementById('admin-next');
  const quizzesView = document.getElementById('admin-view-quizzes');
  const teachersView = document.getElementById('admin-view-teachers');
  const pageSize = 50;
  let view = 'quizzes';
  let teacher;
  let teacherOffset = 0;
  let quiz;
  let result;
  let quizOffset = 0;
  let resultOffset = 0;
  let requestNumber = 0;

  function node(tag, text, className) {
    const element = document.createElement(tag);
    element.textContent = text;
    element.className = className;
    return element;
  }

  function action(label, description, open) {
    const row = node('div', '', 'py-3');
    const button = node('button', label, 'text-blue-700 font-semibold text-left');
    button.type = 'button';
    button.addEventListener('click', open);
    row.append(button, node('p', description, 'text-sm text-slate-600 mt-1'));
    return row;
  }

  function deny(message) {
    records.classList.add('hidden');
    list.replaceChildren();
    signOut.classList.add('hidden');
    login.classList.remove('hidden');
    status.textContent = message;
  }

  function currentOffset() {
    if (quiz) return resultOffset;
    if (view === 'teachers' && !teacher) return teacherOffset;
    return quizOffset;
  }

  function renderTeachers(rows) {
    if (!rows.length) {
      list.append(node('p', 'No teachers found.', 'py-3'));
      return;
    }
    const container = node('div', '', 'overflow-x-auto');
    const table = node('table', '', 'w-full text-left');
    table.setAttribute('aria-labelledby', 'admin-heading');
    const header = table.createTHead().insertRow();
    for (const label of ['Teacher', 'Email', 'Quizzes']) {
      const cell = node('th', label, 'px-3 py-2 border-b border-slate-200');
      cell.scope = 'col';
      header.append(cell);
    }
    const body = table.createTBody();
    for (const row of rows.slice(0, pageSize)) {
      const button = node('button', row.name, 'text-left text-blue-700 font-semibold');
      button.type = 'button';
      button.addEventListener('click', () => {
        teacher = row;
        quizOffset = 0;
        loadRecords();
      });
      const line = body.insertRow();
      const name = node('td', '', 'p-3 border-b border-slate-200');
      name.append(button);
      line.append(name, node('td', row.email, 'p-3 border-b border-slate-200'),
        node('td', row.quiz_count, 'p-3 border-b border-slate-200'));
    }
    container.append(table);
    list.append(container);
  }

  function render(rows) {
    heading.textContent = result ? result.student_name : quiz ? quiz.title : 'All quizzes';
    if (!quiz && view === 'teachers') heading.textContent = teacher ? teacher.name + ' - Quizzes' : 'Teachers';
    back.classList.toggle('hidden', !quiz && !teacher);
    back.textContent = result ? 'Back to submissions' : quiz ? 'Back to quizzes' : 'Back to teachers';
    previous.classList.toggle('hidden', Boolean(result) || currentOffset() === 0);
    next.classList.toggle('hidden', Boolean(result) || rows.length <= pageSize);

    if (view === 'teachers' && !teacher) {
      renderTeachers(rows);
      return;
    }

    if (result) {
      const submission = rows[0];
      if (!submission) {
        list.append(node('p', 'Submission unavailable.', 'py-3'));
        return;
      }
      list.append(node('p', 'Score ' + submission.score + ' / ' + submission.total_questions, 'py-3 font-semibold'));
      if (!submission.responses.length) {
        list.append(node('p', 'No answers were recorded for this submission.', 'py-3'));
      }
      for (const [index, response] of submission.responses.entries()) {
        const item = node('article', '', 'py-3');
        const answer = response.student_answer ?? response.answer ?? '';
        item.append(
          node('h3', (response.question_order || index + 1) + '. ' + (response.question_text || 'Question'), 'font-semibold whitespace-pre-wrap'),
          node('pre', answer || 'No answer', 'mt-2 p-3 rounded-lg bg-slate-50 overflow-x-auto whitespace-pre-wrap'),
        );
        if (response.marks_assigned != null) {
          item.append(node('p', 'Marks assigned ' + response.marks_assigned, 'mt-2 text-sm text-slate-600'));
        }
        for (const attachment of Array.isArray(response.attachments) ? response.attachments : []) {
          const url = attachment?.dataUrl || '';
          const isDownload = /^data:[a-z0-9.+/-]+;base64,/i.test(url);
          if (!isDownload && !/^https?:\/\//i.test(url)) continue;

          const link = node('a', attachment.name || 'Attachment', 'block mt-2 text-sm text-blue-700 underline');
          link.href = url;
          if (isDownload) {
            link.download = attachment.name || 'attachment';
          } else {
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
          }
          item.append(link);
        }
        list.append(item);
      }
      return;
    }

    if (!rows.length) list.append(node('p', quiz ? 'No student submissions.' : 'No quizzes found.', 'py-3'));
    for (const row of rows.slice(0, pageSize)) {
      if (quiz) {
        const caption = row.score + ' / ' + row.total_questions + ' ? ' + new Date(row.completed_at).toLocaleString();
        list.append(action(row.student_name, caption, () => {
          result = row;
          loadRecords();
        }));
      } else {
        list.append(action(row.title, (row.teacher || teacher?.name || '') + ' ? ' + row.access_code + ' ? ' + row.question_count + ' questions', () => {
          quiz = row;
          resultOffset = 0;
          loadRecords();
        }));
      }
    }
  }

  async function loadRecords() {
    const currentRequest = ++requestNumber;
    list.replaceChildren();
    records.classList.add('hidden');
    status.textContent = 'Loading?';
    quizzesView.setAttribute('aria-pressed', String(view === 'quizzes'));
    teachersView.setAttribute('aria-pressed', String(view === 'teachers'));

    const {data, error} = view === 'teachers' && !quiz
      ? await window.supabaseClient.rpc('admin_teacher_records', {
        teacher_id_filter: teacher?.id ?? null,
        page_offset: currentOffset()
      })
      : await window.supabaseClient.rpc('admin_quiz_records', {
        quiz_id_filter: quiz?.id ?? null,
        result_id_filter: result?.id ?? null,
        page_offset: currentOffset()
      });
    if (currentRequest !== requestNumber) return;
    if (error) {
      if (error.code === '42501') {
        deny('This account does not have admin access.');
      } else if (error.code === 'PGRST202' && view === 'teachers') {
        records.classList.remove('hidden');
        heading.textContent = 'Teachers';
        back.classList.add('hidden');
        previous.classList.add('hidden');
        next.classList.add('hidden');
        status.textContent = 'Run the updated admin SQL setup to enable the Teachers table.';
      } else {
        const message = error.code === 'PGRST202'
          ? 'Admin access is not configured in this database.'
          : 'Could not load records. Try signing in again.';
        deny(message);
      }
      return;
    }
    login.classList.add('hidden');
    records.classList.remove('hidden');
    signOut.classList.remove('hidden');
    status.textContent = '';
    render(data || []);
  }

  function movePage(direction) {
    if (quiz) resultOffset = Math.max(0, resultOffset + direction * pageSize);
    else if (view === 'teachers' && !teacher) teacherOffset = Math.max(0, teacherOffset + direction * pageSize);
    else quizOffset = Math.max(0, quizOffset + direction * pageSize);
    loadRecords();
  }

  function changeView(nextView) {
    view = nextView;
    teacher = undefined;
    quiz = undefined;
    result = undefined;
    quizOffset = 0;
    teacherOffset = 0;
    loadRecords();
  }

  quizzesView.addEventListener('click', () => changeView('quizzes'));
  teachersView.addEventListener('click', () => changeView('teachers'));
  previous.addEventListener('click', () => movePage(-1));
  next.addEventListener('click', () => movePage(1));
  back.addEventListener('click', () => {
    if (result) result = undefined;
    else if (quiz) quiz = undefined;
    else teacher = undefined;
    loadRecords();
  });

  login.addEventListener('submit', async event => {
    event.preventDefault();
    const button = login.querySelector('button[type="submit"]');
    button.disabled = true;
    googleLogin.disabled = true;
    button.textContent = 'Signing in?';
    try {
      const {error} = await window.supabaseClient.auth.signInWithPassword({
        email: login.elements.email.value.trim(),
        password: login.elements.password.value
      });
      if (error) {
        const message = {
          invalid_credentials: 'Email or password was not accepted. If you normally sign in with Google, use Continue with Google.',
          email_not_confirmed: 'Confirm your email address before signing in.',
          over_request_rate_limit: 'Too many sign-in attempts. Wait a moment and try again.',
          email_provider_disabled: 'Email sign-in is disabled for this project. Use Continue with Google.'
        }[error.code] || 'Could not sign in. Try again in a moment.';
        deny(message);
        return;
      }
      login.reset();
      await loadRecords();
    } finally {
      button.disabled = false;
      googleLogin.disabled = false;
      button.textContent = 'Sign in';
    }
  });

  googleLogin.addEventListener('click', async () => {
    const passwordLogin = login.querySelector('button[type="submit"]');
    googleLogin.disabled = true;
    passwordLogin.disabled = true;
    status.textContent = 'Opening Google sign-in?';
    try {
      const redirectTo = new URL('admin.html', window.location.href).href;
      sessionStorage.setItem('levelup_admin_oauth_started', String(Date.now()));
      const {error} = await window.supabaseClient.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo }
      });
      if (error) throw error;
    } catch {
      sessionStorage.removeItem('levelup_admin_oauth_started');
      deny('Could not open Google sign-in. Try again or sign in with email.');
      googleLogin.disabled = false;
      passwordLogin.disabled = false;
    }
  });

  signOut.addEventListener('click', async () => {
    ++requestNumber;
    const {error} = await window.supabaseClient.auth.signOut();
    if (error) {
      await loadRecords();
      status.textContent = 'Could not sign out. Try again.';
      return;
    }
    quiz = undefined;
    result = undefined;
    quizOffset = 0;
    resultOffset = 0;
    teacherOffset = 0;
    teacher = undefined;
    view = 'quizzes';
    deny('');
  });

  status.textContent = 'Connecting?';
  await window.ensureSupabaseClient();
  if (!window.supabaseClient) {
    status.textContent = 'Supabase is unavailable.';
    return;
  }

  const {data, error} = await window.supabaseClient.auth.getSession();
  sessionStorage.removeItem('levelup_admin_oauth_started');
  if (error || !data?.session) {
    const url = new URL(window.location.href);
    const authError = url.searchParams.get('error') || new URLSearchParams(url.hash.slice(1)).get('error');
    deny(authError ? 'Google sign-in did not complete. Try again or sign in with email.' : '');
  }
  else await loadRecords();
});
