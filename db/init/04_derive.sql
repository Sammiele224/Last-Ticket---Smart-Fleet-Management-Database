-- 04_derive.sql — values computed FROM the rows loaded by 02 and 03.
--
-- Everything here is a backfill, not structure. The columns themselves are
-- declared in 01_schema.sql; this file only fills them, and it has to run last
-- because each statement reads the maintenance history that 03_bulk_data.sql
-- provides.
--
-- Why these two are backfilled rather than seeded literally: both are
-- properties DERIVED from what already happened to a vehicle. Writing them by
-- hand would mean inventing a service history that contradicts the job records
-- sitting next to it.

-- ---------------------------------------------------------------------------
-- 1. Where each vehicle sits in its service cycle
-- ---------------------------------------------------------------------------

-- The newest closed maintenance job IS the last service.
UPDATE Vehicle v
JOIN VehicleCategory c ON c.CategoryId = v.CategoryId
JOIN (
  SELECT j.VehicleId, MAX(j.ClosedDate) AS ClosedDate
  FROM MaintenanceJob j WHERE j.ClosedDate IS NOT NULL GROUP BY j.VehicleId
) last ON last.VehicleId = v.VehicleId
SET v.LastServiceDate = DATE(last.ClosedDate),
    -- The odometer at service time is not recorded on the job, so approximate
    -- it as the reading now, less some fraction of the interval already used.
    -- It has to be a fraction of THIS category's interval, not a flat distance:
    -- a flat 18 000 km exceeds a delivery van's entire 15 000 km interval and
    -- would mark every van overdue the instant it was backfilled. The VehicleId
    -- modulus gives each vehicle its own position in the cycle — RAND(seed)
    -- would evaluate to a single constant for the whole UPDATE.
    v.LastServiceOdometer = GREATEST(0, v.Odometer - FLOOR(c.ServiceIntervalKm * (0.15 + (v.VehicleId % 83) / 120)))
WHERE v.LastServiceDate IS NULL;

-- No maintenance history at all: treat as serviced when it joined the fleet.
-- LastServiceOdometer must be measured back from the CURRENT reading, not left
-- at 0 — a vehicle showing 300 000 km whose last service reads 0 is twenty
-- intervals overdue, which is how a fleet with no job history reports itself
-- entirely overdue.
UPDATE Vehicle v
JOIN VehicleCategory c ON c.CategoryId = v.CategoryId
SET v.LastServiceDate = DATE(v.CreatedAt),
    v.LastServiceOdometer = GREATEST(0, v.Odometer - FLOOR(c.ServiceIntervalKm * (0.25 + ((v.VehicleId * 13) % 100) / 110)))
WHERE v.LastServiceDate IS NULL;

-- MaintenanceJob records workshop VISITS, not routine servicing, and the
-- generated history is sparse — jobs scattered over two years. Taking the
-- newest closed job literally leaves ~70% of the fleet reading Overdue on day
-- one, and a tab listing 353 of 500 vehicles answers nothing.
--
-- So where the last recorded visit is older than a full interval, assume the
-- routine service that is not in this dataset did happen, and place it inside
-- the last interval. The multiplier is "how much of the interval this vehicle
-- has used up"; the divisors run it from 0.25 to about 1.15, so roughly one
-- vehicle in six lands genuinely overdue and the rest spread across the cycle.
UPDATE Vehicle v
JOIN VehicleCategory c ON c.CategoryId = v.CategoryId
SET v.LastServiceDate = DATE_SUB(CURDATE(), INTERVAL FLOOR(c.ServiceIntervalDays * (0.25 + (v.VehicleId % 100) / 110)) DAY),
    v.LastServiceOdometer = GREATEST(0, v.Odometer - FLOOR(c.ServiceIntervalKm * (0.25 + ((v.VehicleId * 7) % 100) / 110)))
WHERE v.LastServiceDate < DATE_SUB(CURDATE(), INTERVAL c.ServiceIntervalDays DAY);

-- Demo rows for the two states the app could otherwise not show, drawn from
-- vehicles that are genuinely overdue. Only 'Available' vehicles are touched:
-- an 'In Use' one has a live assignment, and moving it off the road would
-- contradict that booking. MySQL rejects LIMIT on a multi-table UPDATE and
-- inside an IN subquery, hence the extra derived table.
UPDATE Vehicle SET Status = 'Awaiting Inspection'
WHERE VehicleId IN (
  SELECT VehicleId FROM (
    SELECT v.VehicleId
    FROM Vehicle v JOIN VehicleCategory c ON c.CategoryId = v.CategoryId
    WHERE v.Status = 'Available'
      AND v.LastServiceDate < DATE_SUB(CURDATE(), INTERVAL c.ServiceIntervalDays DAY)
    ORDER BY v.VehicleId LIMIT 12
  ) pick
);

UPDATE Vehicle SET Status = 'Retired'
WHERE VehicleId IN (
  SELECT VehicleId FROM (
    SELECT VehicleId FROM Vehicle
    WHERE Status = 'Available' AND ManufactureYear <= 2015 AND Odometer > 300000
    ORDER BY VehicleId LIMIT 6
  ) pick
);

