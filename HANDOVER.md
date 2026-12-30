# Full handover

Updated: 15 December 2026

## Can another coding agent continue from GitHub alone?

Yes for development, testing, documentation, and automated deployment. The repository contains the complete application source and the deployment workflow. It is deliberately not a backup of private runtime data or credentials.

| Component | In GitHub? | Where it lives / what Claude needs |
| --- | --- | --- |
| Apps Script backend | Yes | `Code.gs` |
| Private dashboard | Yes | `Index.html` |
| Apps Script manifest and OAuth scopes | Yes | `appsscript.json` |
| Automated tests | Yes | `tests.js` |
| Deployment workflow | Yes | `.github/workflows/deploy-apps-script.yml` |
| Architecture, status and safety rules | Yes | `HANDOVER.md`, `README.md`, `AGENTS.md`, `CLAUDE.md` |
| Gemini API key | No, intentionally | Apps Script Script Properties |
| Telegram bot token and private chat IDs | No, intentionally | Apps Script Script Properties |
| Gmail messages, message IDs and previews | No, intentionally | Gmail and Apps Script private runtime state |
| Apps Script project/deployment IDs and clasp OAuth | Not in source | Encrypted GitHub Actions secrets |
| Live/test mode, trigger state and duplicate journals | No, intentionally | Apps Script properties and triggers |

Claude can therefore clone the repository, read `CLAUDE.md`, change and test the code, and push to `main`. With authorized GitHub access, the existing workflow deploys source changes to the existing Apps Script project. To inspect the authenticated dashboard, Gmail samples, Script Properties, Apps Script execution logs, or Telegram results, Claude also needs access to the owner's signed-in browser or the corresponding authorized service—not copied secrets.

## Outcome and current state

The implementation is a private Google Apps Script web app that runs in Google's cloud. It reads a narrowly identified Espavo newsletter from Gmail, extracts text/images/links, rewrites it with Gemini, and publishes it through the Telegram Bot API only after safety conditions pass.

The deployed Apps Script project already exists and its secrets remain in Script Properties. The repository intentionally contains no secrets and no stored newsletter body.

| Item | Current state |
| --- | --- |
| Apps Script project | Created and authenticated as the owner's Google account |
| Private dashboard | Version 29 deployed automatically to the valid private web-app deployment on 27 October 2026 |
| Gmail account | Connected through Apps Script authorization |
| Newsletter sender | `mailmanager@kjbm.steverother.org` (fixed in code; saved dashboard values are ignored for now) |
| Historical sample | Configured privately in `TEST_MESSAGE_ID` |
| Telegram bot | `@steve_newsletter_bot` |
| Telegram destination | Test group configured in Script Properties; numeric ID deliberately excluded from this public repository |
| Gemini | API key configured in Script Properties; value excluded from the repository |
| Historical dry run | Version 9 dry run succeeded in 6 seconds with 8 images and 12 useful labelled links |
| Test Telegram publication | Not yet performed for the current rich-message/link build |
| Controlled live publication | Not yet performed |
| Duplicate-prevention live check | Not yet performed |
| Live mode | Off at last verified state |
| Scheduled trigger | Off at last verified state |

Version 29 presents testing as three compact tabs: Find & generate, Preview & compare, and Send test. The original email expands beside the Telegram rendering, optional editing is collapsed, spacing is normalized, and circular cut-outs use uncompressed PNG uploads. Telegram bot setup and automatic-publishing explanations are available as in-page help pop-ups. A dedicated Automatic publishing page shows Gmail, Gemini, bot, production destination, controlled-publication, duplicate-prevention, and cloud-trigger readiness. The trigger cannot be installed until the controlled live send and duplicate-prevention rerun have both succeeded. The configured trigger now runs once daily around 9am London time when enabled.

The original-email pane is a sandboxed rendering of the actual Gmail HTML (`sanitizeOriginalEmailPreview_` in `Code.gs`, displayed in a no-script iframe in `Index.html`). It preserves the newsletter's 640 px card layout, inline colours, spacing, headings, images and styled CTA buttons while removing scripts, forms, frames, inline event handlers, meta refresh, tracking pixels and active navigation. Meaningfully labelled MailerLite CTA redirects may be retained as protected links (maximum 12), while raw tracking URLs remain hidden from the post body. Regression coverage for these removals is in `tests.js`.

## Application version

