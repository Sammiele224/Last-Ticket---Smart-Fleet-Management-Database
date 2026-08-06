# Coverage matrix — what is answerable, and at which layer

Every business question and website use case, mapped to the thing that actually
answers it, with the layer named. Verified by execution, not by reading: all 65
queries in `db/queries/coverage_queries.sql` were run against a freshly built
database (`docker compose down -v && docker compose up -d`) and all 65 returned
without error. Row counts quoted below are from that run.

## How to read the Layer column

| Layer | Meaning |
|---|---|
| **SQL** | A plain `SELECT` answers it. Nothing else is needed. |
| **SQL + schema** | A `SELECT` answers it, but only because a column, view or `CHECK` exists to be selected. Named so the schema work is visible. |
| **DB constraint** | The rule is enforced by the database itself and cannot be bypassed, even by writing to the API directly. |
| **Backend** | The rule takes a decision between several queries, or writes a side effect, inside one transaction. A `SELECT` can show the rows it left behind — never the rule. |
| **Backend + SQL** | The backend computes or enforces it; a query reads the result back. Both halves are listed. |

The distinction that matters: **a query can verify a rule held, but cannot be
the rule.** Section 6 of `coverage_queries.sql` (Q60–Q65) is the closest a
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

### Fleet operations — 8 of 8 answerable

| # | Question | Query | Layer | Result |
|---|---|---|---|---|
| 12 | Which vehicles are available | Q16 | SQL | |
| 13 | Which vehicles are under maintenance | Q17 | SQL | 58 rows, with the job holding each one. |
| 14 | Which vehicles are awaiting inspection | Q18 | **SQL + schema** | 8 rows. Needs `CHK_Vehicle_Status` to make the state expressible. |
| 15 | Which vehicles are assigned to which drivers | Q19 | SQL | `NOW() BETWEEN Start AND End`; `EndDatetime` is `NOT NULL`, so an assignment always says when the vehicle comes back. |
| 16 | Which vehicles belong to each depot | Q20 | SQL | |
| 17 | Vehicle maintenance history | Q21 | SQL | Activities rolled up per job. |
| 18 | Vehicle downtime history | Q22 | SQL | ⚠️ Reads a hand-typed figure — see gap G3. |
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
| **Change depot** | CRUD | ⚠️ **Gap G2** — writes `Vehicle.DepotId` but not `VehicleDepotHistory`. |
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
| Create / View alert | CRUD | Q39 groups alerts by type and action. |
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

## 3. Gaps — what is genuinely missing

Ordered by how much they cost.

### G1 — No parts, inventory or supplier tables · *scope decision, defensible*

