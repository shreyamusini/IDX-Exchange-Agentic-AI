// Shared test helpers: a temp drafts folder and a fake mailer that records
// every email instead of sending it. No test here ever talks to Gmail.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Mailer } from "../scripts/mailer.ts";
import type { EmailDraft } from "../scripts/draft.ts";

// Points draft.ts at a new empty folder. Returns a function that deletes it.
export function useTempDrafts(): () => void {
    const dir = mkdtempSync(path.join(os.tmpdir(), "email-drafts-"));
    process.env.EMAIL_DRAFTS_DIR = dir;
    return () => {
        rmSync(dir, { recursive: true, force: true });
        delete process.env.EMAIL_DRAFTS_DIR;
    };
}

export type FakeMailer = Mailer & { sent: Parameters<Mailer["sendMail"]>[0][] };

// Records emails. With `fail`, throws that error instead (like a Gmail login error).
export function fakeMailer(fail?: string): FakeMailer {
    const sent: FakeMailer["sent"] = [];
    return {
        sent,
        async sendMail(message) {
            if (fail) throw new Error(fail);
            sent.push(message);
            return { messageId: "fake" };
        },
    };
}

// Moves a saved draft's createdAt into the past, to test expiry.
export function ageDraft(id: string, ms: number): void {
    const file = path.join(process.env.EMAIL_DRAFTS_DIR!, `${id}.json`);
    const draft = JSON.parse(readFileSync(file, "utf8")) as EmailDraft;
    draft.createdAt -= ms;
    writeFileSync(file, JSON.stringify(draft));
}

export const SAMPLE = {
    to: "client@example.com",
    subject: "Weekly market report: Pasadena",
    html: "<p>Report</p>",
    text: "Report",
};
