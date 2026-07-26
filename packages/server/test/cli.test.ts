import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runDemoMatch } from '../src/index';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bota-cli-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('runDemoMatch — end to end', () => {
  it('runs gateway + bots + orchestrator and writes both artifacts under the matches dir', async () => {
    const { jsonlPath, mdPath, result } = await runDemoMatch({
      players: 4,
      cycles: 1,
      seed: 3,
      chatDeadlineMs: 60,
      transferDeadlineMs: 60,
      dir,
    });

    expect(existsSync(jsonlPath)).toBe(true);
    expect(existsSync(mdPath)).toBe(true);
    expect(jsonlPath.startsWith(dir)).toBe(true);

    const md = readFileSync(mdPath, 'utf8');
    expect(md).toContain('## Ergebnis');
    expect(md).toContain('### Zyklus 1 — Chat');

    expect(result.scores).toHaveLength(4);
    expect(result.winner.length).toBeGreaterThanOrEqual(1);
  }, 15_000);
});