Two business questions (#26, #28) cannot be asked. These are **extension tasks
4 items in the brief**, formally dropped as decision D-3 on 20 July. Q41 and Q42
prove the absence rather than quietly omitting the questions.

**Not a defect** — a recorded scope decision. Leave as is.

### G2 — Changing a vehicle's depot does not write history · *real*

`vehicles.js` PUTs `DepotId` straight onto `Vehicle`. Nothing writes
`VehicleDepotHistory`. The same applies to drivers.

```
Vehicles with NO depot-history row at all   13
Drivers with NO depot-history row at all    13
Vehicles whose open history row <> DepotId   0
```

The invariant holds today only because nobody has changed a depot through the
app. The brief requires history to survive a transfer (*"Historical records must
remain available even when drivers transfer depots… vehicles are reassigned"*).

**Fix:** a `before_update` hook that closes the open history row and opens a new
one in the same transaction. Roughly 15 lines in `rules.py`.

### G3 — Closing a job does not release the vehicle, and downtime is typed by hand · *real*

```
Vehicles stuck 'Maintenance' with every job closed    1
Open jobs whose vehicle is NOT 'Maintenance'         40
Stored downtime disagreeing with the wall clock       2   (Q60)
```

Two separate problems in one flow:

1. **Release.** `job-detail.js` closes the job and resolves the linked alert,
   but never sets `Vehicle.Status` back to `Available`. A vehicle can sit at
   `Maintenance` with no open job — invisible to dispatch. The failure shows up
   as *"we have no trucks"*, not as a database error.
2. **Downtime.** `DowntimeHours` comes from a form field. It is derivable
   exactly — `TIMESTAMPDIFF(MINUTE, OpenedDate, ClosedDate)/60` — and Q60 finds
   2 rows where the typed figure and the clock disagree.

**Fix:** an `after_update` hook that derives `DowntimeHours` on close and sets
the vehicle to `Available` **only if it has no other open job**.

### G4 — Alert → job conversion is not atomic · *minor*

The frontend creates the job, then updates the alert in a second call. If the
second fails, an alert reads `Acknowledged` while its job exists. Low impact —
the join in Q40 is on `MaintenanceJob.AlertId`, which is written first and is
the value that matters.

### G5 — Nothing in the schema distinguishes a licence from a certification · *minor*

Q3 has to spell out `'Standard Licence'`, `'Heavy Vehicle Licence'` by name. A
`Certification.CertificationType` column would make the question askable
properly. Recorded in the query's own comment.

### G6 — The seeded penalty rules do not match the brief · *worth a decision*

The brief's Event Penalties table (page 7) against what is seeded:

| Severity | Brief: points | Brief: condition | Brief: extra | Seeded: condition | Seeded: extra |
|---|---|---|---|---|---|
| Low | −2 | More than 3 speeding events in a month | −10 | *none* | *none* |
| Medium | −5 | More than 2 fatigue warnings in a month | −15 | *none* | *none* |
| High | −10 | Any critical event | −10 | Repeat high-severity event within 30 days | −5 |
| Critical | −20 | — | — | Event resulted in a collision | −10 |

**Base points match. All three conditions differ**, and the additional
deductions differ. `rules._additional_condition_met` implements the seeded
version, so the code and the data agree with each other — they just do not agree
with the brief.

This is a defensible reading (the brief's condition column is offset in the
original spreadsheet and does not clearly bind to a severity row), but it should
be **stated as an interpretation** rather than left to be spotted. Changing it
is a seed edit plus three lines in `_additional_condition_met`.

---

## 4. Verification — the audit set

Q60–Q65 each return 0 on healthy data. Actual results on the rebuilt database:

| Check | Result |
|---|---|
| Q60 Stored downtime disagreeing with the wall clock | **2** ⚠️ gap G3 |
| Q61 Safety event whose depot contradicts its driver's | 0 ✅ |
| Q62 Scoped role with no scope (ghost account) | 0 ✅ |
| Q63 Score disagreeing with its own breakdown | 0 ✅ |
| Q64 Vehicle booked to two drivers at once | 0 ✅ |
| Q65 Uncertified driver assignments | **3** ⚠️ |
| Q65 Uncertified mechanic bookings | **6** ⚠️ |

The 9 certification violations are hand-written seed rows that **predate the
rules**. Validators run on write, so existing rows are untouched — this is
stated openly in `BUSINESS_RULES_IMPLEMENTED.md` rather than hidden by deleting
the rows.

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
| Fully covered | 34 | |
| Has a gap | 4 | Change depot (G2) · Close job (G3) · Calculate downtime (G3) · Convert alert→job (G4) |

**Rules by layer:**

| Layer | Rules |
|---|---|
| **Database constraint** — cannot be bypassed | One live `IncidentReview` per event, history kept · `CHK_Vehicle_Status` · 20 `CHECK`s · 46 FKs · 20 `UNIQUE`s |
| **Backend** — reachable through Swagger and curl, so a disabled button stops nobody | Mechanic certification · vehicle assignment (8 checks) · critical-event escalation · score calculation, ≤ 50 block, ≤ 75 coaching · driver deletion |
| **Frontend** — guidance only, never the enforcement | Certified-mechanic dropdown · date floor · hiding unassignable vehicles |
