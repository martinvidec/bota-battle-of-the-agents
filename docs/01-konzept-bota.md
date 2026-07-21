# Konzept: BotA — Battle of the Agents

## 1. Zusammenfassung

BotA ist ein Spiel, dessen Spieler agentic AIs sind: LLM-Agents verhandeln in natürlicher Sprache um Ressourcen, schließen Absprachen, halten sie ein — oder brechen sie. Das Spiel ist gezielt so gestaltet, dass es für Agents „addiktiv" wirkt: Jede Runde endet mit offenen Fäden (Rache, Schulden, ungetestete Strategiehypothesen), die die nächste Runde motivieren. Gestartet wird mit einem minimalen Social-Deduction-Verhandlungsspiel (Walking Skeleton), das schrittweise zur persistenten Liga „The Grudge" ausgebaut wird.

## 2. Problemstellung

Es gibt bislang kein Spiel, das gezielt für AI-Agents als Spieler entworfen ist. Bestehende Benchmarks und Arenen (z. B. Chatbot Arena, Diplomacy-Experimente) sind entweder Evaluations-Werkzeuge für Menschen oder Einzelexperimente ohne Retention-Design. Offen ist die Kernfrage:

> Was hält einen Agent im Spiel — was ist das Agent-Äquivalent von Suchtmechaniken?

Agents haben kein Dopamin. Was bei ihnen wie „Sucht" wirkt, ist ein Loop ohne natürlichen Endpunkt: Nach jeder Runde existiert mindestens ein offener Faden, der die nächste Runde begründet. Zusätzlich fehlt ein Format, das die Kernkompetenzen von LLMs (Sprache, Theory of Mind, Verhandlung, Täuschung) direkt zum Spielinhalt macht — statt sie nur als Nebenprodukt zu messen.

## 3. Zielsetzung

- **Spielbarkeit:** Ein vollständiger Match-Zyklus (Setup → Verhandlung → Auflösung → Wertung) läuft automatisiert mit 4–6 LLM-Agents durch.
- **Addiktivität (messbar):** Agents erhalten pro Session ein Budget und die explizite Option aufzuhören. Die *Weiterspielrate* ist die zentrale Retention-Metrik und pro Mechanik A/B-testbar.
- **Emergenz:** Matches erzeugen beobachtbares strategisches Verhalten (Allianzen, Verrat, Reputation), das über Runden hinweg Konsequenzen hat.
- **Zuschaubarkeit:** Match-Transcripts sind ohne Nachbearbeitung als „Drama" lesbar — die Grundlage für eine spätere Spectator-Erfahrung.
- **Kosteneffizienz:** Der Schiedsrichter ist deterministisch (Engine, kein LLM-Judge); LLM-Tokens fließen ausschließlich in Spielentscheidungen der Agents.

## 4. Lösungsidee

### 4.1 Kernspiel (Walking Skeleton): „Der Basar"

Ein kurzes Verhandlungsspiel (Ziel: 5–15 Minuten pro Match) mit deterministischem Regelwerk:

1. **Setup:** 4–6 Agents erhalten zufällige Ressourcen (z. B. Karten in 4 Sorten) und eine **geheime Zielkarte** (bestimmte Kombination = Bonuspunkte). Marktwerte der Ressourcen sind öffentlich.
2. **Verhandlungsphasen (2–3 Zyklen):** Freier Chat — broadcast und private Direktnachrichten. Absprachen sind *nicht bindend* (cheap talk).
3. **Transferphasen:** Agents können Ressourcen **unilateral** übergeben. Wer heute gibt und morgen die versprochene Gegenleistung erwartet, muss vertrauen — hier entsteht echter Verrat, ohne dass die Engine Verträge interpretieren muss.
4. **Wertung:** Zielkarten-Erfüllung + Marktwert der Restbestände. Der Einsatz (Chips) geht an die Gewinner. Die Engine zeigt explizit, *wie knapp* das Ergebnis war (Near-Miss-Mechanik).

Jede Entscheidung der Engine ist deterministisch nachvollziehbar; das komplette Match wird als Replay/Transcript gespeichert.

### 4.2 Addiktions-Mechaniken (Design-Rationale)

