# Demo script

A 5-minute live demo over WhatsApp with screen share, and a longer backup video. The live demo is one chained flow; architecture, scoring internals, and the guardrail tests go in the backup video.

## Before you start (10 minutes ahead)

1. `./scripts/check.sh` shows all ✔ (MySQL running, gateway listening). In Docker: `./scripts/dc.sh ps` shows both containers healthy.
2. Clear old email drafts so "send" can't pick up a stale one:
   `cd skills/email-agent && node --experimental-strip-types scripts/email.ts --action list --user "<your WhatsApp number>"`, then `--action cancel` for any listed.
3. Open on the screen you'll share: **WhatsApp** (Desktop or web.whatsapp.com, so the chat is big and readable) and your **email inbox** in a browser tab.
4. Turn on Do Not Disturb so other notifications don't pop up.
5. In WhatsApp, send `/new`. You should get the greeting ("Hi! Let's answer your real estate needs…"); that also confirms the gateway and the `/new` hook are running.
6. Do one full rehearsal of the script below, then `/new` again before the real run. `/new` clears the skills' saved search too, so nothing from the rehearsal carries over.

## Live demo (5 minutes)

The data runs through Dec 12, 2026, so market reports cover Dec 2025–Nov 2026 (the last 12 complete months).

### 0. Start a session (~10 seconds)

**Send:**
> /new

**You get:** *Hi! Let's answer your real estate needs. You can ask about the market in a specific community, search for homes by price, beds, or city, or describe the kind of home you want.*

**Say:** "`/new` starts a fresh conversation. A small OpenClaw hook greets me and also clears the search the skills remembered, since they keep their own memory outside OpenClaw."

### 1. Mixed-intent query (~90 seconds)

**Send:**
> Show me 3-bed homes in San Diego under $900K and how's the market there?

**You get:** a 💬 reaction on your message while it works, then one reply with two sections: 🏠 five San Diego listings and 📊 the San Diego market report (median price, $/sqft, days on market, list-to-close %, inventory, a 12-month trend, and a market read).

**Say:** "The 💬 on my message is the assistant showing it's working. This one message needs two things, listings and market data. The orchestrator's `classifyIntent` finds both intents and runs `propertySearchAgent` against `rets_property` and `marketStatsAgent` against `california_sold` **in parallel**, then merges them into one reply. Because it's part of a bigger request, the search shows results right away instead of asking follow-up questions. If one agent failed, the other's answer would still come back."

### 2. Multi-turn refinement (~60 seconds)

**Send, one at a time:**
> Show me homes in Irvine under $1.2M

> Single family with 2 beds

> What about condos?

**You get:** a question about home type, then Irvine single-family results, then condos with the same city and budget.

**Say:** "Each message is short, but the assistant remembers the conversation. 'What about condos' keeps Irvine and the $1.2M budget and only changes the type. That's the session memory, saved per WhatsApp number. A complete new request, like the first message here, starts a new search, so nothing from the San Diego search carried over."

### 3. Semantic search + recommendation (~60 seconds)

**Send:**
> Find me a charming craftsman bungalow with lots of natural light

**Then:**
> Show me homes like the first one

**You get:** listings matched by description, then similar homes, each with a similarity score (around 90/100 for close matches) and a ✅/⚠️ price check against comparable sales.

**Say:** "The first search isn't keyword filters: each of the ~49,000 active listings' descriptions (`L_Remarks`) is embedded with OpenAI, and the query is matched by meaning. The follow-up uses 'the first one' from the results and runs the recommendation engine: 60 points from price, beds, city, and size, plus up to 40 from how similar the descriptions are, then a price check against comparable sales in `california_sold`."

If the matches are in Los Angeles, every price check may say "below comps": the comps cover the whole city, where the average $/sqft includes much pricier neighborhoods. Mention it if asked; it's a known limitation (zip-code comps would fix it).

### 4. RAG knowledge question (~30 seconds)

**Send:**
> What's a list-to-close ratio?

**You get:** a short definition (close price ÷ list price; above 1.0 means it sold over asking), with the Real Estate Data Analyst Primer cited as the source.

**Say:** "This is a definition, not a database question, so it goes to the RAG assistant. It retrieves passages from the indexed docs (the analyst primer, the Trestle field metadata, and the schema reference) and answers only from them, with the source cited."

### 5. Email draft-and-approve (~60 seconds)

**Send:**
> Email the Pasadena market report to me

**You get:** 📧 *Email draft (not sent yet)*, To: your `MY_EMAIL` address, Subject: *Market report: Pasadena · Dec 2025–Nov 2026*, the report, and "Reply *send* to send it, or *cancel* to discard it."

**Say:** "Nothing has been sent. 'To me' means the address in my settings. The email agent built the report from `california_sold`, saved it as a draft, and is waiting for approval."

**Send:**
> send

**You get:** ✅ Sent to …. **Switch to the inbox** and open the email: the report with its tables.

**Say:** "The approval has to be its own message, and it's checked in code, not just by the model: the draft must belong to me, still be pending, be less than 24 hours old, and the reply must be a clear 'send'. 'OK' or 'looks good' doesn't send anything; that's covered by the guardrail tests."

**Close (~10 seconds):** "That's every agent: search, memory, market analytics, semantic search, recommendations with comp checks, RAG, and email with an approval gate, all through one WhatsApp chat."

### If something goes wrong live

| Problem | Do this |
|---|---|
| No reply after ~30 seconds | Say "the database query is running," wait once more; if still nothing, switch to the backup video |
| The agent adds its own intro or rewords a reply | Keep going; that's the model, the data is still correct |
| A step asks a follow-up question | Answer it (for example, give a budget); it's showing the conversation memory |
| "send" says there's no draft | Send "Email the Pasadena market report to me" again, then "send" |
| A reply seems to remember an earlier search | Send `/new` (it clears the search), then the message again |
| No 💬 reaction appears | Keep going; it's only a status signal, and the reply still comes |
| Someone asks why there's no "typing…" | In self-chat mode OpenClaw stays offline so the phone keeps its notifications, and WhatsApp hides typing from offline devices. Typing is on (`typingMode: instant`); the 💬 reaction shows the same thing |

## Backup video (longer, recorded in advance)

Record the live demo above in full, then add:

1. **Architecture** (`docs/ARCHITECTURE.md` on GitHub): walk through the flow diagram: WhatsApp → OpenClaw → orchestrator → agents in parallel → both tables → one reply, and the approval gate.
2. **The approval gate refusing:** after a draft, send "ok" → *Not sent: reply send to approve this email.* Then "send" → ✅. Send "send" again → *You don't have any email drafts waiting.*
3. **Scoring internals:** show the recommendation scoring diagram and `skills/recommendations/scripts/score.py` (60 structured points + 40 × cosine similarity), and `assess.ts` (price within ±5% of comps is "in line").
4. **The guardrail test suite:** run `./scripts/test-all.sh` and show every skill passing; then open `skills/email-agent/tests/mailer.test.ts` and read out a few test names ("does not send without approval", "one user can't approve another user's draft", "a send error never shows the email password").
5. **The other email templates:** "Email a summary of the first one to me" (photos, price check, comps) and "Email me new listings for 3 bed condos in Irvine under 900k".
6. **Deployment** (if it's live by then): `./scripts/dc.sh ps` on the server, then a WhatsApp message answered with your laptop closed.
