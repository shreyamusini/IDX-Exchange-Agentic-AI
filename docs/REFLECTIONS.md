# Reflection: IDX Exchange Agentic AI MLS Assistant

## What I built

I built an MLS assistant that people use through WhatsApp. A message goes to an OpenClaw gateway, which runs a single coordinator agent. That agent has exactly one skill, the **orchestrator**. The orchestrator works out what the user is asking, sends the request to the right specialist skills (in parallel when one message asks for more than one thing), and combines their answers into one WhatsApp-ready reply.

The specialist skills, each built in its own week:

- **Property search** (Weeks 2–4): a parser turns user requests ("3 bed condos in Irvine under $900K") into filters, and a query layer searches active listings in `rets_property` with parameterized SQL. A conversation layer asks follow-up questions (city, budget, type) and remembers each user's search between messages, so a follow-up changes only the filter it mentions and keeps the rest of the search.
- **Market analytics** (Week 5): reports from closed sales in `california_sold`: median and average price, price per square foot, days on market, sale-to-list percentage, inventory and months of supply, a 12-month trend, and a short "market read" of whether the market favors buyers or sellers.
- **Semantic search** (Week 6): every active listing (about 49,000) is embedded with OpenAI's `text-embedding-3-small`, so a description like "charming craftsman bungalow with natural light" is matched semantically.
- **Recommendations** (Week 7): "homes like the first one" scores candidates out of 100: 60 points from price, bedrooms, city and size, and 40 from how similar the descriptions are. Each one then gets a price check against comparable recent sales (same city and type, similar size, last six months).
- **Knowledge assistant / RAG** (Week 8): answers real estate questions ("what's a list-to-close ratio?") only from indexed source documents, and cites the source.
- **Orchestrator** (Week 9): intent classification, parallel agents with `Promise.allSettled` (one failing agent doesn't take down the others), and memory of the last listings shown.
- **WhatsApp layer** (Week 10): a friendly error message when something unexpected fails, long replies split at line breaks so a listing card is never cut in half, and status reactions to let the user know what the agent is doing.
- **Email with a human in the loop** (Week 11): any report, listing summary, recommendation digest or new-listing alert can be emailed, but only as a draft first. Nothing is sent until the user replies "send" as its own message. The check is in code, not just in the AI's instructions: the draft must belong to that user, still be pending, be less than 24 hours old, and the reply has to be a clear approval ("ok" or "looks good" doesn't count).

Beyond these skills, I added the pieces that tie the project together into a complete, deployable product: one shared settings file, npm workspaces with a shared TypeScript config, scripts to set up, check, test and deploy everything, a Docker setup (gateway plus MySQL) that can run on a server, a read-only database user for the skills, and a test suite for every skill. The repo also has an architecture document with diagrams and a schema reference for both tables.

## What worked well

- **One orchestrator in front of focused skills.** Each skill stays small and testable on its own, and adding email in Week 11 meant adding one agent and one routing rule, not rewriting the system. Running agents in parallel keeps mixed requests ("homes in San Diego and how's the market?") fast.
- **Putting the important rules in code.** The language model is good at conversation but doesn't follow instructions perfectly every time. Early on it sometimes replied that it had "no email-sending tool" instead of running the command. So the things that must never go wrong, like sending email, approving a draft, limiting rows, and hiding secrets from errors, are enforced in TypeScript and covered by tests. That's what makes the human-in-the-loop guarantee real.
- **Tests.** Every skill has its own suite, and `deploy.sh` refuses to deploy if any test fails. That caught several regressions before they reached WhatsApp, and made late changes (like the ones the day before the demo) much less risky.
- **Hybrid recommendations.** Combining structured similarity with embedding similarity, plus a price check against real sales, gives results that are easy to explain: you can see *why* a home was recommended and whether it looks fairly priced.
- **Treating data quirks in code.** I didn't change the internship data. Instead I handled its quirks in queries: future close dates (`CloseDate <= CURDATE()`), cryptic column names (`L_Keyword2` = beds, `LM_Int2_3` = square feet), and flags stored as `1`/`NULL`. These are documented in the schema notes.

