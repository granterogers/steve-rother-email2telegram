// Draws a saved feedback bundle as a screenshot, so layout, images and links can be checked by eye.
//
// Usage: node tools/feedback/visual.js <run-folder>
// Reads bundle.json from the folder, downloads each image into images/, and writes
// bundle-visual.html and bundle-visual.png. An image that cannot be downloaded is drawn as a
// red box with its address, so a missing picture is visible.
const fs = require('fs'), path = require('path'), cp = require('child_process');
const { chromium } = require('playwright');

const folder = path.resolve(process.argv[2] || '');
const bundle = JSON.parse(fs.readFileSync(path.join(folder, 'bundle.json'), 'utf8'));
const imageDir = path.join(folder, 'images');
fs.mkdirSync(imageDir, { recursive: true });

const esc = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Download each image the email references. Failures are recorded, not hidden.
const downloaded = {};
(bundle.images || []).forEach((image, index) => {
  if (!/^https?:\/\//i.test(image.src)) return;
  const file = path.join(imageDir, 'img-' + index + path.extname(image.src.split('?')[0]).slice(0, 5).replace(/[^a-z0-9.]/gi, '') || 'img-' + index + '.bin');
  try {
    cp.execFileSync('curl', ['-sS', '-L', '--max-time', '20', '-o', file, image.src], { stdio: 'pipe' });
    if (fs.statSync(file).size > 200) downloaded[image.src] = path.relative(folder, file);
  } catch (error) {
    downloaded[image.src] = null;
  }
});

// Replace every image in the Telegram HTML with the downloaded file, or a red box if missing.
const postHtml = (bundle.telegramHtml || '').replace(/<img src="([^"]+)"\s*\/?>/g, (match, src) => {
  const local = downloaded[src];
  if (local) return '<img class="pic" src="' + esc(local) + '">';
  return '<div class="missing">Image not shown<br><small>' + esc(src.slice(0, 90)) + '</small></div>';
});

const skipped = (bundle.images || []).filter(image => !image.kept);
const summary = [
  'Subject: ' + (bundle.subject || ''),
  'Images in email: ' + (bundle.imageTagsInEmail || (bundle.images || []).length) + ' · kept for Telegram: ' + (bundle.imagesKept || 0) + ' · downloaded: ' + Object.values(downloaded).filter(Boolean).length,
  'Links kept: ' + (bundle.linksKept || []).length
].join('\n');

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;background:#0e1621;color:#fff;font-family:-apple-system,Roboto,Arial,sans-serif}
.wrap{width:420px;padding:12px}
.summary{white-space:pre-wrap;background:#1c2b3a;border-radius:10px;padding:10px;font-size:13px;color:#cfd8e3;margin-bottom:10px}
.bubble{background:#182533;border-radius:14px;padding:10px 12px;font-size:16px;line-height:1.4}
.bubble img.pic{display:block;width:100%;border-radius:10px;margin:8px 0}
.bubble a{color:#6ab3f3;font-weight:600}
.missing{border:2px dashed #e5484d;color:#ffb4b6;border-radius:10px;padding:18px 10px;margin:8px 0;text-align:center;background:#2a1517}
.missing small{color:#d89b9d;word-break:break-all}
.skipped{margin-top:12px;font-size:12px;color:#9fb0c3;white-space:pre-wrap}
</style></head><body><div class="wrap">
<div class="summary">${esc(summary)}</div>
<div class="bubble">${postHtml}</div>
<div class="skipped">${esc(skipped.length ? 'Image tags not kept:\n' + skipped.map(image => '- alt "' + image.alt + '" ' + image.width + 'x' + image.height + ' ' + image.src.slice(0, 80)).join('\n') : 'Every image tag in the email was kept.')}</div>
</div></body></html>`;
fs.writeFileSync(path.join(folder, 'bundle-visual.html'), html);

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 460, height: 800 } });
  await page.goto('file://' + path.join(folder, 'bundle-visual.html'));
  await page.screenshot({ path: path.join(folder, 'bundle-visual.png'), fullPage: true });
  await browser.close();
  console.log(summary);
  console.log('Wrote ' + path.join(folder, 'bundle-visual.png'));
})();
