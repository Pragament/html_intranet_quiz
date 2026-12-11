const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const quiz = fs.readFileSync(path.join(root, 'js', 'quiz.js'), 'utf8');
const editorUrl = 'https://htmlstudio.technikh.com/quiz-embed.html?v=starter-preview-1';
const frames = [...quiz.matchAll(/<iframe\b[^>]*>/g)].map(([frame]) => frame);

assert.equal(frames.filter(frame => frame.includes('src="${CODESTUDIO_ORIGIN}/quiz-embed.html?v=starter-preview-1&amp;language=')).length, 1);
assert.ok(!quiz.includes('codestudio/index.html'));
assert.ok(!fs.existsSync(path.join(root, 'codestudio', 'index.html')));

function sourceBetween(start, end) {
  const from = quiz.indexOf(start);
  const to = quiz.indexOf(end, from);
  assert.ok(from >= 0 && to > from);
  return quiz.slice(from, to);
}

const renderStart = "    } else if (qType === 'CODE' || qType === 'HTML') {\n      questionTextDisplay.innerHTML";
const render = sourceBetween(renderStart.replaceAll('\n', quiz.includes('\r\n') ? '\r\n' : '\n'), "    } else if (qType === 'EXCEL') {");
const languageResolver = sourceBetween('function resolveCodeLanguage', 'function sendPostMessageToIframe');
const cases = [
  ['CODE', 'Write a page', 'html'],
  ['HTML', 'Create an HTML page with CSS and JavaScript.', 'html'],
  ['CSS', 'Style this page', 'css'],
  ['Java', 'Check whether a number is even.', 'java'],
  ['CODE', 'Write a complete Java method named isEven.', 'java'],
  ['JavaScript', 'Calculate the sum', 'javascript'],
  ['CODE', 'Write JavaScript to update an HTML heading.', 'javascript'],
  ['CODE', 'Use CSS to style the paragraph.', 'css'],
  ['CODE', 'Style the paragraph.', 'css', 'CSS Selectors']
];
for (const [type, prompt, language, syllabusTag] of cases) {
  const markup = vm.runInNewContext(
    languageResolver + 'let optionsHtml; if (false) {' + render + '} optionsHtml;',
    {
      CODESTUDIO_ORIGIN: new URL(editorUrl).origin,
      qType: type === 'HTML' ? 'HTML' : 'CODE', q: {type, question_text: prompt, syllabus_tag: syllabusTag}, questionTextDisplay: {},
      formatQuestionText: String, selectedAns: '<h1>Hello</h1>',
      extractStudentFriendlyCode: String,
      escapeHtml: value => value.replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    }
  );
  if (language === 'java') {
    assert.ok(!markup.includes('<iframe'));
    assert.ok(markup.includes('Java code to submit'));
    assert.ok(!markup.includes('copy-editor-code'));
  } else {
    assert.ok(markup.includes('src="' + editorUrl + '&amp;language=' + language + '"'));
  }
  assert.ok(markup.includes('id="quiz-code-answer"'));
  assert.ok(markup.includes('&lt;h1&gt;Hello&lt;/h1&gt;'));

  const saved = [];
  vm.runInNewContext(
    sourceBetween('function resolveQuestionType', 'function sendPostMessageToIframe') +
    sourceBetween('function saveCurrentAnswer', 'window.triggerFsSubmit') +
    'saveCurrentAnswer();',
    {
      questions: [{id: 'q1', type}],
      currentIdx: 0,
      document: {getElementById: id => id === 'quiz-code-answer' ? {value: '<h1>Hello</h1>'} : null},
      saveAnswerWithTimestamp: (...args) => saved.push(args)
    }
  );
  assert.deepEqual(saved, [['q1', '<h1>Hello</h1>', 'code']]);
}
console.log('Hosted CodeStudio iframe and answer capture passed for web modes, with direct answer capture for Java.');

const posted = [];
const frameWindow = { postMessage: (message, origin) => posted.push({ message, origin }) };
const frame = { isConnected: true, contentWindow: frameWindow };
const status = { textContent: '' };
const answer = { value: 'previous', dispatchEvent: event => assert.equal(event.type, 'input') };
let receiveMessage;
const context = vm.createContext({
  frame, answer, status, Event, clearTimeout, setTimeout,
  window: { addEventListener: (type, callback) => { receiveMessage = callback; } },
  isTrustedEditorOrigin: () => false
});
vm.runInContext(
  'const CODESTUDIO_ORIGIN = "https://htmlstudio.technikh.com"; let codeCopySequence = 0; let pendingCodeCopy;' +
  sourceBetween('function requestEditorCode', 'function saveAttachmentsToSession') +
  'requestEditorCode(frame, answer, status);',
  context
);
assert.equal(posted[0].origin, 'https://htmlstudio.technikh.com');
assert.equal(posted[0].message.type, 'LEVELUP_CODE_REQUEST');
const response = {
  origin: posted[0].origin, source: frameWindow,
  data: { type: 'LEVELUP_CODE_RESPONSE', requestId: posted[0].message.requestId, code: '<h1>Copied</h1>' }
};
receiveMessage({ ...response, origin: 'https://unrelated.example' });
receiveMessage({ ...response, source: {} });
receiveMessage({ ...response, data: { ...response.data, requestId: 0 } });
assert.equal(answer.value, 'previous');
receiveMessage(response);
assert.equal(answer.value, '<h1>Copied</h1>');
assert.equal(status.textContent, 'Code copied to your answer.');
console.log('Editor code copy passed origin, iframe, and request checks.');

const getStarterCode = vm.runInNewContext(
  sourceBetween('function getQuestionStarterCode', 'function sendPostMessageToIframe') + 'getQuestionStarterCode'
);
const starterCode = '<label __BLANK__>Email Address:</label>\n<input id="user-email">';
assert.equal(getStarterCode('Replace __BLANK__ with the label attribute.\n' + starterCode), starterCode);
assert.equal(getStarterCode('Replace __BLANK__.\r\n\r\n  const value = __BLANK__;'), '  const value = __BLANK__;');
assert.equal(getStarterCode('Write HTML from scratch.'), '');
assert.equal(getStarterCode('What does __BLANK__ mean?\nNo starter code here.'), '');
const sendInit = sourceBetween("      if (frame) {", "      document.getElementById('copy-editor-code')");
for (const [saved, expected] of [['', starterCode], ['<label for="user-email">Email</label>', '<label for="user-email">Email</label>']]) {
  let onLoad;
  let init;
  const frame = {
    addEventListener(event, handler, options) {
      assert.equal(event, 'load');
      assert.equal(options.once, true);
      onLoad = handler;
    },
    contentWindow: { postMessage(message, origin) { init = {message, origin}; } }
  };
  vm.runInNewContext(sendInit, {
    frame, q: {question_text: 'Fill the blank.\n' + starterCode, correct_option: 'private key'},
    answer: {value: saved}, getQuestionStarterCode: getStarterCode,
    CODESTUDIO_ORIGIN: new URL(editorUrl).origin
  });
  onLoad();
  assert.equal(init.message.type, 'LEVELUP_CODE_INIT');
  assert.equal(init.message.code, expected);
  assert.equal(init.message.livePreview, true);
  assert.equal(init.origin, 'https://htmlstudio.technikh.com');
}
console.log('Starter code loads on iframe ready and copied answers take precedence.');
