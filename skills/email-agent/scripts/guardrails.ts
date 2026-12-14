

export const MAX_ROWS = 50;

export function clampLimit(n: number | undefined): number {
    if (!Number.isFinite(n) || n! < 1) {
        return MAX_ROWS;
    }
    return Math.min(Math.floor(n!), MAX_ROWS)
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(to: string): boolean {
    to = to.trim();
    const isEmail = EMAIL.test(to);
    return isEmail;
}

const SECRET_KEYS = ["EMAIL_PASSWORD", "MYSQL_PASSWORD", "OPENAI_API_KEY"];

export function redact(text: string): string {
    let result = text;
    for (const key of SECRET_KEYS) {
        const value = process.env[key];
        if (value && value.length >= 4) {
            result = result.replaceAll(value, "***")
        }
    }
    return result
}

const APPROVAL = /^(yes,?\s*)?(send( it)?|approved?)[.!]?$/i;

export function isApproval(message: string): boolean {
    message = message.trim();
    const approved = APPROVAL.test(message);
    return approved;
}