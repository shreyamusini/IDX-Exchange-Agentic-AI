---
name: email-agent
description: Drafts real estate emails (a weekly market report from california_sold, a property summary with photos and comps, a recommendation digest, and new listing alerts for a saved search) and sends them only after the user explicitly approves. Every email is saved as a draft and shown as a preview first; nothing is sent until the user replies "send". Normally run by the orchestrator, not directly.
metadata: { "openclaw": { "requires": { "bins": ["node"] } } }
---

# Email agent

**Draft first, send only after approval.** This skill never sends an email on its own. Every email goes through two steps:

1. **Draft:** the email is built and saved as a draft (`pending_approval`), and a preview is returned. Nothing is sent.
2. **Send:** only when the user replies with a clear approval ("send", "send it", "yes, send it", "approve"). The script checks the user's own words itself; "ok", "sure", "looks good" or "send it tomorrow" are refused.

The orchestrator routes messages here, so the agent normally doesn't run these commands directly.

## Commands

Run from the skill folder with Node:

```bash
# 1. Draft a weekly market report (never sends). The city is found in --query, or given with --city.
node --experimental-strip-types {baseDir}/scripts/email.ts --action draft --kind market-report --query "<the user's message>" --to "<address or me>" --user "<sender ID>"

# Property summary or recommendation digest for one listing (MLS number or address)
node --experimental-strip-types {baseDir}/scripts/email.ts --action draft --kind property-summary --listing "<MLS number or address>" --to "<address or me>" --user "<sender ID>"
node --experimental-strip-types {baseDir}/scripts/email.ts --action draft --kind digest --listing "<MLS number or address>" --to "<address or me>" --user "<sender ID>"

# New listing alert for a search (saved the first time; later alerts only include newer listings)
node --experimental-strip-types {baseDir}/scripts/email.ts --action draft --kind listing-alert --query "<the search, e.g. 3 bed condos in Irvine under 900k>" --to "<address or me>" --user "<sender ID>"

# 2. Send the newest pending draft, with the user's reply exactly as written
node --experimental-strip-types {baseDir}/scripts/email.ts --action send --user "<sender ID>" --message "<the user's reply>"

# Discard the newest pending draft
node --experimental-strip-types {baseDir}/scripts/email.ts --action cancel --user "<sender ID>"

# List pending drafts
node --experimental-strip-types {baseDir}/scripts/email.ts --action list --user "<sender ID>"
```

| Option | Meaning |
|---|---|
| `--action` | `draft`, `send`, `cancel`, or `list` |
| `--kind` | Which email (see below) |
| `--query` | The user's message; the report's city is found in it (any city name in `california_sold`, with or without "in") |
| `--city` | City for the market report, instead of finding it in `--query` |
| `--property-type` | Optional: `SingleFamilyResidence`, `Condominium`, or `Townhouse` |
| `--listing` | For `property-summary` and `digest`: an MLS number or street address |
| `--to` | Recipient address (checked before the draft is saved), or `me` for the user's own address (`MY_EMAIL` in `skills/.env`) |
| `--id` | Optional draft id for `send`/`cancel`; without it, the newest pending draft is used |
| `--user` | The sender's WhatsApp number or chat ID; drafts belong to this user only |
| `--message` | For `send`: the user's reply, exactly as written |

The script prints JSON with `ok` and `message` (the WhatsApp reply), or `ok: false` with an `error`.

## Email kinds

| Kind | Data | What's in it |
|---|---|---|
| `market-report` | `california_sold` via `market-analytics` | Key numbers, market read, monthly trend, inventory |
| `property-summary` | `rets_property` + `california_sold` | Address, up to 3 photos (`L_Photos`), price and details, price check against comps, the 5 most recent comparable sales |
| `digest` | `recommendations` (similarity scoring) | The 5 active listings most like one home, each with its similarity and price check |
| `listing-alert` | `rets_property` | Active listings matching a saved search, listed since the last alert (newest 10) |

A listing alert saves its search in `saved-searches/<user>.json`. The search's "last checked" date only moves forward when the alert is actually **sent**, so a cancelled alert doesn't skip any listings. If nothing is new, no draft is made. A weekly alert can be scheduled to run the `listing-alert` draft command; it still waits for the user's approval like any other email.

## Rules

- **Never send without explicit approval.** Always draft first, show the preview exactly as returned, and wait for the user's reply.
- Run `send` only after the user replies, and pass their reply exactly as written in `--message`. Never pass "send" on their behalf.
- Say an email was sent only when the `message` starts with ✅. Otherwise pass the error on as is.
- Never print, log, or repeat `EMAIL_USER`/`EMAIL_PASSWORD` or any other secret.

## Safety guardrails (enforced in code)

- A draft is only sent if it exists, belongs to the same user, is still pending, is less than 24 hours old, and has a valid address.
- A sent or cancelled draft can't be sent again.
- Draft ids are checked, so an id can't point outside the `drafts/` folder.
- Secrets are replaced with `***` in every error message.
- Queries return at most 50 rows (`clampLimit`): 10 listings per alert, 5 comps and 5 recommendations per email.
- Photo links are only used if they're plain `http(s)` URLs, and everything from the database is HTML-escaped.

## Setup

1. Run `./scripts/setup.sh` from the project root. It installs `nodemailer` along with every other skill's packages.
2. Put the email settings in the shared `skills/.env` (see `skills/.env.example`; never commit it):
   ```
   EMAIL_USER=your-test-account@gmail.com
   EMAIL_PASSWORD=your-16-character-gmail-app-password
   MY_EMAIL=your-own-inbox@gmail.com
   ```
   Use a Gmail **app password** (Google Account → Security → App passwords), not the account password. `MY_EMAIL` is where "to me" / "to my email" goes; without it, `EMAIL_USER` is used.
3. The market report reads `california_sold` through `market-analytics` and the `mls-integration` database settings, so those folders must be installed next to this one.

## Tests

```bash
npm test
```

The 91 tests use a fake mailer, so they never send real email.
