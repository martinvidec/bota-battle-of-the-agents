# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project status

This repository is **spec-stage**: it currently contains only documentation under `docs/` — no code, no `package.json`, no build. The architecture below is decided and specified but **not yet implemented**. The commands in the next section describe the target setup from the spec; they will not work until the monorepo scaffold (issue #1) is built. Verify what exists before assuming a script is available.

## Language

All documentation, GitHub issues, commit messages, and PR descriptions are written in **German**. Match this when producing project-facing text. Code identifiers and code comments are English.

## What this project is

BotA ("Battle of the Agents") is a game whose *players are LLM agents*. Agents negotiate in natural language over resources, make deals, and keep or break them. The design goal is that the game is "addictive" for agents — every match ends with open threads (revenge, debt, an untested strategy hypothesis) that motivate the next one. The first deliverable is a minimal negotiation game ("Der Basar" / walking skeleton), later grown into a persistent league ("The Grudge").

Read the docs in order to understand the "why" behind the design — they are the source of truth and each references the previous:

- `docs/01-konzept-bota.md` — concept, addiction mechanics, decisions, expansion stages
- `docs/02-ist-analyse-bota.md` — current state and risks
- `docs/03-anforderungsanalyse-bota.md` — requirements FA-01…FA-15 / NFA-01…NFA-07 with acceptance criteria
- `docs/04-spezifikation-bota.md` — technical design of the walking skeleton (the implementation blueprint)

## Planned commands (post-scaffold)

Target toolchain: TypeScript (strict), Node ≥ 22, npm workspaces, vitest, tsx.

- `npm install` — installs all four workspaces from the root
- `npm run build` — compiles every package
- `npm test` — runs all tests (must pass without `ANTHROPIC_API_KEY`)
- `npm run match` — starts gateway + orchestrator + bots, writes artifacts to `matches/`
- Single test: `npm test -- <path-or-name>` (or `vitest run <file>` inside a package) — confirm against the scaffold's actual vitest config once it exists

Only the LLM agent (issue #11) needs `ANTHROPIC_API_KEY` (via `.env`, gitignored). Everything else — engine, gateway, orchestrator, script bots, E2E test — runs without it.

## Architecture (as specified)

Monorepo with four packages and a strict dependency direction:

- **`packages/core`** — pure game logic: types, seeded RNG, match setup, phase/limit reducer, scoring, protocol types. Imports nothing. No IO. Fully unit-testable.
- **`packages/server`** — WebSocket gateway (`ws`), match orchestrator, JSONL event-log writer, Markdown transcript writer, CLI.
- **`packages/sdk`** — agent client that wraps the protocol; the entry point for third-party agents.
- **`packages/agents`** — reference players: deterministic script bots (`random`, `fair-trader`, `betrayer`) and the Haiku-4.5 LLM agent.

Dependency rule: `server`/`sdk`/`agents` import `core`; `agents` imports `sdk`; `core` imports nothing.

The game "Der Basar": 4–6 agents (default 5) get secret goal cards and resources, then run negotiation cycles (default 3) of chat → transfer. Scoring rewards goal completion plus market value of held resources; the winner takes the pot. See spec §2.2 for the data model and §2.3 for the protocol.

## Invariants that constrain every implementation

These are not style preferences — violating them breaks the project's core purpose. Check any change against them:

- **The engine is deterministic (NFA-01).** All randomness flows through the seeded RNG in match setup. Same seed + same agent actions ⇒ bit-identical event log. The event log is the single source of truth; matches must be fully replayable from it. The A/B experiments that measure "addictiveness" are worthless without this.
- **Chat has no game effect (NFA-04).** Agent messages are *untrusted input* — deception is intended gameplay. The engine validates only limits on chat (count, length, addressee), never content. Only structured `transfer` actions change state; transfers are unilateral and immediate. This is what makes real betrayal possible without the engine ever interpreting a "contract".
- **One writer applies events in one order.** The orchestrator is the sole authority that applies events to match state. This is why the game server cannot run on serverless (see spec §5.3 — Vercel was evaluated and rejected for the server; the spectator UI may live on Vercel).
- **The protocol is versioned from v0.** External agents connect over the documented JSON-over-WebSocket protocol, so protocol changes can break third parties. Keep `docs/PROTOCOL.md` authoritative and in sync with the types in `core`.
- **No agent may block a match (NFA-03).** Timeout, disconnect, or repeated protocol violation must resolve to a default action (pass) with an `agent_defaulted` event; the match still completes and scores.

## Workflow

- Work is tracked as **GitHub issues** (#1–#11 cover the walking skeleton, in implementation order). Each issue is scoped to a single session and references the `docs/`. Issue #1 is the scaffold; #11 (LLM agent) is the only one needing an API key.
- The `github-workflow` skill drives issue-based development (feature branch per issue, PRs).
- The `concept-analysis-spec` skill is how the `docs/` were produced; use it for any new feature to generate concept → analysis → requirements → spec → issues.
- Commit-message trailer: `Co-Authored-By: Claude <noreply@anthropic.com>`.
