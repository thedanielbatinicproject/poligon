# Poligon v3: plan rehaula

> Živi dokument. Ažurira se nakon svakog završenog koraka.
> Repozitorij je **javan**: ovdje nikad ne upisivati lozinke, tajne, IP adrese ni interne putanje s VPS-a.

---

## ▶ Trenutno stanje

| | |
|---|---|
| **Grana** | `v3` (nastala iz `scalable-branch`) |
| **Faza** | 7: Poligon+ (točke 1–3), uz čišćenje VPS-a |
| **Zadnje napravljeno** | 7.3 Komentari na tekst i prijedlozi izmjena (mentorski pregled); time su gotove točke 7.1–7.3 |
| **Sljedeći korak** | Ostatak faze 7 po dogovoru. Čišćenje VPS-a radi korisnik (portovi, logovi, stari Node projekti) |
| **Blokirano na** | Radnje na VPS-u i u GitHub postavkama (popis: „Na VPS-u” niže) |

---

## Cilj

Poligon treba postati ozbiljna platforma za akademske LaTeX dokumente, u smjeru Overleafa, ali s ugrađenim
akademskim tijekom rada (mentor, ocjenjivanje, zadaci). Vizualni identitet (boje, logo, svijetla i tamna tema,
opći raspored) **ostaje**. Kod iznutra se gradi ispočetka, po fazama.

## Odluke

| # | Odluka | Razlog |
|---|---|---|
| D1 | Postupan rehaul: novi kod u novoj strukturi, modul po modul se prenosi iz starog | Stari kod ostaje kao referenca dok se svaki dio ne zamijeni |
| D2 | **PostgreSQL** (nova baza i novi korisnik na postojećem VPS-u) umjesto MySQL/MariaDB | Već radi na VPS-u; bolji za buduću pretragu (full-text), JSONB, transakcije |
| D3 | **Jedan Node servis** poslužuje API, frontend (statički build), Yjs WebSocket i Socket.IO, sve na jednom originu | Nema CORS-a, kolačići rade jednostavno, jedna sesija za sve, jedan proces za deploy |
| D4 | Frontend se piše ispočetka (React + TS strict), a izgled se čuva kroz izvučene dizajn tokene | Postojeći frontend je nestabilan, a CSS raspršen |
| D5 | LaTeX se kompajlira izolirano: Docker kontejner bez mreže, s TeX Liveom s hosta montiranim samo za čitanje (alternativa: `systemd-run` sa sandbox opcijama) | Docker postoji na VPS-u; TeX Live 2025 je već instaliran, pa ne treba image od nekoliko GB (disk je tijesan) |
| D6 | Commitovi bez automatske atribucije alata | Želja vlasnika |
| D7 | Node 24 LTS, **pnpm** workspaces | aaPanel projekti već koriste Node 24 i pnpm |
| D8 | Automatski deploy: push na `main` → GitHub Actions (typecheck, test, build) → tek ako sve prođe, deploy na VPS | Ništa neispravno ne ide u produkciju; deploy je ponovljiv i može se vratiti |
| D9 | Aplikacija radi kao zaseban korisnik bez root prava | Ograničava štetu ako nešto pukne ili bude kompromitirano |
| D10 | Registracija ne traži lozinku; lozinka se postavlja iz poveznice u emailu | Inače bi netko mogao registrirati tuđi email sa svojom lozinkom, a vlasnik bi potvrdom aktivirao račun kojem napadač zna lozinku |
| D11 | **Google prijava umjesto AAI@EduHr** (OpenID Connect s PKCE, state i nonce). Novi Google račun dobiva ulogu `user`; akademsku ulogu (student, mentor, admin) dodjeljuje admin. Postojeći račun s istim emailom se povezuje samo ako Google potvrđuje email | Za AAI@EduHr nije moguće dobiti dozvolu; v2 je usto svakog AAI `staff` korisnika automatski činio adminom |
| D12 | Registracija i reset lozinke ne otkrivaju postoji li račun (uvijek isti odgovor, vlasniku ide email) | Sprječava otkrivanje tko ima račun |
| D13 | **Jedna tablica dozvola** za dokumente (`packages/shared/src/document-policy.ts`): server je provodi, a uz svaki dokument šalje popis dopuštenih radnji frontendu | U v2 su provjere bile razbacane i nedosljedne (npr. svaki mentor mogao je mijenjati tuđe dokumente) |
| D14 | Uloge na dokumentu: **owner** (upravlja, briše), **mentor** (uređuje, mijenja status, ocjenjuje), **editor** (piše, predaje i povlači predaju), **viewer** (čita). Admin smije sve. Owner i mentor moraju globalno biti mentori ili admini; mentore i ownere dodaje samo admin | Isto kao v2, samo eksplicitno |
| D15 | Novo u odnosu na v2: student može sam **predati** rad (draft → submitted) i povući predaju; kad je rad `finished` ili `graded`, studentu je tekst samo za čitanje | v2 nije imao predaju od strane studenta ni zaključavanje; lako se mijenja u `document-policy.ts` |
| D16 | Tko nema pravo vidjeti dokument dobiva 404, a ne 403 | Ne može se pogađati koji dokumenti postoje |
| D17 | Korisnik s dokumentima ili zadacima ne može se obrisati, samo onemogućiti; admin ne može sebi oduzeti prava, a sustav uvijek ima barem jednog aktivnog admina | Čuva povijest i sprječava zaključavanje |
| D18 | Službene verzije sprema owner, mentor ili admin (radnja `create_version`); vraćanje verzije je izmjena teksta pa ga smije i editor dok rad nije zaključan | Verzija je točka koju mentor potvrđuje; student ne može "prepisati" povijest |
| D19 | Datoteke: dopuštene samo slike (png, jpg, gif), PDF i LaTeX/tekstualni izvori (UTF-8); sadržaj se provjerava, a ne samo ekstenzija; naziv se svodi na ASCII bez razmaka (da radi u `\includegraphics`) i jedinstven je po dokumentu | Nema HTML-a ni SVG-a (XSS), naziv je siguran za LaTeX i za disk |
| D20 | Datoteke se spremaju izvan web roota pod nasumičnim imenom (`STORAGE_DIR`), poslužuju se samo kroz provjeru dozvola, s `CSP: sandbox` i `nosniff`; inline se prikazuju samo slike i PDF | Popravlja javno dostupne PDF-ove iz v2 |
| D21 | Zadaci na dokumentu vidljivi su svim članovima; dodaju ih owner, mentor i editor, owner i mentor uređuju i brišu sve, ostali samo svoje; osoba kojoj je zadatak dodijeljen smije ga samo zatvoriti ili otvoriti. Osobni zadaci (bez dokumenta) vide samo autor i osoba kojoj je dodijeljen; drugima ih dodjeljuju samo mentori i admini. Tko napusti dokument, gubi tamošnje dodjele | U v2 je svaki mentor mogao uređivati svačiji zadatak, a student nije vidio zadatke dokumenta koje nije sam napravio |
| D22 | Poruke: svatko može pisati svakom aktivnom korisniku (30 poruka u minuti po korisniku); obrisana poruka ostaje kao oznaka „obrisano” bez teksta; „obriši razgovor” skriva povijest samo meni; onemogućenom računu se ne može pisati, ali povijest ostaje | Razgovor ostaje razumljiv obojici, a nitko ne može drugome izbrisati povijest |
| D23 | Kompajliranje pokreću svi članovi osim viewera; PDF čitaju svi članovi. Izolacija u produkciji: `bwrap` + prlimit umjesto Dockera | Docker grupa je ekvivalent root pristupu; bwrap radi kao običan korisnik |
| D24 | Vlastiti y-websocket server (na `y-protocols`) umjesto gotovog paketa | Treba provjera prava po poruci (read-only), prepisivanje imena na kursoru i pohrana u Postgres; gotovi server to ne radi |

