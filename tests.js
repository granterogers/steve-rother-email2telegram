const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const manifest = JSON.parse(fs.readFileSync(__dirname + '/appsscript.json', 'utf8'));
assert.deepStrictEqual(manifest.webapp, { access: 'MYSELF', executeAs: 'USER_DEPLOYING' });

const source = fs.readFileSync(__dirname + '/Code.gs', 'utf8');
const dashboardHtml = fs.readFileSync(__dirname + '/Index.html', 'utf8');
const appVersion = source.match(/const APP_VERSION = '(\d+\.\d+\.\d+)';/);
assert(appVersion, 'APP_VERSION must be a semantic version in Code.gs');
assert(dashboardHtml.includes('<?= appVersion ?>'), 'dashboard header must show the template appVersion');
const sandbox = {
  console,
  Utilities: {
    DigestAlgorithm: { SHA_256: 'SHA_256' },
    computeDigest: (_algorithm, value) => Array.from(require('crypto').createHash('sha256').update(value).digest()),
    base64EncodeWebSafe: bytes => Buffer.from(bytes).toString('base64url'),
    base64Encode: bytes => Buffer.from(bytes).toString('base64')
  }
};
vm.createContext(sandbox);
vm.runInContext(source, sandbox);

const dirty = `<!doctype html><html><head><style>x</style></head><body>
<p>View in browser</p><h1>Walking Each Other Home</h1>
<p>A warm &amp; useful teaching.</p>
<a href="https://click.mlsend.com/link/c/tracker">Tracked CTA</a>
<a href="https://steverother.org/event">Event details</a>
<p>You received this email because you signed up on our website.</p>
</body></html>`;
const cleaned = sandbox.htmlToCleanText_(dirty);
assert(cleaned.includes('Walking Each Other Home'));
assert(cleaned.includes('A warm & useful teaching.'));
assert(cleaned.includes('[[LINK_1]]'));
assert(cleaned.includes('[[LINK_2]]'));
assert(!cleaned.includes('https://click.mlsend.com'));
assert(!cleaned.toLowerCase().includes('you received this email'));
const linked = sandbox.htmlToImageAwareText_(dirty, 0);
assert.strictEqual(linked.links.length, 2);
assert(linked.links.some(link => link.url === 'https://steverother.org/event'));
assert(linked.links.some(link => link.label === 'Tracked CTA'));
assert(linked.links.some(link => link.label === 'Event details'));

const imageHtml = `<html><body>
<p>Opening teaching</p>
<img src="https://cdn.example.org/hero.jpg" width="640" height="360" alt="Steve speaking">
<p>Related paragraph</p>
<img src="https://cdn.example.org/facebook-icon.png" width="32" height="32" alt="Facebook">
<img src="https://cdn.example.org/tracker.gif" width="1" height="1">
<img src="https://cdn.example.org/second.jpg" width="600" height="400" alt="Community gathering">
</body></html>`;
const imageAware = sandbox.htmlToImageAwareText_(imageHtml, 8);
assert.strictEqual(imageAware.images.length, 2);
assert(imageAware.text.includes('[[IMAGE_1]]'));
assert(imageAware.text.includes('[[IMAGE_2]]'));
assert.strictEqual(imageAware.images[0].alt, 'Steve speaking');
const linkedImage = sandbox.htmlToImageAwareText_('<a href="https://steverother.org/video"><img src="https://cdn.example.org/video.jpg" width="640" height="360" alt="Video"><span>Watch</span></a>', 8);
assert.deepStrictEqual(Array.from(sandbox.protectedMarkerSequence_(linkedImage.text)), ['[[IMAGE_1]]', '[[LINK_1]]']);
const circularImage = sandbox.htmlToImageAwareText_('<img src="https://cdn.example.org/oracle.jpg" width="700" height="700" alt="Oracle">', 8);
assert.strictEqual(circularImage.images[0].circular, true);
assert.strictEqual(circularImage.images[0].originalUrl, 'https://cdn.example.org/oracle.jpg');
assert(circularImage.images[0].url.includes('mask=circle'));
assert(circularImage.images[0].url.includes('output=jpg'));
assert(circularImage.images[0].url.includes('mbg=ffffff'));
const fourteenLinksHtml = Array.from({ length: 14 }, (_, i) => `<a href="https://steverother.org/item-${i + 1}">Useful item ${i + 1}</a>`).join('\n');
const fourteenLinks = sandbox.htmlToImageAwareText_(fourteenLinksHtml, 8, 30);
assert.strictEqual(fourteenLinks.links.length, 14);
assert(fourteenLinks.text.includes('[[LINK_14]]'));
const styled = sandbox.htmlToImageAwareText_('<h5>Important heading</h5><p>Normal <strong>bold</strong> and <em>italic</em>.</p><a style="font-weight:700;font-style:italic" href="https://steverother.org/styled">Styled link</a>', 8, 30);
assert(styled.text.includes('[[B]] Important heading [[/B]]'));
assert(styled.text.includes('[[B]] bold [[/B]]'));
assert(styled.text.includes('[[I]] italic [[/I]]'));
assert.deepStrictEqual(Array.from(sandbox.protectedMarkerSequence_(styled.text)).slice(-5), ['[[B]]', '[[I]]', '[[LINK_1]]', '[[/I]]', '[[/B]]']);
assert.strictEqual(sandbox.telegramTextHtml_('A [[B]]bold[[/B]] and [[I]]italic[[/I]] [[LINK_1]]', styled.links), 'A <b>bold</b> and <i>italic</i> <a href="https://steverother.org/styled">Styled link</a>');

