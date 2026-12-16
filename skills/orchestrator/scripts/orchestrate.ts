import { classifyIntent, EMAIL_ADDRESS, NEW_LISTINGS, SELF, type Intent } from "./intent.ts";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {safeUserId} from "../../mls-integration/scripts/session.ts"
import { describeAgent, listingIds, marketStatsAgent, propertySearchAgent, ragAgent, recommendationAgent, type AgentResult, emailApprovalAgent, emailTemplateAgent, type EmailKind} from "./agents.ts";
import { emailDraftAgent } from "./email.ts";
import { formatCombinedResponse } from "./combine.ts";
import { parseArgs } from "node:util";

const DEFAULT_USER = "whatsapp-default";

type OrchestratorSession = {
    lastIntent?: Intent,
    lastListings: string[],
    updatedAt: number,
};

export type OrchestratorResponse = {
    intents: Intent[];
    mixed: boolean;
    message: string;
    results: AgentResult[];
};

export type Agents = {
    search: (query: string, userId: string, mixed?: boolean) => Promise<AgentResult>;
    describe: (query: string) => Promise<AgentResult>;
    recommend: (listing: string) => Promise<AgentResult>;
    market: (query: string) => Promise<AgentResult>;
    knowledge: (query: string) => Promise<AgentResult>;
    emailDraft: (kind: EmailKind, query: string, userId: string, listing?: string) => Promise<AgentResult>;
    approval: (message: string, userId: string) => Promise<AgentResult>;
};

const REAL_AGENTS: Agents = {
    search: propertySearchAgent,
    describe: describeAgent,
    recommend: recommendationAgent,
    market: marketStatsAgent,
    knowledge: ragAgent,
    emailDraft: emailTemplateAgent,
    approval: emailApprovalAgent,
};

const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SESSIONS_DIR = path.join(SKILL_DIR, "sessions");
export const SESSION_TTL_MS = 30 * 60 * 1000;

function freshSession(): OrchestratorSession {
    return {lastListings: [], updatedAt: 0};
}

export function loadSession(userId: string): OrchestratorSession {
    const file = path.join(SESSIONS_DIR, `${safeUserId(userId)}.json`);
    if (!existsSync(file)) return freshSession();
    try {
        const raw = readFileSync(file, "utf8");
        const saved = JSON.parse(raw) as OrchestratorSession;
        if (Date.now() - saved.updatedAt > SESSION_TTL_MS) return freshSession();
        return saved;
    } catch {
        return freshSession();
    }
}

export function saveSession(userId: string, session: OrchestratorSession): void {
    const file = path.join(SESSIONS_DIR, `${safeUserId(userId)}.json`);
    mkdirSync(SESSIONS_DIR, {recursive: true});
    writeFileSync(file, JSON.stringify({...session, updatedAt: Date.now()}));
}

const MLS_NUMBER = /\bmls\s*#?\s*(\d{5,})/i;
const LONG_NUMBER =  /\b(\d{8,})\b/;
const POSITIONS: Record<string, number> = { first: 0, "1st": 0, second: 1, "2nd": 1, third: 2, "3rd": 2, fourth: 3, "4th": 3, fifth: 4, "5th": 4 };
const POSITION_WORD = new RegExp(`\\b(${Object.keys(POSITIONS).join("|")})\\b`, "i");
const ADDRESS_AFTER_LIKE = /\b(?:like|similar to|comparable to|compared to)\s+(\d[^?!]*)/i;

function addressIn(query: string): string | null {
    const m = query.match(ADDRESS_AFTER_LIKE);
    if (!m) return null;
    const address = m[1]
    .split(/,|\s+(?:and|with|but)\s+/i)[0]
    .replace(/\s+please\b.*$/i, "")
    .replace(/[.\s]+$/, "")
    .trim();
    return address || null;
}

