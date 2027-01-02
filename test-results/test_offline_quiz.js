// test-results/test_offline_quiz.js
// Offline quizzes with the network really off: the real built sign-in server (PGlite database) on localhost:3001, the real
// pages on localhost:8098, and Chrome. Every part runs in its own network namespace (bwrap --unshare-net): there is no
// network at all except localhost, and "offline" also stops both servers. Made-up students only.
// Run: NODE_PATH=<folder with node_modules/playwright> node test-results/test_offline_quiz.js [part ...]
//   BACKEND=<folder of the sign-in server, already built: npm run build> (default: ../wt-backend-levelup-offline)
//   Optional: CHROME=<path>, SHOTS=<folder> saves screenshots, TMPDIR=<folder> for browser profiles.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const BACKEND = path.resolve(process.env.BACKEND || path.join(ROOT, '..', 'wt-backend-levelup-offline'));
const PAGE = 'http://localhost:8098';
const BEFORE = '768229d8d0dc4eb4d4041aa2d0ff1aa47e437811'; // LevelUp before offline mode was changed
const MIN = 60000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const [, , ...args] = process.argv;

// ---------- The quizzes ----------
const TEACHER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const id = (kind, n) => `${kind}0000000-0000-4000-8000-00000000000${n}`;
const q = (n, type, text, correct, options = []) => ({ id: id('1', n), type, text, correct, options });
const QUESTIONS = [
  q(1, 'MCQ', '2 + 2 = ?', 'B', ['3', '4', '5', '6']),
  q(2, 'FIB', 'The capital of France is ___ and of Italy is ___', 'Paris, Rome'),
  q(3, 'FIB', 'Name the largest planet.', 'Jupiter'),
  q(4, 'Short Answer', 'Explain rain.', 'SECRETKEY'),
  q(5, 'CODE', 'Write a CSS rule that makes text red.', 'SECRETKEY'),
  q(6, 'HTML', 'Write HTML code for a heading', 'SECRETKEY'),
  q(7, 'EXCEL', 'Make a table of marks.\n\n| Name | Marks |\n| --- | ---: |\n| Om | 68 |', 'SECRETKEY'),
  q(8, 'EXCEL', 'Upload a workbook with a chart.', 'SECRETKEY'),
  q(9, 'Block Coding', 'Find the factors of 12.', 'SECRETKEY'),
];
const QUIZZES = {
  ALLOFF: { id: id('2', 1), minutes: 30, offline: true, questions: QUESTIONS },
  CHOFF: { id: id('2', 2), minutes: 30, offline: true, sets: 2, questions: QUESTIONS.slice(0, 6) },
  ONLINE: { id: id('2', 3), minutes: 30, questions: QUESTIONS },
  CHONLINE: { id: id('2', 4), minutes: 30, sets: 2, questions: QUESTIONS.slice(0, 6) },
  ENDED: { id: id('2', 5), minutes: 30, questions: QUESTIONS.slice(0, 2) },
};
const STUDENTS = { A: { name: 'Synthetic A', admission: '00123' }, B: { name: 'Synthetic B', admission: '00124' } };
const START = '4711';
const SUBMIT = '9922';

