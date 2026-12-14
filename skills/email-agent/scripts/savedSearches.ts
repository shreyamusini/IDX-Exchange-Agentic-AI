// Saved searches for listing alerts: one JSON file per user in saved-searches/.
// Each search remembers when it was last emailed, so the next alert only has newer listings.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { safeUserId } from "../../mls-integration/scripts/session.ts";
import type { PropertyFilters } from "../../mls-integration/scripts/queries.ts";

export interface SavedSearch {
    id: string;
    filters: PropertyFilters;
    label: string;             // "Irvine · Condo · 3+ bd · under $900K"
    createdAt: number;
    lastChecked?: string;      // "YYYY-MM-DD": the date of the last alert that was sent
}

function searchesDir(): string {
    return process.env.EMAIL_SAVED_SEARCHES_DIR ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../saved-searches");
}

// safeUserId keeps an ID like "../../x" from pointing outside the folder
function searchesFile(userId: string): string {
    return path.join(searchesDir(), `${safeUserId(userId)}.json`);
}

// Same filters → same id, whatever order the keys are in
export function searchId(filters: PropertyFilters): string {
    const stable = JSON.stringify(Object.keys(filters).sort().map((k) => [k, (filters as Record<string, unknown>)[k] ?? null]));
    return createHash("sha1").update(stable).digest("hex").slice(0, 8);
}

export function listSearches(userId: string): SavedSearch[] {
    try {
        const saved = JSON.parse(readFileSync(searchesFile(userId), "utf8"));
        return Array.isArray(saved) ? (saved as SavedSearch[]) : [];
    } catch {
        return [];
    }
}

function writeSearches(userId: string, searches: SavedSearch[]): void {
    mkdirSync(searchesDir(), { recursive: true });
    writeFileSync(searchesFile(userId), JSON.stringify(searches, null, 2));
}

// Returns the saved search for these filters, saving it first if it's new.
export function upsertSearch(userId: string, filters: PropertyFilters, label: string): SavedSearch {
    const searches = listSearches(userId);
    const id = searchId(filters);
    const found = searches.find((s) => s.id === id);
    if (found) return found;
    const search: SavedSearch = { id, filters, label, createdAt: Date.now() };
    writeSearches(userId, [...searches, search]);
    return search;
}

export function getSearch(userId: string, id: string): SavedSearch | null {
    return listSearches(userId).find((s) => s.id === id) ?? null;
}

// Called only after an alert email was actually sent, so a cancelled alert doesn't skip listings.
export function markChecked(userId: string, id: string, date: string): void {
    const searches = listSearches(userId);
    const s = searches.find((x) => x.id === id);
    if (!s) return;
    s.lastChecked = date;
    writeSearches(userId, searches);
}
