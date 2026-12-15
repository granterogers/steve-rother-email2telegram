/**
 * Espavo Gmail -> Gemini -> Telegram automation.
 * Secrets belong in Apps Script Project Settings > Script properties.
 */
// Bump with every change; shown in the dashboard header and checked by tests.js.
const APP_VERSION = '1.0.45';


const CONFIG = Object.freeze({
  sender: 'mailmanager@kjbm.steverother.org',
  testMessageId: '',
  processedLabel: 'Espavo/Telegram-Processed',
  errorLabel: 'Espavo/Telegram-Error',
  gmailQuery: 'from:mailmanager@kjbm.steverother.org newer_than:180d -in:spam -in:trash',
  model: 'gemini-3.6-flash',
  // Tried in order when the primary model is overloaded (503, 500, 502, 504, 429) or unavailable (404).
  fallbackModels: ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash-lite'],
  maxSourceChars: 30000,
  maxTelegramChars: 3800,
  maxNewsletterImages: 8,
  maxNewsletterLinks: 30,
  triggerEveryMinutes: 1440,
  maxRetries: 3,
  rewritePrompt: [
    'Rewrite this Espavo newsletter as one warm, clear Telegram post for Steve Rother\'s community. Never include counters or numbering from the email, such as "Day 12 of 30", "Issue 4", or "#12".',
    'Preserve the central teaching, factual dates, event details, speaker names, and any useful non-tracking original link.',
    'Preserve every useful event, registration, video, course, and source hyperlink supplied in the cleaned newsletter. Put the descriptive link text immediately before its complete URL; never invent or shorten a URL.',
    'Remove email boilerplate, tracking language, unsubscribe text, repeated navigation, sales clutter, and duplicate passages.',
    'Use a compelling short title, 2-5 brief paragraphs, and at most 5 concise bullet points only when they improve clarity.',
    'Write in accessible English for both existing followers and newcomers. Keep Steve\'s spiritual tone without inventing claims.',
    'End with a gentle invitation or the most relevant non-tracking source link when present. If none remains, do not invent a URL.',
    'Do not mention that AI rewrote the text. Output plain text only, no Markdown tables and no HTML.',
    'Hard limit: 3400 characters.'
  ].join('\n')
});

const PROP = Object.freeze({
  geminiKey: 'GEMINI_API_KEY',
  telegramToken: 'TELEGRAM_BOT_TOKEN',
  substackPublicationUrl: 'SUBSTACK_PUBLICATION_URL',
  substackCookie: 'SUBSTACK_COOKIE',
  newsletterSender: 'NEWSLETTER_SENDER',
  telegramChatId: 'TELEGRAM_CHAT_ID',
  telegramThreadId: 'TELEGRAM_THREAD_ID',
  telegramRegistry: 'TELEGRAM_REGISTRY',
  testTelegramChatId: 'TEST_TELEGRAM_CHAT_ID',
  testMessageId: 'TEST_MESSAGE_ID',
  liveMode: 'LIVE_MODE',
  approvedMessageId: 'LIVE_APPROVED_MESSAGE_ID',
  lastTestResult: 'LAST_TEST_RESULT',
  controlledPublishedId: 'CONTROLLED_LIVE_PUBLISHED_ID',
  duplicateVerifiedId: 'DUPLICATE_PREVENTION_VERIFIED_ID'
});

function scheduledRun() {
  return runAutomation_({ testMode: false });
}

function doGet() {
  const template = HtmlService.createTemplateFromFile('Index');
  template.appVersion = APP_VERSION;
  return template.evaluate()
    .setTitle('Espavo Newsletter Automation')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

function getDashboardState() {
  const props = PropertiesService.getScriptProperties();
  const settings = getSettings_();
  const last = parseJson_(props.getProperty(PROP.lastTestResult));
  return {
    settings: settings,
    status: {
      account: Session.getEffectiveUser().getEmail(),
      geminiConfigured: Boolean(props.getProperty(PROP.geminiKey)),
      telegramConfigured: Boolean(props.getProperty(PROP.telegramToken)),
      destinationConfigured: Boolean(props.getProperty(PROP.telegramChatId)),
      substackConfigured: Boolean(props.getProperty(PROP.substackCookie)) && Boolean(props.getProperty(PROP.substackPublicationUrl)),
      productionTopic: Number(props.getProperty(PROP.telegramThreadId) || 0),
      liveMode: props.getProperty(PROP.liveMode) === 'true',
      triggerInstalled: ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'scheduledRun'),
      liveReason: props.getProperty(PROP.liveMode) === 'true'
        ? 'Enabled for approved production publishing.'
        : 'Safely off until a preview is approved for the first controlled live publication.',
      scheduleReason: ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'scheduledRun')
        ? 'Cloud trigger installed and running automatically.'
        : 'Not installed yet. It stays off until the controlled live test and duplicate check pass.',
      lastTestAt: last ? last.testedAt : '',
      lastTestSubject: last ? last.subject : ''
    },
    lastTest: last || null
  };
}

function saveDashboardSettings(input) {
  const props = PropertiesService.getScriptProperties();
  const clean = sanitizeSettings_(input || {});
  props.setProperty('UI_CONFIG', JSON.stringify(clean));
  const requested = String((input && input.sender) || '').trim().toLowerCase();
  if (requested && requested !== CONFIG.sender) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(requested)) throw new Error('The newsletter sender must be a full email address.');
    props.setProperty(PROP.newsletterSender, requested);
  } else {
    props.deleteProperty(PROP.newsletterSender);
  }
  if (clean.testMessageId) props.setProperty(PROP.testMessageId, clean.testMessageId);
  if (clean.telegramChatId) props.setProperty(PROP.telegramChatId, clean.telegramChatId);
  if (clean.testTelegramChatId) props.setProperty(PROP.testTelegramChatId, clean.testTelegramChatId);
  return getDashboardState();
}

function saveDashboardSecrets(input) {
  const props = PropertiesService.getScriptProperties();
  if (input && String(input.geminiKey || '').trim()) props.setProperty(PROP.geminiKey, String(input.geminiKey).trim());
  if (input && String(input.telegramToken || '').trim()) props.setProperty(PROP.telegramToken, String(input.telegramToken).trim());
  if (input && String(input.substackCookie || '').trim()) props.setProperty(PROP.substackCookie, String(input.substackCookie).trim());
  if (input && String(input.substackPublicationUrl || '').trim()) props.setProperty(PROP.substackPublicationUrl, String(input.substackPublicationUrl).trim().replace(/\/+$/, ''));
  return { saved: true, geminiConfigured: Boolean(props.getProperty(PROP.geminiKey)), telegramConfigured: Boolean(props.getProperty(PROP.telegramToken)) };
}

// Substack drafts. Draft-only by design: this code can create and update unpublished drafts,
// and it refuses any publish or schedule request. Nothing is emailed to subscribers from here.
function substackConfig_() {
  const props = PropertiesService.getScriptProperties();
  const publication = String(props.getProperty(PROP.substackPublicationUrl) || '').trim().replace(/\/+$/, '');
  const cookie = String(props.getProperty(PROP.substackCookie) || '').trim();
  if (!/^https:\/\/[a-z0-9-]+\.substack\.com$/i.test(publication)) {
    throw new Error('Set the Substack publication address in Connections, for example https://yourname.substack.com.');
  }
  if (!cookie) throw new Error('Add the Substack session cookie in Connections. It is stored only in Script Properties.');
  return { publication: publication, cookie: cookie };
}

function substackRequest_(config, path, options) {
  if (/\/(?:publish|schedule)/.test(path)) throw new Error('Substack publishing is disabled in this build. Only drafts can be created.');
  const response = UrlFetchApp.fetch(config.publication + '/api/v1' + path, Object.assign({
    muteHttpExceptions: true,
    headers: { Cookie: config.cookie, 'User-Agent': 'Mozilla/5.0 (Espavo newsletter automation)' }
  }, options || {}));
  const code = response.getResponseCode();
  if (code < 200 || code >= 300) throw new Error(describeHttpFailure_('Substack', code, 1, response.getContentText()));
  return response;
}

function substackUploadImage_(config, imageUrl) {
  const source = UrlFetchApp.fetch(imageUrl, { muteHttpExceptions: true });
  if (source.getResponseCode() !== 200) throw new Error('An image could not be downloaded for Substack (HTTP ' + source.getResponseCode() + ').');
  const type = String(source.getHeaders()['Content-Type'] || source.getHeaders()['content-type'] || 'image/jpeg');
  const extension = /png/i.test(type) ? 'png' : /gif/i.test(type) ? 'gif' : 'jpg';
  const blob = source.getBlob().setName('newsletter-image.' + extension);
  const data = parseJson_(substackRequest_(config, '/image', { method: 'post', payload: { image: blob } }).getContentText()) || {};
  if (!data.url) throw new Error('Substack did not return an address for an uploaded image.');
  return data.url;
}

// Splits one line into text nodes with bold, italic and link marks. Link markers become the link's label.
function substackInline_(line, linkByMarker) {
  const nodes = [];
  let bold = false, italic = false;
  String(line).split(/(\[\[LINK_\d+\]\]|\[\[\/?B\]\]|\[\[\/?I\]\])/g).forEach(part => {
    if (!part) return;
    if (part === '[[B]]') { bold = true; return; }
    if (part === '[[/B]]') { bold = false; return; }
    if (part === '[[I]]') { italic = true; return; }
    if (part === '[[/I]]') { italic = false; return; }
    const link = linkByMarker[part];
    const text = link ? String(link.label || link.url) : part;
    if (!text.trim()) return;
    const marks = [];
    if (bold) marks.push({ type: 'strong' });
    if (italic) marks.push({ type: 'em' });
    if (link) marks.push({ type: 'link', attrs: { href: link.url } });
    const node = { type: 'text', text: text };
    if (marks.length) node.marks = marks;
    nodes.push(node);
  });
  return nodes;
}

// Converts the publisher's post into Substack's ProseMirror document: paragraphs, bold, italic,
// links, and images as captioned images placed where their markers are.
function substackDocFromPost_(post, imageUrls, links) {
  const linkByMarker = {};
  (links || []).forEach(link => { linkByMarker[link.marker] = link; });
  const content = [];
  String(post || '').split(/\n{2,}/).map(block => block.trim()).filter(Boolean).forEach(block => {
    block.split('\n').map(line => line.trim()).filter(Boolean).forEach(line => {
      line.split(/(\[\[IMAGE_\d+\]\])/g).filter(Boolean).forEach(part => {
        if (/^\[\[IMAGE_\d+\]\]$/.test(part)) {
          if (!imageUrls[part]) throw new Error('Image ' + part + ' was not uploaded to Substack. Nothing was saved.');
          content.push({ type: 'captionedImage', attrs: { src: imageUrls[part] } });
          return;
        }
        const inline = substackInline_(part, linkByMarker);
        if (!inline.length) return;
        inline[0].text = inline[0].text.replace(/^\s+/, '');
        inline[inline.length - 1].text = inline[inline.length - 1].text.replace(/\s+$/, '');
        content.push({ type: 'paragraph', content: inline });
      });
    });
  });
  return { type: 'doc', content: content };
}

