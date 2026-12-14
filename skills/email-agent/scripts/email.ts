import { parseArgs } from "node:util";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { closePool } from "../../mls-integration/scripts/db.ts";
import { redact } from "./guardrails.ts";
import { listDrafts } from "./draft.ts";
import type { EmailDraft } from "./draft.ts";
import { cancelEmail, draftEmail, sendApprovedEmail } from "./mailer.ts";
import { loadMarketReport, marketReportEmail } from "./templates/marketReport.ts";
import type { EmailContent } from "./templates/marketReport.ts";
import { findCities } from "../../market-analytics/scripts/question.ts";
import { knownCities } from "../../market-analytics/scripts/market.ts";
import { loadPropertySummary, propertySummaryEmail } from "./templates/propertySummary.ts";
import { digestEmail, loadDigest } from "./templates/recommendationDigest.ts";
import { listingAlertEmail, loadListingAlert, noNewListingsMessage } from "./templates/listingAlert.ts";
import { markChecked } from "./savedSearches.ts";

// The email kinds this command can draft
export const KINDS = ["market-report", "property-summary", "digest", "listing-alert"] as const;

const envPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.env");
if (existsSync(envPath)) process.loadEnvFile(envPath);
// The shared settings file for every skill: skills/.env. Loaded second, so this skill's own .env wins if it has one.
const sharedEnv = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../.env");
if (existsSync(sharedEnv)) process.loadEnvFile(sharedEnv);

function out(obj: unknown): void {
    console.log(JSON.stringify(obj, null, 2));
}

export function previewMessage(d: EmailDraft): string {
    const lines = [
        "📧 *Email draft* (not sent yet)",
        "*To:* " + d.to,
        "*Subject:* " + d.subject,
        "",
        d.text, 
        "",
        "Reply *send* to send it, or *cancel* to discard it."
    ];
    return lines.join("\n");
}

// "--to me" means the user's own address: MY_EMAIL in .env (or EMAIL_USER, the sending
// account, if MY_EMAIL isn't set). The address only ever comes from .env, never from the message.
export function resolveRecipient(to: string, env: NodeJS.ProcessEnv = process.env): string {
    if (to.trim().toLowerCase() !== "me") {
        return to;
    }
    const mine = env.MY_EMAIL?.trim() || env.EMAIL_USER?.trim();
    if (!mine) {
        throw new Error("I don't know your email address yet. Add MY_EMAIL to skills/.env, or type the address.");
    }
    return mine;
}

// The report's city: --city if given, otherwise the first known city named anywhere in the message.
export function cityFrom(city: string | undefined, query: string | undefined, known: string[]): string | null {
    if (city?.trim()) {
        return city.trim();
    }
    if (!query) {
        return null;
    }
    // Email addresses are taken out first, so "bob@irvine.com" isn't read as Irvine
    const text = query.replace(/[^\s@]+@[^\s@]+/g, " ");
    return findCities(text, known)[0] ?? null;
}

function pickDraft(userId: string, id: string | undefined): string {
    if (id) {
        return id;
    }
    const pending = listDrafts(userId);
    if (pending.length === 0) {
        throw new Error("You don't have any email drafts waiting.");
    }
    return pending[0].id;
}

async function main(): Promise<void> {
    const { values } = parseArgs({
        options: {
            action: { type: "string" },
            kind: { type: "string" },
            city: { type: "string" },
            "property-type": { type: "string" },
            to: { type: "string" },
            id: { type: "string" },
            user: { type: "string" },
            message: { type: "string" },
            query: { type: "string" },
            listing: { type: "string" },
        },
    });
    const user = values.user?.trim() || "default";

    if (values.action === 'draft') {
        if (!values.to) {
            throw new Error("Who should I send it to? Give me an email address.")
        }
        const to = resolveRecipient(values.to);
        let email: EmailContent;
        let meta: Record<string, string> | undefined;
        if (values.kind === "market-report") {
            // Only look up the city list when the message has to be searched for a city
            const known = !values.city && values.query ? await knownCities() : [];
            const city = cityFrom(values.city, values.query, known);
            if (!city) {
                throw new Error("Which city should the report cover?");
            }
            const report = await loadMarketReport(city, values["property-type"] ?? null);
            email = marketReportEmail(report);
        } else if (values.kind === "property-summary" || values.kind === "digest") {
            // --listing: an MLS number or street address
            const listing = values.listing?.trim();
            if (!listing) {
                throw new Error('Which home? Give its MLS number or address, or say "the first one" after a search.');
            }
            email = values.kind === "property-summary"
                ? propertySummaryEmail(await loadPropertySummary(listing))
                : digestEmail(await loadDigest(listing));
        } else if (values.kind === "listing-alert") {
            // --query: the search to watch, e.g. "3 bed condos in Irvine under 900k"
            if (!values.query?.trim()) {
                throw new Error('Which search? For example: "Email me new listings for 3 bed condos in Irvine under 900k".');
            }
            const alert = await loadListingAlert(user, values.query);
            if (alert.listings.length === 0) {
                // Nothing new: no draft, nothing to approve
                return out({ok: true, status: "nothing_new", message: noNewListingsMessage(alert)});
            }
            email = listingAlertEmail(alert);
            meta = {kind: "listing-alert", savedSearchId: alert.search.id, checkedAt: alert.checkedAt};
        } else {
            throw new Error(`Unknown email kind "${values.kind}". Use one of: ${KINDS.join(", ")}.`);
        }
        const draft = draftEmail(user, to, email.subject, email.html, email.text, meta);
        return out({ok: true, draftId: draft.id, status: draft.status, message: previewMessage(draft)});
    } else if (values.action === 'send') {
        const id = pickDraft(user, values.id);
        const sent = await sendApprovedEmail(id, user, values.message ?? "");
        // A sent listing alert moves its saved search forward, so the next alert only has newer listings
        if (sent.meta?.savedSearchId && sent.meta.checkedAt) {
            markChecked(user, sent.meta.savedSearchId, sent.meta.checkedAt);
        }
        return out({ok: true, draftId: sent.id, status: sent.status, message: `✅ Sent to ${sent.to}.`});
    } else if (values.action === 'cancel') {
        const id = pickDraft(user, values.id);
        cancelEmail(id, user);
        out({ok: true, message: "🗑️ Draft discarded. Nothing was sent."});
    } else if (values.action === 'list') {
        const pending = listDrafts(user);
        let message: string;
        if (pending.length === 0) {
            message = "No drafts waiting.";
        } else {
            message = pending.map((d) => `• ${d.subject} → ${d.to}`).join("\n");
        }
        out({ok: true, count: pending.length, message});
    }
    else {
        throw new Error("Pass --action draft, send, cancel, or list.")
    }
    
}

const isMain = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
    try {
        await main();
    } catch (err) {
        out({ ok: false, error: redact((err as Error).message ?? String(err)) });
        process.exitCode = 1;
    } finally {
        await closePool();
    }
}