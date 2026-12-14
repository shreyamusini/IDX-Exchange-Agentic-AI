// Tests for intent.ts: which agent(s) each message is routed to. No database or API needed.
// Run from skills/orchestrator:
//   node --experimental-strip-types --test tests/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyIntent, SELF, type Intent } from "../scripts/intent.ts";

async function intents(message: string, lastIntent?: Intent): Promise<Intent[]> {
  return (await classifyIntent(message, lastIntent)).intents;
}

const SINGLE: [string, Intent][] = [
  ["3 bed condos in Irvine under 900k", "search"],
  ["recent sales in Irvine", "search"],
  ["what have 3 bedroom homes sold for in Tustin?", "search"],
  ["Something like a cozy beach cottage", "describe"],
  ["charming craftsman with mountain views and character", "describe"],
  ["I want a bright modern home with an open kitchen", "describe"],
  ["Show me homes like MLS# 1118353294", "recommend"],
  ["Show me homes like 350 S Fairway Dr", "recommend"],
  ["homes similar to 892 Toro Canyon Road", "recommend"],
  ["More like the second one, with mountain views", "recommend"],
  ["more like that one", "recommend"],
  ["Homes like 100 Cottage Ln", "recommend"],
  ["Is now a good time to buy in San Diego?", "market"],
  ["What is the median price in Irvine?", "market"],
  ["What is the median price in 92618?", "market"],
  ["Average price per sq ft in Pasadena", "market"],
  ["What are the busiest markets?", "market"],
  ["How's the Irvine market?", "market"],
  ["What is a list-to-close ratio?", "knowledge"],
  ["What does DOM mean?", "knowledge"],
  ["What does L_Keyword2 mean?", "knowledge"],
  ["What columns are in california_sold?", "knowledge"],
  ["What is escrow?", "knowledge"],
  ["What are comps?", "knowledge"],
];

for (const [message, expected] of SINGLE) {
  test(`single intent: "${message}" → ${expected}`, async () => {
    const c = await classifyIntent(message);
    assert.deepEqual(c.intents, [expected]);
    assert.equal(c.mixed, false);
  });
}

const MIXED: [string, Intent[]][] = [
  ["Find me affordable homes in Pasadena and tell me whether prices are rising.", ["search", "market"]],
  ["What does DOM mean, and how fast are homes selling in Irvine?", ["market", "knowledge"]],
  ["Are prices going up in Tustin? Also what is CDOM?", ["market", "knowledge"]],
  ["Draft an email to my client about condos in Tustin", ["search", "email"]],
  ["Find 3 bed homes in Irvine and email my client a summary", ["search", "email"]],
  ["Is the Pasadena market rising? Draft an email for my client", ["market", "email"]],
];

for (const [message, expected] of MIXED) {
  test(`mixed intent: "${message}" → ${expected.join(" + ")}`, async () => {
    const c = await classifyIntent(message);
    assert.deepEqual(c.intents, expected);
    assert.equal(c.mixed, true);
  });
}

test("a definition is knowledge, the same metric in a city is market", async () => {
  assert.deepEqual(await intents("What is a list-to-close ratio?"), ["knowledge"]);
  assert.deepEqual(await intents("What's the list-to-close ratio in Pasadena?"), ["market"]);
});

test("a specific listing beats a description, even with style words in it", async () => {
  assert.deepEqual(await intents("Homes like 100 Cottage Ln"), ["recommend"]);
  assert.deepEqual(await intents("Something like a cozy cabin"), ["describe"]);
});

test("short follow-up replies go back to the home search", async () => {
  assert.deepEqual(await intents("Under $1.2M", "search"), ["search"]);
  assert.deepEqual(await intents("condo", "search"), ["search"]);
  assert.deepEqual(await intents("more"), ["search"]);
});

test("follow-ups only go to search after a search", async () => {
  assert.deepEqual(await intents("condo", "market"), []);
  assert.deepEqual(await intents("condo"), []);
});

test("messages with no intent, and blank messages", async () => {
  assert.deepEqual(await classifyIntent("Hello"), { intents: [], mixed: false });
  assert.deepEqual(await classifyIntent("   "), { intents: [], mixed: false });
});

test("intents always come back in the same order", async () => {
  // knowledge is asked first in the sentence, but market still comes first
  assert.deepEqual(await intents("Also what is CDOM? And are prices going up in Tustin?"), ["market", "knowledge"]);
});

// --- Week 11: approvals and email addresses -------------------------------------------------

test("a reply that is only an approval or a cancel is the approval intent, alone", async () => {
  for (const m of ["send", "Send", "send it", "Send it!", "yes, send it", "approve", "approved", "cancel", "Cancel it", "discard", "don't send", "do not send the email"]) {
    assert.deepEqual(await classifyIntent(m, "search"), { intents: ["approval"], mixed: false }, m);
  }
});

test("messages that mention sending but aren't a plain approval are not approvals", async () => {
  for (const m of ["ok", "sure", "send me homes in Irvine", "send it and find homes in Irvine", "send it tomorrow", "can you send the report?"]) {
    assert.ok(!(await intents(m)).includes("approval"), m);
  }
});

test("a market report request with an email address is market + email", async () => {
  assert.deepEqual(await intents("Email the Pasadena market report to sarah@example.com"), ["market", "email"]);
  assert.deepEqual(await intents("Send the Pasadena market report to sarah@example.com"), ["market", "email"]);
});

test("a report request to the user's own email is market + email", async () => {
  assert.deepEqual(await intents("email the pasadena report to my email address"), ["market", "email"]);
  assert.deepEqual(await intents("Email the Pasadena market report to me"), ["market", "email"]);
});

test("SELF matches the user's own address, not someone else's", () => {
  for (const m of ["to me", "send it to myself", "to my email", "to my e-mail address", "my inbox", "to my own email"]) {
    assert.ok(SELF.test(m), m);
  }
  for (const m of ["to my client", "to my boss", "email Sarah", "sarah@example.com"]) {
    assert.equal(SELF.test(m), false, m);
  }
});
