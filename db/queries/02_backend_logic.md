# PART 2 of 2 — what plain SQL cannot answer

The companion to `db/queries/01_workbench_queries.sql`. That file holds 66
queries that run in MySQL Workbench and answer a question. This file holds the
ten behaviours that **cannot be run from Workbench at all** — you have to go
through the web app or the API to see them happen.

## Why the split is not "hard queries vs easy queries"

A `SELECT` answers a question about rows that already exist. It returns rows and
changes nothing.

A **rule** reads several tables, *decides* something, and *writes* the
consequence — all inside one transaction. That is not a shape a `SELECT` has.

The test that makes it concrete:

```sql
-- In Workbench. Perfectly legal, and silently wrong.
UPDATE Vehicle SET DepotId = 3 WHERE VehicleId = 7;
```

The vehicle moves and **no depot history is written**. The same change through
the web app closes the open placement and opens a new one. Workbench bypasses
the rule, and nothing in the schema stops it — which is exactly why these are
documented rather than assumed.

Each rule below states: what it decides, why it cannot be a constraint or a
query, the code, the SQL inside it, and how to see it on the web.

**Every rule lives in `backend/app/rules.py` and is wired from the `POLICY`
table in `backend/app/api.py`.** The hooks are:

| Hook | When it runs |
|---|---|
| `validate` | inside the write transaction, **before** the row lands |
| `after_create` | same transaction, after the insert |
| `after_update` | same transaction, after the update — receives **both** sides |
| `validate_delete` / `before_delete` | inside the delete's transaction |

All of them share the caller's transaction, so a failed side effect rolls the
original write back with it.

---

## 1. Vehicle assignment — eight checks before a driver gets a vehicle

**File:** `backend/app/rules.py` → `validate_vehicle_assignment()` (line 94)
**Wired:** `backend/app/api.py` line 122, `"validate": rules.validate_vehicle_assignment`
**See it:** Assignments page → *New assignment*, or `POST /api/vehicle-assignments`

### Why not SQL

Three of the checks could not be constraints even in principle:

- **No double-booking.** MySQL has no exclusion constraint over time ranges. The
  check must read existing rows, decide, and insert — while holding the row so
  two dispatchers cannot both pass it.
- **Not in the past.** `CHECK` cannot call `NOW()`; it must be deterministic.
- **Certifications valid *on the day of the assignment*.** Spans four tables.

### The overlap check

Two periods overlap when each starts before the other ends. `EndDatetime` is
`NOT NULL`, so no `COALESCE` is needed — which is the point of requiring an end
date on every assignment.

```python
clash = conn.execute(text("""
    SELECT a.AssignmentId, d.FullName, a.StartDatetime, a.EndDatetime
    FROM VehicleAssignment a JOIN Driver d ON d.DriverId = a.DriverId
    WHERE a.VehicleId = :v
      AND (:self_id IS NULL OR a.AssignmentId <> :self_id)
      AND :new_start < a.EndDatetime
      AND :new_end   > a.StartDatetime
    LIMIT 1
"""), {"v": vehicle_id, "self_id": assignment_id,
       "new_start": start, "new_end": end}).mappings().first()
if clash:
    _fail(f"{vehicle['RegistrationNumber']} is already assigned to "
          f"{clash['FullName']} (...)")
```

### The certification check — relational division

"The driver must hold **every** certification the vehicle's category requires,
valid on the day." `NOT EXISTS` inside `NOT EXISTS` is what expresses *every*.

```python
missing = conn.execute(text("""
    SELECT c.CertificationName
    FROM VehicleCategoryRequirement r
    JOIN Certification c ON c.CertificationId = r.CertificationId
    WHERE r.CategoryId = :cat
      AND NOT EXISTS (
        SELECT 1 FROM DriverCertification dc
        WHERE dc.DriverId = :d AND dc.CertificationId = r.CertificationId
          AND dc.IssueDate <= :on_date
          AND (dc.ExpiryDate IS NULL OR dc.ExpiryDate >= :on_date))
    ORDER BY c.CertificationName
"""), {"cat": vehicle["CategoryId"], "d": driver_id,
       "on_date": start.date()}).scalars().all()
```

`:on_date` is the assignment's start date, **not** `CURDATE()`. A certification
that expires next week is valid for a booking tomorrow and invalid for one next
month.

### The order, and why it is the order

Most fundamental first, so a dispatcher fixing a date is not first told about
certifications:

