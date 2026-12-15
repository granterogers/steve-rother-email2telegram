// Runs the real rewrite step on the synthetic sample newsletter with realistic variations of
// Gemini's reply, and reports whether each one is accepted with every image and link kept in order.
// Usage: node tools/verify/rewrite-variants.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const repo = path.resolve(__dirname, '..', '..');
let reply = '';
const props = { GEMINI_API_KEY: 'test-key' };
const sandbox = {
  console,
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty() {} }) },
  Utilities: { DigestAlgorithm: { SHA_256: 'SHA_256' }, computeDigest: () => [], base64EncodeWebSafe: () => '', sleep() {} },
  UrlFetchApp: { fetch: () => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: reply }] } }] }) }) }
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'Code.gs'), 'utf8'), sandbox);
const html = fs.readFileSync(path.join(repo, 'tools', 'telegram-preview', 'sample-kjbm.html'), 'utf8');
const extracted = sandbox.htmlToImageAwareText_(html, 8, 30, []);
let source = sandbox.ensureImageMarkers_(extracted.text, extracted.images);
source = sandbox.ensureLinkMarkers_(source, extracted.links);
extracted.text = source;
const expected = sandbox.imageAndLinkSequence_(source).join(' ');
const pileUp = source.replace(/\[\[IMAGE_\d+\]\]\n?/g, '') + '\n[[IMAGE_1]] [[IMAGE_2]] [[IMAGE_3]]';
const cases = {
  'Gemini returns the source unchanged': source,
  'one link marker dropped': source.replace('[[LINK_2]]', ''),
  'two link markers dropped': source.replace('[[LINK_2]]', '').replace('[[LINK_3]]', ''),
  'one image marker dropped': source.replace('[[IMAGE_2]]\n', ''),
  'one image marker duplicated': source.replace('[[IMAGE_2]]', '[[IMAGE_2]] [[IMAGE_2]]'),
  'markers in lower case or with spaces': source.replace(/\[\[(IMAGE|LINK)_(\d+)\]\]/g, (m, k, n) => k === 'IMAGE' ? '[[ image_' + n + ' ]]' : '[[link-' + n + ']]'),
  'reply wrapped in a code fence': '```text\n' + source + '\n```',
  'image pushed into the middle of a sentence': source.replace('[[IMAGE_3]]', 'and [[IMAGE_3]] more'),
  'bold marker removed': source.replace(/\[\[\/?B\]\]/g, ''),
  'all images piled at the end': pileUp,
  'image moved to a different position in the text': source.replace('[[IMAGE_2]]\n', '').replace('[[IMAGE_1]]', '[[IMAGE_2]]\n[[IMAGE_1]]'),
};
let accepted = 0;
for (const [name, text] of Object.entries(cases)) {
  reply = text;
  try {
    const out = sandbox.rewriteWithGemini_(extracted);
    const sameOrder = sandbox.imageAndLinkSequence_(out).join(' ') === expected;
    const leftover = /\[\[(?:IMAGE|LINK)_\d+\]\]/.test(sandbox.buildTelegramRichHtml_(out, extracted.images, extracted.links));
    const ok = sameOrder && !leftover;
    if (ok) accepted++;
    console.log((ok ? 'ACCEPTED ' : 'REJECTED ') + name + (ok ? '' : ' | ' + (sameOrder ? 'leftover markers in output' : 'order differs')));
  } catch (error) {
    console.log('REJECTED ' + name + ' | ' + error.message.slice(0, 160));
  }
}
console.log('\n' + accepted + ' of ' + Object.keys(cases).length + ' variations accepted with every image and link kept in the email order.');