const markerPost = sandbox.ensureImageMarkers_('Intro\n\n[[IMAGE_1]]\n\nClosing', imageAware.images);
assert.strictEqual((markerPost.match(/\[\[IMAGE_1\]\]/g) || []).length, 1);
assert.strictEqual((markerPost.match(/\[\[IMAGE_2\]\]/g) || []).length, 1);
const rebalancedPost = sandbox.ensureImageMarkers_('Intro\n\nMiddle\n\nClosing\n\n[[IMAGE_1]]\n\n[[IMAGE_2]]', imageAware.images);
assert(!/\[\[IMAGE_1\]\]\s*\[\[IMAGE_2\]\]\s*$/.test(rebalancedPost));
assert(rebalancedPost.indexOf('[[IMAGE_1]]') < rebalancedPost.indexOf('Middle'));
assert(rebalancedPost.indexOf('[[IMAGE_2]]') < rebalancedPost.indexOf('Closing'));
const directLink = linked.links.find(link => link.url === 'https://steverother.org/event');
const editorialLink = { marker: '[[LINK_1]]', url: directLink.url, label: directLink.label };
const linkPost = sandbox.ensureLinkMarkers_(markerPost + '\n\nEvent [[LINK_1]]', [editorialLink]);
assert.strictEqual((linkPost.match(/\[\[LINK_1\]\]/g) || []).length, 1);
const duplicateLabelPost = sandbox.ensureLinkMarkers_('Read Event details [[LINK_1]] now.', [editorialLink]);
assert.strictEqual(duplicateLabelPost, 'Read [[LINK_1]] now.');
const duplicateLabelHtml = sandbox.richTextWithLinks_(duplicateLabelPost, [editorialLink]);
assert.strictEqual((duplicateLabelHtml.match(/Event details/g) || []).length, 1);
const urlOnlyLink = { marker: '[[LINK_9]]', url: 'https://example.org', label: 'https://example.org' };
assert.strictEqual(sandbox.expandLinkMarkers_('Visit [[LINK_9]]', [urlOnlyLink]), 'Visit https://example.org');
assert.deepStrictEqual(Array.from(sandbox.protectedMarkerSequence_('A [[IMAGE_1]] B [[LINK_2]]')), ['[[IMAGE_1]]', '[[LINK_2]]']);
assert.doesNotThrow(() => sandbox.assertFaithfulMarkerStructure_('[[IMAGE_1]] x [[LINK_1]]', 'copy [[IMAGE_1]] text [[LINK_1]]'));
assert.throws(() => sandbox.assertFaithfulMarkerStructure_('[[IMAGE_1]] [[LINK_1]]', '[[LINK_1]] [[IMAGE_1]]'), /did not match the email/);
assert.throws(() => sandbox.assertFaithfulMarkerStructure_('[[IMAGE_1]] [[LINK_1]]', '[[IMAGE_1]] [[LINK_1]] [[LINK_1]]'), /did not match the email/);
const fallbackItems = sandbox.buildFallbackPublicationItems_(linkPost, imageAware.images, 3800, [editorialLink]);
assert.deepStrictEqual(Array.from(fallbackItems, item => item.type), ['text', 'photo', 'text', 'photo', 'text']);
assert.strictEqual(fallbackItems[0].text, 'Intro');
assert.strictEqual(fallbackItems[1].url, 'https://cdn.example.org/hero.jpg');
assert.strictEqual(fallbackItems[3].url, 'https://cdn.example.org/second.jpg');
assert(fallbackItems[4].text.includes('https://steverother.org/event'));
const transparentItems = sandbox.buildFallbackPublicationItems_('Before\n\n[[IMAGE_1]]\n\nAfter', circularImage.images, 3800, []);
assert.deepStrictEqual(Array.from(transparentItems, item => item.type), ['text', 'photo', 'text']);
assert.strictEqual(
  sandbox.normalizeTelegramSpacing_('[[B]]Heading[[/B]]\nParagraph\n[[IMAGE_1]]\nNext'),
  '[[B]]Heading[[/B]]\n\nParagraph\n\n[[IMAGE_1]]\n\nNext'
);

const richHtml = sandbox.buildTelegramRichHtml_(linkPost, imageAware.images, [editorialLink]);
assert(richHtml.includes('<img src="https://cdn.example.org/hero.jpg"/>'));
assert(richHtml.includes('<a href="https://steverother.org/event">Event details</a>'));
assert(!richHtml.includes('[[LINK_'));

const chunks = sandbox.splitTelegram_('A'.repeat(100) + '\n\n' + 'B'.repeat(100), 120);
assert.strictEqual(chunks.length, 2);
assert(chunks.every(x => x.length <= 120));

const trimmed = sandbox.intelligentlyTrim_('First sentence. ' + 'x'.repeat(200), 80);
assert(trimmed.length <= 80);
assert(trimmed.endsWith('…'));

assert.strictEqual(sandbox.isTrackingUrl_('https://click.mlsend.com/a'), true);
assert.strictEqual(sandbox.isTrackingUrl_('https://links.mailerlite.com/a'), true);
assert.strictEqual(sandbox.isTrackingUrl_('https://steverother.org/a'), false);
assert(!sandbox.stripTrackingUrlsFromPost_('Read https://click.mlsend.com/a now').includes('mlsend.com'));
const originalPreview = sandbox.sanitizeOriginalEmailPreview_('<html><head><style>.cta{background:#b4a985}</style></head><body><a class="cta" href="https://click.mlsend.com/a">Book now</a><img class="open_img" width="1" height="1" src="https://click.mlsend.com/o"></body></html>');
assert(originalPreview.includes('background:#b4a985'));
assert(originalPreview.includes('Book now'));
assert(originalPreview.includes('href="#"'));
assert(!originalPreview.includes('open_img'));

