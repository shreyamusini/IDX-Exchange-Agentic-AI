---
name: reset-skill-sessions
description: "On /new or /reset, forget the sender's saved search and last results in the IDX skills"
metadata:
  { "openclaw": { "events": ["command:new", "command:reset"] } }
---

# Reset skill sessions

The skills remember each WhatsApp user's search between messages (city, budget, type, the
last results for "the first one"). They save this in their own files, so OpenClaw's `/new`
doesn't clear it. This hook does: when someone sends `/new` or `/reset`, it removes that
sender's files in:

- `skills/orchestrator/sessions/`
- `skills/mls-integration/sessions/`

Only that sender's files are removed, matched by phone number. Email drafts are kept: they
expire on their own after 24 hours, and nothing is sent without approval.

`./scripts/deploy.sh` copies this folder to `~/.openclaw/hooks/` and enables it.
