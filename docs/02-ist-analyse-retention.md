# Ist-Analyse: Stufe 2 — Persistenz, Reputation und Weiterspiel-Frage

## 1. Aktueller Zustand

Der Walking Skeleton (Stufe 1) ist vollständig und getestet (104 Tests, CI grün). Ein Match läuft Ende-zu-Ende: Gateway → Orchestrator → Engine → Wertung → Transcript. **Es gibt jedoch keinerlei Zustand über ein Match hinaus** — jedes Match beginnt bei null, es gibt keine Datenbank, keine stabile Agent-Identität, keine Kennzahlen über Matches hinweg. Genau hier setzt Stufe 2 an.

## 2. Relevante Dateien und Komponenten

| Datei/Komponente | Beschreibung | Relevanz für Stufe 2 |
|---|---|---|
| `packages/server/src/gateway.ts` | WebSocket-Gateway; `authenticate` ist als `GatewayOptions.authenticate` injizierbar; Default vergibt flüchtige `name#counter`-IDs | Persistenz-gestützter Authenticator wird hier eingehängt — **keine Gateway-Änderung nötig** |
| `packages/server/src/orchestrator.ts` | Match-Lifecycle bis `match_result`; `emit()` schreibt jedes Event; kennt `MatchResult` (inkl. `potPayout`) | Nach Matchende: Ingest ins Repository + Weiterspiel-Frage-Flow |
| `packages/server/src/eventlog.ts` | `EventSink` (JSONL + Memory); jedes `MatchEvent` landet hier | Quelle für die deterministische Reputations-Berechnung |
| `packages/core/src/protocol.ts` | Wire-Protokoll v0; `Envelope`, alle Nachrichtentypen, `PublicMatchConfig` | Additive Erweiterung: `continue_prompt`/`continue_decision`, `standings` in `match_start` |
| `packages/core/src/scoring.ts` | `scoreMatch` liefert `potPayout` je Sieger | Chip-Buchhaltung baut darauf auf |
| `packages/core/src/match.ts` | `applyEvent`, `MatchEvent`-Typen | `transfer_executed`-Events sind die Basis der Reputation |
| `packages/sdk/src/client.ts` | `AgentClient`; typisierte Events, getrackter Zustand | Neues `continue_prompt`-Event + Antwort-API; Standings aus `match_start` |
| `packages/agents/src/bots/base.ts` | `ScriptBot`; SDK-Wiring, self-limiting Helfer | Continue-Policy-Hook für Skript-Bots |
| `packages/agents/src/llm/agent.ts` | `LlmAgent`; Haiku-gestützte Entscheidungen | Haiku entscheidet über Weiterspielen (macht die Retention-Metrik für LLMs real) |
| `docs/PROTOCOL.md` | Autoritative Protokoll-Doku | Muss um die neuen Nachrichten ergänzt werden |

## 3. Bestehende Abhängigkeiten

- **Toolchain:** TypeScript strict, npm workspaces, vitest, tsx, Node ≥ 22 (Stufe 1).
- **Neu (noch nicht installiert):** `better-sqlite3` (+ Typen) für die SQLite-Persistenz.
- **Abhängigkeitsrichtung (Stufe 1):** `server`/`sdk`/`agents` → `core`; `agents` → `sdk`. Stufe 2 fügt hinzu: `server` → `persistence` → `core`.

## 4. Bekannte Einschränkungen

- **Protokoll-Stabilität (NFA-07):** Fremde Agents dürfen sich auf v0 verlassen. Stufe-2-Nachrichten müssen **additiv** sein (optionale Felder, neue `type`-Werte), niemals bestehende Verträge brechen.
- **Determinismus (NFA-01):** Reputation und alle abgeleiteten Kennzahlen müssen deterministisch aus dem Event-Log berechenbar sein — sonst sind A/B-Experimente wertlos.
- **Kern-Invariante:** Reputation darf ausschließlich aus strukturierten Aktionen (`transfer_executed`) entstehen, niemals aus Chat-Inhalten.
- **Lokaler, key-freier Testbetrieb:** Die gesamte Persistenz-Logik muss ohne laufende externe Dienste und ohne `ANTHROPIC_API_KEY` testbar bleiben (In-Memory-Fake-Repository).
- **native Module:** `better-sqlite3` ist ein natives Modul; die CI muss es bauen können (Node ≥ 22, Prebuilds vorhanden).

## 5. Risiken bei Änderung

- **Identitätswechsel:** Der Wechsel von flüchtigen zu stabilen IDs betrifft jeden Ort, der `agentId` als kurzlebig annimmt. Gegenmaßnahme: Der Authenticator bleibt der einzige Ort, der IDs vergibt; alles andere behandelt `agentId` weiterhin als opaken String.
- **Protokoll-Regression:** Ein unabsichtlich nicht-optionales neues Feld bräche Stufe-1-Agents. Gegenmaßnahme: Additivität per Test absichern (ein Stufe-1-Skript-Bot ohne Continue-Policy muss weiterhin ein Match durchspielen).
- **Reputations-Fehldefinition:** Eine order- oder timing-abhängige Reputationsformel wäre nicht-deterministisch. Gegenmaßnahme: Definition rein über Beziehungen (wer gab wem, wer gab zurück), unabhängig von der Reihenfolge; per Test gegen ein handgebautes Event-Log verifiziert.
- **native-Modul-Bruch in CI:** better-sqlite3-Buildfehler. Gegenmaßnahme: Repository-Interface, sodass die Tests am In-Memory-Fake laufen; die SQLite-Impl wird separat, aber ebenfalls getestet.
- **Chip-Erhaltung:** Fehlerhafte Buchhaltung könnte Chips erzeugen/vernichten. Gegenmaßnahme: Die Wertung erhält den Pot bereits exakt (Stufe-1-Test); die Persistenz bucht nur die vorhandenen Deltas.
