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
| `npm run db:push` | Push the Drizzle schema to the database (requires `DATABASE_URL`) |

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
