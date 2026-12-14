// The property summary, recommendation digest, and listing alert emails, built from sample
// data (no database). Also the shared pieces: photo URLs and listing cards.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Listing } from "../../mls-integration/scripts/format.ts";
import type { PriceAssessment } from "../../recommendations/scripts/assess.ts";
import { listingCardHtml, photoUrls, place } from "../scripts/templates/common.ts";
import { propertySummaryEmail, type PropertySummaryData } from "../scripts/templates/propertySummary.ts";
import { digestEmail, type DigestData } from "../scripts/templates/recommendationDigest.ts";
import { listingAlertEmail, noNewListingsMessage, type ListingAlertData } from "../scripts/templates/listingAlert.ts";
import { MAX_ROWS } from "../scripts/guardrails.ts";

function listing(overrides: Partial<Listing> = {}): Listing {
    return {
        id: "1001", mlsNumber: "1179422070", address: "463 Macdonald Street", city: "Pasadena", zip: "91103",
        price: 775000, beds: 3, baths: 1, sqft: 950, type: "SingleFamilyResidence", status: "Active",
        yearBuilt: 1925, hoaFee: 0, daysOnMarket: 33, pool: false, view: true, fireplace: null,
        photoCount: 14, agent: "Sandra Martinez", office: "Elevate Real Estate Agency", lat: null, lng: null,
        ...overrides,
    };
}

const ASSESSED: PriceAssessment = {
    status: "assessed", listPrice: 775000, compPrice: 820000, avgPpsf: 863, compCount: 8,
    deltaPct: -5.5, verdict: "below", lowConfidence: false,
};

// --- Shared pieces ------------------------------------------------------------------

test("photoUrls keeps up to 3 http(s) URLs from the L_Photos JSON", () => {
    const raw = JSON.stringify(["https://img.example.com/1.jpg", "http://img.example.com/2.jpg", "https://img.example.com/3.jpg", "https://img.example.com/4.jpg"]);
    assert.deepEqual(photoUrls(raw), ["https://img.example.com/1.jpg", "http://img.example.com/2.jpg", "https://img.example.com/3.jpg"]);
    assert.equal(photoUrls(raw, 1).length, 1);
});

test("photoUrls ignores anything that isn't a plain web link", () => {
    assert.deepEqual(photoUrls(JSON.stringify(["javascript:alert(1)", "data:image/png;base64,xx", "ftp://x/y.jpg", 'https://x.com/a.jpg" onerror="x', "https://ok.example.com/a.jpg"])),
        ["https://ok.example.com/a.jpg"]);
});

test("photoUrls handles missing, broken, and object-style values", () => {
    assert.deepEqual(photoUrls(null), []);
    assert.deepEqual(photoUrls(""), []);
    assert.deepEqual(photoUrls("not json"), []);
    assert.deepEqual(photoUrls(JSON.stringify({ url: "https://x.com/a.jpg" })), []);
    assert.deepEqual(photoUrls(JSON.stringify([{ url: "https://x.com/a.jpg" }, { MediaURL: "https://x.com/b.jpg" }])), ["https://x.com/a.jpg", "https://x.com/b.jpg"]);
});

test("place gives the address with city and ZIP, or the MLS number", () => {
    assert.equal(place(listing()), "463 Macdonald Street, Pasadena 91103");
    assert.equal(place(listing({ address: null, city: null, zip: null })), "MLS# 1179422070");
});

test("listing cards escape text from the database", () => {
    const html = listingCardHtml(listing({ address: "<script>x</script> St", agent: "A <b>B</b>" }), 1);
    assert.doesNotMatch(html, /<script>|<b>B<\/b>/);
    assert.match(html, /&lt;script&gt;/);
});

// --- Property summary ---------------------------------------------------------------

function summary(overrides: Partial<PropertySummaryData> = {}): PropertySummaryData {
    return {
        listing: listing(),
        photos: ["https://img.example.com/1.jpg", "https://img.example.com/2.jpg"],
        assessment: ASSESSED,
        comps: [
            { address: "500 Oak Ave", closeDate: "2026-08-20", closePrice: 810000, sqft: 980, beds: 3 },
            { address: "12 Elm St", closeDate: "2026-07-02", closePrice: 790000, sqft: 900, beds: 2 },
        ],
        compWindow: "Mar 2026–Aug 2026",
        ...overrides,
    };
}

