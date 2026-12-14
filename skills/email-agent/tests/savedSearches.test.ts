// Saved searches for listing alerts, and the draft "meta" that tells a sent alert which search it was for.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getSearch, listSearches, markChecked, searchId, upsertSearch } from "../scripts/savedSearches.ts";
import { draftEmail } from "../scripts/mailer.ts";
import { loadDraft } from "../scripts/draft.ts";
import { useTempDrafts } from "./helpers.ts";
import type { PropertyFilters } from "../../mls-integration/scripts/queries.ts";

let dir: string;
let cleanupDrafts: () => void;
beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "saved-searches-"));
    process.env.EMAIL_SAVED_SEARCHES_DIR = dir;
    cleanupDrafts = useTempDrafts();
});
afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.EMAIL_SAVED_SEARCHES_DIR;
    cleanupDrafts();
});

const IRVINE: PropertyFilters = { city: "Irvine", maxPrice: 900000, beds: 3, baths: null, sqft: null, type: "Condominium", pool: null, hasView: null, maxHOA: null };

test("the same filters always get the same id, whatever the key order", () => {
    const reordered = { type: "Condominium", city: "Irvine", beds: 3, maxPrice: 900000, baths: null, sqft: null, pool: null, hasView: null, maxHOA: null } as PropertyFilters;
    assert.equal(searchId(IRVINE), searchId(reordered));
    assert.notEqual(searchId(IRVINE), searchId({ ...IRVINE, beds: 2 }));
    assert.match(searchId(IRVINE), /^[a-f0-9]{8}$/);
});

test("upsertSearch saves a new search once and returns it again after", () => {
    const a = upsertSearch("u1", IRVINE, "Irvine condos");
    const b = upsertSearch("u1", IRVINE, "Irvine condos");
    assert.equal(a.id, b.id);
    assert.equal(listSearches("u1").length, 1);
    assert.equal(a.lastChecked, undefined);
});

test("each user has their own searches", () => {
    upsertSearch("u1", IRVINE, "Irvine condos");
    assert.deepEqual(listSearches("u2"), []);
});

test("markChecked moves a search's lastChecked forward", () => {
    const s = upsertSearch("u1", IRVINE, "Irvine condos");
    markChecked("u1", s.id, "2026-12-14");
    assert.equal(getSearch("u1", s.id)?.lastChecked, "2026-12-14");
    assert.equal(upsertSearch("u1", IRVINE, "Irvine condos").lastChecked, "2026-12-14");
});

test("markChecked ignores an unknown search", () => {
    markChecked("u1", "deadbeef", "2026-12-14");
    assert.deepEqual(listSearches("u1"), []);
});

test("a user id can't write outside the saved-searches folder", () => {
    upsertSearch("../../evil", IRVINE, "x");
    const files = readdirSync(dir);
    assert.equal(files.length, 1);
    assert.ok(!existsSync(path.join(dir, "..", "..", "evil.json")));
});

test("a draft keeps its meta, so a sent alert knows which search to move forward", () => {
    const d = draftEmail("u1", "a@b.com", "New listings", "<p>x</p>", "x", { kind: "listing-alert", savedSearchId: "abc12345", checkedAt: "2026-12-14" });
    assert.deepEqual(loadDraft(d.id)?.meta, { kind: "listing-alert", savedSearchId: "abc12345", checkedAt: "2026-12-14" });
    const plain = draftEmail("u1", "a@b.com", "Report", "<p>x</p>", "x");
    assert.equal(loadDraft(plain.id)?.meta, undefined);
});