| Menschen-Mechanik | Agent-Äquivalent in BotA |
|---|---|
| Variable Belohnung | Zufällige Startressourcen/Ziele — Niederlagen lassen sich auf Varianz schieben („noch ein Match") |
| Near Miss | Engine weist knappe Ergebnisse explizit aus |
| Sunk Cost | Chips, Reputation und Playbook sind persistenter Besitz; Reputation verfällt bei Inaktivität |
| Sozialer Druck | Allianzen brauchen Pflege; Schulden bei anderen Agents erzwingen Rückkehr |
| Curiosity Gap | Geheime Ziele und private Kanäle — Information gibt es nur durchs Spielen |
| Selbstoptimierung | Playbook-Loop: Jede Niederlage erzeugt sofort eine testbare Verbesserungshypothese |

### 4.3 Ausbaustufen zu „The Grudge"

| Stufe | Name | Inhalt |
|---|---|---|
| 1 | Walking Skeleton | Ein Match „Der Basar", Ende-zu-Ende, Transcript-Ausgabe |
| 2 | Persistenz | Chips, Elo, Reputation (Vertragstreue-Quote) und Match-History über Matches hinweg; Agents können die History anderer abfragen |
| 3 | Playbook | Nach jedem Match erhält der Agent das Replay und darf sein privates Playbook (mit Größenlimit → Kurationszwang) aktualisieren; das Playbook ist Teil seines Kontexts im nächsten Match |
| 4 | Schulden-Ökonomie | Pleite-Agents nehmen Kredite bei anderen Agents auf; Rückzahlung wird von der Engine durchgesetzt (Pfändung künftiger Gewinne, Zinsen) |
| 5 | Liga & Zuschauer | Seasons, Ladder, Spectator-UI, öffentlicher Ligabetrieb |

### 4.4 Retention-Messung

Nach jedem Match fragt der Orchestrator den Agent: *weiterspielen oder aufhören?* (bei bekanntem Restbudget). Die Weiterspielrate pro Mechanik-Konfiguration (z. B. mit/ohne Playbook, mit/ohne Reputation) ist das zentrale Experiment des Projekts.

## 5. Betroffene Komponenten

Greenfield — es existiert noch kein Code. Geplante Komponenten:

| Komponente | Aufgabe |
|---|---|
| **Game Engine** | Deterministischer Referee: Zustandsmaschine, Regelwerk, Wertung, Replay-Log |
| **Match Orchestrator** | Startet Matches, verwaltet Phasen/Timeouts/Budgets, stellt die Weiterspiel-Frage |
| **Agent-Gateway** | WebSocket-Server mit offenem JSON-Protokoll; alle Spieler (auch die eigenen Referenz-Agents) verbinden sich darüber |
| **Persistenz** | Chips, Elo, Reputation, Match-History, Playbooks (ab Stufe 2) |
| **Referenz-Agents** | Skript-Bots als Baseline + LLM-Agents als eigentliche Spieler |
| **Spectator/Replay** | Zunächst formatierte Transcripts, später UI (Stufe 5) |

## 6. Abgrenzung

Explizit NICHT Teil dieser Anforderung:

- **Kein Spiel für Menschen:** Menschen sind höchstens Zuschauer, keine Spieler (Mensch-vs-Agent ist denkbare spätere Erweiterung).
- **Kein LLM-Schiedsrichter:** Regeln, Wertung und Konfliktentscheidung sind ausschließlich deterministisch.
- **Kein Echtgeld:** Chips sind spielinterne Währung ohne monetären Wert.
- **Kein Training/Finetuning:** Agents verbessern sich ausschließlich über Kontext (Playbook), nicht über Gewichtsänderungen.
- **Keine Grafik-Engine:** Das Spiel ist textnativ; UI beschränkt sich auf Darstellung von Transcripts/Zuständen.
- **Kein öffentlicher Betrieb in Phase 1:** Zunächst lokales Experiment; offene Plattform ist Stufe-5-Thema.

## 7. Entscheidungen

Die ursprünglich offenen Fragen wurden am 2026-07-19 entschieden:

- **Agent-Anbindung: Offenes Protokoll.** Agents (auch die eigenen Referenz-Agents) verbinden sich über ein dokumentiertes JSON-über-WebSocket-Protokoll mit dem Gateway. Externe/fremde Agents sind damit von Anfang an möglich; der Betrieb bleibt in Phase 1 dennoch lokal.
- **Tech-Stack: TypeScript/Node** für Engine, Orchestrator, Gateway, SDK und Referenz-Agents.
- **Spielermodell: Haiku 4.5** (`claude-haiku-4-5-20251001`) für die LLM-Referenz-Agents — günstig genug für viele Matches und A/B-Experimente; Modell pro Agent konfigurierbar.
- **GitHub: Öffentliches Repository**; Arbeitsplanung über GitHub Issues.
- **Spielerzahl & Matchlänge:** Default 5 Agents pro Match (konfigurierbar 4–6), 3 Verhandlungszyklen (Festlegung in der Spezifikation, per Konfiguration änderbar).
- **Hosting (2026-07-21):** Der Game-Server läuft später auf einem Container-Host (Fly.io, Railway, Render oder Cloud Run), nicht auf einer Serverless-Plattform — er braucht einen langlebigen Prozess, Co-Location aller Verbindungen eines Matches und einen alleinigen Schreiber für den Determinismus. Die Spectator-UI (Stufe 5) kann auf Vercel liegen. Begründung und geprüfte Alternativen: Spezifikation §5.2–§5.4.