1. start/end present, end after start
2. not in the past (60-second clock-skew allowance)
3. vehicle exists and is assignable — blocks `Maintenance`, `Under Maintenance`,
   `Out of Service`, `Awaiting Inspection`, `Retired`
4. no double-booking
5. driver exists, not suspended, employed
6. latest safety score > 50
7. holds every required certification on the day

### Read-only twins in part 1

Q47 (who may legally drive which category), Q48 (who is eligible now), Q49 (who
is blocked and why), Q64 (audit: no double-booking ever landed → 0).

---

## 2. Mechanic certification — before a mechanic is booked onto work

**File:** `backend/app/rules.py` → `validate_activity_assignment()` (line 184)
**Wired:** `backend/app/api.py` line 133
**See it:** Job detail → add a mechanic to an activity

```python
missing = conn.execute(text("""
    SELECT c.CertificationName
    FROM MaintenanceActivity a
    JOIN ActivityCertificationRequirement r ON r.ActivityTypeId = a.ActivityTypeId
    JOIN Certification c ON c.CertificationId = r.CertificationId
    WHERE a.ActivityId = :a
      AND NOT EXISTS (
        SELECT 1 FROM MechanicCertification mc
        WHERE mc.MechanicId = :m AND mc.CertificationId = r.CertificationId
          AND (mc.ExpiryDate IS NULL OR mc.ExpiryDate >= CURDATE()))
    ORDER BY c.CertificationName
"""), {"a": activity_id, "m": mechanic_id}).scalars().all()
```

> `Pham Van Dung is not certified for Brake Repair — missing (or expired): Brake Systems`

The UI mirrors it in `frontend/static/job-detail.js`: the mechanic dropdown
lists only qualified people and re-filters when the activity type changes. That
is **guidance, not enforcement** — the API is reachable through Swagger and
curl, so the rule has to hold server-side regardless.

**Read-only twin:** Q36 (who is qualified for what), Q37 (workshops with no
cover), Q65 (audit).

---

## 3. Critical safety event — automatic escalation

**File:** `backend/app/rules.py` → `after_create_safety_event()` (line 434)
**Wired:** `backend/app/api.py` line 106, `"after_create"`
**See it:** Safety Events → record an event with severity **Critical**

### Why not SQL

Recording the event is one insert. The *consequence* is two more writes that
have to succeed or fail with it. In Workbench, `INSERT INTO SafetyEvent ...`
with a Critical severity does nothing else at all.

```python
critical = _severity_id(conn, "Critical")
if critical is None or row.get("SeverityId") != critical:
    return

# Only open a review if none is live — UQ_IncidentReview_Current would
# reject a second one anyway.
already = _scalar(conn, """
    SELECT ReviewId FROM IncidentReview
    WHERE SafetyEventId = :e AND SupersededAt IS NULL LIMIT 1
""", e=event_id)
if not already:
    conn.execute(text("""
        INSERT INTO IncidentReview
            (SafetyEventId, ReviewDate, Reviewer, Comments, ReviewStatus)
        VALUES (:e, CURDATE(), 'System (automatic)',
                'Opened automatically: critical safety event recorded.', 'Pending')
    """), {"e": event_id})

conn.execute(text("""
    UPDATE Driver SET OperationalStatus = 'Suspended'
    WHERE DriverId = :d AND OperationalStatus <> 'Suspended'
"""), {"d": driver_id})
```

### The one decision worth checking

The brief says "the driver will be made inactive". `Driver` has two status
columns:

| Column | Means |
|---|---|
| `EmploymentStatus` (`Active`/`Inactive`) | still employed here |
| `OperationalStatus` (`Eligible`/`Suspended`) | what every assignment check reads |

`OperationalStatus = 'Suspended'` is set, because that is what actually blocks
assignments. Marking someone `Inactive` would say they had left the company.

### Coming back off suspension

The brief does not stop at imposing it: the driver is blocked *"until the review
has been completed **or** he completes the safety training"*. Two independent
routes back, and the OR is the brief's own.

**Files:** `rules.after_update_incident_review()` (line 505),
`rules.after_update_training_session()` (line 536)
**Wired:** `api.py` — `after_update` on both `IncidentReview` and `TrainingSession`

