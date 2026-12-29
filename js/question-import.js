// js/question-import.js
// Optional finer question tags (Chapter / Topic / Subtopic) and the optional activity link, for the CSV importer and
// the question list.
// The subject stays in syllabus_tag. No DOM and no Supabase here, so Node tests can load it.
(function (root) {
  const QUESTION_TAGS = ['chapter', 'topic', 'subtopic'];

  // Trimmed; blank or missing becomes null.
  function tagValue(row, name) {
    const value = String(row?.[name] ?? '').replace(/\s+/g, ' ').trim();
    return value === '' ? null : value;
  }

  // One object per CSV row with chapter/topic/subtopic. When no row fills any of them (an old CSV, or a new CSV
  // left blank), every object is empty, so the insert does not name the columns and still works on a database
  // that does not have them yet.
  function tagFields(rows) {
    const any = (rows || []).some((row) => QUESTION_TAGS.some((name) => tagValue(row, name) !== null));
    return (rows || []).map((row) => (any ? Object.fromEntries(QUESTION_TAGS.map((name) => [name, tagValue(row, name)])) : {}));
  }

  // Chips for the question list: whichever of Chapter / Topic / Subtopic the question has, in that order.
  function tagChips(question) {
    return QUESTION_TAGS
      .map((name) => ({ label: name[0].toUpperCase() + name.slice(1), name, value: tagValue(question, name) }))
      .filter((chip) => chip.value !== null);
  }

  // PostgREST error when the database has no such column (supabase_question_tags.sql / migration 012 not run).
  function missingTagColumns(err) {
    const text = `${err?.code || ''} ${err?.message || ''}`;
    return /PGRST204|column/i.test(text) && QUESTION_TAGS.some((name) => new RegExp(`'${name}'|"${name}"|\\b${name}\\b`).test(err?.message || ''));
  }

  // The activity link as a clean https address, or null for anything else (blank, http, javascript:, plain text).
  function activityUrl(value) {
    const text = String(value ?? '').trim();
    if (!/^https:\/\/\S+$/i.test(text)) return null;
    try { return new URL(text).href; } catch { return null; }
  }

  // Like tagFields: the insert names activity_url only when some row fills it.
  function activityFields(rows) {
    const any = (rows || []).some((row) => tagValue(row, 'activity_url') !== null);
    return (rows || []).map((row) => (any ? { activity_url: activityUrl(row.activity_url) } : {}));
  }

  // PostgREST error when the database has no activity_url column (supabase_question_activity.sql not run).
  function missingActivityColumn(err) {
    return /PGRST204|column/i.test(`${err?.code || ''} ${err?.message || ''}`) && /\bactivity_url\b/.test(err?.message || '');
  }

  const api = { QUESTION_TAGS, tagValue, tagFields, tagChips, missingTagColumns, activityUrl, activityFields, missingActivityColumn };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.QuestionImport = api;
})(typeof window !== 'undefined' ? window : globalThis);
