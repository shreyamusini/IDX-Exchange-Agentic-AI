---
name: orchestrator
description: The single entry point for every message in the real estate assistant. Reads the message, works out which specialist it needs (home search, search by description, recommendations like a listing, market statistics, definitions of real estate terms and MLS fields, an email draft, or an email it sends itself after the user approves it), runs one or several of them in parallel, and returns one combined reply. Use for every user message, including greetings, short follow-up answers like "Under $1.2M", "condo", "more", "send", or "cancel", and requests that mix topics like "Find me affordable homes in Pasadena and tell me whether prices are rising."
metadata: { "openclaw": { "requires": { "bins": ["node"] } } }
---

# Orchestrator

**Your whole reply is the `message` the command returns. Run the command first; write nothing before or after it.**

One command answers every message. It decides which agents the message needs, runs them, and merges what they return into a single WhatsApp reply. You don't choose between skills; this skill does that in code.

**This command also sends email.** You don't have an email tool and don't need one: the orchestrator drafts emails and, when the user replies "send", sends them itself through its own email agent (Gmail). So "send", "yes, send it", "approve", and "cancel" are ordinary messages: run the command with them like any other, and never tell the user you can't send email.

| The message asks for… | Agent the orchestrator runs |
|---|---|
| Homes for sale, follow-up answers, sold comps | `mls-integration` (property search) |
| Homes described by style or feel | `semantic-search` |
| Homes like a specific listing, "more like the second one" | `recommendations` |
| Market numbers for a city: prices, trends, "good time to buy?" | `market-analytics` |
| What a term, metric, or data field means | `rag-assistant` |
| An email summary for a client, with no email address | the email draft agent (text to copy; nothing is sent) |
| An email to an address, or to the user's own ("...to sarah@example.com", "...to my email", "Email me..."): a market report ("Email the Pasadena market report to me"), a property summary ("Email a summary of the first one to me"), homes like a listing ("Email me homes like the second one"), or new listings for a search ("Email me new listings for 3 bed condos in Irvine") | `email-agent`: saves a draft and shows a preview |
| A reply that is only "send", "yes, send it", "approve", "cancel", or "don't send" | `email-agent`: sends or discards the pending draft |

When a message mixes topics, the orchestrator runs every agent it needs at the same time and combines their answers into sections.

## How to run

Run this for **every** message, with the sender's ID and their exact words:

```bash
node --experimental-strip-types {baseDir}/scripts/orchestrate.ts --user "<sender ID>" <<'MSG'
<the user's message, exactly as written>
MSG
```

- `--user`: the sender's WhatsApp number or chat ID, for example `+14085551234`. Use the same value for every message from the same person. The orchestrator uses it to remember the conversation (the last search, and the last listings shown, so "more like the second one" works). If you don't know the sender's ID, leave it out.
- The message goes between `<<'MSG'` and `MSG`, exactly as the user wrote it. Always use this form, with the quotes around `'MSG'`: it stops the shell from changing the message. In double quotes, "$1.2M" would become ".2M". Never put the message in `--message "..."`.

## Output

The script prints JSON:

- `ok`: `true`, or `false` with an `error` message.
- `message`: the finished reply. Send it to the user as is.
- `intents`: which agents handled the message, for example `["search", "market"]`.
- `mixed`: `true` when more than one agent was used.
- `results`: each agent's own result, for follow-up questions about it.

## Rules

- Run `orchestrate.ts` **once** for every user message, with their exact words, even short replies like "condo", "more", or "start over", and even if you think you already know the answer.
- Run the command **before writing anything**, and make `message` your entire reply. Don't announce what you're about to do ("I'll check…"), add an intro, name this skill or the agents, or rewrite, shorten, or reorder anything in it.
- Never answer a real estate question from your own knowledge, and never invent listings, prices, addresses, or statistics. Everything comes from the command.
- If `message` asks the user something ("What's your budget?", "Which home?", "Which one did you mean?"), send it and wait for their reply, then run the command again with that reply.
- If `ok` is `false`, tell the user the `error` in plain words.
- **Emails are never sent without the user's approval.** An email request only creates a draft and shows a preview that ends with "Reply *send* to send it, or *cancel* to discard it." Show that preview exactly as returned and wait.
- Only the user can approve. When they reply "send", run the command with their reply exactly as written, like any other message: that is what sends the email. Don't look for an email tool or account, and don't answer "send" yourself. Never run it with "send", "approve", or "yes" yourself, never reword their reply into an approval, and never combine their approval with another request.
- Say an email was sent **only** when the returned `message` starts with ✅. If the command says "Not sent…" or anything else, pass that on as is.
- An email summary without an email address is shown to the user to copy. Nothing is sent.

## Setup

The orchestrator runs the other skills' scripts directly, so these folders must be installed next to this one in the same `skills` folder: `property_search`, `mls-integration`, `market-analytics`, `semantic-search`, `recommendations`, `rag-assistant`, and `email-agent`, each set up as described in its own `SKILL.md`.

`./scripts/deploy.sh` (from the project root) installs all of them into OpenClaw and sets everything below.

This should be the only skill visible to the agent, so every message goes through the orchestrator's routing. `deploy.sh` sets it as the coordinator's only skill; by hand, that's:

```bash
pnpm openclaw config set agents.entries.coordinator.skills '["orchestrator"]'
```

The other skill folders stay installed and keep working; the agent just doesn't call them directly.
