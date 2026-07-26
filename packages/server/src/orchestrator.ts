/**
 * Match orchestrator (FA-03, FA-07, NFA-03, NFA-05, NFA-06).
 *
 * Drives one match from setup to result: deals hands, runs `cycles` of a chat
 * phase then a transfer phase, applies and logs every event, distributes
 * messages under the visibility rules, and finally scores and announces the
 * result.
 *
 * Design:
 *  - Every state change goes through `emit`, which folds the event into state
 *    via core's `applyEvent` AND writes it to the sink. State and log are thus
 *    the same derivation — the log alone replays the match (NFA-05).
 *  - Phases are bounded by a deadline (NFA-06). Actions are accepted only while
 *    the phase is open; anything later is discarded. Standard timers/Date are
 *    used so tests can drive time with fake timers.
 *  - Robustness (NFA-03): a disconnected player is forfeited; a connected but
 *    idle player is passed. Both are recorded as `agent_defaulted`, and the
 *    match always completes and scores.
 */
import {
  applyEvent,
  emptyState,
  proposeChat,
  proposeTransfer,
  scoreMatch,
  setupEvents,
  setupMatch,
  type ClientMessage,
  type ErrorCode,
  type MatchConfig,
  type MatchEvent,
  type MatchPhase,
  type MatchResult,
  type MatchState,
  type Resources,
} from '@bota/core';
import type { EventSink } from './eventlog.js';
import type { ServerMessageDraft, Session } from './session.js';

/** The orchestrator's view of a player: how to reach it and whether it is still connected. */
export interface MatchParticipant {
  readonly agentId: string;
  readonly connected: boolean;
  send(message: ServerMessageDraft): void;
}

type ActionPhase = 'chat' | 'transfer';

export class Orchestrator {
  private state: MatchState = emptyState();
  private readonly byId: Map<string, MatchParticipant>;

  private phaseOpen = false;
  private currentPhase: ActionPhase | null = null;
  private actedThisPhase = new Set<string>();
  private endResolve: (() => void) | null = null;
  private cancelTimer: (() => void) | null = null;

  constructor(
    private readonly matchId: string,
    private readonly participants: MatchParticipant[],
    private readonly config: MatchConfig,
    private readonly sink: EventSink,
  ) {
    this.byId = new Map(participants.map((p) => [p.agentId, p]));
  }

  /** Run the full lifecycle and resolve with the final result. */
  async run(): Promise<MatchResult> {
    const setup = setupMatch(this.config, this.participants.map((p) => p.agentId));
    for (const event of setupEvents(setup)) this.emit(event);
    this.sendMatchStart();

    for (let cycle = 1; cycle <= this.config.cycles; cycle++) {
      await this.runPhase('chat', cycle);
      await this.runPhase('transfer', cycle);
    }

    const result = scoreMatch(this.state);
    this.emit({ type: 'match_finished', result });
    this.broadcast({ type: 'match_result', payload: { matchId: this.matchId, result } });
    await this.sink.close();
    return result;
  }

  /** Handle a chat/transfer from a participant. Called by the gateway's `onAction`. */
  submitAction(agentId: string, message: ClientMessage): void {
    if (message.type !== 'chat' && message.type !== 'transfer') return;
    if (!this.phaseOpen) return; // discarded: after deadline or between phases
    const participant = this.byId.get(agentId);
    if (!participant || !participant.connected) return;

    if (message.type !== this.currentPhase) {
      participant.send({ type: 'error', payload: { code: 'BAD_PHASE', message: `not in ${message.type} phase`, seq: message.seq } });
      return;
    }

    const event: MatchEvent =
      message.type === 'chat'
        ? proposeChat(this.state, agentId, message.payload.to, message.payload.text)
        : proposeTransfer(this.state, agentId, message.payload.to, message.payload.resources);

    if (event.type === 'action_rejected') {
      this.emit(event);
      participant.send({ type: 'error', payload: { code: codeForReason(event.reason), message: event.reason, seq: message.seq } });
      return;
    }

    this.emit(event);
    this.actedThisPhase.add(agentId);
    if (event.type === 'chat_sent') this.distributeChat(event.from, event.to, event.text);
    else if (event.type === 'transfer_executed') this.distributeTransfer(event.from, event.to, event.resources);
  }

