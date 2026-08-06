# Coverage matrix — what is answerable, and at which layer

Every business question and website use case, mapped to the thing that actually
answers it, with the layer named. Verified by execution, not by reading: all 69
queries in `db/queries/01_workbench_queries.sql` were run against a freshly built
database (`docker compose down -v && docker compose up -d`) and all 69 returned
without error. Row counts quoted below are from that run.

## The two deliverables this matrix indexes

| File | Holds | How to run it |
|---|---|---|
| `db/queries/01_workbench_queries.sql` | 69 queries — everything a `SELECT` can answer | Paste into MySQL Workbench. No application needed. |
| `db/queries/02_backend_logic.md` | 10 rules — everything a `SELECT` **cannot** | Only through the web app or the API. Each entry has the code, its embedded SQL, and the file and line. |
| `db/queries/03_transactions.sql` | 4 transactions — T-1 to T-4, as runnable SQL | MySQL Workbench. Every one ends in `ROLLBACK`, so the file runs against the demo database without changing it. |

The split is not "hard queries versus easy queries". A `SELECT` answers a
question about rows that already exist and changes nothing. A rule reads several
tables, *decides*, and *writes* the consequence in one transaction — a shape a
`SELECT` does not have. The concrete test: `UPDATE Vehicle SET DepotId = 3` in
Workbench moves the vehicle and writes no depot history; the same edit through
the web app closes the open placement and opens a new one.

## How to read the Layer column

| Layer | Meaning |
|---|---|
| **SQL** | A plain `SELECT` answers it. Nothing else is needed. |
| **SQL + schema** | A `SELECT` answers it, but only because a column, view or `CHECK` exists to be selected. Named so the schema work is visible. |
| **DB constraint** | The rule is enforced by the database itself and cannot be bypassed, even by writing to the API directly. |
| **Backend** | The rule takes a decision between several queries, or writes a side effect, inside one transaction. A `SELECT` can show the rows it left behind — never the rule. |
| **Backend + SQL** | The backend computes or enforces it; a query reads the result back. Both halves are listed. |

The distinction that matters: **a query can verify a rule held, but cannot be
the rule.** Section 6 of `01_workbench_queries.sql` (Q60–Q65) is the closest a
`SELECT` gets — each returns 0 on healthy data.

---

## 1. Business questions

### Fleet safety — 11 of 11 answerable

| # | Question | Query | Layer | Result |
|---|---|---|---|---|
| 1 | Drivers with the most safety incidents | Q1 | SQL | 15 rows. Ties break on severity weight, so three criticals outrank three low events. |
| 2 | Drivers with repeated speeding incidents | Q2 | SQL | 29 rows. `HAVING COUNT(*) >= 2` — "repeated" is the question. |
| 3 | Drivers with expired **licences** | Q3 | SQL | 38 rows. ⚠️ **Partial** — see gap G5. |
| 4 | Drivers with expired certifications | Q4 | SQL | 25 rows. Excludes anyone who has since renewed. |
| 5 | Drivers requiring retraining | Q6 | **Backend + SQL** | 33 rows. `rules._ensure_coaching` books the session at score ≤ 75; Q6 reads it back. |
| 6 | Drivers inactive because of critical incidents | Q7 | **Backend + SQL** | 42 rows. `rules.after_create_safety_event` sets the suspension; Q7 reads it back. |
| 7 | Each driver's monthly safety scores | Q8, Q9 | **Backend + SQL** | `rules.recalculate_month` computes; Q8 lists, Q9 shows the deduction breakdown. |
| 8 | Depots with the highest incident rate | Q10 | SQL | Events **per driver**, not a raw count — a raw count only ever ranks the biggest depot first. |
| 9 | Vehicles associated with severe incidents | Q11 | SQL | 20 rows, High + Critical. |
| 10 | How many unresolved incidents exist | Q12 | SQL | Grouped by `ReviewStatus`. |
| 11 | Which incidents require review | Q13 | SQL | Serious events with no completed review, including events with no review at all. |
| — | *(brief p.6)* Drivers with **repeated high-severity** incidents needing coaching or retraining | **Q66** | SQL | 19 drivers with 2+ High/Critical events. **0 of them lack a remedial session.** Not one of the 29 numbered questions — it is the brief's own sentence, and it is not the same question as #5: a driver with two High events scores 80 and never trips the ≤ 75 rule, yet has repeated high-severity incidents by any reading. Q66 counts events; Q6 reads scores. |

