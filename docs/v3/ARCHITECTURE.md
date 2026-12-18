# Poligon v3: arhitektura

Jedan Node proces (`apps/server`) poslužuje API, izgrađeni frontend (`apps/web/dist`), live uređivanje
(Yjs) i obavijesti (Socket.IO), sve s istog origina, iza nginxa. Podaci su u PostgreSQL-u, datoteke
na disku u `STORAGE_DIR`.

```
preglednik ──https──► nginx ──► Node (127.0.0.1:PORT)
                                 ├─ /api/*        Express API (sesija u cookieju, CSRF provjera Origin zaglavlja)
                                 ├─ /yjs/<docId>  y-websocket protokol, tekst dokumenta (Y.Text "codemirror")
                                 ├─ /socket.io    korisničke i dokumentne sobe: poruke, zadaci, status, render
                                 └─ /*            SPA (index.html, hashirani asseti s dugim cacheom)
                                       │
                                       ├─ PostgreSQL (Drizzle ORM, migracije u apps/server/drizzle)
                                       ├─ STORAGE_DIR (uploadi, PDF-ovi verzija i rendera)
                                       └─ latexmk u sandboxu (bwrap / docker / prlimit)
```

## Monorepo

| Paket | Sadržaj |
|---|---|
| `packages/shared` | Zod sheme i tipovi API-ja, pravila dozvola (`document-policy.ts`), konstante |
| `apps/server` | `src/modules/<modul>/` (servis + rute), `src/realtime`, `src/render`, `src/db`, `src/migrate-v2` |
| `apps/web` | React 19, react-router, TanStack Query, CodeMirror 6 + y-codemirror, socket.io-client |
| `deploy/` | deploy skripta, SSH ulaz, systemd unit, nginx; vidi [DEPLOY.md](DEPLOY.md) |
| `legacy/` | v2 kod, samo kao referenca |

Servisi ne znaju za HTTP: rute validiraju ulaz (Zod), servis provjerava dozvole i radi s bazom, a
događaje (nova poruka, promjena statusa, render gotov…) šalje kroz `EventBus`, na koji se spaja realtime.

## Dozvole

Uloge korisnika: `user`, `student`, `mentor`, `admin`. Uloge na dokumentu: `owner`, `editor`, `viewer`,
`mentor`. Sve odluke o tome tko smije što na dokumentu su u `packages/shared/src/document-policy.ts`,
pa ih server provodi, a frontend iz istih pravila skriva gumbe.

- Dokument stvaraju mentor i admin; autor postaje `owner`.
- `owner` dodaje urednike i čitatelje; admin dodjeljuje bilo koju ulogu.
- Student predaje i povlači predaju; nakon `finished`/`graded` tekst je zaključan.
- Admin vidi sve; ostali samo dokumente u kojima su članovi.

## Live uređivanje

`/yjs/<docId>` provjeri sesiju i pristup dokumentu pri spajanju i nakon svake promjene članstva.
Kodovi zatvaranja: `4401` nije prijavljen, `4000` pristup promijenjen (klijent se ponovno spaja s
novim pravima), `4404` dokument obrisan. Soba se učita iz `document_yjs_updates` (ili, ako ih nema,
iz `documents.latex_content`); izmjene se spremaju kao Yjs ažuriranja, a tekst u `latex_content` s
odgodom i pri zatvaranju sobe; prije rendera i spremanja verzije server odmah sprema zadnje izmjene.

## Render

`POST /api/documents/:id/render` stavi posao u red (`RENDER_CONCURRENCY`). Isti tekst i datoteke daju
isti hash pa se gotov PDF ponovno koristi. latexmk radi u privremenom direktoriju, bez mreže i
shell-escapea, s ograničenjem memorije, vremena i veličine izlaza. Greške iz loga se pretvore u
dijagnostiku s brojem linije za editor. Playground radi isto bez spremanja, s dnevnim limitom po IP-u.

## API

Sve pod `/api`, JSON, greške kao `{ error: { code, message } }`. Zahtjevi koji mijenjaju stanje
moraju imati `Origin` aplikacije.

| Prefiks | Rute |
|---|---|
| `/health` | stanje, verzija, commit (`revision`) |
| `/auth` | `providers`, `me`, `login`, `logout`, `register`, `complete-registration`, `forgot-password`, `reset-password`, `change-password`, `google/login`, `google/callback` |
| `/users` | `directory`, `me` (PATCH), `me/sessions`, `:id` |
| `/admin/users` | popis, stvaranje, `bulk-role`, uređivanje, brisanje, `password-link`, sesije korisnika |
| `/admin` | `stats`, `system`, `audit`, `sessions` |
| `/document-types` | CRUD (admin mijenja) |
| `/documents` | popis, stvaranje, `:id`, `content`, `status`, `grade`, `members`, `status-history`, `audit-log` |
| `/documents/:id/files` | popis, upload (`?replace=true`), preuzimanje, brisanje |
| `/documents/:id/versions` | popis, spremanje, `:versionId`, `restore`, `pdf` |
| `/documents/:id` | `render` (GET stanje / POST pokreni), `render/log`, `pdf` |
| `/documents/:id/tasks`, `/tasks` | zadaci dokumenta i osobni; filtri za kalendar |
| `/messages` | `conversations`, `unread-count`, razgovor s korisnikom, slanje, `read`, brisanje |
| `/playground` | `quota`, `compile` |

Točan oblik zahtjeva i odgovora: Zod sheme u `packages/shared/src`.

## Podaci

Glavne tablice: `users`, `local_credentials`, `oauth_accounts`, `auth_tokens`, `sessions`,
`user_preferences`, `document_types`, `documents`, `document_members`, `document_versions`,
`document_status_history`, `document_yjs_updates`, `document_renders`, `files`, `tasks`, `messages`,
`conversation_clears`, `playground_quota`, `audit_log`. Shema: `apps/server/src/db/schema.ts`; promjena sheme = `pnpm --filter @poligon/server
db:generate`, pa se nova migracija commita i primjenjuje pri deployu.

Migracija iz v2: `apps/server/src/migrate-v2`, upute u [DEPLOY.md](DEPLOY.md#prelazak-s-v2-na-v3-64).
