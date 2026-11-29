// Tests for email.ts and combine.ts: how agent results become one reply. No database needed.
// Run from skills/orchestrator:
//   node --experimental-strip-types --test tests/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AgentResult } from "../scripts/agents.ts";
import { listingIds } from "../scripts/agents.ts";
import { formatCombinedResponse } from "../scripts/combine.ts";
import { emailDraftAgent } from "../scripts/email.ts";

const homes: AgentResult = { agent: "search", ok: true, message: "🔎 *5 homes* · Pasadena" };
const market: AgentResult = { agent: "market", ok: true, message: "📊 *Pasadena market*\nMedian *$1.3M*", data: { area: "Pasadena" } };
const broken: AgentResult = { agent: "knowledge", ok: false, message: "Couldn't connect to MySQL." };

// --- formatCombinedResponse ---------------------------------------------------------

test("one result is passed through unchanged", () => {
  assert.equal(formatCombinedResponse([homes]), homes.message);
});

test("several results become titled sections, in the order given", () => {
  const msg = formatCombinedResponse([homes, market]);
  assert.match(msg, /\*🏠 Homes for sale\*\n🔎 \*5 homes\*/);
  assert.match(msg, /\*📊 Market update\*\n📊 \*Pasadena market\*/);
  assert.ok(msg.indexOf("Homes for sale") < msg.indexOf("Market update"));
});

test("a failed part is shown, not dropped, and the rest still appears", () => {
  const msg = formatCombinedResponse([homes, broken]);
  assert.match(msg, /5 homes/);
  assert.match(msg, /Couldn't get this part: Couldn't connect to MySQL\./);
});

// --- emailDraftAgent ----------------------------------------------------------------------

test("email has a subject from the sections and the city, and a plain-text body", () => {
  const r = emailDraftAgent("Draft an email to my client", [homes, market]);
  assert.equal(r.agent, "email");
  assert.equal(r.ok, true);
  assert.equal(r.data.subject, "Homes for sale and Market update: Pasadena");
  assert.match(r.data.body, /^Hi,/);
  assert.match(r.data.body, /HOMES FOR SALE\n🔎 5 homes · Pasadena/);
  assert.match(r.data.body, /MARKET UPDATE/);
  assert.doesNotMatch(r.data.body, /\*/);                 // WhatsApp bold removed
  assert.match(r.message, /Draft email/);
  assert.match(r.message, /Subject: Homes for sale and Market update: Pasadena/);
});

test("email greets a named recipient", () => {
  assert.match(emailDraftAgent("Draft an email to Sarah about homes", [homes]).data.body, /^Hi Sarah,/);
  assert.match(emailDraftAgent("email my client", [homes]).data.body, /^Hi,/);
  assert.match(emailDraftAgent("Email Me the details", [homes]).data.body, /^Hi,/);
});

test("email leaves out failed parts", () => {
  const r = emailDraftAgent("email my client", [homes, broken]);
  assert.doesNotMatch(r.data.body, /MySQL/);
  assert.equal(r.data.subject, "Homes for sale");
});

test("email with nothing to summarize asks what to include", () => {
  const r = emailDraftAgent("email my client", []);
  assert.equal(r.ok, true);
  assert.equal(r.data, undefined);
  assert.ok(r.message.length > 0);
});

// --- listingIds ------------------------------------------------------------------------

test("listing IDs are found in every skill's result shape", () => {
  assert.deepEqual(listingIds({ results: [{ id: 1 }, { id: "2" }] }), ["1", "2"]);           // search, describe
  assert.deepEqual(listingIds({ results: [{ listing: { id: "9" } }] }), ["9"]);             // recommendations
  assert.deepEqual(listingIds({ active: { results: [{ id: "5" }] } }), ["5"]);              // one-shot search
  assert.deepEqual(listingIds({ results: [{ id: "1" }, {}, { listing: {} }] }), ["1"]);     // missing IDs skipped
  assert.deepEqual(listingIds({ area: "Pasadena" }), []);                                    // market: no listings
  assert.deepEqual(listingIds(null), []);
  assert.deepEqual(listingIds(undefined), []);
});