```python
# Review route — guarded on nothing ELSE holding the driver.
outstanding = _scalar(conn, """
    SELECT COUNT(*)
    FROM IncidentReview  r
    JOIN SafetyEvent     e ON e.SafetyEventId = r.SafetyEventId
    JOIN SeverityLevel   s ON s.SeverityId    = e.SeverityId
    WHERE e.DriverId       = :d
      AND s.SeverityName   = 'Critical'
      AND r.SupersededAt IS NULL
      AND r.ReviewStatus  <> 'Completed'
""", d=driver_id) or 0
if outstanding == 0:
    _reinstate(conn, driver_id)
```

A driver can collect two critical events; closing the first must not put them
back on the road while the second is open. Superseded reviews are excluded — a
retired finding is not outstanding work.

The training route is deliberately **not** guarded on the review, because the
brief joins them with OR. Only `Coaching` and `Remedial` count: `Refresher` and
`Onboarding` are routine, and finishing induction should not end a safety
suspension.

Only `OperationalStatus` is touched. A driver whose score is ≤ 50 is still
refused by `validate_vehicle_assignment` — a different rule, checked separately,
and lifting one must not quietly lift the other.

> Verified: review completed → `Eligible`. Two critical events, close one →
> still `Suspended`; close both → `Eligible`. Training completed with the review
> still `Pending` → `Eligible`. An `Onboarding` session completed → still
> `Suspended`.

### The half that *is* a database constraint

This is the only rule in the system the database enforces, in
`db/init/01_schema.sql`:

```sql
SupersededAt   DATETIME NULL,
IsCurrent      BOOLEAN AS (SupersededAt IS NULL OR NULL) STORED,
CONSTRAINT UQ_IncidentReview_Current UNIQUE (SafetyEventId, IsCurrent),
```

`IsCurrent` is `TRUE` while live and `NULL` once superseded. MySQL allows any
number of `NULL`s in a `UNIQUE` index, so this permits unlimited superseded
reviews per event and **exactly one live one** — history kept, 1:1 preserved.
Re-evaluation is: stamp `SupersededAt`, insert the new row. Nothing is deleted.

**Read-only twin:** Q7 (who is suspended), Q12/Q13 (open reviews).

---

## 4. Monthly safety scores

**File:** `backend/app/rules.py` → `recalculate_month()` (line 538),
`_month_context()` (line 497), `_additional_condition_met()` (line 521)
**Endpoint:** `backend/app/api.py` line 286 — `POST /api/safety-scores/recalculate`
**See it:** Safety Scores page → *Recalculate*. Body:
`{"year": 2026, "month": 7, "driver_id": 12}` (all optional). Admin and Safety
Officer only; an Auditor gets 403.

### Why not SQL, and why not a trigger

Scores are derived, and rebuilding a month means: delete the old breakdown,
recompute per driver per severity, apply conditions that are facts about the
*whole month*, write the score and its breakdown. Deliberately **explicit rather
than a write hook on SafetyEvent** — one late-arriving event should not silently
rewrite a month that has already been reported on.

### The brief's penalty table (page 7), and how it is applied

| Severity | Points | Condition | Additional |
|---|---|---|---|
| Low | −2 | More than 3 speeding events in a month | −10 |
| Medium | −5 | More than 2 fatigue warnings in a month | −15 |
| High | −10 | Any critical event | −10 |
| Critical | −20 | — | — |

Every condition is a fact about the **driver's month**, not about the severity
row it is printed beside — "more than 3 speeding events" counts speeding of any
severity. So they are computed once per driver-month:

```python
rows = conn.execute(text("""
    SELECT e.DriverId,
           SUM(t.EventTypeName = 'Excessive Speeding') AS Speeding,
           SUM(t.EventTypeName = 'Fatigue Warning')    AS Fatigue,
           SUM(s.SeverityName  = 'Critical')           AS Critical_
    FROM SafetyEvent   e
    JOIN EventType     t ON t.EventTypeId = e.EventTypeId
    JOIN SeverityLevel s ON s.SeverityId  = e.SeverityId
    WHERE e.EventTimestamp >= :ps AND e.EventTimestamp < :pe
      AND (:drv IS NULL OR e.DriverId = :drv)
    GROUP BY e.DriverId
"""), {"ps": period_start, "pe": period_end, "drv": driver_id}).mappings().all()
```

`ConditionDescription` is free text and cannot be evaluated generically, so the
stored string **is** the link between the data and the code:

```python
def _additional_condition_met(condition: str | None, ctx: dict) -> bool:
    if condition == CONDITION_SPEEDING:  return ctx["speeding"] > 3
    if condition == CONDITION_FATIGUE:   return ctx["fatigue"]  > 2
    if condition == CONDITION_CRITICAL:  return ctx["critical"] > 0
    return False        # unrecognised condition must never deduct silently
```

