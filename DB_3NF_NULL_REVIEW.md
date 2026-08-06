# Database review — bulk data, 3NF, and NULL handling

Two tasks: load a full-size dataset, then re-check normalisation and NULL usage
against it. Everything below was measured on the loaded 500-row database, not
inferred from reading the DDL.

---

## Part 1 — Full dataset (500 rows per main table)

Section 2 of `db/init/02_seed.sql` extends the hand-written rows in section 1 rather than replacing them. The
demo rows keep their original ids (admin login, `DRV001`, vehicle `29A-12345`,
…), so anything referencing them by id or name still resolves.

| Main table (500 each) | | | |
|---|---|---|---|
| Vehicle | Driver | Mechanic | User |
| DriverDepotHistory | VehicleDepotHistory | DriverCertification | MechanicCertification |
| SafetyEvent | IncidentReview | TrainingSession | DriverSafetyScore |
| DriverSafetyScoreDetail | VehicleAssignment | PredictiveAlert | MaintenanceJob |
| MaintenanceActivity | ActivityAssignment | | |

**Reference tables are deliberately not padded to 500** — a fleet has four
vehicle categories, not five hundred. `VehicleCategory`, `ActivityType`,
`EventType`, `AlertType`, `SeverityLevel`, `Certification`, `Role` and
`SafetyEventPenaltyRule` stay at their natural cardinality. `Depot` and
`Workshop` grow to 20 so 500 mechanics have somewhere to work;
`UQ_Workshop_DepotId` forces those two to move together (one workshop per depot).

Regenerate with `python3 db/generate_bulk_data.py` — it is deterministic
(fixed RNG seed), so the file rebuilds byte-identical. Primary keys are written
explicitly, so every foreign key resolves regardless of `AUTO_INCREMENT` state.

Referential integrity holds and RBAC still scopes correctly at this size:
`hn_manager` sees 32 vehicles, all from depot 1.

> All 493 bulk `User` rows share one bcrypt hash (dev password `driver123`).
> They are volume for RBAC testing, not real accounts.

---

## Part 2 — Normalisation

**1NF — pass.** Every attribute is atomic; no repeating groups or list columns.

**2NF — pass.** Every table has a single-column surrogate key, so partial
dependencies are impossible. The tables carrying a composite *candidate* key
were checked individually: `DriverSafetyScore` UQ(DriverId, ScoreYear,
ScoreMonth) → `Score` depends on all three; `ActivityAssignment`
UQ(ActivityId, MechanicId) → `LabourHours` depends on both;
`VehicleCategoryRequirement` and `ActivityCertificationRequirement` are pure
junctions with no non-key attributes.

**3NF — four violations.** Each was verified by query against all 500 rows.

### V1 — `DriverSafetyScoreDetail.SeverityId` (clear violation, easy fix)

`DetailId → RuleId → SeverityId`. `SafetyEventPenaltyRule` already determines
the severity of a rule, so storing it again on the detail row is a textbook
transitive dependency.

```
rows checked: 500     detail.SeverityId = rule.SeverityId: 500
```

Fix: drop the column and reach severity through `RuleId`.

```sql
ALTER TABLE DriverSafetyScoreDetail DROP FOREIGN KEY FK_DriverSafetyScoreDetail_SeverityLevel;
ALTER TABLE DriverSafetyScoreDetail DROP COLUMN SeverityId;
```

### V2 — `DriverSafetyScoreDetail.BasePointsDeducted` / `AdditionalPointsDeducted`

`BasePointsDeducted = EventCount × Rule.PointsDeducted`, and
`AdditionalPointsDeducted = Rule.AdditionalDeductionPoints` when triggered:

```
rows checked: 500     base = EventCount x rule points: 500
```

There is a real counter-argument: `SafetyEventPenaltyRule` carries
`EffectiveFrom`/`EffectiveTo`, which implies penalty rules are *versioned*. If a
rule change creates a **new row**, then `RuleId` already pins the version and
these columns are redundant. If rules are instead **updated in place**, the
stored points are a legitimate historical snapshot and must stay.

Nothing in the schema or code says which it is. Decide, then either drop the
columns or document them as an audit snapshot.

### V3 — `MaintenanceJob.DowntimeHours` (violation, and already inconsistent)

`JobId → {OpenedDate, ClosedDate} → DowntimeHours`. The usual defence is that
real downtime ≠ wall-clock. The data does not support that defence — **the
column has no consistent meaning today**:

| JobId | Opened | Closed | stored | wall clock |
|---|---|---|---|---|
| 1 | 2026-03-02 08:00 | 2026-03-04 16:00 | **20.00** | 56.00 |
| 2 | 2026-05-21 09:00 | 2026-05-25 17:00 | **40.00** | 104.00 |
| 3 | 2026-07-11 08:00 | 2026-08-01 13:31 | 509.00 | 509.52 |

