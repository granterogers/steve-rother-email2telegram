// Compares what the publisher generates from a saved test email with what was observed in Telegram.
//
// Usage: node tools/feedback/compare.js <run-folder>
// The run folder holds:
//   email.eml        the test email as saved from Gmail ("Show original" or a download)
//   observed.txt     optional: the post text as seen in Telegram or the dashboard preview
//   notes.md         optional: the owner's feedback for this run
// Writes generated-post.txt, generated-links.txt and report.txt into the same folder.
// Private content stays in feedback-local/, which is git-ignored and never committed.
const fs = require('fs'), path = require('path'), vm = require('vm'), cp = require('child_process');

const repo = path.resolve(__dirname, '..', '..');
const folder = path.resolve(process.argv[2] || '');
if (!folder || !fs.existsSync(folder)) throw new Error('Give a run folder, e.g. feedback-local/2026-12-02-run1');

// Extract the HTML and plain-text parts from the .eml with Python in isolated mode.
const emlPath = path.join(folder, 'email.eml');
if (fs.existsSync(emlPath)) {
  const extract = `
import email, sys
from email import policy
m = email.message_from_binary_file(open(sys.argv[1], 'rb'), policy=policy.default)
out = sys.argv[2]
for part in m.walk():
    if part.get_content_type() == 'text/html':
        open(out + '/body.html', 'w', encoding='utf-8').write(part.get_content())
    if part.get_content_type() == 'text/plain':
        open(out + '/body.txt', 'w', encoding='utf-8').write(part.get_content())
`;
  cp.execFileSync('python3', ['-I', '-c', extract, emlPath, folder]);
}
const htmlPath = path.join(folder, 'body.html');
if (!fs.existsSync(htmlPath)) throw new Error('No HTML part found. Save the email as email.eml first.');

// Load the real publishing code with Telegram and Gmail stubbed out; nothing is sent.
const sandbox = {
  console,
  PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty: () => {} }) },
  Utilities: { DigestAlgorithm: { SHA_256: 'SHA_256' }, computeDigest: () => [], base64EncodeWebSafe: () => '' }
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'Code.gs'), 'utf8'), sandbox);

const html = fs.readFileSync(htmlPath, 'utf8');
const report = [];
const extracted = sandbox.htmlToImageAwareText_(html, 8, 30, report);
let post = sandbox.ensureImageMarkers_(extracted.text, extracted.images);
post = sandbox.ensureLinkMarkers_(post, extracted.links);
const generated = post.replace(/\[\[IMAGE_\d+\]\]/g, '[image]').replace(/\[\[(?:LINK_\d+)\]\]/g, '[link]');
fs.writeFileSync(path.join(folder, 'generated-post.txt'), generated + '\n');
fs.writeFileSync(path.join(folder, 'generated-links.txt'), extracted.links.map(link => link.label + ' -> ' + link.url.replace(/(https?:\/\/[^/]+\/c\/).*/, '$1…')).join('\n') + '\n');

const lines = [];
lines.push('Generated from the email: ' + extracted.links.length + ' links, ' + extracted.images.length + ' images.');
lines.push('Anchors in the email HTML: ' + (html.match(/<a\b/gi) || []).length + '; checked by the link rules: ' + report.length + '.');
const observedPath = path.join(folder, 'observed.txt');
if (fs.existsSync(observedPath)) {
  const observed = fs.readFileSync(observedPath, 'utf8');
  const normal = value => String(value).toLowerCase().replace(/\s+/g, ' ');
  const missingLinks = extracted.links.filter(link => !normal(observed).includes(normal(link.label)));
  lines.push('Links from the email missing in the observed Telegram text: ' + missingLinks.length + (missingLinks.length ? ' → ' + missingLinks.map(link => '"' + link.label + '"').join(', ') : ''));
  const bodyText = fs.existsSync(path.join(folder, 'body.txt')) ? fs.readFileSync(path.join(folder, 'body.txt'), 'utf8') : extracted.text;
  const sentences = bodyText.split(/(?<=[.!?])\s+|\n+/).map(s => s.trim()).filter(s => s.length >= 40 && !/https?:\/\//.test(s));
  const missingText = sentences.filter(s => !normal(observed).includes(normal(s).slice(0, 40)));
  lines.push('Sentences from the email not found in the observed text (first 40 characters checked): ' + missingText.length + ' of ' + sentences.length + '.');
  missingText.slice(0, 15).forEach(s => lines.push('  - ' + s.slice(0, 120)));
  const rawUrls = (observed.match(/https?:\/\/\S+/g) || []).length;
  lines.push('Raw web addresses visible in the observed text: ' + rawUrls + '.');
} else {
  lines.push('No observed.txt yet: save the Telegram text as observed.txt to compare.');
}
fs.writeFileSync(path.join(folder, 'report.txt'), lines.join('\n') + '\n');
console.log(lines.join('\n'));
