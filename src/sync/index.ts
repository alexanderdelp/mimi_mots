/** B-122: der laufende Abgleich der App (main.ts startet ihn; der Elternbereich zeigt ihn). */
import type { Sync } from './sync';

let current: Sync | null = null;

export function setSync(sync: Sync | null): void {
  current = sync;
}

export function getSync(): Sync | null {
  return current;
}
