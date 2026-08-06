# Business rules — what was implemented

Nine rules from the brief. Before this change **eight of the nine did not exist**
and the ninth was a disabled button; the database layer had no business logic at
all (no triggers, no procedures — all 15 `CHECK` constraints were single-row
sanity checks like `>= 0`).

Every rule below is enforced **server-side**, because the API is reachable
directly through Swagger or `curl` and a greyed-out button stops nobody. The UI
was updated so people meet the rules as guidance instead of as errors.

## Files

| File | Change |
|---|---|
| `backend/app/rules.py` | **New.** All business logic: validators, the critical-event escalation, the scoring engine. |
| `backend/app/api.py` | Hooks wired into POLICY; new `after_create` hook; generated-column fix; recalculation endpoint. |
| `db/init/01_schema.sql` | The one rule expressible as a constraint (`UQ_IncidentReview_Current`), declared inline on `IncidentReview` rather than bolted on by a later migration — an earlier draft put it in a `04_business_rules.sql` that was never committed, which left `rules.py` querying a `SupersededAt` column that did not exist and made every `Critical` safety event fail with HTTP 400. |
| `docker-compose.yml` | `TZ` on both containers — without it "not in the past" was silently wrong. |
| `frontend/static/assignments.js` | Start time floor tightened from midnight to now. |
| `frontend/static/job-detail.js` + `.html` | Mechanic picker now only offers certified mechanics. |

---

## 1. SafetyEvent → IncidentReview: 1:1 *and* a history log

**The problem you raised.** A true 1:1 cannot keep history — one row per event
means a re-evaluation has to overwrite or delete the original finding, which
destroys the audit trail that is the entire point of an incident review.

**The answer: make 1:1 a property of the _current_ review, not of the table.**

```sql
-- declared inline in db/init/01_schema.sql
SupersededAt   DATETIME NULL,
IsCurrent      BOOLEAN AS (SupersededAt IS NULL OR NULL) STORED,
CONSTRAINT UQ_IncidentReview_Current UNIQUE (SafetyEventId, IsCurrent),
```

`IsCurrent` is `TRUE` while the row is live and `NULL` once superseded. MySQL
permits any number of `NULL`s in a `UNIQUE` index, so the constraint allows
unlimited superseded rows per event but **exactly one live one**.

Re-evaluation becomes: stamp `SupersededAt` on the old row, insert the new one.
Nothing is ever deleted.

- read the current review: `WHERE SupersededAt IS NULL`
- read the history: `ORDER BY ReviewDate, ReviewId`

**Layer: database.** This is the only one of the nine expressible as a
constraint, so it is the only one that cannot be bypassed.

The migration retired the 5 events that already had multiple reviews (newest
kept as current) — no rows were removed.

> Verified: a second live review returns `409 Duplicate entry '513-1' for key
> 'UQ_IncidentReview_Current'`; after superseding, the re-evaluation inserts and
> both rows remain.

---

## 2. ActivityAssignment — mechanic must hold the certification

`rules.validate_activity_assignment` rejects the insert when the mechanic lacks
a **valid, unexpired** certification required by the activity's type, joining
`ActivityCertificationRequirement` → `MechanicCertification`. Inactive mechanics
are rejected too.

> `Pham Van Dung is not certified for Brake Repair — missing (or expired): Brake Systems`

**Layer: application.** The frontend mirrors it — the mechanic dropdown in
job-detail now lists only qualified people and re-filters when the activity type
changes, since an uncertified name in the list is a trap rather than a choice.

Note: this is *not* the pre-existing `certWarnings()` banner, which counted how
many mechanics anywhere hold a cert and blocked nothing.

---

## 3. VehicleAssignment — four rules

