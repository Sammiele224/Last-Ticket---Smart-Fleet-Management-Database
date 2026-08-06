# Last Ticket — Smart Fleet Management Database

A robust relational database and web dashboard designed to centralize fleet
operations, track driver certifications, monitor safety telematics, and manage
workshop maintenance for a logistics company in Vietnam.

The whole stack — **MySQL database + Python API + web dashboard** — runs in
Docker so any developer can get going with **one command**.

---

## Quick start (one command)

You only need [Docker Desktop](https://docs.docker.com/get-docker/) installed
(it includes Docker Compose). Then, from the project root:

```bash
./setup.sh
```

That's it. The script creates a `.env` file, builds the images, and starts
everything. On Windows, use `make setup` (with Make installed) or run the
commands in [Manual start](#manual-start) below.

When it finishes, open:

| Service            | URL                              | What it is                          |
| ------------------ | -------------------------------- | ----------------------------------- |
| **Dashboard**      | http://localhost:8080            | Web UI (fleet overview)             |
| **API docs**       | http://localhost:8000/docs       | Interactive Swagger UI for the API  |
| **API root**       | http://localhost:8000            | JSON API                            |
| **MySQL**          | `localhost:3306`                 | Database (user `fleet` / `fleetpass`) |

The database schema **and a full set of sample data** are loaded
**automatically** on first boot — no manual import needed. Every table is
seeded (depots, vehicles, drivers, mechanics, users/roles, certifications,
safety events, incident reviews, safety scores, predictive alerts, maintenance
jobs and activities, etc.), so the dashboard and API have realistic,
referentially-consistent data to show immediately.

> The seed scripts run **only when the database volume is empty** (first boot).
> To reload the sample data after editing it, reset the volume:
> `docker compose down -v && docker compose up --build -d`.

---

## Architecture

```
┌────────────┐      ┌────────────┐      ┌────────────┐
│  Frontend  │─────▶│  Backend   │─────▶│   MySQL    │
│  nginx     │ /api │  FastAPI   │ SQL  │   8.0      │
│  :8080     │◀─────│  :8000     │◀─────│  :3306     │
└────────────┘      └────────────┘      └────────────┘
```

- **db** — `mysql:8.0`. Auto-loads [`db/init/`](db/init/) in filename order on
  first run, including the schema, sample data, and secondary indexes. Data
  persists in a named Docker volume.
- **backend** — Python 3.12 + [FastAPI](https://fastapi.tiangolo.com/),
  talking to MySQL via SQLAlchemy + PyMySQL. Waits for the DB to be ready on
  startup.
- **frontend** — static dashboard (HTML/CSS/JS) served by nginx, which also
  reverse-proxies `/api/*` to the backend (so the browser needs no CORS setup).

---

## Project layout

```
.
├── docker-compose.yml        # Orchestrates the 3 services
├── .env.example              # Config template (copied to .env by setup)
├── setup.sh                  # One-command setup
├── Makefile                  # make setup / up / down / logs / clean ...
├── db/
│   ├── init/                 # Runs in filename order on the FIRST boot only
│   │   ├── 01_schema.sql     # Structure: 30 CREATE TABLEs, nothing else
│   │   ├── 02_seed.sql       # Test data: demo rows, volume, derived backfills
│   │   ├── 03_logic.sql      # Triggers / procedures / events — empty by design
│   │   ├── 04_index.sql      # 3 secondary indexes, chosen by measurement
│   │   └── 05_view.sql       # VehicleServiceStatus
│   └── queries/
│       ├── 01_workbench_queries.sql  # 69 queries — run these in Workbench
│       ├── 02_backend_logic.md       # The 10 rules a SELECT cannot express
│       └── 03_transactions.sql       # T-1..T-4, runnable, each ends in ROLLBACK
├── backend/
│   ├── Dockerfile
│   ├── requirements.txt      # Python dependencies
│   └── app/
│       ├── main.py           # FastAPI app + auth/dashboard endpoints
│       ├── api.py            # Generic RBAC CRUD engine (all tables)
│       ├── auth.py           # JWT + bcrypt login
│       └── database.py       # DB connection + startup wait
├── frontend/
│   ├── Dockerfile
│   ├── nginx.conf            # Static serving + /api proxy
│   └── static/               # HTML pages + shared kit
│       ├── index.html, login.html, _template.html
│       ├── api.js            # Shared kit: auth + fetch helpers
│       ├── ui.js             # Shared kit: table/tile render helpers
│       ├── components/       # Reusable UI components
│       │   ├── site-header.js   # Branded, role-aware top nav bar
│       │   └── site-header.css
│       ├── app.js, login.js  # Page scripts
│       └── styles.css
└── resources/                # Original schema.sql + ER diagram
```

### The five init files, and why they are five

Each answers a different question and changes for a different reason. The
numbers are execution order, dictated by dependency:

| File | Holds | Why it sits there |
| --- | --- | --- |
| `01_schema.sql` | 30 `CREATE TABLE`s | Everything depends on it |
| `02_seed.sql` | Demo rows → generated volume → derived backfills | Needs tables; the backfills read the two sections above them |
| `03_logic.sql` | Triggers / procedures / events | **Empty by design.** After the seed, so a future trigger would not fire on data that predates it |
| `04_index.sql` | 3 secondary indexes | After the data: building an index is free on an empty table, *maintaining* one costs on every insert |
| `05_view.sql` | `VehicleServiceStatus` | Needs tables, not rows. Kept out of the schema so a view can be rewritten without touching the model |

### Secondary indexes

[`db/init/04_index.sql`](db/init/04_index.sql) holds three, each kept only
because a benchmark at ~256 000 rows showed it earns its permanent write cost:

| Index | Rows examined | Time |
| --- | --- | --- |
| `IX_SafetyEvent_Timestamp_Driver (EventTimestamp, DriverId)` | 255 498 → 52 | 421 → 12 ms |
| `IX_TrainingSession_Type_Status (SessionType, SessionStatus)` | 254 290 → 11 146 | 102 → 16 ms |
| `IX_DriverCertification_Expiry (ExpiryDate)` | 255 960 → 3 251 | 74 → 13 ms |

InnoDB already indexes all 46 foreign key columns, so the starting position is
not "no indexes" — adding one on a FK duplicates an existing B-tree. Six further
candidates were built, measured and rejected; the file records each with its
numbers, including one that halves rows examined and is *slower* for it.

---

## API endpoints

| Method | Path                        | Auth | Description                          |
| ------ | --------------------------- | ---- | ------------------------------------ |
| GET    | `/api/health`               | —    | Health check (DB connectivity)       |
| POST   | `/api/login`                | —    | Exchange username+password for a JWT |
| GET    | `/api/me`                   | 🔒   | The currently authenticated user     |
| PUT    | `/api/me`                   | 🔒   | Update the caller's safe profile fields |
| POST   | `/api/me/password`          | 🔒   | Verify and change the caller's password |
| GET    | `/api/resources`            | 🔒   | REST resources the caller may access |
| GET    | `/api/dashboard/stats`      | 🔒   | Summary counts for dashboard tiles   |
| GET    | `/api/dashboard/depots`     | 🔒   | Depots (joined view for the UI)      |
| GET    | `/api/dashboard/vehicles`   | 🔒   | Vehicles (with category/depot names) |
| GET    | `/api/dashboard/drivers`    | 🔒   | Drivers (with depot name)            |

Plus full REST CRUD for every table — see the next section.

🔒 = requires a `Authorization: Bearer <token>` header. Explore and try them
interactively at http://localhost:8000/docs (use the **Authorize** button).

### Logging in

The dashboard at http://localhost:8080 now opens a **login page** first. It
lists one demo account per role (see the table below) — click one to fill the
form, then sign in. The browser stores the returned JWT and sends it on every
API call; "Sign out" clears it.

From the API directly:

```bash
# Get a token (OAuth2 password form)
curl -s -d 'username=admin&password=admin123' http://localhost:8000/api/login

# Call a protected endpoint with it
TOKEN=... # access_token from the response above
curl -s -H "Authorization: Bearer $TOKEN" http://localhost:8000/api/dashboard/stats
```

Auth details: passwords are verified against the bcrypt `PasswordHash`; tokens
are HS256 JWTs signed with `JWT_SECRET` (set in `.env`), valid for
`JWT_EXPIRE_MINUTES`. **Change `JWT_SECRET` for any real deployment**
(`openssl rand -hex 32`).

---

## REST CRUD API (all tables, role-enforced)

Every table is exposed through standard REST resource URLs. A single generic
engine ([backend/app/api.py](backend/app/api.py)) introspects each table's
real columns at startup and enforces a declarative **policy** (which roles may
read/write, and how rows are scoped per role).

| Method   | Path                      | Action                          |
| -------- | ------------------------- | ------------------------------- |
| `GET`    | `/api/resources`          | Resources the caller may access |
| `GET`    | `/api/{resource}`         | List rows (`?limit=&offset=`)   |
| `GET`    | `/api/{resource}/{id}`    | Read one                        |
| `POST`   | `/api/{resource}`         | Create                          |
| `PUT`    | `/api/{resource}/{id}`    | Update                          |
| `DELETE` | `/api/{resource}/{id}`    | Delete                          |

`{resource}` is the plural, kebab-case name of a table, e.g. `vehicles`,
`drivers`, `safety-events`, `maintenance-jobs`, `vehicle-categories`,
`driver-certifications`. Call `GET /api/resources` for the full list your role
can see (each entry includes its `path` and `primary_key`).

```bash
TOKEN=$(curl -s -d 'username=admin&password=admin123' http://localhost:8000/api/login \
        | python3 -c 'import sys,json;print(json.load(sys.stdin)["access_token"])')

# What can I touch?
curl -s -H "Authorization: Bearer $TOKEN" http://localhost:8000/api/resources

# Standard CRUD on a resource
curl -s -H "Authorization: Bearer $TOKEN" http://localhost:8000/api/vehicles
curl -s -H "Authorization: Bearer $TOKEN" http://localhost:8000/api/vehicles/1
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
     -d '{"CategoryName":"Tanker Truck"}' http://localhost:8000/api/vehicle-categories
curl -s -X PUT -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
     -d '{"Status":"Maintenance"}' http://localhost:8000/api/vehicles/1
curl -s -X DELETE -H "Authorization: Bearer $TOKEN" http://localhost:8000/api/vehicles/8
```

### Role policy (RBAC matrix)

| Role | Reads | Writes | Row scope |
| ---- | ----- | ------ | --------- |
| **Admin** | everything | everything | none (global) |
| **Auditor** | everything | — (read-only) | none (global) |
| **Depot Manager** | depot data + lookups | vehicles, workshops, drivers, safety events, histories | `DepotId` = own depot |
| **Workshop Manager** | maintenance data + lookups | mechanics, jobs, activities, assignments, alerts | `WorkshopId` = own workshop |
| **Safety Officer** | safety subsystem | safety events/rules, reviews, training, scores | none |
| **Driver** | own driver records + lookups | — (read-only) | `DriverId` = self |
| **Mechanic** | own mechanic records + lookups | — (read-only) | `MechanicId` = self |

**How scoping is enforced:**
- **Read** — scoped roles only see rows where their scope column matches their own id (e.g. a Driver's `GET /api/safety-events` returns only their events).
- **Create** — the scope column is *forced* to the caller's own id (a Depot Manager can't create a vehicle in another depot).
- **Update / Delete** — refused with `403` if the target row is outside the caller's scope.
- Unknown/non-writable fields → `400`; constraint/FK violations → `409`; missing token → `401`; disallowed action → `403`.

> **Scoping is single-table.** A role is scoped by a column that physically
> exists on the table. Relationships needing a join (e.g. "activities of jobs in
> my workshop") aren't expressed, so those tables are left unscoped for the
> relevant manager. The policy lives in one dict in `api.py` and is easy to
> tighten. The denormalized dashboard views (`/api/dashboard/vehicles`,
> `/api/dashboard/drivers`, `/api/dashboard/depots`) are read-only join views
> that power the UI and are kept separate from the REST resources above.

---

## Users & roles (RBAC)

The schema includes a `Role` lookup table and a `User` table for application
logins. A user has one role and optional **scope** foreign keys
(`DriverId` / `MechanicId` / `DepotId` / `WorkshopId`) that define which slice of
data they should be limited to.

| Role | Scope | Intended access |
| ---- | ----- | --------------- |
| **Admin** | — (global) | Everything |
| **Driver** | `DriverId` | Own profile, certifications, assignments, safety events, scores, training |
| **Mechanic** | `MechanicId` | Own profile, certifications, assigned maintenance activities/jobs |
| **Depot Manager** | `DepotId` | That depot's vehicles, drivers, safety events, assignments |
| **Workshop Manager** | `WorkshopId` | That workshop's mechanics, maintenance jobs & activities |
| **Safety Officer** | — | Safety events, incident reviews, training sessions, driver scores |
| **Auditor** | — (global) | Read-only access for compliance/reporting |

Seed accounts — **one per role**, so every branch of the policy above can be
tried by logging in (dev only — **change before any real deployment**):

| Username | Password | Role | Row scope |
| -------- | -------- | ---- | --------- |
| `admin` | `admin123` | Admin | none (global) |
| `auditor1` | `auditor123` | Auditor | none (global, read-only) |
| `hn_manager` | `depot123` | Depot Manager | Hanoi Central Depot |
| `hcmc_workshop` | `workshop123` | Workshop Manager | HCMC Service Center |
| `safety1` | `safety123` | Safety Officer | none |
| `jdriver` | `driver123` | Driver | driver `DRV001` |
| `jmechanic` | `mechanic123` | Mechanic | mechanic `MEC001` |

They are created by [db/init/02_seed.sql](db/init/02_seed.sql), which runs
automatically on the database's first boot. Passwords are stored as **bcrypt
hashes** (`PasswordHash`), never plaintext.

> **Where enforcement lives.** The `Role` / `User` tables only record *who* has
> *what* role and scope — they don't stop a driver from asking for another
> driver's rows. The actual check is in the backend: password verification and
> JWTs in [backend/app/auth.py](backend/app/auth.py), and the role policy plus
> `WHERE DriverId = :me` style row scoping in
> [backend/app/api.py](backend/app/api.py).

---

## Building a new page (frontend)

The database, auth, and API are done — as a frontend developer you mostly add
**HTML pages** under [`frontend/static/`](frontend/static/) and call the API. A
small shared kit means you never rewrite login, tokens, or the top bar:

- **`api.js`** — `API.requireAuth()`, `API.login()`, `API.logout()`,
  `API.currentUser()`, and `API.get() / post() / put() / del()`. These attach
  the `Authorization: Bearer <token>` header for you and bounce the user to the
  login page on a `401`.
- **`components/site-header.js`** — `SiteHeader.mount()`, the shared branded,
  **role-aware** top navigation bar. It only shows links the signed-in user is
  allowed to open (it reads `GET /api/resources`), so the menu never drifts from
  the backend's RBAC policy. Its CSS (`components/site-header.css`) loads itself.
- **`ui.js`** — `UI.renderTable()`, `UI.renderTiles()`, `UI.escapeHtml()`.

**Steps:**

```bash
cp frontend/static/_template.html frontend/static/vehicles.html
```

Then edit the new file — the template already wires up auth and the header, so
you only change the API calls and markup:

```html
<div id="site-header"></div>
<main>
  <div class="table-wrap"><table id="data"></table></div>
</main>

<script src="api.js"></script>
<script src="components/site-header.js"></script>
<script src="ui.js"></script>
<script>
  async function load() {
    if (!API.requireAuth()) return;                 // redirect if not signed in
    await SiteHeader.mount({ active: "vehicles" });  // shared, role-aware top bar
    UI.renderTable("data", await API.get("/api/vehicles"));
  }
  load();
</script>
```

To add a page to the top-nav, add an item to the relevant group in
`SiteHeader.GROUPS` in
[`frontend/static/components/site-header.js`](frontend/static/components/site-header.js).
Give it a `resource` slug and it appears only for roles allowed to read that
resource; use `roles: [...]` for non-table pages. Pass the item's `key` as
`active` to highlight it.

**Live-reload:** the stack bind-mounts `frontend/static/` into nginx, so you
just **save the file and refresh the browser** — no rebuild. (After changing
`nginx.conf` or the Dockerfile, rebuild with `docker compose up --build -d
frontend`.)

**Discovering endpoints:** sign in, then open
[http://localhost:8000/docs](http://localhost:8000/docs), or call
`GET /api/resources` — it lists every resource your role can read/write, with
each one's `path` and `primary_key`.

---

## Common commands

Using the Makefile (or run the `docker compose` equivalents directly):

```bash
make setup      # first-time setup: create .env + build + start
make up         # start (build if needed)
make down       # stop and remove containers
make logs       # tail logs from all services
make ps         # show container status
make clean      # stop AND delete the database volume (wipes data)
```

Without Make:

```bash
cp .env.example .env
docker compose up --build -d      # start
docker compose logs -f            # logs
docker compose down               # stop
docker compose down -v            # stop + wipe DB volume
```

### Manual start

```bash
cp .env.example .env
docker compose up --build -d
```

---

## Configuration

All settings live in `.env` (created from [`.env.example`](.env.example)).
Change ports here if `3306`, `8000`, or `8080` are already in use on your
machine:

```env
MYSQL_ROOT_PASSWORD=rootpassword
MYSQL_DATABASE=LogisticsCompanyDB
MYSQL_USER=fleet
MYSQL_PASSWORD=fleetpass
DB_PORT=3306
BACKEND_PORT=8000
FRONTEND_PORT=8080
```

> `.env` is git-ignored. Use real secrets for any non-local deployment.

---

## Resetting the database

The schema/seed scripts only run when the database volume is **empty** (first
boot). To re-run them from scratch:

```bash
docker compose down -v      # removes the db_data volume
docker compose up --build -d
```

---

## Development notes

- **Backend code** lives in [`backend/app/`](backend/app/). After changing it,
  rebuild: `docker compose up --build -d backend`.
- **Frontend** is plain static files in [`frontend/static/`](frontend/static/) —
  no build step. The folder is bind-mounted into nginx, so edits show on a
  browser refresh (see [Building a new page](#building-a-new-page-frontend)).
- The original, unmodified schema and the ER diagram are kept in
  [`resources/`](resources/) for reference.

---

## Troubleshooting

- **Port already in use** → change `DB_PORT` / `BACKEND_PORT` / `FRONTEND_PORT`
  in `.env`, then `docker compose up -d`.
- **Backend can't reach DB on first start** → it retries automatically; give
  MySQL ~20–30s to initialize. Check `docker compose logs -f db`.
- **Schema changes not showing** → the init scripts only run on an empty
  volume; reset with `docker compose down -v`.
