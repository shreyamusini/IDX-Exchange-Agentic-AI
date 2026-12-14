import nodemailer from "nodemailer";
import { isApproval, isValidEmail, redact } from "./guardrails.ts";
import { cancelDraft, isExpired, loadDraft, markSent, saveDraft } from "./draft.ts";
import type { EmailDraft } from "./draft.ts";

export interface Mailer {
    sendMail(message: {from?: string; to: string; subject: string; html: string; text: string}): Promise<unknown>;
}

function gmail(): Mailer {
    if (!process.env.EMAIL_USER || !process.env.EMAIL_PASSWORD) {
        throw new Error("Email isn't set up. Add EMAIL_USER and EMAIL_PASSWORD to email-agent/.env.");
    }
    return nodemailer.createTransport({service: "gmail", auth: {user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASSWORD}});
}

export function draftEmail(userId: string, to: string, subject: string, html: string, text: string, meta?: Record<string, string>): EmailDraft {
    if (!isValidEmail(to)) {
        throw new Error(`"${to}" doesn't look like an email address.`);
    }
    return saveDraft({userId, to: to.trim(), subject, html, text, ...(meta ? { meta } : {})});
}

export async function sendApprovedEmail(
    id: string,
    userId: string,
    approvalMessage: string,
    mailer?: Mailer,
): Promise<EmailDraft> {
    if (!isApproval(approvalMessage)) {
        throw new Error("Not sent: reply *send* to approve this email.");
    }

    const draft = loadDraft(id);
    if (!draft) {
        throw new Error("Not sent: I can't find that draft.");
    } 

    if (draft.userId !== userId) {
        throw new Error("Not sent: I can't find that draft.");
    }

    if (draft.status === 'sent') {
        throw new Error("Not sent: this email was already sent.");
    }

    if (draft.status === 'cancelled') {
        throw new Error("Not sent: this draft was cancelled.");
    }

    if (isExpired(draft)) {
        throw new Error("Not sent: this draft expired. Ask me to draft it again.");
    }

    if (!isValidEmail(draft.to)) {
        throw new Error("Not sent: the address is not valid.")
    }

    const m = mailer ?? gmail();
    try {
        await m.sendMail({from: process.env.EMAIL_USER, to: draft.to, subject: draft.subject, html: draft.html, text: draft.text});
    } catch (err) {
        throw new Error("Sending failed: " + redact((err as Error).message));
    }

    return markSent(draft);
}

export function cancelEmail(id: string, userId: string): EmailDraft {
    const draft = loadDraft(id);
    if (!draft || draft.userId !== userId) {
        throw new Error("I can't find that draft.");
    }
    if (draft.status !== "pending_approval") {
        throw new Error("That draft can't be cancelled; it's already " + draft.status + ".");
    }
    return cancelDraft(draft);
}