const hostilePreview = sandbox.sanitizeOriginalEmailPreview_(`<html><head><meta http-equiv="refresh" content="0;url=https://evil.example"><style>@import url(https://evil.example/x.css);</style></head><body onload="alert(1)">
<script>alert(2)</script><iframe src="https://evil.example"></iframe><form action="https://evil.example"><input name="a"></form>
<a href='https://click.mlsend.com/x' target="_blank" onclick="x()">Go</a><button>Send</button>
<img class="open_img" width="1" height="1" src="https://t.example/o"><object data="x"></object><embed src="y">
<img src="https://cdn.example.org/photo.jpg" width="640" height="360"></body></html>`);
assert(!/<script|<iframe|<form|<input|<button|<object|<embed|http-equiv|@import|onload|onclick|target=/i.test(hostilePreview));
assert(hostilePreview.includes('<a href="#">Go</a>'));
assert(hostilePreview.includes('src="https://cdn.example.org/photo.jpg"'));
assert(!hostilePreview.includes('t.example'));

const canonicalSignedPreview = {
  messageId: 'gmail-1',
  proposedPost: 'Hello [[IMAGE_1]] [[LINK_1]]',
  images: [{ marker: '[[IMAGE_1]]', url: 'https://cdn.example.org/a.png', originalUrl: undefined, alt: undefined, circular: false, width: 640 }],
  links: [{ marker: '[[LINK_1]]', url: 'https://example.org', label: 'Read more', ignored: 'browser-only' }]
};
const browserRoundTrip = JSON.parse(JSON.stringify(canonicalSignedPreview));
assert.deepStrictEqual(sandbox.canonicalTestPreview_(canonicalSignedPreview), sandbox.canonicalTestPreview_(browserRoundTrip));
assert.strictEqual(sandbox.signTestPreview_(canonicalSignedPreview), sandbox.signTestPreview_(browserRoundTrip));
assert.strictEqual(sandbox.digest_('same'), sandbox.digest_('same'));
assert.notStrictEqual(sandbox.digest_('same'), sandbox.digest_('different'));

const signedPreview = {
  messageId: 'message-1',
  proposedPost: linkPost,
  images: imageAware.images,
  links: [editorialLink]
};
assert.strictEqual(sandbox.signTestPreview_(signedPreview), sandbox.signTestPreview_(signedPreview));
assert.notStrictEqual(
  sandbox.signTestPreview_(signedPreview),
  sandbox.signTestPreview_(Object.assign({}, signedPreview, { proposedPost: linkPost + ' changed' }))
);

// Fidelity: the rich and fallback publishing payloads must keep source order,
// send each image and link once, and leave no protected markers behind.
const sentRequests = [];
sandbox.PropertiesService = { getScriptProperties: () => ({ getProperty: key => ({ TELEGRAM_BOT_TOKEN: 'token', TELEGRAM_CHAT_ID: '-100' })[key] || null, setProperty: () => {} }) };
sandbox.UrlFetchApp = { fetch: (url, options) => {
  sentRequests.push({ url, payload: JSON.parse(options.payload) });
  return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ ok: true, result: { message_id: sentRequests.length } }) };
} };
const fidelityEmail = '<html><body><h1>Walking Each Other Home</h1><p>A <b>warm</b> and useful teaching on grief.</p>' +
  '<img src="https://cdn.example.org/grief-banner.jpg" width="640" height="320" alt="Banner">' +
  '<p>Join us on <a href="https://steverother.org/event">the event page</a> this Sunday.</p>' +
  '<img src="https://cdn.example.org/oracle.jpg" width="700" height="700" alt="Oracle">' +
  '<p>Second paragraph after the circle.</p></body></html>';
const fidelityExtract = sandbox.htmlToImageAwareText_(fidelityEmail, 8, 30);
let fidelityPost = sandbox.ensureImageMarkers_(fidelityExtract.text, fidelityExtract.images);
fidelityPost = sandbox.ensureLinkMarkers_(fidelityPost, fidelityExtract.links);
sandbox.telegramTrySendRich_(fidelityPost, fidelityExtract.images, fidelityExtract.links);
const fidelityHtml = sentRequests[sentRequests.length - 1].payload.rich_message.html;
assert.strictEqual((fidelityHtml.match(/<img /g) || []).length, fidelityExtract.images.length);
assert.strictEqual((fidelityHtml.match(/Second paragraph after the circle/g) || []).length, 1);
['Walking Each Other Home', 'grief-banner.jpg', 'the event page', 'oracle.jpg', 'Second paragraph'].reduce((from, token) => {
  const at = fidelityHtml.indexOf(token);
  assert(at > from, 'source order broken at ' + token);
  return at;
}, -1);
assert(fidelityHtml.includes('<a href="https://steverother.org/event">'));
assert(fidelityHtml.includes('<b> Walking Each Other Home </b><br><br>A <b> warm </b>'), 'blank line after heading must be carried across');
assert(!fidelityHtml.includes('<p>'), 'rich post must carry blank lines as explicit breaks');
const fidelityItems = sandbox.buildFallbackPublicationItems_(fidelityPost, fidelityExtract.images, 3800, fidelityExtract.links);
assert.deepStrictEqual(fidelityItems.filter(item => item.type !== 'text').map(item => item.url), fidelityExtract.images.map(image => image.url));
assert(!/\[\[(?:IMAGE|LINK)_\d+\]\]/.test(fidelityHtml + JSON.stringify(fidelityItems)));