`rules.validate_vehicle_assignment` checks, in this order (most fundamental
first, so a dispatcher fixing a date isn't left guessing about certifications):

1. **Not in the past** — to the minute, with a 60-second clock-skew allowance.
2. **End after start.**
3. **Vehicle assignable** — blocks `Maintenance`, `Under Maintenance`, `Out of Service`.
4. **No double-booking** — one vehicle, one driver, per period.
5. **Driver not suspended / not inactive.**
6. **Safety score > 50.**
7. **Driver holds every certification for the vehicle's category**, valid *on the
   day of the assignment* rather than merely valid today.

> `51D-10003 is already assigned to Nguyen Van An (2026-08-05 19:35 → 2026-08-06 01:35)`
> `Tran Thi Binh is missing the certification required for this vehicle category: Class E License`

**Layer: application** (frontend mirrors the date floor and hides unassignable
vehicles).

**Timezone — this mattered.** The browser sends naive local datetimes. The
containers ran on UTC, so "not in the past" was silently loose by 7 hours and
`CURDATE()` could be a day behind. Both containers now set
`TZ=Asia/Ho_Chi_Minh` (override in `.env`).

The start field defaults to the **next quarter hour** rather than the current
second — a realistic dispatch slot, and it stops the prefilled value ageing into
the past while the form is being filled in.

---

## 4. Critical SafetyEvent → automatic escalation

`rules.after_create_safety_event` fires on insert of a `Critical` event and, **in
the same transaction**:

- opens an `IncidentReview` (`Pending`, reviewer `System (automatic)`) unless one
  is already live;
- sets the driver's `OperationalStatus` to `Suspended`, which blocks new vehicle
  assignments through rule 3.

Because it shares the transaction, a failed escalation rolls the event back
rather than leaving the driver on the road with nobody aware.

**One decision you should check.** The brief says "set the driver's status to
`Inactive`", but `Driver` has two status columns:

- `EmploymentStatus` (`Active`/`Inactive`) means *still employed here*
- `OperationalStatus` (`Eligible`/`Suspended`) is what every assignment check reads

I set **`OperationalStatus = 'Suspended'`**, because that is what actually blocks
assignments — your stated goal. Marking a driver `Inactive` would say they had
left the company. `EmploymentStatus` is untouched. Say the word if you want the
literal reading instead.

**Layer: application.**

---

## 5. Safety scores

### Monthly calculation

`rules.recalculate_month` rebuilds `DriverSafetyScore` + `DriverSafetyScoreDetail`
from recorded events. Score starts at 100 and loses the penalty rule's points per
event, plus the rule's additional deduction when its condition is met.

Exposed as `POST /api/safety-scores/recalculate` with
`{"year": 2026, "month": 7, "driver_id": 12}` (all optional; defaults to the
current month and the whole fleet). Admin and Safety Officer only — an Auditor
gets 403.

This is deliberately **explicit rather than a write hook on SafetyEvent**: one
late-arriving event should not silently rewrite a month that has already been
reported on.

Two design points:

- **Every active driver is scored, not just those with events.** A clean month is
  a 100. Skipping quiet drivers left stale rows contradicting the events they
  claimed to summarise — a real bug this surfaced, where a driver with zero July
  events still carried a 75 from generated data.
- **Idempotent.** Details are replaced, not appended, so re-running a month is
  safe.

`SafetyEventPenaltyRule.ConditionDescription` is free text and cannot be
evaluated generically, so the two seeded conditions are mapped explicitly in
`_additional_condition_met`:

| Condition | Trigger |
|---|---|
| *Repeat high-severity event within 30 days* | High severity, 2+ events in the month |
| *Event resulted in a collision* | Critical severity, any collision event |

### Score ≤ 50 → no vehicle assignment

Enforced in the backend validator against the driver's **latest** monthly score,
not only in the UI as before.

### Score ≤ 75 → mandatory coaching

`_ensure_coaching` books a `TrainingSession` (`SessionType='Coaching'`, scheduled
14 days out) for any driver at or below 75. Keyed on driver + period and
deliberately **not** on the score, so recalculating a month after more events
arrive does not book a second session for the same period.

> Verified end to end: 3 High events → `base=30.00, triggered=1, extra=5.00` →
> score **65.00**, one coaching session booked. Two more High events → score
> **45.00**, still one coaching session, and the assignment is refused:
> *"Truong Cong Hung has a safety score of 45, at or below 50 — not eligible for a vehicle"*.

**Layer: application.**

---

## Summary

| # | Rule | Layer |
|---|---|---|
| 1 | One current IncidentReview per event, history kept | **Database** |
| 2 | Mechanic certification | Application (+ UI) |
| 3 | Vehicle status / overlap / past date / driver certs / score | Application (+ UI) |
| 4 | Critical event escalation | Application |
| 5 | Score calculation, ≤50 block, ≤75 coaching | Application |
| 6 | Depot transfer writes history (driver and vehicle) | Application |
| 7 | Opening a job takes the vehicle off the road; closing hands it back | Application |
| 8 | Downtime is derived from the job's timestamps, never typed | Application |
| 9 | Suspension lifted when the review OR the safety training completes | Application |

## 6. Depot placement is history, not a column

`Driver.DepotId` and `Vehicle.DepotId` are a cache of *where is this now*. The
table answering *where has it been* is the `*DepotHistory` pair, and nothing was
writing to it — a transfer overwrote the current depot and the previous
placement ceased to have existed. 13 drivers and 13 vehicles had no placement on
record at all.

`after_create_driver` / `after_create_vehicle` open the first placement;
`after_update_*` close the open row and open a new one when `DepotId` changes,
in the same transaction as the edit. The invariant: exactly one open row per
subject, whose `DepotId` equals the subject's current one.

This required a new `after_update` hook in `api.py`, which receives **both**
sides of the edit — a rule reacting to a change cannot see what changed from the
new row alone.

## 7 & 8. A job moves the vehicle, and downtime is derived

Opening a maintenance job moves the vehicle `Available → Maintenance`; closing
it derives `DowntimeHours` from `OpenedDate`/`ClosedDate` and returns the
vehicle to `Available` — but only when no *other* job is still open on it.
Re-opening a closed job reverses both.

Only `Available` vehicles are taken: an `In Use` one is out on a booking that
already exists, and a `Retired` one is not coming back.

Before this, a vehicle could sit at `Maintenance` with every job closed —
invisible to dispatch, and the failure reads as *"we have no trucks"* rather
than as a database error. The close form no longer asks for downtime either; it
shows the derived figure, because an input invited the disagreement the audit
query Q60 measured on two rows.

## 9. Penalty conditions now follow the brief

The base points always matched the brief's table; all three *conditions* did
not. The seeded pair ("repeat high-severity within 30 days", "event resulted in
a collision") appear nowhere in the brief, and the collision one could never
fire — there is no `Collision` event type, so its lookup returned `NULL`.

Now transcribed exactly: **>3 speeding in a month −10 · >2 fatigue warnings −15
· any critical event −10**. Each is a fact about the driver's *month*, not about
the severity row it is printed beside, so `_month_context` computes the three
counts once per month.

The consequence worth stating: a condition can fire for a severity the driver
has no events in. One Critical event and no High events still trips the High
rule's "any critical event", contributing −10 on an event count of zero.

---

## Two things worth knowing

**Existing data still violates these rules.** Validators run on write, so the
rows already in the database are untouched: 173 `ActivityAssignment` rows have an
uncertified mechanic and 531 `VehicleAssignment`/requirement pairs have an
uncertified driver. New writes are blocked; the history is left alone. The
verification queries in `DB_3NF_NULL_REVIEW.md` will list them.

**A vehicle with an open-ended assignment can never be reassigned** until that
assignment is closed. That follows directly from "one vehicle, one driver, per
period" — an assignment with `EndDatetime IS NULL` runs forever — but it means
closing out an assignment is now a required step, not an optional tidy-up.

**Also fixed along the way:** `api.py` now treats generated columns as
non-writable. Without it every write to `IncidentReview` would have failed with a
raw driver error once `IsCurrent` existed, because MySQL rejects any
`INSERT`/`UPDATE` naming a generated column.

## Rebuilding after a change

The backend image `COPY`s the source in, so code changes need a rebuild — a plain
restart silently keeps running the old code:

```bash
BACKEND_PORT=8001 docker compose up -d --build backend
```
