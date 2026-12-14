// Pieces shared by the listing emails (property summary, recommendation digest, listing alert).
// Gmail removes <style> blocks, so every style is inline.
import { money, type Listing } from "../../../mls-integration/scripts/format.ts";
import { escapeHtml } from "./marketReport.ts";

export { escapeHtml };
export type { EmailContent } from "./marketReport.ts";

const TYPE_LABELS: Record<string, string> = {
    Condominium: "Condo",
    Townhouse: "Townhouse",
    SingleFamilyResidence: "Single Family",
    UnimprovedLand: "Land",
};

// "350 S Fairway Dr, Pasadena 91101", or the MLS number when there's no address.
export function place(l: Listing): string {
    const cityZip = [l.city, l.zip].filter(Boolean).join(" ");
    return [l.address, cityZip].filter(Boolean).join(", ") || `MLS# ${l.mlsNumber ?? l.id}`;
}

// The whole email: a 600px column, the usual width for email.
export function wrap(...parts: string[]): string {
    return `<div style="font-family:Arial,sans-serif;max-width:600px;color:#222">${parts.join("")}</div>`;
}

export function footer(text: string): string {
    return `<p style="color:#666"><small>${escapeHtml(text)}</small></p>`;
}

// One listing as a bordered card. `extra` lines are already-safe HTML (escape anything from the database first).
export function listingCardHtml(l: Listing, n: number | null, extra: string[] = []): string {
    const title = `${n != null ? `${n}. ` : ""}${escapeHtml(place(l))}`;
    const facts = [
        money(l.price),
        l.beds != null ? `${l.beds} bd` : null,
        l.baths != null ? `${l.baths} ba` : null,
        l.sqft != null ? `${Math.round(l.sqft).toLocaleString("en-US")} sqft` : null,
    ].filter(Boolean).join(" · ");
    const details = [
        l.type ? escapeHtml(TYPE_LABELS[l.type] ?? l.type) : null,
        l.yearBuilt != null ? `Built ${l.yearBuilt}` : null,
        l.daysOnMarket != null ? `${l.daysOnMarket} days on market` : null,
    ].filter(Boolean).join(" · ");
    const features = [
        l.pool ? "Pool" : null,
        l.view ? "View" : null,
        l.fireplace ? "Fireplace" : null,
        l.hoaFee == null ? null : l.hoaFee === 0 ? "No HOA" : `HOA ${money(l.hoaFee)}/mo`,
    ].filter(Boolean).join(" · ");
    const listedBy = [l.mlsNumber ? `MLS# ${escapeHtml(l.mlsNumber)}` : null, [l.agent, l.office].filter(Boolean).map((s) => escapeHtml(String(s))).join(", ") || null]
        .filter(Boolean).join(" · ");

    const lines = [`<b>${title}</b>`, facts, details, features, listedBy, ...extra].filter(Boolean);
    return `<div style="border:1px solid #ddd;border-radius:8px;padding:12px;margin:12px 0">${lines.join("<br>")}</div>`;
}

// rets_property.L_Photos holds a JSON array of photo URLs. Keeps only real http(s) links, at most `max`.
export function photoUrls(raw: unknown, max = 3): string[] {
    if (raw == null || raw === "") return [];
    let items: unknown;
    try {
        items = typeof raw === "string" ? JSON.parse(raw) : raw;
    } catch {
        return [];
    }
    if (!Array.isArray(items)) return [];
    const urls: string[] = [];
    for (const item of items) {
        const url = typeof item === "string" ? item
            : item && typeof item === "object" ? (item as Record<string, unknown>).url ?? (item as Record<string, unknown>).MediaURL
            : null;
        if (typeof url === "string" && /^https?:\/\/[^\s"'<>]+$/i.test(url.trim())) urls.push(url.trim());
        if (urls.length >= max) break;
    }
    return urls;
}

export function photosHtml(urls: string[]): string {
    if (urls.length === 0) return "";
    const imgs = urls.map((u, i) =>
        `<img src="${escapeHtml(u)}" alt="Photo ${i + 1}" width="180" style="width:32%;max-width:180px;border-radius:6px;margin-right:4px">`);
    return `<p>${imgs.join("")}</p>`;
}

// "2026-09-12" → "Sep 12, 2026"
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function shortDate(d: string | null | undefined): string {
    const m = d?.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}` : (d ?? "");
}