// Forum topics: production posts go to TELEGRAM_THREAD_ID when it names a topic.
sandbox.PropertiesService = { getScriptProperties: () => ({ getProperty: key => ({ TELEGRAM_THREAD_ID: '42' })[key] || null }) };
assert.strictEqual(JSON.stringify(sandbox.telegramTopicOptions_()), JSON.stringify({ message_thread_id: 42 }));
assert.strictEqual(JSON.stringify(sandbox.telegramTopicOptions_('-100test')), '{}', 'test destinations never use the production topic');
sandbox.PropertiesService = { getScriptProperties: () => ({ getProperty: key => ({ TELEGRAM_THREAD_ID: '1' })[key] || null }) };
assert.strictEqual(JSON.stringify(sandbox.telegramTopicOptions_()), '{}', 'the General topic must not be sent as a thread');
sandbox.PropertiesService = { getScriptProperties: () => ({ getProperty: () => null }) };
assert.strictEqual(JSON.stringify(sandbox.telegramTopicOptions_()), '{}', 'no topic configured leaves posting unchanged');

// Production topic input: message links from inside a topic, or a bare topic number.
assert.strictEqual(sandbox.parseTelegramTopicInput_('https://t.me/steve_rother_community/1/279'), 1);
assert.strictEqual(sandbox.parseTelegramTopicInput_('t.me/steve_rother_community/12/345'), 12);
assert.strictEqual(sandbox.parseTelegramTopicInput_('https://t.me/c/1234567890/42/900?single'), 42);
assert.strictEqual(sandbox.parseTelegramTopicInput_(' 42 '), 42);
assert.strictEqual(sandbox.parseTelegramTopicInput_(''), 0);
assert.throws(() => sandbox.parseTelegramTopicInput_('https://t.me/c/1234567890/900'), /no topic/);
assert.throws(() => sandbox.parseTelegramTopicInput_('https://t.me/steve_rother_community/279'), /Paste a link/);
assert.throws(() => sandbox.parseTelegramTopicInput_('hello'), /Paste a link/);

// Discovery saves groups and topics, so names survive after Telegram's updates expire.
const savedProps = { TELEGRAM_BOT_TOKEN: 'token', TELEGRAM_CHAT_ID: '-100123' };
sandbox.PropertiesService = { getScriptProperties: () => ({
  getProperty: key => savedProps[key] || null,
  setProperty: (key, value) => { savedProps[key] = value; },
  deleteProperty: key => { delete savedProps[key]; }
}) };
let liveUpdates = [
  { my_chat_member: { chat: { id: -100123, type: 'supergroup', title: 'Steve Rother Community' } } },
  { message: { chat: { id: -100123, type: 'supergroup', title: 'Steve Rother Community' }, message_thread_id: 5, forum_topic_created: { name: 'Oracle' } } },
  { message: { chat: { id: -100123, type: 'supergroup', title: 'Steve Rother Community' }, message_thread_id: 5 } },
  { message: { chat: { id: -100123, type: 'supergroup', title: 'Steve Rother Community' }, message_thread_id: 9 } },
  { message: { chat: { id: -555, type: 'supergroup', title: 'Steve test group' } } },
  { message: { chat: { id: -999, type: 'private', title: undefined } } }
];
sandbox.UrlFetchApp = { fetch: () => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify({ ok: true, result: liveUpdates }) }) };
assert.strictEqual(JSON.stringify(sandbox.discoverProductionTopics()), JSON.stringify([{ id: 1, name: 'General' }, { id: 5, name: 'Oracle' }, { id: 9, name: 'Topic 9' }]));
assert.strictEqual(JSON.stringify(sandbox.discoverTelegramChats().map(chat => chat.title)), JSON.stringify(['Steve Rother Community', 'Steve test group']));
liveUpdates = [];
assert.strictEqual(JSON.stringify(sandbox.discoverProductionTopics()), JSON.stringify([{ id: 1, name: 'General' }, { id: 5, name: 'Oracle' }, { id: 9, name: 'Topic 9' }]), 'topics must survive when Telegram returns no updates');
assert.strictEqual(sandbox.discoverTelegramChats().length, 2, 'groups must survive when Telegram returns no updates');

// Diagnosis explains the most likely reason a group is missing.
let webhookUrl = '';
let diagnosisUpdates = [];
sandbox.UrlFetchApp = { fetch: url => {
  const body = url.includes('/getMe') ? { ok: true, result: { id: 1, username: 'steve_newsletter_bot', first_name: 'Steve' } }
    : url.includes('/getWebhookInfo') ? { ok: true, result: { url: webhookUrl } }
    : { ok: true, result: diagnosisUpdates };
  return { getResponseCode: () => 200, getContentText: () => JSON.stringify(body) };
} };
webhookUrl = 'https://example.org/hook';
assert(sandbox.diagnoseTelegramUpdates().includes('a webhook is set'));
webhookUrl = '';
diagnosisUpdates = [];
assert(sandbox.diagnoseTelegramUpdates().includes('/start@steve_newsletter_bot'));
diagnosisUpdates = [{ message: { chat: { id: -100777, type: 'supergroup', title: 'Espavo Team' }, text: '/start@steve_newsletter_bot' } }];
const diagnosed = sandbox.diagnoseTelegramUpdates();
assert(diagnosed.includes('Espavo Team (supergroup)'));
assert(diagnosed.includes('Groups saved in the dashboard list: 3'), 'saved groups must include the groups seen earlier in the tests');

