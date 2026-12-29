// test-results/test_question_activity_link.js
// Optional activity link on questions, with mocked Supabase rows (made-up people and questions; no network):
//  1. The helper accepts https addresses only.
//  2. CSV import and the manual form save activity_url; old CSVs do not send it; a database without the column and a
//     bad link give a clear message.
//  3. The question bank and the report show the link, and neither shows an unsafe one.
// Needs Playwright: NODE_PATH=<folder with node_modules/playwright> node test-results/test_question_activity_link.js
// Optional: SHOTS=<folder> saves screenshots; CHROME=<path> picks the browser binary.
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const I = require('../js/question-import.js');
const R = require('../js/report-core.js');

const ROOT = path.resolve(__dirname, '..');
const MOCK = 'https://mockschool.supabase.co';
const TEACHER = { id: '11111111-1111-4111-8111-111111111111', email: 'teacher@example.test' };
const QUIZ_ID = '22222222-2222-4222-8222-222222222222';
const RESULT_ID = '33333333-3333-4333-8333-333333333333';

const LINK = 'https://edulabs.technikh.com/activities/7/mathematics/integers/integers-number-line/index.html?a=1&b=2';
const links = [LINK, null, 'javascript:alert(1)'];
const bank = links.map((activity_url, i) => ({ id: `q${i + 1}`, teacher_id: TEACHER.id, type: 'MCQ', syllabus_tag: 'Maths', question_text: `Question ${i + 1}`,
  option_a: 'a', option_b: 'b', option_c: 'c', option_d: 'd', correct_option: 'A', activity_url, created_at: '2026-12-21T10:00:00Z' }));
const quiz = { id: QUIZ_ID, title: 'Activity links (made up)', teacher_id: TEACHER.id, access_code: 'MOCKAL', question_count: 3 };
const result = {
  id: RESULT_ID, quiz_id: QUIZ_ID, student_name: 'Test Student (made up)', admission_number: 'MOCK-0001', score: 0, total_questions: 3,
  completed_at: '2026-12-21T10:00:00Z', quizzes: quiz,
  response_snapshot: bank.map((q, i) => ({ quiz_id: QUIZ_ID, question_bank_id: q.id, question_text: q.question_text, student_answer: 'B', question_type: 'MCQ', question_order: i + 1 })),
};

const inserts = [];
let failNextInsertWith = null;

function respond(route, body, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
}

async function mockSupabase(route) {
  const req = route.request();
  const url = new URL(req.url());
  if (req.method() === 'OPTIONS') {
    return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
  }
  if (url.pathname.startsWith('/auth/v1/user')) return respond(route, TEACHER);
  const table = url.pathname.replace('/rest/v1/', '');
  if (table === 'question_bank' && req.method() === 'POST') {
    const body = JSON.parse(req.postData() || '[]');
    if (failNextInsertWith) {
      const err = failNextInsertWith; failNextInsertWith = null;
      return respond(route, err, 400);
    }
    inserts.push(body);
    return route.fulfill({ status: 201, headers: { 'access-control-allow-origin': '*' }, body: '' });
  }
  const single = (req.headers().accept || '').includes('vnd.pgrst.object');
  let rows = [];
  if (table === 'quizzes') rows = [quiz];
  else if (table === 'quiz_questions') rows = bank.map((b, i) => ({ id: i + 1, quiz_id: QUIZ_ID, question_bank: b }));
  else if (table === 'question_bank') rows = bank;
  else if (table === 'student_results') rows = [result];
  return respond(route, single ? (rows[0] ?? null) : rows);
}

