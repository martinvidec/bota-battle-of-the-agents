/**
 * Match scoring (FA-01, FA-08).
 *
 * total = goalBonus (if the goal is met) + Σ(remaining cards × market price).
 * The winner takes the pot (players × stake); on a tie the pot is split. The
 * result carries the explicit near-miss: what each player was still `missing`
 * from its goal, and each player's `marginToWinner`.
 *
 * Forfeited players are still scored (informative), but cannot win the pot.
 */
import type { Market, MatchResult, MatchState, PlayerScore, PlayerState, Resources } from './types.js';
import { RESOURCE_TYPES } from './types.js';

/** Score a single player against the market. */
export function scorePlayer(player: PlayerState, market: Market): PlayerScore {
  const marketValue = RESOURCE_TYPES.reduce((sum, type) => sum + player.resources[type] * market[type], 0);

  const missing: Partial<Resources> = {};
  let goalMet = true;
  for (const type of RESOURCE_TYPES) {
    const required = player.goal.requires[type] ?? 0;
    const short = required - player.resources[type];
    if (short > 0) {
      missing[type] = short;
      goalMet = false;
    }
  }

  const goalBonus = goalMet ? player.goal.bonus : 0;
  return { agentId: player.agentId, total: goalBonus + marketValue, goalMet, goalBonus, marketValue, missing };
}

/** Score the whole match: per-player scores, winner(s), near-miss margins and pot payout. */
export function scoreMatch(state: MatchState): MatchResult {
  if (!state.market || !state.config) throw new Error('cannot score a match that has not been created');
  const market = state.market;
  const stake = state.config.stake;

  const scores = state.players.map((p) => scorePlayer(p, market));

  const eligible = state.players.filter((p) => !p.forfeited).map((p) => p.agentId);
  const eligibleScores = scores.filter((s) => eligible.includes(s.agentId));
  const topTotal = eligibleScores.reduce((max, s) => Math.max(max, s.total), Number.NEGATIVE_INFINITY);
  const winner = eligibleScores.filter((s) => s.total === topTotal).map((s) => s.agentId);

  const marginToWinner: Record<string, number> = {};
  for (const s of scores) marginToWinner[s.agentId] = topTotal - s.total;

  const potPayout = splitPot(state.players.length * stake, winner);

  return { scores, winner, marginToWinner, potPayout };
}

/**
 * Split `pot` chips equally among winners; distribute any integer remainder one
 * chip at a time to the first winners so the total is exactly conserved.
 */
function splitPot(pot: number, winners: string[]): Record<string, number> {
  const payout: Record<string, number> = {};
  if (winners.length === 0) return payout;
  const base = Math.floor(pot / winners.length);
  let remainder = pot - base * winners.length;
  for (const id of winners) {
    payout[id] = base + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder--;
  }
  return payout;
}