// Sender rules: the newsletter comes from the subdomain, and DKIM may come from the owner's domains.
sandbox.PropertiesService = { getScriptProperties: () => ({ getProperty: () => null }) };
const newsletterHeaders = (from, dkim) => ({
  from,
  raw: [
    'From: ' + from,
    'Precedence: bulk',
    'List-Unsubscribe: <https://click.mlsend.com/unsub>',
    'Feedback-ID: 1:2:3:mailerlite',
    'Message-ID: <abc@mlsend.com>',
    dkim,
    'Content-Type: multipart/alternative; boundary="b"',
    '',
    'body'
  ].join('\r\n')
});
const message = headers => ({ getFrom: () => headers.from, getRawContent: () => headers.raw });
const newsletterFrom = 'SteveRother.org <mailmanager@kjbm.steverother.org>';
assert.strictEqual(sandbox.isNewsletter_(message(newsletterHeaders(newsletterFrom, 'DKIM-Signature: v=1; d=kjbm.steverother.org; s=x'))), true, 'new subdomain sender must pass');
assert.strictEqual(sandbox.isNewsletter_(message(newsletterHeaders(newsletterFrom, 'DKIM-Signature: v=1; d=steverother.org; s=x'))), true, 'parent-domain DKIM must pass');
assert.strictEqual(sandbox.isNewsletter_(message(newsletterHeaders('mailmanager@espavo.org', 'DKIM-Signature: v=1; d=espavo.org; s=x'))), false, 'old sender must no longer match');
assert.strictEqual(sandbox.isNewsletter_(message(newsletterHeaders('Steve <steve@steverother.org>', 'DKIM-Signature: v=1; d=steverother.org; s=x'))), false, 'personal mail must not match');
assert.strictEqual(sandbox.isNewsletter_(message(newsletterHeaders('Steve Rother <steverother@substack.com>', 'DKIM-Signature: v=1; d=substack.com; s=x'))), true, 'the Substack sender must pass');
assert.strictEqual(sandbox.isNewsletter_(message(newsletterHeaders('Steve <steverother@substack.com.evil.example>', 'DKIM-Signature: v=1; d=evil.example; s=x'))), false, 'a look-alike Substack address must not match');
assert.strictEqual(sandbox.sanitizeSettings_({ sender: 'someone@example.org', gmailQuery: 'from:someone@example.org' }).sender, 'mailmanager@kjbm.steverother.org', 'saved settings must not override the sender');
assert(sandbox.sanitizeSettings_({}).gmailQuery.startsWith('(from:mailmanager@kjbm.steverother.org OR from:steverother@substack.com) '), 'the Gmail search covers every accepted sender');
assert.deepStrictEqual(JSON.parse(JSON.stringify(sandbox.sanitizeSettings_({}).senders)), ['mailmanager@kjbm.steverother.org', 'steverother@substack.com'], 'accepted senders come from CONFIG');

// Counters are removed; ordinary numbers stay.
assert.strictEqual(sandbox.removeCounters_('Day 12 of 30\nWelcome to the teaching.'), 'Welcome to the teaching.');
assert.strictEqual(sandbox.removeCounters_('Issue 4/12: Grief and renewal'), 'Grief and renewal');
assert.strictEqual(sandbox.removeCounters_('#12\nThe seventh season begins.'), 'The seventh season begins.');
assert.strictEqual(sandbox.removeCounters_('Day 1 is about breath.'), 'Day 1 is about breath.');
assert.strictEqual(sandbox.removeCounters_('We meet at 9am on 12 May.'), 'We meet at 9am on 12 May.');

// Matching uses the exact sender address only.
assert.strictEqual(sandbox.isNewsletter_(message({ from: 'mailmanager@kjbm.steverother.org', raw: 'From: mailmanager@kjbm.steverother.org\r\n\r\nbody' })), true, 'bare exact address must match without other headers');
assert.strictEqual(sandbox.isNewsletter_(message({ from: 'x-mailmanager@kjbm.steverother.org', raw: 'From: x\r\n\r\nbody' })), false, 'look-alike address must not match');
assert.strictEqual(sandbox.isNewsletter_(message({ from: 'SteveRother.org <mailmanager@kjbm.steverother.org.evil.example>', raw: 'From: x\r\n\r\nbody' })), false, 'longer domain must not match');

// Click-tracking wrappers on the newsletter's own domain: the label is a hyperlink, the address is never shown.
const wrapperHtml = '<p><a href="https://email.kjbm.steverother.org/c/' + 'A'.repeat(60) + '">View in Web Browser</a></p>' +
  '<p>Join the session.</p>' +
  '<p><a href="https://email.kjbm.steverother.org/c/' + 'B'.repeat(60) + '">Book a Private Session</a></p>' +
  '<p><a href="https://email.kjbm.steverother.org/c/' + 'C'.repeat(60) + '">https://email.kjbm.steverother.org/c/' + 'C'.repeat(60) + '</a></p>';
