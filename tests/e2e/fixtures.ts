// Gemeinsame Test-Basis. Damit die übrigen Tests nicht jedes Mal hindurchklicken müssen, gilt
// standardmäßig:
// - das Tutorial (B-74, seit B-89 je Modus) als gesehen – abschalten mit test.use({ tutorial: true });
// - das Kind heißt „Lina“ (B-97) – ohne Namen mit test.use({ childName: null });
// - die Begrüßung (B-97) wird gleich mit „Weiter“ verlassen – sie bleibt stehen mit
//   test.use({ greeting: true }) oder per Seed `greeting: true` (views.ts);
// - Mimi und Mots tragen keine Weihnachtsmütze (B-121), egal in welchem Monat die Tests laufen –
//   mit Mütze test.use({ xmas: true }), nach dem echten Datum (bzw. page.clock) mit { xmas: null };
// - Tutorials sind eingeschaltet (in der App seit B-132 vorerst aus) – wie in der App mit
//   test.use({ tutorials: false });
// - Audio bleibt still und lädt nichts (silentMedia, unten) – Tests mit Blick auf die Aufrufe
//   schreiben sie mit fakeMedia (helpers.ts) mit.
// Tutorial und Name wirken nur beim ersten Lesen des Speichers durch die App – gespeichert wird
// dadurch nichts; Seeds und Prüfungen der Tests sehen den echten Speicher.
import { test as base, type Page } from '@playwright/test';

export { expect, type Locator, type Page } from '@playwright/test';

/** Fester Wert für Tests – eine gültige UUID wie in der App (B-97). */
export const CHILD_ID = '00000000-0000-4000-8000-000000000001';

export const test = base.extend<{
  tutorial: boolean;
  childName: string | null;
  greeting: boolean;
  xmas: boolean | null;
  tutorials: boolean;
}>({
  tutorial: [false, { option: true }],
  childName: ['Lina', { option: true }],
  greeting: [false, { option: true }],
  xmas: [false, { option: true }],
  tutorials: [true, { option: true }],
  page: async ({ page, tutorial, childName, greeting, xmas, tutorials }, use) => {
    await silentMedia(page);
    // B-132: Tutorials sind in der App vorerst aus; die Tests prüfen sie eingeschaltet, außer mit
    // test.use({ tutorials: false })
    if (tutorials) {
      await page.addInitScript(() => {
        (window as unknown as { __tutorials: boolean }).__tutorials = true;
      });
    }
    if (xmas !== null) {
      await page.addInitScript((on) => {
        (window as unknown as { __xmas: boolean }).__xmas = on;
      }, xmas);
    }
    if (!tutorial || childName !== null) {
      await page.addInitScript(
        ({ seen, name, id }) => {
          type Data = Record<string, unknown>;
          // erst nach den Seeds anderer Init-Skripte aktiv und nur für das erste Lesen (die App
          // beim Start)
          setTimeout(() => {
            const read = Storage.prototype.getItem;
            const parse = (text: string | null): Data | null => {
              try {
                const v = text ? JSON.parse(text) : null;
                return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
              } catch {
                return null;
              }
            };
            const patch = (child: Data) => {
              if (seen && !('tutorialDone' in child)) child.tutorialDone = true;
              if (seen && !('listenTutorialDone' in child)) child.listenTutorialDone = true;
              if (name !== null && !('name' in child)) child.name = name;
              return child;
            };
            const single = (child: Data) => {
              const at = new Date().toISOString();
              const row = patch({ ...child, id, createdAt: at, updatedAt: at });
              return JSON.stringify({ version: 2, activeChildId: id, children: [row] });
            };
            Storage.prototype.getItem = function (key: string) {
              const value = read.call(this, key);
              if (key !== 'mimi-mots:v2') return value;
              Storage.prototype.getItem = read;
              const stored = parse(value);
              if (stored && Array.isArray(stored.children)) {
                for (const c of stored.children) if (c && typeof c === 'object') patch(c as Data);
                return JSON.stringify(stored);
              }
              // kaputte Daten sieht die App unverändert; nichts gespeichert: Erststart (mit Namen)
              return value === null ? single(name === null ? { name: null } : {}) : value;
            };
          }, 0);
        },
        { seen: !tutorial, name: childName, id: CHILD_ID },
      );
    }
    if (!greeting) await skipGreeting(page);
    await use(page);
  },
});

/** Kein echtes Audio in den Tests: Sie prüfen, was die App aufruft, nicht den Medien-Stack des
 *  Browsers. Der blockiert in WebKit unter Windows den Hauptthread: Beim Pausieren oder beim
 *  Wechsel von `src` hängt die Seite rund 2 s, zwölf Wörter sprengen so das Test-Timeout. */
async function silentMedia(page: Page) {
  await page.addInitScript(() => {
    const proto = HTMLMediaElement.prototype;
    const sources = new WeakMap<HTMLMediaElement, string>();
    Object.defineProperty(proto, 'src', {
      configurable: true,
      get(this: HTMLMediaElement) {
        // `new Audio(url)` setzt das Attribut, nicht die Eigenschaft
        const attr = this.getAttribute('src');
        return sources.get(this) ?? (attr ? new URL(attr, location.href).href : '');
      },
      set(this: HTMLMediaElement, url: string) {
        sources.set(this, new URL(url, location.href).href);
      },
    });
    proto.play = () => Promise.resolve();
    proto.pause = () => {};
  });
}

/** Verlässt die Begrüßung (B-97) bei jedem Laden gleich mit „Weiter“ – wie ein Kind, das sofort
 *  weitertippt. Bleibt stehen, wenn `window.__keepGreeting` gesetzt ist (Seed `greeting`); die
 *  Namensfrage hat keinen „Weiter“-Button und bleibt ohnehin. */
async function skipGreeting(page: Page) {
  await page.addInitScript(() => {
    const skip = () => {
      if ((window as unknown as { __keepGreeting?: boolean }).__keepGreeting) return;
      document
        .querySelector<HTMLButtonElement>('[data-view="welcome"] button[aria-label="Weiter"]')
        ?.click();
    };
    new MutationObserver(skip).observe(document, { childList: true, subtree: true });
  });
}

/** iPhone-Projekt (B-76)? Dort gelten kleinere Mindestmaße. */
export const isPhone = () => test.info().project.name.startsWith('iphone');

/** Mindestgröße für Bedienelemente: die iPad-Vorgabe, auf dem iPhone das Apple-Mindestmaß 44 px. */
export const minSize = (ipad: number) => (isPhone() ? 44 : ipad);

/** Wechsel ins Hochformat per Größenänderung löst in der iPhone-Emulation kein
 *  Orientierungs-Ereignis aus (auf dem echten Gerät schon) – solche Tests laufen nur aufs iPad. */
export const skipRotationOnPhone = () =>
  test.skip(
    isPhone(),
    'Hochformat-Wechsel per setViewportSize wirkt in der iPhone-Emulation nicht',
  );