`APP_VERSION` in `Code.gs` is the application version (semantic `MAJOR.MINOR.PATCH`). It is shown beside the dashboard title and checked by `tests.js`. Increase it with every change: patch for fixes and small edits, minor for new features, major for breaking changes. The current version is **1.0.51**. Apps Script's own deployment number (for example Version 29) is separate.

## Resources

- GitHub: <https://github.com/granterogers/steve-rother-email2telegram>
- The Apps Script project ID, editor URL, private web-app URL, Gmail account, Gmail message IDs, Telegram destination ID, and credentials are deliberately retained only in the owner's private Google configuration.

The valid owner-only web-app deployment serves Apps Script Version 29. GitHub Actions pushes source, creates a version, and updates this deployment automatically when Apps Script source changes on `main`. The manifest explicitly retains the private web-app entry point. A separate historical deployment without a web-app entry point was mistakenly updated to Version 19 and must not be used as the production deployment target.

## Architecture

```mermaid
flowchart TD
    A["Daily Apps Script trigger"] --> B["Strict Gmail Inbox match"]
    B --> C["Extract text, links and images"]
    C --> D["Gemini rewrite with protected markers"]
    D --> E["Telegram publication"]
    E --> F{"Every Telegram item confirmed?"}
    F -- No --> G["Keep Gmail unprocessed; retry safely"]
    F -- Yes --> H["Record journal and label Gmail processed"]
```

1. A once-daily Apps Script trigger calls `scheduledRun` around 9am London time when enabled.
2. Gmail candidates come from a narrow sender query.
3. `isNewsletter_` matches only an exact From address in `CONFIG.senders`: `mailmanager@kjbm.steverother.org` (owner decision in version 1.0.17) and `steverother@substack.com` (added by the owner in version 1.0.51). The bulk-newsletter header checks in `newsletterChecks_` are reported for diagnosis only.
4. The extractor removes boilerplate and trackers while retaining meaningful images and editorial links in source order.
5. Images and links become protected markers before the cleaned text is sent to Gemini.
6. Gemini rewrites within a bounded prompt/output budget.
7. Deterministic post-processing restores any missing marker and removes duplicate marker occurrences.
8. Telegram `sendRichMessage` is attempted first, producing interleaved paragraphs, images, and clickable links in one rich message.
9. If rich messages are rejected, the publisher falls back to ordered text/photo messages; link markers expand to labelled full URLs.
10. A per-Gmail-message journal stores every confirmed Telegram message ID and next position so retries resume safely.
11. Only after Telegram success is recorded does the workflow store `PROCESSED_<gmailMessageId>` and apply the Gmail label `Espavo/Telegram-Processed`.

## Safety model

- `LIVE_MODE=false` blocks scheduled publication.
- Dry-run TEST MODE calls Gemini but neither Telegram nor Gmail mutation.
- Dashboard test publication requires an explicit confirmation phrase and never marks Gmail processed.
- The first production publication requires `LIVE_APPROVED_MESSAGE_ID` to exactly match the approved Gmail item.
- A script lock prevents overlapping executions.
- Retry/backoff is bounded.
- Processing is idempotent through both the publication journal and processed record.
- Secrets are read only from Apps Script Script Properties.
- Logs avoid tokens and raw API responses. Dry-run output is intentionally visible for editorial review.

## Script Properties

Manage these under **Apps Script → Project Settings → Script properties** or through the private dashboard where supported.

| Property | Required value/state |
| --- | --- |
| `GEMINI_API_KEY` | Existing Gemini key; never commit it |
| `TELEGRAM_BOT_TOKEN` | Existing BotFather token; never commit it |
| `TELEGRAM_CHAT_ID` | Numeric test group/channel ID; never commit it in this public repository |
| `TEST_TELEGRAM_CHAT_ID` | Optional test-only group/channel ID; changing it does not alter production |
| `TELEGRAM_THREAD_ID` | Optional forum topic ID inside the live group. Set it in **Connections → Topic inside that group**. Blank or `1` (General) posts to the group itself. Live posts only; never used for test destinations |
| `TELEGRAM_REGISTRY` | Saved list of groups and topics the bot has seen. Filled by **Refresh my groups**, so names stay available after Telegram's recent updates expire. Contains group names and IDs, so it stays private |
| `TEST_MESSAGE_ID` | The privately selected historical Gmail message ID |
| `LIVE_MODE` | Keep `false` until the controlled publication is approved |
| `LIVE_APPROVED_MESSAGE_ID` | Blank except during the one-item controlled release |
| `UI_CONFIG` | Dashboard-managed parsing and formatting settings |
| `LAST_TEST_RESULT` | Latest stored dry-run preview; contains newsletter-derived content and remains private |

