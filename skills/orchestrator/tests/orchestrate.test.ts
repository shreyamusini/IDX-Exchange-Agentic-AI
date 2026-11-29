// Tests for orchestrate(): routing, mixed intents run in parallel, merging, failures, and memory.
// Fake agents stand in for the real skills, so no database, venv, or API is needed.
// Run from skills/orchestrator:
//   node --experimental-strip-types --test tests/*.test.ts
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AgentResult } from "../scripts/agents.ts";
import { loadSession, orchestrate, type Agents } from "../scripts/orchestrate.ts";

const SESSIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "sessions");
const usedUsers: string[] = [];
after(() => {
  for (const u of usedUsers) rmSync(path.join(SESSIONS_DIR, `${u}.json`), { force: true });
});

let n = 0;
function newUser(): string {
  const u = `orchestrator-test-${process.pid}-${n++}`;
  usedUsers.push(u);
  return u;
}

// Fake agents that record what they were called with. Each waits `delayMs` before answering.
function fakeAgents(delayMs = 0, overrides: Partial<Agents> = {}) {
  const calls: string[] = [];
  const wait = () => new Promise((r) => setTimeout(r, delayMs));
  const agents: Agents = {
    search: async (q, user) => { calls.push(`search:${user}`); await wait(); return { agent: "search", ok: true, message: "🔎 *2 homes* · Pasadena", data: { results: [{ id: "111" }, { id: "222" }] } }; },
    describe: async () => { calls.push("describe"); await wait(); return { agent: "describe", ok: true, message: "✨ 1 match", data: { results: [{ id: "333" }] } }; },
    recommend: async (listing) => { calls.push(`recommend:${listing}`); await wait(); return { agent: "recommend", ok: true, message: `🏡 homes like ${listing}`, data: { results: [{ listing: { id: "444" } }] } }; },
    market: async () => { calls.push("market"); await wait(); return { agent: "market", ok: true, message: "📊 *Pasadena market*", data: { area: "Pasadena" } }; },
    knowledge: async () => { calls.push("knowledge"); await wait(); return { agent: "knowledge", ok: true, message: "DOM means Days on Market. (Sources: Primer)" }; },
    ...overrides,
  };
  return { agents, calls };
}

// --- The handbook's example ---------------------------------------------------------------

test("the handbook example routes to search and market, in parallel, and merges them", async () => {
  const { agents, calls } = fakeAgents(150);
  const user = newUser();
  const started = Date.now();
  const r = await orchestrate("Find me affordable homes in Pasadena and tell me whether prices are rising.", user, agents);
  const elapsed = Date.now() - started;

  assert.deepEqual(r.intents, ["search", "market"]);
  assert.equal(r.mixed, true);
  assert.deepEqual(calls.sort(), ["market", `search:${user}`]);
  // each fake agent takes 150 ms; one after the other would take 300+ ms
  assert.ok(elapsed < 280, `took ${elapsed} ms, so the agents didn't run in parallel`);
  assert.deepEqual(r.results.map((x) => x.agent), ["search", "market"]);
  assert.match(r.message, /Homes for sale[\s\S]*2 homes[\s\S]*Market update[\s\S]*Pasadena market/);
});

// --- Routing to each of the five agents -----------------------------------------------------

const ROUTES: [string, string, RegExp][] = [
  ["3 bed condos in Irvine under 900k", "search", /2 homes/],
  ["Something like a cozy beach cottage", "describe", /1 match/],
  ["Show me homes like MLS# 1118353294", "recommend:1118353294", /homes like 1118353294/],
  ["Is now a good time to buy in San Diego?", "market", /Pasadena market/],
  ["What does DOM mean?", "knowledge", /Days on Market/],
];

for (const [message, expectedCall, reply] of ROUTES) {
  test(`routes "${message}" to one agent`, async () => {
    const { agents, calls } = fakeAgents();
    const user = newUser();
    const r = await orchestrate(message, user, agents);
    assert.equal(r.mixed, false);
    const expected = expectedCall === "search" ? `search:${user}` : expectedCall;   // search also gets the user ID
    assert.deepEqual(calls, [expected]);
    assert.match(r.message, reply);
    assert.doesNotMatch(r.message, /Homes for sale\*/);     // a single result isn't wrapped in a section
  });
}

test("the email agent summarizes the other agents' results", async () => {
  const { agents, calls } = fakeAgents();
  const r = await orchestrate("Draft an email to Sarah about condos in Tustin", newUser(), agents);
  assert.deepEqual(r.intents, ["search", "email"]);
  assert.equal(calls.length, 1);                          // only search ran; email uses its result
  assert.match(r.message, /Draft email/);
  assert.match(r.message, /Hi Sarah,/);
  assert.match(r.message, /2 homes/);
});

test("market and knowledge together are merged into one reply", async () => {
  const { agents, calls } = fakeAgents();
  const r = await orchestrate("What does DOM mean, and how fast are homes selling in Irvine?", newUser(), agents);
  assert.deepEqual(r.intents, ["market", "knowledge"]);
  assert.deepEqual(calls.sort(), ["knowledge", "market"]);
  assert.match(r.message, /Market update[\s\S]*Explanation/);
});

