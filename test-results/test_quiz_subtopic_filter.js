// test-results/test_quiz_subtopic_filter.js
// Quiz builder filter by Subject > Chapter > Topic > Subtopic, with mocked Supabase rows (made-up questions; no network):
//  1. Each dropdown offers only what the ones before it leave, and "Select All Filtered" picks just those questions.
//  2. Ticked questions stay ticked when the filter changes, and the saved quiz holds exactly them.
//  3. A bank with subjects only shows the subject dropdown alone, as before.
// Needs Playwright: NODE_PATH=<folder with node_modules/playwright> node test-results/test_quiz_subtopic_filter.js
// Optional: SHOTS=<folder> saves screenshots; CHROME=<path> picks the browser binary.
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const F = require('../js/question-filter.js');

const ROOT = path.resolve(__dirname, '..');
const MOCK = 'https://mockschool.supabase.co';
const TEACHER = { id: '11111111-1111-4111-8111-111111111111', email: 'teacher@example.test' };
const plan = [
  ['Maths', 'Integers', 'Operations', 'Product of two integers'],
  ['Maths', 'Integers', 'Operations', 'Product of two integers'],
  ['Maths', 'Integers', 'Number line', 'Ordering integers'],
  ['Maths', 'Data Handling', 'Median and mode', 'Mode of given data'],
  ['Physics', 'Friction', 'Fluid friction', 'Drag & "lift"'],
  ['Biology', null, null, null],
];
const tagged = plan.map(([subject, chapter, topic, subtopic], i) => ({
  id: `q${i + 1}`, teacher_id: TEACHER.id, type: 'MCQ', syllabus_tag: subject, chapter, topic, subtopic, question_text: `Question ${i + 1}`,
  option_a: 'a', option_b: 'b', option_c: 'c', option_d: 'd', correct_option: 'A',
}));
// A database from before the chapter, topic and subtopic columns.
const old = tagged.map(({ chapter, topic, subtopic, ...rest }) => rest);
let bank = tagged;
const saved = { quizzes: [], links: [] };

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
  if (req.method() === 'POST' && table === 'quizzes') {
    saved.quizzes.push(JSON.parse(req.postData()));
    return respond(route, { id: 'new-quiz', ...saved.quizzes.at(-1) }, 201);
  }
  if (req.method() === 'POST' && table === 'quiz_questions') {
    saved.links.push(...JSON.parse(req.postData()));
    return route.fulfill({ status: 201, headers: { 'access-control-allow-origin': '*' }, body: '' });
  }
  return respond(route, table === 'question_bank' ? bank : []);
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
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

