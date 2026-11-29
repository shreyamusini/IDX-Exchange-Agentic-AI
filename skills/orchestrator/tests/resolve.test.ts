// Tests for resolveListing: which listing "the second one" or "MLS# ..." means.
// Run from skills/orchestrator:
//   node --experimental-strip-types --test tests/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveListing } from "../scripts/orchestrate.ts";

const LAST = ["A", "B", "C"];

test("an MLS number in the message wins", () => {
  assert.equal(resolveListing("more like MLS# 1118353294", LAST), "1118353294");
  assert.equal(resolveListing("mls1118353294", LAST), "1118353294");
  assert.equal(resolveListing("homes like 1118353294", LAST), "1118353294");
});

test("positions refer to the last results", () => {
  assert.equal(resolveListing("more like the first one", LAST), "A");
  assert.equal(resolveListing("more like the second one", LAST), "B");
  assert.equal(resolveListing("similar to the 3rd one", LAST), "C");
  assert.equal(resolveListing("more like #2", LAST), "B");
  assert.equal(resolveListing("more like number 3", LAST), "C");
  assert.equal(resolveListing("more like the last one", LAST), "C");
  assert.equal(resolveListing("more like that one", LAST), "A");
});

test("a position that wasn't shown, or no earlier results, gives null", () => {
  assert.equal(resolveListing("more like the fifth one", ["A", "B"]), null);
  assert.equal(resolveListing("more like #9", LAST), null);
  assert.equal(resolveListing("more like the second one", []), null);
  assert.equal(resolveListing("more like that one", []), null);
});

test("an address is cut out of the sentence", () => {
  assert.equal(resolveListing("homes like 350 S Fairway Dr?", []), "350 S Fairway Dr");
  assert.equal(resolveListing("Show me homes like 350 S. Fairway Dr.", []), "350 S. Fairway Dr");
  assert.equal(resolveListing("anything similar to 892 Toro Canyon Road please", []), "892 Toro Canyon Road");
  assert.equal(resolveListing("homes like 412 Pine Ln, with a pool", []), "412 Pine Ln");
});

test("street numbers, ZIPs, and prices aren't mistaken for MLS numbers", () => {
  assert.notEqual(resolveListing("homes like 350 S Fairway Dr", []), "350");
  assert.equal(resolveListing("condos in 92618 under 900000", []), null);
});

test("nothing to go on gives null", () => {
  assert.equal(resolveListing("show me something nice", LAST), null);
});