test("mixed requests ask the search for results now; a search on its own keeps the conversation", async () => {
  const seen: [string, boolean | undefined][] = [];
  const { agents } = fakeAgents(0, {
    search: async (q, user, mixed) => {
      seen.push([q, mixed]);
      return { agent: "search", ok: true, message: "🔎 *2 homes* · Pasadena", data: { results: [{ id: "111" }] } };
    },
  });
  await orchestrate("Find me affordable homes in Pasadena and tell me whether prices are rising.", newUser(), agents);
  await orchestrate("Draft an email to my client about condos in Tustin", newUser(), agents);
  await orchestrate("3 bed condos in Irvine", newUser(), agents);
  assert.deepEqual(seen.map(([, mixed]) => mixed), [true, true, false]);
});

// --- Failures ----------------------------------------------------------------------------------

test("one agent crashing doesn't lose the other half of a mixed reply", async () => {
  const { agents } = fakeAgents(0, { market: async () => { throw new Error("boom"); } });
  const original = console.error;
  console.error = () => {};                               // keep the test output quiet
  try {
    const r = await orchestrate("Find me affordable homes in Pasadena and tell me whether prices are rising.", newUser(), agents);
    assert.deepEqual(r.results.map((x) => [x.agent, x.ok]), [["search", true], ["market", false]]);
    assert.match(r.message, /2 homes/);
    assert.match(r.message, /Couldn't get this part/);
  } finally {
    console.error = original;
  }
});

test("an agent that returns ok: false is shown as an error part", async () => {
  const failed: AgentResult = { agent: "market", ok: false, message: "Couldn't connect to MySQL." };
  const { agents } = fakeAgents(0, { market: async () => failed });
  const r = await orchestrate("Find homes in Pasadena and tell me whether prices are rising.", newUser(), agents);
  assert.match(r.message, /Couldn't get this part: Couldn't connect to MySQL\./);
});

test("a message with no intent gets the help reply and runs no agents", async () => {
  const { agents, calls } = fakeAgents();
  const r = await orchestrate("Hello", newUser(), agents);
  assert.deepEqual(r.intents, []);
  assert.deepEqual(calls, []);
  assert.match(r.message, /not sure how to help/);
});

// --- Memory between messages ---------------------------------------------------------------

test("a follow-up reply goes back to the search", async () => {
  const { agents, calls } = fakeAgents();
  const user = newUser();
  await orchestrate("3 bed condos in Irvine", user, agents);
  calls.length = 0;
  const r = await orchestrate("Under $1.2M", user, agents);
  assert.deepEqual(r.intents, ["search"]);
  assert.deepEqual(calls, [`search:${user}`]);
});

test("\"the second one\" refers to the last listings shown", async () => {
  const { agents, calls } = fakeAgents();
  const user = newUser();
  await orchestrate("3 bed condos in Irvine", user, agents);            // shows 111, 222
  calls.length = 0;
  const r = await orchestrate("more like the second one", user, agents);
  assert.deepEqual(calls, ["recommend:222"]);
  assert.match(r.message, /homes like 222/);
});

test("a question in between doesn't erase the remembered listings", async () => {
  const { agents, calls } = fakeAgents();
  const user = newUser();
  await orchestrate("3 bed condos in Irvine", user, agents);            // shows 111, 222
  await orchestrate("What does DOM mean?", user, agents);               // shows no listings
  calls.length = 0;
  await orchestrate("more like the first one", user, agents);
  assert.deepEqual(calls, ["recommend:111"]);
});

test("\"the second one\" with nothing shown yet asks which home, without calling the agent", async () => {
  const { agents, calls } = fakeAgents();
  const r = await orchestrate("more like the second one", newUser(), agents);
  assert.deepEqual(r.intents, ["recommend"]);
  assert.deepEqual(calls, []);
  assert.match(r.message, /Which home\?/);
});

test("sessions are saved per user and expire after 30 minutes", async () => {
  const { agents } = fakeAgents();
  const a = newUser(), b = newUser();
  await orchestrate("3 bed condos in Irvine", a, agents);
  assert.deepEqual(loadSession(a).lastListings, ["111", "222"]);
  assert.equal(loadSession(a).lastIntent, "search");
  assert.deepEqual(loadSession(b).lastListings, []);                    // another user starts fresh

  // saveSession always stamps the current time, so write an old session by hand
  writeFileSync(path.join(SESSIONS_DIR, `${a}.json`),
    JSON.stringify({ lastIntent: "search", lastListings: ["111"], updatedAt: Date.now() - 31 * 60 * 1000 }));
  assert.deepEqual(loadSession(a).lastListings, []);
});

test("a damaged session file starts fresh instead of crashing", async () => {
  const user = newUser();
  mkdirSync(SESSIONS_DIR, { recursive: true });
  writeFileSync(path.join(SESSIONS_DIR, `${user}.json`), "{not json");
  assert.deepEqual(loadSession(user).lastListings, []);
  assert.ok(existsSync(path.join(SESSIONS_DIR, `${user}.json`)));
});