## Exact continuation sequence

1. Ensure the Apps Script editor contains the repository versions of `Code.gs` and `Index.html`, and the manifest matches `appsscript.json`.
2. Create a new web-app deployment/version, keeping **Execute as: Me** and **Who has access: Only myself**.
3. Open the private dashboard and run **Validate connections**.
4. Click **Scan my inbox**, choose one or more verified newsletters, and click **Generate selected previews**. Only active Inbox messages are scanned; archived, Spam, and Trash messages are excluded. This sends only the selected newsletter content to the configured Gemini API; it does not contact Telegram or modify Gmail.
5. Confirm every preview displays real images, clickable event/source links, and no unresolved `[[IMAGE_n]]` or `[[LINK_n]]` placeholders.
6. Choose the **Telegram test destination** using discovery or a known group/channel ID. This setting is separate from production.
7. Send previews individually or use **Send all generated previews**. Confirm the messages in Telegram and verify Gmail remains unlabelled.
8. If approved for production, call `approveExactlyOneMessageForLivePublication('<approved Gmail message ID>')` using the private ID shown in the dashboard.
9. Run `runApprovedMessageOnce`. Confirm Telegram success, then confirm the Gmail processed label appears.
10. Run `runApprovedMessageOnce` again and verify the result is `duplicate_prevented` with no second Telegram publication.
11. Only after all checks pass, run `installHourlyTrigger`. The legacy function name now installs the once-daily schedule.

Steps 2, 4, 7, 8, 9, and 11 are deliberate authorization/publication gates and should not be automated past without the owner's explicit approval at the time.

## Dashboard behavior

- **Parsing & writing** edits sender/query boundaries, cleanup patterns, prompt, model, length, and image count.
- **Connections** stores keys in Script Properties, discovers Telegram groups, and validates Gmail/Gemini/Telegram configuration.
- **Test preview** scans only the active Inbox using production-grade identification, supports selecting up to ten newsletters, and renders each final Telegram rich message—not placeholder tokens—including direct clickable hyperlinks and images distributed through the post.
- Each preview carries a server-generated signature; edited or stale payloads are refused by the test-send endpoint.
- A separate customizable test destination can be selected from groups/channels visible to the bot without changing the production destination. The dashboard shows its readable Telegram title/type as well as the underlying ID.
- Individual and send-all test actions require in-page confirmation and never mark Gmail processed.

## Deployment notes

The GitHub repository is the canonical source. `.github/workflows/deploy-apps-script.yml` deploys source changes on `main` through authenticated `clasp`. The project ID, existing deployment ID, and clasp credential are stored as encrypted GitHub Actions secrets; `.clasp.json` and OAuth credentials are never committed.

When deploying manually:

1. Open **Deploy → Manage deployments**.
2. Edit the web-app deployment.
3. Select **New version**.
4. Keep owner-only access and execute-as-owner unchanged.
5. Deploy and verify the existing `/exec` URL.

## Operations and troubleshooting

- Dashboard status cards show whether Gemini, Telegram, destination, live mode, and cloud schedule are ready.
- Apps Script **Executions** is the primary log location.
- `validateConfiguration()` checks current bot, destination, model, trigger, and safety state.
- If Telegram cannot fetch an external image URL, rich publication falls back only for recognized compatibility errors; other failures stop processing and leave Gmail unprocessed.
- If a Telegram sequence partially succeeds, rerun the same item. The journal resumes after the last confirmed message.
- If Gemini returns no content or reaches the output cap, nothing is published.
- If a newsletter fails strict identification, it is ignored or receives the error path rather than being broadly published.
- To stop all unattended activity, run `disableAutomation()`.

## Editing guide

- Rewrite style: dashboard **Rewrite instructions** or `CONFIG.rewritePrompt`.
- Parsing boundaries/removal patterns: dashboard **Parsing & writing**.
- Model: dashboard **Gemini model** or `CONFIG.model`.
- Formatting: `rewriteWithGemini_`, `buildTelegramRichHtml_`, and `Index.html` preview renderer.
- Link behavior: `htmlToImageAwareText_`, `ensureLinkMarkers_`, `richTextWithLinks_`, and `expandLinkMarkers_`.
- Image behavior: `newsletterImageFromTag_`, `ensureImageMarkers_`, and Telegram rich/fallback builders. Circular images are cut by weserv to an 800 px opaque JPEG on white (`mask=circle&mbg=ffffff&output=jpg`, from `circularTransparentImageUrl_`). `mbg` is the parameter that fills the masked corners; `bg` does not apply to JPEG output and leaves corners black. Circles then go through the same rich post as every other image, so they stay inline and in source order. A bold line on its own (a heading) is its own paragraph. Link previews are disabled on text messages (`disable_web_page_preview`). The 1.0.2 PNG-document route has been removed.