// Builds a Google Doc from a preview, with its pictures stored inside the document. Copying the
// document and pasting it into Substack carries the pictures as ordinary pasted pictures.
function createSubstackSourceDoc(input) {
  input = input || {};
  const preview = { messageId: String(input.messageId || ''), proposedPost: String(input.proposedPost || ''), images: input.images || [], links: input.links || [] };
  if (String(input.previewSignature || '') !== signTestPreview_(preview)) throw new Error('The preview changed after generation. Generate it again before making the document.');
  const imageUrls = {};
  preview.images.forEach(image => { imageUrls[image.marker] = image.url; });
  const content = substackDocFromPost_(preview.proposedPost, imageUrls, preview.links).content;
  const doc = DocumentApp.create('Substack copy: ' + String(input.title || 'Newsletter').slice(0, 120));
  const body = doc.getBody();
  let pictures = 0;
  let missing = 0;
  content.forEach(node => {
    if (node.type === 'captionedImage') {
      const response = UrlFetchApp.fetch(node.attrs.src, { muteHttpExceptions: true });
      if (response.getResponseCode() === 200) {
        body.appendImage(response.getBlob()).setWidth(560);
        pictures++;
      } else {
        missing++;
        body.appendParagraph('[A picture could not be fetched: ' + node.attrs.src.slice(0, 80) + ']');
      }
      return;
    }
    const paragraph = body.appendParagraph('');
    (node.content || []).forEach(run => {
      const text = paragraph.appendText(run.text);
      (run.marks || []).forEach(mark => {
        if (mark.type === 'strong') text.setBold(true);
        if (mark.type === 'em') text.setItalic(true);
        if (mark.type === 'link') text.setLinkUrl(mark.attrs.href);
      });
    });
  });
  doc.saveAndClose();
  return { url: doc.getUrl(), pictures: pictures, missing: missing };
}

// Creates one unpublished Substack draft from a generated preview. Gmail is not modified.
function createSubstackDraft_(title, post, images, links) {
  const config = substackConfig_();
  const imageUrls = {};
  (images || []).forEach(image => { imageUrls[image.marker] = substackUploadImage_(config, image.url); });
  const doc = substackDocFromPost_(post, imageUrls, links);
  const response = substackRequest_(config, '/drafts', {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ draft_title: String(title || 'Newsletter').slice(0, 200), draft_subtitle: '', audience: 'everyone', draft_body: JSON.stringify(doc) })
  });
  const draft = parseJson_(response.getContentText()) || {};
  if (!draft.id) throw new Error('Substack did not confirm the draft.');
  return { draftId: draft.id, imageCount: Object.keys(imageUrls).length, title: String(title || '') };
}

// Dashboard entry point. The preview must be unchanged since it was generated.
function saveSubstackDraftFromPreview(input) {
  input = input || {};
  const preview = { messageId: String(input.messageId || ''), proposedPost: String(input.proposedPost || ''), images: input.images || [], links: input.links || [] };
  if (String(input.previewSignature || '') !== signTestPreview_(preview)) throw new Error('The preview changed after generation. Generate it again before saving.');
  if (String(input.confirmPhrase || '') !== 'SAVE SUBSTACK DRAFT') throw new Error('Confirm the draft save first.');
  return createSubstackDraft_(input.title, preview.proposedPost, preview.images, preview.links);
}

function runDashboardDryTest() {
  const result = testHistoricalNewsletter();
  result.testedAt = new Date().toISOString();
  PropertiesService.getScriptProperties().setProperty(PROP.lastTestResult, JSON.stringify(result));
  return result;
}

// Approved rewrites are kept per Gmail message, in Script Properties, split into chunks because a
// property holds at most about 9 KB. An approved rewrite is reused only while the email text and the
// rewrite settings are unchanged, so an edited email or new settings always get a fresh rewrite.
const APPROVED_CHUNK_ = 8000;

function approvedSourceHash_(sourceText, settings) {
  return digest_([sourceText, settings.rewritePrompt, settings.model, settings.maxTelegramChars, settings.postPrefix, settings.postSuffix].join('|'));
}

function clearApproved_(messageId) {
  const props = PropertiesService.getScriptProperties();
  const count = Number(props.getProperty('APPROVED_' + messageId) || 0);
  for (let index = 0; index < count; index++) props.deleteProperty('APPROVED_' + messageId + '_' + index);
  props.deleteProperty('APPROVED_' + messageId);
}

function writeApproved_(messageId, value) {
  const props = PropertiesService.getScriptProperties();
  clearApproved_(messageId);
  const text = JSON.stringify(value);
  const parts = [];
  for (let start = 0; start < text.length; start += APPROVED_CHUNK_) parts.push(text.slice(start, start + APPROVED_CHUNK_));
  parts.forEach((part, index) => props.setProperty('APPROVED_' + messageId + '_' + index, part));
  props.setProperty('APPROVED_' + messageId, String(parts.length));
}

function readApproved_(messageId) {
  const props = PropertiesService.getScriptProperties();
  const count = Number(props.getProperty('APPROVED_' + messageId) || 0);
  if (!count) return null;
  let text = '';
  for (let index = 0; index < count; index++) {
    const part = props.getProperty('APPROVED_' + messageId + '_' + index);
    if (part === null) return null;
    text += part;
  }
  return parseJson_(text);
}

// Dashboard: keeps the preview's rewrite so the same email goes straight to sending next time.
function approveDashboardPreview(input) {
  input = input || {};
  const preview = { messageId: String(input.messageId || ''), proposedPost: String(input.proposedPost || ''), images: input.images || [], links: input.links || [] };
  if (String(input.previewSignature || '') !== signTestPreview_(preview)) throw new Error('The preview changed after it was generated. Generate it again before approving.');
  const message = GmailApp.getMessageById(preview.messageId);
  if (!message) throw new Error('Gmail message not found.');
  if (!isNewsletter_(message)) throw new Error('This message is not a verified newsletter.');
  const settings = getSettings_();
  const extracted = extractNewsletter_(message);
  assertFaithfulMarkerStructure_(extracted.text, preview.proposedPost);
  const approvedAt = new Date().toISOString();
  writeApproved_(preview.messageId, { sourceHash: approvedSourceHash_(extracted.text, settings), proposedPost: preview.proposedPost, subject: message.getSubject(), approvedAt: approvedAt });
  return { approved: true, approvedAt: approvedAt };
}

// Dashboard: removes an approval, so the next preview of this email is a fresh rewrite.
function removeApprovedPreview(messageId) {
  clearApproved_(String(messageId || ''));
  return { approved: false };
}

function scanInboxForNewsletters() {
  const settings = getSettings_();
  // The interactive tester deliberately scans only mail that is currently in
  // Inbox. Archived, Spam and Trash items must never appear in this picker,
  // even if an older saved UI query was broader.
  const inboxQuery = '(' + settings.gmailQuery + ') in:inbox -in:trash -in:spam';
  const threads = GmailApp.search(inboxQuery, 0, 50);
  const results = [];
  threads.forEach(thread => thread.getMessages().forEach(message => {
    if (!isNewsletter_(message)) return;
    results.push({
      messageId: message.getId(),
      threadId: thread.getId(),
      subject: message.getSubject(),
      from: message.getFrom(),
      receivedAt: message.getDate().toISOString(),
      processed: isProcessed_(message.getId()),
      approved: Boolean(readApproved_(message.getId()))
    });
  }));
  results.sort((a, b) => new Date(b.receivedAt).getTime() - new Date(a.receivedAt).getTime());
  return results;
}

function runDashboardDryTests(messageIds) {
  const ids = Array.isArray(messageIds) ? messageIds.map(String).filter(Boolean) : [];
  if (!ids.length) throw new Error('Select at least one newsletter.');
  if (ids.length > 10) throw new Error('Select no more than 10 newsletters in one test run.');
  const uniqueIds = ids.filter((id, index) => ids.indexOf(id) === index);
  return uniqueIds.map(messageId => {
    const result = processMessageById_(messageId, { testMode: true });
    result.testedAt = new Date().toISOString();
    result.previewSignature = signTestPreview_(result);
    return result;
  });
}

function testHistoricalNewsletter() {
  const props = PropertiesService.getScriptProperties();
  const messageId = requireProperty_(props, PROP.testMessageId);
  const result = processMessageById_(messageId, { testMode: true });
  result.testedAt = new Date().toISOString();
  props.setProperty(PROP.lastTestResult, JSON.stringify(result));
  console.log('TEST MODE complete. Gmail message was not labelled or modified; Telegram was not called.');
  console.log(result.proposedPost);
  return result;
}

function getLastTestResult() {
  const raw = PropertiesService.getScriptProperties().getProperty(PROP.lastTestResult);
  if (!raw) throw new Error('No test result exists. Run testHistoricalNewsletter first.');
  return JSON.parse(raw);
}

function sendDashboardTestPreview(input) {
  input = input || {};
  if (String(input.confirmPhrase || '') !== 'SEND PREVIEW TO TEST GROUP') throw new Error('Test publication confirmation was not supplied.');
  const result = {
    messageId: String(input.messageId || ''),
    proposedPost: String(input.proposedPost || ''),
    images: Array.isArray(input.images) ? input.images : [],
    links: Array.isArray(input.links) ? input.links : []
  };
  if (!result.messageId || !result.proposedPost) throw new Error('The selected preview is incomplete. Generate it again.');
  if (String(input.previewSignature || '') !== signTestPreview_(result)) throw new Error('The preview changed after generation. Generate it again before sending.');
  const destination = String(input.telegramChatId || '').trim();
  if (!destination) throw new Error('Choose a Telegram test destination.');
  const destinationInfo = telegramGetChat_(destination);
  const images = result.images || [];
  const links = result.links || [];
  const rich = telegramTrySendRich_(result.proposedPost, images, links, destination);
  if (rich) return { sent: true, mode: 'rich', messageIds: [rich.message_id], gmailModified: false, destination: destinationInfo };

  const items = buildFallbackPublicationItems_(result.proposedPost, images, getSettings_().maxTelegramChars, links);
  const messageIds = items.map(item => {
    if (item.type === 'photo') return telegramSendPhoto_(item.url, destination, item.originalUrl).message_id;
    return telegramSend_(item.text, destination).message_id;
  });
  return { sent: true, mode: 'ordered_sequence', messageIds: messageIds, gmailModified: false, destination: destinationInfo };
}

function prepareEditedDashboardPreview(input) {
  input = input || {};
  const original = input.original || {};
  if (String(input.originalSignature || '') !== signTestPreview_(original)) {
    throw new Error('The original preview signature is invalid. Generate the preview again.');
  }
  const edited = {
    messageId: String(original.messageId || ''),
    proposedPost: String(input.proposedPost || '').trim(),
    images: Array.isArray(input.images) ? input.images : [],
    links: Array.isArray(original.links) ? original.links : []
  };
  if (!edited.proposedPost) throw new Error('The edited Telegram post cannot be empty.');
  if (edited.proposedPost.length > getSettings_().maxTelegramChars) {
    throw new Error('The edited post exceeds the configured Telegram character limit.');
  }
  edited.previewSignature = signTestPreview_(edited);
  return edited;
}

function signTestPreview_(result) {
  return digest_(JSON.stringify(canonicalTestPreview_(result)));
}

// google.script.run may omit undefined object fields while moving a preview
// between Apps Script and the browser. Sign only the publication fields in a
// fixed key order so an unchanged preview survives that round trip while any
// meaningful text, image, link, or Gmail-message change is still rejected.
function canonicalTestPreview_(result) {
  result = result || {};
  return {
    messageId: String(result.messageId || ''),
    proposedPost: String(result.proposedPost || ''),
    images: (Array.isArray(result.images) ? result.images : []).map(image => ({
      marker: String(image && image.marker || ''),
      url: String(image && image.url || ''),
      originalUrl: String(image && image.originalUrl || ''),
      alt: String(image && image.alt || ''),
      circular: Boolean(image && image.circular)
    })),
    links: (Array.isArray(result.links) ? result.links : []).map(link => ({
      marker: String(link && link.marker || ''),
      url: String(link && link.url || ''),
      label: String(link && link.label || '')
    }))
  };
}

function validateConfiguration() {
  const props = PropertiesService.getScriptProperties();
  const report = {
    gmailAccount: Session.getEffectiveUser().getEmail(),
    geminiKeyPresent: Boolean(props.getProperty(PROP.geminiKey)),
    telegramTokenPresent: Boolean(props.getProperty(PROP.telegramToken)),
    telegramChatIdPresent: Boolean(props.getProperty(PROP.telegramChatId)),
    testMessageId: props.getProperty(PROP.testMessageId) || '',
    liveMode: props.getProperty(PROP.liveMode) === 'true',
    approvedMessageId: props.getProperty(PROP.approvedMessageId) || '',
    triggerInstalled: ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'scheduledRun')
  };
  if (report.telegramTokenPresent) report.telegramBot = telegramGetMe_();
  if (report.telegramTokenPresent && report.telegramChatIdPresent) report.telegramDestination = telegramGetChat_();
  if (report.geminiKeyPresent) report.geminiModel = validateGemini_();
  console.log(JSON.stringify(report, null, 2));
  return report;
}

