# Poligon v3: postavljanje na VPS i automatski deploy

> Repozitorij je javan. U ovaj dokument ne upisivati IP adrese, lozinke, ključeve ni stvarne putanje
> s VPS-a. Ovdje se koristi `/srv/poligon` i korisnik `poligon-app` kao primjer; zamijeni svojim.

## Kako radi

```
push na main ──► CI (lint, testovi, build) ──► Deploy workflow ──ssh──► ssh-entry.sh ──► deploy.sh <commit>
```

`deploy.sh` na VPS-u:

1. dohvati `main` u `repo.git` i provjeri da je traženi commit na toj grani
2. raspakira ga u `releases/.build-<commit>`, upiše `REVISION`, poveže `shared/.env`
3. `pnpm install --frozen-lockfile` i `pnpm build`; tek tad direktorij postaje `releases/<commit>`
4. pokrene migracije baze
5. prebaci `current` na novu verziju i restarta servis
6. čeka da `/api/health` javi baš taj commit; ako ne javi, vrati `current` na prethodnu verziju,
   restarta je i obriše neuspjelu
7. čuva zadnjih 5 verzija i osvježi `bin/deploy.sh` i `bin/ssh-entry.sh`

Ručni povratak na prethodnu verziju: `/srv/poligon/bin/deploy.sh --rollback`.
Migracije baze se pritom **ne vraćaju**, pa se pišu tako da i prethodna verzija radi s novom shemom
(dodavanje stupaca i tablica; brisanje tek u sljedećem izdanju).

Sve što skripta radi zapisuje se u `/srv/poligon/deploy.log`.

```
/srv/poligon/
  bin/deploy.sh, bin/ssh-entry.sh
  repo.git/
  releases/<commit>/
  current -> releases/<commit>
  shared/.env          (chmod 600)
  shared/storage/      (STORAGE_DIR; ovo se backupira)
  deploy.env           (neobavezno: REPO_URL, DEPLOY_BRANCH, SERVICE_NAME, RESTART_CMD, HEALTH_URL, KEEP_RELEASES)
```

## Jednokratno postavljanje (radi vlasnik na VPS-u)

### 1. Korisnik, Node, pnpm

Aplikacija radi pod vlastitim korisnikom **bez** sudo prava i bez `docker` grupe (upad u aplikaciju
ne smije značiti root na serveru).

```bash
sudo useradd --system --create-home --home-dir /srv/poligon --shell /bin/bash poligon-app
```

Node 24 (vidi `.nvmrc`) instalira se samo za tog korisnika, u `/srv/poligon/.node`; sistemski Node
i ostali servisi ostaju kakvi jesu. `deploy.sh` i `poligon.service` koriste taj Node.

```bash
# heredoc, a ne sudo -i s -c: sudo -i spoji retke u jedan i proširi $ prije pokretanja
cd /tmp && sudo -u poligon-app -H bash <<'EOF'
set -e
case "$(uname -m)" in x86_64) A=x64;; aarch64) A=arm64;; *) echo "nepoznata arhitektura"; exit 1;; esac
U=https://nodejs.org/dist/latest-v24.x
F=$(curl -fsSL $U/SHASUMS256.txt | grep -oE "node-v24\.[0-9.]+-linux-$A\.tar\.xz" | head -n1)
cd /tmp && curl -fsSLO "$U/$F"
curl -fsSL $U/SHASUMS256.txt | grep " $F\$" | sha256sum -c -
mkdir -p ~/.node && tar -xJf "$F" -C ~/.node --strip-components=1 && rm "$F"
export PATH="$HOME/.node/bin:$PATH"   # corepack se pokreće s node iz PATH-a
corepack enable
echo 'export PATH="$HOME/.node/bin:$PATH"' >> ~/.profile
node --version
EOF
```

### 2. Baza

U Postgresu (aaPanel ili `sudo -u postgres psql`):

```sql
CREATE ROLE poligon LOGIN PASSWORD '<jaka lozinka>';
CREATE DATABASE poligon OWNER poligon;
```

### 3. LaTeX

```bash
sudo apt-get install -y bubblewrap latexmk
```

TeX Live je već na serveru; u `.env` idu `RENDER_SANDBOX=bwrap`, `RENDER_TEX_BIN_DIR` (direktorij s
`pdflatex`) i `RENDER_TEXLIVE_DIR` (korijen instalacije). Provjera nakon prvog deploya:
Admin → Pregled, odjeljak Sustav, mora pisati „latexmk (bwrap)”.

Za LuaLaTeX servis pri pokretanju sam izgradi bazu imena fontova (`luaotfload-tool --update`) u
`STORAGE_DIR/cache/luaotfload`. Prvi put to traje nekoliko minuta; dok ne završi, LuaLaTeX je spor
kao da cachea nema. Nakon instalacije novih fontova obriši taj direktorij, pokreni `fc-cache -f` (kao root,
za XeLaTeX) i restartaj servis.

### 4. Konfiguracija

```bash
sudo -u poligon-app mkdir -p /srv/poligon/{bin,releases,shared/storage}
sudo -u poligon-app cp apps/server/.env.example /srv/poligon/shared/.env   # iz klona repozitorija
sudo chmod 600 /srv/poligon/shared/.env
```

U `shared/.env` obavezno:

| Varijabla | Vrijednost |
|---|---|
| `NODE_ENV` | `production` |
| `HOST`, `PORT` | `127.0.0.1` i port na koji gleda nginx |
| `PUBLIC_URL` | javni URL, npr. `https://poligon.live` |
| `DATABASE_URL` | baza iz koraka 2 |
| `SESSION_SECRET` | `openssl rand -base64 48` |
| `STORAGE_DIR` | `/srv/poligon/shared/storage` (apsolutno, jer se release direktorij mijenja) |
| `WEB_DIST_DIR` | ostaviti `../web/dist` |
| `MAIL_*` | SMTP (bez njega nema verifikacije emaila ni resetiranja lozinke) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | iz Google Cloud Console; redirect URI `<PUBLIC_URL>/api/auth/google/callback` |
| `RENDER_*` | korak 3 |