const wrapped = sandbox.htmlToImageAwareText_(wrapperHtml, 8, 30);
const wrappedPost = sandbox.ensureLinkMarkers_(sandbox.ensureImageMarkers_(wrapped.text, wrapped.images), wrapped.links);
assert.strictEqual(JSON.stringify(wrapped.links.map(link => link.label)), JSON.stringify(['Book a Private Session']), 'only the real button label becomes a link');
assert(!/https?:\/\//.test(wrappedPost), 'no raw tracking address may appear in the post');
assert(!/View in Web Browser/i.test(wrappedPost), 'browser boilerplate must be removed');

// Buttons: image-only buttons keep their alt text as the label; buttons to the same address with different labels both stay links.
const buttonHtml = '<a href="https://email.kjbm.steverother.org/c/' + 'D'.repeat(60) + '"><img src="https://cdn.example.org/btn.png" width="240" height="50" alt="Watch it here"></a>' +
  '<p><a href="https://email.kjbm.steverother.org/c/' + 'E'.repeat(60) + '">Begin your healing</a></p>' +
  '<p><a href="https://email.kjbm.steverother.org/c/' + 'E'.repeat(60) + '">Ask the Oracle here</a></p>';
const buttonReport = [];
const buttons = sandbox.htmlToImageAwareText_(buttonHtml, 8, 30, buttonReport);
assert.strictEqual(JSON.stringify(buttons.links.map(link => link.label)), JSON.stringify(['Watch it here', 'Begin your healing', 'Ask the Oracle here']), 'every labelled button must become a link');
assert.strictEqual(buttonReport.length, 3);
assert(buttonReport.every(item => item.reason === 'kept as a link'));

// Social footer icons are boilerplate, not newsletter content.
const socialLinks = sandbox.htmlToImageAwareText_('<a href="https://email.kjbm.steverother.org/c/' + 'G'.repeat(60) + '">TikTok</a> <a href="https://email.kjbm.steverother.org/c/' + 'H'.repeat(60) + '">LinkedIn</a><p>Real text.</p>', 8, 30);
assert.strictEqual(socialLinks.links.length, 0, 'social footer links must not become links');

// Link syntax variants from real email HTML must all become links.
const variants = [
  '<a href = "https://email.kjbm.steverother.org/c/' + 'J'.repeat(60) + '">Variant spaced</a>',
  "<a href='https://email.kjbm.steverother.org/c/" + 'K'.repeat(60) + "'>Variant single</a>",
  '<a class="btn" style="color:#fff" HREF="https://email.kjbm.steverother.org/c/' + 'L'.repeat(60) + '">Variant upper</a>',
  '<a href=https://email.kjbm.steverother.org/c/' + 'M'.repeat(60) + '>Variant bare</a>'
];
const variantLinks = sandbox.htmlToImageAwareText_(variants.join(' '), 8, 30);
assert.strictEqual(JSON.stringify(variantLinks.links.map(link => link.label)), JSON.stringify(['Variant spaced', 'Variant single', 'Variant upper', 'Variant bare']), 'all link syntax variants must become links');

// Outlook reveal comments wrap real content in newsletters from this platform; the content must survive.
const revealHtml = '<!--[if !mso]>--><table><tr><td><a href="https://email.kjbm.steverother.org/c/' + 'N'.repeat(60) + '">Watch it here</a></td></tr></table><!--<![endif]-->' + '<p>Real paragraph after the reveal.</p>';
const revealed = sandbox.htmlToImageAwareText_(revealHtml, 8, 30, []);
assert(revealed.text.includes('Real paragraph after the reveal.'), 'content inside reveal comments must not be removed');
assert.strictEqual(JSON.stringify(revealed.links.map(link => link.label)), JSON.stringify(['Watch it here']));
assert.strictEqual(sandbox.removeBoilerplate_('| Sent by ESPAVO\n5351 N Lisa Ln • Las Vegas, NV • 89149\nKept line.'), 'Kept line.', 'footer address lines must be removed');

// Failures explain the step, the HTTP meaning, the attempts, and never show keys or tokens.
const serviceMessage = sandbox.describeHttpFailure_('Gemini', 503, 4, JSON.stringify({ error: { message: 'The model is overloaded. Try key=SECRETKEY123 later' } }));
assert(serviceMessage.includes('HTTP 503') && serviceMessage.includes('overloaded or unavailable') && serviceMessage.includes('tried 4 times'), serviceMessage);
assert(serviceMessage.includes('not your account'), 'a 503 must say it is not the account usage limit');
assert(sandbox.describeHttpFailure_('Gemini', 429, 1, '').includes('this account has hit its usage limit'), 'a 429 is the account limit');
assert(!serviceMessage.includes('SECRETKEY123') && serviceMessage.includes('key=[redacted]'), 'keys must be redacted');
const tokenMessage = sandbox.describeHttpFailure_('Telegram', 401, 1, JSON.stringify({ description: 'Unauthorized bot123456:ABCdef_secret' }));
assert(!tokenMessage.includes('ABCdef_secret') && tokenMessage.includes('bot[redacted]'), 'bot tokens must be redacted');
const staged = sandbox.stageError_('Rewriting with Gemini', new Error('Gemini request failed (HTTP 503).'));
assert(staged.message.startsWith('Rewriting with Gemini failed.') && staged.message.includes('Gmail was not changed'), staged.message);

// Inline badges keep their words: 'Group <img alt="of 9" width="40"> wisdom' must read 'Group of 9 wisdom'.
const badge = sandbox.htmlToImageAwareText_('<p>From the Group <img src="https://cdn.example.org/badge.png" width="40" height="40" alt="of 9"> wisdom.</p><img src="https://cdn.example.org/spacer.gif" width="1" height="1" alt=""><img src="https://cdn.example.org/logo.png" width="80" height="30" alt="Espavo logo">', 8, 30, []);
assert(badge.text.replace(/\s+/g, ' ').includes('From the Group of 9 wisdom.'), 'badge words must be kept: ' + badge.text);
assert(!/logo/i.test(badge.text), 'logo alt text must not be kept');

// Substack: draft-only. Drafts are created with uploaded images, publish and schedule are refused, and changed previews are rejected.
const substackCalls = [];
const substackProps = { SUBSTACK_PUBLICATION_URL: 'https://steverother.substack.com', SUBSTACK_COOKIE: 'substack.sid=TESTCOOKIE' };
sandbox.PropertiesService = { getScriptProperties: () => ({ getProperty: key => substackProps[key] || null, setProperty: (key, value) => { substackProps[key] = value; }, deleteProperty: () => {} }) };
sandbox.UrlFetchApp = { fetch: (url, options) => {
  substackCalls.push({ url, options: options || {} });
  const json = (code, body) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(body), getHeaders: () => ({ 'Content-Type': 'image/jpeg' }), getBlob: () => ({ setName() { return this; } }) });
  if (url.includes('/api/v1/image')) return json(200, { url: 'https://substack-cdn.example/uploaded.jpg' });
  if (url.includes('/api/v1/drafts')) return json(200, { id: 4242 });
  return json(200, {});
} };
const substackPreview = { messageId: 'm1', proposedPost: '[[IMAGE_1]]\n[[B]] Heading [[/B]]\nSee [[LINK_1]] now.', images: [{ marker: '[[IMAGE_1]]', url: 'https://cdn.example.org/a.jpg' }], links: [{ marker: '[[LINK_1]]', url: 'https://steverother.org/event', label: 'Book here' }] };
const substackResult = sandbox.saveSubstackDraftFromPreview(Object.assign({ confirmPhrase: 'SAVE SUBSTACK DRAFT', title: 'Test', previewSignature: sandbox.signTestPreview_(substackPreview) }, substackPreview));
assert.strictEqual(substackResult.draftId, 4242);
const substackDraft = substackCalls.find(call => call.url.endsWith('/api/v1/drafts'));
const substackBody = JSON.parse(JSON.parse(substackDraft.options.payload).draft_body);
assert.strictEqual(substackBody.content[0].type, 'captionedImage', 'image marker becomes a captioned image');
assert.strictEqual(substackBody.content[0].attrs.src, 'https://substack-cdn.example/uploaded.jpg', 'image must be the uploaded Substack address');
assert.strictEqual(substackBody.content[1].content[0].marks[0].type, 'strong');
assert.strictEqual(substackBody.content[1].content[0].text, 'Heading', 'bold text has no stray spaces');
assert.strictEqual(substackBody.content[2].content[1].marks[0].attrs.href, 'https://steverother.org/event', 'link keeps its address');
assert(substackCalls.filter(call => call.url.includes('substack.com')).every(call => call.options.headers && call.options.headers.Cookie === 'substack.sid=TESTCOOKIE'), 'every Substack call sends the session cookie');
assert(substackCalls.filter(call => !call.url.includes('substack.com')).every(call => !(call.options.headers && call.options.headers.Cookie)), 'the Substack cookie must never be sent to another host');
assert(!substackCalls.some(call => /publish|schedule/.test(call.url)), 'no publish or schedule request may be made');
assert.throws(() => sandbox.substackRequest_({ publication: 'https://a.substack.com', cookie: 'x' }, '/drafts/1/publish', { method: 'post' }), /publishing is disabled/);
assert.throws(() => sandbox.saveSubstackDraftFromPreview(Object.assign({ confirmPhrase: 'SAVE SUBSTACK DRAFT', previewSignature: 'stale' }, substackPreview)), /changed after generation/);

