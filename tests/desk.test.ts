// B-123: Elternbereich am PC – Adresse /eltern und Suche der Wörter-Tabelle.
import { describe, expect, it } from 'vitest';
import { isDesk, isParentPath } from '../src/desk';
import { searchText } from '../src/views/admin-table';
import { WORDS } from '../src/data/words';

describe('B-123 Elternbereich am PC', () => {
  it('/eltern öffnet den Elternbereich, auch mit / am Ende – sonst nicht', () => {
    expect(isParentPath('/eltern')).toBe(true);
    expect(isParentPath('/eltern/')).toBe(true);
    expect(isParentPath('/')).toBe(false);
    expect(isParentPath('/elternbereich')).toBe(false);
    expect(isParentPath('/x/eltern')).toBe(false);
  });

  it('ohne Fenster (Unit-Test, Worker) ist es kein PC', () => {
    expect(isDesk()).toBe(false);
  });

  it('die Suche findet deutsches Wort, Fremdwort, Kana und id', () => {
    const cat = WORDS.find((w) => w.id === 'katze')!;
    expect(searchText(cat, 'fr')).toContain('katze');
    expect(searchText(cat, 'fr')).toContain('le chat');
    expect(searchText(cat, 'en')).not.toContain('le chat');
    expect(searchText(cat, 'ja')).toContain(cat.jaKana);
  });
});
