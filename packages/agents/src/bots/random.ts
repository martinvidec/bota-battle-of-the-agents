/**
 * `random` — picks messages and transfers uniformly at random from the allowed
 * space, seeded so runs are reproducible. A noisy baseline that never violates
 * limits (the `say`/`give` helpers enforce them).
 */
import { randInt, RESOURCE_TYPES, type Rng } from '@bota/core';
import { ScriptBot } from './base.js';

const LINES = [
  'Wer tauscht?',
  'Ich biete gute Quoten.',
  'Brauche noch etwas.',
  'Machen wir einen Deal?',
  'Alles verhandelbar.',
];

export class RandomBot extends ScriptBot {
  protected playChat(): void {
    const config = this.client.config;
    if (!config) return;
    const count = randInt(this.rng, 0, config.chatMessagesPerPhase);
    for (let i = 0; i < count; i++) {
      const targets = ['all', ...this.others()];
      const to = pick(this.rng, targets);
      if (to) this.say(to, pick(this.rng, LINES) ?? 'Hallo');
    }
  }

  protected playTransfer(): void {
    const config = this.client.config;
    if (!config) return;
    const count = randInt(this.rng, 0, config.transfersPerPhase);
    for (let i = 0; i < count; i++) {
      const owned = RESOURCE_TYPES.filter((type) => this.available[type] > 0);
      const recipients = this.others();
      if (owned.length === 0 || recipients.length === 0) break;
      const resource = pick(this.rng, owned)!;
      const to = pick(this.rng, recipients)!;
      const amount = randInt(this.rng, 1, this.available[resource]);
      this.give(to, { [resource]: amount });
    }
  }
}

function pick<T>(rng: Rng, items: readonly T[]): T | undefined {
  if (items.length === 0) return undefined;
  return items[Math.floor(rng() * items.length)];
}
