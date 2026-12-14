// Property summary email: one listing with its photos, price, details, and comparable sales.
import { query } from "../../../mls-integration/scripts/db.ts";
import { money, toListing, type Listing } from "../../../mls-integration/scripts/format.ts";
import type { ListingRow } from "../../../mls-integration/scripts/queries.ts";
import { dataWindows } from "../../../market-analytics/scripts/analyze.ts";
import { getDataRange } from "../../../market-analytics/scripts/market.ts";
import { findTarget, getComps } from "../../../recommendations/scripts/queries.ts";
import { assessPrice, type PriceAssessment } from "../../../recommendations/scripts/assess.ts";
import { assessmentLine, notFoundMessage } from "../../../recommendations/scripts/format.ts";
import { listingCard } from "../../../mls-integration/scripts/format.ts";
import { clampLimit } from "../guardrails.ts";
import { escapeHtml, footer, listingCardHtml, photoUrls, photosHtml, place, shortDate, wrap, type EmailContent } from "./common.ts";

export const COMPS_SHOWN = 5;

export type CompSale = {
    address: string | null;
    closeDate: string | null;
    closePrice: number | null;
    sqft: number | null;
    beds: number | null;
};

export type PropertySummaryData = {
    listing: Listing;
    photos: string[];
    assessment: PriceAssessment;
    comps: CompSale[];
    compWindow: string;   // "Apr 2026–Aug 2026"
};

// One listing from an MLS number or address. Throws a message for the user when there are none or several.
export async function findOneListing(text: string): Promise<ListingRow> {
    const matches = await findTarget(text);
    if (matches.length === 0) throw new Error(notFoundMessage(text));
    if (matches.length > 1) {
        const options = matches.map((r, i) => {
            const l = toListing(r);
            return `${i + 1}. ${place(l)} · ${money(l.price) ?? "price n/a"} · MLS# ${l.mlsNumber ?? l.id}`;
        });
        throw new Error(["I found a few listings that match. Which one? Ask again with its MLS number.", "", ...options].join("\n"));
    }
    return matches[0];
}

// The most recent comparable sales: same city and type, within 20% of the size, in the comp window.
async function recentComps(l: ListingRow, from: string, to: string, limit = COMPS_SHOWN): Promise<CompSale[]> {
    if (!l.L_City || l.sqft == null || l.sqft <= 0) return [];
    const clauses = ["City = ?", "PropertyType = ?", "LivingArea BETWEEN ? AND ?", "ClosePrice > 0", "CloseDate >= ?", "CloseDate < ?"];
    const params: (string | number)[] = [l.L_City, "Residential", Math.round(l.sqft * 0.8), Math.round(l.sqft * 1.2), from, to];
    if (l.type != null) {
        clauses.push("PropertySubType = ?");
        params.push(l.type);
    }
    return query<CompSale>(
        `SELECT UnparsedAddress AS address, CloseDate AS closeDate, ClosePrice AS closePrice,
                LivingArea AS sqft, BedroomsTotal AS beds
         FROM california_sold
         WHERE ${clauses.join(" AND ")}
         ORDER BY CloseDate DESC, ListingKey
         LIMIT ${clampLimit(limit)}`,
        params,
    );
}

// Database → everything the email needs
export async function loadPropertySummary(text: string): Promise<PropertySummaryData> {
    const row = await findOneListing(text);
    const win = dataWindows(new Date(), await getDataRange(), 6);
    const [photoRows, compsAgg, comps] = await Promise.all([
        query<{ L_Photos: string | null }>("SELECT L_Photos FROM rets_property WHERE L_ListingID = ? LIMIT 1", [String(row.L_ListingID)]),
        getComps(row, win.current.from, win.current.to),
        recentComps(row, win.current.from, win.current.to),
    ]);
    return {
        listing: toListing(row),
        photos: photoUrls(photoRows[0]?.L_Photos),
        assessment: assessPrice(row.price, row.sqft, compsAgg),
        comps,
        compWindow: win.current.label,
    };
}

function assessmentHtml(a: PriceAssessment): string {
    if (a.status === "no-data") return `<p><b>Price check:</b> not enough data (${escapeHtml(a.reason)})</p>`;
    const verdict = a.verdict === "in line"
        ? `In line with comps (${a.deltaPct > 0 ? "+" : ""}${a.deltaPct}%)`
        : `Priced ${Math.abs(a.deltaPct)}% ${a.verdict} comps`;
    const basis = a.lowConfidence ? `only ${a.compCount} similar sale${a.compCount === 1 ? "" : "s"}, so a rough estimate` : `${a.compCount} similar sales`;
    return `<p><b>Price check:</b> ${verdict}. Comps suggest about <b>${money(a.compPrice)}</b> at ${money(a.avgPpsf)}/sqft (${basis}).</p>`;
}

function compsTable(comps: CompSale[]): string {
    if (comps.length === 0) return "<p>No comparable sales in this period.</p>";
    const cell = 'style="padding:6px 10px;border-bottom:1px solid #ddd"';
    const head = ["Address", "Sold", "Price", "Sqft", "Beds"].map((h) => `<td ${cell}><b>${h}</b></td>`).join("");
    const rows = comps.map((c) => "<tr>" + [
        escapeHtml(c.address ?? "—"),
        shortDate(c.closeDate),
        money(c.closePrice) ?? "—",
        c.sqft != null ? Math.round(c.sqft).toLocaleString("en-US") : "—",
        c.beds != null ? String(c.beds) : "—",
    ].map((v) => `<td ${cell}>${v}</td>`).join("") + "</tr>").join("");
    return `<table style="border-collapse:collapse">${"<tr>" + head + "</tr>"}${rows}</table>`;
}

// Data → email. No database, so it's easy to test.
export function propertySummaryEmail(d: PropertySummaryData): EmailContent {
    const subject = `Property summary: ${place(d.listing)}`;
    const html = wrap(
        `<h2>${escapeHtml(place(d.listing))}</h2>`,
        photosHtml(d.photos),
        listingCardHtml(d.listing, null),
        assessmentHtml(d.assessment),
        `<h3>Recent comparable sales (${escapeHtml(d.compWindow)})</h3>`,
        compsTable(d.comps),
        footer(`Comps are closed sales in california_sold from ${d.compWindow}, same city and type, within 20% of the size. The price check is an estimate, not an appraisal.`),
    );
    const compLines = d.comps.map((c) => `• ${c.address ?? "—"} · ${money(c.closePrice) ?? "—"} · ${shortDate(c.closeDate)}`);
    const text = [
        `🏠 *Property summary*`,
        "",
        listingCard(d.listing, 1).replace(/^\*1\. /, "*"),
        d.photos.length ? `📸 ${d.photos.length} photo${d.photos.length === 1 ? "" : "s"} in the email` : null,
        assessmentLine(d.assessment),
        "",
        `*Recent comps (${d.compWindow})*`,
        ...(compLines.length ? compLines : ["No comparable sales in this period."]),
        "",
        "_The price check is an estimate, not an appraisal._",
    ].filter((x) => x !== null).join("\n");
    return { subject, html, text };
}
