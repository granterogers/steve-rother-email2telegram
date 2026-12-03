# Substack publishing: research notes

Status: research only. No code has been written for Substack.

## Summary

Substack has no official API for creating or publishing posts. The only practical route is the
internal `api/v1` endpoints that Substack's own web editor calls. They are undocumented, can change
without notice, and may conflict with Substack's terms of service. Use them as a draft-first
integration, with publishing behind a separate approval gate.

## Endpoints (from the open-source python-substack client)

Source: https://github.com/MattFisher/python-substack (`substack/api.py`, `substack/post.py`).

| Purpose | Request | Notes |
| --- | --- | --- |
| Log in | `POST https://substack.com/api/v1/login` with JSON `{email, password, captcha_response, for_pub, redirect}` | Accounts created without a password need one set first. Captcha can block automated login. |
| Sign in to a publication | `GET https://substack.com/sign-in?redirect=%2F&for_pub=<subdomain>` | Needed before publication calls. |
| Create draft | `POST https://<publication>.substack.com/api/v1/drafts` | JSON with `draft_title`, `draft_subtitle`, `audience`, and `draft_body` as a JSON **string** of a ProseMirror document. |
| Update draft | `PUT .../api/v1/drafts/{id}` | Same fields. |
| Upload image | `POST .../api/v1/image` (multipart `image`) | Returns a Substack-hosted URL. Remote images must be downloaded and re-uploaded. |
| Pre-publish check | `GET .../api/v1/drafts/{id}/prepublish` | |
| Publish | `POST .../api/v1/drafts/{id}/publish` with `{send, share_automatically}` | **`send: true` emails every subscriber.** Keep `send: false` until the owner approves. |
| Schedule / unschedule | `POST` / `PUT` `.../drafts/{id}/schedule` | Not needed for the first version. |

## Document format (ProseMirror)

The draft body is a JSON document: `{"type":"doc","content":[ ... ]}`. Each block is a node:

- `paragraph` with `content` as text nodes: `{"type":"text","text":"..."}`.
- Bold and italic are `marks`: `{"type":"strong"}`, `{"type":"em"}`.
- Links are `marks`: `{"type":"link","attrs":{"href":"https://..."}}`. The text stays readable; the address is never shown.
- `heading` with `attrs.level`.
- `captionedImage` with `attrs.src` set to a Substack-hosted URL.

Our protected markers map directly: `[[B]]`/`[[I]]` become marks, `[[LINK_n]]` becomes a link mark on
its label, `[[IMAGE_n]]` becomes a `captionedImage` node, and each blank-line-separated block becomes a
paragraph. This is more reliable than HTML.

## What the Apps Script side would need

1. **Credentials:** a Substack password or a `substack.sid` session cookie, stored in Script Properties
   (never in the repository). Cookies expire, so a password-based login is more durable but may hit captcha.
2. **Draft creation:** convert the approved post to ProseMirror, upload each image, create the draft with
   `send` untouched and nothing published. The result is a draft link for the owner to review.
3. **Publishing:** a separate approval gate (`publishSubstackDraft(id)`) that owners call explicitly. It
   sends subscriber email, so it must never run from the scheduled trigger without explicit approval.
4. **Routing:** a setting for `telegram`, `substack`, or `both`. In `both`, Gmail is marked processed only
   after every selected target confirms, and a failure in one target is reported without losing the other.
5. **Duplicates:** a Substack journal analogous to the Telegram publication journal, keyed by Gmail message ID.

## Risks

- **Unofficial:** endpoints are undocumented and may change; expect breakage and keep the integration isolated.
- **Terms of service:** automated publishing through private endpoints may breach Substack's terms.
  The owner should confirm this is acceptable before any build.
- **Captcha and account protection:** automated logins can be challenged or flagged.
- **Subscriber email:** publishing with `send: true` is irreversible for subscribers. Draft-first avoids it.
- **Secrets:** the password or cookie must never be committed or pasted into chat (AGENTS.md).

## Sources

- python-substack client (read for this note): https://github.com/MattFisher/python-substack
- Search summary of other clients and the 2026 state of the official API: https://smtpedia.com/platforms/substack/api/
