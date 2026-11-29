import type { AgentResult } from "./agents.ts";


export type EmailDraft = {subject: string; body: string};
const HEADINGS: Record<string, string> = {
    search: "Homes for sale",
    describe: "Matching homes",
    recommend: "Similar homes", 
    market: "Market update",
    knowledge: "Explanation"
};

function plainText(text: string): string {
    return text.replace(/[*_]/g, "");
}

function recipientName(query: string): string | null {
    const match = query.match(/\b(?:email|to)\s+([A-Z][a-z]+)\b/);
    const name = match?.[1];
    const notNames = ["My", "The", "Me", "A", "An", "Them", "Him", "Her"];
    return name && !notNames.includes(name) ? name : null;
}

export function emailDraftAgent(query: string, results: AgentResult[]): AgentResult {
    const name = recipientName(query);
    const greeting = name ? `Hi ${name},` : "Hi,";
   
    const cleanResults = results.filter((i) => i.ok === true && i.agent !== "email");
    if (cleanResults.length === 0) {
        return {
            agent: "email",
            ok: true, 
            message: "Tell me which homes or market to summarize, search for homes, or send a description for search or listing for recommendations"};
    }


    const intents: string[] = [];
    const sections: string[] = [];
    for (const r of cleanResults) {
        const heading = HEADINGS[r.agent] ?? "Details";
        intents.push(heading);
        sections.push(`${heading.toUpperCase()}\n${plainText(r.message)}`)
    }

    const city = cleanResults.find((r) => r.agent === "market")?.data?.area;
    const subject = city ? `${intents.join(" and ")}: ${city}` : intents.join(" and ");
    
    const body = 
    `${greeting}\n\nHere's a quick summary of what I found.\n\n` + sections.join("\n\n") + "\n\nLet me know if you'd like more options.\n\nBest,";

    const message = "*Draft email*\n\nSubject: " + subject + "\n\n" + body;

    return {agent: "email", ok: true, message, data: {subject, body}};
}
