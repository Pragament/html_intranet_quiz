// js/quiz-offline.js
// Keeps an offline quiz on this PC: the questions, the student's answers and files (IndexedDB), and the page itself
// (sw.js), for a classroom without internet. js/quiz.js loads this file only for offline quizzes, so an ordinary quiz
// never registers a service worker. No answer key and no OTP is ever stored here.
const CACHE = 'levelup-offline-v1'; // the same name as in sw.js
const DATABASE = 'levelup-offline'; // js/quiz.js and index.html look for this name before they load this file
const ROOT = new URL('../', import.meta.url);
const PAGES = ['quiz.html', 'index.html'];
const MODULES = ['js/studentSso.js', 'js/quiz-offline.js']; // loaded by other scripts, so they are not in the HTML
const MANIFEST = new URL('offline-files.json', ROOT).href; // the list of files in the copy, written last

// ---------- The page ----------
export async function pageIsSaved() {
  if (!window.caches || !(await navigator.serviceWorker?.getRegistration(ROOT))) return false;
  const cache = await caches.open(CACHE);
  const list = await cache.match(MANIFEST);
  if (!list) return false;
  for (const url of await list.json()) {
    const file = await cache.match(url);
    if (!file || !(await file.blob()).size) return false;
  }
  return true;
}

// Saves the newest page and reads every file back. Throws if anything is missing.
export async function savePage() {
  if (!('serviceWorker' in navigator) || !window.caches) throw new Error('This browser cannot open the page without internet. Use Chrome or Edge.');
  await navigator.serviceWorker.register(new URL('sw.js', ROOT));
  await Promise.race([navigator.serviceWorker.ready, new Promise((_, stop) => setTimeout(() => stop(new Error('The page could not be saved.')), 20000))]);
  const get = async (url) => {
    const response = await fetch(url, { cache: 'reload', headers: { 'x-offline-copy': '1' }, signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    // A new response: one that came through a redirect cannot open a page.
    return [url, new Response(await response.blob(), { headers: { 'Content-Type': response.headers.get('Content-Type') || '' } })];
  };
  const plain = (url) => url.origin + url.pathname;
  try {
    // First get everything, then store it, so a lost connection never leaves half of a new version.
    const pages = await Promise.all(PAGES.map((name) => get(new URL(name, ROOT).href)));
    const urls = new Set(MODULES.map((name) => new URL(name, ROOT).href));
    for (const [url, response] of pages) {
      const html = new DOMParser().parseFromString(await response.clone().text(), 'text/html');
      for (const tag of html.querySelectorAll('script[src], link[rel="stylesheet"]')) {
        const file = new URL(tag.getAttribute('src') || tag.getAttribute('href'), url);
        if (file.origin === location.origin) urls.add(plain(file));
      }
    }
    const files = [...pages, ...await Promise.all([...urls].map(get))];
    const cache = await caches.open(CACHE);
    await Promise.all(files.map(([url, response]) => cache.put(url, response)));
    await cache.put(MANIFEST, new Response(JSON.stringify(files.map(([url]) => url))));
  } catch (err) {
    console.warn('The page was not saved again:', err); // a whole copy from before is good enough
  }
  if (!await pageIsSaved()) throw new Error('The page could not be saved completely.');
}

// ---------- Quizzes, answers and files ----------
// A quiz: {id, code, admission, name, quiz, questions, paper, start_salt, start_hash, clock, answers, skipped, modes, place,
//          startedAt, usedMs, finishedAt, savedAt, otherPc}
// clock: the server's time minus the PC's time, because the clock of a classroom PC can be wrong.
// Files are in their own store, so typing an answer does not write them again.
export const quizId = (quiz, admission) => `${quiz}:${admission}`;

function database() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('quizzes', { keyPath: 'id' });
      request.result.createObjectStore('files', { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => reject(request.error || new Error('This browser does not save data for this page.'));
  });
}
// run(stores, done) works inside one transaction. Done means written to the disk.
async function transaction(mode, run) {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(['quizzes', 'files'], mode, { durability: 'strict' });
      let result;
      run({ quizzes: tx.objectStore('quizzes'), files: tx.objectStore('files') }, (value) => { result = value; });
      tx.oncomplete = () => resolve(result);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('Not saved on this PC.'));
    });
  } finally { db.close(); }
}
const read = (store, method, ...args) => transaction('readonly', (stores, done) => {
  stores[store][method](...args).onsuccess = (event) => done(event.target.result);
});
// change(old) gives the new quiz, or nothing to leave it alone.
const write = (id, change) => transaction('readwrite', ({ quizzes }, done) => {
  quizzes.get(id).onsuccess = (event) => {
    const old = event.target.result;
    const next = change(old);
    if (next) quizzes.put(next);
    done(next || old);
  };
});

