// js/question-filter.js
// Subject > Chapter > Topic > Subtopic filter for the quiz builder. No DOM and no Supabase here, so Node tests can load it.
(function (root) {
  const LEVELS = ['syllabus_tag', 'chapter', 'topic', 'subtopic'];

  function valueOf(question, level) {
    return String(question?.[level] ?? '').replace(/\s+/g, ' ').trim();
  }

  // selected: { syllabus_tag, chapter, topic, subtopic }. A missing or empty level means "all".
  function matches(question, selected) {
    return LEVELS.every((level) => !selected?.[level] || valueOf(question, level) === selected[level]);
  }

  // Sorted values to offer at one level: only those left by the levels above it.
  function optionsFor(questions, selected, level) {
    const above = Object.fromEntries(LEVELS.slice(0, LEVELS.indexOf(level)).map((name) => [name, selected?.[name]]));
    return [...new Set((questions || []).filter((q) => matches(q, above)).map((q) => valueOf(q, level)).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }

  // Drops a choice that the levels above it no longer offer, for example the chapter after another subject is picked.
  function keepValid(questions, selected) {
    const kept = {};
    LEVELS.forEach((level) => {
      const value = selected?.[level] || '';
      kept[level] = value && optionsFor(questions, kept, level).includes(value) ? value : '';
    });
    return kept;
  }

  const api = { LEVELS, valueOf, matches, optionsFor, keepValid };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.QuestionFilter = api;
})(typeof window !== 'undefined' ? window : globalThis);
