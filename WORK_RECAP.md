# Work recap — audit, fixes and restructure

Everything done and checked in one pass over the repository, in the order it
happened. Written so a teammate or a marker can follow what changed, why, and
what was measured rather than assumed.

**Branch:** `Bngoc` → merged to `main` via PR #7 (`96d7781`)
**Commits:** 6 · **25 files** changed · +11 465 / −9 603 lines
**Every claim below was verified against a database rebuilt from empty**
(`docker compose down -v && docker compose up -d`), not read off the source.

---

## 0. Starting point

Pulled Bảo Ngọc's branch as the working code. Local uncommitted work on branch
`Ha` (`db/init/03_lookups.sql` plus edits to schema and seed) was **stashed, not
discarded** — it is still recoverable:

```bash
git stash list        # stash@{0}: On Ha: WIP-Ha-db-init-lookups-before-Bngoc-pull
git stash pop
```

Most of its content had already landed on `Bngoc` independently.

---

## 1. A P0 bug: every Critical safety event failed

**Found by:** reading `rules.py` against the live schema, then reproducing it.

`BUSINESS_RULES_IMPLEMENTED.md` documented `UQ_IncidentReview_Current` as the
one rule the database enforces, and `rules.after_create_safety_event` queried
`IncidentReview.SupersededAt`. **The file that added the column —
`04_business_rules.sql` — was never committed.** No git history, no file, no
column.

```
POST /api/safety-events   (SeverityId = 4, Critical)
→ HTTP 400  Unknown column 'SupersededAt' in 'where clause'
```

Low, Medium and High events were unaffected, which is exactly why it survived
undetected: **the one severity that triggers the escalation was the one that
could not be recorded.** Business rule #4 had therefore never run.

**Fixed** by declaring the column inline on `IncidentReview` in the schema:

```sql
SupersededAt   DATETIME NULL,
IsCurrent      BOOLEAN AS (SupersededAt IS NULL OR NULL) STORED,
CONSTRAINT UQ_IncidentReview_Current UNIQUE (SafetyEventId, IsCurrent),
```

**Verified end to end:** Critical event → **201**, a `Pending` review opened by
`System (automatic)`, driver suspended in the same transaction, and a second
live review for the same event refused with
`Duplicate entry '501-1' for key 'UQ_IncidentReview_Current'`.

---

## 2. Gaps found by audit, and closed

A coverage audit mapped every business question and use case to the thing that
answers it. Eight gaps surfaced; three were real defects and were fixed.

### G2 — Depot transfers left no trace *(fixed)*

`Driver.DepotId` and `Vehicle.DepotId` are a cache of *where is this now*; the
`*DepotHistory` pair answers *where has it been* — and **nothing wrote to them**.
A transfer overwrote the current depot and the previous placement ceased to have
existed. 13 drivers and 13 vehicles had no placement on record at all.

The brief is explicit that this must survive: *"historical records must remain
available even when drivers transfer depots … vehicles are reassigned."*

Fixed with four hooks in `rules.py`, which required a **new `after_update` hook**
in `api.py` — it passes *both* sides of the edit, because a rule reacting to a
*change* cannot see what changed from the new row alone.

> Verified: `PUT` moving vehicle 7 from depot 2 → 1 closed history row 4 at
> `2026-08-06` and opened row 514. Exactly one open placement, matching
> `Vehicle.DepotId`.

### G3 — Closing a job stranded the vehicle, downtime was typed by hand *(fixed)*

Two problems in one flow:

1. Closing a job never set `Vehicle.Status` back. A vehicle could sit at
   `Maintenance` with every job closed — invisible to dispatch. **That reads as
   "we have no trucks", never as a database error**, which is how it survived.
2. `DowntimeHours` came from a form field. Audit query Q60 found **2 rows** where
   the typed figure disagreed with the job's own two timestamps.

Fixed with `after_create_maintenance_job` / `after_update_maintenance_job`.
Opening moves the vehicle `Available → Maintenance` (only from `Available` — an
`In Use` vehicle is out on a booking that already exists, a `Retired` one is not
coming back). Closing derives downtime and releases the vehicle, **guarded on
there being no other open job**.

The close form no longer asks for downtime; it shows the derived figure. The two
*edit* forms that still exposed it as an editable number field were also
disabled — anything typed there was silently overwritten.

> Verified: open → `Maintenance`. Close a 09:00 → 14:30 job sending **no**
> downtime → `5.50` stored, status `Available`. With two jobs open, closing the
> first leaves `Maintenance`; closing the second returns `Available`.

### G6 — Penalty conditions were not the brief's *(fixed)*

