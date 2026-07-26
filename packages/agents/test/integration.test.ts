import { afterEach, describe, expect, it } from 'vitest';
import { makeConfig, type MatchResult } from '@bota/core';
import { AgentClient } from '@bota/sdk';
import { MemoryEventSink, Orchestrator, sessionParticipant, startGateway, type Gateway, type Session } from '@bota/server';
import { createBot, type BotStrategy } from '../src/index';

// The full SDK ↔ gateway ↔ orchestrator path needs the server, taken as a
// test-only devDependency; @bota/agents/src never imports it (layering intact).

let gateway: Gateway | null = null;
const clients: AgentClient[] = [];

afterEach(async () => {
  for (const c of clients) c.close();
  clients.length = 0;
  if (gateway) {
    await gateway.close();
    gateway = null;
  }
});

/** Start a gateway wired to an orchestrator; resolve the sink and the finished result. */
async function hostMatch(strategies: BotStrategy[]) {
  const sink = new MemoryEventSink();
  const config = makeConfig(2024, { players: strategies.length, cycles: 2, chatDeadlineMs: 150, transferDeadlineMs: 150 });
  const orchestratorFor = new Map<Session, Orchestrator>();

  let resolveResult!: (result: MatchResult) => void;
  const finished = new Promise<MatchResult>((resolve) => (resolveResult = resolve));

  gateway = await startGateway({
    port: 0,
    playersPerMatch: strategies.length,
    onMatchReady: (sessions) => {
      const orchestrator = new Orchestrator('it', sessions.map(sessionParticipant), config, sink);
      for (const session of sessions) orchestratorFor.set(session, orchestrator);
      void orchestrator.run().then(resolveResult);
    },
    onAction: (session, message) => {
      const orchestrator = orchestratorFor.get(session);
      if (orchestrator && session.agentId) orchestrator.submitAction(session.agentId, message);
    },
  });

  const url = `ws://127.0.0.1:${gateway.port}`;
  strategies.forEach((strategy, i) => {
    const client = new AgentClient({ url, name: `${strategy}-${i}`, token: 't' });
    createBot(strategy, client, { seed: i + 1 });
    clients.push(client);
  });
  await Promise.all(clients.map((c) => c.join()));

  return { sink, result: await finished };
}

describe('script bots — full match over the real gateway', () => {
  it('all three strategies connect via the SDK and play a match to completion', async () => {
    const { result } = await hostMatch(['random', 'fair-trader', 'betrayer', 'random']);
    expect(result.scores).toHaveLength(4);
    expect(result.winner.length).toBeGreaterThanOrEqual(1);
  }, 20_000);

  it('produces no rejected actions (bots never violate limits)', async () => {
    const { sink } = await hostMatch(['random', 'fair-trader', 'betrayer', 'random']);
    const rejected = sink.events.filter((e) => e.type === 'action_rejected');
    expect(rejected).toEqual([]);
  }, 20_000);
});
