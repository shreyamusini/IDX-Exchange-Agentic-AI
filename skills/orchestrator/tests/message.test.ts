// How orchestrate.ts gets the user's message: --message, or stdin (what the agent uses).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { messageFrom } from "../scripts/orchestrate.ts";

test("--message wins when given", () => {
    assert.equal(messageFrom("  homes in Irvine ", () => "ignored"), "homes in Irvine");
});

test("without --message, stdin is used", () => {
    assert.equal(messageFrom(undefined, () => "Show me homes in Irvine under $1.2M\n"), "Show me homes in Irvine under $1.2M");
});

test("no message anywhere gives an empty string", () => {
    assert.equal(messageFrom(undefined, () => { throw new Error("no stdin"); }), "");
});

test("a quoted heredoc keeps $ amounts, quotes, and apostrophes; double quotes don't", () => {
    const viaHeredoc = execFileSync("bash", ["-c", "cat <<'MSG'\nunder $1.2M, what's \"new\"\nMSG"], { encoding: "utf8" });
    assert.equal(viaHeredoc.trim(), `under $1.2M, what's "new"`);
    const viaDoubleQuotes = execFileSync("bash", ["-c", 'printf "%s" "under $1.2M"'], { encoding: "utf8" });
    assert.equal(viaDoubleQuotes, "under .2M");   // the bug this fixes
});

test("the command reads a heredoc end to end", () => {
    // A message no agent handles, so nothing touches the database or OpenAI.
    const out = execFileSync("bash", ["-c", "node --experimental-strip-types scripts/orchestrate.ts --user message-test <<'MSG'\nhello $1.2M\nMSG"], { encoding: "utf8" });
    const data = JSON.parse(out);
    assert.equal(data.ok, true);
});
