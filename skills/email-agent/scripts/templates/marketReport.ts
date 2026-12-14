import { buildReport, getWindows} from "../../../market-analytics/scripts/report.ts";
import { canonicalCity } from "../../../market-analytics/scripts/market.ts";
import { reportMessage, money, arrowPct, typeLabel, longDate } from "../../../market-analytics/scripts/format.ts";
import type { MarketReport } from "../../../market-analytics/scripts/format.ts";
import { monthLabel } from "../../../market-analytics/scripts/analyze.ts";


export interface EmailContent {
    subject: string;
    html: string;
    text: string;
}

export function escapeHtml(s: string): string {
    return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export async function loadMarketReport(city: string, type: string | null = null): Promise<MarketReport> {
    const found = await canonicalCity(city);
    if (!found) {
        throw new Error(`No sales data for "${city}".`);
    }
    const win = await getWindows();

    return buildReport({city: found, zip: null, type}, win);
}

const CELL = 'style="padding:6px 12px;border-bottom:1px solid #ddd"';

function row(cells: string[]): string {
    return "<tr>" + cells.map((cell) => `<td ${CELL}>${cell}</td>`).join("") + "</tr>";
}

export function marketReportEmail(r: MarketReport): EmailContent {
    const subject = `Weekly market report: ${r.area} · ${r.window.label}`;
    const c = r.current;

    if (!c || c.sales === 0) {
        const msg = `No sales found for ${r.area} in ${r.window.label}.`;
        return {subject, html: `<p>${escapeHtml(msg)}</p>`, text: msg};
    }

    const heading = `<h2>${escapeHtml(r.area)} market · ${typeLabel(r.type)}</h2><p>${r.window.label}</p>`;

    const hasYoY = (r.prior?.sales ?? 0) > 0;
    const cells = (label: string, value: string, change: string) =>
        hasYoY ? [label, value, change] : [label, value];

    const keyNumbers =
        `<h3>Key numbers</h3><table style="border-collapse:collapse">` +
        row(cells("<b>Metric</b>", "<b>Value</b>", "<b>vs. last year</b>")) +
        row(cells("Median price", money(c.median_price), arrowPct(r.change.medianPricePct))) +
        row(cells("Homes sold", String(c.sales), arrowPct(r.change.salesPct))) +
        row(cells("Median days on market", String(c.median_dom ?? "n/a"), String(r.change.domDays ?? ""))) +
        row(cells("Sale-to-list", `${c.list_to_close_pct ?? "n/a"}%`, String(r.change.listToClosePts ?? ""))) +
        `</table>`;

    const signals = r.read.signals.map((s) => `<li>${escapeHtml(s.text)}</li>`).join("");
    const marketRead = `<h3>Market read: leans ${r.read.lean}</h3><ul>${signals}</ul>`;

    const trendRows = r.trend
        .map((p) => row([monthLabel(p.month), money(p.median_price), String(p.sales)]))
        .join("");

    const trend =
        `<h3>Last ${r.trend.length} months</h3><table style="border-collapse:collapse">` +
        row(["<b>Month</b>", "<b>Median price</b>", "<b>Sales</b>"]) +
        trendRows +
        `</table>`;

    const supplyText = r.supply != null ? ` · ${r.supply} months of supply` : "";
    const inventory = `<p>Active listings now: <b>${r.inventory.active}</b>${supplyText}</p>`;

    const footer =
        `<p><small>Based on ${c.sales} closed sales in california_sold. ` +
        `Data through ${longDate(r.lastSale)}. Market data, not financial advice.</small></p>`;

    const html =
        `<div style="font-family:Arial,sans-serif;max-width:600px">` +
        heading + keyNumbers + marketRead + trend + inventory + footer +
        `</div>`;

    return { subject, html, text: reportMessage(r) };


}

