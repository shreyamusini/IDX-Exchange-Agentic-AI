# Architecture: WhatsApp → OpenClaw → MLS Databases

**Final project** · IDX Exchange · OpenClaw 2026.10.8

How a WhatsApp message flows through OpenClaw, the orchestrator, and its agents to the two MLS tables (`rets_property` and `california_sold`) and back. The Week 1 plan this started from, and how it changed, is at the end.

---

## 1. Multi-agent flow

```mermaid
flowchart TB
    U(["User on WhatsApp"])

    subgraph OC["OpenClaw gateway"]
        G["WhatsApp channel<br/>DM pairing · typing indicator<br/>replies split at line breaks"]
        C["Coordinator agent · gpt-6-luna<br/>its only skill: orchestrator"]
    end

    subgraph OR["orchestrator skill · orchestrate.ts"]
        I["classifyIntent<br/>search · describe · recommend · market<br/>knowledge · email · approval"]
        MEM[("Session memory<br/>last intent · last listings")]
        P["Run the matching agents in parallel<br/>Promise.allSettled"]
        CB["formatCombinedResponse<br/>one WhatsApp reply"]
    end

    subgraph AG["Agents"]
        A1["propertySearchAgent<br/>mls-integration + property_search parser<br/>multi-turn search · sold comps"]
        A2["Semantic search<br/>semantic-search<br/>describe a home in your own words"]
        A3["recommendationAgent<br/>recommendations<br/>similar homes · comp price check"]
        A4["marketStatsAgent<br/>market-analytics<br/>prices · trends · market read"]
        A5["ragAgent<br/>rag-assistant<br/>terms and MLS field definitions"]
        A6["email-agent<br/>market report · property summary<br/>digest · listing alert"]
    end

    subgraph DB["MySQL"]
        RP[("rets_property<br/>active listings")]
        CS[("california_sold<br/>closed sales")]
    end

    subgraph IDX["Indexes and outside services"]
        EMB[("Listing embeddings<br/>L_Remarks · text-embedding-3-small")]
        DOCS[("RAG index<br/>primer · Trestle metadata<br/>schema reference")]
        OAI["OpenAI API<br/>embeddings · answers"]
        GATE{"Approval gate<br/>draft → preview → user replies send"}
        GM["Gmail SMTP"]
    end

    U -->|message| G --> C -->|runs the command| I
    I <--> MEM
    I --> P
    P --> A1 & A2 & A3 & A4 & A5 & A6

    A1 --> RP
    A1 -->|sold comps| CS
    A2 --> EMB
    A2 --> RP
    A3 --> RP
    A3 -->|comps| CS
    A3 --> EMB
    A4 --> CS
    A4 -->|active inventory| RP
    A5 --> DOCS
    A5 --> OAI
    EMB -.built from.-> OAI

    A6 -->|templates read| RP & CS
    A6 --> GATE -->|only after send| GM

    A1 & A2 & A3 & A4 & A5 & A6 --> CB
    CB -->|reply| G -->|reply| U
```

**Reading the diagram:**

1. **WhatsApp → OpenClaw.** OpenClaw's WhatsApp channel receives the message (only from approved numbers), shows the typing indicator, and hands it to the coordinator agent. The coordinator's only skill is the orchestrator, so every message goes through one command.
2. **Routing in code.** `classifyIntent` turns the message into one or more intents using keyword rules and tie-breakers, plus the user's session memory (what they searched last, which listings they saw), so "more" or "homes like the second one" work.
3. **Agents in parallel.** Each intent runs its agent. A mixed request such as "Find affordable homes in Pasadena and tell me whether prices are rising" runs `propertySearchAgent` and `marketStatsAgent` at the same time with `Promise.allSettled`; if one fails, the other's answer still comes back.
4. **Both databases.** Active listings come from `rets_property`; closed sales from `california_sold`. Several agents use both: recommendations check each match's price against comparable sales, market analytics reads active inventory to compute months of supply, and the email templates combine them.
5. **One reply.** `formatCombinedResponse` merges the agents' answers into a single WhatsApp message.
6. **Email with an approval gate.** An email request only creates a draft and shows a preview. The email is sent through Gmail only when the user's next message is a clear "send", and the code checks the draft's owner, status, age, and address before sending.

### Which agent uses which data

| Agent | Skill folder | `rets_property` | `california_sold` | Other |
|---|---|---|---|---|
| Property search (multi-turn) | `mls-integration` | Active listings | Sold comps ("recently sold in…") | Session files for multi-turn memory |
| Semantic search | `semantic-search` | `L_Remarks` (embedded), listing details | | OpenAI embeddings |
| Recommendations | `recommendations` | Target listing and candidates | Comparable sales for the price check | Listing embeddings |
| Market analytics | `market-analytics` | Active inventory count | Prices, days on market, sale-to-list, trends | |
| RAG knowledge | `rag-assistant` | | | Indexed docs and MLS field definitions, OpenAI |
| Email | `email-agent` | Listing summaries, alerts, digests | Market report, comps | Gmail SMTP, drafts, saved searches |

