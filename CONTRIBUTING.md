# Contributing to EPM System

Thanks for helping build the Electrical Preventive Maintenance (EPM) System. This guide covers how to set up the project, how the code is organised, the conventions we follow, and what a pull request needs before it can be merged.

If anything here is unclear or out of date, open an issue or fix it in your pull request. Improvements to this guide are contributions too.

---

## Ground rules

- **Never commit secrets or production data.** `.env`, database dumps (`*.sql`), the Firebase export and the `uploads/` folder are git-ignored for a reason. Use `.env.example` as the template for your own `.env`.
- **Don't test against the production database.** Use a local or scratch MySQL database, or the default SQLite test setup.
- **Keep changes focused.** One feature or fix per pull request is much easier to review than a mix of unrelated changes.
- **Be respectful** in issues, reviews and commit messages.

---

## Getting set up

The full setup steps are in the [README → Local development](README.md#local-development) section. In short:

**Requirements:** Python 3.12+, Node.js 22 (the version the frontend Docker image uses), and MySQL 8 for running the app locally.

```bash
# 1. Configuration
cp .env.example .env            # then fill in DB_* and SECRET_KEY

# 2. Backend (from /backend)
python -m venv .venv
.venv/Scripts/activate          # Windows  (Linux/macOS: source .venv/bin/activate)
pip install -r requirements-dev.txt
alembic upgrade head
python -m app.cli create-admin --email you@example.com --name "You"
uvicorn app.main:app --reload --port 8000     # API docs: http://localhost:8000/api/docs

# 3. Frontend (from /frontend)
npm install
npm run dev                     # http://localhost:5173, proxies /api to the backend
```

> Note the module path for uvicorn is `app.main:app` (the `main.py` file inside the `app` package).

---

## Project layout

```
backend/
  app/
    main.py            FastAPI app, middleware, router registration
    models.py          SQLAlchemy models (one file)
    schemas.py         Pydantic request/response schemas (one file)
    api/v1/            Route modules, one per area (maintenance, documents, service_reports, stats…)
    services/          Shared logic: records.py (list/CRUD/archive), audit, email, PDF, calculations
    core/              Config, security, errors, rate limiting
    cli.py             Admin commands (create-admin, import-users, invite, test-email)
  alembic/versions/    Database migrations, numbered 0001, 0002, …
  tests/               pytest suite (SQLite by default)

frontend/
  src/
    features/<area>/   One folder per page or area (maintenance, checklists, performance, print, help…)
    components/ui/     Shared UI building blocks (Button, Card, Table, Field, Modal, SignaturePad…)
    components/layout/ App shell (sidebar, header)
    lib/               API client, utilities, calculation helpers (lib/calc) and their tests
    config/options.ts  Fixed option lists (equipment, statuses, technicians, teams)
    types.ts           Shared TypeScript types matching the API
    index.css          Theme tokens, dark mode and print styles
```

---

## Development workflow

1. **Open or pick an issue** describing the bug or feature, so work isn't duplicated.
2. **Fork the repository** (or create a branch if you have write access). Branch from `main` with a short descriptive name:
   - `feature/archive-folders`
   - `fix/performance-print-overflow`
   - `docs/contributing-guide`
3. **Make your change**, with tests where it makes sense (see below).
4. **Run the checks** locally (see [Before you open a pull request](#before-you-open-a-pull-request)).
5. **Open a pull request into `main`** and fill in what changed, why, and how you tested it. Add screenshots for UI or print-layout changes.
6. A maintainer reviews it. Please respond to comments by pushing follow-up commits to the same branch.

Don't push directly to `main`.

---

## Coding conventions

### Backend (Python / FastAPI)

- **Style:** follow the existing code. Ruff is configured in `pyproject.toml` (line length 120, Python 3.12). If you have Ruff installed, run `ruff check app tests` before committing.
- **JSON is camelCase, Python is snake_case.** Response and request schemas inherit from `CamelModel` in `schemas.py`, which converts field names automatically. Don't hand-write camelCase keys in Python.
- **Reuse `RecordResource`** (`app/services/records.py`) for record types. It already handles search, date filters, pagination, soft delete and restore, archive and unarchive, and the audit log. Add new behaviour there when it applies to every record type, instead of copying it into each router.
- **Soft delete and archive.** Records are never hard-deleted from the API. Queries for "live" data must filter `deleted_at IS NULL`, and usually `archived_at IS NULL` for active data.
- **Audit important actions** (create, update, delete, restore, archive, sharing changes) with `app/services/audit.py`.
- **Admin-only endpoints** use the `AdminUser` dependency and start their description with `**Admin only.**`.
- **Keep queries portable.** Tests run on SQLite and production runs on MySQL. Avoid database-specific SQL functions; when in doubt, aggregate in Python (see `stats.py` and `records.py` for examples).
- **Validate input in schemas** (lengths, formats, data-URL images) rather than in route handlers.

### Database migrations

- Every change to `app/models.py` needs an Alembic migration in `backend/alembic/versions/`.
- Number migrations sequentially: `0011_short_description.py` with `revision = "0011"` and `down_revision` set to the previous number.
- Generate a starting point with `alembic revision --autogenerate -m "..."`, then **review and tidy it by hand**.
- Always write a working `downgrade()`.
- Large text/blob columns (for example signature images) use `sa.Text().with_variant(MEDIUMTEXT(), "mysql")`.
- Mention in your pull request that a migration is included, so deployers know to run `alembic upgrade head`.

### Frontend (React / TypeScript)

- **TypeScript must pass** with no errors (`npm run typecheck`). Avoid `any` unless the existing code around it already does so.
- **Put features in `src/features/<area>/`.** Shared pieces used by several areas go in `components/ui/` or a shared feature folder (for example `features/archive/`).
- **Use the shared UI components** (`Button`, `Card`, `CardHeader`, `Table`, `Field`, `Select`, `Modal`, `Badge`, `Segmented`…) rather than building new variants.
- **Use theme tokens, not hard-coded colours**, for on-screen UI: `bg-surface`, `bg-sunken`, `border-line`, `text-ink`, `text-muted`, `text-faint`, `bg-accent-soft` and so on (defined in `index.css`). This keeps light and dark mode working.
- **Data fetching uses TanStack Query** through the `api` client in `lib/api.ts`. Invalidate the relevant query keys after a mutation so lists and dashboard stats refresh.
- **Pure logic goes in `lib/`** (for example `lib/calc/`) with Vitest tests next to it.
- **Keep `types.ts` in sync** with the backend schemas when you add or change API fields.

### Print layouts

Printed reports are an important part of this system. When you touch anything that prints:

- Print pages live in `features/print/PrintPages.tsx` and reuse its building blocks (`ReportHeader`, `Tiles`, `SectionTitle`, `DataTable`, `Footer`, `TH`/`TD`/`TDC`).
- Design for **A4** (portrait unless the content needs landscape). The printable width is about 190 mm (≈ 718 CSS px).
- **Charts in print must have fixed sizes.** `ResponsiveContainer` keeps its screen width when printing and overflows the page. See `features/performance/PerformanceReport.tsx` for an example.
- **Prefer ink-saving styles:** light backgrounds (`slate-100`, `sky-100`) and dark text, not dark filled bars.
- Hide on-screen controls when printing with `no-print` or `print:hidden`.
- Check the result in the browser's print preview and include a screenshot or PDF in your pull request.

### User manual and README

The in-app user manual (`features/help/ManualPage.tsx`) and the `README.md` describe how the system behaves. If your change alters something users or deployers would notice (a new button, a changed count, a new endpoint or setting), update the relevant section in the same pull request.

---

## Testing

```bash
# Backend: API tests on in-memory SQLite (never sends real e-mail or calls external services)
cd backend
pytest

# Optional: run the same suite on MySQL. WARNING: this wipes the database you point it at.
TEST_DATABASE_URL="mysql+pymysql://user:pass@host/scratch_db" pytest

# Frontend: unit tests and type-check
cd frontend
npm test
npm run typecheck
```

Guidelines:

- **Bug fixes:** add a test that fails without the fix, where practical.
- **New endpoints or behaviour:** add API tests in `backend/tests/` (see `test_maintenance_archive.py` or `test_service_reports.py` for the style).
- **Calculations and data helpers:** add Vitest tests in `frontend/src/lib/`.
- If a test was already failing on `main` before your change, say so in the pull request rather than silently skipping it.

---

## Commit messages

Write commit messages that explain **what** changed and **why**, so the history is useful later.

- Use a short summary line (about 72 characters or less), in the imperative: *"Add year and month folders to the archive view"*.
- Add a body when the change needs context: the problem, the approach, and anything reviewers should check.
- Reference the issue number if there is one: `Fixes #12`.

---

## Before you open a pull request

- [ ] `pytest` passes in `backend/`
- [ ] `npm test` and `npm run typecheck` pass in `frontend/`
- [ ] New or changed behaviour has tests where practical
- [ ] Database changes include a numbered Alembic migration with a working `downgrade()`
- [ ] `types.ts` matches any changed API schemas
- [ ] UI works in both light and dark mode
- [ ] Print layouts were checked in print preview (A4) if affected
- [ ] User manual and README updated if users or deployers would notice the change
- [ ] No secrets, `.env` files, database dumps or uploaded files are included

---

## Reporting bugs and requesting features

Open an issue on GitHub and include:

- **What happened** and **what you expected** to happen
- **Steps to reproduce** (page, buttons clicked, sample data)
- Screenshots, browser console errors or backend logs if available
- Browser and operating system for UI issues

Please remove any personal or production data (names, e-mails, branch details) from screenshots and logs before posting.

## Reporting security issues

**Do not open a public issue for security vulnerabilities.** Contact the repository maintainer privately through GitHub, with a description of the issue and steps to reproduce. We'll work with you on a fix before anything is disclosed.

---

Thanks again for contributing!
