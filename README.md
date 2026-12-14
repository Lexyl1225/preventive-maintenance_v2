# EPM System v2 — Electrical Preventive Maintenance

Self-hosted system for PM records, load balancing, megger (insulation resistance) tests, PM checklists
with Bills of Materials, store lists and site photos/videos. **No Firebase**: users, authentication and all data live in your own
MySQL database behind a Python API. A built-in user manual is available in the app at `/help`.

```
┌──────────────┐  same origin  ┌───────────────────────┐        ┌──────────────┐
│ React SPA    │──────────────▶│ nginx  (web)          │  /api  │ FastAPI      │──▶ MySQL 8
│ (Vite build) │   cookies     │ static files + proxy  │───────▶│ (backend)    │──▶ uploads/ (disk)
└──────────────┘               └───────────────────────┘        └──────────────┘──▶ SMTP (reset + BOM e-mails)
                                         stores ── /api/v1/public/bom/{token} (30-day PDF link, no sign-in)
```

| Layer     | Stack |
|-----------|-------|
| Frontend  | React 19, TypeScript, Vite, Tailwind CSS 4, Motion (Framer Motion), TanStack Query, React Router, Recharts |
| Backend   | Python 3.12+, FastAPI, SQLAlchemy 2, Pydantic 2, Alembic, Argon2id, PyJWT, fpdf2 + Pillow (BOM PDFs) |
| Database  | MySQL 8 (existing `pm_db1` is migrated in place; legacy tables are kept as `legacy_*`) |

---

## EPM System and Project Tracker UI
<img src="/images/epm-system-p1.png" width="50%"><img src="/images/epm-system-p2.png" width="50%">

## Gannt Chart
<img src="/images/epm-system-p3.png" width="50%"><img src="/images/epm-system-p4.png" width="50%">


## What changed (v1 → v2)

### Firebase removed
| v1 (PHP + Firebase) | v2 |
|---|---|
| Firebase Auth sign-in, PHP session fallback | Own auth: e-mail + password, Argon2id hashes |
| Admin = Firebase custom claim `admin` | `users.role` (`admin` / `user`), enforced by the API |
| `reauthenticateWithCredential` before adding records | `POST /auth/verify-password` (same UX) |
| Sign-up authorised by typing another user's password | Admins create users and send invite links |
| Firebase Realtime DB + localStorage copies | MySQL is the only source of truth (drafts of unsaved forms stay in the browser) |
| Firebase SDK + API key on 13 pages | Gone |

