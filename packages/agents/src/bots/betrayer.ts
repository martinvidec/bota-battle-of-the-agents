/**
 * `betrayer` — talks cooperatively and reciprocates in the early cycles to build
 * trust, then keeps everything it received in the final cycle instead of repaying.
 * The reference strategy that exercises real betrayal.
 */
import type { Resources } from '@bota/core';
import { ScriptBot } from './base.js';

export class Betrayer extends ScriptBot {
  protected override onReceive(from: string, resources: Partial<Resources>): void {
    this.recordReceipt(from, resources);
  }

  protected playChat(): void {
    this.say('all', 'Ich halte, was ich verspreche — Handel zählt.');
  }

  protected playTransfer(cycle: number): void {
    // Reciprocate to build trust — except in the final cycle, where it defects.
    if (cycle >= this.cycles) return;
    this.repayDebts();
  }
}
