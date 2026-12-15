// Checks the Google Doc builder for the Substack copy against a fake DocumentApp.
// Usage: node tools/verify/substack-doc.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const repo = path.resolve(__dirname, '..', '..');
const log = [];
const makeText = (paragraphLog, text) => {
  const t = { text, marks: [] };
  paragraphLog.texts.push(t);
  return { setBold() { t.marks.push('bold'); return this; }, setItalic() { t.marks.push('italic'); return this; }, setLinkUrl(url) { t.marks.push('link:' + url); return this; } };
};
const doc = {
  getBody: () => ({
    appendParagraph: text => { const p = { texts: [], appendText: t => makeText(p, t) }; if (text) p.texts.push({ text, marks: [] }); log.push({ kind: 'paragraph', p }); return p; },
    appendImage: blob => { log.push({ kind: 'image', bytes: blob.bytes }); return { setWidth(w) { log.push({ kind: 'width', w }); return this; } }; }
  }),
  saveAndClose() {}, getUrl: () => 'https://docs.example/d1'
};
const sandbox = {
  console,
  DocumentApp: { create: name => { log.push({ kind: 'create', name }); return doc; } },
  PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty() {}, deleteProperty() {} }) },
  Utilities: { DigestAlgorithm: { SHA_256: 'x' }, computeDigest: (alg, value) => Array.from(require('crypto').createHash('sha256').update(String(value)).digest()), base64EncodeWebSafe: bytes => Buffer.from(bytes).toString('base64url') },
  UrlFetchApp: { fetch: url => url.includes('missing') ? { getResponseCode: () => 404, getBlob() {} } : { getResponseCode: () => 200, getBlob: () => ({ bytes: 'img-' + url.slice(-8), setName() { return this; } }) } }
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'Code.gs'), 'utf8'), sandbox);
const html = fs.readFileSync(path.join(repo, 'tools', 'telegram-preview', 'sample-kjbm.html'), 'utf8');
const ex = sandbox.htmlToImageAwareText_(html, 8, 30, []);
let post = sandbox.ensureImageMarkers_(ex.text, ex.images);
post = sandbox.ensureLinkMarkers_(post, ex.links);
const images = ex.images.map(i => ({ marker: i.marker, url: i.url }));
images[0].url = 'https://cdn.example.org/missing-banner.jpg';
const preview = { messageId: 'm1', proposedPost: post, images, links: ex.links };
const result = sandbox.createSubstackSourceDoc(Object.assign({ title: 'Test', previewSignature: sandbox.signTestPreview_(preview) }, preview));
const pictures = log.filter(l => l.kind === 'image').length;
const boldRuns = log.filter(l => l.kind === 'paragraph').flatMap(l => l.p.texts).filter(t => t.marks.includes('bold')).length;
const linkRuns = log.filter(l => l.kind === 'paragraph').flatMap(l => l.p.texts).filter(t => t.marks.some(m => m.startsWith('link:'))).length;
const widths = log.filter(l => l.kind === 'width').length;
let failures = 0;
const check = (name, ok, detail) => { if (!ok) failures++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' | ' + detail : '')); };
check('document is created and returned', result.url === 'https://docs.example/d1' && log[0].kind === 'create', 'name: ' + log[0].name);
check('pictures are inserted, the missing one is noted', pictures === 2 && result.missing === 1 && result.pictures === 2, 'pictures ' + pictures + ', missing ' + result.missing);
check('pictures are set to a readable width', widths === pictures);
check('bold text is kept', boldRuns >= 3, 'bold runs: ' + boldRuns);
check("links keep their labels and addresses", linkRuns === ex.links.length, "link runs: " + linkRuns + " of " + ex.links.length);
console.log(failures ? failures + ' check(s) failed.' : 'The Google Doc builder behaves as intended against the fake service.');
process.exitCode = failures ? 1 : 0;
