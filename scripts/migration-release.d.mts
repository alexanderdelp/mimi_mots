// Typen zu migration-release.mjs (B-133), damit Tests es ohne @ts-expect-error importieren.
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export function parseArgs(args: string[]): { version: string; gesichert: boolean };
export function snapshotName(version: string): string;
export function dateiVersionen(namen: string[]): string[];
export function ausstehend(dateien: string[], angewendet: string[]): string[];
export function snapshot(opts: {
  projectId: string;
  apiKey: string;
  version: string;
  fetchImpl?: FetchLike;
  warten?: (ms: number) => Promise<void>;
  log?: (text: string) => void;
}): Promise<string>;
export function release(opts: {
  version: string;
  gesichert: boolean;
  dateien: string[];
  lesen: () => Promise<string[]>;
  sichern: (version: string) => Promise<string>;
  migrieren: () => Promise<void>;
  log?: (text: string) => void;
}): Promise<{ offen: string[]; snapshot: string | null; migriert: boolean }>;
