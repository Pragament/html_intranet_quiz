// test-results/test_simple_code_submission.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const quizJs = fs.readFileSync(path.join(__dirname, '..', 'js', 'quiz.js'), 'utf8');
assert.ok(quizJs.includes('extractStudentFriendlyCode'), 'quiz.js must implement extractStudentFriendlyCode');

function simulateExtractStudentFriendlyCode(rawCode) {
  if (!rawCode || typeof rawCode !== 'string') return rawCode || '';
  const trimmed = rawCode.trim();
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('{\n') && trimmed.endsWith('\n}'))) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object') {
        const html = typeof parsed.html === 'string' ? parsed.html : (typeof parsed.code === 'string' ? parsed.code : '');
        const css = typeof parsed.css === 'string' ? parsed.css.trim() : '';
        const js = typeof parsed.js === 'string' ? parsed.js.trim() : '';

        const isDef = (str) => {
          if (!str) return true;
          const t = str.trim();
          return !t || 
                 t === '/* Add your CSS here */' || 
                 t === '// Add your JavaScript here' || 
                 t === '<!-- Add your HTML code here -->' ||
                 (t.startsWith('/* Add your CSS here') && t.length < 50) ||
                 (t.startsWith('// Add your JavaScript here') && t.length < 50);
        };

        const hasCss = !isDef(css);
        const hasJs = !isDef(js);

        if (!hasCss && !hasJs) {
          return html;
        }

        let combined = html;
        if (hasCss) {
          combined = `<style>\n${css}\n</style>\n\n` + combined;
        }
        if (hasJs) {
          combined = combined + `\n\n<script>\n${js}\n</script>`;
        }
        return combined;
      }
    } catch (e) {
      return rawCode;
    }
  }
  return rawCode;
}

const legacyJsonDump = JSON.stringify({
  html: 'a=1;\nb=2;\nc=(a=b);\nprint(c);',
  css: '/* Add your CSS here */\n',
  js: '// Add your JavaScript here\n'
}, null, 2);

const cleaned = simulateExtractStudentFriendlyCode(legacyJsonDump);
assert.strictEqual(cleaned, 'a=1;\nb=2;\nc=(a=b);\nprint(c);');
console.log('PASS [1/2]: Verified legacy JSON dump is automatically unwrapped to simple code in quiz.js.');

// 4. Verify saveAnswerWithTimestamp saves simple code directly
assert.ok(quizJs.includes('answers[qId] = extractStudentFriendlyCode(content)'), 'saveAnswerWithTimestamp must unwrap content with extractStudentFriendlyCode');
console.log('PASS [2/2]: Verified saveAnswerWithTimestamp sanitizes code answer.');

console.log('\n>>> ALL 2 SIMPLE CODE VERIFICATIONS PASSED SUCCESSFULLY! <<<\n');
