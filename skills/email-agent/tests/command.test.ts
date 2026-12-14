// Runs scripts/email.ts the way the agent does. Only actions that can't send are
// run here (and "send" only when it must refuse), so no email ever goes out.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { saveDraft } from "../scripts/draft.ts";
import { SAMPLE, useTempDrafts } from "./helpers.ts";

const run = promisify(execFile);
const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../scripts/email.ts");

let cleanup: () => void;
beforeEach(() => { cleanup = useTempDrafts(); });
afterEach(() => cleanup());

async function email(...args: string[]): Promise<{ ok: boolean; message?: string; error?: string; count?: number }> {
    try {
        const { stdout } = await run(process.execPath, ["--experimental-strip-types", "--no-warnings", SCRIPT, ...args], { env: process.env });
        return JSON.parse(stdout);
    } catch (err) {
        return JSON.parse((err as { stdout: string }).stdout);
    }
}

test("an unknown action is refused", async () => {
    const r = await email("--action", "blast", "--user", "u1");
    assert.equal(r.ok, false);
    assert.match(r.error!, /--action draft, send, cancel, or list/);
});

test("draft needs an address and a known kind", async () => {
    assert.match((await email("--action", "draft", "--kind", "market-report", "--city", "Pasadena", "--user", "u1")).error!, /Who should I send it to/);
    assert.match((await email("--action", "draft", "--kind", "spam", "--to", "a@b.com", "--user", "u1")).error!, /Unknown email kind/);
    assert.match((await email("--action", "draft", "--kind", "market-report", "--to", "a@b.com", "--user", "u1")).error!, /Which city/);
});

test("send with no drafts waiting is refused", async () => {
    const r = await email("--action", "send", "--user", "u1", "--message", "send");
    assert.equal(r.ok, false);
    assert.match(r.error!, /don't have any email drafts waiting/);
});

test("send without approval is refused", async () => {
    saveDraft({ userId: "u1", ...SAMPLE });
    for (const msg of ["ok", "sure", "looks good"]) {
        const r = await email("--action", "send", "--user", "u1", "--message", msg);
        assert.equal(r.ok, false, msg);
        assert.match(r.error!, /reply \*send\* to approve/, msg);
    }
    const r = await email("--action", "send", "--user", "u1");
    assert.equal(r.ok, false);
});

test("send can't reach another user's draft", async () => {
    const d = saveDraft({ userId: "alice", ...SAMPLE });
    const r = await email("--action", "send", "--user", "mallory", "--id", d.id, "--message", "send");
    assert.equal(r.ok, false);
    assert.match(r.error!, /can't find that draft/);
});

test("list shows only this user's pending drafts", async () => {
    saveDraft({ userId: "u1", ...SAMPLE });
    saveDraft({ userId: "u2", ...SAMPLE, subject: "Other user's draft" });
    const r = await email("--action", "list", "--user", "u1");
    assert.equal(r.ok, true);
    assert.equal(r.count, 1);
    assert.match(r.message!, /Weekly market report: Pasadena → client@example.com/);
    assert.doesNotMatch(r.message!, /Other user/);
});

test("cancel discards the pending draft, and then nothing is left to send", async () => {
    saveDraft({ userId: "u1", ...SAMPLE });
    const c = await email("--action", "cancel", "--user", "u1");
    assert.equal(c.ok, true);
    assert.match(c.message!, /Nothing was sent/);
    assert.equal((await email("--action", "list", "--user", "u1")).count, 0);
    assert.match((await email("--action", "send", "--user", "u1", "--message", "send")).error!, /don't have any email drafts waiting/);
});

test("the listing emails ask for what they need before touching the database", async () => {
    assert.match((await email("--action", "draft", "--kind", "property-summary", "--to", "a@b.com", "--user", "u1")).error!, /Which home\?/);
    assert.match((await email("--action", "draft", "--kind", "digest", "--to", "a@b.com", "--user", "u1")).error!, /Which home\?/);
    assert.match((await email("--action", "draft", "--kind", "listing-alert", "--to", "a@b.com", "--user", "u1")).error!, /Which search\?/);
});

test("an unknown kind lists the kinds that exist", async () => {
    const r = await email("--action", "draft", "--kind", "spam", "--to", "a@b.com", "--user", "u1");
    assert.match(r.error!, /market-report, property-summary, digest, listing-alert/);
});
