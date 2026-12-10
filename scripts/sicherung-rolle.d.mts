// Typen zu sicherung-rolle.mjs (für Tests).
export const SCHLUESSEL: Record<'produktion' | 'vorschau' | 'test', string>;
export function parseArgs(args: string[]): { stufe: 'produktion' | 'vorschau' | 'test' };
export function passwort(bytes?: Buffer): string;
export function anweisungen(rolle: string, kennwort: string, eigentuemer: string): string[];
export function rollenUrl(url: string, rolle: string, kennwort: string): string;
export function setzeWert(datei: string, key: string, wert: string): void;
