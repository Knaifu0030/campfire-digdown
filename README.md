# DIG DOWN

An endless 3D digging arcade game. Steer a shovel down a seven-lane shaft, break through dirt, collect gems, and avoid hard rock for as long as you can.

Controls work with keyboard, gamepad, or touch.

## Stack

- **Client:** React 18, Vite, Three.js via React Three Fiber and Drei, Zustand for state, Tailwind CSS
- **Server:** Express (serves the built client; Vite middleware in development)
- **Database:** Drizzle ORM with PostgreSQL schema (`shared/schema.ts`)
- **Language:** TypeScript throughout

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the Express server with Vite dev middleware (development mode) |
| `npm run build` | Build the client to `dist/public` and bundle the server to `dist/index.cjs` |
| `npm start` | Run the production build from `dist/index.cjs` |
| `npm run check` | Type-check the project with `tsc` |
| `npm run build:web` | Client only (Vite), used by the Android sync |
| `npm run android:sync` / `android:apk` | Copy the web build into `android/` / also build a debug APK |
| `npm run icons` | Regenerate PWA + Android icons from the logo mark |
| `npm run db:push` | Push the Drizzle schema to the database (requires `DATABASE_URL`) |

## Play on your phone

### Install as a PWA (no store needed)

The production build is an installable, offline-capable web app (manifest, icons, service worker).

- **Android (Chrome):** open the game URL, tap the menu (three dots), then **Install app** (or **Add to Home screen**). It launches fullscreen in portrait.
- **iOS (Safari):** open the game URL, tap **Share**, then **Add to Home Screen**.
- After the first visit the whole game is cached and plays with no network. A new version is picked up in the background and applied on the next launch (the app exposes `onUpdateAvailable` in `client/src/game/native/pwa.ts` for an in-app "reload" prompt).

### Android APK (Capacitor)

The Android app is a Capacitor wrapper around the same web build (`capacitor.config.ts`, project in `android/`, app id `com.digdown.game`). It adds immersive fullscreen, portrait lock, hardware back handling, native haptics, keep-screen-on while playing, pause on background, and a native splash.

**Get the APK from GitHub Actions**

1. Open the repo's **Actions** tab and pick the **Android APK** workflow (runs on pushes to `main`, or start it with **Run workflow**).
2. Open the latest successful run and scroll to **Artifacts** at the bottom of the summary page.
3. Download `dig-down-<version>-<sha>-debug.apk` (it arrives as a zip containing the APK).

**Install a sideloaded APK:** copy the APK to the phone, open it, and allow "Install unknown apps" for the app you opened it from when Android asks. Debug builds are signed with a debug key that is generated fresh on every CI run, so installing a newer CI build over an older one fails with a signature conflict: uninstall the old build first (saves are local to the app and are lost). To get update-in-place builds, add these repository secrets and the workflow also produces a signed `...-release.apk`: `ANDROID_KEYSTORE_BASE64` (base64 of your keystore), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`. Without them that job is skipped.

**Build locally** (needs Node 24+, JDK 21 and the Android SDK with platform 37; set `ANDROID_HOME`):

```
npm ci
npm run android:apk        # build:web, cap sync android, gradlew assembleDebug
# -> android/app/build/outputs/apk/debug/app-debug.apk
```

`npm run android:sync` only rebuilds the web bundle and copies it into `android/`; open `android/` in Android Studio to run on a device or emulator. After changing icons run `npm run icons` (regenerates the PWA and Android icons from the logo mark with Playwright).

**Online leaderboards in the app:** inside the app the page origin is `https://localhost`, not your server, so API calls need an absolute base URL. Build with `VITE_API_BASE` set to the deployed server, for example `VITE_API_BASE=https://digdown.example.com npm run android:apk`; in CI set it as a repository variable named `VITE_API_BASE`. Code reads it through `API_BASE` from `client/src/game/native/config.ts`. Without it the game is fully playable offline; only online leaderboards are unavailable.

## Deploying the server

`npm run build && npm start` runs one Node process that serves the game and the leaderboard API on `PORT`. Terminate TLS in front of it (a reverse proxy or the platform's load balancer) and set `TRUST_PROXY` accordingly.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `5000` | Listen port. |
| `DATABASE_URL` | unset | Postgres connection string. Create or update the schema with `npm run db:push` (also after upgrading: it adds the `scores_player_idx` index). Unset: in-memory leaderboard persisted to a JSON file. |
| `LEADERBOARD_DATA_FILE` | `.data/leaderboard.json` | File for the in-memory leaderboard (`off` = memory only). Written asynchronously and flushed on SIGTERM/SIGINT. |
| `TRUST_PROXY` | off | Number of reverse proxies in front of the server (e.g. `1`). Needed for per-client rate limits and HTTPS detection behind a proxy; leave unset when clients connect directly (otherwise `X-Forwarded-For` is spoofable). Prefer a hop count over a subnet list. The server logs one warning if forwarded headers arrive while it is unset. |
| `CORS_ORIGINS` | none | Extra origins allowed to call `/api` cross-origin, comma-separated exact origins (`https://portal.example.com`). Always allowed: the packaged apps' fixed WebView origins `https://localhost` (Android), `capacitor://localhost` (iOS) and `http://localhost`. No credentials are ever allowed. |
| `MAX_NEW_PLAYERS_PER_IP` | `20` | New player ids one client address (IPv4, or IPv6 /64) may introduce per 24 h. Players already on any board are never counted. |
| `LEADERBOARD_MAX_ROWS_PER_BOARD` | `5000` | In-memory storage: rows kept per board and day (the best N). |
| `LEADERBOARD_DAILY_RETENTION_DAYS` | `90` | In-memory storage: daily boards older than this are deleted. |
| `FRAME_ANCESTORS` | none | Sites allowed to embed the game in an iframe (space- or comma-separated origins, `https://*.example.com` wildcards ok). Default: same origin only. |

The game page is served with a strict Content-Security-Policy (`server/csp.ts`), API responses with `default-src 'none'`. Responses over HTTPS carry `Strict-Transport-Security: max-age=15552000`.

**Android / iOS builds** must be built with `VITE_API_BASE` pointing at this server (see "Online leaderboards in the app" above); the server answers their CORS preflights.

**What the leaderboard guarantees.** The server re-simulates every submitted replay with its own copy of the game rules and stores only the numbers it computed, so a score cannot be invented by editing a request. It does not prove a human played (a bot that plays well gets a real score), and player ids are pseudonymous random keys kept on the device, not accounts: anyone who knows a player id can submit as that player. Request logs contain paths only, never query strings or bodies.

**Postgres maintenance.** Old daily boards are not pruned automatically. Run periodically (e.g. from cron), adjusting the date:

```sql
BEGIN;
DELETE FROM scores  WHERE board = 'daily' AND date <> '' AND date < to_char(now() - interval '90 days', 'YYYY-MM-DD');
DELETE FROM replays WHERE board = 'daily' AND date <> '' AND date < to_char(now() - interval '90 days', 'YYYY-MM-DD');
COMMIT;
```

(`PgStorage.pruneDailyBoardsBefore(dateKey)` does the same from code.)

## Folder layout

```
client/
  index.html          Vite entry HTML
  public/             Static assets (models, sounds)
  src/
    main.tsx          React entry point
    App.tsx           Top-level game shell and input wiring
    game/             Game code: scenes, world generation, player, HUD, menus, input
    lib/stores/       Shared audio store
server/               Express server: entry (index.ts), routes, static serving, Vite dev hook
shared/               Code shared by client and server, including the DB schema
script/build.ts       Production build script (client via Vite, server via esbuild)
```