export function resolveListing(query: string, lastListings: string[]): string | null {

    const mls = query.match(MLS_NUMBER) ?? query.match(LONG_NUMBER)
    if (mls) return mls[1];

    const position = query.match(POSITION_WORD);
    if (position) {
        const index = POSITIONS[position[1].toLowerCase()];
        return lastListings[index] ?? null;
    }

    const numbered = query.match(/(?:#|\bnumber\s+)(\d+)\b/i);  
    if (numbered) return lastListings[Number(numbered[1]) - 1] ?? null;
    if (/\blast\s+one\b/i.test(query)) return lastListings.at(-1) ?? null;

    const address = addressIn(query);
    if (address) return address;

    if (/\b(that|this)\s+one\b|\bit\b/i.test(query)) return lastListings[0] ?? null;

    return null

}

// "a summary of 350 S Fairway Dr", "details on 12 Oak St": an address to summarize
const SUMMARY_ADDRESS = /\b(?:summary of|details (?:on|for|of|about)|info (?:on|about))\s+(\d+\s+[^?!,]+?)(?=\s+to\s|\s*[?!.,]|\s*$)/i;

export type EmailPlan =
    | { kind: EmailKind; listing?: string }
    | { ask: string };

const SIMILAR = /\b(like|similar|comparable|resembl\w*)\b/i;
const WHICH_HOME = "Which home? Send its MLS number or address, or say 'the first one' after a search.";

// Which email template a request with an address (or "to me") wants. null: none fits, so the
// text-only draft is used instead.
export function planEmail(query: string, intents: Intent[], lastListings: string[]): EmailPlan | null {
    if (intents.includes("market")) return { kind: "market-report" };
    if (NEW_LISTINGS.test(query)) return { kind: "listing-alert" };
    const found = query.match(SUMMARY_ADDRESS)?.[1] ?? resolveListing(query, lastListings);
    // "...like 350 S Fairway Dr to me": the address stops before " to <recipient>"
    const listing = found?.replace(/\s+to\s+(me|myself|my\b|\S+@\S+).*$/i, "").trim() || null;
    // "homes like the second one" is a digest; a bare "MLS# 123" (also a recommend pattern) is a summary
    if (intents.includes("recommend") && SIMILAR.test(query)) return listing ? { kind: "digest", listing } : { ask: WHICH_HOME };
    if (listing) return { kind: "property-summary", listing };
    return null;
}

export async function orchestrate(query: string, userId: string, agents: Agents = REAL_AGENTS): Promise<OrchestratorResponse> {
    const session = loadSession(userId)
    const {intents, mixed} = await classifyIntent(query, session.lastIntent)

    if (intents.length === 0) {
        return {intents: [], mixed: false, results: [], 
            message: "I'm not sure how to help with that. Try asking about homes, a market, or a real estate term."
        }
    }

    if (intents.includes("approval")) {
        const result = await agents.approval(query, userId);
        return { intents, mixed: false, message: result.message, results: [result]};
    }

    // An email with an address (or "to me"): a real draft from one of email-agent's templates, waiting
    // for approval. "Email the Pasadena market report to sarah@example.com", "Email me homes like the
    // second one", "Email a summary of the first one to me", "Email me new listings for condos in Irvine".
    if (intents.includes("email") && (EMAIL_ADDRESS.test(query) || SELF.test(query))) {
        const plan = planEmail(query, intents, session.lastListings);
        if (plan && "ask" in plan) {
            const result: AgentResult = { agent: "email", ok: true, message: plan.ask };
            return { intents: ["email"], mixed: false, message: plan.ask, results: [result] };
        }
        if (plan) {
            const result = await agents.emailDraft(plan.kind, query, userId, plan.listing);
            return { intents: ["email"], mixed: false, message: result.message, results: [result] };
        }
    }

    const work = intents.filter((i) => i !== 'email')
    // Part of a bigger request (several agents, or an email that needs listings to summarize):
    // the search should show results now instead of asking follow-up questions.
    const needsResultsNow = work.length > 1 || intents.includes("email");
    const tasks: Promise<AgentResult>[] = [];
    for (const intent of work) {
        if (intent === 'search') {
            tasks.push(agents.search(query, userId, needsResultsNow));
        }
        if (intent === 'describe') {
            tasks.push(agents.describe(query));
        }
        if (intent === 'market') {
            tasks.push(agents.market(query));
        }
        if (intent === 'knowledge') {
            tasks.push(agents.knowledge(query));
        }
        if (intent === 'recommend') {
            const listing = resolveListing(query, session.lastListings);
            if (listing) {
                tasks.push(agents.recommend(listing))
            } 
            else {
                tasks.push(Promise.resolve({
                agent: "recommend" as const, 
                ok: true, 
                message: "Which home? Send its MLS number or address, or say 'the first one' after a search.",
            }));
                
    }
}
    }
    const finished = await Promise.allSettled(tasks)
    const results: AgentResult[] = [];
    for (let i = 0; i < finished.length; i++) {
        const s = finished[i];
        if (s.status === 'fulfilled') {
            results.push(s.value);
        } else {
            console.error(`${work[i]} agent failed:`, s.reason);
            results.push({agent: work[i], ok: false, message: "Something went wrong with this part."});
        }
    }

    let message: string;
    if (intents.includes("email")) {
        message = emailDraftAgent(query, results).message
    } else {
        message = formatCombinedResponse(results);
    }

    let newListings: string[] = [];
    for (const r of results) {
        const ids = listingIds(r.data);
        if (ids.length > 0) {
            newListings = ids;
            break;
        }
    }
    const lastListings = newListings.length > 0 ? newListings : session.lastListings;

    saveSession(userId, {
        lastIntent: work.includes("search") ? "search" : work[0],
        lastListings,
        updatedAt: Date.now(),
    });

    return { intents, mixed, message, results};
}

function out(data: Record<string, unknown>): void {
    console.log(JSON.stringify(data, null, 2));
}

// The message comes from --message, or from stdin. The agent sends it on stdin with a quoted
// heredoc (<<'MSG'), so the shell can't change it: inside double quotes, "$1.2M" would become
// ".2M", because the shell reads $1 as a variable.
export function messageFrom(flag: string | undefined, readStdin: () => string): string {
    if (flag !== undefined) return flag.trim();
    try {
        return readStdin().trim();
    } catch {
        return "";
    }
}

async function main(): Promise<void> {
    const { values } = parseArgs({
        options: {
            user: { type: "string" },
            message: { type: "string" },
        },
    });

    const message = messageFrom(values.message, () => (process.stdin.isTTY ? "" : readFileSync(0, "utf8")));
    const user = values.user?.trim() || DEFAULT_USER;

    if (!message) {
        out({ ok: false, error: "Pass the user's message on stdin (<<'MSG' ... MSG) or with --message." });
        process.exitCode = 1;
        return;
    }

    const response = await orchestrate(message, user);
    out({ ok: true, ...response });
}

const isMain = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
    try {
        await main();
    } catch (err) {
        console.error("Orchestration error:", err);
        out({ ok: false, error: "Sorry, I hit an issue. Please try again." });
        process.exitCode = 1;
    }
}