## What was hard, and what I learned

- **An index that looked fine but wasn't.** Semantic search returned weak matches and every recommendation scored exactly 60/100. The embeddings file held only 20 listings from an early test run, so the description part of the score was always zero. Rebuilding it embedded about 49,000 listings. Lesson: check that an index actually covers the data, not just that the file exists.
- **Scale changes the design.** The full index as JSON was 1.5 GB, and each search took about 18 seconds just to load it. Storing the vectors as a float32 NumPy matrix (about 300 MB) with a small metadata file brought a search down to under 2 seconds, and lets the recommendation scorer read only the rows it needs. The rebuild also hit OpenAI's rate limit, so `build.py` now retries and saves progress every 1,000 listings.
- **The shell can change the user's words.** "Show me homes in Irvine under $1.2M" sometimes became "under .2M", because the agent wrote the command in double quotes and the shell read `$1` as a variable. It only failed sometimes, because the model doesn't always quote the same way. The fix was to stop depending on its quoting: the message is now passed on stdin through a quoted heredoc. Lesson: when an AI writes commands, assume the formatting will vary, and design so it doesn't matter.
- **Memory outside the framework.** `/new` cleared OpenClaw's chat but not my skills' saved searches, so old filters carried into new conversations. I fixed this with an OpenClaw hook that clears the sender's saved search on `/new` and greets them with what they can ask, and by treating a complete new request ("Show me homes in…") as a new search.
- **Platform limits.** In WhatsApp self-chat mode, OpenClaw stays offline so the phone keeps getting notifications, and WhatsApp hides "typing…" from offline devices. Typing is turned on in the config, but I added status reactions so users can still see that the assistant is working.
- **Operations.** I also dealt with the disk filling up and crashing the gateway, MySQL logins failing after a restart (its password cache resets), and refreshing the data, which means rebuilding the embeddings and redeploying afterwards. Writing these into scripts (`check.sh`, `deploy.sh`) means the next time is one command instead of a debugging session.

## What could be better

- **Fairer price checks in big cities.** Comparable sales are chosen by city, which is too broad for Los Angeles: its average price per square foot includes much pricier neighborhoods, so homes in South LA all look "below comps". Comparing within the same zip code first, and falling back to the city, would be more accurate.
- **More search filters.** Budgets are a maximum only. A minimum price ("between $800K and $1M") and more features (garage, lot size, school district) would make search more useful.
- **Smarter intent classification.** Routing uses keyword rules, which are fast, predictable and easy to test, but can miss unusual phrasing. A small language-model classifier with the rules as a fallback could handle more ways of asking.
- **Polish in the replies.** Some raw database values still show (for example "ManufacturedOnLand" instead of "Manufactured home"), and a few numbers are missing thousands separators.
- **Year-over-year trends.** The data covers about a year, so reports can't compare with the same months a year earlier yet. With more history, year-over-year changes are a natural addition.
- **Measuring quality, not just correctness.** The tests check that each piece works, but not how *good* the semantic matches or recommendations are. A small set of hand-labeled example searches would let me measure that and compare changes.
- **A dedicated WhatsApp number and a server.** A separate number for the assistant would bring back the real typing indicator and avoid self-chat quirks. The Docker setup is ready for a small cloud server, so the assistant could run around the clock instead of only while my laptop is on.
- **Automated data refresh.** Refreshing the database, rebuilding embeddings and redeploying are separate manual steps today. One script or scheduled job could do all three.

## Summary

The biggest lesson was that building an agentic system is as much about setting rules and structuring things correctly for the AI to use as it is about implementing the AI itself: clear contracts between skills, rules enforced in code, tests that run before every deploy, and designs that still work when the model behaves a little differently each time. The project ended up as a working multi-agent assistant that searches, analyzes, recommends, explains, and drafts emails safely, all from one WhatsApp chat.