To see what the publisher will send, run `node tools/telegram-preview/render.js`. It writes `email.png`, `telegram-rich.png` and `telegram-ordered.png` to `tools/telegram-preview/out/`. The renderer uses the real builders from `Code.gs` and placeholder artwork, so it shows layout and content order, not Telegram's exact styling. Only a real test send shows the true Telegram rendering.
- Schedule: once daily around 9am London time, configured in `installHourlyTrigger`; reinstall the trigger after changing it.

## Verification already completed

Local checks completed successfully on 28 October 2026 (includes the publishing fidelity regression tests) (Node 22, working tree at `e45e226` plus the sanitizer regression test):

```text
node --check < Code.gs
node tests.js
All local helper tests passed.
```

Those tests cover boilerplate cleanup, labelled redirect preservation, useful-link metadata, image filtering and order, protected markers, rich Telegram HTML, ordered fallback, message chunking, trimming, tracking-URL classification, and digest stability.

## Known remaining work

- Regenerate a preview in Version 29 and use the Automatic publishing page to perform the controlled production send, duplicate-prevention check, and trigger installation when the final output and production destination are approved.
- The faithful original-email rendering and editable rich Telegram preview were visually verified side by side for that sample.
- Choose a test-only Telegram destination and inspect both individual and send-all rendering.
- Perform the one-item controlled production test only after editorial approval.
- Verify duplicate prevention with a second run.
- Install the once-daily trigger only after the controlled publication passes.

Until those items are complete, the system should remain in TEST MODE with no production trigger.

## Version history

Every change bumps `APP_VERSION` and adds a line here.

| Version | Change |
| --- | --- |
| 1.0.0 | Baseline before the version display was added. |
| 1.0.1 | Version shown in the dashboard header. |
| 1.0.2 | Circular images sent as JPEG (later reverted in 1.0.4). |
| 1.0.3 | Link previews turned off for text messages. |
| 1.0.4 | Publisher restored to its earlier behaviour; publishing fidelity tests added. |
| 1.0.5 | Circle mask uses `mbg` so corners are white in JPEG. |
| 1.0.6 | Circles stay inline in the rich post; a lone bold heading is its own paragraph. |
| 1.0.7 | Blank lines carried into the rich post. |
| 1.0.8 | Optional forum topic for live posts (`TELEGRAM_THREAD_ID`). |
| 1.0.9 | Topic can be set by pasting a message link from the topic. |
| 1.0.10 | Topic picker lists topics the bot has seen. |
| 1.0.11 | Groups and topics saved so names persist; simplified group selection. |
| 1.0.12 | Setup steps corrected: a non-admin bot can post and needs `/start@bot` to be seen. |
| 1.0.13 | "Check what Telegram can see" read-only diagnostic. |
| 1.0.14 | Version history added to the handover. |
| 1.0.51 | Accepted newsletter senders are now a list, `CONFIG.senders`. `steverother@substack.com` was added at the owner's request. Matching is still an exact address match, and the Gmail search covers every address in the list.
| 1.0.50 | Adds the `userinfo.email` permission to the manifest. The dashboard reads the signed-in account with `Session.getEffectiveUser()`, which needs that permission; without it the page showed "Specified permissions are not sufficient". After deploying, open the dashboard and approve the permission prompt once.
| 1.0.49 | Remove approval is always shown on each preview (disabled when nothing is approved), so it can be found.
| 1.0.48 | Copy for Substack never copies a tracking address, even if one is in the preview text (`removeTrackingAddresses` in `Index.html`). Test added.
| 1.0.47 | Copy for Substack rebuilt for a single paste. Each picture is given to Substack as its public https address when the server can fetch it as an image; a picture on a Google-hosted address is embedded only as a fallback (up to 2 MB); anything else is marked for manual adding. The HTML is minimal (paragraphs, line breaks, figures, bold, italic, links) with no styles, classes or empty paragraphs, and has a plain-text copy. The success message says how many pictures went in as public links, embedded, or missing. Test added to tests.js and to tools/verify/substack-paste.js. |
| 1.0.23 | Failures now say which step failed, what the HTTP code means, how many attempts were made, the service's own message with keys and tokens removed, and that Gmail was not changed and nothing was sent to Telegram. |
| 1.0.22 | Fixed a bug that deleted the whole body of newsletters wrapped in Outlook reveal comments (`<!--[if !mso]>-->` ... `<!--<![endif]-->`). All button links in the sample newsletter are now kept. The postal footer lines are removed as boilerplate. |
| 1.0.21 | Link tags are normalised before extraction, so spaces around =, single quotes, uppercase and unquoted href values all become links. |
| 1.0.20 | TikTok and LinkedIn footer links are treated as boilerplate. "Show the links found in the newest newsletter" now also lists link tags whose address is not a plain http(s) link, with the address reduced to its host. |
| 1.0.19 | Buttons whose label is an image keep the image's alt text as their label. Buttons to the same address with different labels both stay links. Read-only "Show the links found in the newest newsletter" diagnostic lists every link and why it was kept or dropped. |
| 1.0.18 | Click-tracking links on the newsletter's own domain (`kjbm.steverother.org/c/...`) are hyperlinks with their button label only, so no raw tracking address appears. Links whose label is a URL are dropped. "View in Web Browser" is removed. |
| 1.0.17 | Matching now requires only the exact sender address, at the owner's request. Header checks are diagnostic only. The sender match compares the full address, so look-alike addresses are rejected. |
| 1.0.16 | Read-only "Why is my newsletter not found?" diagnostic in Connections. Matching is split into named checks so a mismatch shows which check failed. |
| 1.0.15 | Newsletter sender changed to `mailmanager@kjbm.steverother.org` (fixed in code). DKIM accepts that subdomain or its parent `steverother.org`. Counters such as "Day 12 of 30" or a lone "#12" are removed before rewriting. |


