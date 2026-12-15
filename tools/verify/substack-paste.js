// End-to-end check of Copy for Substack in a real browser: loads the dashboard page with the real
// page script, feeds it the synthetic sample newsletter (server calls are replaced by local ones),
// presses Copy for Substack, then pastes into an editable box and checks what arrived.
// Usage: node tools/verify/substack-paste.js
const fs = require('fs'), path = require('path'), vm = require('vm'), http = require('http');
const { chromium } = require('playwright');
const repo = path.resolve(__dirname, '..', '..');

// 1. Build the preview with the real publishing code (no Gemini; the rewrite is the source with markers).
const props = {};
const sandbox = { console, PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty() {}, deleteProperty() {} }) }, Utilities: { DigestAlgorithm: { SHA_256: 'x' }, computeDigest: (a, v) => Array.from(require('crypto').createHash('sha256').update(String(v)).digest()), base64EncodeWebSafe: b => Buffer.from(b).toString('base64url'), base64Encode: b => Buffer.from(b).toString('base64') } };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'Code.gs'), 'utf8'), sandbox);
const html = fs.readFileSync(path.join(repo, 'tools', 'telegram-preview', 'sample-kjbm.html'), 'utf8');
const ex = sandbox.htmlToImageAwareText_(html, 8, 30, []);
let post = sandbox.ensureImageMarkers_(ex.text, ex.images);
post = sandbox.ensureLinkMarkers_(post, ex.links);
const preview = { messageId: 'm1', subject: 'Sample', proposedPost: post, images: ex.images.map(i => ({ marker: i.marker, url: i.url, alt: i.alt })), links: ex.links, previewSignature: '' };
preview.previewSignature = sandbox.signTestPreview_(preview);
// Pictures: small PNG data so the page can embed them (stands in for the server fetch).
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const sources = {};
preview.images.forEach(i => { sources[i.url] = { mode: 'public', src: i.url }; });

// 2. The page, with a stand-in for the server calls.
let pageSource = fs.readFileSync(path.join(repo, 'Index.html'), 'utf8').replace('<?= appVersion ?>', '1.0.45');
const mockServer = `
window.__mock = {
  getDashboardState: () => ({ settings: {}, status: { account: 'owner@example.org', geminiConfigured: true, telegramConfigured: true, destinationConfigured: true, substackConfigured: true, productionTopic: 0, liveMode: false, triggerInstalled: false, liveReason: '', scheduleReason: '', lastTestAt: '', lastTestSubject: '' }, lastTest: null }),
  pictureSourcesForCopy: () => (${JSON.stringify(sources)}),
  getTelegramDestinationInfo: () => ({ title: 'Test group', type: 'group' })
};
function chain(handler) {
  return new Proxy({}, { get(target, name) {
    if (name === 'withSuccessHandler') return f => chain(f);
    if (name === 'withFailureHandler') return () => chain(handler);
    return arg => { const data = window.__mock[name] ? window.__mock[name](arg) : {}; setTimeout(() => handler && handler(data), 0); };
  } });
}
window.google = { script: { run: chain(null) } };`;
pageSource = pageSource.replace('<script>', '<script>' + mockServer + '\n');

// 3. Serve it on localhost (clipboard access needs a secure origin).
const server = http.createServer((req, res) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(pageSource); }).listen(8767);

(async () => {
  let failures = 0;
  const check = (name, ok, detail) => { if (!ok) failures++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' | ' + detail : '')); };
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'http://localhost:8767' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => console.log('page error: ' + e.message.slice(0, 200)));
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('http://localhost:8767/');

  await page.waitForTimeout(500);
  // Put the sample preview on the page and open stage 3, as if it had just been generated.
  await page.evaluate(() => document.querySelector('[data-tab="test"]').click());
  await page.evaluate(p => { testPreviews = [JSON.parse(JSON.stringify(p))]; testPreviews[0]._original = { messageId: p.messageId, proposedPost: p.proposedPost, images: p.images, links: p.links }; renderPreviewResults(); showWorkflow('send'); }, preview);
  await page.waitForTimeout(300);
  // Press Copy for Substack.
  await page.click('#pickSubstack');
  await page.click('#substackCopyBtn');
  await page.waitForTimeout(1200);
  const status = await page.textContent('#sendStatus');
  check('copy reports success', /Copied/.test(status), status.slice(0, 160));
  // Paste into an editable box, the way a person would paste into Substack's editor.
  await page.evaluate(() => { const box = document.createElement('div'); box.id = 'paste-target'; box.contentEditable = 'true'; box.style.cssText = 'position:fixed;top:0;left:0;width:800px;height:800px;background:#fff;color:#000;z-index:9999;overflow:auto'; document.body.appendChild(box); box.focus(); });
  await page.keyboard.press('Control+V');
  await page.waitForTimeout(800);
  const pasted = await page.evaluate(() => { const box = document.getElementById('paste-target'); return { pictures: [...box.querySelectorAll('img')].map(i => i.getAttribute('src')), empties: [...box.querySelectorAll('p')].filter(x => x.textContent.trim() === '' && !x.querySelector('img')).length, links: [...box.querySelectorAll('a')].map(a => ({ text: a.textContent, href: a.getAttribute('href') })), bold: box.querySelectorAll('strong').length, text: box.innerText, fragmentRaw: box.innerHTML }; });
  const expectedOrder = preview.images.map(i => i.url);
  check('pictures arrive in the email order', JSON.stringify(pasted.pictures) === JSON.stringify(expectedOrder), 'pasted ' + pasted.pictures.length + ' of ' + expectedOrder.length);
  check('every picture is a public https address', pasted.pictures.every(src => /^https:\/\//.test(src)), pasted.pictures.join(' '));
  check('no empty paragraphs are pasted', pasted.empties === 0, 'empty: ' + pasted.empties);
  check('links arrive with their labels', pasted.links.length === preview.links.length && pasted.links.every(l => l.text.trim().length > 0), JSON.stringify(pasted.links.map(l => l.text)));
  check('bold text arrives', pasted.bold >= 3, 'bold: ' + pasted.bold);
  check('no tracking addresses shown as text', !/https?:\/\/email\.kjbm/.test(pasted.text), '');
  check('the page script raised no errors', errors.length === 0, errors.join(' | ').slice(0, 200));
  console.log('\nPasted text starts: ' + JSON.stringify(pasted.text.slice(0, 160)));
  await browser.close();
  server.close();
  console.log(failures ? failures + ' check(s) failed.' : 'Copy for Substack pastes as expected in the browser.');
  process.exitCode = failures ? 1 : 0;
})().catch(e => { console.error('ERR', e.message); server.close(); process.exit(1); });