Base points always matched. **All three conditions did not.** The seeded pair
("repeat high-severity within 30 days", "event resulted in a collision") appear
nowhere in the brief — and the collision one **could never fire**, because there
is no `Collision` event type, so its lookup returned `NULL`.

Now transcribed exactly from the brief's page 7:

| Severity | Points | Condition | Additional |
|---|---|---|---|
| Low | −2 | More than 3 speeding events in a month | −10 |
| Medium | −5 | More than 2 fatigue warnings in a month | −15 |
| High | −10 | Any critical event | −10 |
| Critical | −20 | — | — |

**The interpretation, stated rather than buried:** every condition is a fact
about the driver's *month*, not about the severity row it is printed beside.
"More than 3 speeding events" counts speeding of any severity.

**The consequence worth knowing:** a condition can fire for a severity the driver
has no events in. One Critical event and no High events still trips the High
rule's "any critical event", contributing −10 on an event count of **zero**.
Requiring a High event first would make the deduction depend on how the incident
happened to be graded, which is not what the table says.

> Verified against four worked cases:
>
> | Case | Setup | Expected | Actual |
> |---|---|---|---|
> | A | 4 speeding, all Low | 100 − 8 − 10 = 82 | **82.00** |
> | B | 3 fatigue, all Medium | 100 − 15 − 15 = 70 | **70.00** |
> | C | 1 Critical, **no** High events | 100 − 20 − 10 = 70 | **70.00** |
> | D | 2 speeding only (below threshold) | 100 − 4 = 96 | **96.00** |

### Predictive alerts could not be created from the interface *(fixed)*

*Not one of the lettered gaps — raised separately.*

Alerts could be edited but not created; new ones came from seed data or a direct
API call only. `MNT.openEditor` was **PUT-only**.

It now POSTs when no `id` is given — **every page gets create support for free**.
One function rather than two, because a create form and an edit form ask for the
same fields, and two would mean maintaining the field list twice per page.

The page gained a **"+ New alert"** button, hidden unless the role may write
alerts, with a Workshop Manager seeing only their own depot's vehicles.

One thing the form must do explicitly: send `ActionTaken = 'Unactioned'`. The
column's database `DEFAULT` is `'Acknowledged'`, so a brand-new alert would
otherwise be filed as already handled. A `disabled` field would not carry it —
disabled fields are deliberately not submitted — so `openEditor` gained a small
notion of a **constant field**: hidden, sent, never shown.

> Verified: `POST` with the form's exact payload → **201**,
> `ActionTaken = Unactioned`, lands in the Unactioned tab.

### Suspension had no way out *(fixed)*

The brief blocks a driver after a critical event *"until the review has been
completed **or** he completes the safety training"*. The suspension was imposed
and **nothing ever lifted it** — it could only be cleared by editing the driver
by hand, which is how a suspension outlives the process that justified it.

Two hooks now do it, matching the brief's OR:

- **Review completed** → reinstate, but only if no *other* unresolved critical
  review remains. A driver can collect two critical events; closing the first
  must not put them back on the road while the second is open.
- **Safety training completed** → reinstate, deliberately *not* guarded on the
  review, because the brief joins them with OR. Only `Coaching` and `Remedial`
  count; `Refresher` and `Onboarding` are routine, and finishing induction
  should not end a safety suspension.

Only `OperationalStatus` is touched — a driver whose score is ≤ 50 is still
refused by `validate_vehicle_assignment`, a separate rule.

> Verified, four cases: review completed → `Eligible`. Two critical events,
> close one → still `Suspended`; close both → `Eligible`. Training completed
> with the review still `Pending` → `Eligible`. `Onboarding` completed → still
> `Suspended`.

### Mechanics could not see maintenance history *(fixed)*

The brief: *"Mechanics need access to vehicle maintenance history, diagnostic
records, previous repair information."* The `Mechanic` role could read
`ActivityAssignment` but **not** `MaintenanceJob` or `MaintenanceActivity` — a
mechanic could see the hours booked to them and nothing about the work.

Both now readable by `MECHANIC`, and deliberately **unscoped**: scoping to the
mechanic's own workshop would hide exactly what makes the history useful — a
vehicle that has moved depot carries its repair record with it, and *"has this
fault come back?"* is a question about the vehicle, not about who is holding it
today. Write stays with the workshop manager.

> Verified: `GET /api/maintenance-jobs` and `/api/maintenance-activities` as
> `jmechanic` → **200** (both were 403). `POST /api/maintenance-jobs` → **403**.

---

## 3. Five requirements checked across all four layers