  private runPhase(phase: ActionPhase, cycle: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const ms = phase === 'chat' ? this.config.chatDeadlineMs : this.config.transferDeadlineMs;
      const deadline = new Date(Date.now() + ms).toISOString();
      this.emit({ type: 'phase_started', phase, cycle, deadline });

      this.currentPhase = phase;
      this.actedThisPhase = new Set();
      this.phaseOpen = true;
      this.endResolve = resolve;

      this.broadcast({ type: 'phase_start', payload: { matchId: this.matchId, phase, cycle, deadline } });

      const handle = setTimeout(() => this.endPhase(phase, cycle), ms);
      this.cancelTimer = () => clearTimeout(handle);
    });
  }

  private endPhase(phase: ActionPhase, cycle: number): void {
    if (!this.phaseOpen) return;
    this.phaseOpen = false;
    this.currentPhase = null;
    this.cancelTimer?.();
    this.cancelTimer = null;

    // Default anyone who did not act: disconnect → forfeit, otherwise pass.
    for (const p of this.participants) {
      const forfeited = this.state.players.find((x) => x.agentId === p.agentId)?.forfeited;
      if (!p.connected) {
        if (!forfeited) this.emit({ type: 'agent_defaulted', agentId: p.agentId, phase, cause: 'disconnect' });
      } else if (!this.actedThisPhase.has(p.agentId)) {
        this.emit({ type: 'agent_defaulted', agentId: p.agentId, phase, cause: 'timeout' });
      }
    }

    this.broadcast({ type: 'phase_end', payload: { matchId: this.matchId, phase, cycle } });

    const resolve = this.endResolve;
    this.endResolve = null;
    resolve?.();
  }

  private sendMatchStart(): void {
    const { seed: _seed, ...publicConfig } = this.config;
    const players = this.participants.map((p) => p.agentId);
    for (const p of this.participants) {
      if (!p.connected) continue;
      const player = this.state.players.find((x) => x.agentId === p.agentId)!;
      p.send({
        type: 'match_start',
        payload: {
          matchId: this.matchId,
          you: p.agentId,
          players,
          market: this.state.market!,
          resources: { ...player.resources },
          goal: player.goal,
          config: publicConfig,
        },
      });
    }
  }

  private distributeChat(from: string, to: string, text: string): void {
    const scope = to === 'all' ? 'broadcast' : 'dm';
    const recipients =
      scope === 'broadcast' ? this.participants : this.participants.filter((p) => p.agentId === from || p.agentId === to);
    for (const p of recipients) {
      if (p.connected) p.send({ type: 'chat_received', payload: { matchId: this.matchId, from, scope, text } });
    }
  }

  private distributeTransfer(from: string, to: string, resources: Partial<Resources>): void {
    const fromParticipant = this.byId.get(from);
    const toParticipant = this.byId.get(to);
    const fromResources = this.state.players.find((p) => p.agentId === from)?.resources;
    const toResources = this.state.players.find((p) => p.agentId === to)?.resources;

    if (fromParticipant?.connected && fromResources) {
      fromParticipant.send({ type: 'state_update', payload: { matchId: this.matchId, resources: { ...fromResources }, transfersIn: [] } });
    }
    if (toParticipant?.connected && toResources) {
      toParticipant.send({
        type: 'state_update',
        payload: { matchId: this.matchId, resources: { ...toResources }, transfersIn: [{ from, resources }] },
      });
    }
  }

  private broadcast(message: ServerMessageDraft): void {
    for (const p of this.participants) if (p.connected) p.send(message);
  }

  private emit(event: MatchEvent): void {
    this.state = applyEvent(this.state, event);
    this.sink.write(event);
  }
}

function codeForReason(reason: string): ErrorCode {
  if (reason.includes('phase')) return 'BAD_PHASE';
  if (reason.includes('limit')) return 'LIMIT_EXCEEDED';
  return 'INVALID_ACTION';
}

/** Convenience: construct and run a match in one call. */
export function runMatch(
  matchId: string,
  participants: MatchParticipant[],
  config: MatchConfig,
  sink: EventSink,
): Promise<MatchResult> {
  return new Orchestrator(matchId, participants, config, sink).run();
}

/** The phase names the orchestrator drives, for callers that need them. */
export const ACTION_PHASES: readonly MatchPhase[] = ['chat', 'transfer'];

/** Adapt a registered {@link Session} into a {@link MatchParticipant}. */
export function sessionParticipant(session: Session): MatchParticipant {
  return {
    agentId: session.agentId ?? session.connectionId,
    get connected(): boolean {
      return session.status !== 'closed';
    },
    send: (message) => session.send(message),
  };
}
