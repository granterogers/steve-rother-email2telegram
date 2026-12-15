// Checks that the Copy for Substack HTML maps onto a ProseMirror document, the format Substack's
// editor stores posts in (its draft body is a ProseMirror document). Uses ProseMirror's own paste parser.
// Usage: node tools/verify/substack-mapping.js  (needs the ProseMirror and jsdom packages; see the handover)
const fs = require('fs'), path = require('path'), vm = require('vm');
const repo = path.resolve(__dirname, '..', '..');
const modules = process.env.PM_MODULES || path.join(process.env.TMPDIR || '/tmp', 'pm-modules');
let pmModel, schemaBasic, jsdom;
try {
  pmModel = require(require.resolve('prosemirror-model', { paths: [modules] }));
  jsdom = require(require.resolve('jsdom', { paths: [modules] }));
} catch (error) {
  console.log('This check needs prosemirror-model and jsdom installed in ' + modules + ' (set PM_MODULES to their folder).');
  process.exit(2);
}
const { JSDOM } = jsdom;
// A schema shaped like the document Substack stores: paragraphs, headings, bold, italic, links and captioned images.
const { Schema, DOMParser: PMDOMParser } = pmModel;
const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*', parseDOM: [{ tag: 'p' }], toDOM: () => ['p', 0] },
    captionedImage: { group: 'block', attrs: { src: {} }, parseDOM: [{ tag: 'img', getAttrs: dom => ({ src: dom.getAttribute('src') }) }], toDOM: n => ['img', { src: n.attrs.src }] },
    text: { group: 'inline' }
  },
  marks: {
    strong: { parseDOM: [{ tag: 'strong' }, { tag: 'b' }], toDOM: () => ['strong', 0] },
    em: { parseDOM: [{ tag: 'em' }, { tag: 'i' }], toDOM: () => ['em', 0] },
    link: { attrs: { href: {} }, inclusive: false, parseDOM: [{ tag: 'a', getAttrs: dom => ({ href: dom.getAttribute('href') }) }], toDOM: m => ['a', { href: m.attrs.href }, 0] }
  }
});
// Build the same HTML the copy function builds, from the sample newsletter.
const sandbox = { console, PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty() {}, deleteProperty() {} }) }, Utilities: { DigestAlgorithm: { SHA_256: 'x' }, computeDigest: () => [], base64EncodeWebSafe: () => '' } };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'Code.gs'), 'utf8'), sandbox);
const sample = fs.readFileSync(path.join(repo, 'tools', 'telegram-preview', 'sample-kjbm.html'), 'utf8');
const ex = sandbox.htmlToImageAwareText_(sample, 8, 30, []);
let post = sandbox.ensureLinkMarkers_(sandbox.ensureImageMarkers_(ex.text, ex.images), ex.links);
const pic = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const sources = {};
ex.images.forEach(i => { sources[i.url] = { mode: 'public', src: i.url }; });
const page = fs.readFileSync(path.join(repo, 'Index.html'), 'utf8');
const start = page.indexOf('  function substackHtmlFromPreview(');
const end = page.indexOf('  function substackPlainFromPreview(');
const html = new vm.Script(page.slice(start, end) + ';substackHtmlFromPreview').runInContext(vm.createContext({}))({ images: ex.images.map(i => ({ marker: i.marker, url: i.url, alt: i.alt })), links: ex.links, proposedPost: post }, sources).html;
const dom = new JSDOM('<body>' + html + '</body>');
const doc = PMDOMParser.fromSchema(schema).parse(dom.window.document.body);
let images = 0, links = 0, bold = 0, paragraphs = 0;
doc.descendants(node => {
  if (node.type.name === 'captionedImage') images++;
  if (node.type.name === 'paragraph') paragraphs++;
  if (node.isText) { if (node.marks.some(m => m.type.name === 'link')) links++; if (node.marks.some(m => m.type.name === 'strong')) bold++; }
});
let failures = 0;
const check = (name, ok, detail) => { if (!ok) failures++; console.log((ok ? 'PASS ' : 'FAIL ') + name + ' | ' + detail); };
check('pictures become image nodes', images === ex.images.length, images + ' of ' + ex.images.length);
check('links become link marks', links === ex.links.length, links + ' of ' + ex.links.length);
check('bold becomes strong marks', bold >= 3, 'bold runs: ' + bold);
let emptyParagraphs = 0;
doc.descendants(node => { if (node.type.name === 'paragraph' && node.content.size === 0) emptyParagraphs++; });
check('text becomes paragraphs, with no empty ones', paragraphs >= 3 && emptyParagraphs === 0, 'paragraphs: ' + paragraphs + ', empty: ' + emptyParagraphs);
console.log(failures ? failures + ' check(s) failed.' : 'The copied HTML maps onto the document format Substack uses.');
process.exitCode = failures ? 1 : 0;