| # | Requirement | DB query | Backend | API | Frontend |
|---|---|---|---|---|---|
| 1 | Repeated high-severity → coaching / retraining | ❌ → ✅ **added Q66** | ✅ | ✅ | ✅ |
| 2 | Historical records maintained | ✅ 6 of 9 mechanisms | ✅ | ✅ | ✅ |
| 3 | Maintenance jobs calculate downtime | ✅ | ✅ | ✅ | ✅ fixed |
| 4 | Penalties −2 / −5 / −10 / −20 + conditions | ✅ | ✅ | ✅ | ✅ |
| 5 | Create a predictive alert | ✅ | ✅ | ✅ | ❌ → ✅ **built** |

### #1 — the rule worked, but nothing asked the question

Q6 answers *"who is below the coaching threshold"* — a **score** question, and
not the same one. A driver with two High events scores 80, never trips the ≤ 75
rule, and still has repeated high-severity incidents by any reading of the
brief's sentence.

Added **Q66**: **19 drivers** with 2+ High/Critical events, **0 of them without a
remedial session.**

Writing it caught a second thing — my own first draft. It filtered
`SessionType IN ('Coaching','Retraining')` and reported one driver uncovered.
There is no `'Retraining'` type; the four in use are Coaching, Remedial,
Refresher and Onboarding, and that driver had two **Remedial** sessions.
Corrected to `('Coaching','Remedial')` — the two that are a response to an
incident. Counting Refresher or Onboarding would report every new starter as
remediated.

### #2 — history: six of nine mechanisms hold

The brief's page-13 list, checked one item at a time:

| Item | Mechanism | |
|---|---|---|
| Drivers transfer depots | `DriverDepotHistory` | ✅ |
| Vehicles reassigned — depot | `VehicleDepotHistory` | ✅ |
| Vehicles reassigned — driver | `VehicleAssignment`, every row closed-ended | ✅ |
| Certifications expire | Renewal = **new row** (deliberate absence of a `UNIQUE`) | ✅ |
| Maintenance rules updated — **safety penalties** | Effective-dated; **4 superseded 2023 rules retained** | ✅ |
| *(same idea)* Incident re-evaluated | `SupersededAt` + unique index | ✅ |
| Maintenance rules updated — **service intervals** | plain columns | ⚠️ **G7** |
| Predictive alert thresholds adjusted | — | ❌ **G8** |
| Suppliers change | — | ❌ G1, scope decision D-3 |

---

## 4. Index work — measured, not guessed

Two steps, because the first alone was wrong once.

**Step 1 — selectivity.** `EXPLAIN FORMAT=JSON` over all 69 queries, keeping the
full table scans, then reading the optimiser's own `filtered` estimate: the
percentage of scanned rows the predicate keeps. Low `filtered` is the case *for*
an index; high is the case *against*. 25 scans over ≥ 50 rows across 20 queries.

**Step 2 — measurement.** 500 rows cannot tell a scan from a seek, so each
candidate was benchmarked with its table inflated to **~256 000 rows**, dropping
and recreating the index around the query, three runs averaged.

### Kept — three

| Index | Rows examined | Time | Gain |
|---|---|---|---|
| `IX_SafetyEvent_Timestamp_Driver` | 255 498 → 52 | 421 → 12 ms | **35×** |
| `IX_TrainingSession_Type_Status` | 254 290 → 11 146 | 102 → 16 ms | **6.4×** |
| `IX_DriverCertification_Expiry` | 255 960 → 3 251 | 74 → 13 ms | **5.7×** |

### Rejected — and why

| Candidate | Result | Reason |
|---|---|---|
| `VehicleAssignment (Start, End)` | 255 750 → 127 875 rows, **64 → 76 ms** | **Halves rows examined and is slower.** `NOW() BETWEEN Start AND End` ranges on the leading column only, so it index-scans ~50% of the table then fetches each hit. **Rows examined is not the metric.** |
| `VehicleAssignment (VehicleId, Start, End)` | 10 → 10 ms at 808 assignments/vehicle | Serves a *write* path (the double-booking check), so it was measured against the hardest case — a booking with no clash. No difference: the predicate leads with `VehicleId = ?` and InnoDB's FK index already answers that. |
| `IncidentReview (ReviewStatus)` | 94 → 34 ms, 2.8× | Genuinely faster, still dropped — read once per page, not per row. An index is a permanent write cost. |
| `DriverSafetyScore (Score)` | 19 → 9 ms, 2.1× | Same reasoning. |
| `Vehicle (Status)` | 11 → 11 ms | Below the noise floor at 500 rows. |
| `MaintenanceJob (ClosedDate)` open / closed | 29 → 67 ms / 49 → 47 ms | `filtered` 81–90% — the predicate excludes almost nothing. |
| `Driver.OperationalStatus` | not built | `filtered` 91%; Q49 ORs four columns, which no composite can serve. |
| Every FK column | not built | InnoDB already indexes all 46. A single-column FK index duplicates an existing B-tree and slows writes for no read gain. |

