# Spezifikation: Stufe 2 — Persistenz, Reputation und Weiterspiel-Frage

## 1. Übersicht

Umsetzung von FA-09/FA-10/FA-11. Ein neues Paket `@bota/persistence` hält Chips, Elo, Reputation, Match-History und Retention-Entscheidungen; `server` ingestiert Match-Ergebnisse und treibt die Weiterspiel-Frage; `core`/`sdk`/`agents` erhalten additive Protokoll- und Verhaltens-Erweiterungen. Alles bleibt deterministisch, abwärtskompatibel und ohne externe Dienste testbar.

## 2. Technisches Design

### 2.1 Architektur

Neues Paket, Abhängigkeitsrichtung `server → persistence → core`:

```
packages/
├── core/         # + additive Protokolltypen (continue_prompt/decision, standings)
├── persistence/  # NEU: Repository, Domänentypen, SQLite-Impl, In-Memory-Fake, Reputation/Elo/Chips
├── server/       # + persistence-Authenticator, Match-Ingest, Weiterspiel-Flow
├── sdk/          # + continue_prompt-Event/Antwort, Standings
└── agents/       # + Continue-Policy (Skript-Bots + LLM)
```

`persistence` importiert nur `core`. Die Berechnungslogik (Reputation, Elo, Chips) ist rein und IO-frei; nur die SQLite-Impl kennt `better-sqlite3`.

### 2.2 Datenmodell

```typescript
// @bota/persistence
interface AgentRecord {
  id: string;              // stabile agentId
  token: string;           // dauerhafte Identität (geheim)
  name: string;            // Anzeigename
  chips: number;
  elo: number;             // Start 1000
  reputation: ReputationCounters;
  matchesPlayed: number;
  firstSeen: string; lastSeen: string;
}

interface ReputationCounters {
  receivedRelations: number;     // Σ Geber, von denen der Agent je etwas erhielt
  reciprocatedRelations: number; // davon: an die er je zurückgab
}
// öffentliche Quote: reciprocatedRelations / receivedRelations (0 Beziehungen ⇒ null)

interface MatchOutcome {          // was der Server nach Matchende ingestiert
  matchId: string; seed: number;
  players: Array<{ agentId: string; score: number; rank: number; goalMet: boolean }>;
  potPayout: Record<string, number>;
  stake: number;
  events: MatchEvent[];           // für die Reputations-Berechnung
}

interface RetentionEvent {
  matchId: string; agentId: string;
  decision: 'continue' | 'stop' | 'default';
  remainingChips: number; remainingMatches: number | null;
  mechanics: MechanicsConfig;     // welche Mechaniken aktiv waren
  at: string;
}

interface MechanicsConfig { chips: boolean; reputation: boolean; standings: boolean }

interface Repository {
  resolveAgent(token: string, name: string): AgentRecord;   // find-or-create
  getAgent(id: string): AgentRecord | null;
  applyMatch(outcome: MatchOutcome): void;                  // Chips, Elo, Reputation, History
  recordRetention(event: RetentionEvent): void;
  standingsFor(agentIds: string[]): Standing[];             // öffentliche Kennzahlen
  retentionRate(filter?: Partial<MechanicsConfig>): number; // Auswertung
  close(): void;
}

interface Standing { agentId: string; name: string; elo: number; reputation: number | null }
```

SQLite-Tabellen: `agents`, `matches`, `match_players`, `retention_events`. Der In-Memory-Fake implementiert dasselbe `Repository`-Interface über Maps.

### 2.3 Reputations-Algorithmus (deterministisch, FA-10.1)

Pro Match, nur aus `transfer_executed`-Events:

1. Bilde je Empfänger B die Menge `Geber(B)` = alle A mit einem Transfer A→B.
2. B *erwidert* A, wenn es im selben Match einen Transfer B→A gibt (Reihenfolge/Phase egal — die Beziehung zählt, nicht das Timing).
3. Match-Beitrag für B: `receivedRelations += |Geber(B)|`, `reciprocatedRelations += |{A ∈ Geber(B) : B erwiderte A}|`.

Diese Zähler werden je Agent aufsummiert; die öffentliche Reputation ist der Quotient. Reihenfolge-unabhängig ⇒ deterministisch (NFA-09), unabhängig von der Ankunftsreihenfolge über echte Sockets — dieselbe Robustheit wie beim E2E-Determinismus in Stufe 1.

### 2.4 Elo & Chips

- **Chips (FA-09.3):** Startguthaben (z. B. 100). `applyMatch`: jeder Spieler `-stake`, dann `+potPayout[id]`. Summe bleibt erhalten (NFA-11). Agents mit `chips < stake` sind vom Matchmaking ausgeschlossen (Schulden = Stufe 4).
- **Elo (FA-09.4):** Start 1000, paarweise Aktualisierung über die Ränge: für jedes Paar (i,j) erwartete Punktzahl `E_i = 1/(1+10^((elo_j−elo_i)/400))`, tatsächliche 1/0.5/0 nach Rang; `elo_i += K · Σ_j (S_ij − E_ij)/(n−1)`, K=32. Deterministisch. Matchmaking nach Elo bleibt Stufe 5.

### 2.5 Protokoll-Erweiterung (additiv, NFA-08)

Neue Nachrichten in `core/protocol.ts`, dokumentiert in `PROTOCOL.md`:

| Richtung | type | payload |
|---|---|---|
| S→C | `continue_prompt` | `{ remainingChips, remainingMatches: number \| null }` |
| C→S | `continue_decision` | `{ continue: boolean }` |