-- ---------------------------------------------------------------------------
-- 2. How urgent each maintenance job is
-- ---------------------------------------------------------------------------
-- Backfilled from evidence already in the row rather than at random, so the
-- column means something the first time anyone sorts by it. Applied weakest
-- first: each rule overwrites the last, so the strongest signal wins.

-- Routine-only work: nothing but inspection or scheduled servicing on the job.
UPDATE MaintenanceJob j SET j.Priority = 'Low'
WHERE EXISTS (SELECT 1 FROM MaintenanceActivity a WHERE a.JobId = j.JobId)
  AND NOT EXISTS (
    SELECT 1 FROM MaintenanceActivity a
    JOIN ActivityType t ON t.ActivityTypeId = a.ActivityTypeId
    WHERE a.JobId = j.JobId
      AND t.ActivityTypeName NOT IN ('Routine Inspection', 'Preventative Servicing'));

-- A predictive alert fired against this vehicle and this job answers it. The
-- alert types listed are the ones that strand a vehicle or endanger its driver.
UPDATE MaintenanceJob j
JOIN PredictiveAlert p ON p.AlertId = j.AlertId
JOIN AlertType t ON t.AlertTypeId = p.AlertTypeId
SET j.Priority = 'High'
WHERE t.AlertTypeName IN ('Brake Wear Warning', 'Engine Overheating Risk',
                          'Transmission Fault Warning', 'Cooling System Anomaly');

-- The same fault coming back is a repair that did not hold.
UPDATE MaintenanceJob j SET j.Priority = 'High'
WHERE EXISTS (SELECT 1 FROM MaintenanceActivity a
              WHERE a.JobId = j.JobId AND a.RepeatFault = TRUE);

-- Emergency repair on a vehicle still off the road. Once the job is closed the
-- urgency is history, so only open jobs qualify.
UPDATE MaintenanceJob j SET j.Priority = 'Urgent'
WHERE j.ClosedDate IS NULL
  AND EXISTS (
    SELECT 1 FROM MaintenanceActivity a
    JOIN ActivityType t ON t.ActivityTypeId = a.ActivityTypeId
    WHERE a.JobId = j.JobId AND t.ActivityTypeName = 'Emergency Repair');

-- ---------------------------------------------------------------------------
-- 3. Downtime is derived, never typed
-- ---------------------------------------------------------------------------
-- rules.after_update_maintenance_job computes this on every close. The rows
-- loaded above predate the rule, and the audit query Q60 found two whose stored
-- figure disagreed with their own two timestamps. Recomputing here means a
-- freshly built database starts consistent instead of starting with two known
-- wrong rows that the rule will never revisit.
UPDATE MaintenanceJob
SET DowntimeHours = ROUND(TIMESTAMPDIFF(MINUTE, OpenedDate, ClosedDate) / 60, 2)
WHERE ClosedDate IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 4. Vehicle status agrees with the workshop
-- ---------------------------------------------------------------------------
-- The same invariant rules.after_create_maintenance_job and _release_vehicle
-- maintain from now on: a vehicle with an open job is in the workshop, and one
-- with none is not still sitting there.
--
-- 'In Use' is left alone in both directions — it has a live assignment in
-- 03_bulk_data.sql, and contradicting that booking to satisfy a status column
-- would trade one inconsistency for another. 'Retired' and 'Awaiting
-- Inspection' are deliberate states, not leftovers, so they stay too.
UPDATE Vehicle v SET v.Status = 'Maintenance'
WHERE v.Status = 'Available'
  AND EXISTS (SELECT 1 FROM MaintenanceJob j
              WHERE j.VehicleId = v.VehicleId AND j.ClosedDate IS NULL);

UPDATE Vehicle v SET v.Status = 'Available'
WHERE v.Status = 'Maintenance'
  AND NOT EXISTS (SELECT 1 FROM MaintenanceJob j
                  WHERE j.VehicleId = v.VehicleId AND j.ClosedDate IS NULL);

-- ---------------------------------------------------------------------------
-- 5. Every driver and vehicle has an open depot placement
-- ---------------------------------------------------------------------------
-- rules.after_create_driver / after_create_vehicle open one on creation, and
-- the after_update pair close and reopen it on transfer. The rows loaded above
-- predate all four, leaving 13 drivers and 13 vehicles with no placement on
-- record at all — so "where has this been" had no answer for them.
--
-- Backdated to CreatedAt where the row has one, because the placement began
-- when the vehicle joined the fleet, not when this script happened to run.
INSERT INTO DriverDepotHistory (DriverId, DepotId, StartDate)
SELECT d.DriverId, d.DepotId, CURDATE()
FROM Driver d
WHERE NOT EXISTS (SELECT 1 FROM DriverDepotHistory h WHERE h.DriverId = d.DriverId);

INSERT INTO VehicleDepotHistory (VehicleId, DepotId, StartDate)
SELECT v.VehicleId, v.DepotId, COALESCE(DATE(v.CreatedAt), CURDATE())
FROM Vehicle v
WHERE NOT EXISTS (SELECT 1 FROM VehicleDepotHistory h WHERE h.VehicleId = v.VehicleId);
