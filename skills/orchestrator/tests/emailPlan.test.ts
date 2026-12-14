// planEmail(): which email template a request with an address (or "to me") gets. No database needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyIntent } from "../scripts/intent.ts";
import { planEmail } from "../scripts/orchestrate.ts";

const LAST = ["111", "222", "333"];   // listings from the last search, in order

async function plan(message: string, last = LAST) {
    const { intents } = await classifyIntent(message);
    return planEmail(message, intents, last);
}

test("a market report", async () => {
    assert.deepEqual(await plan("Email the Pasadena market report to me"), { kind: "market-report" });
});

test("a listing alert", async () => {
    assert.deepEqual(await plan("Email me new listings for 3 bed condos in Irvine under 900k"), { kind: "listing-alert" });
    assert.deepEqual(await plan("Send new listings in Tustin to sarah@example.com"), { kind: "listing-alert" });
});

test("a digest of homes like a listing from the last search", async () => {
    assert.deepEqual(await plan("Email me homes like the second one"), { kind: "digest", listing: "222" });
    assert.deepEqual(await plan("Email homes similar to MLS# 1118353294 to sarah@example.com"), { kind: "digest", listing: "1118353294" });
});

test("a digest by address stops before ' to <recipient>'", async () => {
    assert.deepEqual(await plan("Email homes like 350 S Fairway Dr to me"), { kind: "digest", listing: "350 S Fairway Dr" });
});

test("a digest without a home asks which one", async () => {
    assert.deepEqual(await plan("Email me homes like the second one", []), { ask: "Which home? Send its MLS number or address, or say 'the first one' after a search." });
});

test("a property summary of a listing from the last search, an MLS number, or an address", async () => {
    assert.deepEqual(await plan("Email a summary of the first one to me"), { kind: "property-summary", listing: "111" });
    assert.deepEqual(await plan("Email the third one to sarah@example.com"), { kind: "property-summary", listing: "333" });
    assert.deepEqual(await plan("Email MLS# 1179422070 to me"), { kind: "property-summary", listing: "1179422070" });
    assert.deepEqual(await plan("Email me a summary of 463 Macdonald Street"), { kind: "property-summary", listing: "463 Macdonald Street" });
    assert.deepEqual(await plan("Email a summary of 463 Macdonald Street to sarah@example.com"), { kind: "property-summary", listing: "463 Macdonald Street" });
});

test("nothing that fits a template falls back to the text-only draft", async () => {
    assert.equal(await plan("Email me a summary"), null);
    assert.equal(await plan("Email me homes in Irvine under 900k"), null);
});
