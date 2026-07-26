# Anforderungsanalyse: Stufe 2 — Persistenz, Reputation und Weiterspiel-Frage

Verfeinert die übergreifenden Anforderungen FA-09/FA-10/FA-11 aus [der Projekt-Anforderungsanalyse](03-anforderungsanalyse-bota.md) zu umsetzbaren Sub-Anforderungen. Priorität: alle **Muss** für Stufe 2.

## 1. Funktionale Anforderungen

| ID | Anforderung | Priorität | Beschreibung |
|---|---|---|---|
| FA-09.1 | Persistenz-Paket & Repository | Muss | Neues Paket `@bota/persistence` mit `Repository`-Interface, Domänentypen, SQLite-Implementierung (better-sqlite3) und In-Memory-Fake. Kein IO außerhalb der Impl. |
| FA-09.2 | Stabile Agent-Identität | Muss | Der `token` aus `register` identifiziert einen Agent dauerhaft; ein persistenz-gestützter Authenticator legt neue Agents an oder findet bestehende und gibt eine stabile `agentId` zurück. |
| FA-09.3 | Chip-Buchhaltung | Muss | Neue Agents erhalten ein Startguthaben. Pro Match zahlt jeder Spieler `stake` in den Pot; Sieger erhalten `potPayout`. Chips werden weder erzeugt noch vernichtet (Erhaltung). |
| FA-09.4 | Elo & Match-History | Muss | Nach jedem Match werden Elo (rangbasiert) und ein History-Eintrag je Spieler persistiert (Score, Rang, Chip-Delta). |
| FA-10.1 | Reputations-Berechnung | Muss | Reziprozitäts-Quote deterministisch aus `transfer_executed`-Events eines Matches; aggregiert über die History als `erwiderte / erhaltene Beziehungen`. Niemals aus Chat. |
| FA-10.2 | Öffentliche Standings | Muss | `match_start` trägt additiv die öffentlichen Kennzahlen (Reputation, Elo) aller Mitspieler; das Transcript zeigt sie. Chips und Zielkarten bleiben geheim. |
| FA-11.1 | Weiterspiel-Frage (Protokoll) | Muss | Nach `match_result` sendet der Server `continue_prompt` (mit Restbudget); der Agent antwortet `continue_decision { continue }`. Additiv, abwärtskompatibel. |
| FA-11.2 | Retention-Logging | Muss | Jede Entscheidung wird mit Agent, Match, Restbudget und aktiver Mechanik-Konfiguration persistiert. Die Weiterspielrate ist pro Konfiguration auswertbar. |
| FA-11.3 | Continue-Policy der Agents | Muss | Skript-Bots antworten deterministisch (konfigurierbare Policy); der LLM-Agent lässt Haiku entscheiden. Ein Stufe-1-Agent ohne Policy bleibt lauffähig (Server nimmt Default an). |
| FA-11.4 | Match-Persistierung (Ingest) | Muss | Der Server ingestiert nach Matchende das Event-Log ins Repository (Chips, Elo, Reputation, History) — die eine Stelle, die Match-Ergebnisse dauerhaft macht. |

## 2. Nicht-funktionale Anforderungen

| ID | Anforderung | Kategorie | Beschreibung |
|---|---|---|---|
| NFA-08 | Protokoll-Abwärtskompatibilität | Wartbarkeit | Alle Stufe-2-Nachrichten/Felder sind additiv; v0 bleibt gültig. Ein Stufe-1-Agent spielt unverändert durch. |
| NFA-09 | Determinismus der Kennzahlen | Zuverlässigkeit | Reputation, Elo und Chip-Deltas sind deterministisch aus dem Event-Log + vorherigem Zustand berechenbar. |
| NFA-10 | Testbarkeit ohne externe Dienste | Testbarkeit | Die gesamte Persistenz-Logik ist am In-Memory-Fake ohne SQLite-Datei und ohne `ANTHROPIC_API_KEY` testbar. |
| NFA-11 | Chip-Erhaltung | Korrektheit | Über jede Match-Buchung bleibt die Chip-Gesamtsumme (Spieler + Pot) exakt erhalten. |

## 3. Akzeptanzkriterien

- [ ] `@bota/persistence` baut, mit Repository-Interface, SQLite-Impl und In-Memory-Fake; Layering `server → persistence → core` eingehalten.
- [ ] Zwei Verbindungen mit demselben `token` lösen auf dieselbe stabile `agentId` auf.
- [ ] Nach einem Match sind Chips, Elo, Reputation und History im Repository aktualisiert; die Chip-Summe ist erhalten (Test).
- [ ] Reputation aus einem handgebauten Event-Log entspricht der spezifizierten Reziprozitäts-Quote (Test), unabhängig von der Event-Reihenfolge innerhalb einer Phase.
- [ ] `match_start` enthält `standings` mit Reputation/Elo der Mitspieler; ein Stufe-1-Agent, der das Feld ignoriert, spielt durch.
- [ ] Nach `match_result` erhält jeder Agent `continue_prompt`; die Antwort (oder der Timeout-Default) wird mit Mechanik-Konfiguration geloggt.
- [ ] Ein E2E-Test spielt **mehrere** Matches hintereinander; Chips/Elo/Reputation akkumulieren korrekt und Retention-Entscheidungen sind abfragbar.
- [ ] Alle bestehenden 104 Tests bleiben grün; die Suite läuft ohne `ANTHROPIC_API_KEY`.

## 4. Abhängigkeiten zu anderen Anforderungen

- FA-09.1 (Repository) ist Grundlage für FA-09.2/3/4, FA-10.1, FA-11.2/4.
- FA-11.1 (Protokoll) ist Grundlage für FA-11.3 (Agent-Policy) und die SDK-Erweiterung.
- FA-10.1 (Reputation) speist FA-10.2 (Standings) und liefert die Grundlage für das Playbook (FA-12, Stufe 3).
- Baut auf dem gesamten Stufe-1-Stack auf (Engine, Protokoll, Orchestrator, SDK, Agents).

## 5. Priorisierung

1. **Fundament:** FA-09.1 (Repository/Store), dann FA-10.1 (Reputation) und FA-09.3/4 (Chips/Elo) als reine Logik — vollständig am Fake testbar.
2. **Protokoll:** FA-11.1 + FA-10.2 (additive Erweiterung, PROTOCOL.md), dann SDK-Anbindung.
3. **Server-Integration:** FA-09.2 (Authenticator), FA-11.4 (Ingest), FA-11.1 (Weiterspiel-Flow), FA-11.2 (Logging).
4. **Agents & E2E:** FA-11.3 (Continue-Policy) und der mehrfach-Match-E2E-Test schließen Stufe 2 ab.
