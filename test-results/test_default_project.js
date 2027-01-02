// Run: node test-results/test_default_project.js
// Which Supabase project config.js uses for each page address, on a first visit and with something saved already.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'config.js'), 'utf8');
function open(hostname, saved = {}) {
  const window = {}, store = new Map(Object.entries(saved));
  const localStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  vm.runInNewContext(source, { window, location: { hostname }, localStorage });
  const used = [window.SUPABASE_URL, window.SUPABASE_ANON_KEY];
  assert.deepEqual([store.get('SUPABASE_URL'), store.get('SUPABASE_ANON_KEY')], used, `${hostname}: saved and used are the same`);
  return used;
}
const live = open('levelup.technikh.com'), dev = open('levelup.dev.technikh.com');
assert.match(live[0], /^https:\/\/kvwjpzowmqhwlehrbxwx\.supabase\.co$/);
assert.match(dev[0], /^https:\/\/vlgrrsmjezjnoimmwash\.supabase\.co$/);
assert.match(dev[1], /^sb_publishable_/, 'only a public key');
for (const host of ['pragament.github.io', 'localhost', '127.0.0.1', 'levelup-dev.technikh.com', 'dev.technikh.com.evil.example']) {
  assert.deepEqual(open(host), live, `${host} is as before`);
}
const saved = ([SUPABASE_URL, SUPABASE_ANON_KEY], more = {}) => ({ SUPABASE_URL, SUPABASE_ANON_KEY, ...more });
const school = ['https://another-school.supabase.co', 'its-key'];
assert.deepEqual(open('levelup.dev.technikh.com', saved(live)), dev, 'the old default on the dev site is replaced');
assert.deepEqual(open('levelup.dev.technikh.com', saved(school, { SUPABASE_CONFIG_PIN: '1' })), school, 'a chosen school stays');
assert.deepEqual(open('levelup.dev.technikh.com', saved(live, { SUPABASE_CONFIG_PIN: '1' })), live, 'also when a PIN chose the live project');
assert.deepEqual(open('levelup.technikh.com', saved(live)), live);
assert.deepEqual(open('levelup.technikh.com', saved(school)), school);
console.log('PASS: the dev site starts with the dev project, every other address and every chosen school stays as before');
