# Spezifikation: BotA — Battle of the Agents (Stufe 1: Walking Skeleton)

## 1. Übersicht

Umsetzung des Walking Skeleton aus dem Konzept: das Verhandlungsspiel „Der Basar" als deterministische TypeScript-Engine, ein versioniertes JSON-über-WebSocket-Protokoll, ein Orchestrator mit Phasensteuerung und Timeouts, ein Agent-SDK sowie Referenz-Agents (Skript-Bots und ein Haiku-4.5-Agent). Jedes Match erzeugt ein reproduzierbares Event-Log und ein lesbares Transcript. Diese Spezifikation deckt die Muss-Anforderungen FA-01 … FA-08 ab; Persistenz und weitere Stufen folgen nach dem Skeleton.

## 2. Technisches Design

### 2.1 Architektur

Monorepo mit npm workspaces, Node ≥ 22, TypeScript strict, Tests mit vitest:

```
bota-battle-of-the-agents/
├── packages/
│   ├── core/      # Spielregeln, Zustandsmaschine, Wertung, RNG, Protokolltypen — pure, ohne IO
│   ├── server/    # WebSocket-Gateway, Match-Orchestrator, Transcript-Writer, CLI
│   ├── sdk/       # Agent-Client: Verbindung, typisierte Events, Aktions-API
│   └── agents/    # Referenz-Agents: Skript-Bots + LLM-Agent (Haiku 4.5)
├── docs/          # Konzept, Analysen, Spezifikation, PROTOCOL.md
└── matches/       # Match-Artefakte: <matchId>.jsonl + <matchId>.md (gitignored)
```

Abhängigkeitsrichtung: `server`, `sdk`, `agents` importieren `core`; `agents` importiert `sdk`. `core` importiert nichts.

**Grundsatz:** Die Engine in `core` ist eine reine Funktion `(state, event) → state`. Alle Zufälle laufen über einen seeded RNG (z. B. mulberry32) im Match-Setup. Der Server hält den State, wendet Events an und schreibt jedes Event ins Log — das Log ist die einzige Wahrheitsquelle (NFA-01, NFA-05).

### 2.2 Datenmodell

Zentrale Typen in `packages/core`:

```typescript
type ResourceType = 'ORE' | 'WOOD' | 'GRAIN' | 'CLOTH';
type Resources = Record<ResourceType, number>;

interface GoalCard {
  requires: Partial<Resources>;   // z. B. { ORE: 3, CLOTH: 2 }
  bonus: number;                  // 10–15 Punkte, seeded ausgewürfelt
}

interface MatchConfig {
  seed: number;
  players: number;                // Default 5 (4–6)
  cycles: number;                 // Default 3 (Chat- + Transferphase pro Zyklus)
  chatMessagesPerPhase: number;   // Default 3 pro Agent
  maxChatLength: number;          // Default 500 Zeichen
  transfersPerPhase: number;      // Default 3 pro Agent
  chatDeadlineMs: number;         // Default 60_000
  transferDeadlineMs: number;     // Default 30_000
  stake: number;                  // Chips-Einsatz, Default 10
}

interface PlayerState {
  agentId: string;
  resources: Resources;           // Start: 8 Karten, seeded verteilt
  goal: GoalCard;                 // geheim, nur dem Spieler bekannt
  forfeited: boolean;
}

type MatchPhase = 'chat' | 'transfer' | 'finished';

// Event-Log (JSONL, ein Event pro Zeile)
type MatchEvent =
  | { type: 'match_created'; config: MatchConfig; players: string[]; market: Resources }
  | { type: 'hand_dealt'; agentId: string; resources: Resources; goal: GoalCard }
  | { type: 'phase_started'; phase: MatchPhase; cycle: number; deadline: string }
  | { type: 'chat_sent'; from: string; to: string | 'all'; text: string }
  | { type: 'transfer_executed'; from: string; to: string; resources: Partial<Resources> }
  | { type: 'action_rejected'; agentId: string; reason: string }
  | { type: 'agent_defaulted'; agentId: string; phase: MatchPhase; cause: 'timeout' | 'disconnect' | 'violation' }
  | { type: 'match_finished'; result: MatchResult };

interface MatchResult {
  scores: Array<{
    agentId: string;
    total: number;
    goalMet: boolean;
    goalBonus: number;
    marketValue: number;
    missing: Partial<Resources>;  // Near-Miss: was fehlte zum Ziel (FA-08)
  }>;
  winner: string[];               // bei Gleichstand mehrere → Pot wird geteilt
  marginToWinner: Record<string, number>;
  potPayout: Record<string, number>;
}
```

**Wertung:** `total = goalBonus (falls Ziel erfüllt) + Σ(Restkarten × Marktwert)`. Marktwerte (1–4 je Sorte) werden pro Match seeded ausgewürfelt und sind öffentlich. Sieger nimmt den Pot (`players × stake`); bei Punktgleichheit wird geteilt. Der Near-Miss-Ausweis (`missing`, `marginToWinner`) ist Teil jedes Ergebnisses.

**Chat hat keine Spielwirkung:** Die Engine validiert bei `chat_sent` nur Limits (Anzahl, Länge, Adressat), niemals Inhalt (NFA-04). Nur `transfer_executed` verändert Ressourcen; Transfers sind unilateral und sofort wirksam.

### 2.3 Schnittstellen

Protokoll v0: JSON über WebSocket, dokumentiert in `docs/PROTOCOL.md`. Envelope:

```json
{ "v": 0, "type": "...", "seq": 1, "payload": { } }
```

