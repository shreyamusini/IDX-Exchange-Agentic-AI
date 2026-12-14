// New listing alert: active listings in rets_property that match a saved search and were
// listed since the last alert. The search is saved the first time it's used.
import { query } from "../../../mls-integration/scripts/db.ts";
import { describeFilters, listingCard, toListing, type Listing } from "../../../mls-integration/scripts/format.ts";
import { ACTIVE_COLUMNS, activeWhere, sanitizeFilters, type ListingRow } from "../../../mls-integration/scripts/queries.ts";
import { parsePropertyQuery } from "../../../property_search/scripts/parser.ts";
import { clampLimit } from "../guardrails.ts";
import { upsertSearch, type SavedSearch } from "../savedSearches.ts";
import { escapeHtml, footer, listingCardHtml, shortDate, wrap, type EmailContent } from "./common.ts";

export const ALERT_LIMIT = 10;
export const FIRST_ALERT_DAYS = 7;

export type AlertListing = Listing & { listedOn: string | null };

export type ListingAlertData = {
    search: SavedSearch;
    since: string;        // only listings after this date
    checkedAt: string;    // today; becomes the search's lastChecked once the alert is sent
    listings: AlertListing[];
    total: number;        // matches in all, even if more than shown
};

function isoDate(d: Date): string {
    return d.toISOString().slice(0, 10);
}

// First alert for a search: the last week of the data. The data is an export, so "today minus 7 days"
// could be empty; this uses the newest listing date that isn't in the future instead.
async function defaultSince(): Promise<string> {
    const [row] = await query<{ last: string | null }>(
        "SELECT MAX(ListingContractDate) AS last FROM rets_property WHERE ListingContractDate <= CURDATE()",
    );
    const last = row?.last ? new Date(`${String(row.last).slice(0, 10)}T00:00:00Z`) : new Date();
    last.setUTCDate(last.getUTCDate() - FIRST_ALERT_DAYS);
    return isoDate(last);
}

export async function loadListingAlert(userId: string, text: string, limit = ALERT_LIMIT, today = new Date()): Promise<ListingAlertData> {
    const filters = sanitizeFilters(await parsePropertyQuery(text));
    if (!filters.city) {
        throw new Error('Which city should the alert cover? For example: "Email me new listings for 3 bed condos in Irvine under 900k".');
    }
    const search = upsertSearch(userId, filters, describeFilters(filters));
    const since = search.lastChecked ?? (await defaultSince());

    const { where, params } = activeWhere(filters);
    const newer = "ListingContractDate > ? AND ListingContractDate <= CURDATE()";
    const [rows, countRows] = await Promise.all([
        query<ListingRow & { listedOn: string | null }>(
            `SELECT ${ACTIVE_COLUMNS}, ListingContractDate AS listedOn
             FROM rets_property
             WHERE ${where} AND ${newer}
             ORDER BY ListingContractDate DESC, L_ListingID
             LIMIT ${clampLimit(limit)}`,
            [...params, since],
        ),
        query<{ total: number }>(`SELECT COUNT(*) AS total FROM rets_property WHERE ${where} AND ${newer}`, [...params, since]),
    ]);
    return {
        search,
        since,
        checkedAt: isoDate(today),
        listings: rows.map((r) => ({ ...toListing(r), listedOn: r.listedOn ? String(r.listedOn).slice(0, 10) : null })),
        total: Number(countRows[0]?.total ?? 0),
    };
}

export function noNewListingsMessage(d: ListingAlertData): string {
    return `🔔 No new listings for ${d.search.label} since ${shortDate(d.since)}. Nothing to email yet.`;
}

export function listingAlertEmail(d: ListingAlertData): EmailContent {
    const n = d.listings.length;
    const subject = `New listings: ${d.search.label} (${d.total})`;
    const more = d.total > n ? ` Showing the newest ${n} of ${d.total}.` : "";
    const cards = d.listings.map((l, i) => listingCardHtml(l, i + 1, l.listedOn ? [`🆕 Listed ${shortDate(l.listedOn)}`] : []));
    const html = wrap(
        `<h2>🔔 New listings: ${escapeHtml(d.search.label)}</h2>`,
        `<p>${d.total} new listing${d.total === 1 ? "" : "s"} since ${shortDate(d.since)}.${more}</p>`,
        ...cards,
        footer(`Active listings from rets_property that match your saved search. The next alert only includes listings after ${shortDate(d.checkedAt)}.`),
    );
    const text = [
        `🔔 *New listings* · ${d.search.label}`,
        `${d.total} since ${shortDate(d.since)}.${more}`,
        "",
        d.listings.map((l, i) => [listingCard(l, i + 1), l.listedOn ? `🆕 Listed ${shortDate(l.listedOn)}` : null].filter(Boolean).join("\n")).join("\n\n"),
    ].join("\n");
    return { subject, html, text };
}