Ako port nije 5000, u `/srv/poligon/deploy.env` dodaj `HEALTH_URL=http://127.0.0.1:<port>/api/health`.

### 5. Skripte i servis

```bash
cd /tmp && git clone --depth 1 https://github.com/thedanielbatinicproject/poligon.git poligon-src
sudo install -o poligon-app -g poligon-app -m 755 poligon-src/deploy/deploy.sh poligon-src/deploy/ssh-entry.sh /srv/poligon/bin/
sudo cp poligon-src/deploy/poligon.service /etc/systemd/system/poligon.service   # prilagodi putanje i korisnika
sudo systemctl daemon-reload
sudo systemctl enable poligon
```

Korisnik `poligon-app` smije restartati samo taj servis (`sudo visudo -f /etc/sudoers.d/poligon-deploy`):

```
poligon-app ALL=(root) NOPASSWD: /usr/bin/systemctl restart poligon
```

Prvi deploy ručno (commit s `main`):

```bash
sudo -iu poligon-app /srv/poligon/bin/deploy.sh <puni sha commita>
```

### 6. Deploy ključ za GitHub

Na svom računalu (ne na serveru):

```bash
ssh-keygen -t ed25519 -N "" -C github-deploy -f poligon-deploy
```

Na serveru, u `/srv/poligon/.ssh/authorized_keys` (direktorij `700`, datoteka `600`, vlasnik `poligon-app`),
jedan red, sadržaj `poligon-deploy.pub` iza prefiksa:

```
command="/srv/poligon/bin/ssh-entry.sh",restrict ssh-ed25519 AAAA... github-deploy
```

Tim ključem se ne može dobiti shell ni prosljeđivati portove; prihvaća se samo `deploy <commit>`.

U GitHubu, Settings → Environments → `production` (po želji: Deployment branches → samo `main`):

| Secret | Sadržaj |
|---|---|
| `DEPLOY_HOST` | adresa servera |
| `DEPLOY_PORT` | SSH port (prazno = 22) |
| `DEPLOY_USER` | `poligon-app` |
| `DEPLOY_KEY` | cijeli privatni ključ `poligon-deploy` |
| `DEPLOY_KNOWN_HOSTS` | izlaz `ssh-keyscan -p <port> <adresa>` (provjeri otisak!) |

Zatim Settings → Secrets and variables → Actions → Variables: `DEPLOY_ENABLED` = `true`.
Privatni ključ nakon toga obriši s računala.

### 7. nginx (aaPanel)

Sadržaj `deploy/nginx.conf` ide u konfiguraciju stranice umjesto starih proxy pravila (port
uskladiti s `PORT`). Poddomena za stari socket server više ne treba.

### 8. Glavna grana

GitHub pokreće `workflow_run` samo iz workflowa na **zadanoj** grani. Prelazak (6.3c):

```bash
git fetch origin
git push origin origin/main:refs/tags/v2-main-final            # stara povijest ostaje kao tag
git push origin origin/scalable-branch:refs/tags/v2-scalable-final
git push --force-with-lease=main origin origin/v3:main
```

Zatim Settings → General → Default branch: `main`, i po želji pravilo zaštite za `main`
(obavezan CI prije mergea). Od tada se radi na granama i merga u `main`; svaki merge ide u produkciju.

## Prelazak s v2 na v3 (6.4)

v2 se ne mijenja ni u jednom koraku, pa je povratak uvijek moguć.

**Proba (staging).** Druga baza (npr. `poligon_staging`), drugi port i poddomena, isti postupak kao gore.
Migracija iz v2 na staging bazu, pa provjera prijave starim lozinkama, dokumenata, slika i PDF-ova.

**Migracija.** MySQL korisnik za migraciju treba samo `SELECT`. v3 baza mora biti prazna (samo
migracije sheme; nitko se ne smije registrirati prije migracije).

```bash
# 1. zaustaviti v2 (backend i socket server); LevelDB smije otvoriti samo jedan proces
# 2. backup: mysqldump v2 baze + tar v2 uploads/ i yjs-data/
# 3. zona v2 MySQL-a: SELECT @@global.time_zone, NOW(), UTC_TIMESTAMP();  (za V2_TIMEZONE)
cd /srv/poligon/current/apps/server   # kao poligon-app: sudo -iu poligon-app
export V2_DATABASE_URL='mysql://<korisnik>:<lozinka>@127.0.0.1:3306/<baza>'
export V2_BACKEND_DIR=<v2 backend direktorij>     # sadrži uploads/
export V2_YJS_DIR=<v2 socket/yjs-data>
~/.node/bin/node --env-file=.env dist/migrate-v2/cli.js --dry-run   # pročitati napomene
~/.node/bin/node --env-file=.env dist/migrate-v2/cli.js
```

Prenosi se: korisnici s lozinkama, tipovi, dokumenti (tekst iz LevelDB-a ako je noviji), članovi,
verzije s PDF-ovima, povijest statusa, datoteke, zadaci, poruke i audit log. Ne prenose se sesije
(svi se ponovno prijave), API ključevi ni playground brojači.

**Prebacivanje.** nginx domene na v3, Google redirect URI na domenu, provjera, pa gašenje v2 servisa
i zatvaranje vanjskih portova baza i alata (`ufw deny`).

**Povratak.** nginx natrag na v2 i pokrenuti v2 servise. Ono što je u međuvremenu napravljeno u v3
ne postoji u v2.