## Ciljana arhitektura

```
poligon/
├─ apps/
│  ├─ server/          Express 5 + TypeScript (strict)
│  │  ├─ src/config/       validacija env varijabli (zod), jedan izvor konfiguracije
│  │  ├─ src/db/           Drizzle ORM shema + migracije (PostgreSQL)
│  │  ├─ src/modules/      auth, users, documents, files, tasks, chat, admin, playground, render
│  │  │                    svaki modul: routes → service → repository, + zod sheme za ulaz
│  │  ├─ src/realtime/     Yjs WS (/yjs) i Socket.IO, oba s provjerom sesije i dozvola
│  │  ├─ src/render/       red za kompajliranje + izolirani LaTeX proces
│  │  └─ src/http/         error handler, rate limit, helmet, logiranje (pino), statički SPA
│  └─ web/             React + Vite + TypeScript (strict)
│     ├─ src/design/       tokeni (boje, razmaci, tipografija) izvučeni iz postojećeg CSS-a
│     ├─ src/ui/           primitivne komponente: Button, Modal, Dialog, Table, Toast, Picker...
│     ├─ src/features/     documents, editor, tasks, chat, mentor, admin, profile, playground
│     └─ src/api/          tipizirani klijent + TanStack Query
├─ packages/
│  └─ shared/          zajednički tipovi i zod sheme (API ugovor server ↔ web)
├─ scripts/            migracija MySQL → Postgres, deploy
└─ docs/
```

**Ključne tehnologije:**
- **Baza:** PostgreSQL + Drizzle (migracije u gitu).
- **Sesije:** sesije u Postgresu, kolačić `httpOnly`, `secure`, `sameSite=lax`, rok trajanja 14 dana s produljenjem pri korištenju.
- **Prijava:** Google (`openid-client`, tablica `oauth_accounts` kako bi se kasnije mogli dodati i drugi pružatelji) i lokalni računi (bcrypt; postojeći hashevi ostaju valjani).
- **Realtime:** Yjs s perzistencijom u Postgres (umjesto LevelDB + MySQL), Socket.IO za chat i obavijesti.
- **Kvaliteta:** Vitest + Supertest za backend, Playwright za e2e, ESLint + Prettier, GitHub Actions CI.

---

## Faze

Oznake: `[ ]` nije počelo · `[~]` u tijeku · `[x]` gotovo

### Faza 0: priprema
- [x] 0.1 Analiza postojećeg koda i GitHub issuea, ovaj plan
- [x] 0.2 Podaci o VPS-u (dodatak A): OS, Node, Postgres, TeX Live, proxy, process manager
- [x] 0.3 Monorepo (pnpm workspaces): `apps/server`, `apps/web`, `packages/shared`; stari kod premješten u `legacy/` kao referenca
- [x] 0.4 Alati: TS strict (TypeScript 6, jer typescript-eslint još ne podržava 7), ESLint, Prettier, Vitest, `.editorconfig`, `.env.example`
- [x] 0.5 GitHub Actions: typecheck, lint, test, build na svaki push i PR
- [x] 0.6 Čišćenje repoa: `backend/uploads/` maknut iz gita, novi `.gitignore`