## Testing feedback workflow

Each test run is saved as a folder under `feedback-local/` (not committed: AGENTS.md forbids committing newsletter content). The folder holds `email.eml` (the test email as saved from Gmail), `observed.txt` (the Telegram text seen for it) and `notes.md` (feedback). Run `node tools/feedback/compare.js feedback-local/<run>` to write `generated-post.txt`, `generated-links.txt` and `report.txt`, and compare them with the observed text.


## Substack (draft-only)

The Substack card in the send step has **Copy for Substack**, which copies the first preview as formatted HTML for one paste into a new Substack post. The API draft function (saveSubstackDraftFromPreview) remains in the code but is not on the page.

Original draft note: It creates unpublished drafts only. Nothing is published, scheduled or emailed to subscribers, and Gmail is not changed. The code refuses any publish or schedule request.

Setup: in Connections, enter the publication address (for example https://yourname.substack.com) and the substack.sid session cookie from a signed-in browser. Both are stored in Script Properties. The cookie expires, so it may need replacing. The endpoints are unofficial (see docs/SUBSTACK_RESEARCH.md).


## Model fallback

The rewrite tries CONFIG.model first, then each name in CONFIG.fallbackModels. Each model gets the usual retries. The fallback names are not verified against the live API from here: a name that does not exist returns 404 and is skipped, and the error lists the models tried. All models share one Gemini key, so a daily quota exhausted on the account fails all of them; a second provider would need its own key.


## Checks for the Substack copy

### Manual check in a Substack draft (owner, after deployment)

The automated checks cannot sign in to Substack, so this has not been tested in Substack's own editor. Do this in Chrome or Edge on Windows:

1. Open the dashboard, make a preview, approve it, choose the Substack channel and press **Copy for Substack**.
2. Read the message. It gives the number of pictures linked publicly, embedded and missing.
3. Open a **new** post in Substack. Do not publish or schedule it.
4. Click in the body and press Ctrl+V once.
5. Check that every picture is present and in the same order as the email.
6. Check paragraphs, bold, italic and link labels. Links must not show raw tracking addresses.
7. Check that there are no empty paragraphs and no stray styled text.
8. If a picture shows as broken or is missing, note which one and its position. Do not re-enable the draft function on the page.
9. Delete the test draft.

If pasting cannot be made reliable, say so plainly; the Substack draft API must not be put back on the page without the owner's approval.

- `node tools/verify/substack-paste.js` (needs Playwright). Checks the copy and paste in a real browser.
- `PM_MODULES=<folder>/node_modules node tools/verify/substack-mapping.js`, after `npm install prosemirror-model jsdom` in that folder. Checks the copied HTML maps onto ProseMirror nodes. The schema is an approximation of Substack's, and Substack's own editor has not been tested from here.
