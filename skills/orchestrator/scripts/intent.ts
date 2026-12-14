import { parsePropertyQuery } from "../../property_search/scripts/parser.ts";

export type Intent = "search" | "describe" | "recommend" | "market" | "knowledge" | "email" | "approval";

const HOME = String.raw`(homes?|houses?|condos?|townhomes?|townhouses?|properties|property|listings?|places?|apartments?|single[- ]family)`;

const ORDINAL = String.raw`(first|second|third|fourth|fifth|last|1st|2nd|3rd|4th|5th)`;

const STYLE_WORDS = [
  "charming", "cozy", "character", "rustic", "modern", "contemporary", "bright", "airy",
  "spacious", "quaint", "historic", "craftsman", "cottage", "cabin", "farmhouse", "bungalow",
  "spanish style", "mid-century", "victorian", "open kitchen", "open floor plan",
  "mountain views?", "ocean views?", "natural light", "quiet", "secluded", "entertaining",
];

const STYLE = new RegExp(`\\b(${STYLE_WORDS.join("|")})\\b`, "i");

export type Classification = {
    intents: Intent[];
    mixed: boolean;
}

export const PATTERNS: Record<Intent, RegExp[]> = {
    search:     [
    new RegExp(String.raw`\b(find|show|search|looking for|look for|list|get|want|need|any)\b.*\b${HOME}\b`, "i"),
    new RegExp(String.raw`\b${HOME}\s+(for sale|in|near|under|below|with)\b`, "i"),
    /\b\d+\s*-?\s*(bed(room)?s?|bd|br|bath(room)?s?|ba)\b/i,
    /\b(under|below|less than|max|up to)\s*\$?\s*\d[\d,.]*\s*(k|m|mil|million)?\b/i,
    /\b(affordable|cheap|budget|starter homes?)\b/i,
    /^\s*(more|next|start over|reset|any|any type|no budget)\s*[.!]?\s*$/i,
    /\b(recent(ly)?\s+(sales|sold)|sold\s+(homes|comps|for)|comps\s+(in|for|near))\b/i
    ],
    describe: [
        /\b(something|homes?|houses?|a place|anything)\s+like\s+an?\b/i,
        /\b(feels?|vibe|style|look)\s+(like|of)\b/i,
        STYLE,
    ],
    recommend: [
    /\b(like|similar to|comparable to|compared to|resembl\w*)\s+(mls\s*#?\s*)?\d/i,
    /\bmls\s*#?\s*\d{5,}/i,
    new RegExp(String.raw`\b(like|similar to|comparable to)\s+(the\s+)?(${ORDINAL}\s+one|#\s*\d+|number\s+\d+|that one|this one)\b`, "i"),
    /\b(more|homes?|houses?|listings?|anything|something)\s+(like|similar to)\s+(that|this|it|them)\b/i,
    /\b(similar|comparable)\s+(homes?|houses?|listings?|properties)\s+(to|as)\b/i,
    ],
    market: [
    /\b(prices?|values?|market)\b.*\b(rising|rise|falling|fall|dropping|going up|going down|up or down|trend\w*|changing|increas\w*|decreas\w*)/i,
    /\b(rising|falling|dropping|going up|going down)\b.*\b(prices?|values?)\b/i,
    /\b(median|average|avg)\s+(sale\s+|home\s+|list\s+)?(price|cost|value)/i,
    /\bprice\s+per\s+(sq(uare)?\.?\s*f(oo)?t|sqft)\b/i,
    /\b(good|bad|right|best)\s+time\s+to\s+(buy|sell)\b/i,
    /\b(busiest|hottest|top|most active)\s+(markets?|cities)\b/i,
    /\b(how fast|how quickly|how long)\b.*\b(sell|selling|sold|on the market)\b/i,
    /\b(housing\s+)?market\s+(in|for|like)\b/i,
    /\b(\w+\s+)?market\b\s*(report|stats|statistics|summary|trends?|doing|look)/i,
    /\b(how'?s|how is)\s+the\b.*\bmarket\b/i,
    /\b(days on market|dom|list[- ]to[- ]close|sale[- ]to[- ]list|inventory|months of supply)\b/i,
    /\breport\b/i,   // "the Pasadena report", "weekly report": a market report
  ],
  knowledge: [
    /\bwhat\s+(does|do)\b.*\b(mean|stand for)\b/i,
    /\bwhat('?s| is| are)\s+(a|an|the)?\s*(definition|meaning)\b/i,
    /\bwhat('?s| is| are)\s+(a|an)\s+\w+/i,
    /\b(define|definition of|meaning of|explain)\b/i,
    /\bwhat\s+(columns?|fields?)\b/i,
    /\b(columns?|fields?)\s+(are\s+)?in\b/i,
    /\bdifference\s+between\b/i,
    /\bwhat('?s| is| are)\s+(dom|cdom|escrow|a comp|comps|cap rates?|l_\w+|lm_\w+)\b/i,
    /\bwhat('?s| is| are)\s+(the\s+)?(list[- ]to[- ]close|sale[- ]to[- ]list)\b/i,
  ],
  email: [
    /\b(e-?mail|draft|write\s+(up|an?\s+email|a\s+summary)|compose)\b/i,
    /\bsend\b.*\b(to\s+(my\s+)?(client|buyer|seller|customer|boss|team))\b/i,
    /\b[^\s@]+@[^\s@]+\.[a-z]{2,}\b/i,
    /\bsend\b.*\b(to me|to myself|to my (own )?(e-?mail|inbox|address))\b/i,
  ],
    approval: [
    /^\s*(yes,?\s*)?(send( it)?|approved?)[.!]?\s*$/i,
    /^\s*(cancel|discard|don'?t send|do not send)( it| that| the email| the draft)?[.!]?\s*$/i,
  ],
}

export const INTENT_ORDER: Intent[] = ["search", "describe", "recommend", "market", "knowledge", "email", "approval"];

export const DEFINITION = /\b(mean|means|meaning|stand for|define|definition|explain|difference between)\b/i;
export const METRIC_IN_PLACE = /\b(list[- ]to[- ]close|sale[- ]to[- ]list|median|average|price|days on market|dom|inventory)\b[^.?!]{0,20}\bin\s+([A-Z]|9\d{4})/;
export const EMAIL_ADDRESS = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i;
// "to me", "to myself", "to my email (address)", "my inbox", "email me": the user's own address, set as MY_EMAIL in email-agent/.env
export const SELF = /\b(to me|myself|my (own )?(e-?mail|inbox|address)|e-?mail me)\b/i;
// "Email me new listings for 3 bed condos in Irvine": a listing alert
export const NEW_LISTINGS = /\b(new listings?|listing alerts?|new homes)\b/i;

const ZIP = /\b9\d{4}\b/;

export async function classifyIntent(query: string, lastIntent?: Intent): Promise<Classification> {
    const cleanedText = query.trim().replace(/\s+/g, " ");
    if (cleanedText === "") return { intents: [], mixed: false};

    let found = INTENT_ORDER.filter((intent) => PATTERNS[intent].some((re) => re.test(cleanedText)));
    const { city } = await parsePropertyQuery(cleanedText);
    const hasPlace = Boolean(city) || ZIP.test(cleanedText);

    if (found.includes("knowledge") && found.includes("market")) {
      if (!hasPlace) {
        found = found.filter((i) => i !== "market");
      }
      else if (METRIC_IN_PLACE.test(cleanedText) && !DEFINITION.test(cleanedText)) {
        found = found.filter((i) => i !== "knowledge");
      }
    }

    if (found.includes("approval")) {
      return {intents: ["approval"], mixed: false};
    }

    if (found.includes("recommend")) {
      found = found.filter((i) => i !== "describe" && i !== "search");
    }

    if (found.includes("describe")) {
      found = found.filter((i) => i !== "search");
    }

    if (found.length === 0 && lastIntent === "search") found = ['search'];

    return {intents: found, mixed: found.length > 1};
}
