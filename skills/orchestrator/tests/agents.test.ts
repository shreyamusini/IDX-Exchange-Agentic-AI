// emailReportAgent's checks that run before email-agent is called. No database or email needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { emailReportAgent } from "../scripts/agents.ts";

test("asks for an address when the message has none and doesn't mean the user's own", async () => {
  for (const message of ["Email the Pasadena market report", "Email the Pasadena market report to my client"]) {
    const r = await emailReportAgent(message, "u1");
    assert.equal(r.agent, "email");
    assert.equal(r.ok, true);
    assert.equal(r.message, "Which email address should I send it to?", message);
  }
});
