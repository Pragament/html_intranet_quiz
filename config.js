// Supabase client configuration variables.
window.DEFAULT_SUPABASE_URL = "https://kvwjpzowmqhwlehrbxwx.supabase.co";
window.DEFAULT_SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imt2d2pwem93bXFod2xlaHJieHd4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODU5MDgxMzAsImV4cCI6MjEwMTQ4NDEzMH0.k26mTp7V8Hk6pVw1Nn2uhqZcsCUbufgs8EgiyOJ4pWo";

// The dev site (levelup.dev.technikh.com) uses the dev project, so nobody works in a real school's data by accident.
// This is a publishable key: like the one above it is meant to be public.
const LEVELUP_ON_DEV = location.hostname.endsWith('.dev.technikh.com');
const LEVELUP_LIVE_URL = window.DEFAULT_SUPABASE_URL;
if (LEVELUP_ON_DEV) {
  window.DEFAULT_SUPABASE_URL = "https://vlgrrsmjezjnoimmwash.supabase.co";
  window.DEFAULT_SUPABASE_ANON_KEY = "sb_publishable_Jyjf4_mUliZG6GUKYeqsyQ_t-FF1ilV";
}

// Teachers choose their school's project with DB Config (PIN). Keep that choice: only fall back to the
// defaults above when nothing has been chosen yet.
try {
  // Until January 2027 the dev site saved the live project on the first visit. Without a PIN nobody chose it: replace it.
  const savedByOldDefault = LEVELUP_ON_DEV && localStorage.getItem('SUPABASE_URL') === LEVELUP_LIVE_URL
    && !localStorage.getItem('SUPABASE_CONFIG_PIN');
  if (savedByOldDefault || !localStorage.getItem('SUPABASE_URL') || !localStorage.getItem('SUPABASE_ANON_KEY')) {
    localStorage.setItem('SUPABASE_URL', window.DEFAULT_SUPABASE_URL);
    localStorage.setItem('SUPABASE_ANON_KEY', window.DEFAULT_SUPABASE_ANON_KEY);
  }
} catch (e) {}
window.SUPABASE_URL = localStorage.getItem('SUPABASE_URL') || window.DEFAULT_SUPABASE_URL;
window.SUPABASE_ANON_KEY = localStorage.getItem('SUPABASE_ANON_KEY') || window.DEFAULT_SUPABASE_ANON_KEY;

// Student sign-in server (one SSO for every school; the school PIN picks the school).
// Local development: the SSO backend from expressjs_api_erp_supabase on port 3001.
// The dev site (levelup.dev.technikh.com) uses the dev servers; every other address uses the live ones.
window.LEVELUP_SSO_URL = ['localhost', '127.0.0.1'].includes(location.hostname)
  ? 'http://localhost:3001'
  : location.hostname.endsWith('.dev.technikh.com')
    ? 'https://sso.dev.technikh.com'
    : 'https://sso.technikh.com';
// HTML Studio, which hosts the editor for HTML questions (quiz-embed.html). It only talks to LevelUp origins.
window.LEVELUP_HTMLSTUDIO_ORIGIN = ['localhost', '127.0.0.1'].includes(location.hostname)
  ? 'http://localhost:5500'
  : location.hostname.endsWith('.dev.technikh.com')
    ? 'https://htmlstudio.dev.technikh.com'
    : 'https://htmlstudio.technikh.com';