export const getQuiz = (id) => read('quizzes', 'get', id);
export const filesOf = async (id) => (await read('files', 'get', id))?.files || {};

// Newest first. Answers that were not used (another PC was first) leave after a week.
export async function quizzesOnThisPc() {
  const all = await read('quizzes', 'getAll');
  const old = all.filter((record) => record.otherPc && Date.now() - record.otherPc > 7 * 86400000);
  for (const record of old) await forget(record.id);
  return all.filter((record) => !old.includes(record)).sort((a, b) => b.savedAt - a.savedAt);
}

// Saves the questions and reads them back. What the student did already stays, and so does a time that runs.
export async function saveQuiz(data) {
  await write(data.id, (old) => (old?.startedAt ? undefined
    : { answers: {}, skipped: [], modes: {}, place: null, startedAt: null, usedMs: 0, finishedAt: null, ...data, savedAt: Date.now() }));
  navigator.storage?.persist?.().catch(() => {}); // asks the browser to keep it when the disk is nearly full
  const back = await getQuiz(data.id);
  if (!back || (!back.startedAt && JSON.stringify(back.questions) !== JSON.stringify(data.questions))) throw new Error('The questions could not be saved on this PC.');
  return back;
}

// After the lock nothing changes the answers any more, also not from another tab.
export const saveWork = (id, changes) => write(id, (old) => (old && !old.finishedAt ? { ...old, ...changes } : undefined));
export const saveFiles = (id, files) => transaction('readwrite', (stores) => {
  stores.quizzes.get(id).onsuccess = (event) => { if (event.target.result && !event.target.result.finishedAt) stores.files.put({ id, files }); };
});
export const markOtherPc = (id) => write(id, (old) => old && { ...old, otherPc: Date.now() });
// The answers leave the PC only when the server has exactly these.
export const forget = (id) => transaction('readwrite', ({ quizzes, files }) => { quizzes.delete(id); files.delete(id); });

// Writes in order, always the newest state, and tries again until it worked.
export function workWriter(id, onState) {
  let waiting = null;
  let running = null;
  async function run() {
    while (waiting) {
      const changes = waiting;
      waiting = null;
      try {
        await saveWork(id, changes);
        if (!waiting) onState(true);
      } catch (_) {
        waiting = { ...changes, ...waiting };
        onState(false);
        await new Promise((next) => setTimeout(next, 2000));
      }
    }
    running = null;
  }
  return (changes) => { waiting = { ...waiting, ...changes }; return running ||= run(); };
}