### Recommendation scoring (for the backup video)

```mermaid
flowchart LR
    T["Target listing<br/>MLS# or address"] --> Q["Candidates · active, same type,<br/>within ±50% of the price,<br/>same city first"]
    Q --> S["score.py"]
    S --> S1["Structured · 60 pts<br/>price 20 · beds 15<br/>city 15 · size 10"]
    S --> S2["Description · 40 pts<br/>cosine similarity of<br/>L_Remarks embeddings"]
    S1 & S2 --> R["Top 5"]
    R --> PC["Price check<br/>vs. avg $/sqft of comps:<br/>same city and type, ±20% size,<br/>last 6 months · in line = ±5%"]
```

### Email approval gate (for the backup video)

```mermaid
sequenceDiagram
    actor User
    participant O as orchestrator
    participant E as email-agent
    participant D as drafts/
    participant G as Gmail

    User->>O: Email the Pasadena market report to me
    O->>E: draft (market-report)
    E->>D: save draft · pending_approval
    E-->>User: preview · "Reply send to send it, or cancel"
    User->>O: ok
    O->>E: send, message "ok"
    E-->>User: Not sent: reply send to approve
    User->>O: send
    O->>E: send, message "send"
    E->>E: approval words · same user · pending · under 24h · valid address
    E->>G: send
    E->>D: status: sent
    E-->>User: ✅ Sent
```

---

## 2. Deployment

```mermaid
flowchart LR
    subgraph Host["Mac or AWS Lightsail server"]
        subgraph Docker["Docker Compose"]
            GW["gateway container<br/>OpenClaw + Node 24 + Python 3<br/>skills installed in the agent workspace"]
            DBC[("mysql container<br/>rets_property · california_sold")]
        end
        V1[("volume: OpenClaw state<br/>config · WhatsApp link · sessions")]
        V2[("volume: MySQL data")]
    end
    WA["WhatsApp"] <--> GW
    GW --> DBC
    GW --- V1
    DBC --- V2
    GW --> OAI2["OpenAI API"]
    GW --> GM2["Gmail SMTP"]
```

It also runs without Docker: `./scripts/deploy.sh` installs the skills into OpenClaw on the same computer. See the README's Setup section.

---

## 3. From the Week 1 plan to the final system

The Week 1 plan (kept below) assumed an LLM would pick skills and a Writer/Reviewer pair would draft and check answers. Building it changed several things:

| Week 1 plan | Final system | Why |
|---|---|---|
| WhatsApp, email, and web UI as inputs | WhatsApp in; email is an output | WhatsApp is the user interface; email sends reports out |
| LLM Skill Selector | `classifyIntent` keyword rules in code | Predictable, testable routing; the model sometimes skipped or rewrote skills |
| One skill per request | Several agents in parallel for mixed requests | "Find homes and tell me if prices are rising" needs two agents at once |
| Researcher, Writer, Reviewer agents | One coordinator; each agent formats its own reply | Fewer model calls; replies are consistent cards |
| Long-term memory in a vector store | Session files (30 minutes) plus a listing-embeddings index | Memory only needed to cover the current conversation; the embeddings serve similarity search |
| "Email: sends results" | Draft → preview → explicit "send", enforced in code | No email can be sent without the user's approval |
| One "MySQL MLS tables" box | `rets_property` and `california_sold` used separately and together | Active listings and closed sales answer different questions |

### The Week 1 plan

```mermaid
flowchart TB
    U1(["User"])

    W1["WhatsApp"]
    W2["Email"]
    W3["Web UI"]

    R1["OpenClaw Runtime<br/>Access control: DM pairing"]
    R2["Sessions<br/>load the user's conversation"]
    R3["Orchestrator<br/>Coordinator agent + OpenAI"]

    SS["Skill Selector"]
    S1["Property Search"]
    S2["Market Stats"]
    S3["RAG"]
    S4["Recommendations"]
    S5["Email"]

    TE["Tool Execution<br/>MySQL MLS tables · vector store · Gmail"]

    M1["Memory Update<br/>short-term: session state"]
    M2["Long-term memory<br/>vector storage"]

    RS["Response<br/>Writer drafts · Reviewer checks"]
    U2(["User"])

    U1 --> W1 & W2 & W3
    W1 & W2 & W3 --> R1
    R1 --> R2 --> R3 --> SS
    SS --> S1 & S2 & S3 & S4 & S5
    S1 & S2 & S3 & S4 & S5 --> TE
    TE --> M1 --> M2 --> RS --> U2
```