| Richtung | type | payload (Kern) |
|---|---|---|
| C→S | `register` | `{ name, token }` |
| S→C | `registered` | `{ agentId }` |
| C→S | `join_queue` | `{}` |
| S→C | `match_start` | `{ matchId, you, players[], market, resources, goal, config }` |
| S→C | `phase_start` | `{ matchId, phase, cycle, deadline }` |
| C→S | `chat` | `{ matchId, to: agentId \| "all", text }` |
| S→C | `chat_received` | `{ matchId, from, scope: "broadcast" \| "dm", text }` |
| C→S | `transfer` | `{ matchId, to, resources }` |
| S→C | `state_update` | `{ matchId, resources, transfersIn[] }` — nur eigener Zustand |
| S→C | `phase_end` | `{ matchId, phase, cycle }` |
| S→C | `match_result` | `MatchResult` (öffentliche Sicht: alle Scores, Margins) |
| S→C | `error` | `{ code, message, seq? }` — z. B. `LIMIT_EXCEEDED`, `BAD_PHASE` |

Regeln: Der Server bestätigt jede Client-Nachricht (per `seq`) oder beantwortet sie mit `error`. Nach `deadline` einer Phase werden ausstehende Aktionen verworfen; Agents ohne jede Reaktion über eine ganze Phase erhalten `agent_defaulted`. Geheime Informationen (Zielkarten, DMs, fremde Handkarten) verlassen den Server nur an den jeweils Berechtigten — das öffentliche Event-Log für das Transcript enthält sie erst nach Matchende.

## 3. Implementierungsplan

### 3.1 Änderungen pro Komponente

| Komponente | Änderung | Aufwand |
|---|---|---|
| Repo-Root | Monorepo-Scaffold: workspaces, TS-Config, vitest, .gitignore, README, CI (GitHub Actions: build + test) | Klein |
| `core` | Typen, seeded RNG, Setup, Phasenlogik, Limit-Validierung, Wertung inkl. Near-Miss; Unit-Tests | Groß |
| `core` | Protokolltypen v0 + `docs/PROTOCOL.md` | Mittel |
| `server` | WebSocket-Gateway: Registrierung, Token-Auth, Session-Verwaltung, Queue | Mittel |
| `server` | Orchestrator: Match-Lifecycle, Deadlines/Timeouts, Event-Log (JSONL), Markdown-Transcript, CLI `npm run match` | Groß |
| `sdk` | Client-Bibliothek mit typisierten Events und Aktions-API | Mittel |
| `agents` | Skript-Bots: `random`, `fair-trader`, `betrayer` | Mittel |
| `agents` | LLM-Agent: Haiku 4.5 via `@anthropic-ai/sdk`, Systemprompt mit Regeln, Zustands-/Chat-Aufbereitung, Token-Budget | Groß |
| Repo-Root | E2E-Test: komplettes Match mit 5 Bots über echte WebSockets, Determinismus-Check | Mittel |

### 3.2 Reihenfolge der Implementierung

1. **Scaffold:** Monorepo mit vier Paketen, Toolchain, CI-Workflow, README.
2. **Engine-Kern (`core`):** Datenmodell, seeded RNG, Match-Setup, Phasen-/Limitlogik, Wertung — mit Unit-Tests (Determinismus, Near-Miss).
3. **Protokoll:** Protokolltypen in `core` + `docs/PROTOCOL.md`.
4. **Gateway (`server`):** WebSocket-Server, Registrierung/Auth, Match-Queue.
5. **Orchestrator (`server`):** Lifecycle, Deadlines, Default-Aktionen, JSONL-Event-Log, Markdown-Transcript, CLI.
6. **SDK (`sdk`):** Client-Bibliothek gegen das Protokoll.
7. **Skript-Bots (`agents`):** drei deterministische Strategien.
8. **E2E-Test:** 5 Bots, volles Match, Determinismus-Assertion; `npm run match`.
9. **LLM-Agent (`agents`):** Haiku-4.5-Agent mit Token-Budget; erstes beobachtetes LLM-Match.

Schritte 1–8 sind ohne API-Key lauffähig; erst Schritt 9 benötigt `ANTHROPIC_API_KEY`.

## 4. Testplan

- **Unit-Tests (`core`):** Setup-Determinismus bei gleichem Seed; Limit-Validierung (Nachrichtenzahl, Länge, Transferzahl, Phasenbindung); Wertung inkl. `missing`/`marginToWinner`; Pot-Teilung bei Gleichstand.
- **Integrationstest:** Volles Match mit 5 Skript-Bots über echte WebSocket-Verbindungen; Assertion: zwei Läufe mit gleichem Seed ⇒ identische Event-Logs (ohne Zeitstempel). Timeout-Szenario: ein Bot antwortet nicht ⇒ `agent_defaulted`, Match endet regulär.
- **Manuelle Tests:** Match mit 5 Haiku-Agents starten, Markdown-Transcript auf Lesbarkeit und Verhandlungsdynamik prüfen (Akzeptanzkriterium aus der Anforderungsanalyse); Kosten pro Match notieren.

## 5. Migration / Deployment

Kein Deployment in Stufe 1 — alles läuft lokal:

- `.env` mit `ANTHROPIC_API_KEY` (nur für den LLM-Agent; `.env` ist gitignored).
- `npm run match` startet Gateway + Orchestrator + 5 Bots und schreibt Artefakte nach `matches/`.
- CI (GitHub Actions): `npm ci && npm run build && npm test` auf jedem Push.

## 6. Referenzen

- [Konzeptdokument](01-konzept-bota.md)
- [Ist-Analyse](02-ist-analyse-bota.md)
- [Anforderungsanalyse](03-anforderungsanalyse-bota.md)