### Fleet operations — 8 of 8 answerable

| # | Question | Query | Layer | Result |
|---|---|---|---|---|
| 12 | Which vehicles are available | Q16 | SQL | |
| 13 | Which vehicles are under maintenance | Q17 | SQL | 58 rows, with the job holding each one. |
| 14 | Which vehicles are awaiting inspection | Q18 | **SQL + schema** | 8 rows. Needs `CHK_Vehicle_Status` to make the state expressible. |
| 15 | Which vehicles are assigned to which drivers | Q19 | SQL | `NOW() BETWEEN Start AND End`; `EndDatetime` is `NOT NULL`, so an assignment always says when the vehicle comes back. |
| 16 | Which vehicles belong to each depot | Q20 | SQL | |
| 17 | Vehicle maintenance history | Q21 | SQL | Activities rolled up per job. |
| 18 | Vehicle downtime history | Q22 | **Backend + SQL** | `rules.after_update_maintenance_job` derives `DowntimeHours` from the job's own timestamps when it closes; Q22 aggregates it. |
| 19 | Current vehicle status | Q23 | SQL | |

### Workshop management — 8 of 10 answerable, 2 impossible

| # | Question | Query | Layer | Result |
|---|---|---|---|---|
| 20 | Vehicles requiring urgent repair | Q25 | **SQL + schema** | 41 rows. Needs `MaintenanceJob.Priority`. Deliberately *not* the same idea as "overdue", which measures how long a job has been sitting. |
| 21 | Vehicles overdue for service | Q27 | **SQL + schema** | 63 overdue. Answered by the `VehicleServiceStatus` view — a view, not a column, because due-ness changes every day and with every odometer reading. |
| 22 | Vehicles awaiting inspection | Q18 | SQL + schema | (same as #14) |
| 23 | Vehicles with repeated failures | Q30 | SQL | `MaintenanceActivity.RepeatFault`. |
| 24 | Workshop workload | Q31 | SQL | Labour hours reach a workshop only through `ActivityAssignment → MaintenanceActivity → MaintenanceJob`. Each measure is aggregated in its own subquery — joining them in one pass multiplies the rows together. |
| 25 | Maintenance costs by vehicle model | Q34 | SQL | |
| 26 | **Parts below reorder threshold** | Q41 | ❌ **Impossible** | No `Part`, `Inventory` or `Stock` table exists. Q41 proves it by returning 0 rows from `INFORMATION_SCHEMA`. See gap G1. |
| 27 | Mechanics with required certifications | Q36 | **Backend + SQL** | Q36 reads who is qualified; `rules.validate_activity_assignment` is what actually refuses an unqualified booking. |
| 28 | **Supplier performance** | Q42 | ❌ **Impossible** | No `Supplier` or `Vendor` table. See gap G1. |
| 29 | Vehicle downtime | Q22 | SQL | (same as #18) |

**Business questions: 27 of 29 answerable. The 2 that are not are missing their
tables, not their queries.**

---

## 2. Website use cases

### Authentication

| Use case | Layer | Where |
|---|---|---|
| Login | **Backend** | `auth.py` — bcrypt verify against `PasswordHash`, returns a JWT. |
| Logout | Frontend | Token discarded client-side. |
| Role-based access | **Backend** | `POLICY` in `api.py`. Row scoping is a query rewrite (`WHERE DepotId = <yours>`), which no constraint can express. Q45 writes that rewrite out by hand; Q43/Q44 show the roles and their scopes. |

### Driver management

| Use case | Layer | Where |
|---|---|---|
| Add / Edit / View driver | CRUD | Generic `/api/drivers`. |
| **Delete driver** | **Backend** | `rules.validate_driver_delete` + `before_delete_driver`. Needed because the schema disagrees with itself: four child tables `CASCADE` (history vanishes silently), two `RESTRICT` (MySQL answers with a raw 1451). The rule allows a delete only while the driver has no record of what they *did*, and deactivates instead. |

### Certification management

| Use case | Layer | Where |
|---|---|---|
| Add certification | CRUD | |
| **Renew certification** | Schema | A renewal is a **new row**, not an overwrite — guaranteed by the deliberate *absence* of a `UNIQUE (DriverId, CertificationId)`. Q46 shows the full history including expired rows. |
| Expire certification | Data | `ExpiryDate`. `NULL` means "never expires", not "unknown" — Q5 buckets on that. |
| "Prevent assigning expired certifications" | **Backend** | `rules.validate_vehicle_assignment` checks validity **on the day of the assignment**, not merely today. Q47 is the read-only twin. |

### Vehicle management

| Use case | Layer | Where |
|---|---|---|
| Register vehicle | CRUD | |
| Update odometer | CRUD | |
| **Change depot** | **Backend** | `rules.after_update_vehicle` closes the open `VehicleDepotHistory` row and opens a new one, same transaction. A bare `UPDATE` in Workbench does **not** — see `db/queries/02_backend_logic.md` §6. |
| Change status | CRUD + **DB constraint** | `CHK_Vehicle_Status` restricts it to the five real states. |
| Retire vehicle | CRUD | `Status = 'Retired'`; the service view excludes retired vehicles. |

### Vehicle assignment — fully covered

`rules.validate_vehicle_assignment` enforces all five checks the brief names,
plus three more, in one transaction:

| Check | Implemented |
|---|---|
| Vehicle available | ✅ |
| Vehicle not under maintenance | ✅ blocks `Maintenance`, `Under Maintenance`, `Out of Service`, `Awaiting Inspection`, `Retired` |
| Driver active | ✅ `EmploymentStatus` |
| Driver licence valid | ✅ via the certification requirement |
| Driver certifications valid | ✅ **on the day of the assignment** |
| *(extra)* No double-booking | ✅ overlap check — MySQL has no exclusion constraint over time ranges, so this can only be application logic |
| *(extra)* Not in the past | ✅ with a 60-second clock-skew allowance |
| *(extra)* Safety score > 50 | ✅ |

**Layer: Backend.** Q48 lists who is eligible and Q49 lists who is blocked and
why — but the rule itself cannot be a query, because it must hold a row lock
between reading and writing. Q64 verifies no double-booking ever landed: **0**.

### Driver safety

| Use case | Layer | Where |
|---|---|---|
| Record incident | CRUD + **Backend** | A `Critical` event opens a review and suspends the driver in the *same transaction* — `rules.after_create_safety_event`. |
| Review incident | CRUD + **DB constraint** | `UQ_IncidentReview_Current` allows unlimited superseded reviews per event and **exactly one live one**. This is the only rule in the system a database constraint enforces. |
| Add review comments | CRUD | |
| Record coaching | **Backend** | `_ensure_coaching` books it automatically at score ≤ 75, keyed on driver + period so recalculating a month does not book a second session. Q15 reads them back. |
| Mark review complete | CRUD | |

### Predictive alerts

| Use case | Layer | Where |
|---|---|---|
| **Create alert** | Frontend + CRUD | *+ New alert* on the Predictive Alerts page, gated on write permission. Previously **edit-only** — a new alert could be added by seed data or a direct API call, but not through the interface. `MNT.openEditor` now POSTs when no `id` is given, and the form sends `ActionTaken = 'Unactioned'` explicitly because the column's database `DEFAULT` is `'Acknowledged'`, which would file a brand-new alert as already handled. |
| View alert | CRUD | Q39 groups alerts by type and action. |
| Escalate alert | CRUD | `ActionTaken = 'Escalated'`. |
| Resolve alert | CRUD | |
| **Convert alert → maintenance job** | Frontend | ⚠️ **Gap G4** — two separate API calls, not atomic. Q40 reads the alerts that did become jobs. |

### Maintenance jobs

| Use case | Layer | Where |
|---|---|---|
| Create job | CRUD | |
| Add activities | CRUD | |
| **Assign mechanics** | **Backend** | `rules.validate_activity_assignment` refuses an uncertified or inactive mechanic. The UI mirrors it — the dropdown lists only qualified people. Q65 verifies. |
| **Close job** | CRUD | ⚠️ **Gap G3** — does not release the vehicle. |
| **Calculate downtime** | — | ⚠️ **Gap G3** — typed by hand, not derived. |
| Record maintenance cost | CRUD | |

### Mechanics and reports

| Use case | Layer | Where |
|---|---|---|
| Manage mechanics / certifications | CRUD | |
| Assign mechanics to activities | Backend | (as above) |
| Reports dashboard | SQL via API | `reports.html` / `reports.js`. Each section states what it needs, so one 403 does not take the page down — no single role can read both safety and maintenance. |

---

## 2a. Historical records — the brief's page-13 requirement

> *"Historical records must remain available even when: drivers transfer depots ·
> certifications expire · suppliers change · vehicles are reassigned ·
> maintenance rules are updated · predictive alert thresholds are adjusted."*

Six items. Checked one at a time against the built database:

| Brief's item | Mechanism | Status |
|---|---|---|
| Drivers transfer depots | `DriverDepotHistory`, closed and reopened by `rules.after_update_driver` | ✅ 513 rows, 0 subjects without a placement |
| Vehicles are reassigned — **depot** | `VehicleDepotHistory`, same pair of hooks | ✅ 513 rows |
| Vehicles are reassigned — **driver** | `VehicleAssignment`, every row closed-ended | ✅ 500 rows |
| Certifications expire | Renewal is a **new row**, guaranteed by the deliberate absence of `UNIQUE (DriverId, CertificationId)`. `ExpiryDate` `NULL` = never expires | ✅ Q46 shows expired rows alongside current |
| Maintenance rules are updated — **safety penalties** | `SafetyEventPenaltyRule` is effective-dated (`EffectiveFrom` / `EffectiveTo`) | ✅ 4 rules in force + **4 superseded 2023 rules retained**, so a 2023 month still scores on 2023's rules |
| *(not in the list, but the same idea)* Incident re-evaluated | `IncidentReview.SupersededAt` + `UQ_IncidentReview_Current` | ✅ unlimited superseded reviews, exactly one live |
| Maintenance rules are updated — **service intervals** | `VehicleCategory.ServiceIntervalKm` / `Days` are plain columns | ⚠️ **not versioned** — see G7 |
| Predictive alert thresholds are adjusted | — | ❌ **not modelled** — see G8 |
| Suppliers change | — | ❌ no supplier table — scope decision D-3, see G1 |

**Six of nine mechanisms hold; three do not.** The two new ones are recorded as
G7 and G8 below rather than left for a marker to notice.

---

## 3. Gaps — what is genuinely missing

Ordered by how much they cost.

### G1 — No parts, inventory or supplier tables · *scope decision, defensible*

Two business questions (#26, #28) cannot be asked. These are **extension tasks
4 items in the brief**, formally dropped as decision D-3 on 20 July. Q41 and Q42
prove the absence rather than quietly omitting the questions.

**Not a defect** — a recorded scope decision. Leave as is.

### G2 — Depot transfers now write history · ✅ **FIXED**

`vehicles.js` PUT `DepotId` straight onto `Vehicle` and nothing wrote
`VehicleDepotHistory`; the same applied to drivers. 13 vehicles and 13 drivers
had no placement on record at all.

**Fixed** by four hooks in `rules.py`, wired through a new `after_update` hook
in `api.py` that receives both sides of the edit — a rule reacting to a *change*
cannot see what changed from the new row alone:

| Hook | Does |
|---|---|
| `after_create_driver` / `after_create_vehicle` | Opens the first placement, so a subject never exists without one |
| `after_update_driver` / `after_update_vehicle` | On a depot change: closes the open row with today's date, opens a new one — same transaction |

Section 3 of `02_seed.sql` backfills the 26 subjects that predate the rule.

**Invariant held:** exactly one open placement per subject, and its `DepotId`
equals the subject's current `DepotId`. Verified end to end — a `PUT` moving
vehicle 7 from depot 2 to depot 1 left history row 4 closed at `2026-08-06` and
opened row 514, with exactly one open placement.

### G3 — Closing a job releases the vehicle and derives downtime · ✅ **FIXED**

Two problems in one flow, both closed:

1. **Release.** Closing a job never set `Vehicle.Status` back. A vehicle could
   sit at `Maintenance` with no open job — invisible to dispatch, and the
   failure reads as *"we have no trucks"* rather than as a database error.
2. **Downtime.** `DowntimeHours` came from a form field, and Q60 found 2 rows
   where the typed figure disagreed with the job's own timestamps.

**Fixed** by `after_create_maintenance_job` and `after_update_maintenance_job`:

- Opening a job moves the vehicle `Available → Maintenance`. Only from
  `Available`: an `In Use` vehicle is out on a booking that already exists and a
  `Retired` one is not coming back, so overwriting either would contradict a
  record written elsewhere.
- Closing derives `DowntimeHours` from `OpenedDate`/`ClosedDate` and hands the
  vehicle back — **guarded on there being no other open job**, so closing one of
  two does not advertise the vehicle as available while the second runs.
- Re-opening a closed job reverses both.

The close form no longer asks for downtime; it shows the derived figure instead,
because leaving it as an input invited exactly the disagreement Q60 measured.

**Verified end to end:** open → `Maintenance`; close a 09:00→14:30 job with no
`DowntimeHours` in the request → `5.50` stored and status `Available`; with two
jobs open, closing the first leaves `Maintenance` and closing the second returns
`Available`.

| Check | Before | After |
|---|---|---|
| Q60 downtime disagreeing with the clock | 2 | **0** |
| Vehicles stuck `Maintenance` with every job closed | 1 | **0** |
| Open jobs whose vehicle is not `Maintenance` | 40 | **0** |
| Vehicles / drivers with no depot history | 26 | **0** |

### G4 — Alert → job conversion is not atomic · *minor*

The frontend creates the job, then updates the alert in a second call. If the
second fails, an alert reads `Acknowledged` while its job exists. Low impact —
the join in Q40 is on `MaintenanceJob.AlertId`, which is written first and is
the value that matters.

### G5 — Nothing in the schema distinguishes a licence from a certification · *minor*

Q3 has to spell out `'Standard Licence'`, `'Heavy Vehicle Licence'` by name. A
`Certification.CertificationType` column would make the question askable
properly. Recorded in the query's own comment.

### G6 — Penalty rules now match the brief · ✅ **FIXED**

The base points always matched; all three *conditions* did not. The seed carried
"Repeat high-severity event within 30 days" (−5) and "Event resulted in a
collision" (−10), neither of which appears in the brief — and the brief's own
three conditions were not implemented at all. Worse, the collision condition
could never fire: there is no `Collision` event type in the brief's list, so the
lookup it depended on returned `NULL`.

Now transcribed exactly (page 7):

| Severity | Points | Condition | Additional |
|---|---|---|---|
| Low | −2 | More than 3 speeding events in a month | −10 |
| Medium | −5 | More than 2 fatigue warnings in a month | −15 |
| High | −10 | Any critical event | −10 |
| Critical | −20 | — | — |

**The interpretation, stated rather than buried:** every condition is a fact
about the driver's *month*, not about the severity bucket it is printed beside.
"More than 3 speeding events" counts speeding of any severity. `_month_context`
computes the three counts in one pass per month and
`_additional_condition_met` matches on the stored condition text.

The consequence worth knowing: **a condition can fire for a severity the driver
has no events in.** A driver with one Critical event and no High events still
trips the High rule's "Any critical event", so that rule contributes −10 on an
event count of zero. Requiring a High event first would make the deduction
depend on how the incident happened to be graded, which is not what the table
says.

**Verified against four cases:**

| Case | Setup | Expected | Actual |
|---|---|---|---|
| A | 4 speeding events, all Low | 100 − 8 − 10 = **82** | 82.00 ✅ |
| B | 3 fatigue warnings, all Medium | 100 − 15 − 15 = **70** | 70.00 ✅ |
| C | 1 Critical, no High events | 100 − 20 − 10 = **70** | 70.00 ✅ |
| D | 2 speeding only — below threshold | 100 − 4 = **96** | 96.00 ✅ |

Case C's breakdown stores two rows: `High, count 0, triggered, −10` and
`Critical, count 1, −20`. Q63 (score equals 100 minus its own breakdown) returns
**0**.

### G7 — Service intervals are not versioned · *minor, but it is a history gap*

`VehicleCategory.ServiceIntervalKm` and `ServiceIntervalDays` are plain columns.
Changing a refrigerated truck's interval from 20 000 km to 15 000 km rewrites
history: every past service position is instantly re-judged against a rule that
did not exist at the time, and nothing records that the rule changed.

The brief lists *"maintenance rules are updated"* among the things history must
survive. `SafetyEventPenaltyRule` does this correctly — `EffectiveFrom` /
`EffectiveTo`, with the superseded 2023 rules still in the table. The service
interval is the same kind of fact and does not.

**Fix, if the project continued:** the same effective-dated shape —
`VehicleCategoryServiceRule (CategoryId, IntervalKm, IntervalDays,
EffectiveFrom, EffectiveTo)`, and `VehicleServiceStatus` joins the rule in force.
Not done here: it changes a view four pages depend on, ten days from submission,
and the same reasoning as decision D-5 applies — an untested change is worse
than a documented limitation.

### G8 — Predictive alert thresholds are not modelled · *scope*

The brief's history list ends with *"predictive alert thresholds are adjusted"*.
There is no threshold anywhere in the schema: `PredictiveAlert` records that an
alert **fired**, not the rule that decided it should.

This is defensible and worth stating as a decision rather than an oversight —
the brief itself says the raw telemetry is *"processed by external systems"*,
so the thresholds live in the diagnostics equipment, not in this database. What
the database is asked to keep is the resulting alert, and it does.

The consequence is nonetheless real: if a threshold is loosened, older alerts
cannot be distinguished from newer ones, and nothing in the schema says so.

---

## 4. Verification — the audit set

Q60–Q65 each return 0 on healthy data. Actual results on the rebuilt database:

| Check | Was | Now |
|---|---|---|
| Q60 Stored downtime disagreeing with the wall clock | 2 ⚠️ | **0** ✅ |
| Q61 Safety event whose depot contradicts its driver's | 0 | **0** ✅ |
| Q62 Scoped role with no scope (ghost account) | 0 | **0** ✅ |
| Q63 Score disagreeing with its own breakdown | 0 | **0** ✅ |
| Q64 Vehicle booked to two drivers at once | 0 | **0** ✅ |
| Q65 Uncertified driver assignments | 3 ⚠️ | 3 ⚠️ |
| Q65 Uncertified mechanic bookings | 6 ⚠️ | 6 ⚠️ |

The 9 certification violations are hand-written seed rows that **predate the
rules**. Validators run on write, so existing rows are untouched — this is
stated openly in `BUSINESS_RULES_IMPLEMENTED.md` rather than hidden by deleting
the rows. They are the one deliberate exception: everything else in the audit
set is 0.

---

## 4a. Index selection — measured, not guessed

Two steps, because the first one alone was wrong once.

**Step 1 — selectivity.** `EXPLAIN FORMAT=JSON` over all 69 queries, keeping the
full table scans, and reading the optimiser's `filtered` estimate: the
percentage of scanned rows the predicate keeps. **Low `filtered` is the case for
an index**; high is the case against. 25 scans over ≥50 rows across 20 queries.

**Step 2 — measurement.** 500 rows cannot tell a scan from a seek, so each
candidate was benchmarked with its table inflated to ~256 000 rows, dropping and
recreating the index around the query, three runs averaged.

**Kept — three, in `db/init/04_index.sql`:**

| Index | Rows examined | Time | Gain |
|---|---|---|---|
| `IX_SafetyEvent_Timestamp_Driver` | 255 498 → 52 | 421 → 12 ms | **35×** |
| `IX_TrainingSession_Type_Status` | 254 290 → 11 146 | 102 → 16 ms | **6.4×** |
| `IX_DriverCertification_Expiry` | 255 960 → 3 251 | 74 → 13 ms | **5.7×** |

Three rather than nine. Every index is paid for on every write, so the bar is a
measured gain on a query that actually runs — not a plausible argument.

**Rejected, each built and measured first:**

| Candidate | Result | Why |
|---|---|---|
| `VehicleAssignment (Start, End)` | 255 750 → 127 875 rows, **64 → 76 ms** | Halves rows examined and is *slower*. `NOW() BETWEEN Start AND End` ranges on the leading column only, so it index-scans ~50% of the table then fetches each row. **Rows examined is not the metric.** |
| `VehicleAssignment (VehicleId, Start, End)` | 10 → 10 ms at 808 assignments per vehicle | Serves a *write* path — the double-booking check on every dispatch — so it was measured against the hardest case, a booking with no clash. No difference: the predicate leads with `VehicleId = ?` and InnoDB's FK index already answers that. |
| `IncidentReview (ReviewStatus)` | 94 → 34 ms, 2.8× | Genuinely faster, still dropped: the pending-review count is read once per page, not per row, and an index is a permanent write cost. |
| `DriverSafetyScore (Score)` | 19 → 9 ms, 2.1× | Same reasoning. |
| `Vehicle (Status)` | 11 → 11 ms | `filtered` 10% and the optimiser chooses it, but at 500 rows the gain is below the noise floor — no measurement to justify it. |
| `MechanicCertification (ExpiryDate)` | not measured | Twin of a kept index, but read one job card at a time rather than across the fleet. |
| `MaintenanceJob (ClosedDate)` open jobs | 29 → 67 ms | A second index on the same column gave the optimiser a worse choice. |
| `MaintenanceJob (ClosedDate)` closed jobs | 49 → 47 ms | `filtered` 81–90% — the predicate excludes almost nothing. |
| `Driver.OperationalStatus` | not built | `filtered` 91%; Q49 ORs four columns, which no composite can serve. |
| `SafetyEvent.DepotId` | not built | Q61 compares two columns row by row — no predicate to serve. |
| Every FK column | not built | InnoDB already indexes all 46. A single-column FK index duplicates an existing B-tree and slows writes for no read gain. |

The first `VehicleAssignment` row is the one that justifies the whole exercise:
step 1 accepted it at `filtered` 11%, and only the benchmark showed it makes its
query slower.

**Placement.** The indexes live in `db/init/04_index.sql`, not in the schema,
and run last. Building an index costs nothing on an empty table but maintaining
one costs on every insert, so the dataset loads against bare tables and the
B-trees are built once at the end. Keeping them out of `01_schema.sql` also
keeps that file readable as the model: the schema says what the data *is*, an
index is a bet about how it will be *read*, and dropping one changes no answer
the database gives.

---

## 5. Summary

**Business questions — 29 listed:**

| | Count | Which |
|---|---|---|
| Answerable by SQL alone | 19 | #1–4, #8–13, #15–19, #23–25, #29 |
| Askable only because a column or view was added | 4 | #14, #20, #21, #22 |
| Backend computes it, SQL reads it back | 4 | #5, #6, #7, #27 |
| Impossible — the table does not exist | 2 | #26 parts, #28 suppliers |
| **Total** | **29** | **27 answerable** |

**Website use cases — 38 listed:**

| | Count | Which |
|---|---|---|
| Fully covered | 37 | includes Change depot, Close job and Calculate downtime, all fixed |
| Has a gap | 1 | Convert alert→job (G4) — two API calls, not atomic |

**Rules by layer:**

| Layer | Rules |
|---|---|
| **Database constraint** — cannot be bypassed | One live `IncidentReview` per event, history kept · `CHK_Vehicle_Status` · 20 `CHECK`s · 46 FKs · 20 `UNIQUE`s |
| **Backend** — reachable through Swagger and curl, so a disabled button stops nobody | Mechanic certification · vehicle assignment (8 checks) · critical-event escalation · score calculation, ≤ 50 block, ≤ 75 coaching · driver deletion · **depot-transfer history** · **job open/close ↔ vehicle availability** · **derived downtime** |
| **Frontend** — guidance only, never the enforcement | Certified-mechanic dropdown · date floor · hiding unassignable vehicles |
