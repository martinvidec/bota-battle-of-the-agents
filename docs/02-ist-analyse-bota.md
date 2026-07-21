# Ist-Analyse: BotA — Battle of the Agents

## 1. Aktueller Zustand

Greenfield-Projekt. Das Verzeichnis `bota-battle-of-the-agents` enthält keinerlei Code; einzige Vorarbeit ist das Konzeptdokument. Es existiert noch kein Git-Repository (Initialisierung und öffentliches GitHub-Repo sind beschlossen, siehe Konzept §7). Alle Komponenten — Engine, Orchestrator, Gateway, SDK, Referenz-Agents, Persistenz — entstehen neu.

## 2. Relevante Dateien und Komponenten

| Datei/Komponente | Beschreibung | Relevanz |
|---|---|---|
| `docs/01-konzept-bota.md` | Konzeptdokument inkl. getroffener Entscheidungen | Grundlage aller weiteren Dokumente |
| *(sonst leer)* | — | — |

## 3. Bestehende Abhängigkeiten

**Entwicklungsumgebung (vorhanden und geprüft):**

- macOS (Darwin 23.3.0), Node.js v25.8.2, npm 11.11.1
- git 2.39.3; GitHub CLI 2.83.1, authentifiziert als `martinvidec`

**Geplante externe Abhängigkeiten (noch nicht installiert):**

- `typescript`, `tsx`, `vitest` — Toolchain
- `ws` — WebSocket-Server/-Client für das offene Agent-Protokoll
- `@anthropic-ai/sdk` — LLM-Referenz-Agents (Haiku 4.5)
- `better-sqlite3` — Persistenz (ab Ausbaustufe 2)
- Claude API als externer Service; erfordert `ANTHROPIC_API_KEY` in der Umgebung

**Interne Abhängigkeiten:** keine (kein Bestandscode).

## 4. Bekannte Einschränkungen

- **API-Kosten und Rate Limits:** Jede Verhandlungsphase kostet pro LLM-Agent Tokens. Ohne harte Nachrichten- und Rundenlimits können Matchkosten unkontrolliert wachsen.
- **Kein CI/CD vorhanden:** Muss bei Bedarf mit aufgebaut werden.
- **Lokaler Betrieb:** Phase 1 läuft ausschließlich lokal (Gateway auf localhost); es gibt keine Infrastruktur für öffentliches Hosting.
- **Kein Serverless-Hosting für den Game-Server:** Der Orchestrator ist ein langlebiger, zustandsbehafteter Prozess, der alle Verbindungen eines Matches bedienen und als alleiniger Schreiber Events anwenden muss. Serverless-Plattformen (geprüft: Vercel, Stand 2026-07-21) garantieren weder Laufzeit noch Co-Location der Verbindungen und erfordern externen State — siehe Spezifikation §5.2/§5.3. Als Zielplattform kommt daher ein Container-Host in Frage (Fly.io, Railway, Render, Cloud Run).
- **Node-Version:** Sehr aktuelle Node-Version (v25) lokal; als Untergrenze wird Node ≥ 22 (LTS) angenommen, um das Projekt für Dritte nutzbar zu halten.

## 5. Risiken bei Änderung

Regressionsrisiken bestehen mangels Bestandscode nicht. Die relevanten Risiken sind konzeptioneller Art und prägen das Design:

- **Kostenexplosion:** Freier Chat zwischen 5+ LLM-Agents über mehrere Zyklen multipliziert Tokens. Gegenmaßnahme: harte Limits (Nachrichten pro Phase, Zeichenlänge, Phasen-Deadlines) als Engine-Regeln, nicht als Konvention.
- **Prompt-Injection zwischen Agents:** Chat-Nachrichten anderer Agents sind untrusted Input — Täuschung ist sogar Spielinhalt. Die Engine darf Chat-Inhalte niemals interpretieren; nur strukturierte Aktionen (Transfers) haben Spielwirkung.
- **Nichtdeterminismus:** Ohne seeded RNG und vollständiges Event-Log sind Matches nicht reproduzierbar und A/B-Experimente wertlos.
- **Protokoll-Lock-in:** Da externe Agents andocken sollen, ist das WebSocket-Protokoll ab v0 zu versionieren; spätere Breaking Changes würden fremde Agents brechen.
- **Blockierende Agents:** Ein abgestürzter oder hängender (externer) Agent darf ein Match nicht aufhalten — Timeouts mit Default-Aktion sind Pflicht ab dem Walking Skeleton.
