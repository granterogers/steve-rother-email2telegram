// Checks the Gemini model fallback on the synthetic sample with a simulated Gemini service.
// Usage: node tools/verify/model-fallback.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const repo = path.resolve(__dirname, '..', '..');
const props = { GEMINI_API_KEY: 'test-key' };
let behaviour = {};
const calls = [];
const sandbox = {
  console,
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty() {} }) },
  Utilities: { DigestAlgorithm: { SHA_256: 'SHA_256' }, computeDigest: () => [], base64EncodeWebSafe: () => '', sleep() {} },
  UrlFetchApp: {
    fetch: url => {
      const model = decodeURIComponent((url.match(/models\/([^:]+):/) || [])[1] || '');
      calls.push(model);
      const outcome = behaviour[model] || 200;
      if (outcome !== 200) return { getResponseCode: () => outcome, getContentText: () => JSON.stringify({ error: { message: 'simulated ' + outcome } }) };
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: sandbox.__reply }] } }] }) };
    }
  }
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'Code.gs'), 'utf8'), sandbox);
const html = fs.readFileSync(path.join(repo, 'tools', 'telegram-preview', 'sample-kjbm.html'), 'utf8');
const extracted = sandbox.htmlToImageAwareText_(html, 8, 30, []);
let source = sandbox.ensureImageMarkers_(extracted.text, extracted.images);
source = sandbox.ensureLinkMarkers_(source, extracted.links);
extracted.text = source;
sandbox.__reply = source;
const settings = sandbox.getSettings_();
const [primary, ...fallbacks] = [settings.model, ...settings.fallbackModels];
const scenarios = [
  ['primary busy (503), first fallback works', { [primary]: 503 }, true],
  ['primary and first fallback busy, second fallback works', { [primary]: 503, [fallbacks[0]]: 503 }, true],
  ['primary model not found (404), fallback works', { [primary]: 404 }, true],
  ['bad request (400) does not fall back', { [primary]: 400 }, false],
  ['every model busy', Object.fromEntries([primary, ...fallbacks].map(m => [m, 503])), false],
];
let failures = 0;
for (const [name, plan, shouldSucceed] of scenarios) {
  behaviour = plan; calls.length = 0; vm.runInContext("lastRewriteModel_ = ''", sandbox);
  try {
    const out = sandbox.rewriteWithGemini_(extracted);
    const sameMarkers = sandbox.imageAndLinkSequence_(out).join(' ') === sandbox.imageAndLinkSequence_(source).join(' ');
    const pass = shouldSucceed && sameMarkers && vm.runInContext('lastRewriteModel_', sandbox) !== primary;
    if (!pass) failures++;
    console.log((pass ? 'PASS ' : 'FAIL ') + name + ' | used ' + vm.runInContext('lastRewriteModel_', sandbox) + ' | calls: ' + calls.join(' → '));
  } catch (error) {
    const pass = !shouldSucceed;
    if (!pass) failures++;
    console.log((pass ? 'PASS ' : 'FAIL ') + name + ' | error: ' + error.message.slice(0, 170) + ' | calls: ' + calls.join(' → '));
  }
}
console.log(failures ? failures + ' scenario(s) failed.' : 'All fallback scenarios behave as intended.');
process.exitCode = failures ? 1 : 0;
