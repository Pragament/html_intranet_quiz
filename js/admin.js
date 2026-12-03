document.addEventListener('DOMContentLoaded', async () => {
  const login = document.getElementById('admin-login');
  const signOut = document.getElementById('admin-sign-out');
  const records = document.getElementById('admin-records');
  const heading = document.getElementById('admin-heading');
  const list = document.getElementById('admin-list');
  const status = document.getElementById('admin-status');
  const back = document.getElementById('admin-back');
  const previous = document.getElementById('admin-prev');
  const next = document.getElementById('admin-next');
  const pageSize = 50;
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

  function render(rows) {
    heading.textContent = result ? result.student_name : quiz ? quiz.title : 'All teachers? quizzes';
    back.classList.toggle('hidden', !quiz);
    back.textContent = result ? 'Back to submissions' : 'Back to all quizzes';
    previous.classList.toggle('hidden', Boolean(result) || (quiz ? resultOffset : quizOffset) === 0);
    next.classList.toggle('hidden', Boolean(result) || rows.length <= pageSize);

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
        list.append(action(row.title, row.teacher + ' ? ' + row.access_code + ' ? ' + row.question_count + ' questions', () => {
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
    const {data, error} = await window.supabaseClient.rpc('admin_quiz_records', {
      quiz_id_filter: quiz?.id ?? null,
      result_id_filter: result?.id ?? null,
      page_offset: quiz ? resultOffset : quizOffset
    });
    if (currentRequest !== requestNumber) return;
    if (error) {
      if (error.code === '42501') {
        deny('This account does not have admin access.');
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
    else quizOffset = Math.max(0, quizOffset + direction * pageSize);
    loadRecords();
  }

  previous.addEventListener('click', () => movePage(-1));
  next.addEventListener('click', () => movePage(1));
  back.addEventListener('click', () => {
    if (result) result = undefined;
    else quiz = undefined;
    loadRecords();
  });

  login.addEventListener('submit', async event => {
    event.preventDefault();
    const button = login.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const {error} = await window.supabaseClient.auth.signInWithPassword({
        email: login.elements.email.value.trim(),
        password: login.elements.password.value
      });
      if (error) {
        deny('Sign-in failed. Check your email and password.');
        return;
      }
      login.reset();
      await loadRecords();
    } finally {
      button.disabled = false;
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
    deny('');
  });

  status.textContent = 'Connecting?';
  await window.ensureSupabaseClient();
  if (!window.supabaseClient) {
    status.textContent = 'Supabase is unavailable.';
    return;
  }

  const {data, error} = await window.supabaseClient.auth.getSession();
  if (error || !data?.session) deny('');
  else await loadRecords();
});