The first `VehicleAssignment` row is what justifies the whole exercise: step 1
accepted it at `filtered` 11%, and only the benchmark showed it loses.

**One trap worth knowing:** creating `(VehicleId, …)` *consumes* the foreign
key's index — MySQL drops the standalone one as redundant, then refuses to drop
the composite (`needed in a foreign key constraint`) until a plain index on
`VehicleId` is put back.

---

## 5. Final structure

### `db/init/` — five files, one per concern

Numbers are **execution order**, dictated by dependency. MySQL runs
`/docker-entrypoint-initdb.d` in filename order, on the first boot only.

| File | Holds | Lines |
|---|---|---|
| `01_schema.sql` | 30 `CREATE TABLE`s and nothing else | 412 |
| `02_seed.sql` | Demo rows → generated volume → derived backfills | 9 882 |
| `03_logic.sql` | Triggers / procedures / events — **empty by design** | 104 |
| `04_index.sql` | The 3 measured indexes | 151 |
| `05_view.sql` | `VehicleServiceStatus` | 56 |

Replaced a six-file layout in which three files were *migrations* — `ALTER TABLE`
statements modifying tables the schema had created seconds earlier, on a database
that is always empty at that point, wrapped in ~150 lines of
`INFORMATION_SCHEMA` guards and `PREPARE`/`EXECUTE` ceremony defending against a
re-run that cannot happen. Worse, it hid the real schema: reading
`01_schema.sql` did not show `Vehicle.LastServiceDate`,
`VehicleCategory.ServiceIntervalKm` or `MaintenanceJob.Priority`.

**Two placement decisions are load-bearing:**

- **Indexes after the seed.** Building an index on an empty table is free;
  *maintaining* one costs on every insert. Declared alongside the tables,
  loading ~10 000 rows pays that cost 10 000 times to reach identical B-trees.
- **Logic after the seed too.** This only matters once a trigger is added. The
  seed deliberately contains 9 rows violating the certification rules — the
  honest state of a fleet whose rules arrived after its data. A trigger created
  *before* the seed would either reject them or force the seed to be sanitised
  into something that proves nothing. Created *after*, new writes are guarded
  and history is left alone: the same policy the backend validators follow.

**On `03_logic.sql` being empty.** It ships anyway, with the reasoning, because
"no triggers" is decision D-5 and not an omission — and an empty file is where
someone will look. Of nine business rules exactly one is enforced by the
database, and it is a *constraint*, not procedural code. The other eight are in
`rules.py` for four reasons the file spells out, the blunt one being that
`SIGNAL SQLSTATE` returns a string where the application returns *"Tran Thi Binh
is missing the certification required for this vehicle category: Class E
License"*. The honest cost is stated too: a direct `INSERT` from Workbench
bypasses all eight. `DELIMITER` boilerplate is included so adding one later is
filling in a blank, not rediscovering the shape.

### `db/queries/` — the deliverable split in two

| File | Holds |
|---|---|
| `01_workbench_queries.sql` | **69 queries.** Paste into MySQL Workbench, execute, read the answer. No application needed. |
| `02_backend_logic.md` | **9 rules.** Each with what it decides, why it cannot be a `SELECT` or a constraint, the code, the SQL inside it, the file and line, and how to trigger it on the web. |

The line is **not** "hard queries versus easy queries". A `SELECT` answers a
question about rows that already exist and changes nothing. A rule reads several
tables, *decides*, and *writes* the consequence in one transaction — a shape a
`SELECT` does not have. The concrete test:

```sql
UPDATE Vehicle SET DepotId = 3 WHERE VehicleId = 7;   -- legal in Workbench
```

moves the vehicle and writes **no** depot history; the same edit through the web
app closes the open placement and opens a new one. Workbench bypasses the rule
and nothing in the schema stops it.

---

## 6. Verification — the numbers

Rebuilt from empty, all five scripts in order, no errors:

| | |
|---|---|
| Tables | **30** |
| Views | **1** |
| Foreign keys | **46** |
| `CHECK` constraints | **20** |
| `UNIQUE` constraints | **20** |
| Secondary indexes | **3** |
| Triggers / routines | **0** (by design) |
| Vehicles | **500** |
| **Coverage queries** | **69 / 69 run clean** |

### Audit set — each returns 0 on healthy data

