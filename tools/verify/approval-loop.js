// Checks the approval loop on the synthetic sample: generate, approve, reuse without Gemini,
// fresh rewrite after the email changes or approval is removed, and long rewrites stored in chunks.
// Usage: node tools/verify/approval-loop.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const repo = path.resolve(__dirname, '..', '..');
const props = { GEMINI_API_KEY: 'test-key' };
const store = {};
let geminiCalls = 0;
let bodyHtml = fs.readFileSync(path.join(repo, 'tools', 'telegram-preview', 'sample-kjbm.html'), 'utf8');
let geminiReply = null;
const headers = 'From: SteveRother.org <mailmanager@kjbm.steverother.org>\nPrecedence: bulk\nList-Unsubscribe: <https://x.example/u>\nFeedback-ID: a mailerlite\nMessage-ID: <a@mlsend.com>\nContent-Type: multipart/alternative\n\nbody';
const message = { getId: () => 'm1', getSubject: () => 'Test subject', getDate: () => new Date(0), getFrom: () => 'SteveRother.org <mailmanager@kjbm.steverother.org>', getRawContent: () => headers, getBody: () => bodyHtml, getPlainBody: () => 'Plain text' };
const sandbox = {
  console,
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in store ? store[k] : (props[k] || null)), setProperty: (k, v) => { store[k] = String(v); }, deleteProperty: k => { delete store[k]; } }) },
  LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  GmailApp: { getMessageById: id => (id === 'm1' ? message : null) },
  Utilities: { DigestAlgorithm: { SHA_256: 'SHA_256' }, computeDigest: (alg, value) => Array.from(require('crypto').createHash('sha256').update(String(value)).digest()), base64EncodeWebSafe: bytes => Buffer.from(bytes).toString('base64url'), sleep() {} },
  UrlFetchApp: { fetch: () => { geminiCalls++; const text = geminiReply || sandbox.__source; return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] }) }; } }
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'Code.gs'), 'utf8'), sandbox);
const ex = sandbox.htmlToImageAwareText_(bodyHtml, 8, 30, []);
let source = sandbox.ensureImageMarkers_(ex.text, ex.images);
source = sandbox.ensureLinkMarkers_(source, ex.links);
sandbox.__source = source;
let failures = 0;
const check = (name, ok, detail) => { if (!ok) failures++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' | ' + detail : '')); };

// 1. First preview calls Gemini.
geminiCalls = 0;
let [first] = sandbox.runDashboardDryTests(['m1']);
check('first preview rewrites with Gemini', geminiCalls === 1 && !first.approved, 'Gemini calls: ' + geminiCalls);

// 2. Approve it.
const approval = sandbox.approveDashboardPreview({ messageId: 'm1', proposedPost: first.proposedPost, images: first.images, links: first.links, previewSignature: first.previewSignature });
check('approval is stored', approval.approved === true);

// 3. Same email again: approved rewrite reused, Gemini not called.
geminiCalls = 0;
let [again] = sandbox.runDashboardDryTests(['m1']);
check('same email reuses the approved rewrite without Gemini', geminiCalls === 0 && again.approved === true && again.proposedPost === first.proposedPost, 'Gemini calls: ' + geminiCalls);


// 4. Email text changes: a fresh rewrite is made.
bodyHtml = bodyHtml.replace('Thought of the Week', 'Thought of the Month');
geminiCalls = 0;
const changedSource = sandbox.htmlToImageAwareText_(bodyHtml, 8, 30, []);
sandbox.__source = sandbox.ensureLinkMarkers_(sandbox.ensureImageMarkers_(changedSource.text, changedSource.images), changedSource.links);
let [changed] = sandbox.runDashboardDryTests(['m1']);
check('changed email is rewritten again', geminiCalls === 1 && changed.approved === false, 'Gemini calls: ' + geminiCalls);
bodyHtml = fs.readFileSync(path.join(repo, 'tools', 'telegram-preview', 'sample-kjbm.html'), 'utf8');
sandbox.__source = source;

// 5. Approve again, then remove the approval: the next preview is a fresh rewrite.
sandbox.approveDashboardPreview({ messageId: 'm1', proposedPost: first.proposedPost, images: first.images, links: first.links, previewSignature: first.previewSignature });
sandbox.removeApprovedPreview('m1');
geminiCalls = 0;
sandbox.runDashboardDryTests(['m1']);
check('removing approval forces a fresh rewrite', geminiCalls === 1, 'Gemini calls: ' + geminiCalls);

// 6. A long stored rewrite is split into chunks and read back unchanged.
const longValue = { sourceHash: 'h', proposedPost: 'y'.repeat(20000), subject: 's', approvedAt: '2026-01-01' };
sandbox.writeApproved_('m1', longValue);
const readBack = sandbox.readApproved_('m1');
check('long approved rewrite is stored in chunks and read back unchanged', readBack && readBack.proposedPost === longValue.proposedPost, 'chunks: ' + store['APPROVED_m1']);

console.log(failures ? failures + ' check(s) failed.' : 'The approval loop behaves as intended.');
process.exitCode = failures ? 1 : 0;