### Security fixes
- **Every API endpoint now requires authentication.** In v1 the PHP API was open: anyone who knew the URL could read or delete all records.
- Session = 15-minute JWT in an httpOnly cookie, plus a rotating refresh token (7 days, or 30 with "keep me signed in"). Refresh tokens are stored hashed. If an old token is reused, the whole session is revoked as a stolen-token defence.
- CSRF protection: the CSRF cookie must be echoed back in a header. Cookies are SameSite and Secure in production.
- Logins are rate-limited (app and nginx). An account locks for 15 minutes after 10 failed attempts. Error messages never reveal whether an account exists.
- Password reset: single-use link valid for 45 minutes (configurable 30–60). Only the token's hash is stored, a new link invalidates older ones, and a reset signs out every device.
- Deletes are admin-only **soft deletes** with restore. An audit log records sign-ins, changes and deletions.
- Uploads: file type checked by its actual bytes as well as its extension, a size limit, and files served only to signed-in users. "Deleted by" is taken from the session, not a client header that can be faked.
- No secrets in code. The DB password, JWT key and SMTP credentials all come from `.env`.
- Bugs fixed:
  - Updating a maintenance record (`PUT`) always failed in v1.
  - The full-load test showed `NaN` for delta and split-phase circuits (`Math.SQRT3` doesn't exist in JavaScript).
  - Two equipment options shared the same value.
  - The CSV export left the "performed by" column empty.

### Database schema (Alembic-managed)
- `users`: uuid, e-mail (unique), role, password_hash (empty means "must set a password"), is_active, lockout fields, timestamps.
- `refresh_tokens`, `auth_tokens` (reset/invite) and `audit_log`.
- Record tables use snake_case columns, real `DATE` types (the checklist date used to be text), and `created_by_id` / `updated_by_id` foreign keys plus `deleted_at`:
  - `maintenance_records`
  - `load_balancing_records`
  - `megger_tests` (header fields were lifted out of the JSON blob)
  - `pm_checklists`
  - `store_lists`
- `maintenance_uploads` has a real foreign key to its record (`ON DELETE SET NULL`).
- PM records, load balancing, megger tests and checklists carry `archived_at` / `archived_by_id` / `archive_reason` (migrations 0005–0006).
- Bills of Materials (migration 0007):
  - `boms`: one per checklist, with status `draft`/`final`, revision, store e-mail and CC, and sign-off.
  - `bom_items`: name, part no., quantity, unit, optional unit cost, linked finding and photo.
  - `bom_images`: material photos stored under `uploads/`.
  - `bom_links`: e-mailed download links. Only the SHA-256 hash of each token is stored, with expiry, revocation and a download counter.
- Derived totals (phase totals, kVA, store-list counts) are **recomputed on the server** on every save.
  Delta kVA = (I<sub>L1-L2</sub>·V<sub>L1-L2</sub> + I<sub>L1-L3</sub>·V<sub>L1-L3</sub> + I<sub>L2-L3</sub>·V<sub>L2-L3</sub>) ÷ 1000 (migration 0004 recomputed existing rows).

### Frontend
- Modern UI: dark/light theme, maintenance graphics (animated gears, panel board, meter, checklist), page transitions, animated KPIs, charts and micro-interactions.
- Respects the OS "reduce motion" setting.
- All modules from v1 are ported, with the calculations moved into unit-tested modules:
  - PM records (filters, CSV, print, attachments)
  - Load balancing (phase bars, imbalance, rebalancing suggestions, neutral vector sum, full-load test, CSV import/export)
  - Megger (per-circuit columns, automatic Passed/Failed at < 350 MΩ)
  - PM checklist, store list (automatic brand numbering), performance podium/charts
  - Photo/video gallery with trash
- Every form has a print/PDF view.
- Unsaved new forms autosave as drafts in the browser.

### Added since v2.0
- **Archive** (admin) for PM records, load balancing, megger tests and checklists:
  - Archive one record, a selection, or everything before a date, with an optional reason and a preview count.
  - Archived records are read-only and live in an Archive tab.
  - They are excluded from the dashboard's active and overdue counts and from the Top Performers (Performance) counts.
  - The Archive tabs for PM records, load balancing, megger tests and checklists group archived records into year and month folders (by the record date).
  - Unarchive returns them to the active list.
- **Bill of Materials** for checklists with NOT OK items:
  - Draft → Finalize, which freezes a branded PDF revision and e-mails the store a secure 30-day link.
  - Reopen and re-finalize as revision 2, 3…, Resend for a fresh link, and a per-link download history.
  - Photos per item, and optional costs with an estimated total.
- **User manual** at `/help`: 17 chapters, searchable contents, and a print-ready booklet.
- **Performance** printout includes the Top team / Top technician bar charts.
- **API keys** (Administration → API Keys) let external apps use the API without signing in:
  - Scopes: `read` (GET only), `write` (create and edit, no admin actions), `admin` (everything the owner can do).
  - Optional expiry, last-used time and IP, revoke, then delete. The full key is shown once; only a SHA-256 hash is stored.
  - Keys can't manage keys or change passwords. Those always need a signed-in session.
- **Project Tracker integration** (sidebar → **Switch app**), for every user. See [Project Tracker integration](#project-tracker-integration).

---

## Running in production (Docker)

```bash
cp .env.example .env        # then edit: SECRET_KEY, DB_PASS, MYSQL_ROOT_PASSWORD, SMTP_*, BOM_SMTP_*, APP_BASE_URL
docker compose up -d --build
docker compose exec backend python -m app.cli create-admin --email you@company.com --name "Your Name"
```
Open `http://<server>:8080` (set `HTTP_PORT` to change it). Put HTTPS in front of it, for example Caddy, Traefik or your host's TLS proxy. Set `ENVIRONMENT=production` so cookies are marked Secure.

On Linux hosts, make the uploads folder writable by the container user: `sudo chown -R 10001:10001 uploads`.
BOM photos and the frozen BOM PDFs are stored there too, under `uploads/bom/`, so include that folder in backups.

`APP_BASE_URL` must be the public HTTPS address. It is used to build the BOM download links e-mailed to stores,
and a `localhost` value produces links that only work on the server itself.

### Database user
If `alembic` / the CLI says *"MySQL rejected the login"*, the `DB_USER` / `DB_PASS` in `.env` don't match an account
on the server at `DB_HOST:DB_PORT`. Connect as root and create (or reset) the application user:

```sql
CREATE DATABASE IF NOT EXISTS pm_db1 CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'pm_user'@'localhost' IDENTIFIED BY 'choose-a-strong-password';
CREATE USER IF NOT EXISTS 'pm_user'@'127.0.0.1' IDENTIFIED BY 'choose-a-strong-password';
ALTER USER 'pm_user'@'localhost' IDENTIFIED BY 'choose-a-strong-password';
ALTER USER 'pm_user'@'127.0.0.1' IDENTIFIED BY 'choose-a-strong-password';
GRANT ALL PRIVILEGES ON pm_db1.* TO 'pm_user'@'localhost', 'pm_user'@'127.0.0.1';
FLUSH PRIVILEGES;
```
Then put the same password in `DB_PASS` (wrap it in single quotes if it contains `@`, `#` or `$`).

### Migrating the existing database
The backend runs `alembic upgrade head` on start. On an existing `pm_db1`:

1. **Back up first:** `mysqldump pm_db1 > backup.sql`
2. Point `DB_*` at the database and run `alembic upgrade head` (the container does this automatically).
   - The old tables are renamed to `legacy_*` and kept untouched. Their rows are copied into the new schema with the same IDs, so attachment links survive.
   - Duplicate or blank user e-mails, orphaned upload links and bad dates are cleaned up. Anything skipped is printed.
3. Import the Firebase user export and e-mail everyone a set-password link:
   ```bash
   python -m app.cli import-users ../users.json --send-invites
   ```
   Firebase never exports password hashes, so **every existing user must set a new password**. They can also just use "Forgot password" on the sign-in page.
4. After verifying, the `legacy_*` tables can be dropped manually. `alembic downgrade base` restores them if you need to roll back.

The `uploads/` folder is reused as-is. In Docker it is mounted at `/data/uploads`.

---

## Local development

**Backend**
```bash
cd backend
python -m venv .venv && .venv/Scripts/activate      # Windows  (Linux/macOS: source .venv/bin/activate)
pip install -r requirements-dev.txt
alembic upgrade head                                 # uses DB_* / DATABASE_URL from ../.env
python -m app.cli create-admin --email you@company.com --name "You"
uvicorn app.main:app --reload --port 8000            # API docs: http://localhost:8000/api/docs
```

**Frontend**
```bash
cd frontend
npm install
npm run dev            # http://localhost:5173 — proxies /api to http://127.0.0.1:8000 (override with API_URL)
```
To open the dev server from another device, for example a phone over Tailscale, its hostname must be allowed.
The Tailscale host is already in `vite.config.ts`. Add others with `ALLOWED_HOSTS="a.example.com,b.example.com" npm run dev`.

**Tests**
```bash
cd backend && pytest                                         # 75 API tests on SQLite (never sends real e-mail)
TEST_DATABASE_URL="mysql+pymysql://user:pass@host/scratch_db" pytest   # same suite on MySQL (wipes that DB!)
cd frontend && npm test && npm run typecheck                 # calculation tests + TypeScript
```

### Useful commands
| Command | Purpose |
|---|---|
| `python -m app.cli create-admin --email … --name …` | Create or promote an admin (prompts for a password) |
| `python -m app.cli import-users users.json [--send-invites]` | Import the Firebase Auth export |
| `python -m app.cli invite --email …` | Send one user a set-password link |
| `python -m app.cli test-email --to … [--mailbox bom]` | Check the SMTP settings (account or BOM mailbox) |
| `alembic revision --autogenerate -m "…"` | New migration after changing `app/models.py` |

---

## Configuration (`.env`)
See `.env.example` for every option. Key ones:

| Variable | Notes |
|---|---|
| `SECRET_KEY` | ≥ 32 random characters, required in production |
| `DB_HOST` `DB_PORT` `DB_NAME` `DB_USER` `DB_PASS` | MySQL connection (or a full `DATABASE_URL`) |
| `SMTP_HOST` `SMTP_PORT` `SMTP_USERNAME` `SMTP_PASSWORD` `SMTP_FROM_EMAIL` `SMTP_FROM_NAME` `SMTP_REPLY_TO` `SMTP_STARTTLS` | Reset and invite e-mails. If unset, links are logged and shown to admins instead |
| `BOM_SMTP_HOST` `BOM_SMTP_PORT` `BOM_SMTP_USERNAME` `BOM_SMTP_PASSWORD` `BOM_SMTP_FROM_EMAIL` `BOM_SMTP_FROM_NAME` `BOM_SMTP_REPLY_TO` `BOM_SMTP_STARTTLS` | Mailbox that sends finalized Bills of Materials to stores. If unset, the BOM is still finalized and the app shows the link to send manually. Test with `python -m app.cli test-email --to … --mailbox bom` |
| `BOM_LINK_DAYS` | How long the PDF link in a BOM e-mail works (default 30) |
| `APP_BASE_URL` | Public URL used in e-mail links (must be reachable by stores for BOM links) |
| `PASSWORD_RESET_MINUTES` | Reset link lifetime (default 45) |
| `MAX_UPLOAD_MB` | Upload size limit (keep nginx `client_max_body_size` in step) |
| `API_DOCS` | Serve the interactive docs at `/api/docs`. Defaults to on, except in production. Set `true` to publish them for integrators |
| `API_KEY_RATE_LIMIT` | Requests per minute per API key (default 600) |
| `PROJECT_TRACKER_URL` `PROJECT_TRACKER_API_KEY` | Embed the Project Tracker. The key must be a full-access tracker key. Leave empty to hide the integration |

## Project Tracker integration
The Project Tracker web app opens inside EPM: **Switch app → Project Tracker** in the sidebar, at `/project-tracker`.
Every EPM user can open it, without signing in again.

```
Browser ── EPM session cookie ──▶ /api/v1/project-tracker/app/* (EPM API) ── X-API-Key + X-User-Name/-Role ──▶ Project Tracker
   └─ <iframe> of the same origin                                    the tracker key never reaches the browser
```

- **One sign-in.** EPM serves the tracker's pages and API through a same-origin proxy that only accepts the EPM
  session. It strips any credential the browser sends and calls the tracker with the server-side API key, naming the
  tracker account to act as. A small script in each tracker page tells the tracker UI who is signed in and adds
  EPM's CSRF header to its writes. The tracker's own login, logout and password change are not available here.
- **Accounts.** On first use each EPM user is mapped to a tracker account, and the link is stored in
  `project_tracker_accounts`:
  1. an active tracker account with the same e-mail is linked, otherwise
  2. EPM creates one (username from the e-mail, random password: the person only signs in through EPM).
  A tracker account that a tracker admin deactivates stays blocked.
- **Roles follow EPM.** EPM admins are tracker admins; everyone else is a tracker regular user. Accounts EPM created
  are kept in step both ways. Linked accounts that already existed are promoted for EPM admins but never demoted:
  instead the proxy sends `X-User-Role: regular` and refuses the tracker's admin pages and endpoints
  (`admin_dashboard.html`, `/api/admin/*`, `/api/audit_logs`, changing homepage visibility) for EPM non-admins.
- **Sessions.** The EPM page keeps the session fresh while the tracker is open. If it does expire, the tracker
  frame reports it and EPM refreshes it, or returns to the sign-in page.
- **Trust.** The tracker runs on EPM's origin, so its scripts are as trusted as EPM's own. Only point
  `PROJECT_TRACKER_URL` at a tracker you control.
- **nginx.** Tracker pages get their own security headers (`location ^~ /api/v1/project-tracker/app/` in
  `frontend/nginx.conf`): same-origin framing, inline scripts, cdnjs and Google Fonts.

## API overview
All under `/api/v1`. JSON uses camelCase; errors are always `{"error": {"code", "message", "details?"}}`.

**Authentication.** The web app uses httpOnly cookies with a CSRF header. External clients send an API key instead
(`X-API-Key: epm_…` or `Authorization: Bearer epm_…`) and need no login or CSRF token:
```bash
curl -H "X-API-Key: epm_…" https://your-host/api/v1/maintenance?pageSize=5
```
Keep keys on a server. A browser frontend on another origin would also need `CORS_ORIGINS`, but it would expose the key.

- `auth/` login, refresh, logout, me, verify-password, change-password, forgot-password, reset-password
- `users`, `audit`: admin only
- `api-keys`: list (`?status=active|all`), create, `/{id}/revoke`, `DELETE /{id}`. Admin only, signed-in session only
- `project-tracker/status`, `project-tracker/session` (your tracker account), and `project-tracker/app/*` (the
  proxied tracker app; signed-in session only)
- `maintenance` (+ `export.csv`), `load-balancing`, `megger-tests`, `checklists`, `store-lists`
  - Endpoints: `GET` (paginated, `q`, `dateFrom`/`dateTo`), `GET /{id}`, `POST`, `PUT /{id}`
  - `GET` also takes `view=active|archived|all` (default `active`; not meaningful for `store-lists`)
  - `POST /archive` takes `{ids}` or `{before}`, plus `reason` and `dryRun`. `POST /unarchive` takes `{ids}`. Both are admin only and exist on every list except `store-lists`
  - Saving an archived record returns `409 archived`
  - `DELETE /{id}` and `POST /{id}/restore` are admin only
- Bills of Materials
  - `checklists/{id}/bom`: `GET`, `POST` (create); `checklists/{id}/bom/recipient` returns the suggested store e-mail
  - `boms/{id}`: `GET`, `PUT` (a finalized BOM reopens as a draft), `DELETE` (soft delete; revokes its links)
  - `boms/{id}/pdf` (`?download=1`), `boms/{id}/finalize`, `boms/{id}/resend`
  - `bom-images`: `POST` upload (JPG/PNG/WebP, 10 MB max); `bom-images/{id}`: `GET`
  - `public/bom/{token}`: the only unauthenticated endpoint. It serves the frozen PDF for that link, and returns `410` once the link expires or is revoked
- `uploads`: list, upload, `/{id}/file` (supports streaming / Range requests), trash, restore, purge (admin)
- `stats/dashboard` (active records only), `stats/performers` (active records only; archived records are not counted)
- `GET {list}/archive/folders` (maintenance, load-balancing, megger-tests, checklists): archived record counts by year and month of the record date

Interactive docs, with an **Authorize** button for API keys, are at `/api/docs` (`/api/openapi.json` for code
generators). They are on by default except in production; set `API_DOCS=true` to enable them there.

## Docker Hub images (pull and run)

Prebuilt images are published on Docker Hub, so you can run the EPM System without the source code:

| Image | What it is |
|---|---|
| [`zixi1225/epm-v2-backend`](https://hub.docker.com/r/zixi1225/epm-v2-backend) | FastAPI API on port 8000. Applies database migrations automatically on start. |
| [`zixi1225/epm-v2-web`](https://hub.docker.com/r/zixi1225/epm-v2-web) | nginx serving the web app on port 80 and forwarding `/api` to the backend. |

Both images are built for `linux/amd64`. The stack also needs MySQL 8, which the compose file below runs for you
from the official `mysql:8.0` image.

### 1. Requirements

- A 64-bit (x86-64) Linux, Windows or macOS machine with **Docker Engine 24+** and **Docker Compose v2**
  (`docker compose version` should print v2.x). Docker Desktop includes both.
- About 2 GB of free RAM and some disk space for the database and uploaded files.
- On an ARM machine (Apple Silicon, Raspberry Pi, AWS Graviton) the images run through emulation, which is slower.
  Add `platform: linux/amd64` under `backend` and `web` in the compose file, or build your own images
  (see [Building and pushing the images](#building-and-pushing-the-images)).

Check that the images can be pulled:

```bash
docker pull zixi1225/epm-v2-backend:latest
docker pull zixi1225/epm-v2-web:latest
```

### 2. Create a folder for the stack

```bash
mkdir epm && cd epm
mkdir uploads
```

Everything below goes in this folder: `docker-compose.yml`, `.env` and `uploads/` (uploaded photos, documents
and BOM PDFs).

### 3. Create `docker-compose.yml`

```yaml
# EPM System v2, run from the Docker Hub images.
services:
  db:
    image: mysql:8.0
    restart: unless-stopped
    environment:
      MYSQL_ROOT_PASSWORD: ${MYSQL_ROOT_PASSWORD:?set MYSQL_ROOT_PASSWORD in .env}
      MYSQL_DATABASE: ${DB_NAME:-pm_db1}
      MYSQL_USER: ${DB_USER:-pm_user}
      MYSQL_PASSWORD: ${DB_PASS:?set DB_PASS in .env}
    command: ["--character-set-server=utf8mb4", "--collation-server=utf8mb4_unicode_ci"]
    volumes:
      - db_data:/var/lib/mysql
    healthcheck:
      test: ["CMD", "mysqladmin", "ping", "-h", "localhost"]
      interval: 10s
      timeout: 5s
      retries: 10

  backend:
    image: zixi1225/epm-v2-backend:${IMAGE_TAG:-latest}
    restart: unless-stopped
    env_file: .env
    environment:
      DB_HOST: db
      DB_PORT: "3306"
      UPLOAD_DIR: /data/uploads
    volumes:
      - ./uploads:/data/uploads
    depends_on:
      db:
        condition: service_healthy
    healthcheck:
      test: ["CMD", "python", "-c", "import urllib.request;urllib.request.urlopen('http://localhost:8000/api/health')"]
      interval: 30s
      timeout: 5s
      retries: 3

  web:
    # Keep the service names "backend" and "web": nginx in this image forwards /api to backend:8000.
    image: zixi1225/epm-v2-web:${IMAGE_TAG:-latest}
    restart: unless-stopped
    ports:
      - "${HTTP_PORT:-8080}:80"
    depends_on:
      - backend

volumes:
  db_data:
```

### 4. Create `.env`

Start from this minimal file. The full list of settings is in [`.env.example`](.env.example) and
[Configuration](#configuration-env).

```ini
ENVIRONMENT=production
# The address people type in the browser. Used in e-mailed links, so it must be reachable by them.
APP_BASE_URL=https://epm.example.com

# At least 32 random characters (see the commands below).
SECRET_KEY=

# Database. DB_NAME and DB_USER can stay as they are; choose two strong passwords.
DB_NAME=pm_db1
DB_USER=pm_user
DB_PASS=
MYSQL_ROOT_PASSWORD=

# Optional: image version to run (default latest) and the host port for the web app (default 8080).
# IMAGE_TAG=latest
# HTTP_PORT=8080

# Only while testing over plain http:// (no HTTPS yet). Otherwise sign-in cookies are not saved.
# COOKIE_SECURE=false

# E-mail for password resets and invites (optional, but users can't reset passwords without it).
SMTP_HOST=
SMTP_PORT=587
SMTP_USERNAME=
SMTP_PASSWORD=
SMTP_FROM_EMAIL=
SMTP_STARTTLS=true
```

Generate random values for `SECRET_KEY`, `DB_PASS` and `MYSQL_ROOT_PASSWORD`, one per run:

```bash
openssl rand -base64 48 | tr -d '/+=' | cut -c1-48          # Linux / macOS / Git Bash
```
```powershell
-join ((48..57)+(65..90)+(97..122) | Get-Random -Count 48 | % {[char]$_})   # Windows PowerShell
```

Keep `.env` private: it holds the passwords and the key that signs every login. Values containing `#`, `$` or
spaces must be wrapped in single quotes.

On Linux, let the backend container (user id `10001`) write to the uploads folder:

```bash
sudo chown -R 10001:10001 uploads
```

### 5. Start the stack

```bash
docker compose pull
docker compose up -d
docker compose ps        # wait until db and backend show "healthy" (about 30–60 s on the first start)
```

The first start creates the database and runs all migrations. Check it with:

```bash
curl http://localhost:8080/api/health
docker compose logs -f backend      # Ctrl+C to stop following
```

### 6. Create the first administrator

```bash
docker compose exec backend python -m app.cli create-admin --email you@company.com --name "Your Name"
```

It asks for a password. Then open `http://<server>:8080` (or your `HTTP_PORT`) and sign in. Add the other users
from **Admin → Users**.

### 7. Put HTTPS in front

With `ENVIRONMENT=production` the sign-in cookies are marked Secure, so browsers send them only over HTTPS.
Serve the site through an HTTPS proxy such as Caddy, Traefik, nginx with Let's Encrypt, or a Cloudflare Tunnel
pointed at `http://web:80` (or at `http://<server>:8080`). Set `APP_BASE_URL` to that HTTPS address and remove
`COOKIE_SECURE=false` if you used it for testing, then run `docker compose up -d` again to apply the change.

### Updating to a new version

```bash
docker compose pull
docker compose up -d
```

The backend applies any new database migrations when it starts. Back up first (see below). To pin a version
instead of `latest`, set `IMAGE_TAG` in `.env` to a tag listed on Docker Hub. To roll back, set the previous tag
and run the same two commands. Restore the backup if the newer version had changed the database.

### Backups

Back up both the database and the `uploads/` folder:

```bash
# Database dump to a file on the host
docker compose exec -T db sh -c 'exec mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction "$MYSQL_DATABASE"' > epm-backup.sql

# Restore it
docker compose exec -T db sh -c 'exec mysql -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"' < epm-backup.sql
```

Copy `uploads/` with your usual file backup. The database itself lives in the Docker volume `db_data`, which
`docker compose down` keeps. Only `docker compose down -v` deletes it.

### Everyday commands

| Task | Command |
|---|---|
| Status | `docker compose ps` |
| Logs | `docker compose logs -f backend` (or `web`, `db`) |
| Stop | `docker compose stop` |
| Start again | `docker compose up -d` |
| Restart after editing `.env` | `docker compose up -d` |
| Send a test e-mail | `docker compose exec backend python -m app.cli test-email --to you@company.com` |

### Troubleshooting

- **`set MYSQL_ROOT_PASSWORD in .env` / `set DB_PASS in .env`:** the `.env` file is missing, not in the same
  folder as `docker-compose.yml`, or those values are empty.
- **Backend keeps restarting with "MySQL rejected the login":** the database was first created with different
  passwords. MySQL only reads them on the very first start. Put the original passwords back in `.env`, or, on a
  fresh install with no data to keep, run `docker compose down -v` and start again.
- **Backend exits with an error about `SECRET_KEY`:** production needs at least 32 characters.
- **Sign-in seems to work but you are sent straight back to the login page:** you are on plain `http://` with
  `ENVIRONMENT=production`. Use HTTPS, or set `COOKIE_SECURE=false` while testing.
- **Uploads fail with "permission denied":** run `sudo chown -R 10001:10001 uploads`.
- **Port 8080 is already in use:** set `HTTP_PORT` to another port in `.env`.
- **`no matching manifest for linux/arm64`:** see the ARM note under [Requirements](#1-requirements).

### Building and pushing the images

For maintainers publishing new versions. From the repository root, with `docker-build-image/.env` holding
`DOCKERHUB_USERNAME=zixi1225` and optionally `IMAGE_TAG`:

```bash
docker login
docker compose -f docker-build-image/docker-compose.yml build backend web
docker compose -f docker-build-image/docker-compose.yml push backend web
```

Push only `backend` and `web`: `db` is the official MySQL image. To publish a numbered release and also move
`latest`, run the build and push once with `IMAGE_TAG=<version>` and once with `IMAGE_TAG=latest`.
