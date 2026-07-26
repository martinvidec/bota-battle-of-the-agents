/**
 * Shared machinery for the deterministic script bots (FA-05).
 *
 * `ScriptBot` attaches to an {@link AgentClient} and turns protocol events into
 * strategy hooks. It guarantees two things every strategy relies on:
 *
 *  - **Determinism:** all randomness comes from a seeded RNG (core's mulberry32),
 *    never the wall clock or Math.random — so the same seed and the same
 *    observations produce the same play.
 *  - **No rejected actions:** the `say`/`give` helpers respect the per-phase
 *    message/transfer limits, the chat length limit, and the bot's own holdings
 *    (tracked locally so several transfers in one phase stay solvent).
 */
import {
  emptyResources,
  mulberry32,
  RESOURCE_TYPES,
  type ChatReceivedPayload,
  type PhaseStartPayload,
  type Resources,
  type Rng,
  type StateUpdatePayload,
} from '@bota/core';
import type { AgentClient } from '@bota/sdk';

export interface BotOptions {
  seed?: number;
}

export abstract class ScriptBot {
  protected readonly rng: Rng;
  /** Local working copy of own holdings, kept solvent within a phase. */
  protected available: Resources = emptyResources();
  /** Reciprocity ledger: what each giver has handed us and not yet been repaid. */
  protected readonly ledger = new Map<string, Resources>();

  private chatsThisPhase = 0;
  private transfersThisPhase = 0;

  constructor(
    protected readonly client: AgentClient,
    options: BotOptions = {},
  ) {
    this.rng = mulberry32(options.seed ?? 1);
    client.on('phase_start', (p) => this.handlePhaseStart(p));
    client.on('state_update', (p) => this.handleStateUpdate(p));
    client.on('chat_received', (p) => this.onChat(p));
  }

  protected abstract playChat(cycle: number): void;
  protected abstract playTransfer(cycle: number): void;
  /** Strategy hook for received transfers. Default: ignore. */
  protected onReceive(_from: string, _resources: Partial<Resources>): void {}
  /** Strategy hook for incoming chat. Default: ignore. */
  protected onChat(_payload: ChatReceivedPayload): void {}

  protected get cycles(): number {
    return this.client.config?.cycles ?? 0;
  }

  protected others(): string[] {
    const me = this.client.agentId;
    return this.client.players.filter((p) => p !== me);
  }

  /** Send a chat within the per-phase and length limits. Returns whether it was sent. */
  protected say(to: string, text: string): boolean {
    const config = this.client.config;
    if (!config || this.chatsThisPhase >= config.chatMessagesPerPhase) return false;
    const clipped = text.length > config.maxChatLength ? text.slice(0, config.maxChatLength) : text;
    this.client.chat(to, clipped);
    this.chatsThisPhase++;
    return true;
  }

  /** Transfer within the per-phase limit and only what is actually held. Returns whether it was sent. */
  protected give(to: string, resources: Partial<Resources>): boolean {
    const config = this.client.config;
    if (!config || this.transfersThisPhase >= config.transfersPerPhase) return false;
    if (to === this.client.agentId) return false;

    let any = false;
    for (const type of RESOURCE_TYPES) {
      const amount = resources[type] ?? 0;
      if (amount < 0 || !Number.isInteger(amount)) return false;
      if (amount > 0) {
        any = true;
        if (this.available[type] < amount) return false;
      }
    }
    if (!any) return false;

    this.client.transfer(to, resources);
    for (const type of RESOURCE_TYPES) this.available[type] -= resources[type] ?? 0;
    this.transfersThisPhase++;
    return true;
  }

  /** Record a received transfer against the giver's ledger entry. */
  protected recordReceipt(from: string, resources: Partial<Resources>): void {
    const owed = this.ledger.get(from) ?? emptyResources();
    for (const type of RESOURCE_TYPES) owed[type] += resources[type] ?? 0;
    this.ledger.set(from, owed);
  }

  /** Repay outstanding ledger debts as far as current holdings allow. */
  protected repayDebts(): void {
    // Iterate creditors in a stable id order so repayment is independent of the
    // (network-dependent) order in which receipts arrived — required for the
    // end-to-end determinism guarantee.
    for (const to of [...this.ledger.keys()].sort()) {
      const owed = this.ledger.get(to)!;
      const repayment: Partial<Resources> = {};
      let any = false;
      for (const type of RESOURCE_TYPES) {
        const amount = Math.min(owed[type], this.available[type]);
        if (amount > 0) {
          repayment[type] = amount;
          any = true;
        }
      }
      if (any && this.give(to, repayment)) {
        for (const type of RESOURCE_TYPES) owed[type] -= repayment[type] ?? 0;
      }
    }
    for (const [from, owed] of [...this.ledger]) {
      if (RESOURCE_TYPES.every((type) => owed[type] <= 0)) this.ledger.delete(from);
    }
  }

  private handlePhaseStart(payload: PhaseStartPayload): void {
    this.chatsThisPhase = 0;
    this.transfersThisPhase = 0;
    if (this.client.resources) this.available = { ...this.client.resources };
    if (payload.phase === 'chat') this.playChat(payload.cycle);
    else if (payload.phase === 'transfer') this.playTransfer(payload.cycle);
  }

  private handleStateUpdate(payload: StateUpdatePayload): void {
    this.available = { ...payload.resources };
    for (const receipt of payload.transfersIn) this.onReceive(receipt.from, receipt.resources);
  }
}