function serve() {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
  const server = http.createServer((req, res) => {
    const file = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

let pass = 0;
let fail = 0;
function check(condition, message) {
  console.log(`${condition ? 'PASS' : 'FAIL'} ${message}`);
  if (condition) pass++; else fail++;
}

async function newContext(browser, viewport) {
  const context = await browser.newContext({ viewport, acceptDownloads: true });
  await context.route(`${MOCK}/**`, mockSupabase);
  await context.route(/^https?:\/\/(?!localhost)/, (route) => (route.request().url().startsWith(MOCK) ? route.fallback() : route.abort()));
  await context.route('http://localhost:3001/**', (route) => route.abort());
  const now = Math.floor(Date.now() / 1000);
  const session = {
    access_token: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJtb2NrIn0.mock', token_type: 'bearer', expires_in: 3600,
    expires_at: now + 3600, refresh_token: 'mock-refresh', user: { ...TEACHER, aud: 'authenticated', role: 'authenticated' },
  };
  await context.addInitScript(([url, s]) => {
    localStorage.setItem('SUPABASE_URL', url);
    localStorage.setItem('SUPABASE_ANON_KEY', 'mock-anon-key');
    localStorage.setItem('sb-mockschool-auth-token', JSON.stringify(s));
  }, [MOCK, session]);
  return context;
}

(async () => {
  check(I.activityUrl(` ${LINK} `) === LINK && R.buildItems(result, new Map(bank.map((q) => [q.id, q])))[0].activityUrl === LINK, 'An https link is kept');
  check(['', null, 'http://example.test', 'javascript:alert(1)', 'edulabs', 'https://a b'].every((v) => I.activityUrl(v) === null), 'Blank, http, javascript: and plain text are refused');

  const server = await serve();
  const base = `http://localhost:${server.address().port}`;
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}) });
  const shots = process.env.SHOTS;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const errors = [];
  const context = await newContext(browser, { width: 1280, height: 900 });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  const dialogs = [];
  page.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });

  // Report
  await page.goto(`${base}/report.html?result=${RESULT_ID}`);
  await page.waitForSelector('#report-questions article', { timeout: 15000 });
  const inReport = page.locator('#report-questions [data-activity-link]');
  check(await inReport.count() === 1 && await inReport.getAttribute('href') === LINK, 'Report: one link, on the question that has a safe one');
  check(await inReport.getAttribute('target') === '_blank' && (await inReport.getAttribute('rel')).includes('noopener'), 'Report: the link opens in a new tab');
  if (shots) await page.locator('#report-questions article').first().screenshot({ path: path.join(shots, 'report-link.png') });

  // Question bank
  await page.goto(`${base}/questions.html`);
  await page.waitForSelector('#questions-list [data-activity-link]', { timeout: 15000 });
  const inBank = page.locator('#questions-list [data-activity-link]');
  check(await inBank.count() === 1 && await inBank.getAttribute('href') === LINK, 'Question bank: one link, and none for the unsafe one');
  if (shots) await page.screenshot({ path: path.join(shots, 'bank-link.png') });

  async function openForm() {
    if (await page.locator('#add-form-panel').evaluate((el) => el.classList.contains('hidden'))) await page.click('#toggle-add-form');
  }
  async function importCsv(text) {
    await openForm();
    if (!(await page.locator('#csvPasteInput').isVisible())) await page.click('#toggle-mode-paste');
    await page.fill('#csvPasteInput', text);
    await page.click('#import-csv-btn');
    await page.waitForFunction(() => !document.getElementById('import-csv-btn').disabled, null, { timeout: 10000 });
    await page.waitForTimeout(300);
  }
  const HEAD = 'type,question,option1,option2,option3,option4,correct_option,subject';
  await importCsv(`${HEAD}, Activity_URL \nMCQ,One,a,b,c,d,A,Maths,${LINK}\nMCQ,Two,a,b,c,d,A,Maths,\n`);
  check(inserts[0]?.length === 2 && inserts[0][0].activity_url === LINK && inserts[0][1].activity_url === null, 'CSV: the link is saved, a blank one is null');
  await importCsv(`${HEAD}\nMCQ,Old,a,b,c,d,A,Maths\n`);
  check(inserts[1]?.length === 1 && !('activity_url' in inserts[1][0]), 'Old CSV: the insert does not name activity_url');
  dialogs.length = 0;
  await importCsv(`${HEAD},activity_url\nMCQ,Bad,a,b,c,d,A,Maths,edulabs page\n`);
  check(inserts.length === 2 && dialogs.some((m) => m.includes('Row 2: activity_url')), 'CSV: a bad link names its row and saves nothing');
  const missing = { code: 'PGRST204', message: "Could not find the 'activity_url' column of 'question_bank' in the schema cache", details: null, hint: null };
  dialogs.length = 0;
  failNextInsertWith = missing;
  await importCsv(`${HEAD},activity_url\nMCQ,New,a,b,c,d,A,Maths,${LINK}\n`);
  check(inserts.length === 2 && dialogs.some((m) => m.includes('supabase_question_activity.sql')), 'Missing column: the message names the SQL file');

  // Manual form
  async function fillForm(link) {
    await openForm();
    await page.fill('#syllabus-tag', 'Maths');
    await page.fill('#question-text', 'Typed by hand');
    for (const o of ['a', 'b', 'c', 'd']) await page.fill(`#option-${o}`, o);
    await page.fill('#activity-url', link);
    await page.click('#submit-question-btn');
    await page.waitForTimeout(400);
  }
  await fillForm('http://example.test/x');
  check(inserts.length === 2, 'Form: an http link is refused');
  await fillForm(LINK);
  check(inserts[2]?.activity_url === LINK, 'Form: the link is saved');
  await fillForm('');
  check(inserts[3] && !('activity_url' in inserts[3]), 'Form: without a link the insert does not name activity_url');

  check(errors.length === 0, `No page errors ${errors.join(' | ')}`);
  await browser.close();
  server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