// A rewrite that drops a link is repaired before the strict check; the link is back in place.
const repairLinks = [{ marker: '[[LINK_1]]', url: 'https://steverother.org/a', label: 'Watch it here' }, { marker: '[[LINK_2]]', url: 'https://steverother.org/b', label: 'Sign up here' }];
const repairedDraft = sandbox.ensureImageMarkers_(sandbox.ensureLinkMarkers_('Watch it here [[LINK_1]] then a sentence.', repairLinks), []);
assert(repairedDraft.includes('[[LINK_1]]') && repairedDraft.includes('[[LINK_2]]'), 'missing link must be repaired: ' + repairedDraft);

// Sender choice: the default comes from CONFIG; a different address is stored only when the owner chooses one.
const senderProps = {};
sandbox.Session = { getEffectiveUser: () => ({ getEmail: () => 'owner@example.org' }) };
sandbox.ScriptApp = { getProjectTriggers: () => [] };
sandbox.PropertiesService = { getScriptProperties: () => ({ getProperty: key => senderProps[key] || null, setProperty: (key, value) => { senderProps[key] = value; }, deleteProperty: key => { delete senderProps[key]; } }) };
assert.strictEqual(sandbox.getSettings_().sender, 'mailmanager@kjbm.steverother.org', 'default sender comes from CONFIG');
sandbox.saveDashboardSettings({ sender: 'news@example.org' });
assert.strictEqual(sandbox.getSettings_().sender, 'news@example.org', 'a chosen sender is used');
assert(sandbox.getSettings_().gmailQuery.includes('from:news@example.org'), 'the Gmail search includes the chosen sender');
assert(sandbox.getSettings_().gmailQuery.includes('from:steverother@substack.com'), 'a chosen sender is added to the accepted list, not in place of it');
sandbox.saveDashboardSettings({ sender: 'mailmanager@kjbm.steverother.org' });
assert.strictEqual(sandbox.getSettings_().sender, 'mailmanager@kjbm.steverother.org', 'choosing the default clears the stored choice');
assert.throws(() => sandbox.saveDashboardSettings({ sender: 'not-an-address' }), /full email address/);