test("property summary has the address, photos, price, details, and comps", () => {
    const e = propertySummaryEmail(summary());
    assert.equal(e.subject, "Property summary: 463 Macdonald Street, Pasadena 91103");
    assert.match(e.html, /<img src="https:\/\/img\.example\.com\/1\.jpg"/);
    assert.equal((e.html.match(/<img /g) ?? []).length, 2);
    assert.match(e.html, /\$775,000/);
    assert.match(e.html, /3 bd · 1 ba · 950 sqft/);
    assert.match(e.html, /MLS# 1179422070/);
    assert.match(e.html, /Priced 5\.5% below comps/);
    assert.match(e.html, /\$820,000/);
    assert.match(e.html, /500 Oak Ave[\s\S]*Aug 20, 2026[\s\S]*\$810,000/);
    assert.match(e.html, /not an appraisal/);
    assert.match(e.text, /Property summary/);
    assert.match(e.text, /463 Macdonald Street/);
    assert.match(e.text, /500 Oak Ave/);
});

test("property summary without photos or comps still works", () => {
    const e = propertySummaryEmail(summary({ photos: [], comps: [], assessment: { status: "no-data", reason: "no similar recent sales" } }));
    assert.doesNotMatch(e.html, /<img /);
    assert.match(e.html, /No comparable sales/);
    assert.match(e.html, /not enough data \(no similar recent sales\)/);
    assert.match(e.text, /No comparable sales/);
});

test("a low-confidence price check says so", () => {
    const e = propertySummaryEmail(summary({ assessment: { ...ASSESSED, compCount: 2, lowConfidence: true } }));
    assert.match(e.html, /only 2 similar sales, so a rough estimate/);
});

test("comp addresses are escaped", () => {
    const e = propertySummaryEmail(summary({ comps: [{ address: "<img src=x>", closeDate: null, closePrice: null, sqft: null, beds: null }] }));
    assert.doesNotMatch(e.html, /<img src=x>/);
});

// --- Recommendation digest ----------------------------------------------------------

function digest(overrides: Partial<DigestData> = {}): DigestData {
    return {
        target: listing(),
        recs: [
            { listing: listing({ id: "2", mlsNumber: "222", address: "494 Avocado Avenue" }), score: 91.4, assessment: ASSESSED },
            { listing: listing({ id: "3", mlsNumber: "333", address: "300 N Carmelo" }), score: 84, assessment: { status: "no-data", reason: "no city or square footage to compare" } },
        ],
        compWindow: "Mar 2026–Aug 2026",
        usedEmbeddings: true,
        ...overrides,
    };
}

test("digest lists each recommendation with its similarity and price check", () => {
    const e = digestEmail(digest());
    assert.equal(e.subject, "Homes like 463 Macdonald Street, Pasadena 91103: 2 picks");
    assert.match(e.html, /1\. 494 Avocado Avenue[\s\S]*Similarity 91\/100[\s\S]*5\.5% below comps/);
    assert.match(e.html, /2\. 300 N Carmelo[\s\S]*Similarity 84\/100[\s\S]*not enough data/);
    assert.match(e.html, /not an appraisal/);
    assert.doesNotMatch(e.html, /this listing&#39;s description wasn&#39;t available/);
    assert.match(e.text, /Homes like 463 Macdonald Street/);
    assert.match(e.text, /494 Avocado Avenue/);
});

test("digest notes when only the numbers were used for matching", () => {
    assert.match(digestEmail(digest({ usedEmbeddings: false })).html, /this listing&#39;s description wasn&#39;t available/);
});

test("digest with no matches is a short email", () => {
    const e = digestEmail(digest({ recs: [] }));
    assert.match(e.subject, /0 picks/);
    assert.match(e.text, /No active listings are similar enough/);
});

// --- Listing alert ------------------------------------------------------------------

function alert(overrides: Partial<ListingAlertData> = {}): ListingAlertData {
    return {
        search: { id: "abc12345", filters: { city: "Irvine", maxPrice: 900000, beds: 3, baths: null, sqft: null, type: "Condominium", pool: null, hasView: null, maxHOA: null }, label: "Irvine · Condo · 3+ bd · under $900K", createdAt: 0 },
        since: "2026-09-10",
        checkedAt: "2026-12-14",
        listings: [
            { ...listing({ id: "7", address: "1 New Way", city: "Irvine", type: "Condominium" }), listedOn: "2026-09-15" },
            { ...listing({ id: "8", address: "2 New Way", city: "Irvine", type: "Condominium" }), listedOn: "2026-09-12" },
        ],
        total: 2,
        ...overrides,
    };
}

test("listing alert shows the saved search, the date, and each new listing", () => {
    const e = listingAlertEmail(alert());
    assert.equal(e.subject, "New listings: Irvine · Condo · 3+ bd · under $900K (2)");
    assert.match(e.html, /2 new listings since Sep 10, 2026/);
    assert.match(e.html, /1\. 1 New Way[\s\S]*Listed Sep 15, 2026/);
    assert.match(e.html, /only includes listings after Dec 14, 2026/);
    assert.match(e.text, /New listings/);
    assert.match(e.text, /1 New Way/);
});

test("listing alert says when there are more matches than shown", () => {
    const e = listingAlertEmail(alert({ total: 37 }));
    assert.match(e.html, /Showing the newest 2 of 37/);
});

test("no new listings gives a message instead of an email", () => {
    assert.equal(noNewListingsMessage(alert({ listings: [], total: 0 })), "🔔 No new listings for Irvine · Condo · 3+ bd · under $900K since Sep 10, 2026. Nothing to email yet.");
});

test("every listing email stays within the 50-row limit", () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ ...listing({ id: String(i) }), listedOn: null }));
    const html = listingAlertEmail(alert({ listings: many, total: 500 })).html;
    assert.ok((html.match(/border-radius:8px/g) ?? []).length <= MAX_ROWS);
});