### The consequence worth knowing

**A condition can fire for a severity the driver has no events in.** One
Critical event and no High events still trips the High rule's "Any critical
event", contributing −10 on an event count of **zero**:

```python
for severity_id, rule in rules.items():
    count = counts.get(severity_id, 0)
    base = Decimal(rule["PointsDeducted"]) * count
    triggered = _additional_condition_met(rule["ConditionDescription"], ctx)
    ...
    if count == 0 and not triggered:
        continue                    # nothing happened, nothing to record
```

Requiring a High event first would make the deduction depend on how the incident
happened to be graded, which is not what the table says.

### Verified

| Case | Setup | Expected | Actual |
|---|---|---|---|
| A | 4 speeding, all Low | 100 − 8 − 10 = 82 | 82.00 |
| B | 3 fatigue, all Medium | 100 − 15 − 15 = 70 | 70.00 |
| C | 1 Critical, **no** High events | 100 − 20 − 10 = 70 | 70.00 |
| D | 2 speeding only | 100 − 4 = 96 | 96.00 |

### Two design points

- **Every active driver is scored, not only those with events.** A clean month
  is a 100. Skipping quiet drivers left stale rows contradicting the events they
  claimed to summarise.
- **Idempotent.** Details are replaced, not appended, so re-running is safe.

**Read-only twin:** Q6, Q8, Q9 (the breakdown), Q58 (the rules in force),
Q63 (audit: score equals 100 minus its own breakdown → 0).

---

## 5. Mandatory coaching at score ≤ 75

**File:** `backend/app/rules.py` → `_ensure_coaching()` (line 640)
Called from `recalculate_month()`.

```python
reason = f"Mandatory coaching: safety score at or below " \
         f"{COACHING_SCORE_THRESHOLD:.0f} for {year}-{month:02d}"
if _scalar(conn, """
    SELECT SessionId FROM TrainingSession WHERE DriverId = :d AND Reason = :r LIMIT 1
""", d=driver_id, r=reason):
    return False
conn.execute(text("""
    INSERT INTO TrainingSession
        (DriverId, SessionType, Reason, ScheduledDate, SessionStatus)
    VALUES (:d, 'Coaching', :r, DATE_ADD(CURDATE(), INTERVAL 14 DAY), 'Scheduled')
"""), {"d": driver_id, "r": reason})
```

Keyed on **driver + period**, deliberately *not* on the score: a month
recalculated after more events arrive would otherwise book a second session for
the same period just because the number moved. One bad month, one session.

**Read-only twin:** Q6, Q14, Q15.

---

## 6. Depot transfer writes history

**File:** `backend/app/rules.py` → `_open_depot_history()` (line 327),
`after_create_driver` / `after_update_driver` (338, 344),
`after_create_vehicle` / `after_update_vehicle` (351, 356)
**Wired:** `backend/app/api.py` lines 61–62 (Vehicle), 72–73 (Driver)
**See it:** Vehicles or Drivers page → edit → change the depot

### Why not SQL

`Driver.DepotId` is a cache of *where is this now*; `DriverDepotHistory` answers
*where has it been*. A transfer is **two writes that must both happen**, and the
schema cannot express "when this column changes, close a row in another table".
A trigger could — but the same rule then has to exist in the API anyway for the
`after_create` case, and splitting one rule across two layers is worse than
putting it in one.

```python
def _open_depot_history(conn, table, key, subject_id, depot_id):
    conn.execute(text(f"""
        UPDATE {table} SET EndDate = CURDATE()
        WHERE {key} = :id AND EndDate IS NULL
    """), {"id": subject_id})
    conn.execute(text(f"""
        INSERT INTO {table} ({key}, DepotId, StartDate) VALUES (:id, :dep, CURDATE())
    """), {"id": subject_id, "dep": depot_id})


def after_update_vehicle(conn, before: dict, after: dict) -> None:
    if before.get("DepotId") == after.get("DepotId"):
        return
    _open_depot_history(conn, "VehicleDepotHistory", "VehicleId",
                        after["VehicleId"], after["DepotId"])
```

The `after_update` hook receives **both sides** of the edit — a rule reacting to
a *change* cannot see what changed from the new row alone. That is why
`backend/app/api.py` passes `existing` and `row`, not just `row`.

`after_create_*` opens the first placement so a subject never exists without
one.

### The invariant