// ---------- The two servers ----------
async function servers({ pages = ROOT, without020 = false } = {}) {
  const { fixture, phone } = await import(pathToFileURL(path.join(BACKEND, 'test/fixtures.js')));
  const f = await fixture({ NODE_ENV: 'development', SSO_PUBLIC_URL: 'http://localhost:3001', ALLOWED_ORIGINS: PAGE, LEVELUP_RPC: 'levelup_student_action', TRUST_PROXY_HOPS: '0' });
  const { db } = f;
  await db.exec(`create schema auth;create table auth.users(id uuid primary key,raw_app_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create table public.users(id uuid primary key,school_id uuid);
    create table public.student_section_enrollments(school_id uuid,student_id uuid,academic_year text,class text,section text,roll_number text,status text);
    create function public.section_roll_key(roll text) returns text language sql immutable as $$select roll$$;`);
  for (const name of ['005_levelup_quiz', '006_levelup_omr', '010_levelup_result_report', '012_question_tags', ...(without020 ? [] : ['020_levelup_offline'])]) {
    await db.exec(fs.readFileSync(path.join(BACKEND, 'sql', `${name}.sql`), 'utf8'));
  }
  await db.query('insert into auth.users(id) values($1)', [TEACHER]);
  await db.query("insert into public.profiles(id,email) values($1,'t@example.test')", [TEACHER]);
  for (const x of QUESTIONS) {
    await db.query("insert into public.question_bank(id,teacher_id,type,syllabus_tag,question_text,option_a,option_b,option_c,option_d,correct_option) values($1,$2,$3,'Synthetic',$4,$5,$6,$7,$8,$9)",
      [x.id, TEACHER, x.type, x.text, ...[0, 1, 2, 3].map((n) => x.options[n] ?? null), x.correct]);
  }
  for (const [code, z] of Object.entries(QUIZZES)) {
    const otps = z.offline ? [START, SUBMIT] : [null, null];
    await db.query('insert into public.quizzes(id,teacher_id,title,question_count,duration_minutes,access_code,offline_mode,start_otp,submit_otp,choice_set_count) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [z.id, TEACHER, `Quiz ${code}`, z.questions.length, z.minutes, code, Boolean(z.offline), ...(z.sets ? [null, null] : otps), z.sets || null]);
    if (!z.sets) for (const [n, x] of z.questions.entries()) await db.query('insert into public.quiz_questions(id,quiz_id,question_bank_id) values($1,$2,$3)', [`${z.id.slice(0, -3)}${z.id.at(-1)}${String(n).padStart(2, '0')}`, z.id, x.id]);
    else {
      const paper = (await db.query("select jsonb_agg(to_jsonb(b)-'teacher_id' order by id) p from public.question_bank b where id=any($1)", [z.questions.map((x) => x.id)])).rows[0].p;
      await db.query('insert into public.choice_papers(quiz_id,papers,start_otp,submit_otp) values($1,$2,$3,$4)', [z.id, JSON.stringify([paper, paper]), ...otps]);
    }
  }
  const state = { db, phone, calls: [], files: [], loseReply: false, hang: false, missing: null, row: async (sql, params) => (await db.query(sql, params)).rows[0] };
  const api = (req, res) => {
    if (state.hang) return; // Wi-Fi without internet: nothing ever answers
    const end = res.end;
    res.end = (...rest) => {
      const body = req.body || {};
      if (req.method !== 'OPTIONS') state.calls.push([`${req.method} ${req.url}`, body.action, body.payload, res.statusCode]);
      if (state.loseReply && body.action === 'submit' && res.statusCode === 200) {
        // Saved, but only half of the reply arrives. (Chrome itself sends again when nothing at all arrives.)
        state.loseReply = false; res.setHeader('Content-Length', 999); res.write('{'); setTimeout(() => req.socket.destroy(), 50); return res;
      }
      return end.apply(res, rest);
    };
    f.app(req, res);
  };
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
  const page = (req, res) => {
    if (state.hang) return;
    const url = new URL(req.url, PAGE);
    state.files.push(`${req.method} ${url.pathname}`);
    // As GitHub Pages: "/" and "/quiz" work too.
    const file = [url.pathname === '/' ? '/index.html' : url.pathname, `${url.pathname}.html`].map((name) => path.join(pages, name)).find((name) => fs.existsSync(name) && fs.statSync(name).isFile());
    if (!file || url.pathname === state.missing) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'max-age=600' }).end(fs.readFileSync(file));
  };
  let running = [];
  state.start = async () => {
    running = [http.createServer(page), http.createServer(api)];
    await Promise.all(running.map((server, n) => new Promise((resolve) => server.listen(n ? 3001 : 8098, 'localhost', resolve))));
  };
  state.stop = async () => {
    await Promise.all(running.map((server) => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); })));
    await assert.rejects(fetch('http://localhost:3001/healthz'));
  };
  await state.start();
  return state;
}

