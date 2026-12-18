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
| `deploy/`         | Deploy script, restricted SSH entry, systemd unit, nginx config       |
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

Every push to `main` that passes CI is deployed by `deploy/deploy.sh` (atomic release switch,
database migrations, health check, automatic rollback). Setup: [`docs/v3/DEPLOY.md`](docs/v3/DEPLOY.md);
architecture: [`docs/v3/ARCHITECTURE.md`](docs/v3/ARCHITECTURE.md).
