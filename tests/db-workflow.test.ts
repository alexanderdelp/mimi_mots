// B-133: Workflow db.yml – PR-Branches nur aus vorschau (AT-133.7); Produktion migriert nicht mehr
// beim Push auf main, sondern mit dem Release (AT-133.9, Nutzerentscheidung 2026-12-11, Vorschlag A).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const db = readFileSync('.github/workflows/db.yml', 'utf8');
const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> };

describe('db.yml', () => {
  it('AT-133.7: PR-Branches aus vorschau, nie aus production; ohne vorschau Abbruch', () => {
    expect(db).toMatch(/parent_branch: vorschau/);
    expect(db).not.toMatch(/parent_branch: production/);
    expect(db).toMatch(/Kein Branch vorschau im Neon-Projekt/);
  });

  it('AT-133.9: Push auf main migriert nur vorschau und test, nie die Produktion', () => {
    expect(db).toMatch(/for name in vorschau test; do/);
    expect(db).not.toMatch(/NEON_DATABASE_URL/);
    expect(db).not.toMatch(/^\s{2}production:/m);
  });

  it('AT-133.9: die Produktion migriert npm run db:release (Snapshot, dann dbmate)', () => {
    expect(pkg.scripts['db:release']).toBe('node scripts/migration-release.mjs');
  });
});