### Faza 1: temelj servera
- [x] 1.1 Konfiguracija: zod validacija env varijabli; server se ne pokreće bez `SESSION_SECRET` i ostalih obaveznih vrijednosti
- [x] 1.2 HTTP sloj: helmet (CSP), rate limit (API, prijava, registracija, email radnje; kompajliranje dolazi s fazom 5), centralni error handler s porukama po poljima, pino logovi, `trust proxy`, provjera Origin zaglavlja (CSRF)
- [x] 1.3 Postgres shema u Drizzleu, preslikana iz `backend/db/schema.sql` i očišćena (FK, indeksi, `timestamptz`, enumi)
- [x] 1.4 Sesije u Postgresu (s `user_id`, IP-om i preglednikom za pregled i opoziv), kolačić `httpOnly` + `SameSite=Lax` + `secure`, novi ID sesije pri prijavi
- [x] 1.5 Auth modul: lokalna prijava i registracija, promjena lozinke, reset lozinke putem maila, Google prijava, odjava
  - [ ] 1.5a Google OAuth klijent u Google Cloud Consoleu (redirect URI `<PUBLIC_URL>/api/auth/google/callback`) i provjera s pravim Google računom
- [x] 1.6 Autorizacija: jedan sloj dozvola (`can(user, action, resource)`) umjesto provjera razbacanih po rutama; testovi za svaku ulogu
- [x] 1.7 Statičko posluživanje SPA builda iz istog procesa (s fallbackom na `index.html`)

