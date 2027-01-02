// Opens the quiz page (and the lobby) without internet. Only a PC where a student joined an offline quiz gets this file:
// js/quiz-offline.js registers it and fills the cache. With internet the newest files are used; the saved copy is only for
// when the internet does not answer. The sign-in server, Supabase and every other page are never touched.
const CACHE = 'levelup-offline-v1'; // the same name as in js/quiz-offline.js
const ROOT = new URL('./', self.location).pathname;
const QUIZ = [`${ROOT}quiz`, `${ROOT}quiz.html`]; // GitHub Pages serves both
const LOBBY = [ROOT, `${ROOT}index`, `${ROOT}index.html`];
const openedFromCopy = new Set(); // these pages take all their files from the copy too, so versions never mix

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.headers.has('x-offline-copy')) return; // a new copy is being saved: only real answers of the internet
  if (request.mode === 'navigate') {
    // The Wi-Fi can be on while the internet is not: do not wait long for the quiz page.
    if (QUIZ.includes(url.pathname)) event.respondWith(page(event, 'quiz.html', 4000));
    else if (LOBBY.includes(url.pathname)) event.respondWith(page(event, 'index.html'));
  } else if (/\.(js|css)$/.test(url.pathname)) event.respondWith(file(event));
});

const copyOf = async request => (await caches.open(CACHE)).match(request, { ignoreSearch: true, ignoreVary: true });

async function page({ request, resultingClientId }, name, patience) {
  const copy = await copyOf(name);
  if (!copy) return fetch(request);
  let timer;
  try {
    const answers = [fetch(request)];
    if (patience) answers.push(new Promise((_, stop) => { timer = setTimeout(stop, patience); }));
    const response = await Promise.race(answers);
    if (response.ok || response.type === 'opaqueredirect') return response;
  } catch (_) { /* no internet */ } finally { clearTimeout(timer); }
  openedFromCopy.add(resultingClientId);
  return copy;
}

async function file({ request, clientId }) {
  if (openedFromCopy.has(clientId)) return (await copyOf(request)) || fetch(request);
  let response;
  try {
    response = await fetch(request);
    if (response.ok) return response;
  } catch (_) { /* no internet */ }
  const client = await self.clients.get(clientId);
  const ours = client && [...QUIZ, ...LOBBY].includes(new URL(client.url).pathname);
  return (ours && await copyOf(request)) || response || Response.error();
}
