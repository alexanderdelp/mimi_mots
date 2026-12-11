// B-133 (Vorschlag A, Nutzerentscheidung 2026-12-11): Produktion migriert erst mit dem Release, nach
// einem Snapshot – `npm run db:release` (scripts/migration-release.mjs).
import { describe, expect, it, vi } from 'vitest';
import {
  ausstehend,
  dateiVersionen,
  parseArgs,
  release,
  snapshot,
  snapshotName,
} from '../scripts/migration-release.mjs';

const quiet = () => undefined;

describe('Argumente', () => {
  it('Version ist Pflicht, --gesichert ist die Freigabe', () => {
    expect(parseArgs(['--version', '1.9.0'])).toEqual({ version: '1.9.0', gesichert: false });
    expect(parseArgs(['--version', '1.9.0', '--gesichert'])).toEqual({
      version: '1.9.0',
      gesichert: true,
    });
    expect(() => parseArgs([])).toThrow(/--version/);
    expect(() => parseArgs(['--version', 'v1.9'])).toThrow(/--version/);
    expect(snapshotName('1.9.0')).toBe('vor-1.9.0');
  });
});

describe('ausstehende Migrationen', () => {
  it('liest die Zeitstempel der Dateien und vergleicht mit dbmates Protokoll', () => {
    const dateien = dateiVersionen([
      '20261129220000_b.sql',
      '20261129120000_a.sql',
      'README.md',
      '20261212090000_c.sql',
    ]);
    expect(dateien).toEqual(['20261129120000', '20261129220000', '20261212090000']);
    expect(ausstehend(dateien, ['20261129120000', '20261129220000'])).toEqual(['20261212090000']);
    expect(ausstehend(dateien, dateien)).toEqual([]);
  });
});

describe('release (AT-133.9)', () => {
  const dateien = ['20261129120000', '20261212090000'];

  it('nichts ausstehend: kein Snapshot, keine Migration – auch mit --gesichert', async () => {
    const sichern = vi.fn(async () => 'vor-1.9.0');
    const migrieren = vi.fn(async () => undefined);
    const r = await release({
      version: '1.9.0',
      gesichert: true,
      dateien,
      lesen: async () => dateien,
      sichern,
      migrieren,
      log: quiet,
    });
    expect(r).toEqual({ offen: [], snapshot: null, migriert: false });
    expect(sichern).not.toHaveBeenCalled();
    expect(migrieren).not.toHaveBeenCalled();
  });

  it('ohne --gesichert nur anzeigen', async () => {
    const sichern = vi.fn(async () => 'vor-1.9.0');
    const migrieren = vi.fn(async () => undefined);
    const lines: string[] = [];
    const r = await release({
      version: '1.9.0',
      gesichert: false,
      dateien,
      lesen: async () => ['20261129120000'],
      sichern,
      migrieren,
      log: (t) => lines.push(t),
    });
    expect(r.offen).toEqual(['20261212090000']);
    expect(sichern).not.toHaveBeenCalled();
    expect(migrieren).not.toHaveBeenCalled();
    expect(lines.join('\n')).toMatch(/ausstehend 20261212090000/);
  });

  it('mit --gesichert erst der Snapshot, dann die Migration', async () => {
    const folge: string[] = [];
    let angewendet = ['20261129120000'];
    const r = await release({
      version: '1.9.0',
      gesichert: true,
      dateien,
      lesen: async () => angewendet,
      sichern: async (v) => {
        folge.push('snapshot');
        return `vor-${v}`;
      },
      migrieren: async () => {
        folge.push('migration');
        angewendet = [...dateien];
      },
      log: quiet,
    });
    expect(folge).toEqual(['snapshot', 'migration']);
    expect(r).toEqual({ offen: ['20261212090000'], snapshot: 'vor-1.9.0', migriert: true });
  });

  it('scheitert der Snapshot, wird nicht migriert', async () => {
    const migrieren = vi.fn(async () => undefined);
    await expect(
      release({
        version: '1.9.0',
        gesichert: true,
        dateien,
        lesen: async () => ['20261129120000'],
        sichern: async () => {
          throw new Error('Neon-API 400');
        },
        migrieren,
        log: quiet,
      }),
    ).rejects.toThrow(/400/);
    expect(migrieren).not.toHaveBeenCalled();
  });
});

describe('snapshot (Neon-API nachgebildet)', () => {
  it('nimmt den Branch production, Name vor-<version>, wartet auf den Vorgang', async () => {
    const calls: string[] = [];
    let polls = 0;
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method} ${url.replace('https://console.neon.tech/api/v2', '')}`);
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (url.endsWith('/branches'))
        return json({
          branches: [
            { id: 'br-v', name: 'vorschau' },
            { id: 'br-p', name: 'production' },
          ],
        });
      if (url.includes('/snapshot?'))
        return json({ snapshot: { id: 'snap-1' }, operations: [{ id: 'op-1' }] });
      polls += 1;
      return json({ operation: { status: polls < 2 ? 'running' : 'finished' } });
    });
    const name = await snapshot({
      projectId: 'p1',
      apiKey: 'k',
      version: '1.9.0',
      fetchImpl,
      warten: async () => undefined,
      log: quiet,
    });
    expect(name).toBe('vor-1.9.0');
    expect(calls).toEqual([
      'GET /projects/p1/branches',
      'POST /projects/p1/branches/br-p/snapshot?name=vor-1.9.0',
      'GET /projects/p1/operations/op-1',
      'GET /projects/p1/operations/op-1',
    ]);
  });

  it('ohne Branch production: Abbruch, kein Snapshot', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ branches: [{ id: 'br-v', name: 'vorschau' }] }), {
          status: 200,
        }),
    );
    await expect(
      snapshot({ projectId: 'p1', apiKey: 'k', version: '1.9.0', fetchImpl, log: quiet }),
    ).rejects.toThrow(/production/);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
