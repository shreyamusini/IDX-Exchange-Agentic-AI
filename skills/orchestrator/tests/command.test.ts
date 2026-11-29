// Runs the real command, the way OpenClaw does.
// The first two tests need nothing else. The last one uses the real skills (MySQL must be running)
// and is skipped when mls-integration/.env doesn't exist.
// Run from skills/orchestrator:
//   node --experimental-strip-types --test tests/*.test.ts
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const COMMAND = path.join(SKILL_DIR, "scripts", "orchestrate.ts");
const USER = `command-test-${process.pid}`;
after(() => rmSync(path.join(SKILL_DIR, "sessions", `${USER}.json`), { force: true }));

async function orchestrateCommand(...args: string[]): Promise<{ code: number; data: any }> {
  try {
    const { stdout } = await run(process.execPath, ["--experimental-strip-types", COMMAND, ...args], { timeout: 120_000 });
    return { code: 0, data: JSON.parse(stdout) };
  } catch (err) {
    const e = err as { code?: number; stdout?: string };
    return { code: typeof e.code === "number" ? e.code : 1, data: JSON.parse(e.stdout ?? "{}") };
  }
}

test("no --message is an error", async () => {
  const { code, data } = await orchestrateCommand();
  assert.equal(code, 1);
  assert.equal(data.ok, false);
  assert.match(data.error, /--message/);
});

test("the command prints one JSON reply", async () => {
  const { code, data } = await orchestrateCommand("--user", USER, "--message", "Hello");
  assert.equal(code, 0);
  assert.equal(data.ok, true);
  assert.deepEqual(data.intents, []);
  assert.match(data.message, /not sure how to help/);
});

const noDb = existsSync(path.join(SKILL_DIR, "..", "mls-integration", ".env")) ? false : "no mls-integration/.env";

test("the handbook example, end to end with the real skills", { skip: noDb }, async () => {
  const { code, data } = await orchestrateCommand(
    "--user", USER, "--message", "Find me affordable homes in Pasadena and tell me whether prices are rising.",
  );
  assert.equal(code, 0, JSON.stringify(data));
  assert.deepEqual(data.intents, ["search", "market"]);
  assert.equal(data.mixed, true);
  assert.deepEqual(data.results.map((r: any) => [r.agent, r.ok]), [["search", true], ["market", true]]);
  assert.match(data.message, /Homes for sale/);
  assert.match(data.message, /Pasadena market/);
});
