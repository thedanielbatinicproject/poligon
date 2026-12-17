# Poligon

Collaborative LaTeX platform for academic documents.

> **v3 is under active development on this branch.** The previous version (v2) lives in `legacy/`
> for reference until every module has been ported. See [`docs/v3/ROADMAP.md`](docs/v3/ROADMAP.md).

## Structure

| Path              | What                                                                  |
| ----------------- | --------------------------------------------------------------------- |
| `apps/server`     | Node + Express API; serves the built frontend and realtime endpoints  |
| `apps/web`        | React + Vite frontend                                                 |
| `packages/shared` | Types and validation schemas shared by server and web                 |
| `legacy/`         | v2 code, kept as reference during the rewrite                         |

## Development

Requires Node 24 and pnpm (`corepack enable`).

```bash
pnpm install
cp apps/server/.env.example apps/server/.env
pnpm dev          # server on :5000, Vite on :5173 (proxies /api, /yjs, /socket.io)
```

## Checks

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

## Production

`pnpm build` builds everything; `pnpm start` runs a single process that serves the API and the
frontend from `apps/web/dist`. The server binds to `127.0.0.1` and is meant to sit behind nginx.