Jobs 1 and 2 are **hand-written seed rows** that predate this review — they
treat downtime as billable workshop hours. Job 3 was closed through the UI,
where [job-detail.js:283](frontend/static/job-detail.js#L283) prefills the field
with `Math.floor(hoursSince(OpenedDate))`, i.e. wall-clock. The other 417 closed
jobs match wall-clock exactly.

So the same column means two different things depending on how the row was
created. Pick one:

- **Derived** → drop the column, compute `TIMESTAMPDIFF` on read.
- **Actual workshop hours** → keep it, and stop prefilling it with wall-clock in
  `job-detail.js`; make the user enter it.

### V4 — `SafetyEvent.DepotId`

`SafetyEventId → DriverId → DepotId`. Confirmed redundant in all 500 rows:

```
rows checked: 500     event.DepotId = driver.DepotId: 500
```

Legitimate **only** if it means "the depot the driver belonged to *at the time of
the event*" — drivers transfer, which is what `DriverDepotHistory` records. Under
that reading it is a temporal snapshot, not a transitive dependency, and should
stay. But the current data matches the driver's *current* depot 500/500, and
nothing documents the intent. Either document it as a snapshot (and populate it
from `DriverDepotHistory`), or drop it.

### Not a 3NF violation, but related redundancy

- **`DriverSafetyScore.Score`** is a materialised aggregate of its detail rows
  (`100 − SUM(deductions)`, exact for all 439 scores that have details). The
  functional dependency crosses tables, so this is not a 3NF violation in the
  formal sense, but it carries the same update-anomaly risk. Common and usually
  acceptable — worth a comment saying it is a cache.
- **`Driver.DepotId` / `Vehicle.DepotId`** duplicate the open (`EndDate IS NULL`)
  row in the corresponding history table. 499/499 drivers agree today. Kept
  because **5 vehicles have no history row at all**, so the current depot cannot
  always be derived. Fine as a denormalisation; needs a trigger or a documented
  procedure to keep the two in step.
- **`Workshop` is 1:1 with `Depot`** (`UQ_Workshop_DepotId`). Not an error, but
  the table earns its keep only if a depot will ever have two workshops.

---

## Part 3 — NULL handling

### Intentional and consistent — NULL as a status sentinel

`MaintenanceJob.ClosedDate` (open), `VehicleAssignment.EndDatetime` (ongoing),
`DriverCertification.ExpiryDate` (never expires), `*DepotHistory.EndDate`
(current). The frontend reads all four consistently. The one limitation: none can
distinguish *"not applicable"* from *"unknown / not recorded yet"*. Acceptable
here, but it is why `MaintenanceJob` has no `Status` column and every page
re-derives open/closed/overdue in JavaScript.

### Missing constraints — the actual defects

The audit found **zero** violations in the loaded data, because the generated
data is self-consistent. That is the point: the data is clean, but nothing in the
schema *keeps* it clean. Each of the following was inserted successfully in a
rolled-back transaction:

| # | Defect the schema accepts | Consequence |
|---|---|---|
| A | Driver-role `User` with `DriverId IS NULL` | Logs in fine, then every list returns `[]` ([api.py:342](backend/app/api.py#L342)) — a silent ghost account |
| B | Two `User` rows sharing one `DriverId` | No `UNIQUE`; two logins own one driver |
| C | `Vehicle.Status = 'not-a-status'` | Vehicle disappears from all three tabs in [vehicles.js:50](frontend/static/vehicles.js#L50) |
| D | `Driver.OperationalStatus = 'banana'` | Suspension checks silently stop matching |
| E | `DriverSafetyScore.Score = -999` | No range check on a 0–100 score |
| F | `SessionStatus='Completed'` with `CompletedDate IS NULL` | `CHK_TrainingSession_Dates` only fires when *both* dates are non-NULL |
| G | `ConditionDescription` set, `AdditionalDeductionPoints` NULL | Correlated NULLs not enforced together |
| H | `SafetyEvent.DepotId` contradicting `Driver.DepotId` | See V4 |

A and C/D are the same root cause as bugs already reported: the API accepted
`Status: "banana"` with a 200, and a NULL-scope user silently sees nothing.

### Columns arguably needing `NOT NULL`

`Driver.EmergencyContactName` / `EmergencyContactPhone` are nullable in a
safety-critical system. `Vehicle.Manufacturer` / `Model` / `ManufactureYear` are
nullable and the UI renders `–`. `SafetyEvent.Odometer` is nullable (57 NULLs in
the loaded data) — this one is realistic, telematics does drop readings.

### Worth knowing: CHECK constraints pass on NULL

MySQL's three-valued logic means a `CHECK` on a nullable column is silently
skipped when the value is NULL. `CHK_Vehicle_ManufactureYear`,
`CHK_SafetyEvent_Odometer`, `CHK_MaintenanceJob_DowntimeHours` and
`CHK_MaintenanceJob_TotalCost` all behave this way. That is the intended
behaviour here, but it means these constraints guarantee nothing about
completeness — only about non-NULL values.

---

## Suggested DDL

Domain constraints (fixes C, D, E and the earlier `"banana"` bug):

```sql
ALTER TABLE Vehicle  ADD CONSTRAINT CHK_Vehicle_Status
  CHECK (Status IN ('Available','In Use','Maintenance'));
ALTER TABLE Driver   ADD CONSTRAINT CHK_Driver_OperationalStatus
  CHECK (OperationalStatus IN ('Eligible','Suspended'));
ALTER TABLE Driver   ADD CONSTRAINT CHK_Driver_EmploymentStatus
  CHECK (EmploymentStatus IN ('Active','Inactive'));
ALTER TABLE Mechanic ADD CONSTRAINT CHK_Mechanic_EmploymentStatus
  CHECK (EmploymentStatus IN ('Active','Inactive'));
ALTER TABLE IncidentReview  ADD CONSTRAINT CHK_IncidentReview_Status
  CHECK (ReviewStatus IN ('Pending','Completed'));
ALTER TABLE TrainingSession ADD CONSTRAINT CHK_TrainingSession_Status
  CHECK (SessionStatus IN ('Scheduled','Completed','Cancelled'));
ALTER TABLE PredictiveAlert ADD CONSTRAINT CHK_PredictiveAlert_ActionTaken
  CHECK (ActionTaken IN ('Acknowledged','Escalated','Job Created','Resolved'));
ALTER TABLE DriverSafetyScore ADD CONSTRAINT CHK_DriverSafetyScore_Range
  CHECK (Score BETWEEN 0 AND 100);
```

Correlated NULLs and status/date agreement (F, G):

```sql
ALTER TABLE TrainingSession ADD CONSTRAINT CHK_TrainingSession_CompletedHasDate
  CHECK (SessionStatus <> 'Completed' OR CompletedDate IS NOT NULL);
ALTER TABLE SafetyEventPenaltyRule ADD CONSTRAINT CHK_SafetyEventPenaltyRule_Condition
  CHECK ((ConditionDescription IS NULL) = (AdditionalDeductionPoints IS NULL));
```

One login per person (B):

```sql
ALTER TABLE `User` ADD CONSTRAINT UQ_User_DriverId   UNIQUE (DriverId);
ALTER TABLE `User` ADD CONSTRAINT UQ_User_MechanicId UNIQUE (MechanicId);
```

MySQL allows multiple NULLs in a UNIQUE index, so unscoped roles are unaffected.

Role/scope agreement (A) cannot be expressed as a `CHECK` against another table.
It needs either a trigger or — better, since the rule already lives there —
enforcement in `_create`/`_update` in `backend/app/api.py`, which is also where
the ghost-account bug surfaces.

---

## Verification queries

Re-runnable against any dataset; each should return `0` once the constraints above are in place.

```sql
-- V1: severity duplicated on the detail row
SELECT COUNT(*) FROM DriverSafetyScoreDetail d
  JOIN SafetyEventPenaltyRule r ON r.RuleId = d.RuleId
 WHERE d.SeverityId <> r.SeverityId;

-- V3: stored downtime disagreeing with wall clock
SELECT COUNT(*) FROM MaintenanceJob
 WHERE ClosedDate IS NOT NULL AND DowntimeHours IS NOT NULL
   AND ABS(DowntimeHours - TIMESTAMPDIFF(MINUTE,OpenedDate,ClosedDate)/60) >= 0.02;

-- V4: event depot disagreeing with the driver's depot
SELECT COUNT(*) FROM SafetyEvent e
  JOIN Driver d ON d.DriverId = e.DriverId
 WHERE e.DepotId <> d.DepotId;

-- A: role needs a scope but has none
SELECT COUNT(*) FROM `User` u JOIN Role r ON r.RoleId = u.RoleId
 WHERE (r.RoleName='Driver'           AND u.DriverId   IS NULL)
    OR (r.RoleName='Mechanic'         AND u.MechanicId IS NULL)
    OR (r.RoleName='Depot Manager'    AND u.DepotId    IS NULL)
    OR (r.RoleName='Workshop Manager' AND u.WorkshopId IS NULL);

-- Score cache drifting from its breakdown
SELECT COUNT(*) FROM DriverSafetyScore s
  JOIN (SELECT ScoreId, SUM(BasePointsDeducted + AdditionalPointsDeducted) ded
          FROM DriverSafetyScoreDetail GROUP BY ScoreId) t ON t.ScoreId = s.ScoreId
 WHERE ABS(s.Score - (100 - t.ded)) >= 0.005;
```
