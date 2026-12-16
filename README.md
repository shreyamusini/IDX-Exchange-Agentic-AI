# IDX Exchange · Agentic MLS Assistant

A WhatsApp real estate assistant built on [OpenClaw](https://github.com/openclaw/openclaw). Users message it in plain English. Every message goes through one orchestrator, which works out what the user is asking for, sends it to the right specialist agent (or several at once), and returns one combined reply:

- **Find homes** through a conversation that asks follow-up questions and remembers the answers
- **Search by description**: "charming craftsman with mountain views" finds listings by meaning, not keywords
- **Recommend similar homes** to one the user likes, with a price check against recent sales
- **Answer market questions** like "Is now a good time to buy in San Diego?" with numbers from closed sales
- **Explain terms and data fields** like "What does DOM mean?" from source documents, with citations
- **Email reports and listings**: a weekly market report, a property summary with photos and comps, a recommendation digest, and new-listing alerts for a saved search. Every email is drafted and previewed first, and sent only after the user replies *send*
- **Handle mixed requests** like "Find me affordable homes in Pasadena and tell me whether prices are rising." by running several agents in parallel and merging their answers

**Docs:** [Architecture](docs/ARCHITECTURE.md) · [Schema notes](docs/SCHEMA_NOTES.md) · [Demo script](docs/DEMO.md)

```
User:  Find homes in Irvine
Agent: Got it: Irvine. What's your budget? For example, "under $1.2M".
User:  Under $1.2M
Agent: Got it: Irvine · under $1.2M. Any preferences — condo, townhome, or single family?
User:  Single family with at least 3 beds
Agent: 🔎 *4 homes* · Irvine · Single Family · 3+ bd · under $1.2M
       Showing 1–4 (page 1 of 1)

       *1. 7 Wilking Dr., Irvine 92620*
       💰 $1,128,888 · 3 bd · 3 ba · 1,672 sqft
       🏠 Single Family · Built 1979 · 46 days on market
       ✨ Fireplace · HOA $562/mo
       🔖 MLS# 1178201812 · Shelby Wu, Coldwell Banker Realty
       📸 28 photos
       ...

User:  What is a list-to-close ratio?
Agent: A *list-to-close ratio* is the ClosePrice divided by the ListPrice. It's also called the
       *sale-to-list ratio*: above 1.0 means the property sold above asking, while below 1.0 means
       it sold below asking. (Sources: Real Estate Data Analyst Primer)
```

---

## How it works

```
WhatsApp ──▶ OpenClaw gateway ──▶ Coordinator agent (gpt-6-luna)
                                        │  its only skill: orchestrator
                                        ▼
                                  orchestrator
                 classifyIntent → one or more intents → run those agents in parallel
     ┌──────────────┬─────────────────┼──────────────────┬──────────────────┬──────────────┐
     ▼              ▼                 ▼                  ▼                  ▼              ▼
propertySearch  semantic search  recommendation    marketStats         rag            emailDraft
  Agent                            Agent             Agent             Agent            Agent
mls-integration  semantic-search  recommendations  market-analytics   rag-assistant  (built from the
 find homes,      search by        homes like one    market numbers    what terms and  other agents'
 sold comps       description      listing + price   for a city        fields mean     results)
     │              │                 │                  │                  │              │
     └──────────────┴────────┬────────┴──────────────────┘                  │              │
                             ▼                                              ▼              │
              MySQL: rets_property · california_sold             indexed documents         │
                                                                                            ▼
                                  formatCombinedResponse / email ──▶ one reply ◀────────────┘
```

| The user asks… | Intent | Agent |
|---|---|---|
| "3 bed condos in Irvine under $1M", "Under $1.2M", "more" | `search` | `propertySearchAgent` (`mls-integration`) |
| "Something like a cozy beach cottage" | `describe` | semantic search (`semantic-search`) |
| "Homes like 350 S Fairway Dr", "more like the second one" | `recommend` | `recommendationAgent` (`recommendations`) |
| "What's the list-to-close ratio in Pasadena?" | `market` | `marketStatsAgent` (`market-analytics`) |
| "What *is* a list-to-close ratio?" | `knowledge` | `ragAgent` (`rag-assistant`) |
| "Draft an email to Sarah about condos in Tustin" | `search` + `email` | `propertySearchAgent`, then `emailDraftAgent` |
| "Find me affordable homes in Pasadena and tell me whether prices are rising." | `search` + `market` | both, in parallel, merged into one reply |
| "Email the Pasadena market report to me", "Email me homes like the second one" | `email` with an address or "me" | `email-agent`: a draft and preview, waiting for approval |
| "send", "yes, send it", "cancel" (the whole message) | `approval` | `email-agent`: sends or discards the pending draft |

### WhatsApp layer (Week 10)

```
WhatsApp message ─▶ OpenClaw WhatsApp channel (the message handler)
                      ├─ typing indicator while the agent works (agents.defaults.typingMode),
                      │  plus a 💬 reaction on the user's message (messages.statusReactions)
                      ├─ coordinator runs orchestrate.ts --user <sender>, with the message on stdin
                      │  (a quoted heredoc, so the shell can't change "$1.2M")
                      ├─ on an unexpected error: "Sorry, I hit an issue. Please try again."
                      │    (the real error goes to the gateway log)
                      └─ reply sent in WhatsApp formatting (*bold*, emoji cards),
                         split at line breaks so a card is never cut in half
```

### email-agent (Week 11)

```
"Email the Pasadena market report to me"
   orchestrator ─▶ email.ts --action draft --kind market-report
                     template (california_sold / rets_property) ─▶ subject + HTML + text
                     draftEmail() ─▶ drafts/<id>.json  status: pending_approval
                 ◀─ preview: To, Subject, the report, "Reply *send* to send it, or *cancel*"
"send"  (the whole message)
   orchestrator ─▶ email.ts --action send --message "send"
                     sendApprovedEmail(): approval words, same user, still pending, not expired,
                     valid address ─▶ nodemailer (Gmail) ─▶ status: sent
                 ◀─ "✅ Sent to …"
```

### orchestrator (Week 9)

```
orchestrate.ts ─▶ loadSession: this user's last intent and last listings shown
               ─▶ intent.ts: classifyIntent → intents, e.g. ["search", "market"]
               ─▶ agents.ts: start every agent needed at once (Promise.allSettled)
                     recommend: resolveListing turns "the second one" / "MLS# …" / an address into a listing
               ─▶ email.ts or combine.ts: one email draft, or one reply with a section per agent
               ─▶ saveSession: remember the intent and the listings for the next message
```

### mls-integration (Weeks 3–4)

```
         chat.ts (homes for sale)                 search.ts (sold comps)
                 │                                             │
   session.ts: load this user's answers                        │
   conversation.ts: read the message ◀── property_search parser (shared code)
   ask for what's missing, or search                           │
                 │                                             │
                 └──────────▶ queries.ts (parameterized SQL) ◀─┘
                                        │
                              format.ts: WhatsApp property cards
```

### market-analytics (Week 5)

```
stats.ts ─▶ question.ts: city, ZIP, type (uses the parser)
         ─▶ market.ts: medians, year-over-year, monthly trend, inventory (SQL)
         ─▶ analyze.ts: % changes, months of supply, buyer's/seller's market read
         ─▶ format.ts: WhatsApp market report
```

### semantic-search (Week 6)

```
build.py (once):  active listings ─▶ text per listing ─▶ OpenAI embeddings (batched) ─▶ embeddings/listings.npy (+ listings.meta.json)

search.ts ─▶ similar.py: embed the description, cosine similarity against every listing ─▶ top matches
          ─▶ db.ts: keep the ones still Active ─▶ format.ts: top 5 property cards with match scores
```

### recommendations (Week 7)

```
recommend.ts ─▶ queries.ts: find the target listing (MLS number or address), then active candidates
             ─▶ score.py: hybrid score = structured (price, beds, city, sqft: 60 pts) + embedding (40 pts)
             ─▶ queries.ts: comps from california_sold for each of the top 5
             ─▶ assess.ts: comp price and % above/below ─▶ format.ts: cards + price check
```

### rag-assistant (Week 8)

```
build_index.py (once):  docs/ ─▶ text ─▶ 600-character chunks ─▶ OpenAI embeddings ─▶ index/index.json

ask.py ─▶ embed the question ─▶ 4 most similar chunks
       ─▶ chat model: "answer only from these passages, and cite them" ─▶ answer with sources
```

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the full multi-agent flow with both databases, the recommendation scoring, the email approval gate, the deployment, and how the design changed from the Week 1 plan.

---

## Skills

| Skill (`name:`) | Folder | Job |
|---|---|---|
| `property-query-parser` | `skills/property_search/` | Translates a free-text request into structured filters (city, price, beds, baths, sqft, type, pool, view, HOA). Doesn't search. |
| `mls-integration` | `skills/mls-integration/` | Searches the MLS database and replies with property cards. `chat.ts` runs the multi-turn conversation for homes for sale; `search.ts` returns sold comps. |
| `market-analytics` | `skills/market-analytics/` | Market numbers for a city or ZIP: median and average price, $/sqft, days on market, list-to-close ratio, year-over-year changes, a monthly trend, inventory, and a buyer's or seller's market read. |
| `semantic-search` | `skills/semantic-search/` | Finds the 5 active listings whose descriptions are most similar in meaning to what the user describes. |
| `recommendations` | `skills/recommendations/` | Given a listing the user likes, finds the 5 most similar active listings and checks each price against recent comparable sales. |
| `rag-assistant` | `skills/rag-assistant/` | Answers what real estate terms, MLS fields, and table columns mean, from indexed source documents, with citations. |
| `orchestrator` | `skills/orchestrator/` | The single entry point. Classifies each message, routes it to one or several of the agents above, and returns one combined reply or an email draft. |
| `email-agent` | `skills/email-agent/` | Drafts emails from four templates (market report, property summary, recommendation digest, listing alert) and sends them only after the user approves. |

**Shared code.** Several skills reuse each other's code instead of copying it, so all eight folders must sit side by side in `skills/`:

| Skill | Uses |
|---|---|
| `mls-integration` | the parser from `property_search` |
| `market-analytics` | the parser, and `mls-integration`'s database connection (`db.ts`) |
| `semantic-search` | `mls-integration`'s database connection, column list, and property cards |
| `recommendations` | `mls-integration`'s connection and cards, `market-analytics`' date windows, and `semantic-search`'s saved embeddings |
| `orchestrator` | runs every other skill's command, and uses the parser and `mls-integration`'s safe user IDs |
| `email-agent` | `market-analytics`' reports and city list, `recommendations`' search, scoring, and price checks, `mls-integration`'s connection, filters, and cards, and the parser |

The coordinator agent's skill allowlist contains only `orchestrator`, so every message goes through its routing. The other skills stay installed and are run by the orchestrator.

---

## Repository structure

```
.
├── README.md
├── docs/
│   ├── ARCHITECTURE.md                  Multi-agent flow with both databases (Mermaid diagrams)
│   ├── SCHEMA_NOTES.md                  Field-usage notes for rets_property and california_sold
│   └── DEMO.md                          Live demo script and backup video plan
├── docker/
│   ├── Dockerfile                       OpenClaw's official image + python3-venv
│   ├── compose.yml                      The gateway and MySQL containers, volumes, ports
│   ├── .env.example                     Docker settings (OpenClaw image, gateway token)
│   └── mysql-init/                      The database export loaded on first start (not committed)
├── scripts/
│   ├── setup.sh                         One-time setup: packages, venvs, indexes
│   ├── check.sh                         Preflight check with a fix for each problem
│   ├── test-all.sh                      Every skill's tests, one summary
│   ├── deploy.sh                        Install into OpenClaw and restart the gateway
│   ├── docker-deploy.sh                 The same, in Docker (Mac or AWS Lightsail)
│   ├── dc.sh                            docker compose shortcut, and OpenClaw commands in the container
│   ├── export-db.sh                     Export the MLS tables for the Docker MySQL
│   └── lib.sh                           Shared settings (OpenClaw locations) and helpers
└── skills/
    ├── .env.example                     Every setting, with placeholder values (copy to .env)
    ├── package.json                     npm workspaces: one install for every skill
    ├── tsconfig.json                    One TypeScript config for every skill
    ├── property_search/                 Week 2: natural-language parser
    │   ├── SKILL.md
    │   ├── scripts/
    │   │   ├── parser.ts                parsePropertyQuery(), toDbFilters()
    │   │   └── parse.ts                 Command-line entry point
    │   └── tests/                       17 tests
    ├── mls-integration/                 Weeks 3–4: database search and conversation
    │   ├── SKILL.md
    │   ├── scripts/
    │   │   ├── db.ts                    MySQL connection pool, prepared statements
    │   │   ├── queries.ts               Safe SQL for rets_property and california_sold
    │   │   ├── format.ts                Clean result objects and WhatsApp cards
    │   │   ├── search.ts                One-off search and sold comps
    │   │   ├── session.ts               Per-user session memory, saved to disk
    │   │   ├── conversation.ts          Follow-up questions and refinement
    │   │   └── chat.ts                  Conversation entry point
    │   └── tests/                       61 tests
    ├── market-analytics/                Week 5: market stats
    │   ├── SKILL.md
    │   ├── scripts/
    │   │   ├── market.ts                SQL: stats with medians, inventory, top cities
    │   │   ├── analyze.ts               Date windows, % changes, trend, months of supply, market read
    │   │   ├── question.ts              Finds cities, ZIP, and property type in a question
    │   │   ├── report.ts                Runs the queries and builds one report
    │   │   ├── format.ts                WhatsApp messages
    │   │   └── stats.ts                 Command-line entry point
    │   └── tests/                       31 tests
    ├── semantic-search/                 Week 6: embedding similarity search
    │   ├── SKILL.md
    │   ├── requirements.txt
    │   ├── scripts/
    │   │   ├── build.py                 Python: embeds every active listing (skips unchanged ones)
    │   │   ├── similar.py               Python: cosine similarity, returns the top matches as JSON
    │   │   └── search.ts                Entry point: runs similar.py, then db.ts and format.ts
    │   └── tests/                       38 tests (29 Python, 9 TypeScript)
    ├── recommendations/                 Week 7: hybrid recommendations with comp validation
    │   ├── SKILL.md
    │   ├── requirements.txt
    │   ├── scripts/
    │   │   ├── score.py                 Python: hybrid similarity score and ranking
    │   │   ├── queries.ts               Target listing, candidates, and comps (SQL)
    │   │   ├── assess.ts                Comp price, % above/below, confidence
    │   │   ├── format.ts                Cards with similarity and price-check lines
    │   │   └── recommend.ts             Entry point: connects the steps
    │   └── tests/                       60 tests (24 Python, 36 TypeScript)
    ├── rag-assistant/                   Week 8: document-grounded Q&A
    │   ├── SKILL.md
    │   ├── requirements.txt
    │   ├── docs/                        Source documents (Primer, Trestle, schema reference, market summary)
    │   ├── scripts/
    │   │   ├── build_index.py           Reads docs, chunks, embeds, saves the index
    │   │   └── ask.py                   Retrieves the best chunks and writes a grounded answer
    │   └── tests/                       33 tests
    ├── orchestrator/                    Weeks 9–10: single entry point, multi-agent routing, WhatsApp replies
    │   ├── SKILL.md
    │   ├── scripts/
    │   │   ├── intent.ts                classifyIntent(): keyword rules and tie-breakers → intents
    │   │   ├── agents.ts                The agent registry: one function per agent, each runs its skill
    │   │   ├── email.ts                 emailDraftAgent(): copy-only draft when there's no address
    │   │   ├── combine.ts               formatCombinedResponse(): one reply with a section per agent
    │   │   └── orchestrate.ts           orchestrate(), planEmail(), session memory, resolveListing, entry point
    │   ├── hooks/reset-skill-sessions/  OpenClaw hook: on /new, greets the user and clears their saved search
    │   └── tests/                       113 tests
    └── email-agent/                     Week 11: email drafts with a human approval gate
        ├── SKILL.md
        ├── scripts/
        │   ├── guardrails.ts            50-row limit, address check, secret redaction, what counts as approval
        │   ├── draft.ts                 Draft store: one JSON file per draft, status, 24-hour expiry
        │   ├── mailer.ts                draftEmail() never sends; sendApprovedEmail() only after every check passes
        │   ├── savedSearches.ts         Saved searches for listing alerts, with the last date emailed
        │   ├── email.ts                 Entry point: draft, send, cancel, list
        │   └── templates/
        │       ├── marketReport.ts      Market report from california_sold
        │       ├── propertySummary.ts   Address, photos, price, price check, recent comps
        │       ├── recommendationDigest.ts  The 5 homes most like a listing, with price checks
        │       ├── listingAlert.ts      New listings for a saved search since the last alert
        │       └── common.ts            Listing cards, photo links, HTML escaping
        └── tests/                       91 tests
```

Not committed: `skills/.env` and `docker/.env` (and any other `.env`), database exports in `docker/mysql-init/`, `node_modules/`, `venv/`, `__pycache__/`, `skills/mls-integration/sessions/` and `skills/orchestrator/sessions/` (saved conversations), `skills/email-agent/drafts/` and `skills/email-agent/saved-searches/` (they contain email addresses), `skills/semantic-search/embeddings/`, and `skills/rag-assistant/index/`. The last two are rebuilt by `build.py` and `build_index.py`.

---

## Tech stack

| Component | Tool |
|---|---|
| Agent framework | OpenClaw 2026.10.8, built from source with pnpm |
| Routing | `orchestrator` skill in TypeScript: rule-based intent classification, parallel agents with `Promise.allSettled` |
| Agent model | OpenAI `gpt-6-luna` |
| Channel | WhatsApp (linked device via QR code), replies split at line breaks |
| Email | `nodemailer` over Gmail SMTP with an app password; HTML plus a plain-text version |
| Database | MySQL `idx_exchange` with `rets_property` (active listings) and `california_sold` (sold homes) |
| Database and formatting skills | TypeScript run directly with Node 22+ (`--experimental-strip-types`) and `mysql2`; npm workspaces |
| Setup and deploy | Bash scripts in `scripts/` (work with macOS's built-in bash); Docker Compose with OpenClaw's official image and MySQL 8.4 |
| Embeddings and similarity | Python 3 with `openai`, `numpy`, `python-dotenv`; embeddings from `text-embedding-3-small` |
| RAG answers | OpenAI chat model (`CHAT_MODEL` in `skills/.env`, default `gpt-6-luna`); `pypdf` for reading PDFs |

---

## Setup

### 1. OpenClaw

OpenClaw is a pnpm monorepo, so use pnpm, not npm:

```bash
git clone https://github.com/openclaw/openclaw.git
cd openclaw
pnpm install && pnpm ui:build && pnpm build
pnpm openclaw onboard
pnpm openclaw gateway install
```

Link WhatsApp with `pnpm openclaw channels login --channel whatsapp` and scan the QR code under **WhatsApp → Settings → Linked Devices**.

### 2. MySQL

Import both MLS datasets into a database named `idx_exchange`, then check:

```sql
USE idx_exchange;
SELECT COUNT(*) FROM rets_property;
SELECT COUNT(*) FROM california_sold;
```

### 3. Settings

Every skill reads one shared settings file, `skills/.env`, which is never committed. `skills/.env.example` lists every setting with placeholder values:

| Setting | Used by |
|---|---|
| `MYSQL_HOST`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE` | every skill that reads the database |
| `OPENAI_API_KEY` | `semantic-search` (listing embeddings), `rag-assistant` (answers) |
| `CHAT_MODEL` (optional, default `gpt-6-luna`) | `rag-assistant` |
| `EMAIL_USER`, `EMAIL_PASSWORD` (a Gmail app password) | `email-agent` |
| `MY_EMAIL` (optional: where "email it to me" goes) | `email-agent` |

```bash
cp skills/.env.example skills/.env    # then fill in your values
```

A skill can still have its own `.env`, which overrides the shared file for that skill only.

### 4. Install, test, and deploy

Four scripts in `scripts/` do the rest. Each prints what it's doing, stops with a clear message if something is missing, and explains its options with `--help`.

```bash
./scripts/setup.sh       # npm packages for every skill, the 3 Python venvs, and both indexes
./scripts/check.sh       # is everything ready? tools, settings, packages, MySQL, disk space, gateway
./scripts/test-all.sh    # every skill's tests, one summary
./scripts/deploy.sh      # copy the skills into OpenClaw, install there, configure, restart the gateway
```

| Script | What it does |
|---|---|
| `setup.sh` | Checks Node 22.6+ and Python 3; creates `skills/.env` from the example if it's missing (and won't continue while it still has placeholder values); runs one `npm install` for every skill; creates the venvs for `semantic-search`, `recommendations`, and `rag-assistant`; builds the listing embeddings and the RAG index if they don't exist yet (`--rebuild-indexes` refreshes them) |
| `check.sh` | Shows ✔ / ! / ✘ with a fix for each problem: tools, every setting (by name, never the value), packages, venvs, indexes, MySQL (with both tables' row counts), free disk space, and the gateway. `--deployed` checks the copy OpenClaw runs |
| `test-all.sh` | Warns if MySQL is down, runs every skill's tests, and prints one line per skill; for failures it shows only the failing tests |
| `deploy.sh` | Runs the tests (stops if any fail; `--skip-tests` to skip), copies `skills/` with its indexes and `.env` to `~/.openclaw/workspace/coordinator/skills` (leaving out `node_modules`, venvs, and saved sessions, drafts, and searches), installs packages and venvs there, makes `orchestrator` the agent's only skill, sets the WhatsApp reply settings, restarts the gateway, and runs `check.sh --deployed` |

After any code change, `./scripts/deploy.sh` puts it live. Then send `/new` on WhatsApp so the agent loads the updated skills. `/new` also clears the skills' saved search for you.

The OpenClaw locations are settings at the top of `scripts/lib.sh` (`OPENCLAW_SKILLS_DIR`, `OPENCLAW_DIR`), so deploying to another machine or folder only changes those lines.

### 5. Or: run it in Docker (on a Mac or an AWS Lightsail server)

The `docker/` folder runs the whole assistant in containers: the OpenClaw gateway with the skills (built on OpenClaw's official image, plus Python's `venv` module) and a MySQL 8 container. It works the same on a Mac with Docker Desktop and on a Linux server such as AWS Lightsail (2 vCPU, 4 GB RAM is enough with the pre-built OpenClaw image). OpenClaw's state (config, WhatsApp link, sessions) and the database live in Docker volumes, so rebuilding containers loses nothing. The gateway's port is only reachable from the machine itself.

**On the computer that has the MySQL data**, export the two MLS tables once:

```bash
./scripts/export-db.sh      # writes docker/mysql-init/idx_exchange.sql.gz (gitignored; it's MLS data)
```

**On the machine that will run it** (the same Mac, or the server after `git clone`, with `skills/.env` and `docker/mysql-init/` copied over securely). It needs Docker: Docker Desktop on a Mac (`brew install --cask docker`), or Docker Engine with the Compose plugin on Ubuntu:

```bash
./scripts/docker-deploy.sh                                     # builds, starts MySQL (loads the export), checks onboarding
./scripts/dc.sh openclaw onboard                               # one time: model sign-in; skip installing a gateway service (Docker runs it)
./scripts/dc.sh openclaw agents add coordinator --workspace /home/node/.openclaw/workspace/coordinator --non-interactive
./scripts/docker-deploy.sh                                     # starts the gateway, installs the skills inside it, checks
./scripts/dc.sh openclaw channels login --channel whatsapp     # one time: scan the QR code
./scripts/dc.sh openclaw pairing approve whatsapp <CODE>       # approve your number after its first message
```

After that, `./scripts/docker-deploy.sh` is the only command needed after a code change. Only one gateway can hold the WhatsApp link, so stop the non-Docker one first (`pnpm openclaw gateway stop` in `~/openclaw`); `docker-deploy.sh` refuses to start while port 18789 is taken.

| Script | What it does |
|---|---|
| `docker-deploy.sh` | Checks Docker, creates `docker/.env` with a random gateway token, runs the tests, builds the image, starts MySQL and waits until it's ready, lists the one-time OpenClaw steps if they haven't been done, starts the gateway, runs `deploy.sh` inside the container (copies the skills, installs packages and Linux venvs, sets the configs), restarts the gateway, and runs `check.sh` inside it |
| `dc.sh` | `docker compose` with the right files: `./scripts/dc.sh ps`, `logs -f gateway`, `down`; and `./scripts/dc.sh openclaw <command>` runs any OpenClaw command inside the gateway container |
| `export-db.sh` | Dumps `rets_property` and `california_sold` with the login from `skills/.env` (the password goes through the environment, never the command line) |

Inside Docker the skills reach the database at the `mysql` container (`MYSQL_HOST=mysql` is set in `docker/compose.yml` and wins over `skills/.env`). The MySQL container creates the same user, password, and database as `skills/.env`, so use a non-`root` `MYSQL_USER`. If a password contains `$`, write it as `$$` in `skills/.env` for Docker Compose.

---

## Usage

### On WhatsApp

| Say | What happens |
|---|---|
| "Find homes in Irvine" | Remembers the city, asks for a budget |
| "Under $1.2M", "900k", "no budget" | Remembers or skips the budget, asks for a property type |
| "condo", "single family with 3 beds", "any" | Remembers or skips the type, then searches |
| "3 bed condos in Tustin under 900k" | Has everything, so searches right away |
| "more" | Next page of results |
| "under $900k instead", "with a pool" | Changes or adds a filter and searches again |
| "what about Tustin?" | Changes only the city |
| "any type", "no budget" | Removes that filter |
| "start over" | Clears the search |
| "recent sales in Irvine" | Sold comps from `california_sold` |
| "Is now a good time to buy in San Diego?" | Market report: median price, $/sqft, days on market, list-to-close %, inventory, monthly trend, and market read |
| "Irvine vs Tustin condos" | Side-by-side market comparison (up to 3 cities) |
| "what are the busiest markets?" | Cities ranked by sales (the handbook's City Market Summary) |
| "charming craftsman with mountain views and character" | Top 5 listings by meaning, with match scores |
| "Show me homes like 350 S Fairway Dr" | Top 5 similar active listings, each with a similarity score and a price check |
| "More like Fiorino Street" | Several matches, so it asks which one, then recommends for the chosen MLS number |
| "What does DOM mean?", "What columns are in california_sold?" | An answer from the source documents, with the source named |
| "Who won the World Series?" | "My documents don't cover that" |
| "Find me affordable homes in Pasadena and tell me whether prices are rising." | Two sections in one reply: Pasadena listings, and the Pasadena market trend |
| "What does DOM mean, and how fast are homes selling in Irvine?" | Two sections: the Irvine market report, and the definition |
| "Draft an email to Sarah about condos in Tustin" | Runs the search, then an email draft (subject + body starting "Hi Sarah,") to copy |
| "more like the second one" (after any results) | Recommendations for the second listing shown |
| "Email the Pasadena market report to sarah@example.com", "...to my email" | Email draft preview: To, Subject, and the report. Nothing is sent yet |
| "Email a summary of the first one to me" | Draft: the listing's photos, price, details, price check, and recent comps |
| "Email me homes like the second one" | Draft: the 5 most similar homes, each with a price check |
| "Email me new listings for 3 bed condos in Irvine under 900k" | Draft: listings since the last alert for that saved search, or "No new listings" |
| "send" / "yes, send it" | Sends the pending draft: "✅ Sent to …" |
| "ok", "looks good" | Not an approval: "Not sent: reply *send* to approve this email." |
| "cancel" / "don't send" | Discards the draft. Nothing is sent |

Send `/new` to start a fresh agent session (requires `commands.ownerAllowFrom` to include your WhatsApp number). You can also chat in the browser with `pnpm openclaw dashboard`.

### From the terminal

```bash
# orchestrator: the single entry point OpenClaw runs (from skills/orchestrator)
node --experimental-strip-types scripts/orchestrate.ts --user test --message "Find me affordable homes in Pasadena and tell me whether prices are rising."

# mls-integration: conversation (each run is one message)
node --experimental-strip-types scripts/chat.ts --user test --message "Find homes in Irvine"
node --experimental-strip-types scripts/search.ts --source sold --query "recent sales in Irvine"

# market-analytics
node --experimental-strip-types scripts/stats.ts --query "Is now a good time to buy in San Diego?"
node --experimental-strip-types scripts/stats.ts --top 10

# semantic-search
venv/bin/python3 scripts/similar.py --query "charming craftsman with mountain views" --top 5
node --experimental-strip-types scripts/search.ts --query "charming craftsman with mountain views"

# recommendations
node --experimental-strip-types scripts/recommend.ts --listing "1118353294"
node --experimental-strip-types scripts/recommend.ts --listing "350 S Fairway Dr"

# rag-assistant
venv/bin/python3 scripts/ask.py --question "What is a list-to-close ratio?"

# email-agent: draft (never sends), then send only with an approval
node --experimental-strip-types scripts/email.ts --action draft --kind market-report --query "Pasadena market report" --to me --user test
node --experimental-strip-types scripts/email.ts --action draft --kind property-summary --listing "1179422070" --to me --user test
node --experimental-strip-types scripts/email.ts --action draft --kind listing-alert --query "3 bed condos in Irvine under 900k" --to me --user test
node --experimental-strip-types scripts/email.ts --action list --user test
node --experimental-strip-types scripts/email.ts --action send --user test --message "send"
node --experimental-strip-types scripts/email.ts --action cancel --user test

# Parser only (from skills/mls-integration)
node --experimental-strip-types ../property_search/scripts/parse.ts "3 bed condos in Irvine under 1.5M with a pool"
```

Run each from its own skill folder.

---

## Tests

```bash
./scripts/test-all.sh                  # every skill, one summary
./scripts/test-all.sh email-agent      # only the skills named
cd skills/email-agent && npm test      # one skill (Python skills run their Python tests too)
```

No test calls OpenAI or sends an email: fake clients stand in for the API, the orchestrator's tests use fake agents, and the email tests use a fake mailer that records what would have been sent, so the tests cost nothing to run. Tests that need MySQL are skipped without `skills/.env`, and tests that need a Python venv are skipped without one.

| Skill | Tests cover |
|---|---|
| `property_search` | 15 real-estate queries, including the handbook example, plus column mapping |
| `mls-integration` | Every filter becomes a `?` placeholder, injection attempts never reach the SQL; property cards; live MySQL results match filters and pages never repeat; the handbook conversation, refining, "start over", duplicate calls; session memory and expiry; routing between commands |
| `market-analytics` | Date windows, % changes, gap-free trend, months of supply, market read; safe SQL and LIMIT; reading cities, ZIP, and type; messages; live MySQL: the SQL median equals one computed in code |
| `semantic-search` | Listing text with missing fields; reusing unchanged embeddings; batching and order; cosine ranking; the JSON `similar.py` prints for every error; the user's text reaching Python as one safe argument; live MySQL: similarity order kept and sold listings dropped |
| `recommendations` | Every price and sqft scoring tier; missing values; the target never recommended; comp price, above/below/in line, the ±5% edge, low confidence, no divide-by-zero; message wording; live MySQL: finding by MLS number and address, candidates active and in range, comp counts matching direct SQL, the full command end to end |
| `rag-assistant` | Reading PDFs and text, chunk size and overlap, chunks labeled with their source, batching; cosine retrieval and `top_k`; the grounding rules in the prompt; the numbered, sourced context; an unrelated question skipping the chat model; every error path |
| `orchestrator` | Routing for each of the five agents; 6 mixed-intent messages; the handbook example run in parallel (timed) and merged; market + knowledge and search + email; one agent failing without losing the rest; mixed requests getting results right away; follow-ups, "the second one", and memory across messages; resolving MLS numbers, positions, and addresses; email subject, greeting, and plain-text body; the command end to end with the real skills; "send" and "cancel" going only to the email agent with the user's exact words; "send me listings" and "send it tomorrow" never counting as approvals; which email template each request gets |
| `email-agent` | **Safety guardrails:** drafting never sends; no send without a clear approval; no double sends; cancelled and expired drafts can't be sent; one user can't approve another's draft; invalid addresses and `Bcc:` tricks rejected; draft ids can't leave the drafts folder; passwords never appear in errors; at most 50 rows. **Templates:** every section filled from sample data, HTML escaped, only plain `https` photo links, "not financial advice" and "not an appraisal" notes; saved searches and listing-alert dates; finding the city and "to me" |

---

## Design notes

**Safe SQL.** Every user value is passed as a `?` placeholder through prepared statements. Column names and sort order are fixed in code. `sanitizeFilters()` drops unknown or invalid values before they reach the query builder. `LIMIT`/`OFFSET` are validated integers, since passing them as placeholders breaks on some MySQL 8 versions. The user's text reaches Python scripts as a single program argument (`execFile`, no shell) or as JSON on stdin, so it can't become a command.

**Pagination.** Results sort by price, then by listing ID, so listings with the same price can't repeat or disappear between pages. A matching `COUNT(*)` gives "page 2 of 5".

**Data quirks.** The handbook assumed `PoolPrivateYN` holds `"True"`/`"False"`, but the real table stores `1` for yes and `NULL` for no. The query layer maps the parser's values to `1`, and "no pool" to `IS NULL OR = 0`. Without this, every pool search returned zero results.

**Session memory is saved to files.** OpenClaw starts the skill as a new process for every WhatsApp message, so the handbook's in-memory `Map` would be empty each time. `session.ts` keeps the handbook's `getSession`/`updateSession`/`clearSession` API and also saves each session to `sessions/<user>.json`. Sessions expire after 30 minutes. User IDs are sanitized so they can't write outside that folder. These files live outside OpenClaw, so an OpenClaw hook (`orchestrator/hooks/reset-skill-sessions`) clears them when a user sends `/new` or `/reset`, and a new conversation also starts a new search. The same hook replies with a short greeting that says what the assistant can do (OpenClaw sends it in place of its "New session started" notice). It removes only that sender's files, matched by phone number. `deploy.sh` installs and enables it.

**Not depending on the agent's choices.** The model sometimes ran two commands for one message, or used an older command out of habit. The skills handle both in code: `search.ts` sends home-for-sale requests into the same conversation as `chat.ts`, and an identical message from the same person within 2 minutes is ignored as a duplicate.

**Medians in SQL.** MySQL has no `MEDIAN()`, so `market.ts` numbers each group's rows with `ROW_NUMBER()` and averages the middle one or two. Reports lead with the median because a few luxury sales can pull an average far from the typical price.

**Complete months only.** "The last 12 months from today" includes the current, unfinished month and makes it look like sales dropped. Market stats and comp checks use the months the data fully covers, based on the first and last `CloseDate` in `california_sold`, so a data export that starts or stops mid-month doesn't create fake dips. Year-over-year changes only appear when there's a full year of data before that.

**Embeddings are built once, not per search.** The handbook embeds listings at search time, one API call each. `build.py` embeds every active listing in batches of 100 and saves them, and stores a fingerprint of each listing's text so later runs only re-embed new or changed listings. A search then needs one API call, for the user's description. The vectors are saved as a float32 NumPy matrix (`listings.npy`, about 300 MB for ~49,000 listings) with a small `listings.meta.json` of ids and fingerprints, so a search loads the index in well under a second, and the recommendation scorer reads only the rows it needs.

**Cosine similarity with numpy.** OpenAI's embeddings are compared by scaling each vector to length 1 and taking dot products, all listings at once in one matrix multiplication, instead of calling scikit-learn once per listing. That avoids a large extra dependency for a few lines of math.

**Python for the AI math, TypeScript for the database and messages.** The handbook's embedding and scoring examples are Python, so those parts stay in Python. The database queries and WhatsApp cards already existed in TypeScript, so those are reused rather than rewritten. The TypeScript entry point runs the Python script and exchanges JSON with it.

**Hybrid recommendations.** `score.py` keeps the handbook's weights: up to 60 points for matching price, bedrooms, city, and size, and up to 40 for description similarity. A missing value scores 0 for that part instead of crashing, and two missing values don't count as a match. SQL first narrows the pool to active listings of the same type within half to 1.5× the price (at most 200), so the scoring stays fast.

**Comp-validated prices.** Comps are sales in the same city and property type, within ±20% of the listing's size, in the last 6 complete months of data. The comp price is their average $/sqft times the listing's size. Within ±5% counts as in line; fewer than 3 comps is flagged as low confidence; no comps says so instead of dividing by zero.

**Grounded RAG answers.** Each passage sent to the chat model is numbered and labeled with its source, and the system prompt says to answer only from those passages, cite them, and say when they don't cover the question. If even the best passage scores below 0.25 similarity, the chat model isn't called at all. In testing, real questions scored 0.55–0.71 and an unrelated one 0.17.

**Same idea, different names.** The handbook asks about the "list-to-close ratio", but the Primer calls it the "sale-to-list ratio". Embeddings matched them by meaning, and the system prompt tells the model the two names mean the same thing, so the answer uses the Primer's definition and mentions both names.

**The schema reference as a fourth RAG source.** `california_sold` uses RESO-standard names covered by the Trestle documentation, but `rets_property`'s core fields (`L_SystemPrice`, `L_Keyword2`, `LM_Int2_3`, ...) use IDX's own names. The handbook's schema table is indexed as `docs/schema_reference.md`, with each column on one line prefixed by its table name, so a chunk cut from the middle of the table still says which table it's from.

**One entry point, routing in code.** The coordinator agent can only use the `orchestrator` skill, and the orchestrator decides which agents a message needs with keyword rules and a few tie-breakers. The same message always routes the same way, and the routing is covered by tests. Each agent in the handbook's registry is a function in `agents.ts` that runs its skill's existing command and returns its reply with an `ok` flag and the full data.

**Generalizing the handbook's orchestrator.** The handbook's `classifyIntent` returns one intent, with `"mixed"` always meaning search + market. Here it returns a list of intents, so any combination runs in parallel. `Promise.allSettled` keeps the parts that worked if one agent fails, the email agent is wired in, and recommendations can refer to any listing from the last results ("the second one", "#3", an MLS number, or an address), not just the first.

**Mixed requests answer right away.** When a search is part of a bigger request (with market stats or an email), it uses the one-shot search, which returns listings immediately, instead of the conversation that asks follow-up questions. A search on its own keeps the multi-turn conversation.

**Orchestrator memory.** Each user's last intent and last listings shown are saved to `orchestrator/sessions/<user>.json` for 30 minutes, so short replies like "Under $1.2M" continue the search, and "more like the second one" knows which listing that is.

**Future-dated sales are ignored.** Date windows only use sales that closed on or before today.

**The WhatsApp layer is OpenClaw's channel.** The handbook's `onWhatsAppMessage` handler is what OpenClaw's WhatsApp channel already does: it shows the typing indicator, runs the coordinator, and sends the reply. The skills don't hold the WhatsApp connection, so the handbook's `sendTypingIndicator` is the gateway's `typingMode: instant`. In self-chat mode OpenClaw marks itself offline so the phone keeps its notifications, and WhatsApp hides "typing…" from offline devices, so the gateway also reacts to each message with 💬 and updates that reaction while the reply is prepared. The orchestrator returns WhatsApp-ready text (cards with `*bold*` and emoji), long replies are split at line breaks so a card is never cut in half, and an unexpected error becomes "Sorry, I hit an issue. Please try again." while the real error goes to the log.

**Emails are never sent without approval, enforced in code.** An email request only creates a draft and shows a preview. `sendApprovedEmail()` takes a draft id, not an email, so only a saved draft can be sent, and it refuses unless the user's own reply is a clear approval, the draft belongs to the same user, is still pending, is less than 24 hours old, and has a valid address. A sent or cancelled draft can't be sent again, and a failed send leaves the draft pending so it can be retried.

**Approval is its own message.** "send" only counts when it's the whole message, so "send me homes in Irvine" or "send it and find homes in Irvine" never sends an email. The orchestrator passes the user's exact words along, and the email agent checks them again, so the approval is checked twice by separate code.

**Secrets and data limits.** Email and database passwords and API keys are replaced with `***` in any error before it's shown or logged. Every email query is capped at 50 rows: 10 listings per alert, 5 comps, 5 recommendations.

**Safe HTML emails.** Everything from the database is HTML-escaped, photo links are used only if they're plain `http(s)` URLs, and styles are inline because Gmail removes `<style>` blocks. Each email also has a plain-text version, which is also the WhatsApp preview.

**Listing alerts only move forward when sent.** A listing alert saves its search and remembers the date of the last alert. That date only changes once the alert is actually sent, so cancelling one doesn't skip any listings. The first alert covers the last week of the data, since the data is an export that ends in September 2026.

**"To me" comes from settings.** "Email it to me" uses `MY_EMAIL` from `skills/.env`, never an address guessed from the message, and the preview shows the real address before the user approves. The report's city is found anywhere in the message by matching the cities in `california_sold`, so "the Pasadena report" works without "in Pasadena".

**One settings file, one install, one command to deploy.** All the settings live in `skills/.env`, so a password changes in one place, and `skills/.env.example` shows exactly what to fill in. npm workspaces install every skill's packages into one `skills/node_modules` while each skill keeps its own `package.json` and `npm test`. The scripts replace the manual setup: `check.sh` catches the usual reasons the bot stops answering (MySQL not running, a full disk, the gateway down, a missing setting), and `deploy.sh` copies, installs, configures, and restarts in one step.

**Inventory coverage.** `rets_property` only covers some areas. When it has no rows at all for a city, the report says the listings data doesn't cover it, instead of reporting 0 homes for sale.

---

## Progress

| Week | Goal | Status |
|---|---|---|
| 1 | Install OpenClaw, import MLS data, link WhatsApp, architecture doc | ✅ |
| 2 | Parse free-text queries into structured filters (validated on 15 queries) | ✅ |
| 3 | Parameterized query layer for both MLS tables with pagination and property cards | ✅ |
| 4 | Multi-turn WhatsApp conversation with session memory and refinement | ✅ |
| 5 | Market analytics from `california_sold`: medians, DOM, list-to-close, trends, inventory | ✅ |
| 6 | Semantic property search with OpenAI embeddings and cosine similarity | ✅ |
| 7 | Hybrid recommendation engine with comp-validated price assessments | ✅ |
| 8 | Document-aware RAG assistant for real estate terms and MLS fields | ✅ |
| 9 | Multi-agent orchestrator: one entry point that routes and splits queries across all agents | ✅ |
| 10 | WhatsApp communication layer: typing indicator, friendly error fallback, clean formatted replies | ✅ |
| 11 | Email workflows with a draft-then-approve gate: market report, property summary, digest, listing alerts | ✅ |
