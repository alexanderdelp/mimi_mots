// Tests zu test-wache.ts (Vorlage aus dem Skill `neon`). Nach `tests/support/test-wache.test.ts`.
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { pruefeTestdatenbank, testUrl } from './test-wache';

const prod = 'postgresql://app:a@ep-prod-111111.eu-central-1.aws.neon.tech/neondb?sslmode=require';
const test = 'postgresql://app:b@ep-test-222222-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require';

describe('testUrl', () => {
  it('ohne NEON_TEST_URL: null (Test wird übersprungen)', () => {
    expect(testUrl({})).toBeNull();
    expect(testUrl({ NEON_TEST_URL: '  ' })).toBeNull();
  });

  it('eigener Branch: Adresse', () => {
    expect(testUrl({ NEON_TEST_URL: test, DATABASE_URL_PRODUCTION: prod })).toBe(test);
  });

  it('dieselbe Datenbank wie Produktion – auch mit Pooler oder anderem Passwort: Abbruch', () => {
    const gleich = prod.replace('ep-prod-111111', 'ep-prod-111111-pooler').replace(':a@', ':x@');
    expect(() => testUrl({ NEON_TEST_URL: gleich, DATABASE_URL_PRODUCTION: prod })).toThrow(/DATABASE_URL_PRODUCTION/);
    expect(() => testUrl({ NEON_TEST_URL: prod, DATABASE_URL: prod })).toThrow(/DATABASE_URL/);
  });

  it('andere Datenbank auf demselben Branch (kalender: kalender ↔ kalender_test): erlaubt', () => {
    const eigeneDb = prod.replace('/neondb?', '/neondb_test?');
    expect(testUrl({ NEON_TEST_URL: eigeneDb, DATABASE_URL_PRODUCTION: prod })).toBe(eigeneDb);
  });
});

describe('pruefeTestdatenbank', () => {
  it('ohne Markierung: Abbruch, mit Markierung: weiter', async () => {
    const pg = new PGlite();
    const query = async (t: string, p?: unknown[]) => (await pg.query<Record<string, unknown>>(t, p)).rows;
    await expect(pruefeTestdatenbank(query)).rejects.toThrow(/_testdatenbank/);
    await pg.exec('create table _testdatenbank (seit timestamptz default now())');
    await expect(pruefeTestdatenbank({ query })).resolves.toBeUndefined();
  });
});
