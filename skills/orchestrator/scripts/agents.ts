import type { Intent } from "./intent.ts";
import path from "node:path";
import { execFile} from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { EMAIL_ADDRESS, SELF } from "./intent.ts";


export type AgentResult = {
    agent: Intent;
    ok: boolean;
    message: string;
    data?: any;
};

const run = promisify(execFile);
const SKILLS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
type RunResult = {ok: boolean; data: any; error?: string}

async function runJson(command: string, args: string[], timeoutMs = 60_000): Promise<RunResult> {
    let stdout = "";

    try {
        ({stdout} = await run(command, args, {timeout: timeoutMs, maxBuffer: 5 * 1024 * 1024}));
    } catch (err) {
        const e = err as { code?: string; stdout?: string; killed?: boolean};
        if (e.code === "ENOENT") return { ok: false, data: null, error: "That part of the assistant isn't installed."};
        if (e.killed) return {ok: false, data: null, error: "That took too long. Try again in a moment."};
        stdout = e.stdout ?? "";
    }
    try {
        const data = JSON.parse(stdout);
        return { ok: data.ok !== false, data, error: data.ok === false ? data.error: undefined};
    } catch {
        return {ok: false, data: null, error: "That part of the assistant returned something unexpected."};
    }
};

function node(skill: string, script: string, ...args: string[]) {
    return runJson(process.execPath, ["--experimental-strip-types", path.join(SKILLS_DIR, skill, "scripts", script), ...args]);
}

function python(skill: string, script: string, ...args: string[]){
    return runJson(path.join(SKILLS_DIR, skill, "venv", "bin", "python3"), [path.join(SKILLS_DIR, skill, "scripts", script), ...args]);
}

function toResult(agent: Intent, res: RunResult): AgentResult {
    const message = res.ok ? (res.data.message ?? res.data.reply ?? "") : (res.error ?? "Something went wrong.");
    return {agent, ok: res.ok, message, data: res.data}
}

export function listingIds(data: any): string[] {
    const results = data?.results ?? data?.active?.results ?? [];
    const ids: string[] = [];
    for ( const result of results) {
        const id = result?.listing?.id ?? result?.id;
        if (id != null) ids.push(String(id));
    }
    return ids;
}

const SOLD_WORDS = /\b(sold|comps?|comparables?|closed|recent(ly)?\s+(sales|sold)|sale prices?)\b/i;

// mixed: true when this search is one part of a bigger request (with market stats, an email, ...).
// Then the user wants listings now, not a follow-up question like "What's your budget?", so it
// uses the Week 3 one-shot search instead of the Week 4 conversation.
export async function propertySearchAgent(query: string, userId: string, mixed = false): Promise<AgentResult> {
    let res: RunResult;
    if (SOLD_WORDS.test(query)) {
        res = await node("mls-integration", "search.ts", "--source", "sold", "--query", query);
    } else if (mixed) {
        res = await node("mls-integration", "search.ts", "--one-shot", "--query", query, "--limit", "5");
        // The one-shot search needs at least one filter (a city, budget, ...). Without one, ask in
        // the conversation instead, which knows what to ask for.
        if (!res.ok) {
            res = await node("mls-integration", "chat.ts", "--user", userId, "--message", query);
        }
    } else {
        res = await node("mls-integration", "chat.ts", "--user", userId, "--message", query);
    }
    const result = toResult("search", res);
    // A one-shot search doesn't start a conversation, so "Reply more…" wouldn't work afterwards.
    if (mixed) result.message = result.message.replace(/\n*Reply \*?more\*?[^\n]*/i, "");
    return result;
}

export async function marketStatsAgent(query: string): Promise<AgentResult> {
    const res = await node("market-analytics", "stats.ts", "--query", query);
    return toResult("market", res);
}

export async function ragAgent(query: string): Promise<AgentResult> {
    const res = await python("rag-assistant", "ask.py", "--question", query);
    return toResult("knowledge", res);
}

export async function describeAgent(query: string): Promise<AgentResult> {
    const res = await node("semantic-search", "search.ts", "--query", query);
    return toResult("describe", res)
}

export async function recommendationAgent(listing: string): Promise<AgentResult> {
    const res = await node("recommendations", "recommend.ts", "--listing", listing);
    return toResult("recommend", res)
}

export type EmailKind = "market-report" | "property-summary" | "digest" | "listing-alert";

// Drafts one of email-agent's templates and returns its preview. Never sends.
//   market-report:    "Email the Pasadena market report to sarah@example.com"
//   property-summary: "Email a summary of the first one to me"      (listing = MLS number or address)
//   digest:           "Email me homes like the second one"          (listing = MLS number or address)
//   listing-alert:    "Email me new listings for 3 bed condos in Irvine"
export async function emailTemplateAgent(kind: EmailKind, query: string, userId: string, listing?: string): Promise<AgentResult> {
    // An address typed in the message, or "me" for "to me" / "my email" (email-agent looks that up in its .env)
    const to = query.match(EMAIL_ADDRESS)?.[0] ?? (SELF.test(query) ? "me" : null);
    if (!to) {
        return {agent: 'email', ok: true, message: "Which email address should I send it to?"};
    }
    // email-agent reads what it needs from the message itself: the city for a market report
    // (checked against california_sold), or the search for a listing alert.
    const args = ["--action", "draft", "--kind", kind, "--query", query, "--to", to, "--user", userId];
    if (listing) args.push("--listing", listing);
    const res = await node("email-agent", "email.ts", ...args);
    return toResult("email", res);
}

// "Email the Pasadena market report to sarah@example.com" (or "to my email") → a draft and a preview. Never sends.
export function emailReportAgent(query: string, userId: string): Promise<AgentResult> {
    return emailTemplateAgent("market-report", query, userId);
}

export async function emailApprovalAgent(message: string, userId: string): Promise<AgentResult> {
    const action = /\b(cancel|discard|don'?t|do not)\b/i.test(message) ? "cancel" : "send";
    const res = await node("email-agent", "email.ts", "--action", action, "--user", userId, "--message", message);
    return toResult("approval", res)
}