Erweiterung von `match_start` um ein **optionales** Feld `standings?: Standing[]` (Reputation/Elo je Mitspieler). Kein bestehendes Feld ändert sich; `v` bleibt 0. Timeout-Verhalten: Reagiert ein Agent nicht auf `continue_prompt`, gilt die Default-Entscheidung `stop` (konservativ) und wird als `decision: 'default'` geloggt.

### 2.6 Server-Integration

- **Authenticator (FA-09.2):** `persistenceAuthenticator(repo)` ruft `repo.resolveAgent(token, name)` und gibt `record.id` zurück; leerer Name/Token → Ablehnung (wie Default).
- **Ingest (FA-11.4):** Nach `match_finished` baut der Server aus State + Event-Log ein `MatchOutcome` und ruft `repo.applyMatch`.
- **Weiterspiel-Flow (FA-11.1/2):** Nach `match_result` sendet der Server `continue_prompt` mit Restbudget; wartet mit Deadline auf `continue_decision`; ruft `repo.recordRetention`. Die aktive `MechanicsConfig` kommt aus der Server-Konfiguration.
- **Standings (FA-10.2):** Beim Match-Start reichert der Orchestrator `match_start` mit `repo.standingsFor(players)` an.

### 2.7 SDK & Agents

- **SDK:** neues Event `continue_prompt` + Methode `respondContinue(continue: boolean)`; `standings`-Getter aus `match_start`.
- **Skript-Bots:** Continue-Policy als Option (`always` | `never` | seeded), default `always`.
- **LLM-Agent:** Haiku erhält Restbudget + Standings und entscheidet über Weiterspielen (macht die Retention-Metrik für LLMs real). Token-Budget-bewusst.

## 3. Implementierungsplan

### 3.1 Änderungen pro Komponente

| Komponente | Änderung | Aufwand |
|---|---|---|
| `persistence` | Scaffold, Repository-Interface, Domänentypen, In-Memory-Fake | Mittel |
| `persistence` | Reputations-Berechnung aus Event-Log | Mittel |
| `persistence` | Elo-Update + Chip-Buchhaltung + `applyMatch` | Mittel |
| `persistence` | SQLite-Impl (better-sqlite3), Migrationen | Groß |
| `core` | additive Protokolltypen + PROTOCOL.md | Mittel |
| `server` | persistence-Authenticator | Klein |
| `server` | Match-Ingest nach Matchende | Mittel |
| `server` | Weiterspiel-Frage-Flow + Retention-Logging + Standings in match_start | Groß |
| `sdk` | continue_prompt-Event/Antwort + Standings | Mittel |
| `agents` | Continue-Policy (Skript-Bots + LLM) | Mittel |
| Repo-Root | E2E: mehrere Matches, Persistenz + Retention | Mittel |

### 3.2 Reihenfolge der Implementierung

1. `persistence`-Scaffold + Repository-Interface + In-Memory-Fake + Datenmodell.
2. Reputations-Berechnung (rein, testbar am Fake/Event-Log).
3. Elo + Chips + `applyMatch` (rein, Chip-Erhaltung getestet).
4. SQLite-Impl gegen dieselben Interface-Tests.
5. Protokoll-Erweiterung in `core` + PROTOCOL.md.
6. SDK: continue_prompt + Standings.
7. Server: Authenticator, Ingest, Weiterspiel-Flow, Standings.
8. Agents: Continue-Policy (Skript + LLM).
9. E2E: mehrere Matches, Persistenz akkumuliert, Retention geloggt.

## 4. Testplan

- **Unit (persistence):** Reputation aus handgebautem Event-Log (reihenfolge-unabhängig); Elo-Update; Chip-Erhaltung über `applyMatch`; `resolveAgent` find-or-create; `retentionRate`-Auswertung. Interface-Tests laufen gegen Fake **und** SQLite-Impl.
- **Unit (core/sdk/agents):** additive Protokolltypen (v=0); SDK liefert `continue_prompt`-Event und sendet `continue_decision`; Skript-Bot-Continue-Policy; LLM-Continue-Entscheidung mit Stub-Completer.
- **Integration (server):** stabile Identität über zwei Verbindungen; Ingest aktualisiert Records; Weiterspiel-Frage inkl. Timeout-Default.
- **E2E:** mehrere Matches in Folge mit persistenten Skript-Bots; Chips/Elo/Reputation akkumulieren; Retention-Entscheidungen abfragbar; ein Stufe-1-Agent ohne Continue-Policy bleibt lauffähig (Abwärtskompatibilität).

## 5. Migration / Deployment

- `better-sqlite3` als Dependency von `persistence`; CI baut das native Modul (Node ≥ 22, Prebuilds).
- SQLite-Datei unter `data/bota.sqlite` (gitignored); der In-Memory-Fake braucht keine Datei.
- `npm run match` nutzt weiterhin den lokalen Betrieb; ein Server-Flag wählt Fake vs. SQLite und die aktive `MechanicsConfig`.
- Kein Breaking Change: Protokoll bleibt v0; Stufe-1-Agents spielen unverändert.

## 6. Referenzen

- [Konzept Stufe 2](01-konzept-retention.md)
- [Ist-Analyse Stufe 2](02-ist-analyse-retention.md)
- [Anforderungsanalyse Stufe 2](03-anforderungsanalyse-retention.md)
- Projekt-Grundlagen: [Konzept](01-konzept-bota.md), [Spezifikation Stufe 1](04-spezifikation-bota.md), [PROTOCOL.md](PROTOCOL.md)