// Groups and forum topics the bot has seen are saved in TELEGRAM_REGISTRY. Telegram only
// shows recent updates (about a day), so saving them is what keeps names available later.
function refreshTelegramRegistry_() {
  const props = PropertiesService.getScriptProperties();
  const token = requireProperty_(props, PROP.telegramToken);
  const response = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/getUpdates?limit=100&timeout=0', {
    muteHttpExceptions: true
  });
  const data = JSON.parse(response.getContentText());
  if (!data.ok) throw new Error('Telegram could not list recent updates.' + (data.description ? ' ' + data.description : ''));
  const registry = parseJson_(props.getProperty(PROP.telegramRegistry)) || { chats: {}, topics: {} };
  (data.result || []).forEach(update => {
    const message = update.message || update.channel_post;
    const chats = [
      message && message.chat,
      update.my_chat_member && update.my_chat_member.chat,
      update.chat_member && update.chat_member.chat
    ];
    chats.filter(chat => chat && ['group', 'supergroup', 'channel'].includes(chat.type)).forEach(chat => {
      registry.chats[String(chat.id)] = {
        id: String(chat.id),
        type: chat.type,
        title: chat.title || (chat.username ? '@' + chat.username : 'Untitled group')
      };
    });
    const thread = Number((message && message.message_thread_id) || 0);
    if (!message || !message.chat || thread < 1) return;
    const key = String(message.chat.id);
    registry.topics[key] = registry.topics[key] || {};
    const named = message.forum_topic_created || message.forum_topic_edited;
    if (named && named.name) registry.topics[key][String(thread)] = named.name;
    else if (!registry.topics[key][String(thread)]) registry.topics[key][String(thread)] = 'Topic ' + thread;
  });
  props.setProperty(PROP.telegramRegistry, JSON.stringify(registry));
  return registry;
}

function discoverTelegramChats() {
  const registry = refreshTelegramRegistry_();
  return Object.keys(registry.chats).map(id => registry.chats[id]).sort((a, b) => a.title.localeCompare(b.title));
}

// Topics for one group, with General always first. Topic 1 is the General topic.
function discoverProductionTopics(chatId) {
  const props = PropertiesService.getScriptProperties();
  const registry = refreshTelegramRegistry_();
  const target = String(chatId || props.getProperty(PROP.telegramChatId) || '').trim();
  if (!target) throw new Error('Choose the live group first.');
  const names = Object.assign({ '1': 'General' }, registry.topics[target] || {});
  return Object.keys(names).map(id => ({ id: Number(id), name: names[id] })).sort((a, b) => a.id - b.id);
}