// ---------- The browser ----------
const { chromium } = args[0] === '--part' ? require('playwright') : {};
async function chrome(profile) {
  const context = await chromium.launchPersistentContext(profile, { headless: true, viewport: { width: 1280, height: 900 }, executablePath: process.env.CHROME || '/usr/bin/google-chrome',
    args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost'] });
  // The PIN service says: this school uses the sign-in server.
  await context.route('**/api/config/get', (route) => route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, json: { success: true, config: { sso: true } } }));
  const page = context.pages()[0] || await context.newPage();
  const b = { context, page, errors: [], dialogs: [], outside: [] };
  page.setDefaultTimeout(15000);
  page.on('pageerror', (err) => b.errors.push(err.message));
  page.on('dialog', (dialog) => { b.dialogs.push(dialog.message()); dialog.accept(); });
  page.on('request', (request) => { if (!/^(http:\/\/localhost|data:|blob:)/.test(request.url()) && !request.url().includes('/api/config/get')) b.outside.push(request.url()); });
  b.text = (text) => page.waitForFunction((t) => document.body.innerText.replace(/\s+/g, ' ').includes(t), text)
    .catch(async () => { throw new Error(`"${text}" did not come on ${page.url()}. The page says: ${(await page.innerText('body')).replace(/\s+/g, ' ').slice(0, 900)}`); });
  b.shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`), fullPage: true }); };
  b.signInForm = async (student, state) => {
    await page.fill('#student-school-pin', '1234'); await page.fill('#student-admission', student.admission); await page.fill('#student-phone', state.phone);
  };
  b.lobby = async () => { await page.goto(`${PAGE}/`); await page.waitForFunction(() => /Start Quiz/.test(document.getElementById('btn-text').textContent)); };
  b.join = async (code) => { await page.fill('#access-code', code); await page.click('#submit-btn');
    await page.waitForURL(/quiz\.html\?code=/).catch(async () => { throw new Error(`No quiz page: ${page.url()} ${(await page.innerText('body')).slice(0, 900)}`); }); };
  b.login = async (student, state) => { // on login.html, which goes back to the quiz
    await page.waitForURL(/login\.html/); await page.evaluate(() => window.whenStudentReady());
    await page.fill('#school-pin', '1234'); await page.fill('#admission-number', student.admission); await page.fill('#phone-number', state.phone);
    await page.click('#student-submit-btn'); await page.waitForURL(/quiz/);
  };
  b.startOtp = async (otp) => { await page.fill('#start-otp-input', otp); await page.click('#verify-start-otp-btn:enabled'); };
  b.submitOtp = async (otp) => { await page.fill('#submit-otp-input', otp); await page.click('#verify-submit-otp-btn:enabled'); };
  b.running = () => page.waitForSelector('#quiz-area:not(.hidden) #offline-saved');
  b.saved = () => b.text('✓ Saved on this PC');
  b.stored = () => page.evaluate(() => new Promise((resolve) => {
    indexedDB.open('levelup-offline').onsuccess = ({ target: { result: db } }) => {
      const tx = db.transaction(['quizzes', 'files']); const out = {};
      for (const name of ['quizzes', 'files']) tx.objectStore(name).getAll().onsuccess = (e) => { out[name] = e.target.result; };
      tx.oncomplete = () => { db.close(); resolve(out); };
    };
  }));
  // As if the student had started this long ago (the page must be closed or reloaded right after).
  b.startedAgo = (admission, ms) => page.evaluate(([who, ago]) => new Promise((resolve) => {
    indexedDB.open('levelup-offline').onsuccess = ({ target: { result: db } }) => {
      const tx = db.transaction('quizzes', 'readwrite'); const store = tx.objectStore('quizzes');
      store.getAll().onsuccess = (e) => { for (const r of e.target.result) if (r.admission === who) store.put({ ...r, startedAt: Date.now() - ago }); };
      tx.oncomplete = () => { db.close(); resolve(); };
    };
  }), [admission, ms]);
  b.workers = () => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length);
  return b;
}

// Answers or checks the question on the screen. Returns its type.
const WORK = { short: 'Water falls from clouds', css: 'p { color: red; }', html: '<h1>Hello</h1>', table: 'Name,Marks\nOm,70', blocks: 'Start, repeat 12 times' };
async function question(page, mode) {
  const text = await page.locator('#question-text-display').innerText();
  const box = async (selector, value) => {
    if (mode === 'fill') await page.fill(selector, value);
    else assert.equal(await page.inputValue(selector), mode === 'check' ? value : '', `${mode}: ${text}`);
  };
  const chosen = page.locator('#options-container button.border-blue-600');
  if (text.startsWith('2 + 2')) {
    if (mode === 'fill') await page.locator('#options-container button', { hasText: /\b4\s*$/ }).click();
    else if (mode === 'check') assert.match(await chosen.innerText(), /4$/); else assert.equal(await chosen.count(), 0);
  } else if (text.startsWith('The capital')) {
    await box('.inline-fib-input >> nth=0', 'paris'); await box('.inline-fib-input >> nth=1', 'Rome');
  } else if (text.startsWith('Name the')) await box('#student-text-answer', 'jupiter');
  else if (text.startsWith('Explain')) {
    await box('#student-text-answer', WORK.short);
    if (mode === 'fill') await page.setInputFiles('#student-file-upload', { name: 'rain.txt', mimeType: 'text/plain', buffer: Buffer.from('a cloud') });
    if (mode !== 'empty') await page.waitForSelector('#attachments-preview-container >> text=rain.txt');
  } else if (text.startsWith('Write a CSS')) await box('#quiz-code-answer', WORK.css);
  else if (text.startsWith('Write HTML')) await box('#quiz-code-answer', WORK.html);
  else if (text.startsWith('Make a table')) { await sleep(350); await box('textarea[id^="editor-fallback-textarea"]', WORK.table); }
  else if (text.startsWith('Upload a workbook')) {
    await sleep(350);
    if (mode === 'fill') {
      await page.click('[id^="excel-opt-upload-btn"]');
      await page.setInputFiles('[id^="excel-file-input"]', { name: 'my marks.xlsx', mimeType: 'application/x', buffer: Buffer.alloc(300000, 7) });
    }
    if (mode !== 'empty') { await page.waitForSelector('[id^="excel-file-status"]:visible'); assert.equal(await page.innerText('[id^="excel-filename"]'), 'my marks.xlsx'); assert.match(await page.innerText('[id^="excel-file-status"]'), /Saved on this PC/); }
  } else if (text.startsWith('Find the factors')) await box('#student-text-answer', WORK.blocks);
  else throw new Error(`Unknown question: ${text}`);
  // Nothing of another site, and a note where an editor is missing.
  assert.equal(await page.locator('#quiz-area iframe, #quiz-area button:visible:has-text("Open Excel"), #copy-editor-code, #copy-block-recipe').count(), 0);
  assert.equal(await page.locator('[data-offline-note]').count(), /^(Write|Make|Upload|Find)/.test(text) ? 1 : 0, text);
  return text;
}
async function allQuestions(b, mode, count) {
  while (await b.page.isEnabled('#prev-btn')) await b.page.click('#prev-btn');
  for (let n = 1; n <= count; n++) { await question(b.page, mode); if (process.env.SHOTS && mode === 'check') await b.shot(`question-${n}`); if (n < count) await b.page.click('#next-btn'); }
}
// Only files are offered to the school's storage, when they are handed in. (It cannot be reached here: they go with the answers.)
const clean = (b) => { assert.deepEqual(b.errors, []); assert.deepEqual(b.outside.filter((url) => !/^https:\/\/\w+\.supabase\.co\/storage\/v1\/object\/quiz-attachments\//.test(url)), [], 'nothing else outside is asked for'); };

// ---------- The parts ----------
const parts = {
  // A regular quiz with every question type, from joining to the result.
  async regular(dir) {
    const s = await servers(); let b = await chrome(dir);
    await b.lobby(); assert.equal(await b.workers(), 0); await b.signInForm(STUDENTS.A, s);
    await b.join('ALLOFF'); await b.text('✅ Ready for offline'); await b.shot('ready');
    const text = JSON.stringify(await b.stored());
    for (const secret of ['SECRETKEY', 'correct_option', 'Paris', 'Jupiter', START, SUBMIT]) assert.equal(text.includes(secret), false, `${secret} is not on the PC`);
    assert.equal(s.calls.some(([, action]) => action === 'start'), false); assert.equal(await b.workers(), 1);
    await b.startOtp('1234'); await b.text('Invalid Start OTP');
    // From here there is no network.
    await s.stop();
    await b.page.reload(); await b.text('✅ Ready for offline'); await b.text('Synthetic A');
    await b.startOtp('0000'); await b.text('Invalid Start OTP');
    await b.startOtp(` ${START} `); await b.running();
    await allQuestions(b, 'fill', 9); await b.saved(); await b.shot('working');
    await b.page.reload(); await b.running(); assert.match(await b.page.innerText('#question-badge'), /9 of 9/, 'the same place'); await allQuestions(b, 'check', 9);
    const tab = await b.context.newPage(); await tab.goto(`${PAGE}/quiz.html?code=alloff`);
    await tab.getByText('This quiz is open in another tab').or(tab.getByText('Who are you?')).waitFor();
    if (await tab.getByText('Who are you?').count()) await tab.getByRole('button', { name: 'Synthetic A (00123)' }).click();
    await tab.getByText('This quiz is open in another tab').waitFor(); await tab.close(); clean(b); await b.context.close();
    // The browser was closed. The lobby and both addresses of the quiz page open.
    b = await chrome(dir); await b.page.goto(`${PAGE}/`); await b.text('Offline quizzes on this PC'); await b.text('Started'); await b.shot('lobby');
    await b.page.goto(`${PAGE}/quiz?code=ALLOFF`); await b.text('Who are you?'); await b.shot('who');
    await b.page.click('text=Synthetic A (00123)'); await b.running(); await allQuestions(b, 'check', 9);
    await b.page.click('#next-btn'); await b.text('9 of 9 questions answered'); assert.match(b.dialogs.at(-1), /cannot change your answers/); await b.shot('locked');
    const before = JSON.stringify((await b.stored()).quizzes[0].answers);
    await b.page.evaluate(() => { window.selectOption('A'); window.postMessage({ protocol: 'LEVELUP_EDITOR_v1', type: 'CODESTUDIO_TRANSFER_CODE', payload: 'changed' }, '*'); });
    await b.page.evaluate(async (key) => { const m = await import('./js/quiz-offline.js'); await m.saveWork(key, { answers: {} }); await m.saveFiles(key, {}); }, `${QUIZZES.ALLOFF.id}:00123`);
    await b.page.reload(); await b.text('9 of 9 questions answered');
    const kept = await b.stored(); assert.equal(JSON.stringify(kept.quizzes[0].answers), before, 'nothing changes after the lock'); assert.equal(Object.keys(kept.files[0].files).length, 2);
    await b.submitOtp(SUBMIT); await b.text('There is no internet yet'); await b.shot('no-internet');
    // Internet again: no sign-in any more, a wrong OTP, a lost reply, and then it works.
    await b.context.clearCookies(); await s.start();
    await b.submitOtp(SUBMIT); await b.text('You need to sign in again'); await b.page.click('text=Sign in as Synthetic A'); await b.login(STUDENTS.A, s);
    await b.text('9 of 9 questions answered'); await b.submitOtp('0000'); await b.text('Invalid Submit OTP. Check it'); assert.equal((await s.row('select count(*)::int n from public.student_results')).n, 0);
    s.loseReply = true; await b.submitOtp(SUBMIT); await b.text("The school's server did not answer"); assert.equal((await s.row('select count(*)::int n from public.student_results')).n, 1);
    await b.submitOtp(SUBMIT); await b.page.waitForURL(/result\.html/); await b.text('Quiz ALLOFF'); await b.shot('result');
    const review = JSON.parse(await b.page.evaluate(() => sessionStorage.getItem('lastQuizReview')) || '[]');
    if (review.length) assert.deepEqual(review.filter((x) => x.is_correct).map((x) => x.id), [QUESTIONS[0].id, QUESTIONS[1].id, QUESTIONS[2].id]);
    const row = await s.row('select * from public.student_results'); const answer = (n) => row.response_snapshot.find((x) => x.question_bank_id === QUESTIONS[n - 1].id);
    assert.equal(row.score, 3); assert.ok(row.started_at < row.finished_at && row.finished_at < row.uploaded_at); assert.equal(row.late_minutes, 0);
    assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 9].map((n) => answer(n).student_answer), ['B', 'paris, Rome', 'jupiter', WORK.short, WORK.css, WORK.html, WORK.table, WORK.blocks]);
    assert.equal(answer(8).student_answer, '[EXCEL_FILE]  my marks.xlsx', 'this school has no storage: the file is attached');
    assert.equal(answer(8).attachments[0].dataUrl.length, 'data:application/x;base64,'.length + 400000); assert.equal(Buffer.from(answer(4).attachments[0].dataUrl.split(',')[1], 'base64').toString(), 'a cloud');
    assert.deepEqual(await b.stored(), { quizzes: [], files: [] }, 'the answers left the PC');
    assert.equal(s.calls.filter(([, action]) => action === 'start').length, 0);
    await b.page.goto(`${PAGE}/quiz.html?code=ALLOFF`); await b.text('Quiz Already Attempted');
    clean(b); await b.context.close(); await s.stop();
  },

  // A choice quiz, two students on one PC, time that runs out while the browser is closed and while the page is open.
  async choice(dir) {
    const s = await servers(); let b = await chrome(dir);
    await b.lobby(); await b.signInForm(STUDENTS.A, s); await b.join('CHOFF'); await b.text('✅ Ready for offline');
    await b.lobby(); await b.page.click('#switch-student-btn'); await b.text('Signed out. Enter another'); await b.lobby(); await b.signInForm(STUDENTS.B, s);
    await b.join('CHOFF'); await b.text('✅ Ready for offline'); await b.text('Synthetic B');
    assert.equal((await s.row('select count(*)::int n from public.choice_attempts where deadline is null and submitted_at is null')).n, 2);
    await s.db.query("update student_sso_private.levelup_offline set prepared_at=now()-interval '3 hours'");
    await b.context.close(); await s.stop();
    b = await chrome(dir); await b.page.goto(`${PAGE}/quiz.html?code=CHOFF`); await b.text('Who are you?'); await b.text('Synthetic B (00124)');
    await b.page.click('text=Synthetic A (00123)'); await b.startOtp(START); await b.running(); await b.text('of 2');
    await allQuestions(b, 'fill', 6); await b.page.uncheck('#choice-attempt-question'); await b.saved();
    await b.page.reload(); await b.running(); assert.equal(await b.page.isChecked('#choice-attempt-question'), false, 'a skipped question stays skipped');
    await b.startedAgo('00123', 100 * MIN); await b.context.close(); // the time ends while the browser is closed
    b = await chrome(dir); await b.page.goto(`${PAGE}/quiz.html?code=CHOFF`); await b.page.click('text=Synthetic A (00123)');
    await b.text('5 of 6 questions answered'); assert.equal(await b.page.isVisible('#quiz-area'), false);
    const [a] = (await b.stored()).quizzes.filter((r) => r.admission === '00123'); assert.equal(a.finishedAt - a.startedAt, 30 * MIN, 'never more than the time of the quiz');
    // The second student: nothing of the first, and the lock comes by itself.
    await b.page.evaluate(() => sessionStorage.clear()); await b.page.reload(); await b.page.click('text=Synthetic B (00124)');
    await b.startOtp(START); await b.running(); await allQuestions(b, 'empty', 6); await b.page.click('#prev-btn'); await b.page.click('#prev-btn'); await b.page.click('#prev-btn'); await b.page.click('#prev-btn');
    await question(b.page, 'fill'); await b.saved(); await b.startedAgo('00124', 30 * MIN - 6000); await b.page.reload(); await b.running();
    const typed = b.page.locator('.inline-fib-input').first(); await typed.fill('Lyon'); await b.text('1 of 6 questions answered'); await b.text("Time's up! Your answers are locked.");
    assert.equal((await b.stored()).quizzes.find((r) => r.admission === '00124').answers[QUESTIONS[1].id], 'Lyon, Rome', 'the last letters count too');
    clean(b); await s.start();
    // Student B is still signed in: the answers of A wait for A.
    await b.page.evaluate(() => sessionStorage.setItem('levelup-offline-quiz', 'x')); await b.page.goto(`${PAGE}/quiz.html?code=CHOFF`); await b.text('Synthetic B (00124)'); await b.text('1 of 6 questions answered');
    await b.submitOtp(SUBMIT); await b.page.waitForURL(/student-history/);
    // A opened the locked answers before B signed in again elsewhere.
    await s.stop(); await b.page.goto(`${PAGE}/quiz.html?code=CHOFF`); await b.page.click('text=Synthetic A (00123)'); await b.text('5 of 6'); await s.start();
    await b.submitOtp(SUBMIT); await b.text('Synthetic B is signed in, but these answers belong to Synthetic A'); await b.shot('other-student');
    await b.page.click('text=Sign in as Synthetic A'); await b.login(STUDENTS.A, s); await b.text('5 of 6');
    await s.db.query('update public.choice_papers set released_at=now()'); await b.submitOtp(SUBMIT); await b.text('This quiz is closed. Ask your teacher to reopen it.'); await s.db.query('update public.choice_papers set released_at=null');
    s.loseReply = true; await b.submitOtp(SUBMIT); await b.text("The school's server did not answer"); await b.submitOtp(SUBMIT); await b.page.waitForURL(/student-history/); await b.text('Quiz CHOFF');
    const rows = (await s.db.query('select a.*,(select jsonb_object_agg(question_id,answer) from public.choice_answers c where c.attempt_id=a.id) answers from public.choice_attempts a order by admission')).rows;
    assert.deepEqual(rows[1].answers, { [QUESTIONS[1].id]: 'Lyon, Rome' }); assert.equal(Object.keys(rows[0].answers).length, 5); assert.equal(rows[0].answers[QUESTIONS[0].id], 'B');
    assert.ok([70, 71].includes(rows[0].late_minutes), `late: ${rows[0].late_minutes}`); assert.equal(rows[0].finished_at - rows[0].started_at, 30 * MIN); assert.ok(rows[0].uploaded_at); assert.equal(rows[1].late_minutes, 0);
    assert.deepEqual((await b.stored()).quizzes, []); clean(b); await b.context.close(); await s.stop();
  },

  // Saving fails, the Wi-Fi is on without internet, other answers were first from another PC.
  async trouble(dir) {
    const s = await servers(); const b = await chrome(dir);
    await b.lobby(); await b.signInForm(STUDENTS.A, s);
    await b.context.route('**/js/choice-quizzes.js', async (route) => (route.request().headers()['x-offline-copy'] ? route.abort() : route.continue()));
    await b.join('ALLOFF'); await b.text('Not ready for offline. The page could not be saved completely.'); await b.shot('not-ready');
    assert.equal(await b.page.getByText('✅ Ready for offline').count(), 0);
    await b.context.unroute('**/js/choice-quizzes.js'); await b.page.click('text=Try again'); await b.text('✅ Ready for offline');
    // A new Start OTP of the teacher is fetched when the page is opened again with internet.
    await s.db.query("update public.quizzes set start_otp='8888' where id=$1", [QUIZZES.ALLOFF.id]); await b.page.reload(); await b.text('✅ Ready for offline');
    await b.startOtp(START); await b.text('Invalid Start OTP');
    // Wi-Fi without internet: the page comes from this PC after 4 seconds.
    s.hang = true; const from = Date.now(); await b.page.reload(); assert.ok(Date.now() - from < 8000); await b.page.click('text=Synthetic A (00123)', { timeout: 3000 }).catch(() => {});
    await b.text('✅ Ready for offline'); await b.startOtp('8888'); await b.running(); await question(b.page, 'fill'); await b.saved();
    for (let n = 0; n < 8; n++) await b.page.click('#next-btn'); await b.page.click('#next-btn'); await b.text('2 of 9 questions answered'); // the given table counts, as always
    await b.submitOtp(SUBMIT); await b.text('Still waiting for the internet'); await b.shot('waiting');
    // Meanwhile the student hands in other answers from another PC.
    s.hang = false; const other = { quiz_id: QUIZZES.ALLOFF.id, otp: SUBMIT, answers: {}, started_at: null, finished_at: null };
    await s.db.query('select student_sso_private.levelup_student_action(school_id,id,$1,$2) from public.students where admission_number=$3', ['submit', JSON.stringify(other), '00123']);
    await b.page.reload(); await b.text('2 of 9 questions answered'); await b.submitOtp(SUBMIT); await b.text('These answers were not used'); await b.shot('not-used');
    assert.equal((await b.stored()).quizzes[0].answers[QUESTIONS[0].id], 'B', 'nothing is thrown away'); await b.page.reload(); await b.text('These answers were not used');
    // The service worker leaves the other pages alone.
    s.files.length = 0; await b.page.goto(`${PAGE}/student-history.html`); await b.text('Quiz ALLOFF'); assert.ok(s.files.includes('GET /student-history.html'));
    clean(b); await s.stop(); await assert.rejects(b.page.goto(`${PAGE}/student-history.html`), /ERR_CONNECTION_REFUSED/); await b.context.close();
  },

  // A database without migration 020: the new page works as before, with a clear message. And the older page on the new database.
  async older(dir) {
    for (const [name, options] of [['old database', { without020: true }], ['old page', { pages: process.env.BEFORE_PAGES }]]) {
      const s = await servers(options); const b = await chrome(path.join(dir, name.replace(' ', '-')));
      for (const [n, code] of ['ALLOFF', 'CHOFF'].entries()) {
        await b.lobby(); if (!n) await b.signInForm(STUDENTS.A, s); await b.join(code); await b.page.waitForSelector('#start-otp-overlay:not(.hidden)');
        if (name === 'old database') await b.text('Your school cannot start quizzes without internet yet. Keep the Wi-Fi on'); if (!n && name === 'old database') await b.shot('old-database');
        assert.equal(await b.page.getByText('Ready for offline').count(), 0);
        await b.startOtp('0000'); await b.text('Invalid Start OTP.'); await b.startOtp(START); await b.page.waitForSelector('#quiz-area:not(.hidden)');
        await b.page.locator('#options-container button', { hasText: /\b4\s*$/ }).click();
        for (let i = 1; i < QUIZZES[code].questions.length; i++) await b.page.click('#next-btn'); await b.page.click('#next-btn');
        await b.submitOtp('0000'); await b.text('Invalid Submit OTP.'); await b.submitOtp(SUBMIT); await b.page.waitForURL(n ? /student-history/ : /result\.html/);
      }
      assert.equal((await s.row('select score from public.student_results')).score, 1); assert.equal(await b.workers(), 0);
      assert.equal(await b.page.evaluate(async () => (await indexedDB.databases()).length), 0); assert.deepEqual(b.errors, []); await b.context.close(); await s.stop(); await s.db.close();
    }
  },

  // What an ordinary quiz does: every request and every screen. Runs with the pages before and after, and is compared.
  async normal(dir) {
    const s = await servers({ pages: process.env.PAGES || ROOT }); const b = await chrome(dir); const out = { screens: [], outside: [] };
    const see = async (name) => { await sleep(500); /* the page fills the table box after 300 ms */ out.screens.push([name, await b.page.evaluate(() => [...document.querySelectorAll('body *')].filter((x) => x.checkVisibility() && ![...x.children].length && !['SCRIPT', 'svg', 'path'].includes(x.tagName))
      .map((x) => `${x.tagName}#${x.id}.${x.getAttribute('class') || ''}|${x.value ?? ''}|${x.textContent.trim()}`.replace(/\d\d:\d\d/g, 'TIME').replace(/\d+\/\d+\/\d+, [\d:]+ [AP]M/g, 'TIME')))]); };
    // The database draws the paper: both runs get the same one, so that the screens can be compared.
    await s.db.exec(`create function public.test_paper() returns trigger language plpgsql as $$ begin new.paper := 0; return new; end $$;
      create trigger test_paper before insert on public.choice_attempts for each row execute function public.test_paper()`);
    await b.lobby(); await see('lobby'); await b.signInForm(STUDENTS.A, s);
    for (const code of ['ONLINE', 'CHONLINE']) {
      if (code !== 'ONLINE') await b.lobby();
      await b.join(code); await b.page.waitForSelector('#quiz-area:not(.hidden)'); await b.page.evaluate(() => { document.getElementById('choice-assigned-paper').textContent = 'PAPER'; });
      const count = QUIZZES[code].questions.length;
      for (let n = 1; n <= count; n++) {
        await see(`${code} ${n}`);
        const choice = b.page.locator('#options-container button', { hasText: /\b4\s*$/ }); if (n === 1) await choice.click();
        for (const field of await b.page.locator('#quiz-area input[type=text]:visible, #quiz-area textarea:visible').all()) await field.fill('Paris');
        if (n === 3) { await b.page.click('#prev-btn'); await see('back'); await b.page.click('#next-btn'); await see('again'); }
        await b.page.click('#next-btn');
      }
      await b.page.waitForURL(code === 'ONLINE' ? /result\.html/ : /student-history/); await b.page.waitForLoadState('networkidle'); await see(`${code} end`);
    }
    // 90 seconds after the deadline is the end: 80 is fine, 91 is not.
    await b.lobby(); await b.join('ENDED'); await b.page.waitForSelector('#quiz-area:not(.hidden)'); await b.page.click('#next-btn');
    await s.db.query("update student_sso_private.levelup_attempts set deadline=now()-interval '91 seconds'"); await b.page.click('#next-btn'); await b.text('The submission window has ended.'); await see('too late');
    await b.page.reload(); await b.text('Your timer has ended'); await see('ended');
    await s.db.query("update student_sso_private.levelup_attempts set deadline=now()-interval '80 seconds'"); await b.page.reload(); await b.page.waitForURL(/result\.html/);
    await b.page.waitForLoadState('networkidle'); await sleep(500);
    out.calls = s.calls; out.files = s.files; out.outside = [...new Set(b.outside)].sort(); out.errors = b.errors; out.workers = await b.workers();
    out.databases = await b.page.evaluate(async () => (await indexedDB.databases()).length);
    out.storage = await b.page.evaluate(() => Object.keys(localStorage).sort());
    fs.writeFileSync(process.env.OUT, JSON.stringify(out)); await b.context.close(); await s.stop();
  },

  // The teacher's pages: a small line under the date of an offline result, and nothing for other rows or older databases.
  async teacher(dir) {
    const s = await servers(); const b = await chrome(dir); const school = 'https://mockschool.supabase.co';
    const at = (time) => `2027-01-02T${time}:00`; let rows; let times;
    const quiz = { id: QUIZZES.ALLOFF.id, title: 'Offline quiz', access_code: 'ALLOFF', question_count: 2, duration_minutes: 30, teacher_id: TEACHER, created_at: at('08:00'), offline_mode: true };
    const choice = { ...quiz, id: QUIZZES.CHOFF.id, title: 'Choice quiz', access_code: 'CHOFF', choice_set_count: 2 };
    const attempt = { id: id('3', 1), student_name: 'Synthetic A', paper: 0, attempted: 0, answers: [], grade: 0, bonus: 0 };
    const asked = [];
    await b.context.route(`${school}/**`, (route) => {
      const url = new URL(route.request().url()); const name = url.pathname.split('/').pop(); const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
      asked.push(name);
      if (name === 'user') return route.fulfill({ headers, json: { id: TEACHER, email: 't@example.test' } });
      if (name === 'choice_teacher_action') return route.fulfill({ headers, json: { released_at: null, start_otp: START, submit_otp: SUBMIT, attempts: [attempt] } });
      if (name === 'choice_offline_times') return times ? route.fulfill({ headers, json: times }) : route.fulfill({ status: 404, headers, json: { code: 'PGRST202', message: 'x' } });
      const list = { quizzes: [quiz, choice], student_results: rows, profiles: [{ id: TEACHER, full_name: 'T', email: 't@example.test' }] }[name] || [];
      return route.fulfill({ headers, json: (route.request().headers().accept || '').includes('vnd.pgrst.object') ? list[0] ?? null : list });
    });
    await b.context.addInitScript(([url, user]) => {
      localStorage.setItem('SUPABASE_URL', url); localStorage.setItem('SUPABASE_ANON_KEY', 'mock');
      localStorage.setItem('sb-mockschool-auth-token', JSON.stringify({ access_token: 'x.y.z', refresh_token: 'r', token_type: 'bearer', expires_in: 9999999, expires_at: Math.floor(Date.now() / 1000) + 9999999, user: { id: user, email: 't@example.test', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} } }));
    }, [school, TEACHER]);
    const result = (n, extra) => ({ id: id('4', n), quiz_id: quiz.id, student_name: `Student ${n}`, score: 1, total_questions: 2, response_snapshot: [], completed_at: at('11:05'), quizzes: quiz, source: 'online', ...extra });
    const notes = () => b.page.locator('[data-offline-note]').allInnerTexts();
    const open = async (dashboard) => {
      await b.page.goto(`${PAGE}/${dashboard ? 'dashboard' : 'reports'}.html`); await b.text(dashboard ? 'Choice quiz' : 'Student 1');
      if (dashboard) await b.page.evaluate((z) => window.openAnalytics(z.id), quiz);
      if (dashboard) await b.text('Student 1');
    };
    rows = [result(1, { started_at: at('10:00'), finished_at: at('10:30'), uploaded_at: at('11:05'), late_minutes: 35 }), result(2, { started_at: at('10:00'), finished_at: at('10:20'), uploaded_at: at('10:31'), late_minutes: 0 }),
      result(3, { started_at: null, finished_at: null, uploaded_at: at('11:05'), late_minutes: null }), result(4, { started_at: null, finished_at: null, uploaded_at: null, late_minutes: null })];
    const expected = ['Offline · 02/01 10:00–10:30 · uploaded 11:05 (35 min late)', 'Offline · 02/01 10:00–10:20 · uploaded 10:31', "Offline · uploaded 02/01 11:05 · the PC's times are not known"];
    for (const dashboard of [false, true]) { await open(dashboard); assert.deepEqual(await notes(), expected); await b.shot(dashboard ? 'teacher-dashboard' : 'teacher-reports'); }
    times = [{ attempt_id: attempt.id, started_at: at('10:00'), finished_at: at('10:30'), uploaded_at: '2027-01-04T09:00:00', late_minutes: 2790 }];
    const openChoice = async () => { await b.page.evaluate(async (z) => { const box = document.createElement('div'); box.id = 'box'; document.body.replaceChildren(box); await window.openChoiceAnalytics(box, z.id, z.title); document.querySelector('#box details').open = true; }, choice); return b.page.innerText('#box'); };
    assert.match(await openChoice(), /Offline · 02\/01 10:00–10:30 · uploaded 04\/01 09:00 \(2 days late\)/); await b.shot('teacher-choice');
    // A database without the new columns and function.
    rows = [result(1, {})]; times = null;
    for (const dashboard of [false, true]) { await open(dashboard); assert.deepEqual(await notes(), []); }
    assert.doesNotMatch(await openChoice(), /uploaded/); assert.match(await b.page.innerText('#box'), /Synthetic A · Paper 1/); assert.deepEqual(b.errors, []); await b.context.close(); await s.stop();
  },
};

