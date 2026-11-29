import type { AgentResult } from "./agents.ts";

const TITLES: Record<string, string> = {
    search: "🏠 Homes for sale",
    describe: "✨ Matching homes",
    recommend: "🏡 Similar homes",
    market: "📊 Market update",
    knowledge: "📚 Explanation",
};

export function formatCombinedResponse(results: AgentResult[]): string {
    if (results.length === 1) {
        return results[0].message;
    }
    
    const sections: string[] = [];
    for (const r of results) {
        const title = TITLES[r.agent] ?? "Details";
        if (r.ok) {
            sections.push(`*${title}*\n${r.message}`);
        } else {
            sections.push(`*${title}*\nCouldn't get this part: ${r.message}`);
        }
    }
    return sections.join("\n\n-------\n\n");
}