// Read-only check of what Telegram is holding for the bot. It names the most likely
// reason when no group appears: a webhook that blocks updates, or no group messages.
function diagnoseTelegramUpdates() {
  const token = requireProperty_(PropertiesService.getScriptProperties(), PROP.telegramToken);
  const bot = telegramGetMe_();
  const hook = JSON.parse(UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/getWebhookInfo', { muteHttpExceptions: true }).getContentText());
  const updates = JSON.parse(UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/getUpdates?limit=100&timeout=0', { muteHttpExceptions: true }).getContentText());
  const lines = ['Bot: @' + bot.username];
  if (hook.ok && hook.result && hook.result.url) {
    lines.push('Problem: a webhook is set for this bot, so Telegram does not hold updates for this check. Remove the webhook, then check again.');
    return lines.join('\n');
  }
  if (!updates.ok) {
    lines.push('Problem: Telegram returned an error: ' + (updates.description || 'unknown error'));
    return lines.join('\n');
  }
  const groupMessages = (updates.result || []).map(update => update.message || update.channel_post || update.my_chat_member)
    .filter(item => item && item.chat && ['group', 'supergroup', 'channel'].includes(item.chat.type));
  const titles = {};
  groupMessages.forEach(item => { titles[item.chat.title || String(item.chat.id)] = item.chat.type; });
  lines.push('Messages Telegram still holds: ' + (updates.result || []).length + ' (Telegram keeps them for about a day).');
  lines.push('Group or topic activity held: ' + groupMessages.length + '.');
  Object.keys(titles).forEach(title => lines.push('  • ' + title + ' (' + titles[title] + ')'));
  if (!groupMessages.length) lines.push('Next step: send /start@' + bot.username + ' in each group (inside each topic, if the group has topics), then press Check again.');
  refreshTelegramRegistry_();
  const saved = Object.keys(parseJson_(PropertiesService.getScriptProperties().getProperty(PROP.telegramRegistry)).chats || {}).length;
  lines.push('Groups saved in the dashboard list: ' + saved + '.');
  return lines.join('\n');
}

function getTelegramBotSetupInfo() {
  const bot = telegramGetMe_();
  const handle = bot.username ? '@' + bot.username : 'the bot';
  return {
    username: bot.username ? '@' + bot.username : '',
    name: bot.name || '',
    instructions: [
      'Open the group in Telegram, tap its name, and choose Add members.',
      'Add ' + handle + '. It does not need to be an administrator to post.',
      'In the group, send /start@' + (bot.username || 'steve_newsletter_bot') + '. If the group has topics, send it inside each topic.',
      'Come back here and press Refresh my groups.'
    ]
  };
}

// Accepts a message link from inside a forum topic (t.me/group/TOPIC/MESSAGE or
// t.me/c/GROUP/TOPIC/MESSAGE), or a bare topic number. Blank clears the setting.
function saveDashboardProductionTopic(value) {
  const topic = parseTelegramTopicInput_(value);
  const props = PropertiesService.getScriptProperties();
  if (topic) props.setProperty(PROP.telegramThreadId, String(topic));
  else props.deleteProperty(PROP.telegramThreadId);
  return { topic: topic };
}

function parseTelegramTopicInput_(value) {
  const text = String(value || '').trim();
  if (!text) return 0;
  if (/^\d+$/.test(text)) return Number(text);
  if (/^(?:https?:\/\/)?t\.me\/c\/\d+\/\d+\/?(?:[?#]\S*)?$/i.test(text)) {
    throw new Error('That link points to a message with no topic. Paste a link to a message inside the topic.');
  }
  const link = text.match(/^(?:https?:\/\/)?t\.me\/(?:c\/\d+|[A-Za-z0-9_]+)\/(\d+)\/\d+\/?(?:[?#]\S*)?$/i);
  if (link) return Number(link[1]);
  throw new Error('Paste a link to a message inside the topic (t.me/group/topic/message), or the topic number.');
}

function saveDashboardTestDestination(chatId) {
  const value = String(chatId || '').trim();
  if (!value) throw new Error('Choose a Telegram test destination.');
  const chat = telegramGetChat_(value);
  PropertiesService.getScriptProperties().setProperty(PROP.testTelegramChatId, value);
  return chat;
}

function getTelegramDestinationInfo(chatId) {
  const value = String(chatId || '').trim();
  if (!value) return null;
  return telegramGetChat_(value);
}

function installHourlyTrigger() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(PROP.liveMode) !== 'true') {
    throw new Error('Refusing to install the production trigger while LIVE_MODE is not true.');
  }
  if (!props.getProperty(PROP.duplicateVerifiedId)) throw new Error('Complete the controlled live publication and duplicate-prevention check before enabling automatic publishing.');
  removeAutomationTriggers_();
  ScriptApp.newTrigger('scheduledRun').timeBased().everyDays(1).atHour(9).create();
  return 'Daily trigger installed. Google Apps Script will run it once each day, around 9am London time.';
}

function disableAutomation() {
  removeAutomationTriggers_();
  PropertiesService.getScriptProperties().setProperty(PROP.liveMode, 'false');
  return 'Automation disabled and production triggers removed.';
}

function approveExactlyOneMessageForLivePublication(messageId) {
  if (!messageId) throw new Error('A Gmail message ID is required.');
  const props = PropertiesService.getScriptProperties();
  props.setProperty(PROP.approvedMessageId, String(messageId));
  props.setProperty(PROP.liveMode, 'true');
  props.deleteProperty(PROP.controlledPublishedId);
  props.deleteProperty(PROP.duplicateVerifiedId);
  return 'Exactly one Gmail message is approved for live publication.';
}

function runApprovedMessageOnce() {
  const props = PropertiesService.getScriptProperties();
  const messageId = requireProperty_(props, PROP.approvedMessageId);
  const result = processMessageById_(messageId, { testMode: false, controlled: true });
  if (result.status === 'published' || result.status === 'published_after_retry') props.setProperty(PROP.controlledPublishedId, messageId);
  if (result.status === 'duplicate_prevented' && props.getProperty(PROP.controlledPublishedId) === messageId) {
    props.setProperty(PROP.duplicateVerifiedId, messageId);
    props.deleteProperty(PROP.approvedMessageId);
  }
  return result;
}

function getAutomationReadiness() {
  const props = PropertiesService.getScriptProperties();
  const triggerInstalled = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'scheduledRun');
  const controlledId = props.getProperty(PROP.controlledPublishedId) || '';
  const duplicateId = props.getProperty(PROP.duplicateVerifiedId) || '';
  let destination = null;
  try { if (props.getProperty(PROP.telegramChatId)) destination = telegramGetChat_(); } catch (_) {}
  return {
    gmailAuthorized: Boolean(Session.getEffectiveUser().getEmail()),
    geminiConfigured: Boolean(props.getProperty(PROP.geminiKey)),
    telegramConfigured: Boolean(props.getProperty(PROP.telegramToken)),
    productionDestinationConfigured: Boolean(props.getProperty(PROP.telegramChatId)),
    productionDestination: destination,
    controlledPublicationComplete: Boolean(controlledId),
    duplicatePreventionVerified: Boolean(duplicateId && duplicateId === controlledId),
    liveMode: props.getProperty(PROP.liveMode) === 'true',
    triggerInstalled: triggerInstalled,
    intervalMinutes: getSettings_().triggerEveryMinutes,
    fullyAutomatic: triggerInstalled && props.getProperty(PROP.liveMode) === 'true' && Boolean(duplicateId && duplicateId === controlledId)
  };
}

function dashboardPublishApprovedMessage(input) {
  input = input || {};
  if (String(input.confirmPhrase || '') !== 'PUBLISH ONE APPROVED NEWSLETTER') throw new Error('The controlled-publication confirmation was not supplied.');
  const messageId = String(input.messageId || '').trim();
  if (!messageId) throw new Error('Choose a generated newsletter preview first.');
  approveExactlyOneMessageForLivePublication(messageId);
  return runApprovedMessageOnce();
}

function dashboardVerifyDuplicatePrevention(input) {
  input = input || {};
  if (String(input.confirmPhrase || '') !== 'VERIFY DUPLICATE PREVENTION') throw new Error('The duplicate-check confirmation was not supplied.');
  return runApprovedMessageOnce();
}

function dashboardEnableAutomation(input) {
  input = input || {};
  if (String(input.confirmPhrase || '') !== 'ENABLE AUTOMATIC PUBLISHING') throw new Error('The automation confirmation was not supplied.');
  return installHourlyTrigger();
}

function runAutomation_(options) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { status: 'skipped', reason: 'another_run_is_active' };
  try {
    const props = PropertiesService.getScriptProperties();
    if (!options.testMode && props.getProperty(PROP.liveMode) !== 'true') {
      return { status: 'skipped', reason: 'live_mode_disabled' };
    }
    const settings = getSettings_();
    const threads = GmailApp.search(settings.gmailQuery, 0, 20);
    const candidates = [];
    threads.forEach(thread => thread.getMessages().forEach(message => {
      if (isNewsletter_(message)) candidates.push(message);
    }));
    candidates.sort((a, b) => a.getDate().getTime() - b.getDate().getTime());
    const results = [];
    candidates.forEach(message => {
      if (!isProcessed_(message.getId())) results.push(processMessage_(message, options));
    });
    return { status: 'complete', candidates: candidates.length, results: results };
  } finally {
    lock.releaseLock();
  }
}

function processMessageById_(messageId, options) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('Another automation run is active.');
  try {
    const message = GmailApp.getMessageById(messageId);
    if (!message) throw new Error('Gmail message not found: ' + messageId);
    if (!isNewsletter_(message)) throw new Error('Message failed the strict Espavo newsletter checks.');
    return processMessage_(message, options);
  } finally {
    lock.releaseLock();
  }
}

function processMessage_(message, options) {
  const processStarted = Date.now();
  const messageId = message.getId();
  const props = PropertiesService.getScriptProperties();
  if (!options.testMode && props.getProperty(PROP.liveMode) !== 'true') {
    throw new Error('Live publication is disabled.');
  }
  if (!options.testMode && options.controlled && props.getProperty(PROP.approvedMessageId) !== messageId) {
    throw new Error('This Gmail message has not been explicitly approved for the controlled live publication.');
  }
  if (!options.testMode && isProcessed_(messageId)) {
    ensureProcessedLabel_(message);
    return { status: 'duplicate_prevented', messageId: messageId };
  }

  let extracted;
  try {
    extracted = extractNewsletter_(message);
  } catch (error) {
    throw stageError_('Reading and cleaning the email', error);
  }
  const settings = getSettings_();
  const sourceHash = approvedSourceHash_(extracted.text, settings);
  const approved = readApproved_(messageId);
  const reusable = Boolean(approved && approved.sourceHash === sourceHash);
  let proposedPost;
  if (reusable) {
    proposedPost = approved.proposedPost;
    extracted.assumptions.push('Reused the rewrite you approved on ' + String(approved.approvedAt).slice(0, 10) + '. Gemini was not called.');
  } else {
    try {
      proposedPost = rewriteWithGemini_(extracted);
    } catch (error) {
      throw stageError_('Rewriting with Gemini', error);
    }
    extracted.assumptions.push('Rewritten by ' + lastRewriteModel_ + '. Attempts: ' + lastRewriteTrail_ + '.');
  }
  extracted.assumptions.push('Email read and cleaned in ' + ((Date.now() - processStarted) / 1000).toFixed(1) + 's before the rewrite.');
  const result = {
    status: options.testMode ? 'test_complete' : 'ready_to_publish',
    messageId: messageId,
    subject: message.getSubject(),
    receivedAt: message.getDate().toISOString(),
    assumptions: extracted.assumptions,
    sourceChars: extracted.text.length,
    imageCount: extracted.images.length,
    images: extracted.images,
    linkCount: extracted.links.length,
    links: extracted.links,
    originalHtmlPreview: extracted.originalHtmlPreview || '',
    cleanedSourcePreview: extracted.text.slice(0, 8000),
    proposedPost: proposedPost,
    approved: reusable,
    approvedAt: reusable ? approved.approvedAt : ''
  };

  if (options.testMode) return result;

  const published = publishIdempotently_(messageId, proposedPost, extracted.images, extracted.links);
  ensureProcessedLabel_(message);
  clearErrorLabel_(message);
  result.status = published.resumed ? 'published_after_retry' : 'published';
  result.telegramMessageIds = published.messageIds;
  return result;
}

// Each named check is reported separately so a mismatch can be explained, not guessed.
function newsletterChecks_(message) {
  const settings = getSettings_();
  const raw = message.getRawContent();
  const headerText = raw.split(/\r?\n\r?\n/, 1)[0];
  const from = String(message.getFrom() || '').toLowerCase();
  const senderDomain = settings.sender.split('@')[1];
  const orgDomain = senderDomain.split('.').slice(-2).join('.');
  const dkimDomains = [senderDomain, orgDomain].filter((value, index, all) => all.indexOf(value) === index).map(escapeRegex_).join('|');
  return {
    sender: senderAddressOf_(from) === String(settings.sender).toLowerCase(),
    bulkPrecedence: /^precedence:\s*bulk\s*$/im.test(headerText),
    unsubscribeHeader: /^list-unsubscribe:/im.test(headerText),
    mailerLiteFeedback: /^feedback-id:.*mailerlite/im.test(headerText),
    mailerLiteMessageId: /^message-id:.*@mlsend\.com>/im.test(headerText),
    ownDomainDkim: new RegExp('dkim=pass[^\\r\\n]*header\\.i=@(?:' + dkimDomains + ')\\b', 'i').test(headerText) || new RegExp('dkim-signature:[^\\r\\n]*\\bd=(?:' + dkimDomains + ')\\b', 'i').test(headerText),
    multipartAlternative: /content-type:\s*multipart\/alternative/i.test(headerText)
  };
}

// The exact sender address is the only requirement. The other checks are reported for diagnosis only.
function isNewsletter_(message) {
  return newsletterChecks_(message).sender;
}

// Returns the bare address from a From header, such as "Name <address>" or "address".
function senderAddressOf_(from) {
  const angled = String(from || '').match(/<([^>]+)>/);
  return (angled ? angled[1] : String(from || '')).trim().toLowerCase();
}

// Fetches the newsletter's pictures so the Substack copy can carry them inside the clipboard.
// Returns a map from picture address to an embedded data address; pictures that cannot be fetched are left out.
function previewImageDataForCopy(urls) {
  const list = (Array.isArray(urls) ? urls : []).filter(url => /^https:\/\//i.test(String(url))).slice(0, 12);
  const pictures = {};
  list.forEach(url => {
    try {
      const response = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
      if (response.getResponseCode() !== 200) return;
      const blob = response.getBlob();
      const bytes = blob.getBytes();
      if (bytes.length > 2000000) return;
      pictures[url] = 'data:' + (blob.getContentType() || 'image/jpeg') + ';base64,' + Utilities.base64Encode(bytes);
    } catch (error) {
      // A picture that cannot be fetched is skipped; the copy still carries the rest of the post.
    }
  });
  return pictures;
}

// Everything needed to see why a newsletter's links or text were kept or lost, in one
// copyable block. Addresses are reduced to hosts; message bodies are shown only as the
// cleaned text the publisher works from.
function buildFeedbackBundle(messageId) {
  const settings = getSettings_();
  let message;
  if (messageId) {
    message = GmailApp.getMessageById(messageId);
  } else {
    const threads = GmailApp.search('(' + settings.gmailQuery + ') in:inbox -in:trash -in:spam', 0, 10);
    message = threads.map(thread => thread.getMessages()[thread.getMessages().length - 1]).find(candidate => isNewsletter_(candidate));
  }
  if (!message) throw new Error('No matching newsletter is in the Inbox.');
  return feedbackBundleFor_(message, settings);
}

function feedbackBundleFor_(message, settings) {
  if (!isNewsletter_(message)) throw new Error('This message is not a verified newsletter.');
  const html = String(message.getBody() || '');
  const report = [];
  const extracted = htmlToImageAwareText_(html, settings.maxNewsletterImages, settings.maxNewsletterLinks, report);
  let post = ensureImageMarkers_(extracted.text, extracted.images);
  post = ensureLinkMarkers_(post, extracted.links);
  const hostOf = url => (String(url || '').match(/^https?:\/\/([^/]+)/i) || [])[1] || '';
  return {
    subject: message.getSubject(),
    receivedAt: message.getDate().toISOString(),
    anchorsInHtml: (html.match(/<a\b/gi) || []).length,
    linksChecked: report.map(item => ({ label: item.label, host: item.host, result: item.reason })),
    linksKept: extracted.links.map(link => ({ label: link.label, host: hostOf(link.url) })),
    linkTagsSkipped: (html.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi) || [])
      .filter(link => !/href\s*=\s*["']https?:\/\//i.test(link.match(/<a\b[^>]*>/i)[0]))
      .slice(0, 20)
      .map(link => ({ tag: link.match(/<a\b[^>]*>/i)[0].replace(/https?:\/\/([^\s"'>\/]+)[^\s"'>]*/gi, 'https://$1/…').slice(0, 200), text: link.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) })),
    imageTagsInEmail: (html.match(/<img\b[^>]*>/gi) || []).length,
    imagesKept: extracted.images.length,
    imageTagsNotKept: (html.match(/<img\b[^>]*>/gi) || []).filter(tag => !newsletterImageFromTag_(tag)).slice(0, 25).map(tag => ({ alt: ((tag.match(/\balt\s*=\s*["']([^"']*)["']/i) || [])[1] || '').slice(0, 60), width: (tag.match(/\bwidth\s*=\s*["']?(\d+)/i) || [])[1] || '', height: (tag.match(/\bheight\s*=\s*["']?(\d+)/i) || [])[1] || '' })),
    cleanedSource: extracted.text.slice(0, 8000),
    images: (html.match(/<img\b[^>]*>/gi) || []).slice(0, 40).map(tag => {
      const src = ((tag.match(/\bsrc\s*=\s*["']([^"']+)["']/i) || [])[1] || '').trim();
      return {
        src: src,
        alt: ((tag.match(/\balt\s*=\s*["']([^"']*)["']/i) || [])[1] || '').slice(0, 80),
        width: (tag.match(/\bwidth\s*=\s*["']?(\d+)/i) || [])[1] || '',
        height: (tag.match(/\bheight\s*=\s*["']?(\d+)/i) || [])[1] || '',
        kept: extracted.images.some(image => image.url === src || image.originalUrl === src)
      };
    }),
    telegramHtml: buildTelegramRichHtml_(post, extracted.images, extracted.links).replace(/href="(https?:\/\/[^"\/]+)\/[^"]*"/g, 'href="$1/…"').slice(0, 12000)
  };
}

// Read-only: lists every link in the newest matching newsletter and why it was kept or dropped.
// Shows button labels and link hosts only, never the message body.
function diagnoseLinkExtraction() {
  const settings = getSettings_();
  const threads = GmailApp.search('(' + settings.gmailQuery + ') in:inbox -in:trash -in:spam', 0, 10);
  const message = threads.map(thread => thread.getMessages()[thread.getMessages().length - 1]).find(candidate => isNewsletter_(candidate));
  if (!message) return 'No matching newsletter is in the Inbox.';
  const html = String(message.getBody() || '');
  const report = [];
  htmlToImageAwareText_(html, settings.maxNewsletterImages, settings.maxNewsletterLinks, report);
  const lines = ['Links (anchors) in the newest matching newsletter: ' + (html.match(/<a\b/gi) || []).length];
  lines.push('Links kept as hyperlinks: ' + report.filter(item => item.reason === 'kept as a link').length + ' of ' + report.length + ' checked.');
  report.forEach((item, index) => lines.push((index + 1) + '. "' + (item.label || '(no label)') + '" to ' + (item.host || 'unknown host') + ': ' + item.reason));
  const skipped = (html.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi) || []).filter(link => !/href\s*=\s*["']https?:\/\//i.test(link.match(/<a\b[^>]*>/i)[0]));
  lines.push('Links whose address is not a plain http(s) link, so they were not checked: ' + skipped.length);
  skipped.slice(0, 20).forEach((link, index) => {
    const opening = link.match(/<a\b[^>]*>/i)[0].replace(/https?:\/\/([^\s"'>\/]+)[^\s"'>]*/gi, 'https://$1/...').slice(0, 200);
    const text = link.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    lines.push((index + 1) + '. ' + opening + ' text: "' + text + '"');
  });
  return lines.join('\n');
}

// Read-only: explains why a newsletter is or is not found, without showing any message body.
function diagnoseNewsletterMatch() {
  const settings = getSettings_();
  const query = '(' + settings.gmailQuery + ') in:inbox -in:trash -in:spam';
  const threads = GmailApp.search(query, 0, 20);
  const lines = ['Sender required: ' + settings.sender, 'Inbox conversations matching the sender: ' + threads.length];
  const anyFromOwner = GmailApp.search('from:steverother.org in:inbox', 0, 20).length;
  lines.push('Inbox conversations from any steverother.org address: ' + anyFromOwner);
  threads.slice(0, 5).forEach((thread, index) => thread.getMessages().slice(0, 1).forEach(message => {
    const checks = newsletterChecks_(message);
    const labels = { sender: 'sender address', bulkPrecedence: 'bulk precedence', unsubscribeHeader: 'unsubscribe header', mailerLiteFeedback: 'MailerLite feedback header', mailerLiteMessageId: 'MailerLite message ID', ownDomainDkim: 'DKIM from steverother.org', multipartAlternative: 'HTML and text parts' };
    const missing = Object.keys(labels).filter(key => !checks[key]).map(key => labels[key]);
    lines.push('Conversation ' + (index + 1) + ': ' + (isNewsletter_(message) ? 'MATCHED' : 'not matched') + '. Missing: ' + (missing.length ? missing.join('; ') : 'nothing'));
  }));
  return lines.join('\n');
}

// Removes numbering that only makes sense in the email, such as "Day 12 of 30", "Issue 4/12", or a lone "#12".
function removeCounters_(text) {
  return String(text || '')
    .replace(/\b(?:day|week|month|issue|edition|episode|part|lesson|module|session|chapter|step)\s*#?\s*\d{1,4}\s*(?:of|\/)\s*\d{1,4}\b[:.\-\u2013\u2014]?/gi, ' ')
    .replace(/^\s*#\s*\d{1,4}\s*[.:)\-\u2013\u2014]?\s*$/gm, '')
    .replace(/^\s*\[?\d{1,4}\s*\/\s*\d{1,4}\]?\s*$/gm, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractNewsletter_(message) {
  const settings = getSettings_();
  const html = String(message.getBody() || '');
  const plain = String(message.getPlainBody() || '');
  const imageAware = html ? htmlToImageAwareText_(html, settings.maxNewsletterImages, settings.maxNewsletterLinks) : { text: '', images: [], links: [] };
  let text = html ? imageAware.text : cleanPlainText_(plain);
  if (text.length < 250 && plain) text = cleanPlainText_(plain);
  text = removeCounters_(applyCustomParsing_(text, settings));
  if (!text || text.length < settings.minimumSourceChars) throw new Error('No useful newsletter content remained after the configured parsing rules.');
  const originalLength = text.length;
  if (text.length > settings.maxSourceChars) text = text.slice(0, settings.maxSourceChars);
  return {
    subject: message.getSubject(),
    date: message.getDate().toISOString(),
    text: text,
    images: imageAware.images,
    links: imageAware.links || [],
    originalHtmlPreview: html ? sanitizeOriginalEmailPreview_(html) : '',
    assumptions: [
      html ? 'Used the HTML edition because the plain-text part is only a view-in-browser fallback.' : 'Used the plain-text edition.',
      'Removed MailerLite tracking, unsubscribe, postal-address, social-share, and repeated navigation boilerplate.',
      originalLength > settings.maxSourceChars ? 'Source was capped at ' + settings.maxSourceChars + ' characters before rewriting.' : 'The complete cleaned source fitted within the rewrite limit.',
      (imageAware.links || []).length
        ? 'Preserved ' + imageAware.links.length + ' useful hyperlink(s) as protected markers so Gemini cannot alter or omit their destinations.'
        : 'No useful editorial hyperlinks were found after newsletter boilerplate was excluded.',
      imageAware.images.length
        ? 'Selected ' + imageAware.images.length + ' meaningful newsletter image(s) in source order; tracking pixels, social icons, logos, and layout graphics were excluded.'
        : 'No meaningful newsletter images were found after tracking and layout graphics were excluded.'
    ]
  };
}

function htmlToImageAwareText_(html, maxImages, maxLinks, report) {
  const images = [];
  const links = [];
  const linkLimit = Number(maxLinks || CONFIG.maxNewsletterLinks || 30);
  const seen = {};
  const seenLinks = {};
  let s = String(html || '');
  // Outlook 'reveal' comments (<!--[if !mso]><!--> ... <!--<![endif]-->) wrap real content, so only their markers are removed.
  s = s.replace(/<!--\[if[^\]]*\]>\s*(?:<!--)?\s*-->/gi, ' ')
    .replace(/<!--\s*<!\[endif\]\s*-->/gi, ' ')
    .replace(/<!--\[if[\s\S]*?<!\[endif\]-->/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<head[\s\S]*?<\/head>/gi, ' ')
    .replace(/<(?:strong|b)\b[^>]*>/gi, ' [[B]] ')
    .replace(/<\/(?:strong|b)>/gi, ' [[/B]] ')
    .replace(/<(?:em|i)\b[^>]*>/gi, ' [[I]] ')
    .replace(/<\/(?:em|i)>/gi, ' [[/I]] ')
    .replace(/<h[1-6]\b[^>]*>/gi, '\n[[B]] ')
    .replace(/<\/h[1-6]>/gi, ' [[/B]]\n')
    .replace(/<a\b[^>]*>/gi, function(tag) {
      // Canonicalise href syntax: spaces around =, single quotes and unquoted values.
      return tag.replace(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i, function(_, dq, sq, bare) {
        return 'href="' + (dq !== undefined ? dq : sq !== undefined ? sq : bare) + '"';
      });
    })
    .replace(/(<a\b[^>]*href=["']https?:\/\/[^"']+["'][^>]*>)([\s\S]*?)(<\/a>)/gi, function(match, open, inner, close) {
      if (stripTags_(inner).replace(/\[\[\/?(?:B|I)\]\]/g, '').replace(/\s+/g, '').length > 0) return match;
      const alt = (inner.match(/<img\b[^>]*\b(?:alt|title)=["']([^"']+)["']/i) || [])[1] || (open.match(/\b(?:title|aria-label)=["']([^"']+)["']/i) || [])[1] || '';
      return alt.trim() ? open + ' ' + decodeHtmlEntities_(alt).trim() + ' ' + close : match;
    })
    .replace(/<img\b[^>]*>/gi, function(tag) {
      if (images.length >= maxImages) return ' ';
      const candidate = newsletterImageFromTag_(tag);
      if (!candidate) return inlineImageAltText_(tag);
      if (seen[candidate.url]) return ' ';
      seen[candidate.url] = true;
      candidate.marker = '[[IMAGE_' + (images.length + 1) + ']]';
      images.push(candidate);
      return '\n' + candidate.marker + '\n';
    })
    .replace(/<a\b[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, function(tag, url, label) {
      const decodedUrl = decodeHtmlEntities_(url).trim();
      const embeddedImageMarkers = (String(label).match(/\[\[IMAGE_\d+\]\]/g) || []).join(' ');
      const labelText = stripTags_(label).replace(/\[\[IMAGE_\d+\]\]/g, '');
      const hasBold = /\[\[B\]\]/.test(labelText) || /font-weight\s*:\s*(?:bold|[6-9]00)/i.test(tag);
      const hasItalic = /\[\[I\]\]/.test(labelText) || /font-style\s*:\s*italic/i.test(tag);
      const cleanLabel = labelText.replace(/\[\[\/?(?:B|I)\]\]/g, '').replace(/\s+/g, ' ').trim();
      const blockedLabel = /^(?:unsubscribe|manage preferences|view (?:this )?(?:email|newsletter)? ?in (?:your |the )?(?:web )?browser|share|facebook|instagram|youtube|tiktok|linkedin|pinterest|snapchat|threads|x|twitter|forward email)$/i;
      const preservedContent = ' ' + (embeddedImageMarkers ? embeddedImageMarkers + ' ' : '') + cleanLabel + ' ';
      const host = (decodedUrl.match(/^https?:\/\/([^/]+)/i) || [])[1] || '';
      const note = reason => { if (report) report.push({ host: host, label: cleanLabel, reason: reason }); };
      if (blockedLabel.test(cleanLabel)) { note('browser or unsubscribe boilerplate, removed'); return ' '; }
      if (!isUsefulNewsletterLink_(decodedUrl, cleanLabel)) { note(cleanLabel ? 'label or address not treated as a link' : 'no visible label'); return preservedContent; }
      if (links.length >= linkLimit) { note('link limit reached'); return preservedContent; }
      const linkKey = decodedUrl + '|' + cleanLabel;
      if (!decodedUrl || seenLinks[linkKey]) { note('same address and label as an earlier link'); return preservedContent; }
      seenLinks[linkKey] = true;
      const marker = '[[LINK_' + (links.length + 1) + ']]';
      links.push({ marker: marker, url: decodedUrl, label: cleanLabel || decodedUrl });
      note('kept as a link');
      const openStyle = (hasBold ? '[[B]] ' : '') + (hasItalic ? '[[I]] ' : '');
      const closeStyle = (hasItalic ? ' [[/I]]' : '') + (hasBold ? ' [[/B]]' : '');
      return ' ' + (embeddedImageMarkers ? embeddedImageMarkers + ' ' : '') + openStyle + (cleanLabel ? cleanLabel + ' ' : '') + marker + closeStyle + ' ';
    })
    .replace(/<\/?(?:p|div|tr|table|h[1-6]|li|ul|ol|br|section|article|figure)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  s = removeBoilerplate_(decodeHtmlEntities_(s));
  applyCircularTransparency_(images);
  return { text: s, images: images, links: links };
}

function newsletterImageFromTag_(tag) {
  const attrs = {};
  String(tag).replace(/([\w:-]+)\s*=\s*(?:["']([^"']*)["']|([^\s>]+))/g, function(_, name, quoted, bare) {
    attrs[name.toLowerCase()] = decodeHtmlEntities_(quoted !== undefined ? quoted : bare);
    return _;
  });
  const url = String(attrs.src || attrs['data-src'] || '').trim();
  if (!/^https:\/\//i.test(url) || isTrackingUrl_(url)) return null;
  const alt = String(attrs.alt || attrs.title || '').replace(/\s+/g, ' ').trim();
  const fingerprint = (url + ' ' + alt).toLowerCase();
  if (/(?:spacer|tracking|pixel|transparent|blank|facebook|instagram|youtube|twitter|linkedin|pinterest|social[-_ ]?icon|\/logo(?:[._/-]|$)|logo[._-])/i.test(fingerprint)) return null;
  const style = String(attrs.style || '');
  const width = numericDimension_(attrs.width) || numericDimension_((style.match(/(?:^|;)\s*width\s*:\s*([^;]+)/i) || [])[1]);
  const height = numericDimension_(attrs.height) || numericDimension_((style.match(/(?:^|;)\s*height\s*:\s*([^;]+)/i) || [])[1]);
  if ((width && width <= 120) || (height && height <= 80) || (width && height && width * height < 30000)) return null;
  return { url: url, originalUrl: '', circular: false, alt: alt, width: width || null, height: height || null };
}

function applyCircularTransparency_(images) {
  const pending = images || [];
  if (pending.length) {
    try {
      const responses = UrlFetchApp.fetchAll(pending.map(image => ({
        url: 'https://images.weserv.nl/?url=' + encodeURIComponent(image.url) + '&output=json',
        muteHttpExceptions: true
      })));
      responses.forEach((response, index) => {
        if (response.getResponseCode() !== 200) return;
        const metadata = parseJson_(response.getContentText()) || {};
        pending[index].width = Number(metadata.width) || pending[index].width;
        pending[index].height = Number(metadata.height) || pending[index].height;
      });
    } catch (_) {}
  }
  (images || []).forEach(image => {
    const width = Number(image.width || 0), height = Number(image.height || 0);
    const circular = width >= 300 && height >= 300 && Math.abs(width - height) / Math.max(width, height) <= 0.08;
    if (!circular) return;
    image.originalUrl = image.url;
    image.url = circularTransparentImageUrl_(image.url);
    image.circular = true;
  });
}

function circularTransparentImageUrl_(url) {
  return 'https://images.weserv.nl/?url=' + encodeURIComponent(String(url || '')) + '&w=800&h=800&fit=cover&mask=circle&mbg=ffffff&output=jpg';
}

// Small inline images (badges, wordmarks) are not kept as pictures, but their alt text can be
// words of the sentence they sit in, such as "of 9" in "Group of 9". Keep that text, unless it
// names an icon, logo, tracker or social network.
function inlineImageAltText_(tag) {
  const alt = ((tag.match(/\balt\s*=\s*["']([^"']*)["']/i) || [])[1] || '').replace(/\s+/g, ' ').trim();
  const width = numericDimension_((tag.match(/\bwidth\s*=\s*["']?(\d+)/i) || [])[1]);
  const blocked = /(?:logo|icon|spacer|pixel|tracking|facebook|instagram|youtube|tiktok|linkedin|pinterest|twitter|unsubscribe|social|image|photo)/i;
  if (alt.length < 2 || alt.length > 40 || blocked.test(alt) || (width && width > 120)) return ' ';
  return ' ' + decodeHtmlEntities_(alt) + ' ';
}

function numericDimension_(value) {
  const match = String(value || '').match(/^\s*(\d{1,5})(?:px)?\s*$/i);
  return match ? Number(match[1]) : 0;
}

function htmlToCleanText_(html) {
  return htmlToImageAwareText_(html, 0).text;
}

function cleanPlainText_(plain) {
  return removeBoilerplate_(decodeHtmlEntities_(String(plain || '')));
}

function removeBoilerplate_(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').map(x => x.replace(/\s+/g, ' ').trim());
  const blocked = /^[\s|•·-]*(view in browser|unsubscribe|not interested anymore|share to (facebook|x)|forward email|you received this email because|you're receiving this newsletter because|espavo\s*$|\d{3,5}\s+farm rd\b|nv\s+\d{5}\b|sent by espavo|\d{3,5}\s+[nsew]{1,2}\s+[\w ]+\s+(?:ln|ave|st|rd|dr|blvd|way)\b|las vegas,?\s+nv)/i;
  const out = [];
  lines.forEach(line => {
    if (!line || blocked.test(line) || (isTrackingUrl_(line) && /^https?:\/\/\S+$/i.test(line))) return;
    if (out.length && out[out.length - 1] === line) return;
    out.push(line);
  });
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// The model that produced the most recent rewrite, and how each attempt went (set by rewriteWithGemini_).
let lastRewriteModel_ = '';
let lastRewriteTrail_ = '';

function rewriteWithGemini_(extracted) {
  const settings = getSettings_();
  const props = PropertiesService.getScriptProperties();
  const key = requireProperty_(props, PROP.geminiKey);
  const models = [settings.model].concat((settings.fallbackModels || []).filter(model => model && model !== settings.model));
  const imageInstruction = extracted.images.length
    ? '\n\nIMAGE PLACEMENT RULES:\nThe cleaned source contains markers such as [[IMAGE_1]]. Preserve every image marker exactly once, unchanged, on its own line and place it between the rewritten paragraphs most closely related to that image. Do not describe or invent image contents.'
    : '';
  const linkInstruction = extracted.links.length
    ? '\n\nLINK RULES:\nThe cleaned source contains protected markers such as [[LINK_1]]. Each marker renders as the original clickable link label, so preserve every marker exactly once and do not repeat its label immediately before or after it. Never invent, edit, shorten, or replace a link marker.'
    : '';
  const structureInstruction = '\n\nNON-NEGOTIABLE FIDELITY RULES:\nThis is a faithful Telegram conversion, not a reorganisation. Work through the source from top to bottom. Preserve the original heading, paragraph, section, event, image and link order. Preserve every [[IMAGE_n]], [[LINK_n]], [[B]], [[/B]], [[I]] and [[/I]] marker exactly once and in the exact combined order in which the markers occur in the source. These protected style markers reproduce the original bold and italic emphasis in Telegram. Keep each marker beside the same surrounding content; never collect images, links or formatting elsewhere. Do not merge separate source sections, invent a new section, move a call-to-action, or add a More information section. Lightly shorten repetitive prose only where needed for Telegram, without changing the newsletter hierarchy.';
  const formatInstruction = '\n\nREADABILITY RULES:\nRetain the source section breaks. Use short, naturally spaced paragraphs and simple bullets only where the source already presents a list. Put a completely blank line between every distinct heading, paragraph, section, call-to-action and image marker; never run separate sections together. Avoid adding new headings.';
  const expectedMarkers = protectedMarkerSequence_(extracted.text).join(' ');
  const prompt = settings.rewritePrompt + structureInstruction + formatInstruction + imageInstruction + linkInstruction + '\n\nREQUIRED MARKER SEQUENCE (copy exactly):\n' + expectedMarkers + '\n\nNEWSLETTER SUBJECT:\n' + extracted.subject + '\n\nCLEANED SOURCE:\n' + extracted.text;
  const payload = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.15,
      maxOutputTokens: 4096,
      // Gemini 3 thinking tokens count toward maxOutputTokens. Rewriting is a
      // straightforward editorial task, so keep reasoning minimal and reserve
      // the token budget for the actual Telegram post.
      thinkingConfig: { thinkingLevel: 'MINIMAL' }
    }
  };
  // One attempt per model, then the next model. Waiting and retrying the same busy model made previews very slow.
  const attempts = [];
  let response = null;
  for (let index = 0; index < models.length; index++) {
    const model = models[index];
    const started = Date.now();
    const endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(key);
    const attempt = UrlFetchApp.fetch(endpoint, { method: 'post', contentType: 'application/json', payload: JSON.stringify(payload), muteHttpExceptions: true });
    const code = attempt.getResponseCode();
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    const succeeded = code >= 200 && code < 300;
    attempts.push(model + ' ' + (succeeded ? 'answered' : 'HTTP ' + code) + ' in ' + seconds + 's');
    if (succeeded) {
      response = attempt;
      lastRewriteModel_ = model;
      break;
    }
    const tryNext = [404, 408, 429, 500, 502, 503, 504].includes(code) && index < models.length - 1;
    if (!tryNext) {
      const failure = new Error(describeHttpFailure_('Gemini', code, 1, attempt.getContentText()) + ' Attempts: ' + attempts.join('; ') + '.');
      failure.httpCode = code;
      throw failure;
    }
  }
  lastRewriteTrail_ = attempts.join('; ');
  const data = JSON.parse(response.getContentText());
  const candidate = (data.candidates || [])[0] || {};
  const text = (candidate.content || {}).parts;
  let output = Array.isArray(text) ? text.map(p => p.text || '').join('').trim() : '';
  output = output.replace(/^```(?:text)?\s*/i, '').replace(/```\s*$/, '').trim();
  if (String(candidate.finishReason || '').toUpperCase() === 'MAX_TOKENS') {
    throw new Error('Gemini reached its output limit before completing the post. Nothing was published; increase the output budget or shorten the source.');
  }
  if (!output) throw new Error('Gemini returned no usable text.');
  output = [settings.postPrefix, output, settings.postSuffix].filter(Boolean).join('\n\n').trim();
  output = stripTrackingUrlsFromPost_(output);
  output = normalizeProtectedMarkers_(output);
  output = normalizeTelegramSpacing_(output);
  output = repairProtectedMarkers_(output, extracted.text, extracted.links, extracted.images);
  output = repairProtectedMarkers_(ensureImageMarkers_(output, extracted.images), extracted.text, extracted.links, extracted.images);
  assertFaithfulMarkerStructure_(extracted.text, output);
  (extracted.links || []).forEach(link => { output = removeDuplicateLinkLabel_(output, link); });
  if (output.length > settings.maxTelegramChars) {
    throw new Error('The faithful Telegram draft exceeds the configured length. Nothing was published; shorten prose without moving or removing images and links.');
  }
  return output;
}

function normalizeTelegramSpacing_(value) {
  return String(value || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n*[ \t]*(\[\[IMAGE_\d+\]\])[ \t]*\n*/g, '\n\n$1\n\n')
    .replace(/(^|\n)(\[\[B\]\][^\n]{1,140}\[\[\/B\]\])\n(?!\n)/g, '$1$2\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function normalizeProtectedMarkers_(value) {
  return String(value || '')
    .replace(/\[\[\s*IMAGE[_ -]?(\d+)\s*\]\]/gi, '[[IMAGE_$1]]')
    .replace(/\[\[\s*LINK[_ -]?(\d+)\s*\]\]/gi, '[[LINK_$1]]');
}

function protectedMarkerSequence_(value) {
  return normalizeProtectedMarkers_(value).match(/\[\[(?:IMAGE|LINK)_\d+\]\]|\[\[\/?(?:B|I)\]\]/g) || [];
}

// Images and links are the protected markers. Bold and italic markers are style and may legitimately change.
function imageAndLinkSequence_(value) {
  return protectedMarkerSequence_(value).filter(marker => /^\[\[(?:IMAGE|LINK)_/.test(marker));
}

function assertFaithfulMarkerStructure_(source, draft) {
  const expected = imageAndLinkSequence_(source);
  const actual = imageAndLinkSequence_(draft);
  if (expected.length === actual.length && expected.every((marker, index) => marker === actual[index])) return;
  const missing = expected.filter(marker => !actual.includes(marker));
  const unexpected = actual.filter(marker => !expected.includes(marker));
  const repeated = [...new Set(actual.filter((marker, index) => actual.indexOf(marker) !== index))];
  const parts = [];
  if (missing.length) parts.push('missing ' + missing.join(', '));
  if (unexpected.length) parts.push('not in the email ' + unexpected.join(', '));
  if (repeated.length) parts.push('repeated ' + repeated.join(', '));
  if (!parts.length) parts.push('in a different order: expected ' + expected.join(' ') + ', got ' + actual.join(' '));
  throw new Error('Protected image and link markers did not match the email (' + parts.join('; ') + '). Nothing was sent or marked processed.');
}

// Puts back images and links the rewrite dropped, and removes repeats, so the order matches the email.
function repairProtectedMarkers_(draft, source, links, images) {
  const expected = imageAndLinkSequence_(source);
  let output = normalizeProtectedMarkers_(String(draft || ''));
  const seen = {};
  output = output.replace(/\[\[(?:IMAGE|LINK)_\d+\]\]/g, marker => {
    if (seen[marker]) return '';
    seen[marker] = true;
    return marker;
  });
  // A run of images at the very end is a pile-up: take them off and place them by their neighbours below.
  const pileUp = output.match(/(?:\s*\[\[IMAGE_\d+\]\]\s*)+$/);
  if (pileUp) output = output.slice(0, pileUp.index);
  expected.forEach((marker, index) => {
    if (output.includes(marker)) return;
    const isImage = marker.indexOf('[[IMAGE_') === 0;
    const before = expected.slice(0, index).reverse().find(item => output.includes(item));
    const after = expected.slice(index + 1).find(item => output.includes(item));
    if (before) {
      const at = output.indexOf(before) + before.length;
      output = output.slice(0, at) + (isImage ? '\n' + marker + '\n' : ' ' + marker) + output.slice(at);
    } else if (after) {
      const at = output.indexOf(after);
      output = output.slice(0, at) + marker + (isImage ? '\n' : ' ') + output.slice(at);
    } else {
      output = output.trim() + (isImage ? '\n\n' : ' ') + marker;
    }
  });
  return output.replace(/[ \t]{2,}/g, ' ').replace(/ *\n */g, '\n').trim();
}

function ensureImageMarkers_(post, images) {
  let output = String(post || '').replace(/\[\[\s*IMAGE[_ -]?(\d+)\s*\]\]/gi, '[[IMAGE_$1]]');
  const trailing = output.match(/(?:\s*\[\[IMAGE_\d+\]\]\s*)+$/);
  const redistribute = {};
  if (trailing) {
    (trailing[0].match(/\[\[IMAGE_\d+\]\]/g) || []).forEach(marker => { redistribute[marker] = true; });
    output = output.slice(0, trailing.index).trim();
  }
  const missing = [];
  (images || []).forEach(image => {
    const marker = image.marker;
    const first = output.indexOf(marker);
    if (first < 0 || redistribute[marker]) missing.push(image);
    else {
      const before = output.slice(0, first + marker.length);
      const after = output.slice(first + marker.length).split(marker).join('');
      output = before + after;
    }
  });
  if (missing.length) output = interleaveMissingImages_(output, missing, images || []);
  return output.trim();
}

function interleaveMissingImages_(post, missingImages, allImages) {
  const blocks = String(post || '').split(/\n{2,}/).map(x => x.trim()).filter(Boolean);
  const textCount = Math.max(1, blocks.filter(block => !/^\[\[IMAGE_\d+\]\]$/.test(block)).length);
  missingImages.forEach(image => {
    const sourceIndex = Math.max(0, allImages.findIndex(item => item.marker === image.marker));
    const desiredTextPosition = Math.max(1, Math.ceil((sourceIndex + 1) * textCount / (Math.max(1, allImages.length) + 1)));
    let seenText = 0;
    let insertAt = blocks.length;
    for (let i = 0; i < blocks.length; i++) {
      if (!/^\[\[IMAGE_\d+\]\]$/.test(blocks[i])) seenText++;
      if (seenText >= desiredTextPosition) { insertAt = i + 1; break; }
    }
    while (insertAt < blocks.length && /^\[\[IMAGE_\d+\]\]$/.test(blocks[insertAt])) insertAt++;
    blocks.splice(insertAt, 0, image.marker);
  });
  return blocks.join('\n\n');
}

function ensureLinkMarkers_(post, links) {
  let output = String(post || '').replace(/\[\[\s*LINK[_ -]?(\d+)\s*\]\]/gi, '[[LINK_$1]]');
  (links || []).forEach(link => {
    const marker = link.marker;
    const first = output.indexOf(marker);
    if (first < 0) {
      const label = String(link.label || '').trim();
      const matchAt = label ? output.toLowerCase().indexOf(label.toLowerCase()) : -1;
      if (matchAt >= 0) {
        const insertAt = matchAt + label.length;
        output = output.slice(0, insertAt) + ' ' + marker + output.slice(insertAt);
      } else {
        output += '\n\nMore information: ' + marker;
      }
    }
    else {
      const before = output.slice(0, first + marker.length);
      const after = output.slice(first + marker.length).split(marker).join('');
      output = before + after;
    }
    output = removeDuplicateLinkLabel_(output, link);
  });
  return output.trim();
}

function removeDuplicateLinkLabel_(text, link) {
  const marker = String(link && link.marker || '');
  const label = String(link && link.label || '').trim();
  if (!marker || !label) return String(text || '');
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return String(text || '').replace(new RegExp(escaped + '[ \\t]*' + marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), marker);
}

function validateGemini_() {
  const settings = getSettings_();
  const key = requireProperty_(PropertiesService.getScriptProperties(), PROP.geminiKey);
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(settings.model) + '?key=' + encodeURIComponent(key);
  const response = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (response.getResponseCode() !== 200) throw new Error(describeHttpFailure_('Gemini', response.getResponseCode(), 1, response.getContentText()));
  const data = JSON.parse(response.getContentText());
  return { name: data.name, displayName: data.displayName };
}

function publishIdempotently_(messageId, post, images, links) {
  const settings = getSettings_();
  const props = PropertiesService.getScriptProperties();
  const key = 'PUBLISH_JOURNAL_' + messageId;
  const media = images || [];
  const preservedLinks = links || [];
  const publicationHash = digest_(post + '\n' + media.map(image => image.url).join('\n') + '\n' + preservedLinks.map(link => link.url).join('\n'));
  let journal = parseJson_(props.getProperty(key)) || { hash: publicationHash, mode: '', next: 0, sent: [] };
  if (journal.hash !== publicationHash) throw new Error('Publication journal exists but the proposed post or images changed. Manual review is required.');
  const resumed = journal.sent.length > 0;

  if (!journal.mode && media.length) {
    const rich = telegramTrySendRich_(post, media, preservedLinks);
    if (rich) {
      journal.mode = 'rich';
      journal.next = 1;
      journal.sent.push(rich.message_id);
      props.setProperty(key, JSON.stringify(journal));
    } else {
      journal.mode = 'ordered_sequence';
      props.setProperty(key, JSON.stringify(journal));
    }
  } else if (!journal.mode) {
    journal.mode = 'text';
    props.setProperty(key, JSON.stringify(journal));
  }

  if (journal.mode !== 'rich') {
    const items = buildFallbackPublicationItems_(post, media, settings.maxTelegramChars, preservedLinks);
    for (let i = journal.next || 0; i < items.length; i++) {
      const sent = items[i].type === 'photo'
          ? telegramSendPhoto_(items[i].url, null, items[i].originalUrl)
          : telegramSend_(items[i].text);
      journal.sent.push(sent.message_id);
      journal.next = i + 1;
      props.setProperty(key, JSON.stringify(journal));
    }
  }
  props.setProperty('PROCESSED_' + messageId, JSON.stringify({ at: new Date().toISOString(), telegramMessageIds: journal.sent }));
  return { messageIds: journal.sent, resumed: resumed };
}

function telegramTrySendRich_(post, images, links, chatIdOverride) {
  const props = PropertiesService.getScriptProperties();
  const token = requireProperty_(props, PROP.telegramToken);
  const chatId = String(chatIdOverride || requireProperty_(props, PROP.telegramChatId));
  const response = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/sendRichMessage', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    payload: JSON.stringify(Object.assign({ chat_id: chatId, rich_message: { html: buildTelegramRichHtml_(post, images, links) } }, telegramTopicOptions_(chatIdOverride)))
  });
  const code = response.getResponseCode();
  const data = parseJson_(response.getContentText()) || {};
  if (code >= 200 && code < 300 && data.ok && data.result && data.result.message_id) return data.result;
  if ((code === 400 || code === 404) && /(?:method|rich|unsupported|can't parse|failed to get http url content|not found)/i.test(String(data.description || ''))) return null;
  throw new Error(describeHttpFailure_('Telegram rich message', code, 1, response.getContentText()));
}

function buildTelegramRichHtml_(post, images, links) {
  const byMarker = {};
  (images || []).forEach(image => { byMarker[image.marker] = image; });
  return String(post || '').split(/(\[\[IMAGE_\d+\]\])/g).filter(Boolean).map(part => {
    const image = byMarker[part];
    if (image) return '<img src="' + escapeHtml_(image.url) + '"/>';
    // A heading that is alone on its line stays its own paragraph, as in the email.
    return part.replace(/(\[\[B\]\][^\n]*\[\[\/B\]\])\n/g, '$1\n\n').split(/\n{2,}/).map(paragraph => paragraph.trim()).filter(Boolean)
      .map(paragraph => richTextWithLinks_(paragraph, links).replace(/\n/g, '<br>')).join('<br><br>');
  }).join('');
}

function richTextWithLinks_(text, links) {
  const byMarker = {};
  (links || []).forEach(link => { byMarker[link.marker] = link; });
  return String(text || '').split(/(\[\[LINK_\d+\]\]|\[\[\/?(?:B|I)\]\])/g).filter(Boolean).map(part => {
    const link = byMarker[part];
    if (part === '[[B]]') return '<b>';
    if (part === '[[/B]]') return '</b>';
    if (part === '[[I]]') return '<i>';
    if (part === '[[/I]]') return '</i>';
    return link
      ? '<a href="' + escapeHtml_(link.url) + '">' + escapeHtml_(link.label || link.url) + '</a>'
      : escapeHtml_(part);
  }).join('');
}

function expandLinkMarkers_(text, links) {
  let output = String(text || '');
  (links || []).forEach(link => {
    const label = String(link.label || '').trim();
    const url = String(link.url || '').trim();
    const replacement = !label || label === url ? url : label + ': ' + url;
    output = output.split(link.marker).join(replacement);
  });
  return output;
}

function telegramTextHtml_(text, links) {
  return richTextWithLinks_(String(text || ''), links);
}

function buildFallbackPublicationItems_(post, images, limit, links) {
  const byMarker = {};
  (images || []).forEach(image => { byMarker[image.marker] = image; });
  const items = [];
  String(post || '').split(/(\[\[IMAGE_\d+\]\])/g).filter(Boolean).forEach(part => {
    if (byMarker[part]) items.push({ type: 'photo', url: byMarker[part].url, originalUrl: byMarker[part].originalUrl || '' });
    else splitTelegram_(part, limit).filter(Boolean).forEach(text => items.push({ type: 'text', text: telegramTextHtml_(text, links) }));
  });
  return items;
}

function telegramSendPhoto_(url, chatIdOverride, fallbackUrl) {
  const props = PropertiesService.getScriptProperties();
  const token = requireProperty_(props, PROP.telegramToken);
  const chatId = String(chatIdOverride || requireProperty_(props, PROP.telegramChatId));
  function sendPhotoUrl_(photoUrl) {
    const response = fetchWithRetry_('https://api.telegram.org/bot' + token + '/sendPhoto', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify(Object.assign({ chat_id: chatId, photo: photoUrl }, telegramTopicOptions_(chatIdOverride)))
    }, 'Telegram');
    const data = JSON.parse(response.getContentText());
    if (!data.ok || !data.result || !data.result.message_id) throw new Error('Telegram did not confirm image publication.');
    return data.result;
  }
  try {
    return sendPhotoUrl_(url);
  } catch (error) {
    if (fallbackUrl && fallbackUrl !== url) return sendPhotoUrl_(fallbackUrl);
    throw error;
  }
}

// Optional forum topic for the production group. Test destinations never use it,
// and the General topic (1) is omitted because Telegram rejects it as a thread.
function telegramTopicOptions_(chatIdOverride) {
  if (chatIdOverride) return {};
  const threadId = Number(PropertiesService.getScriptProperties().getProperty(PROP.telegramThreadId) || 0);
  return threadId > 1 ? { message_thread_id: threadId } : {};
}

function telegramSend_(text, chatIdOverride) {
  const props = PropertiesService.getScriptProperties();
  const token = requireProperty_(props, PROP.telegramToken);
  const chatId = String(chatIdOverride || requireProperty_(props, PROP.telegramChatId));
  const url = 'https://api.telegram.org/bot' + token + '/sendMessage';
  const response = fetchWithRetry_(url, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    payload: JSON.stringify(Object.assign({ chat_id: chatId, text: text, parse_mode: 'HTML', disable_web_page_preview: true }, telegramTopicOptions_(chatIdOverride)))
  }, 'Telegram');
  const data = JSON.parse(response.getContentText());
  if (!data.ok || !data.result || !data.result.message_id) throw new Error('Telegram did not confirm publication.');
  return data.result;
}

function telegramGetMe_() {
  const token = requireProperty_(PropertiesService.getScriptProperties(), PROP.telegramToken);
  const response = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/getMe', { muteHttpExceptions: true });
  const data = JSON.parse(response.getContentText());
  if (!data.ok) throw new Error('Telegram bot token validation failed.');
  return { id: data.result.id, username: data.result.username, name: data.result.first_name };
}

function telegramGetChat_(chatIdOverride) {
  const props = PropertiesService.getScriptProperties();
  const token = requireProperty_(props, PROP.telegramToken);
  const chatId = String(chatIdOverride || requireProperty_(props, PROP.telegramChatId));
  const response = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/getChat?chat_id=' + encodeURIComponent(chatId), { muteHttpExceptions: true });
  const data = JSON.parse(response.getContentText());
  if (!data.ok) throw new Error('Telegram destination validation failed.');
  const chat = data.result || {};
  const info = {
    id: chat.id,
    type: chat.type,
    title: chat.title || chat.username || '',
    username: chat.username ? '@' + chat.username : '',
    description: chat.description || '',
    inviteLink: chat.invite_link || '',
    protectedContent: Boolean(chat.has_protected_content),
    slowModeSeconds: chat.slow_mode_delay || 0,
    memberCount: null,
    botStatus: '',
    canPostMessages: null,
    canEditMessages: null,
    canDeleteMessages: null,
    canInviteUsers: null
  };
  try {
    const countResponse = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/getChatMemberCount?chat_id=' + encodeURIComponent(chatId), { muteHttpExceptions: true });
    const countData = parseJson_(countResponse.getContentText()) || {};
    if (countData.ok) info.memberCount = countData.result;
  } catch (_) {}
  try {
    const bot = telegramGetMe_();
    const memberResponse = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/getChatMember?chat_id=' + encodeURIComponent(chatId) + '&user_id=' + encodeURIComponent(bot.id), { muteHttpExceptions: true });
    const memberData = parseJson_(memberResponse.getContentText()) || {};
    if (memberData.ok && memberData.result) {
      info.botStatus = memberData.result.status || '';
      ['can_post_messages', 'can_edit_messages', 'can_delete_messages', 'can_invite_users'].forEach(key => {
        const mapped = key.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
        info[mapped] = memberData.result[key] === undefined ? null : Boolean(memberData.result[key]);
      });
    }
  } catch (_) {}
  return info;
}

function fetchWithRetry_(url, options, serviceName) {
  const settings = getSettings_();
  let response;
  for (let attempt = 1; attempt <= settings.maxRetries; attempt++) {
    response = UrlFetchApp.fetch(url, options);
    const code = response.getResponseCode();
    if (code >= 200 && code < 300) return response;
    if (attempt === settings.maxRetries || ![408, 429, 500, 502, 503, 504].includes(code)) {
      const failure = new Error(describeHttpFailure_(serviceName, code, attempt, response.getContentText()));
      failure.httpCode = code;
      throw failure;
    }
    Utilities.sleep(Math.pow(2, attempt - 1) * 1000 + Math.floor(Math.random() * 300));
  }
  return response;
}

// Explains an HTTP failure in plain words, with the service's own message and secrets removed.
function describeHttpFailure_(serviceName, code, attempts, body) {
  const meanings = {
    400: 'the request was rejected as invalid. Check the model name and settings.',
    401: 'access was refused. Check that the API key or bot token is valid.',
    403: 'access was refused. Check that the API key is valid and the service is enabled for it.',
    404: 'not found. Check the model name and the bot or chat settings.',
    408: 'the request timed out.',
    429: 'this account has hit its usage limit or request rate for this service. Wait, then try again later.',
    500: 'the service had an internal error on Google\'s side. This is not caused by your account.',
    502: 'the service is temporarily unavailable on Google\'s side. This is not caused by your account.',
    503: 'the service is overloaded or unavailable for everyone at the moment. This is not your account\'s usage limit.',
    504: 'the service timed out on Google\'s side. This is not caused by your account.'
  };
  const parsed = parseJson_(body) || {};
  const detail = String((parsed.error && parsed.error.message) || parsed.description || '')
    .replace(/key=[^&\s"']+/gi, 'key=[redacted]')
    .replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot[redacted]')
    .slice(0, 300);
  const tries = attempts > 1 ? ' The app tried ' + attempts + ' times.' : '';
  return serviceName + ' request failed (HTTP ' + code + '): ' + (meanings[code] || 'the service returned an unexpected response.') + tries + (detail ? ' Message from ' + serviceName + ': "' + detail + '"' : '');
}

// Adds the step that failed, and states what was and was not changed.
function stageError_(stage, error) {
  return new Error(stage + ' failed. ' + (error && error.message ? error.message : String(error)) + ' Gmail was not changed and nothing was sent to Telegram.');
}

function splitTelegram_(text, limit) {
  const clean = String(text || '').trim();
  if (clean.length <= limit) return [clean];
  const chunks = [];
  let rest = clean;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf('\n\n', limit);
    if (cut < Math.floor(limit * 0.6)) cut = rest.lastIndexOf('\n', limit);
    if (cut < Math.floor(limit * 0.6)) cut = rest.lastIndexOf(' ', limit);
    if (cut < 1) cut = limit;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

function intelligentlyTrim_(text, limit) {
  let cut = text.slice(0, limit - 1);
  const boundary = Math.max(cut.lastIndexOf('\n\n'), cut.lastIndexOf('. '));
  if (boundary > limit * 0.7) cut = cut.slice(0, boundary + 1);
  return cut.trim() + '…';
}

function isProcessed_(messageId) {
  return Boolean(PropertiesService.getScriptProperties().getProperty('PROCESSED_' + messageId));
}

function ensureProcessedLabel_(message) {
  const name = getSettings_().processedLabel;
  const label = GmailApp.getUserLabelByName(name) || GmailApp.createLabel(name);
  message.getThread().addLabel(label);
}

function clearErrorLabel_(message) {
  const label = GmailApp.getUserLabelByName(getSettings_().errorLabel);
  if (label) message.getThread().removeLabel(label);
}

function removeAutomationTriggers_() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'scheduledRun').forEach(t => ScriptApp.deleteTrigger(t));
}

function requireProperty_(props, name) {
  const value = props.getProperty(name);
  if (!value) throw new Error('Missing required Script Property: ' + name);
  return value;
}

function stripTags_(value) { return String(value || '').replace(/<[^>]+>/g, ' '); }
function isTrackingUrl_(value) { return /(?:(?:^|\/\/)(?:[^/]+\.)?(?:mlsend\.com|mailerlite\.com)\b|unsubscribe|mailto:)/i.test(String(value || '')) || isClickWrapperUrl_(value); }
// Click-tracking redirects, such as https://email.kjbm.steverother.org/c/<token>. Their label is kept as a hyperlink; the address is never shown.
function isClickWrapperUrl_(value) { return /^https:\/\/(?:[^/]+\.)?kjbm\.steverother\.org\/c\//i.test(String(value || '').trim()); }
function isUsefulNewsletterLink_(url, label) {
  const value = String(url || '').trim();
  const text = String(label || '').trim();
  if (!/^https:\/\//i.test(value)) return false;
  const meaningfulLabel = text.length >= 4 && !/^(?:click here|read more|learn more|website|link)$/i.test(text) && !/^https?:\/\//i.test(text);
  const buttonLabel = text.length >= 2 && !/^https?:\/\//i.test(text);
  if (isClickWrapperUrl_(value) && buttonLabel) return !/^(?:unsubscribe|manage preferences|share|forward)$/i.test(text);
  if (isTrackingUrl_(value) && !((/(?:^|\.)mlsend\.com\//i.test(value) || isClickWrapperUrl_(value)) && meaningfulLabel)) return false;
  if (/\b(?:facebook|instagram|youtube|twitter|linkedin|pinterest)\.com\b/i.test(value) && /^(?:facebook|instagram|youtube|x|twitter|linkedin|pinterest)?$/i.test(text)) return false;
  return !/^(?:unsubscribe|manage preferences|view in browser|share|forward)$/i.test(text);
}
function sanitizeOriginalEmailPreview_(html) {
  let value = String(html || '').slice(0, 180000);
  value = value
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(?:script|iframe|object|embed|form|button)\b[\s\S]*?<\/(?:script|iframe|object|embed|form|button)>/gi, '')
    .replace(/<(?:script|iframe|object|embed|form|input|button)\b[^>]*\/?>/gi, '')
    .replace(/<meta\b[^>]*http-equiv=["']?refresh["']?[^>]*>/gi, '')
    .replace(/@import\s+url\([^)]*\)\s*;?/gi, '')
    .replace(/\s+on\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/<img\b[^>]*(?:class=["'][^"']*open_img[^"']*["']|width=["']?1["']?[^>]*height=["']?1["']?|height=["']?0["']?)[^>]*>/gi, '')
    .replace(/\s+href\s*=\s*(?:"[^"]*"|'[^']*')/gi, ' href="#"')
    .replace(/\s+target\s*=\s*(?:"[^"]*"|'[^']*')/gi, '');
  const guard = '<style>html,body{margin:0!important;padding:0!important;background:#fff!important;overflow-x:auto}a{cursor:default!important}img{max-width:100%;height:auto}body{pointer-events:none}</style>';
  return value.replace(/<head[^>]*>/i, '$&' + guard);
}
function stripTrackingUrlsFromPost_(post) {
  return String(post || '').replace(/https?:\/\/[^\s<>()]+/gi, function(url) {
    return isTrackingUrl_(url.replace(/[.,;:!?]+$/, '')) ? '' : url;
  }).replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}
function escapeHtml_(value) { return String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;'); }
function escapeRegex_(value) { return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function parseJson_(value) { try { return value ? JSON.parse(value) : null; } catch (_) { return null; } }
function digest_(value) { return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value)).replace(/=+$/, ''); }

function decodeHtmlEntities_(value) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return String(value || '').replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos|nbsp);/gi, function(_, entity) {
    if (entity.charAt(0) === '#') {
      const hex = entity.charAt(1).toLowerCase() === 'x';
      const code = parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      return isFinite(code) ? String.fromCharCode(code) : _;
    }
    return named[entity.toLowerCase()] || _;
  });
}

function getSettings_() {
  const props = PropertiesService.getScriptProperties();
  const saved = parseJson_(props.getProperty('UI_CONFIG')) || {};
  const settings = sanitizeSettings_(Object.assign({}, CONFIG, saved));
  const chosen = String(props.getProperty(PROP.newsletterSender) || '').trim().toLowerCase();
  if (chosen) {
    settings.sender = chosen;
    settings.gmailQuery = 'from:' + chosen + ' newer_than:180d -in:spam -in:trash';
  }
  return settings;
}

function sanitizeSettings_(input) {
  const defaults = CONFIG;
  const sender = defaults.sender;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sender)) throw new Error('Newsletter sender must be a valid email address.');
  const triggerMinutes = 1440;
  return {
    sender: sender,
    processedLabel: String(input.processedLabel || defaults.processedLabel).trim(),
    errorLabel: String(input.errorLabel || defaults.errorLabel).trim(),
    gmailQuery: 'from:' + sender + ' newer_than:180d -in:spam -in:trash',
    model: String(input.model || defaults.model).trim(),
    fallbackModels: defaults.fallbackModels,
    maxSourceChars: clamp_(Number(input.maxSourceChars), 2000, 50000, defaults.maxSourceChars),
    minimumSourceChars: clamp_(Number(input.minimumSourceChars), 100, 5000, 250),
    maxTelegramChars: clamp_(Number(input.maxTelegramChars), 1000, 4000, defaults.maxTelegramChars),
    maxNewsletterImages: clamp_(Number(input.maxNewsletterImages), 1, 10, defaults.maxNewsletterImages),
    maxNewsletterLinks: clamp_(Number(input.maxNewsletterLinks), 1, 50, defaults.maxNewsletterLinks),
    triggerEveryMinutes: triggerMinutes,
    maxRetries: clamp_(Number(input.maxRetries), 1, 5, defaults.maxRetries),
    rewritePrompt: String(input.rewritePrompt || defaults.rewritePrompt).trim(),
    stripBefore: String(input.stripBefore || '').trim(),
    stripAfter: String(input.stripAfter || '').trim(),
    removePatterns: String(input.removePatterns || '').trim(),
    postPrefix: String(input.postPrefix || '').trim(),
    postSuffix: String(input.postSuffix || '').trim(),
    testMessageId: String(input.testMessageId || PropertiesService.getScriptProperties().getProperty(PROP.testMessageId) || defaults.testMessageId).trim(),
    telegramChatId: String(input.telegramChatId || PropertiesService.getScriptProperties().getProperty(PROP.telegramChatId) || '').trim(),
    testTelegramChatId: String(input.testTelegramChatId || PropertiesService.getScriptProperties().getProperty(PROP.testTelegramChatId) || PropertiesService.getScriptProperties().getProperty(PROP.telegramChatId) || '').trim()
  };
}

function applyCustomParsing_(text, settings) {
  let value = String(text || '');
  if (settings.stripBefore) {
    const start = value.toLowerCase().indexOf(settings.stripBefore.toLowerCase());
    if (start >= 0) value = value.slice(start + settings.stripBefore.length);
  }
  if (settings.stripAfter) {
    const end = value.toLowerCase().indexOf(settings.stripAfter.toLowerCase());
    if (end >= 0) value = value.slice(0, end);
  }
  if (settings.removePatterns) {
    settings.removePatterns.split('\n').map(x => x.trim()).filter(Boolean).forEach(pattern => {
      try { value = value.replace(new RegExp(pattern, 'gim'), ' '); }
      catch (_) { throw new Error('Invalid removal pattern: ' + pattern); }
    });
  }
  return value.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function clamp_(value, min, max, fallback) {
  return isFinite(value) && value >= min && value <= max ? Math.round(value) : fallback;
}
