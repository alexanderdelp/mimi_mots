import { defineConfig, type Plugin } from 'vite';
import { formatBuildDate, resolveBranch, resolveCommit, resolveStage } from './tools/build-info';
import { choose, defaultFiles, readState } from './tools/stimmwahl-store';
import { VitePWA } from 'vite-plugin-pwa';
import { neonProxy } from './tools/neon';
import pkg from './package.json';

// Cloudflare Workers liefert die App unter der Wurzel der eigenen Domain aus (mimimots.bytekaska.de,
// Vorschauen <branch>.mimimots.bytekaska.de). Bis 0.6.0 lag sie auf GitHub Pages unter /mimi_mots/.
export const BASE = '/';
const BRANCH = resolveBranch();
const DEV_PORT = Number(process.env.DEV_PORT ?? 5181);
const PREVIEW_PORT = Number(process.env.PREVIEW_PORT ?? 4181);

/**
 * Stimmwahl (B-78), nur im Dev-Server: GET liefert die gespeicherte Auswahl, POST übernimmt einen
 * Kandidaten in die App (MP3 kopieren, audio-choices.json, audio-check.md abhaken) oder „keins“.
 */
function stimmwahl(): Plugin {
  const files = defaultFiles(process.cwd());
  return {
    name: 'stimmwahl',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__stimmwahl', (req, res) => {
        const send = (status: number, body: unknown) => {
          res.statusCode = status;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(body));
        };
        if (req.method === 'GET') return send(200, readState(files));
        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', () => {
          try {
            const { lang, id, voice, variant } = JSON.parse(body);
            choose(files, lang, id, voice === null ? null : { voice, variant }); // null: „keins“
            send(200, readState(files));
          } catch (error) {
            send(400, { error: String(error) });
          }
        });
      });
    },
  };
}

export default defineConfig({
  base: BASE,
  // B-98: Version im Elternbereich. Ändert sich bei jedem Build (Commit, Datum) → neuer JS-Hash →
  // neuer Precache-Eintrag; das ist gewollt: der Service Worker erkennt so, dass es Neues gibt.
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_COMMIT__: JSON.stringify(resolveCommit()),
    __APP_BUILD_DATE__: JSON.stringify(formatBuildDate(new Date())),
    // Umgebungs-Abzeichen: Branch aus Workers Builds (WORKERS_CI_BRANCH) bzw. Git
    __APP_BRANCH__: JSON.stringify(BRANCH),
    __APP_STAGE__: JSON.stringify(resolveStage(BRANCH)),
  },
  // eigene Ports statt der Vite-Standards, damit sich Projekte auf dem Rechner nicht in die Quere
  // kommen; belegt → Fehler statt stillem Ausweichen. B-92: je Worktree per DEV_PORT bzw.
  // PREVIEW_PORT änderbar, damit parallel arbeitende Agenten sich nicht stören.
  // B-122: /api wie im Worker an Neon weiterleiten (Anmeldung und Datenbank)
  server: { port: DEV_PORT, strictPort: true, proxy: neonProxy(DEV_PORT) },
  preview: { port: PREVIEW_PORT, strictPort: true, proxy: neonProxy(PREVIEW_PORT) },
  // Älteste iOS-Version ist 15 (Skill pwa): Ohne Ziel baut Vite 8 für Safari 16.4 – auf älteren
  // iPads bliebe der Bildschirm weiß.
  build: { target: ['safari15'] },
  plugins: [
    stimmwahl(),
    // Service Worker (B-51): alle Dateien vorab speichern, damit die App offline läuft.
    // Neue Versionen werden beim nächsten Start aktiv oder im Elternbereich auf Tippen (Skill pwa,
    // src/pwa-update.ts) – kein Hinweis für das Kind.
    VitePWA({
      strategies: 'generateSW',
      registerType: 'prompt', // kein skipWaiting/clientsClaim → Update erst beim nächsten Start
      injectRegister: false, // angemeldet wird in src/pwa-update.ts (Vorlage aus dem Skill pwa)
      manifest: false, // eigenes public/manifest.webmanifest (B-50)
      workbox: {
        globPatterns: ['**/*.{html,js,css,woff2,svg,png,webp,mp3,webmanifest}'],
        cleanupOutdatedCaches: true,
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/api\//], // B-122: Anmeldung und Datenbank nie aus dem Cache
      },
    }),
  ],
  test: {
    environment: 'node', // B-91: DOM-Tests wählen jsdom selbst (@vitest-environment jsdom)
    // Tests der Vorlagen aus den Skills pwa und neon liegen neben ihren Dateien (src/, worker/, scripts/)
    include: [
      'tests/**/*.test.ts',
      'src/**/*.test.ts',
      'worker/**/*.test.ts',
      'scripts/**/*.test.ts',
    ],
    // Skill neon: Tests mit PGlite (echtes Postgres im Prozess) starten mehrere Datenbanken je Test
    testTimeout: 30_000,
    setupFiles: ['tests/setup.ts'], // B-121: ohne Weihnachtsmütze, egal in welchem Monat
  },
});
