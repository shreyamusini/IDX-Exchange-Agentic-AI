// The weekly market report template, built from sample data (no database).
import { test } from "node:test";
import assert from "node:assert/strict";
import { escapeHtml, marketReportEmail } from "../scripts/templates/marketReport.ts";
import type { MarketReport } from "../../market-analytics/scripts/format.ts";
import { MAX_ROWS } from "../scripts/guardrails.ts";

function stats(bucket: string, sales: number, median: number) {
    return {
        bucket, sales,
        avg_price: median * 1.2, median_price: median,
        avg_ppsf: 820, median_ppsf: 800,
        avg_dom: 20, median_dom: 17,
        list_to_close_pct: 103,
    };
}

function sampleReport(overrides: Partial<MarketReport> = {}): MarketReport {
    const months = ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08"];
    return {
        area: "Pasadena",
        type: null,
        current: stats("current", 492, 1_295_192),
        prior: null,
        window: { from: "2026-04-01", to: "2026-08-31", label: "Apr 2026–Aug 2026" },
        priorWindow: { from: "2025-04-01", to: "2025-08-31", label: "Apr 2025–Aug 2025" },
        months: 5,
        lastSale: "2026-09-17",
        change: { medianPricePct: null, avgPricePct: null, ppsfPct: null, salesPct: null, domDays: null, listToClosePts: null },
        trend: months.map((m, i) => ({ ...stats(m, 90 + i, 1_250_000 + i * 10_000), month: m, momPct: null, yoyPct: null })),
        inventory: { active: 316, covered: true },
        supply: 3.1,
        read: {
            lean: "sellers",
            signals: [
                { favors: "sellers", text: "Homes sell for 103% of list price, so many sell over asking" },
                { favors: "sellers", text: "Homes sell fast, in a median of 17 days" },
            ],
        },
        ...overrides,
    };
}

test("escapeHtml escapes the five special characters, & first", () => {
    assert.equal(escapeHtml(`<b>"Tom's" & Co</b>`), "&lt;b&gt;&quot;Tom&#39;s&quot; &amp; Co&lt;/b&gt;");
    assert.equal(escapeHtml("&lt;"), "&amp;lt;");
    assert.equal(escapeHtml("Pasadena"), "Pasadena");
});

test("the subject names the area and the date window", () => {
    const e = marketReportEmail(sampleReport());
    assert.equal(e.subject, "Weekly market report: Pasadena · Apr 2026–Aug 2026");
});

test("the HTML has every section, filled from the data", () => {
    const { html } = marketReportEmail(sampleReport());
    assert.match(html, /<h2>Pasadena market · homes<\/h2>/);
    assert.match(html, /Key numbers/);
    assert.match(html, /\$1,295,192/);
    assert.match(html, />492</);
    assert.match(html, /103%/);
    assert.match(html, /Market read: leans sellers/);
    assert.match(html, /many sell over asking/);
    assert.match(html, /Last 5 months/);
    assert.match(html, /Apr 2026/);
    assert.match(html, /Aug 2026/);
    assert.match(html, /Active listings now: <b>316<\/b> · 3.1 months of supply/);
    assert.match(html, /Data through Sep 17, 2026/);
});

test("every report says it's market data, not financial advice", () => {
    const e = marketReportEmail(sampleReport());
    assert.match(e.html, /not financial advice/);
    assert.match(e.text, /not financial advice/);
});

test("the plain-text version is the WhatsApp report", () => {
    const { text } = marketReportEmail(sampleReport());
    assert.match(text, /Pasadena market/);
    assert.match(text, /492/);
});

test("without last year's data, the 'vs. last year' column is left out", () => {
    const { html } = marketReportEmail(sampleReport());
    assert.doesNotMatch(html, /vs\. last year/);
});

test("with last year's data, the 'vs. last year' column shows the changes", () => {
    const { html } = marketReportEmail(sampleReport({
        prior: stats("prior", 450, 1_200_000),
        change: { medianPricePct: 7.9, avgPricePct: 6, ppsfPct: 3, salesPct: 9.3, domDays: -3, listToClosePts: 1.5 },
    }));
    assert.match(html, /vs\. last year/);
    assert.match(html, /▲ 7.9%/);
    assert.match(html, /▲ 9.3%/);
});

test("the area name from the database is escaped in the HTML", () => {
    const { html } = marketReportEmail(sampleReport({ area: `<script>alert(1)</script>` }));
    assert.doesNotMatch(html, /<script>/);
    assert.match(html, /&lt;script&gt;/);
});

test("signal text is escaped in the HTML", () => {
    const { html } = marketReportEmail(sampleReport({
        read: { lean: "balanced", signals: [{ favors: "balanced", text: "<img src=x>" }] },
    }));
    assert.doesNotMatch(html, /<img/);
});

test("no sales still gives a short email instead of failing", () => {
    const e = marketReportEmail(sampleReport({ current: stats("current", 0, 0) }));
    assert.match(e.subject, /Pasadena/);
    assert.equal(e.text, "No sales found for Pasadena in Apr 2026–Aug 2026.");
    assert.doesNotMatch(e.html, /Key numbers/);

    const none = marketReportEmail(sampleReport({ current: null }));
    assert.match(none.text, /No sales found/);
});

test("the trend table stays within the 50-row limit", () => {
    const { html } = marketReportEmail(sampleReport());
    const rows = html.split("<tr>").length - 1;
    assert.ok(rows <= MAX_ROWS, `${rows} rows`);
});
