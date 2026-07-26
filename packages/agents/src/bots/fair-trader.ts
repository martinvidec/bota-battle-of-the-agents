/**
 * `fair-trader` — announces what it still needs and reliably reciprocates every
 * received transfer, in every cycle including the last. The honest baseline.
 */
import { RESOURCE_TYPES, type Resources } from '@bota/core';
import { ScriptBot } from './base.js';

export class FairTrader extends ScriptBot {
  protected override onReceive(from: string, resources: Partial<Resources>): void {
    this.recordReceipt(from, resources);
  }

  protected playChat(): void {
    const need = this.shortfall();
    const wanted = RESOURCE_TYPES.filter((t) => (need[t] ?? 0) > 0)
      .map((t) => `${need[t]} ${t}`)
      .join(', ');
    this.say('all', wanted ? `Suche ${wanted}; erwidere jeden Handel.` : 'Biete faire Tauschgeschäfte.');
  }

  protected playTransfer(): void {
    this.repayDebts();
  }

  /** What the goal still requires beyond current holdings. */
  private shortfall(): Partial<Resources> {
    const goal = this.client.goal;
    const have = this.client.resources;
    const short: Partial<Resources> = {};
    if (!goal || !have) return short;
    for (const type of RESOURCE_TYPES) {
      const missing = (goal.requires[type] ?? 0) - have[type];
      if (missing > 0) short[type] = missing;
    }
    return short;
  }
}