### Faza 2: domenski moduli (prijenos iz starog backenda)
- [x] 2.1 Users: profil, smanjeni javni podaci o mentorima i adminima (**#5**), admin CRUD, masovna promjena uloga
- [x] 2.2 Documents: CRUD, uređivači i uloge, status i workflow povijest, ocjenjivanje, vrste dokumenata, audit log
- [x] 2.3 Verzije dokumenata: ručni snapshot s oznakom (owner, mentor, admin), popis, pregled, vraćanje, PDF verzije (snapshot pri renderiranju dolazi u fazi 5; diff kasnije)
- [x] 2.4 Files: upload slika i dokumenata (provjera tipa i veličine, nasumični nazivi na disku), posluživanje **samo** kroz provjeru dozvola
- [x] 2.5 Tasks: CRUD, po dokumentu i po korisniku, kalendar (filtar `from`/`to`), dodjela samo članovima dokumenta
- [x] 2.6 Chat i poruke: razgovori, partneri, nepročitane, brisanje poruke (pošiljatelj, za oboje) i razgovora (samo za sebe); događaji idu na `EventBus` koji će Socket.IO proslijediti (faza 3)
- [x] 2.7 Admin: sesije (pregled i opoziv), statistike, stanje diska i baze, globalni audit log s filtrima; status render servisa se spaja u fazi 5
- [x] 2.8 Playground: kompajliranje za goste s dnevnim limitom po IP-u (`PLAYGROUND_DAILY_LIMIT`, atomarno, provjera na samom kompajliranju; v2 je provjeravao samo na zasebnom endpointu), prijavljeni bez dnevnog limita; svi imaju rate limit po minuti; kraći timeout (30 s)
- [x] 2.9 Javni `/latex-content/:token` endpoint i vanjski renderer (latexonline.cc) nisu preneseni: sve se kompajlira lokalno u sandboxu

### Faza 3: realtime
- [x] 3.1 Yjs WebSocket na `/yjs/:documentId` unutar glavnog servisa; provjera Origin zaglavlja, sesije i prava na dokument; viewer (i student na zaključanom radu) dobiva tekst, ali se njegove izmjene odbacuju; ponovna provjera pri promjeni članova ili statusa i svakih 60 s (odjava, onemogućen račun)
- [x] 3.2 Perzistencija Yjs stanja u Postgres (spojeni updateovi svakih 300 ms, sažimanje nakon 500 zapisa i pri zatvaranju); `latex_content` se sinkronizira iz Yjs stanja; tekst spremljen kroz API ili vraćena verzija stiže u otvorene editore
- [x] 3.3 Awareness: server prepisuje ime i boju korisnika na kursoru (nitko se ne može predstaviti kao netko drugi)
- [x] 3.4 Socket.IO (poruke, status rendera, promjene prava) s istom sesijom; sobe po korisniku i po dokumentu (ulazak samo uz pravo na dokument)
- [ ] 3.5 Ugasiti zasebni `socket/` servis (na VPS-u, pri prelasku na v3)

### Faza 4: frontend ispočetka (izgled ostaje)
- [x] 4.1 Dizajn tokeni iz v2 stilova (`tokens.css`): svijetla i tamna tema, boje sintakse; tema se primjenjuje prije prvog crtanja (`theme-init.js`, bez treptanja)
- [x] 4.2 UI primitivi: Button, polja forme, Modal na `<dialog>` (fokus, Esc, uvijek centriran), `useConfirm`, Toast, Tabs, Avatar, stanja učitavanja/prazno/greška
- [x] 4.3 Layout: Header (navigacija po ulogama, tema, jezik HR/EN, korisnički izbornik), Footer, zaštićene rute (`RequireUser`, `GuestOnly`), lijeno učitavanje stranica
- [x] 4.4 Jedan **UserPicker** (combobox, tipkovnica, debounce) za članove, poruke i zadatke (**#4**); DocumentPicker nije potreban jer se dokument bira iz popisa ili radnog prostora
- [x] 4.5 Stranice: Home, prijava/registracija/zaboravljena lozinka/postavljanje lozinke (Google gumb), Dokumenti (filtri u URL-u, straničenje), radni prostor dokumenta (editor + PDF + datoteke + verzije + zadaci + detalji: članovi, tijek rada, ocjena, povijest, zapis aktivnosti, brisanje), Zadaci (popis i mjesečni kalendar), Profil, Admin, 404; `/mentor` preusmjerava na dokumente
- [x] 4.6 Playground tekst i pogon spremljeni u `localStorage` (**#2**)
- [x] 4.7 Promjena lozinke samo za račune s lozinkom; Google računi dobiju objašnjenje (**#7**)
- [x] 4.8 Chat: fiksni kut, fiksna veličina, neprozirna pozadina, nepročitane poruke, potvrda čitanja, brisanje i čišćenje razgovora, starije poruke pri skrolanju (**#3**)
- [x] 4.9 Admin: pregled (statistike, sustav, LaTeX), korisnici (filtri, skupna promjena uloge, uređivanje, sesije, poveznica za lozinku), vrste dokumenata, zapis aktivnosti, sesije; modal za zadatak prepravljen (**#3**)
- [x] 4.10 LaTeX autocomplete: podaci (LaTeX Workshop, MIT) u jednom lijenom chunku, naredbe prema `\usepackage` u dokumentu, okruženja s automatskim `\end`, `\ref` na labele, `\cite` na ključeve, imena datoteka; bez duplikata (**#6**)
- [x] 4.11 Stanja učitavanja, prazna stanja i greške ujednačeni (`QueryView`)
- Usput: kompajliranje i spremanje verzije prvo zapišu živi Yjs tekst u bazu (inače bi zadnje izmjene, mlađe od 1,5 s, nedostajale); CSP dopušta `blob:` okvire (PDF) i Google slike profila; editor se pokreće sa sadržajem dijeljenog teksta (inače bi se udaljene izmjene primijenile na krive pozicije)

### Faza 5: LaTeX render servis
- [x] 5.1 Interni red s ograničenim paralelizmom (`RENDER_CONCURRENCY`) i spajanjem zahtjeva po dokumentu (najviše jedan koji radi i jedan koji čeka); status ide na `EventBus` (`render.updated`), Socket.IO ga prosljeđuje u fazi 3
- [x] 5.2 Izolacija: `-no-shell-escape`, `openin_any=p`, `openout_any=p` (kroz varijable okoline, jače od `texmf.cnf`), `latexmk -norc`, zaseban radni direktorij, ubijanje cijele grupe procesa na timeout, prlimit (memorija, CPU, veličina datoteka) i `bwrap` (bez mreže, vlastiti pid/user namespace, sustav samo za čitanje); testovi s pravim latexmk-om
  - [ ] 5.2a Na VPS-u: instalirati `bubblewrap`, postaviti `RENDER_SANDBOX=bwrap`, `RENDER_TEX_BIN_DIR` i `RENDER_TEXLIVE_DIR` te provjeriti kompajliranje
- [x] 5.3 `latexmk` (više prolaza, bibliografija; pdflatex, xelatex, lualatex), log parsiran u greške i upozorenja s linijom, cijeli log dostupan zasebno
- [x] 5.4 Keširanje: hash (engine + tekst + datoteke); isti izvor ne kompajlira se ponovno, neuspjeh ne briše zadnji dobar PDF; verzija može spremiti PDF samo ako odgovara tekstu

### Faza 6: migracija podataka i prelazak u produkciju
- [x] 6.1 Skripta MySQL → Postgres (korisnici, dokumenti, verzije, zadaci, poruke, audit log); provjera na kopiji baze
  - `apps/server/src/migrate-v2/`: `cli.ts` (MySQL preko `mysql2`, datoteke iz v2 backend direktorija, tekst iz LevelDB-a v2 socket servera), `run.ts` (sve u jednoj transakciji, samo u praznu bazu), `time.ts` (v2 DATETIME bez zone → UTC, s ljetnim vremenom)
  - `--dry-run` napravi sve pa vrati bazu i obriše kopirane datoteke; ispis broji retke i nabraja napomene (nedostajuće datoteke, lozinke koje nisu bcrypt, dokumenti bez vlasnika, duplikati brojeva verzija, ocjene izvan 1–100, rok prije početka zadatka)
  - Lozinke se prenose (`$2y$` → `$2b$`); sesije, API ključevi i brojači playgrounda ne
  - Tekst dokumenta: iz LevelDB-a kad je tamo noviji nego u MySQL-u (v2 editor nije uvijek spremao natrag)
  - Na VPS-u **prije** gašenja starog socket servisa: zaustaviti ga (LevelDB smije otvoriti samo jedan proces), pa pokrenuti migraciju s `V2_YJS_DIR`
  - Provjeriti zonu v2 MySQL-a (`V2_TIMEZONE`, zadano `Europe/Zagreb`)
- [x] 6.2 Migracija datoteka u novu strukturu uploadova (dio 6.1: provjera sadržaja kao kod uploada, preimenovanje sudara imena uz ispravak referenci u tekstu)
- [x] 6.3 Deploy skripta na VPS-u (`deploy/deploy.sh`): svaki deploy u novi `releases/<commit>` direktorij, `pnpm install --frozen-lockfile`, build, migracije baze, prebacivanje `current` symlinka, restart, health check, automatski povratak na prethodnu verziju ako health check padne
- [x] 6.3a GitHub Actions workflow (`.github/workflows/deploy.yml`, uključuje se varijablom `DEPLOY_ENABLED`; ključ smije samo `deploy <sha>` kroz `deploy/ssh-entry.sh`): na push na `main` CI, zatim deploy (SSH s ograničenim deploy ključem koji smije pokrenuti samo deploy skriptu, ili aaPanel webhook)
- [x] 6.3b aaPanel/nginx vhost (`deploy/nginx.conf`): jedna domena, proxy na Node port, WebSocket upgrade za `/yjs` i `/socket.io`; poddomena za socket više ne treba
- [x] 6.3c `main` grana (naredbe u DEPLOY.md, korak 8; radi vlasnik jer je force push na `main`; zadana grana mora postati `main` da bi se deploy workflow pokretao): trenutno je stara povijest bez zajedničkog pretka sa `scalable-branch`; pri prelasku `main` postaje v3 (staru povijest sačuvati kao tag ili granu)
- [x] 6.4 (napravljeno 2026-12-18 izravno na poligon.live, bez staginga) (plan u DEPLOY.md, „Prelazak s v2 na v3”) Probni rad na poddomeni (npr. staging), zatim prelazak s v2 na v3 i plan povratka ako nešto pukne
  - Isprobano lokalno: prvi deploy, neuspjeli deploy (automatski povratak i brisanje neuspjele verzije), nepoznat commit, ručni `--rollback`, odbijene naredbe kroz SSH ulaz; health check traži baš novi commit (`revision` u `/api/health`)
- [x] 6.5 Ažurirati `docs/` (API, arhitektura, deploy): `docs/v3/ARCHITECTURE.md`, `docs/v3/DEPLOY.md`; stari dokumenti označeni kao v2

### Na VPS-u (radi vlasnik)
- [x] 1.5a Google OAuth klijent; `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` u `.env`
- [ ] 5.2a `bubblewrap`, `RENDER_SANDBOX=bwrap`, `RENDER_TEX_BIN_DIR`, `RENDER_TEXLIVE_DIR`
- [ ] Postavljanje po `docs/v3/DEPLOY.md` (koraci 1–7)
- [ ] Zona v2 MySQL-a (`SELECT @@global.time_zone, NOW(), UTC_TIMESTAMP();`) za `V2_TIMEZONE`
- [ ] 6.4 staging, migracija, prebacivanje; tek nakon migracije ugasiti stari socket servis (3.5)
- [x] 6.3c `main` grana i zadana grana u GitHubu, zatim `DEPLOY_ENABLED=true`
- [ ] Zatvoriti vanjske portove baza i alata; počistiti stare logove

### Faza 7: Poligon+ (u smjeru Overleafa, nakon stabilnog v3)
- [x] Projekti s više datoteka (stablo datoteka, `\input`/`\include`, slike, `.bib`)
- [x] PDF pregled s pdf.js + SyncTeX (klik na PDF skoči na izvor i obrnuto)
- [x] Komentari na tekst i mentorski review (prijedlozi izmjena, praćenje promjena)
- [ ] Povijest verzija s diffom i vraćanjem
- [ ] Predlošci po fakultetu i vrsti rada (završni, diplomski, seminar)
- [ ] Provjera pravopisa (hrvatski i engleski), brojač riječi
- [ ] Upravljanje literaturom (BibTeX, uvoz preko DOI-ja)
- [ ] Izvoz (PDF, ZIP izvora), opcionalna Git sinkronizacija
- [ ] Obavijesti mailom (rokovi zadataka, promjena statusa, nova ocjena)

---

## Sigurnosni nalazi u v2 (što v3 mora riješiti)

| Problem | Gdje u v2 | Rješava |
|---|---|---|
| Yjs socket bez autentikacije: bilo tko može čitati i pisati tuđi dokument | `socket/index.js` | 3.1 |
| Statički `/api/uploads/:id/temp` registriran prije rute s provjerom: PDF-ovi dostupni bez prijave | `backend/src/index.ts:65` | 2.4 |
| Ugrađena rezervna tajna sesije, kolačić bez `secure`, sesija traje 5 godina | `backend/src/index.ts:94` | 1.1, 1.4 |
| LaTeX bez eksplicitne izolacije (čitanje datoteka sa servera, shell escape) | `backend/src/render/localRenderer.ts` | 5.2 |
| IP adresa iz `x-forwarded-for` bez provjere | `backend/src/index.ts` | 1.2 |
| Javni endpoint s LaTeX sadržajem za vanjski renderer | `/latex-content/:token` | 2.9 |
| Korisnički upload commitan u git | `backend/uploads/6/` | 0.6 |
| Svaki AAI@EduHr korisnik s pripadnošću `staff` automatski postaje admin | `backend/src/routes/auth.routes.ts` | 1.5 (D11, AAI uklonjen) |
| Slabe generirane lozinke (6 slova + 4 znamenke, `Math.random`) poslane mailom | `backend/src/services/user.service.ts` | 1.5 (D10) |
| Greške s detaljima iz baze vraćane klijentu (`details: err`) | većina ruta | 1.2 |
| Nema rate limita na prijavi, registraciji i kompajliranju | sve rute | 1.2 |

## GitHub issues

| Issue | Opis | Rješava |
|---|---|---|
| #2 | Playground ne preživi osvježavanje | 4.6 |
| #3 | CSS problemi (zadaci, chat, admin overlay) | 4.8, 4.9 |
| #4 | Nekonzistentni selektori dokumenata | 4.4 |
| #5 | API za podatke o korisnicima vraća grešku umjesto smanjenih podataka | 2.1 (riješeno u v3) |
| #7 | Promjena lozinke vidljiva i ne-lokalnim korisnicima | 4.7 |

## Otvorena pitanja

- Hitne zakrpe za produkciju (v2) dok v3 nije gotov: treba li ih raditi zasebno na `scalable-branch`?
- Staging okruženje na VPS-u: poddomena za probni rad v3?
- Treba li u v3 zadržati vanjski renderer (latexonline.cc) ili ga potpuno ukloniti?
- Gdje točno radi Postgres (Docker, aaPanel, drugi port)? Klijent je instaliran, ali server ne sluša na standardnom socketu.
- Disk je ~86 % pun: treba počistiti prije stagea i builda (Docker image, stari buildovi, logovi).
- Deploy preko GitHub Actions + SSH ili preko aaPanel Git Managera/webhooka? (Preporuka: Actions, jer deploya samo ako testovi prođu.)

---

## Dodatak A: što treba saznati o VPS-u

Rezultati se **ne upisuju ovdje** (javni repo), nego se šalju u razgovoru; ovdje se zapisuje samo sažetak
bez osjetljivih podataka (npr. "Ubuntu 24.04, Node 22, Postgres 16, nginx, pm2, TeX Live 2024").

**Sažetak (2026-12-17):**
- Ubuntu 22.04, 4 CPU, 8 GB RAM (~60 % zauzeto), disk ~86 % pun
- aaPanel upravlja Node projektima (Node 24, pnpm, PM2); v2 radi kao dva projekta (app + zasebni socket)
- Docker 29 dostupan; `systemd-run` i `prlimit` dostupni; bubblewrap i firejail nisu instalirani
- TeX Live 2025 (pdflatex, xelatex, lualatex, latexmk, biber); `shell_escape=p` (ograničeni), `openin_any` je 2026-12-17 promijenjen s `a` na `p` (TeX više ne smije čitati datoteke izvan radnog direktorija)
- MariaDB 10.11 radi (izvor za migraciju); **PostgreSQL 18** radi na hostu kroz aaPanel (socket u `/tmp`), u njemu se radi nova baza i korisnik za Poligon
- v3 server se veže samo na `127.0.0.1`; javni promet ide isključivo kroz nginx
- nginx dolazi s aaPanelom; v2 vhost već proxya `/socket.io/` i `/yjs/` s WebSocket upgradeom na glavni upstream, a zasebna socket poddomena ide na Yjs servis
- v2 se deploya ručno (na serveru su samo `dist`, `public` i `node_modules`, bez git repozitorija)
- Disk: najveći potrošači su Docker image (drugi projekti) i logovi (`/var/log` i web logovi, zajedno ~6 GB)

## Dnevnik

| Datum | Što je napravljeno |
|---|---|
| 2026-12-17 | Analiza v2 koda i issuea, plan v3, grana `v3` |
| 2026-12-17 | Prvi podaci o VPS-u; odluke D5, D7, D8, D9; plan automatskog deploya |
| 2026-12-17 | Hitna zakrpa na produkciji: TeX `openin_any=p`; pronađen Postgres na hostu |
| 2026-12-17 | Faza 0: monorepo, kostur servera (config, helmet, pino, SPA, health, testovi) i weba, ESLint/Prettier, CI |
| 2026-12-17 | Faza 1: Drizzle shema i migracije, sesije u Postgresu, auth modul (lokalno + SAML), rate limit, CSRF provjera, 41 test na pravoj bazi; CI dobio Postgres 18 |
| 2026-12-17 | AAI@EduHr zamijenjen Google prijavom (OIDC + PKCE); tablica `oauth_accounts`; init migracija regenerirana (još nije bila u produkciji); 44 testa |
| 2026-12-17 | Faza 2.1 i 2.2: Users i Documents moduli, pravila dozvola u shared paketu, 97 testova |
| 2026-12-17 | Popravak za Postgres 18 (RESTRICT vraća kod 23001) |
| 2026-12-17 | Faza 2.3 i 2.4: verzije dokumenata, datoteke i pohrana; brisanje dokumenta čisti datoteke s diska; 115 testova |
| 2026-12-17 | Faza 2.5: zadaci (dokument i osobni), pravila `create_task` i `manage_tasks`, filtri za kalendar; 127 testova |
| 2026-12-17 | Faza 2.6: izravne poruke, `conversation_clears`, `EventBus`; 135 testova |
| 2026-12-17 | Faza 2.7: admin pregled; vlasnik rekao da se faze nastavljaju bez pitanja dok god ne treba ništa na VPS-u |
| 2026-12-17 | Faza 5 (prije 2.8, jer playground ovisi o njoj): render servis, sandbox testovi s pravim TeX-om, TeX u CI-ju |
| 2026-12-17 | Faza 2.8 i 2.9: playground s dnevnim limitom; faza 2 zatvorena |
| 2026-12-17 | Faza 3: realtime u glavnom servisu (Yjs + Socket.IO), testovi s pravim y-websocket i socket.io klijentima |
| 2026-12-17 | Faza 4: novi frontend; ispravljeno: flush Yjs teksta prije rendera/verzije, početni sadržaj editora, sažetak greške iz tuđeg paketa; 182 testa |
| 2026-12-18 | Faza 6.1 i 6.2: migracija v2 → v3 s datotekama i LevelDB tekstom; provjera na MariaDB-u sa v2 shemom; 190 testova |
| 2026-12-18 | Faza 6.3–6.5: deploy skripta, SSH ulaz, deploy workflow, systemd, nginx, dokumentacija; `revision` u health checku; shellcheck u CI-ju |
| 2026-12-18 | Prelazak: v3 servis na VPS-u, migracija v2 podataka (ispravak imena datoteka s krivim kodiranjem), poligon.live prebačen na v3; stari Node projekti uklonjeni iz aaPanela |
| 2026-12-18 | Tekst iz v2 editora: v2 je pisao u Y.Text `latex`, ne `codemirror`; alat `live-text-cli` uspoređuje i vraća tekst (uz spremanje verzije prije); LuaLaTeX: `openin_any=r` unutar bwrap/docker izolacije jer TeX Live 2024+ primjenjuje `p` i na Lua `io.open` |
| 2026-12-18 | Vraćena v2 ponašanja: `user_preferences` API (zadnja ruta, zadnji dokument, kursor/skrol/ploča po dokumentu, najviše 50), povratak na zadnju stranicu pri otvaranju `/`, Ctrl+S (provjera spremljenosti), Ctrl+E kompajliranje, Tab prihvaća prijedlog, `\insertimage`, izbornik desno, animacije harmonike i stranica, zapamćeni filtri zadataka; 181 test |
| 2026-12-18 | Produkcija: „Potrebna je prijava” na popisima. Uzrok: frontend nije primijetio da je sesija na poslužitelju istekla (`/auth/me` u memoriji); sad svaki 401 ponovno provjerava sesiju i vodi na prijavu. Cache proxyja provjeren i isključen; API ipak šalje `Cache-Control: private, no-store`; `live-text-cli` čita LevelDB iz privremene kopije (dovoljno pravo čitanja, ne smeta mu LOCK) |
| 2026-12-18 | Odjava: zaglavlje je ostajalo „prijavljeno” do osvježavanja (`queryClient.clear()` je maknuo upit koji zaglavlje prati); sad se korisnik prvo postavlja na odjavljenog, a nakon odjave ide se na početnu |
| 2026-12-18 | Prijava nije radila: aaPanel „Proxy” ne šalje `X-Forwarded-Proto`, pa se `secure` kolačić sesije nije postavljao. Zahtjev s loopbacka bez tog zaglavlja sad se smatra HTTPS-om (aplikacija sluša samo na 127.0.0.1) |
| 2026-12-18 | LuaLaTeX je bio spor jer je luaotfload pri svakom kompajliranju gradio bazu fontova iz cijelog TeX Livea: servis je sad gradi jednom (izvan sandboxa, bez korisničkog dokumenta), a svako kompajliranje dobiva svoju kopiju. Nakon prijave bez `?next=` povratak na zadnju stranicu, dokument samo ako mu korisnik još smije pristupiti |
| 2026-12-18 | Brže kompajliranje: pomoćne datoteke (.aux, .toc, .fdb_latexmk…) čuvaju se u memoriji po dokumentu i pogonu, pa obična izmjena teksta treba jedan TeX prolaz umjesto dva (lokalno 767 → 344 ms); nakon neuspjeha se zaboravljaju |
| 2026-12-18 | XeLaTeX/LuaLaTeX: sandbox sad vidi sistemski cache fontconfiga (bez njega XeLaTeX pri svakom pokretanju pretražuje sve fontove); cache za LuaLaTeX uz bazu imena sadrži i već pretvorene uobičajene fontove (lokalno 1,3 → 0,65 s) |
| 2026-12-18 | Alat za mjerenje kompajliranja na serveru (`dist/render/bench-cli.js [id]`): isti sandbox i postavke kao servis, ništa ne mijenja. LuaLaTeX: predgrijavanje fontova pokriva sve veličine Latin Moderna, pa izmjena teksta ne traži drugi prolaz (lokalno 1,6 → 0,8 s) |
| 2026-12-18 | Mjerenje na VPS-u: nema steala ni čekanja diska, ali je svaki korak 3–4× sporiji nego lokalno (spor CPU, velik TeX Live). LuaLaTeX sad uči fontove koje dokument treba, a cache ih nema: iz radnog direktorija uzima samo ime fonta, a pretvorbu radi servis izvan sandboxa (najviše 40 fontova po procesu). Alat za mjerenje mjeri i dijelove pokretanja, steal, preambulu i razloge ponovnog prolaza |
| 2026-12-18 | Mjerenje na VPS-u završeno. Izmjena teksta: pdflatex 2,5 s, XeLaTeX 3,5 s, LuaLaTeX 6,4 s; prvo kompajliranje dokumenta 5–7 s. VPS je 3–4× sporiji od razvojnog okruženja (bez steala i čekanja diska). Otvoreno: LuaLaTeX na VPS-u i dalje radi drugi prolaz jer `lmroman12-regular` ne ulazi u zajednički cache (pretvorba koju radi servis tamo ne uspijeva, lokalno uspijeva); odgođeno |
| 2026-12-18 | 6.3c: `main` je prepisan granom v3 (prije: `8e37b09`, stara v2 povijest; čuva se kao grana `v2-main-final`, `scalable-branch` ostaje). Tagove i zadanu granu postavlja vlasnik u GitHubu |
| 2026-12-18 | Automatski deploy uključen: push na `main` → CI → deploy preko SSH ključa koji smije samo `deploy <commit>` |
| 2026-12-18 | Povijest statusa i zapis aktivnosti (dokument i admin): pretraga, filteri (radnja, korisnik, vrsta objekta, datumi), redoslijed, stranice i čitljivi detalji. Prijava je mala kartica u sredini, gumb za Google uvijek se vidi (isključen dok Google nije podešen), gumb „Spremi ocjenu” poravnat |
| 2026-12-18 | Vraćena mentorska stranica `/mentor` (mentori i admini): brojevi po statusu, popis s pretragom (naslov, sažetak, #ID), vrstom, redoslijedom i stranicama; desno cijelo upravljanje odabranim dokumentom (podaci, status i ocjena, članovi, zadaci, verzije, datoteke, povijest, brisanje). Vraćen javni link na zadnji PDF (`/d/<token>`): uključuju ga vlasnik i mentori, može se zamijeniti ili isključiti. Stari v2 linkovi ne rade (token je sad nasumičan, ne izveden iz ID-a). Migracija `0005_share_links` |
| 2026-12-18 | Admin panel proširen. Novi odjeljci: **Dokumenti** (svi dokumenti, brojevi po statusu, pretraga po naslovu, sažetku, članu ili #ID-u, filteri vrsta, jezik, ocjena, stanje PDF-a, javni link, član; redoslijed po izmjeni, veličini, broju datoteka, verzija ili članova; ljudi, datoteke, verzije, zadaci i zadnje kompajliranje u tablici), **Datoteke** (sve učitane datoteke, zbroj po vrsti i ukupno, filteri veličina i tko je učitao, preuzimanje i brisanje), **Verzije** (sve spremljene verzije, filteri PDF, autor i datumi, preuzimanje PDF-a). Korisnici: filteri način prijave, potvrđen email, aktivnost i jezik, redoslijed, broj dokumenata i sesija. Sesije: pretraga, filter neaktivnosti, redoslijed, odjava korisnika sa svih uređaja. Pregled: aktivnost po danima (14/30/90 dana), stanje kompajliranja, najveći dokumenti, pločice vode na pripadne popise |
| 2026-12-18 | Chat iznova: gumb se povlači na bilo koju visinu uz lijevi ili desni rub, prozor se povlači za zaglavlje, mijenja veličinu iz kuta, povećava (dvoklik na zaglavlje) i vraća uz gumb; sve ostaje unutar ekrana i pamti se. Animacije otvaranja, poruka i značke (isključene uz „smanji pokrete”). Tihi zvuk nove poruke (bez audio datoteke) s gumbom za utišavanje, pregled nove poruke uz gumb, broj nepročitanih u naslovu taba. Razgovori: pretraga i filter nepročitanih. Poruke: odvajanje po danima, oznaka „Nove poruke”, grupiranje, vrijeme i ✓✓ s vremenom čitanja, kopiranje, emoji, polje koje raste, nedovršen tekst ostaje po razgovoru, gumb na zadnju poruku, Esc zatvara. Na mobitelu prozor preko cijelog ekrana |
| 2026-12-18 | Google prijava uključena u produkciji i provjerena |
| 2026-12-18 | 7.1 Projekti s više datoteka. U editoru lijevo stablo projekta: `main.tex` i sve datoteke po mapama (`poglavlja/uvod.tex`, najviše 3 razine). Nova prazna datoteka, učitavanje u mapu (gumb ili povlačenje na mapu), premještanje povlačenjem među mapama, preimenovanje, brisanje. Tekstualne datoteke (`.tex`, `.bib`, `.sty`, `.cls`, `.bst`, `.txt`, `.csv`) otvaraju se u editoru i uređuju uživo kao glavni tekst (svaka ima svoj undo); slike i PDF-ovi se prikazuju. Uz datoteku se vide točkice onih koji je trenutno uređuju i broj grešaka iz zadnjeg kompajliranja; klik na grešku otvara pravu datoteku i redak. Kompajliranje zadržava mape, pa rade `\input{poglavlja/uvod}`, `\include`, `\includegraphics{slike/graf}` i `\bibliography`. Dovršavanje imena datoteka prema naredbi, a `\ref` i `\cite` vide oznake i `.bib` ključeve iz svih datoteka. Verzije i dalje spremaju samo glavni tekst |
| 2026-12-18 | 7.2 PDF pregled iznova, s pdf.js umjesto preglednikova ugrađenog: stranice se crtaju kad dođu na ekran, tekst se može označiti i kopirati, povećanje (gumbi, izbornik, Ctrl + kotačić, pamti se), skok na stranicu, preuzimanje. Novi PDF nakon kompajliranja zamjenjuje stari bez skakanja na vrh. SyncTeX: kompajliranje sprema `.synctex.gz` uz PDF (migracija `0006_synctex`), server ga čita vlastitim parserom (provjeren prema alatu `synctex` iz TeX Livea). Dvoklik na tekst u PDF-u otvara pravu datoteku projekta i označi redak; gumb „U PDF” ili Alt+Enter u editoru pokazuje i kratko istakne redak s kursorom u PDF-u. Radi i za datoteke uključene s `\input`/`\include`. Isti preglednik i u Playgroundu |
| 2026-12-18 | 7.3 Komentari na tekst i mentorski pregled. Označi tekst u editoru → „Komentiraj” ili „Predloži izmjenu”; komentar je vezan uz tekst (Yjs relativne pozicije), pa ostaje na mjestu dok drugi pišu, i radi u svim datotekama projekta. Označeni tekst je istaknut, a prijedlog se u editoru vidi kao precrtano i novo; klik otvara nit. Kartica „Komentari” uz PDF: filter otvoreni/riješeni/svi, odgovori, uređivanje, brisanje, „Riješeno”/„Ponovno otvori”. Prijedlog izmjene prihvaća onaj tko smije uređivati tekst: server ga upisuje u živi dokument (svi ga odmah vide), a odbija ako se tekst u međuvremenu promijenio. Komentirati smiju svi članovi (i čitatelji, i student na završenom dokumentu), vlasnik i mentor brišu tuđe komentare. Prihvaćanje, odbijanje i brisanje tuđeg komentara upisuju se u povijest. Migracija `0007_comments` |
| 2026-12-18 | Admin „Pošalji poveznicu za lozinku” javljao je samo „Greška na poslužitelju” kad SMTP odbije poruku. Sada se vidi jasna poruka da email nije poslan, a točan razlog SMTP poslužitelja upisuje se u log servera |