Exactly one open row (`EndDate IS NULL`) per subject, and its `DepotId` equals
the subject's current `DepotId`. Check it in Workbench:

```sql
SELECT COUNT(*) AS SubjectsWithNoPlacement
FROM Vehicle v
WHERE NOT EXISTS (SELECT 1 FROM VehicleDepotHistory h WHERE h.VehicleId = v.VehicleId);

SELECT COUNT(*) AS OpenRowDisagreesWithVehicle
FROM Vehicle v
JOIN VehicleDepotHistory h ON h.VehicleId = v.VehicleId AND h.EndDate IS NULL
WHERE h.DepotId <> v.DepotId;
```

Both return 0. **But an `UPDATE Vehicle SET DepotId = ...` run in Workbench will
break the second one immediately** — that is the whole point of this document.

**Read-only twin:** Q24 (vehicle transfers), Q52 (driver transfers).

---

## 7. Opening and closing a job moves the vehicle, and derives downtime

**File:** `backend/app/rules.py` → `after_create_maintenance_job()` (line 392),
`after_update_maintenance_job()` (line 407), `_release_vehicle()` (line 376)
**Wired:** `backend/app/api.py` lines 129–130
**See it:** Maintenance Jobs → create a job, then Job detail → *Close job*

### Why not SQL

Closing a job has to decide whether the vehicle may go back on the road, and
that depends on rows the job itself does not contain — **other** open jobs.

```python
def _release_vehicle(conn, vehicle_id: int) -> None:
    conn.execute(text("""
        UPDATE Vehicle v SET v.Status = 'Available'
        WHERE v.VehicleId = :v
          AND v.Status = 'Maintenance'
          AND NOT EXISTS (SELECT 1 FROM MaintenanceJob j
                          WHERE j.VehicleId = :v AND j.ClosedDate IS NULL)
    """), {"v": vehicle_id})
```

Opening takes the vehicle off the road — **only from `Available`**:

```python
conn.execute(text("""
    UPDATE Vehicle SET Status = 'Maintenance'
    WHERE VehicleId = :v AND Status = 'Available'
"""), {"v": row["VehicleId"]})
```

An `In Use` vehicle is out on a booking that already exists and a `Retired` one
is not coming back; overwriting either from here would contradict a record
written somewhere else.

### Downtime is derived, never typed

```python
conn.execute(text("""
    UPDATE MaintenanceJob
    SET DowntimeHours = ROUND(TIMESTAMPDIFF(MINUTE, OpenedDate, ClosedDate) / 60, 2)
    WHERE JobId = :j
"""), {"j": after["JobId"]})
_release_vehicle(conn, after["VehicleId"])
```

It was a form field before, and the audit query Q60 found two rows where the
typed figure disagreed with the job's own timestamps. The close form in
`frontend/static/job-detail.html` now *shows* the figure instead of asking for
it, and `frontend/static/job-detail.js` deliberately does not send
`DowntimeHours`.

Re-opening a closed job reverses both: downtime cleared, vehicle back to
`Maintenance`.

### Verified end to end

| Step | Result |
|---|---|
| Open a job on an `Available` vehicle | status → `Maintenance` |
| Close it, 09:00 → 14:30, sending **no** downtime | `DowntimeHours = 5.50`, status → `Available` |
| Two jobs open, close the first | stays `Maintenance` |
| Close the second | → `Available` |

**Read-only twin:** Q17, Q22, Q25, Q26, Q60 (audit).

---

## 8. Deleting a driver

**File:** `backend/app/rules.py` → `driver_deletion_impact()` (line 260),
`validate_driver_delete()` (line 289), `before_delete_driver()` (line 298)
**Endpoint:** `backend/app/api.py` line 315 —
`GET /api/drivers/{id}/deletion-impact`
**See it:** Drivers → delete. The confirm dialog names the consequences.

### Why not SQL

The schema disagrees with itself about what deleting a driver means.
`DriverDepotHistory`, `DriverCertification`, `TrainingSession` and
`DriverSafetyScore` are `ON DELETE CASCADE` — they vanish without a word.
`SafetyEvent` and `VehicleAssignment` have no `ON DELETE`, so they `RESTRICT`
and MySQL answers with a raw `1451` written for a DBA. An unguarded `DELETE`
therefore either destroys an audit trail or fails incomprehensibly, depending on
which rows happen to exist.

The rule: **a driver may be deleted only while they have no record of what they
DID.**