// ---------- Running ----------
function compare(before, after) {
  const same = (name, pick = (x) => x[name]) => assert.deepEqual(pick(after), pick(before), `${name} changed for an ordinary quiz`);
  for (const [n, [name, screen]] of before.screens.entries()) assert.deepEqual(after.screens[n], [name, screen], `screen: ${name}`);
  // Reads of the page's start run at the same time, so only what the quiz itself does has a fixed order.
  same('calls', (x) => x.calls.map((call) => JSON.stringify(call)).sort()); same('calls in order', (x) => x.calls.filter(([, action]) => ['open', 'start', 'submit'].includes(action))); same('files', (x) => [...x.files].sort()); same('outside'); same('errors'); same('storage');
  assert.ok(before.calls.length > 20 && before.screens.length > 20);
  assert.equal(after.workers, 0); assert.equal(after.databases, 0); assert.equal(after.calls.some(([, action]) => action === 'prepare'), false);
}
(async () => {
  if (args[0] === '--part') { await parts[args[1]](args[2]); process.exit(0); }
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'offline-quiz-'));
  const stop = []; process.on('SIGINT', () => { stop.forEach((child) => child.kill()); process.exit(1); });
  try {
    const old = path.join(dir, 'before'); fs.mkdirSync(old);
    execFileSync('bash', ['-c', 'git -C "$1" archive "$2" -- "*.html" "*.js" css js public | tar -x -C "$3"', '-', ROOT, BEFORE, old]);
    const run = (part, env = {}, label = part) => new Promise((resolve) => {
      const profile = path.join(dir, label.replace(/\W+/g, '-')); fs.mkdirSync(profile); const from = Date.now(); let log = '';
      const child = spawn('bwrap', ['--dev-bind', '/', '/', '--unshare-net', '--die-with-parent', process.execPath, __filename, '--part', part, profile], { env: { ...process.env, BEFORE_PAGES: old, ...env } });
      stop.push(child); for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { log += data; });
      child.on('close', (code) => { console.log(`${code ? 'FAIL' : 'PASS'} ${label} (${Math.round((Date.now() - from) / 1000)} s)${code ? `\n${log}` : ''}`); resolve(!code); });
    });
    const wanted = args.length ? args : Object.keys(parts); const jobs = wanted.filter((part) => part !== 'normal').map((part) => () => run(part));
    const out = (name) => path.join(dir, `${name}.json`);
    if (wanted.includes('normal')) jobs.push(async () => {
      const done = await Promise.all([run('normal', { OUT: out('old'), PAGES: old }, 'normal quiz, pages before'), run('normal', { OUT: out('new') }, 'normal quiz, pages after')]);
      if (done.includes(false)) return false;
      try { compare(JSON.parse(fs.readFileSync(out('old'))), JSON.parse(fs.readFileSync(out('new')))); console.log('PASS an ordinary quiz: same requests, same screens, no service worker'); return true; }
      catch (err) { console.log(`FAIL an ordinary quiz changed: ${err.message.slice(0, 3000)}`); return false; }
    });
    const results = []; const next = async () => { for (let job = jobs.shift(); job; job = jobs.shift()) results.push(await job()); };
    await Promise.all([next(), next(), next()]); // a few at a time
    if (results.includes(false)) process.exitCode = 1;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
})().catch((err) => { console.error(err); process.exit(1); });