// ---------- OTP and time ----------
export async function startOtpFits(record, otp) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${record.start_salt}:${otp.trim()}`));
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('') === record.start_hash;
}
export const serverNow = (record) => Date.now() + (record.clock || 0);
export const limitMs = (record) => record.quiz.duration_minutes * 60000;
// Time used so far. Setting the PC's clock back wins nothing, and neither does sleep, when performance.now() can stop.
export function stopwatch(record) {
  const from = performance.now();
  const before = Math.max(record.usedMs, serverNow(record) - record.startedAt);
  return () => Math.min(limitMs(record), Math.max(before + performance.now() - from, serverNow(record) - record.startedAt));
}

// One tab at a time works on a quiz. False when another tab has it. A reload may need a moment until the old page is gone.
export function holdQuiz(id) {
  return new Promise((resolve) => {
    navigator.locks.request(`levelup-quiz-${id}`, { signal: AbortSignal.timeout(2000) }, () => { resolve(true); return new Promise(() => {}); })
      .catch(() => resolve(false));
  });
}

// ---------- Questions without other sites ----------
const NOTES = {
  CODE: 'The code editor needs internet. Write your code in the box; it is saved on this PC.',
  HTML: 'The code editor needs internet. Write your code in the box; it is saved on this PC.',
  EXCEL: 'The table editor needs internet. Type your table in the box, one row on each line with commas between the cells, or upload an .xlsx file. Both are saved on this PC.',
  'Block Coding': 'The block activity needs internet. Write your answer or your steps in the box; it is saved on this PC.',
};
// The question without editors from other sites. They are taken out before the page shows them, so nothing is ever loaded.
export function withoutFrames(html, type, questionId) {
  const view = document.createElement('template');
  view.innerHTML = html;
  const part = (name) => view.content.querySelector(`[id="${name}-${questionId}"]`);
  const editor = part('open-excel-btn');
  editor?.closest('.bg-gradient-to-r')?.remove(); // the card that opens the table editor
  part('inline-frame-wrapper')?.remove();
  part('toggle-inline-frame-btn')?.remove();
  part('student-open-excel-btn')?.remove();
  part('inline-excel-panel')?.remove();
  view.content.querySelectorAll('iframe, #copy-editor-code, #copy-block-recipe').forEach((node) => node.remove());
  view.content.querySelectorAll('textarea').forEach((node) => { node.maxLength = 250000; }); // the server takes no longer answer
  const text = (node, value) => { if (node) node.textContent = value; };
  text(view.content.querySelector('#quiz-code-help'), 'Your answer autosaves.');
  text(view.content.querySelector('label[for="quiz-code-answer"]'), 'Your code');
  text(part('excel-file-status')?.querySelector('span.font-semibold'), '✅ Saved on this PC');
  const button = part('excel-opt-editor-btn');
  if (button) button.lastChild.textContent = ' Option B: Type the table';
  const table = part('editor-fallback-textarea');
  if (table) table.placeholder = 'Name, Marks';
  text(view.content.querySelector(`label[for="editor-fallback-textarea-${questionId}"] span`), 'Your table:');
  text(button?.closest('.sm\\:flex-row')?.querySelector('p'), 'Option A: upload a .xlsx workbook. Option B: type the table');
  if (NOTES[type]) {
    const note = document.createElement('p');
    note.className = 'rounded-xl border border-blue-100 bg-blue-50 p-3 text-sm text-blue-800';
    note.style.marginBottom = '0.75rem';
    note.dataset.offlineNote = '';
    note.textContent = NOTES[type];
    view.content.prepend(note);
  }
  return view.content;
}

// ---------- Handing in ----------
// The server takes 20 MB for a whole quiz, and a file grows by a third on the way.
export const MAX_FILE_BYTES = 14 * 1024 * 1024;
const inTime = (promise, ms) => Promise.race([promise, new Promise((_, stop) => setTimeout(() => stop(new Error('Too slow.')), ms))]);

// Puts the files in the school's storage, as an online quiz does. A file that cannot go there travels with the answers.
// The name is always the same, so sending again gives the same address.
export async function sendFiles(record, files) {
  const sent = {};
  for (const [question, list] of Object.entries(files)) {
    sent[question] = [];
    for (const [n, file] of list.entries()) {
      let url = null;
      if (String(file.dataUrl).startsWith('data:')) {
        const path = `quiz_${record.quiz.id}/${record.name}_${record.startedAt}_${question}_${n}_${file.name.replace(/[^a-zA-Z0-9.-]/g, '_')}`;
        try {
          const bucket = window.supabaseClient.storage.from('quiz-attachments');
          const blob = await (await fetch(file.dataUrl)).blob();
          const { error } = await inTime(bucket.upload(path, blob, { upsert: true, contentType: file.type }), 60000);
          if (!error) url = bucket.getPublicUrl(path).data?.publicUrl;
        } catch (err) { console.warn('The file goes with the answers:', err.message); }
      }
      sent[question].push(url ? { ...file, dataUrl: url } : file);
    }
  }
  return sent;
}

// ---------- The list in the lobby ----------
export async function showSavedQuizzes(section) {
  const records = (await quizzesOnThisPc()).filter((record) => !record.otherPc);
  section.hidden = !records.length;
  section.querySelector('[data-saved-list]').replaceChildren(...records.map((record) => {
    const row = document.createElement('p');
    row.className = 'flex flex-wrap items-center justify-between gap-2 py-2';
    const link = document.createElement('a');
    link.className = 'font-semibold text-blue-700 underline';
    link.href = `quiz.html?code=${encodeURIComponent(record.code)}`;
    link.textContent = `${record.quiz.title} – ${record.name}`;
    const state = document.createElement('span');
    state.textContent = record.finishedAt ? 'Finished, not handed in yet' : record.startedAt ? 'Started' : 'Not started';
    row.append(link, state);
    return row;
  }));
}
