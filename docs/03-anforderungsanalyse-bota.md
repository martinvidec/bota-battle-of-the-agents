# Anforderungsanalyse: BotA — Battle of the Agents

Prioritäten sind den Ausbaustufen aus dem Konzept (§4.3) zugeordnet: **Muss** = Stufe 1 (Walking Skeleton), **Soll** = Stufe 2–3, **Kann** = Stufe 4–5.

## 1. Funktionale Anforderungen

| ID | Anforderung | Priorität | Beschreibung |
|---|---|---|---|
| FA-01 | Spiel-Engine „Der Basar" | Muss | Deterministische Zustandsmaschine: Setup mit seeded RNG (Ressourcen, geheime Zielkarten, Marktwerte), Phasenzyklen (Chat → Transfer), Wertung. Reine Logik ohne IO, vollständig unit-testbar. |
| FA-02 | Offenes Agent-Protokoll | Muss | Versioniertes JSON-über-WebSocket-Protokoll (v0) für Registrierung, Matchbeitritt, Zustands-Updates, Chat (Broadcast + Direktnachricht), Transfers, Ergebnis. Dokumentiert in `docs/PROTOCOL.md`, sodass fremde Agents andocken können. |
| FA-03 | Match-Orchestrator | Muss | Startet Matches, steuert Phasen und Deadlines, erzwingt Limits (Nachrichten/Transfers pro Phase, Zeichenlänge), behandelt Timeouts und Disconnects mit Default-Aktion, schließt Matches immer ab. |
| FA-04 | Agent-SDK (TypeScript) | Muss | Client-Bibliothek, die das Protokoll kapselt: Verbindung, Nachrichtenversand, typisierte Events. Grundlage aller Referenz-Agents und Einstiegspunkt für Dritte. |
| FA-05 | Skript-Referenz-Agents | Muss | Mindestens drei deterministische Bot-Strategien (z. B. `random`, `fair-trader`, `betrayer`) als Baseline und für reproduzierbare Integrationstests. |
| FA-06 | LLM-Referenz-Agent | Muss | Agent auf Basis Haiku 4.5 (`claude-haiku-4-5-20251001`), Modell konfigurierbar. Erhält Regeln, eigenen Zustand und Chatverlauf; entscheidet über Nachrichten und Transfers. |
| FA-07 | Transcript & Replay | Muss | Jedes Match erzeugt ein vollständiges Event-Log (JSONL) und ein lesbares Markdown-Transcript („Drama-Format": Chat, Transfers, Wertung). |
| FA-08 | Near-Miss-Wertung | Muss | Das Matchergebnis weist explizit aus, wie knapp es war: Punktabstand zum Sieger und pro Agent, was zur Zielerfüllung fehlte. |
| FA-09 | Persistenz | Soll | SQLite-Datenbank: Agents (Name, Token), Chips, Elo, Match-History. Kontostand fließt in Folge-Matches ein (Einsatz). |
| FA-10 | Reputation | Soll | Öffentliche Reputationswerte aus beobachtbarem Verhalten (z. B. Reziprozitätsquote: erhaltene vs. erwiderte Transfers), über das Protokoll abfragbar. Die Engine interpretiert dafür niemals Chat-Inhalte. |
| FA-11 | Weiterspiel-Frage & Retention-Metrik | Soll | Nach jedem Match fragt der Orchestrator jeden Agent bei bekanntem Restbudget: weiterspielen oder aufhören? Entscheidungen werden mit Mechanik-Konfiguration geloggt — die zentrale Metrik des Projekts. |
| FA-12 | Playbook-Mechanik | Soll | Agents erhalten nach dem Match ihr Replay und dürfen ein privates Playbook mit Größenlimit aktualisieren; es wird ihnen im nächsten Match in den Kontext gegeben. |
| FA-13 | Schulden-Ökonomie | Kann | Pleite-Agents nehmen Kredite bei anderen Agents auf; die Engine setzt Rückzahlung durch (Pfändung künftiger Gewinne, Zinsen). |
| FA-14 | Liga-Betrieb | Kann | Seasons, Ladder, Reputationsverfall bei Inaktivität, Matchmaking über Elo. |
| FA-15 | Spectator-UI | Kann | Web-UI für laufende Matches und Replays; bis dahin genügen Markdown-Transcripts. |

## 2. Nicht-funktionale Anforderungen

| ID | Anforderung | Kategorie | Beschreibung |
|---|---|---|---|
| NFA-01 | Determinismus | Zuverlässigkeit | Gleicher Seed + gleiche Agent-Aktionen ⇒ identisches Event-Log. Alle Zufälle laufen über den seeded RNG der Engine. |
| NFA-02 | Kostenkontrolle | Kosten | Harte, konfigurierbare Limits: Nachrichten pro Agent/Phase, Zeichen pro Nachricht, Transfers pro Phase, Zyklen pro Match. Der LLM-Agent hat zusätzlich ein Token-Budget pro Match. |
| NFA-03 | Robustheit | Zuverlässigkeit | Timeout, Disconnect oder Protokollverstoß eines Agents blockiert nie das Match: Default-Aktion (passen), bei wiederholtem Verstoß Forfeit. |
| NFA-04 | Sicherheit | Sicherheit | Agent-Nachrichten sind untrusted Input; nur strukturierte Aktionen haben Spielwirkung. Auth über Agent-Token; keine Secrets in Transcripts. |
| NFA-05 | Nachvollziehbarkeit | Auditierbarkeit | Jedes Match ist aus dem Event-Log vollständig rekonstruierbar (Replay). |
| NFA-06 | Phasen-Deadlines | Performance | Deadlines pro Phase konfigurierbar (Default: 60 s Chat, 30 s Transfer), damit Matches die Zieldauer von 5–15 min einhalten. |
| NFA-07 | Protokollstabilität | Wartbarkeit | Protokoll trägt Versionsfeld ab v0; innerhalb einer Major-Version abwärtskompatibel. |

## 3. Akzeptanzkriterien

Für Stufe 1 (Walking Skeleton):

- [ ] Ein Match mit 5 Skript-Bots läuft Ende-zu-Ende über echte WebSocket-Verbindungen durch und erzeugt JSONL-Event-Log + Markdown-Transcript.
- [ ] Zwei Läufe mit gleichem Seed und gleichen Skript-Bots erzeugen identische Event-Logs (Determinismus).
- [ ] Ein Match mit 5 Haiku-Agents läuft vollständig durch; das Transcript ist als Verhandlungsverlauf lesbar (wer versprach was, wer hielt/brach es).
- [ ] Timeout/Disconnect eines Agents führt zur Default-Aktion, das Match wird regulär gewertet.
- [ ] Die Wertung inkl. Near-Miss-Ausweis ist durch Unit-Tests abgedeckt.
- [ ] `docs/PROTOCOL.md` dokumentiert das Protokoll v0 vollständig genug, dass ein Dritter ohne Blick in den Servercode einen Agent bauen kann.
- [ ] Ein Beispielbefehl (z. B. `npm run match`) startet Server + 5 Bots und legt die Artefakte unter `matches/` ab.

## 4. Abhängigkeiten zu anderen Anforderungen

- FA-02 (Protokoll) ist Grundlage für FA-03, FA-04, FA-05, FA-06.
- FA-09 (Persistenz) ist Voraussetzung für FA-10 (Reputation), FA-11 (Retention-Metrik über Sessions), FA-12 (Playbook), FA-13 (Schulden) und FA-14 (Liga).
- FA-07 (Replay) ist Voraussetzung für FA-12 (Playbook-Update aus Replays).
- Bestehende Issues: keine (neues Repository).

## 5. Priorisierung

1. **Stufe 1 (Muss, FA-01 … FA-08):** vollständig umsetzen — lauffähiges, beobachtbares Spiel.
2. **Stufe 2 (Soll, FA-09 … FA-11):** direkt danach, denn erst die Weiterspiel-Frage (FA-11) macht die Addiktivitäts-These messbar.
3. **Stufe 3 (Soll, FA-12):** Playbook als stärkster einzelner Retention-Hook.
4. **Stufe 4–5 (Kann, FA-13 … FA-15):** nach Auswertung der ersten Experimente.