// Copy for Substack: the pasted HTML keeps the email's order, uses one paragraph per paragraph, and
// uses public picture addresses (data is only used where the server embedded a picture).
const pageSource = fs.readFileSync(__dirname + '/Index.html', 'utf8');
const builderStart = pageSource.indexOf('  function substackHtmlFromPreview(');
const builderEnd = pageSource.indexOf('  function substackPlainFromPreview(');
const builder = vm.runInContext('(function(){' + pageSource.slice(builderStart, builderEnd) + '; return substackHtmlFromPreview; })()', vm.createContext({}));
const copyPreview = {
  proposedPost: '[[IMAGE_1]]\n[[B]] Heading [[/B]]\nLine one\nLine two [[LINK_1]]\n\n[[IMAGE_2]]\n\nLast paragraph.',
  images: [{ marker: '[[IMAGE_1]]', url: 'https://a.example/1.jpg', alt: 'one' }, { marker: '[[IMAGE_2]]', url: 'https://a.example/2.jpg' }],
  links: [{ marker: '[[LINK_1]]', url: 'https://steverother.org/x', label: 'Book here' }]
};
const publicSources = { 'https://a.example/1.jpg': { mode: 'public', src: 'https://a.example/1.jpg' }, 'https://a.example/2.jpg': { mode: 'public', src: 'https://a.example/2.jpg' } };
const copied = builder(copyPreview, publicSources);
assert.deepStrictEqual([...copied.html.matchAll(/<img src="([^"]+)"/g)].map(m => m[1]), ['https://a.example/1.jpg', 'https://a.example/2.jpg'], 'pictures keep the email order');
assert.strictEqual(copied.html, '<figure><img src="https://a.example/1.jpg" alt="one"></figure>\n<p><strong>Heading</strong><br>Line one<br>Line two <a href="https://steverother.org/x">Book here</a></p>\n<figure><img src="https://a.example/2.jpg" alt=""></figure>\n<p>Last paragraph.</p>', 'clean structure');
assert(!/<p>\s*<\/p>/.test(copied.html), 'no empty paragraphs');
assert(!/\sstyle=|\sclass=/.test(copied.html), 'no styles or classes');
assert(!/data:/.test(copied.html), 'public addresses are used, not data');
assert.strictEqual(JSON.stringify(copied.counts), JSON.stringify({ public: 2, embedded: 0, missing: 0 }));
const missingCopy = builder(copyPreview, { 'https://a.example/1.jpg': { mode: 'missing', src: '' }, 'https://a.example/2.jpg': { mode: 'embedded', src: 'data:image/png;base64,AAAA' } });
assert(missingCopy.html.includes('[Picture to add manually]'), 'a picture that could not be fetched is marked');
assert(missingCopy.html.includes('src="data:image/png;base64,AAAA"') && missingCopy.counts.embedded === 1 && missingCopy.counts.missing === 1, 'an embedded picture is the only use of data');

// The server decides how each picture is given to Substack: public, embedded, or missing.
const pictureFetches = {};
sandbox.UrlFetchApp = { fetch: url => {
  if (url.includes('missing')) return { getResponseCode: () => 404, getHeaders: () => ({}), getBlob: () => ({ getBytes: () => [] }) };
  const type = url.includes('googleusercontent') ? 'image/png' : 'image/jpeg';
  return { getResponseCode: () => 200, getHeaders: () => ({ 'Content-Type': type }), getBlob: () => ({ getBytes: () => [1, 2, 3] }) };
} };
const sources = sandbox.pictureSourcesForCopy(['https://cdn.example.org/a.jpg', 'https://lh3.googleusercontent.com/x', 'https://cdn.example.org/missing.jpg', 'http://insecure.example.org/b.jpg']);
assert.strictEqual(JSON.stringify(sources['https://cdn.example.org/a.jpg']), JSON.stringify({ mode: 'public', src: 'https://cdn.example.org/a.jpg' }), 'a public picture keeps its address');
assert.strictEqual(sources['https://lh3.googleusercontent.com/x'].mode, 'embedded', 'a Google-proxied picture is embedded');
assert(sources['https://lh3.googleusercontent.com/x'].src.startsWith('data:image/png;base64,'));
assert.strictEqual(sources['https://cdn.example.org/missing.jpg'].mode, 'missing', 'a picture that cannot be fetched is missing');
assert.strictEqual(sources['http://insecure.example.org/b.jpg'].mode, 'missing', 'only https pictures are used');

// A tracking address left in the preview text must never reach the copied HTML or plain text.
{
  const trackedUrl = 'https://email.kjbm.steverother.org/c/eJxskMGO2zAMRL_GuhQxJEq2pYMOLdoAPfcDD';
  const copied = builder({ images: [], links: [{ marker: '[[LINK_1]]', url: 'https://example.org/a', label: 'Learn more' }], proposedPost: 'Title\n' + trackedUrl + '\nBody [[LINK_1]]' }, {});
  assert(!copied.html.includes('kjbm.steverother.org/c/'), 'tracking address must not appear in the copied HTML');
  assert(copied.html.includes('<a href="https://example.org/a">Learn more</a>'), 'real links are still copied');
}
console.log('All local helper tests passed.');
