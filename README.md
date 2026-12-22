# ClassRescue

AI-assisted college timetable disruption helper built with **Vite + React + TypeScript**, **Vitest**, and **Cloudflare Workers** (static assets + `/api/parse`).

**Live URL:** https://classrescue.classrescue.workers.dev

## How it works

1. Enter a disruption in plain English (e.g., `"Patil sir is on leave after 11"` or `"Lab 2 PCs are down today"`).
2. `/api/parse` uses the Gemini Interactions API (`gemini-3.5-flash-lite` via `GEMINI_MODEL`, secret `GEMINI_API_KEY`) strictly to extract validated JSON or ask a clarifying question. If Gemini is unavailable or unconfigured, a labelled **rule-based fallback** handles it.
3. Pure TypeScript scheduling logic (`src/core/scheduler.ts`) finds affected classes, checks teacher/class/room/room-type clashes (including waiting rooms), and suggests fixes. Vacated rooms and teachers never re-enter the free pool.
4. When no same-slot fix exists (**No dead-end periods**), it finds a later slot today plus a free ordinary waiting room (Room 303).
5. On coordinator approval, the timetable updates with old values struck through and new values in green, keeps earlier unavailability, and generates a copyable student notice.

## Local development

```bash
npm install
npm test
npm run build
```

For local Worker testing with Gemini: copy `.env.example` to `.dev.vars`, add your `GEMINI_API_KEY`, and run `npm run worker:dev`.

## Deployment (Cloudflare Workers)

```bash
npx wrangler login
npx wrangler secret put GEMINI_API_KEY
npm run deploy
```

## Security

- `GEMINI_API_KEY` is a Cloudflare Worker secret only — never in client code, logs, or git.
- `.env` and `.dev.vars` are in `.gitignore`.
- All clash checks run deterministically in TypeScript (`src/core/scheduler.ts`); Gemini never decides schedules.

