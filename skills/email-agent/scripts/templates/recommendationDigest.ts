// Personalized recommendation digest: the homes most like one listing, each with a price check.
// Reuses the Week 7 recommendations skill (candidates, similarity scoring, comps).
import { toListing, type Listing } from "../../../mls-integration/scripts/format.ts";
import { dataWindows } from "../../../market-analytics/scripts/analyze.ts";
import { getDataRange } from "../../../market-analytics/scripts/market.ts";
import { getCandidates, getComps } from "../../../recommendations/scripts/queries.ts";
import { assessPrice } from "../../../recommendations/scripts/assess.ts";
import { runScore } from "../../../recommendations/scripts/recommend.ts";
import { assessmentLine, type Recommendation } from "../../../recommendations/scripts/format.ts";
import { listingCard, money } from "../../../mls-integration/scripts/format.ts";
import { escapeHtml, footer, listingCardHtml, place, wrap, type EmailContent } from "./common.ts";
import { findOneListing } from "./propertySummary.ts";

export const DIGEST_SIZE = 5;

export type DigestData = {
    target: Listing;
    recs: Recommendation[];
    compWindow: string;
    usedEmbeddings: boolean;
};

export async function loadDigest(text: string, k = DIGEST_SIZE): Promise<DigestData> {
    const target = await findOneListing(text);
    const candidates = await getCandidates(target);
    const scored = await runScore(target, candidates, Math.min(k, DIGEST_SIZE));
    if (!scored.ok) throw new Error(scored.error);

    const win = dataWindows(new Date(), await getDataRange(), 6);
    const byId = new Map(candidates.map((c) => [String(c.L_ListingID), c]));
    const recs: Recommendation[] = [];
    for (const r of scored.results) {
        const row = byId.get(r.id);
        if (!row) continue;
        const comps = await getComps(row, win.current.from, win.current.to);
        recs.push({ listing: toListing(row), score: r.score, assessment: assessPrice(row.price, row.sqft, comps) });
    }
    return { target: toListing(target), recs, compWindow: win.current.label, usedEmbeddings: scored.usedEmbeddings };
}

function assessmentShort(r: Recommendation): string {
    const a = r.assessment;
    if (a.status === "no-data") return "Price check: not enough data";
    if (a.verdict === "in line") return `Price check: in line with comps (${money(a.compPrice)})`;
    return `Price check: ${Math.abs(a.deltaPct)}% ${a.verdict} comps (${money(a.compPrice)})${a.lowConfidence ? ", few sales" : ""}`;
}

export function digestEmail(d: DigestData): EmailContent {
    const where = place(d.target);
    const subject = `Homes like ${where}: ${d.recs.length} pick${d.recs.length === 1 ? "" : "s"}`;
    if (d.recs.length === 0) {
        const msg = `No active listings are similar enough to ${where} right now.`;
        return { subject, html: wrap(`<p>${escapeHtml(msg)}</p>`), text: msg };
    }
    const cards = d.recs.map((r, i) =>
        listingCardHtml(r.listing, i + 1, [`🎯 Similarity ${Math.round(r.score)}/100`, escapeHtml(assessmentShort(r))]));
    const html = wrap(
        `<h2>Homes like ${escapeHtml(where)}</h2>`,
        `<p>Your ${d.recs.length} closest matches among active listings, each with a price check against recent sales (${escapeHtml(d.compWindow)}).</p>`,
        ...cards,
        d.usedEmbeddings ? "" : footer("Matched on price, beds, city, and size; this listing's description wasn't available."),
        footer("Price checks compare with the average $/sqft of similar recent sales in california_sold. They're an estimate, not an appraisal."),
    );
    const text = [
        `🏡 *Homes like ${where}*`,
        "",
        d.recs.map((r, i) => [listingCard(r.listing, i + 1), `🎯 Similarity ${Math.round(r.score)}/100`, assessmentLine(r.assessment)].join("\n")).join("\n\n"),
        "",
        "_Price checks are an estimate, not an appraisal._",
    ].join("\n");
    return { subject, html, text };
}
