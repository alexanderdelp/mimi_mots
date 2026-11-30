// B-122: Attrappe von Neon Auth und Data API hinter /api – die Tests gehen nie ins Netz.
// Die Datenbank ist ein Objekt im Test; `sync_push` übernimmt wie die echte Funktion nur
// neuere Zeilen (changed_at).
import type { Page, Request } from '@playwright/test';

export const CODE = '123456';
export const WRONG = '000000';
export const BLOCKED = '999999';
export const EMAIL = 'eltern@example.org';
export const SYNC_KEY = 'mimi-mots:sync:v1';

export interface Row {
  [key: string]: unknown;
  changed_at: string;
}

export interface FakeNeon {
  children: Row[];
  progress: Row[];
  /** Alle Requests an /api (Methode und Pfad). */
  calls: string[];
  /** Hochgeladene Bodies von sync_push. */
  pushes: { p_children: Row[]; p_progress: Row[] }[];
  /** Datenbank nicht erreichbar (Requests an /api/data scheitern). */
  offline: boolean;
  /** Konto nicht freigegeben (42501). */
  forbidden: boolean;
}

const jwt = () =>
  `e30.${Buffer.from(JSON.stringify({ exp: 4_000_000_000, role: 'authenticated' })).toString('base64url')}.x`;

const progressKey = (r: Row) => `${r.child_id}|${r.mode}|${r.language}|${r.word_id}`;

function upsert(rows: Row[], incoming: Row[], key: (r: Row) => string) {
  for (const row of incoming) {
    const i = rows.findIndex((r) => key(r) === key(row));
    if (i < 0) rows.push({ ...row });
    else if (Date.parse(rows[i].changed_at) < Date.parse(row.changed_at)) rows[i] = { ...row };
  }
}

/** Leitet /api auf die Attrappe; liefert die Datenbank zum Füllen und Prüfen. */
export async function fakeNeon(page: Page, start: Partial<FakeNeon> = {}): Promise<FakeNeon> {
  const db: FakeNeon = {
    children: [],
    progress: [],
    calls: [],
    pushes: [],
    offline: false,
    forbidden: false,
    ...start,
  };
  const json = (body: unknown, status = 200) => ({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
  await page.route('**/api/**', async (route) => {
    const request: Request = route.request();
    const path = new URL(request.url()).pathname;
    db.calls.push(`${request.method()} ${path}`);
    const body = request.postDataJSON?.() ?? null;
    if (path.startsWith('/api/data/') && db.offline) return route.abort('internetdisconnected');
    if (path.startsWith('/api/data/') && db.forbidden) {
      return route.fulfill(json({ code: '42501', message: 'not allowed' }, 403));
    }
    switch (path) {
      case '/api/auth/email-otp/send-verification-otp':
        return route.fulfill(json({ success: true }));
      case '/api/auth/sign-in/email-otp':
        if (body?.otp === CODE) return route.fulfill(json({ user: { email: body.email } }));
        if (body?.otp === BLOCKED) {
          return route.fulfill(
            json({ code: 'TOO_MANY_ATTEMPTS', message: 'Too many attempts' }, 403),
          );
        }
        return route.fulfill(json({ code: 'INVALID_OTP', message: 'Invalid OTP' }, 400));
      case '/api/auth/token':
        return route.fulfill(json({ token: jwt() }));
      case '/api/auth/sign-out':
        return route.fulfill(json({ success: true }));
      case '/api/data/rpc/sync_pull':
        return route.fulfill(
          json({ now: new Date().toISOString(), children: db.children, progress: db.progress }),
        );
      case '/api/data/rpc/sync_push':
        db.pushes.push(body);
        upsert(db.children, body.p_children, (r) => String(r.id));
        upsert(db.progress, body.p_progress, progressKey);
        return route.fulfill({ status: 204 });
      default:
        return route.fulfill(json({ message: 'not found' }, 404));
    }
  });
  return db;
}

/** Gerät gilt als angemeldet (vor dem ersten Laden). */
export async function signedIn(page: Page, lastSyncAt: string | null = null) {
  await page.addInitScript(
    ([key, value]) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, value);
    },
    [
      SYNC_KEY,
      JSON.stringify({
        version: 1,
        email: EMAIL,
        cursor: null,
        lastSyncAt,
        outbox: { children: {}, progress: {} },
      }),
    ] as const,
  );
}