```python
_BLOCKERS = (
    ("safety event",         "SELECT COUNT(*) FROM SafetyEvent       WHERE DriverId = :d"),
    ("vehicle assignment",   "SELECT COUNT(*) FROM VehicleAssignment WHERE DriverId = :d"),
    ("monthly safety score", "SELECT COUNT(*) FROM DriverSafetyScore WHERE DriverId = :d"),
    ("training session",     "SELECT COUNT(*) FROM TrainingSession   WHERE DriverId = :d"),
)
_CASCADES = (
    ("certification",   "SELECT COUNT(*) FROM DriverCertification WHERE DriverId = :d"),
    ("depot placement", "SELECT COUNT(*) FROM DriverDepotHistory  WHERE DriverId = :d"),
)
```

Conduct blocks the delete; description goes with the person, named in full
before anyone confirms. The answer for a departing driver is to **deactivate** —
`EmploymentStatus` is what every assignment check already reads, and the history
stays readable.

`before_delete_driver` retires the linked login in the same transaction:

```python
conn.execute(text("""
    UPDATE `User` SET IsActive = FALSE, DriverId = NULL WHERE DriverId = :d
"""), {"d": row["DriverId"]})
```

`FK_User_Driver` is `ON DELETE SET NULL`, which on its own leaves a Driver-role
account whose `DriverId` is `NULL` — it still signs in, and then every list it
asks for scopes to nothing and comes back empty. Q62 audits for exactly that
ghost account.

---

## 9. Login and role-based row scoping

**Files:** `backend/app/auth.py` → `authenticate_user()` (line 68),
`get_current_user()` (line 106);
`backend/app/api.py` → `POLICY` (line 39), `_scope_for()` (line 217),
`_list()` (line 338)
**See it:** log in as `hn_manager` and open Drivers — you see one depot's drivers.

### Why not SQL

Row scoping is a **query rewrite**, not a filter anyone can express as a
constraint. The API appends a `WHERE` clause derived from the token before the
query is ever sent:

```python
sql = f"SELECT {_select_cols(table, policy)} FROM `{table}`"
scope = _scope_for(table, policy, current)
if scope:
    col, val = scope
    if val is None:
        return []                       # scoped role with no scope sees nothing
    sql += f" WHERE `{col}` = :scope_val"
    params["scope_val"] = val
```

Declared per table and per role:

```python
"Vehicle": {
    "read": ALL_ROLES, "write": {ADMIN, DEPOT_MGR},
    "scope": {DEPOT_MGR: "DepotId"},
    "after_create": rules.after_create_vehicle,
    "after_update": rules.after_update_vehicle,
},
```

Passwords are verified against a bcrypt `PasswordHash`; plaintext is never
stored. In Workbench you see every row in the database — the scoping simply does
not exist there.

**Read-only twin:** Q43 (every login and its scope), Q44 (roles), Q45 — which
writes a Depot Manager's rewrite out by hand so you can compare, and Q62 (audit:
scoped role with no scope).

---

## Summary

| # | Rule | File | Trigger on the web |
|---|---|---|---|
| 1 | Vehicle assignment, 8 checks | `rules.py:94` | Assignments → New |
| 2 | Mechanic certification | `rules.py:184` | Job detail → add mechanic |
| 3 | Critical event escalation | `rules.py:434` | Safety Events → Critical |
| 4 | Monthly score calculation | `rules.py:538` | `POST /api/safety-scores/recalculate` |
| 5 | Coaching at ≤ 75 | `rules.py:640` | (runs inside #4) |
| 6 | Depot transfer history | `rules.py:327` | Vehicles/Drivers → change depot |
| 7 | Job open/close, derived downtime | `rules.py:392, 407` | Jobs → create / Close job |
| 8 | Driver deletion guard | `rules.py:289` | Drivers → delete |
| 9 | Login and row scoping | `auth.py:68`, `api.py:338` | log in as any scoped role |
| 10 | Lifting the suspension (review **or** training completed) | `rules.py:505, 536` | Incident Reviews → Completed, or Training → Completed |

**One of the nine is a database constraint** — `UQ_IncidentReview_Current`, the
"one live review per event" half of #3. It is the only rule here that Workbench
cannot bypass. Everything else is enforced in the application, because the API
is reachable directly through Swagger and curl, and a greyed-out button stops
nobody.

The frontend mirrors several of these — the certified-mechanic dropdown, the
date floor, hiding unassignable vehicles — but that is **guidance so people meet
the rules as help rather than as errors**, never the enforcement.
