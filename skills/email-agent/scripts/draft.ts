import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

export type DraftStatus = "pending_approval" | "sent" | "cancelled";

export interface EmailDraft {
    id: string;
    userId: string;
    to: string;
    subject: string;
    html: string;
    text: string;
    status: DraftStatus;
    createdAt: number;
    sentAt?: number;
    // Extra facts a template needs after sending, e.g. which saved search a listing alert was for
    meta?: Record<string, string>;
}

export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

function draftsDir(): string {
    return process.env.EMAIL_DRAFTS_DIR ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../drafts");
}

const ID = /^[a-f0-9]{8}$/;

function draftFile(id: string): string {
    if (!ID.test(id)) {
        throw new Error("Invalid draft id.");
    }
    return path.join(draftsDir(), `${id}.json`);
}

export function isExpired(draft: EmailDraft, now = Date.now()): boolean {
    return now - draft.createdAt > DRAFT_TTL_MS;
}

export function saveDraft(fields: {userId: string; to: string; subject: string; html: string; text: string; meta?: Record<string, string>}): EmailDraft {
    const draft: EmailDraft = {id: randomBytes(4).toString("hex"), 
                                ...fields, 
                                status: "pending_approval",
                                createdAt: Date.now()};
    mkdirSync(draftsDir(), {recursive : true});
    writeFileSync(draftFile(draft.id), JSON.stringify(draft, null, 2));
    return draft;
}

export function loadDraft(id: string): EmailDraft | null {
    try {
        const file = draftFile(id);
        const raw = readFileSync(file, "utf8");
        return JSON.parse(raw) as EmailDraft;
    } catch {
        return null;
    }
}


export function listDrafts(userId: string): EmailDraft[] {
    let names: string[];
    try {
        names = readdirSync(draftsDir());
    } catch {
        return [];
    }

    const drafts: EmailDraft[] = [];
    for (const name of names) {
        if (!name.endsWith(".json")) {
            continue;
        }
        const draft = loadDraft(name.slice(0, -5));
        if (draft && draft.userId === userId && draft.status === "pending_approval" && !isExpired(draft)) {
            drafts.push(draft);
        }
    }
    drafts.sort((a, b) => b.createdAt - a.createdAt);
    return drafts;
}

function setStatus(draft: EmailDraft, status: DraftStatus): EmailDraft {
    const updated: EmailDraft = {...draft, status};
    if (status === 'sent') {
        updated.sentAt = Date.now();
    }
    writeFileSync(draftFile(draft.id), JSON.stringify(updated, null, 2));
    return updated;
}

export function markSent(draft: EmailDraft): EmailDraft {
    return setStatus(draft, "sent");
}

export function cancelDraft(draft: EmailDraft): EmailDraft {
    return setStatus(draft, "cancelled");
}