(async () => {
  // Helper on its own
  check(same(F.optionsFor(tagged, {}, 'syllabus_tag'), ['Biology', 'Maths', 'Physics']), 'Subjects are sorted and unique');
  check(same(F.optionsFor(tagged, { syllabus_tag: 'Maths' }, 'chapter'), ['Data Handling', 'Integers']), 'Chapters come from the picked subject only');
  check(same(F.keepValid(tagged, { syllabus_tag: 'Physics', chapter: 'Integers', topic: 'Operations' }), { syllabus_tag: 'Physics', chapter: '', topic: '', subtopic: '' }), 'Another subject clears the old chapter and topic');
  check(F.matches({ syllabus_tag: ' Maths ' }, { syllabus_tag: 'Maths' }) && !F.matches(old[0], { chapter: 'Integers' }), 'Spaces are ignored; an untagged question does not match a chapter');

  const server = await serve();
  const base = `http://localhost:${server.address().port}`;
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}) });
  const shots = process.env.SHOTS;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const errors = [];

  async function open(viewport) {
    const context = await browser.newContext({ viewport });
    await context.route(`${MOCK}/**`, mockSupabase);
    await context.route(/^https?:\/\/(?!localhost)/, (route) => (route.request().url().startsWith(MOCK) ? route.fallback() : route.abort()));
    await context.route('http://localhost:3001/**', (route) => route.abort());
    const session = {
      access_token: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJtb2NrIn0.mock', token_type: 'bearer', expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'mock-refresh', user: { ...TEACHER, aud: 'authenticated', role: 'authenticated' },
    };
    await context.addInitScript(([url, s]) => {
      localStorage.setItem('SUPABASE_URL', url);
      localStorage.setItem('SUPABASE_ANON_KEY', 'mock-anon-key');
      localStorage.setItem('sb-mockschool-auth-token', JSON.stringify(s));
    }, [MOCK, session]);
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${base}/create.html`);
    await page.waitForSelector('[data-question-scroll]', { timeout: 15000 });
    return page;
  }
  const options = (page, id) => page.locator(`#${id} option`).allInnerTexts();
  const shown = (page) => page.locator('[data-question-scroll] p.formatted-content').allInnerTexts();

  // Tagged bank
  let page = await open({ width: 1280, height: 900 });
  check((await shown(page)).length === 6, 'No filter: all 6 questions');
  await page.selectOption('#tag-selector', 'Maths');
  check(same(await options(page, 'chapter-selector'), ['All Chapters', 'Data Handling', 'Integers']), 'Maths offers its own chapters');
  await page.selectOption('#chapter-selector', 'Integers');
  check(same(await options(page, 'topic-selector'), ['All Topics', 'Number line', 'Operations']), 'Integers offers its own topics');
  await page.selectOption('#subtopic-selector', 'Product of two integers');
  check(same(await shown(page), ['Question 1', 'Question 2']), 'One subtopic: its 2 questions');
  if (shots) await page.screenshot({ path: path.join(shots, 'builder-1280.png') });
  await page.getByRole('button', { name: 'Select All Filtered (2)' }).click();
  check(await page.locator('#selected-count-badge').innerText() === '2', 'Select All Filtered ticks the 2 questions');
  await page.selectOption('#tag-selector', 'Physics');
  check(await page.locator('#chapter-selector').inputValue() === '' && same(await shown(page), ['Question 5']), 'Another subject clears the chapter and subtopic');
  await page.selectOption('#subtopic-selector', 'Drag & "lift"');
  check(same(await shown(page), ['Question 5']), 'A subtopic with & and quotes works');
  await page.selectOption('#tag-selector', 'Biology');
  check(same(await shown(page), ['Question 6']) && !(await page.locator('#chapter-selector').isVisible()), 'A subject without chapters hides the finer dropdowns');
  await page.fill('#quiz-title', 'Integers practice');
  await page.click('#submit-quiz-btn');
  await page.waitForURL('**/dashboard.html', { timeout: 10000 });
  check(saved.quizzes.length === 1 && same(saved.links.map((l) => l.question_bank_id), ['q1', 'q2']), 'The saved quiz holds only the 2 ticked questions');
  await page.context().close();

  // Phone width
  page = await open({ width: 390, height: 844 });
  await page.selectOption('#tag-selector', 'Maths');
  const wide = await page.evaluate(() => [...document.querySelectorAll('main *')].filter((e) => e.getBoundingClientRect().right > document.documentElement.clientWidth + 0.5).length);
  check(wide === 0, `The filters fit 390 px (${wide} wider elements)`);
  if (shots) await page.screenshot({ path: path.join(shots, 'builder-390.png'), fullPage: true });
  await page.context().close();

  // Bank with subjects only
  bank = old;
  page = await open({ width: 1280, height: 900 });
  const visible = await Promise.all(['tag', 'chapter', 'topic', 'subtopic'].map((n) => page.locator(`#${n}-selector`).isVisible()));
  check(same(visible, [true, false, false, false]), 'Subjects only: just the subject dropdown');
  await page.selectOption('#tag-selector', 'Maths');
  check((await shown(page)).length === 4 && await page.locator('[data-question-tags]').count() === 0, 'Subjects only: the subject filter works as before');
  await page.context().close();

  check(errors.length === 0, `No page errors ${errors.join(' | ')}`);
  await browser.close();
  server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
