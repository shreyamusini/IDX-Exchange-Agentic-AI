// "--to me" and finding the report's city in the user's message. No database needed:
// the list of known cities is passed in.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cityFrom, resolveRecipient } from "../scripts/email.ts";

// --- "to me" → the user's own address from .env ------------------------------------

test("a typed address is used as is", () => {
    assert.equal(resolveRecipient("sarah@example.com", {}), "sarah@example.com");
});

test('"me" uses MY_EMAIL from .env', () => {
    assert.equal(resolveRecipient("me", { MY_EMAIL: "shreya@example.com", EMAIL_USER: "bot@example.com" }), "shreya@example.com");
    assert.equal(resolveRecipient(" Me ", { MY_EMAIL: "shreya@example.com" }), "shreya@example.com");
});

test('"me" falls back to EMAIL_USER when MY_EMAIL isn\'t set', () => {
    assert.equal(resolveRecipient("me", { EMAIL_USER: "bot@example.com" }), "bot@example.com");
    assert.equal(resolveRecipient("me", { MY_EMAIL: "  ", EMAIL_USER: "bot@example.com" }), "bot@example.com");
});

test('"me" with no address in .env is refused with a clear message', () => {
    assert.throws(() => resolveRecipient("me", {}), /Add MY_EMAIL to skills\/\.env/);
});

// --- The report's city -------------------------------------------------------------

const KNOWN = ["Pasadena", "South Pasadena", "San Diego", "Irvine", "Tustin"];

test("--city wins when it's given", () => {
    assert.equal(cityFrom("Irvine", "Email the Pasadena market report to a@b.com", KNOWN), "Irvine");
});

test("finds the city anywhere in the message, without 'in'", () => {
    assert.equal(cityFrom(undefined, "Email the Pasadena market report to a@b.com", KNOWN), "Pasadena");
    assert.equal(cityFrom(undefined, "email the pasadena report to my email address", KNOWN), "Pasadena");
    assert.equal(cityFrom(undefined, "Send the San Diego market report to me", KNOWN), "San Diego");
    assert.equal(cityFrom(undefined, "Email me the market report for Tustin", KNOWN), "Tustin");
});

test("a longer city name wins over a shorter one inside it", () => {
    assert.equal(cityFrom(undefined, "Email the South Pasadena report to me", KNOWN), "South Pasadena");
});

test("a city inside an email address is ignored", () => {
    assert.equal(cityFrom(undefined, "Email the market report to bob@irvine.com", KNOWN), null);
    assert.equal(cityFrom(undefined, "Email the Tustin report to bob@irvine.com", KNOWN), "Tustin");
});

test("no city gives null, so the user is asked which city", () => {
    assert.equal(cityFrom(undefined, "Email the market report to me", KNOWN), null);
    assert.equal(cityFrom(undefined, undefined, KNOWN), null);
    assert.equal(cityFrom("  ", undefined, KNOWN), null);
});
