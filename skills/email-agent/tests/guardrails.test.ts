import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_ROWS, clampLimit, isApproval, isValidEmail, redact } from "../scripts/guardrails.ts";

// --- Row limit: never more than 50 rows per query ---------------------------

test("MAX_ROWS is 50", () => {
    assert.equal(MAX_ROWS, 50);
});

test("clampLimit keeps values from 1 to 50", () => {
    assert.equal(clampLimit(1), 1);
    assert.equal(clampLimit(10), 10);
    assert.equal(clampLimit(50), 50);
});

test("clampLimit caps anything above 50", () => {
    assert.equal(clampLimit(51), 50);
    assert.equal(clampLimit(500), 50);
    assert.equal(clampLimit(1_000_000), 50);
    assert.equal(clampLimit(Infinity), 50);
});

test("clampLimit falls back to 50 for missing or bad values", () => {
    assert.equal(clampLimit(undefined), 50);
    assert.equal(clampLimit(NaN), 50);
    assert.equal(clampLimit(0), 50);
    assert.equal(clampLimit(-5), 50);
});

test("clampLimit rounds down decimals", () => {
    assert.equal(clampLimit(7.9), 7);
});

// --- Email addresses ---------------------------------------------------------

test("isValidEmail accepts normal addresses", () => {
    assert.ok(isValidEmail("sarah@example.com"));
    assert.ok(isValidEmail("  sarah.lee+homes@mail.co.uk  "));
});

test("isValidEmail rejects bad addresses", () => {
    for (const bad of ["", "sarah", "sarah@", "@example.com", "sarah@example", "sa rah@example.com", "a@b.com,c@d.com", "a@b.com\nBcc: x@y.com"]) {
        assert.equal(isValidEmail(bad), false, bad);
    }
});

// --- Secrets never appear in logs or errors ----------------------------------

test("redact hides secret values from .env", () => {
    const saved = { ...process.env };
    process.env.EMAIL_PASSWORD = "abcd efgh ijkl mnop";
    process.env.MYSQL_PASSWORD = "dbSecret123";
    process.env.OPENAI_API_KEY = "sk-test-1234567890";
    try {
        const msg = "login abcd efgh ijkl mnop failed; db dbSecret123; key sk-test-1234567890 and again dbSecret123";
        const out = redact(msg);
        assert.ok(!out.includes("abcd efgh ijkl mnop"));
        assert.ok(!out.includes("dbSecret123"));
        assert.ok(!out.includes("sk-test-1234567890"));
        assert.equal(out, "login *** failed; db ***; key *** and again ***");
    } finally {
        process.env = saved;
    }
});

test("redact leaves text alone when no secrets are set, or they're too short", () => {
    const saved = { ...process.env };
    delete process.env.EMAIL_PASSWORD;
    delete process.env.OPENAI_API_KEY;
    process.env.MYSQL_PASSWORD = "a";
    try {
        assert.equal(redact("a normal message"), "a normal message");
    } finally {
        process.env = saved;
    }
});

// --- Approval: only a clear "send" counts ------------------------------------

test("isApproval accepts clear approvals", () => {
    for (const yes of ["send", "Send", "SEND", "send it", "Send it!", "approve", "approved", "yes send", "yes, send it", "Yes, send it.", "  send  "]) {
        assert.ok(isApproval(yes), yes);
    }
});

test("isApproval rejects anything that isn't a clear approval", () => {
    for (const no of [
        "", "ok", "okay", "sure", "yes", "sounds good", "looks good", "go ahead",
        "don't send", "do not send", "dont send it", "send it tomorrow", "send it?", "can you send me listings",
        "send it to bob@example.com", "cancel", "not approved", "send send",
    ]) {
        assert.equal(isApproval(no), false, no);
    }
});