| Check | Before | After |
|---|---|---|
| Q60 Downtime disagreeing with the wall clock | 2 ⚠️ | **0** ✅ |
| Q61 Event depot contradicting its driver's | 0 | **0** ✅ |
| Q62 Scoped role with no scope (ghost account) | 0 | **0** ✅ |
| Q63 Score disagreeing with its own breakdown | 0 | **0** ✅ |
| Q64 Vehicle booked to two drivers at once | 0 | **0** ✅ |
| Vehicles stuck `Maintenance` with every job closed | 1 ⚠️ | **0** ✅ |
| Open jobs whose vehicle is not `Maintenance` | 40 ⚠️ | **0** ✅ |
| Subjects with no depot history | 26 ⚠️ | **0** ✅ |
| Q65 Uncertified driver assignments / mechanic bookings | 3 / 6 | 3 / 6 ⚠️ |

**Q65 is the one deliberate exception.** Those 9 rows predate the validators,
which run on write. Stated openly in `BUSINESS_RULES_IMPLEMENTED.md` rather than
hidden by deleting them — and they are what makes the audit query worth having.

---

## 7. Still open

| | Item | Severity | Position |
|---|---|---|---|
| **G1** | No parts / inventory / supplier tables | — | **Not a defect.** Brief *extension* task, formally dropped as decision D-3. Q41 and Q42 prove the absence rather than omitting the questions. |
| **G4** | Alert → job conversion is not atomic | minor | Two API calls. If the second fails, an alert reads `Acknowledged` while its job exists. Low impact: the join is on `MaintenanceJob.AlertId`, written first. |
| **G7** | Service intervals are not versioned | minor | `VehicleCategory.ServiceIntervalKm/Days` are plain columns. Changing one re-judges every past service position against a rule that did not exist then. `SafetyEventPenaltyRule` does this correctly; this is the same kind of fact and does not. Not fixed: it changes a view four pages depend on, and D-5's reasoning applies — an untested change is worse than a documented limitation. |
| **G5** | Nothing distinguishes a licence from a certification | minor | The schema has no `CertificationType`, so Q3 has to spell the licence names out. One column would fix it. |
| **G8** | Alert thresholds not modelled | scope | Defensible — the brief says telemetry is *"processed by external systems"*, so thresholds live in the diagnostics equipment. The consequence is still real: loosen a threshold and older alerts cannot be told from newer ones. |

Fixed and closed: **G2** (depot history), **G3** (job close and downtime),
**G6** (penalty rules), plus the predictive-alert create form and the
critical-event bug.

---

## 8. Confluence is out of date in three places

Worth correcting before the space is exported, since these are submitted
documents:

1. **Week 6 page** states **44 FK / 18 UNIQUE / 14 CHECK**. Actual: **46 / 20 / 20**.
2. **Landing page** lists depot **Hải Phòng**. The brief and the seed both use **Cần Thơ**.
3. **Landing page** says *88 Jira issues*; the Task Management page says *70*.

Also outstanding on Confluence's own register: **LT-67** (index benchmark) — the
measurements in §4 above are exactly that deliverable and can be pasted into the
Week 9 page's empty results table.

---

## 9. Commits

| Commit | Title |
|---|---|
| `578659c` | Fold the db/init migrations into the schema and fix the critical-event bug |
| `cbc0a35` | Close the depot-history, job-close and penalty-rule gaps; index by measurement |
| `f43b722` | Move indexes into their own file and cut nine down to three |
| `df0e71d` | Split the deliverable in two: what SQL can answer, and what it cannot |
| `1a02f9b` | Add the create-alert form, and close the gaps found checking five requirements |
| `b976258` | Finalize db/init as five files, one per concern |

All six are on `main` via PR #7 (`96d7781`).

---

## 10. Reproducing any of it

```bash
# Full rebuild from empty — this is what every number above was measured on
docker compose down -v && docker compose up -d

# The 69 queries, in Workbench or from a shell
docker exec -i fleet_db mysql -ufleet -pfleetpass LogisticsCompanyDB \
  < db/queries/01_workbench_queries.sql

# The rules a query cannot express — needs the app
#   http://localhost:8080        the web app
#   http://localhost:8000/docs   Swagger, for the API directly
```

Related documents:

| File | What it holds |
|---|---|
| `COVERAGE_MATRIX.md` | Every business question and use case → what answers it, at which layer |
| `db/queries/02_backend_logic.md` | The nine rules, with code, embedded SQL and file:line |
| `BUSINESS_RULES_IMPLEMENTED.md` | The rules as implemented, and the layer each sits at |
| `DB_3NF_NULL_REVIEW.md` | Normalisation and null-semantics review |
