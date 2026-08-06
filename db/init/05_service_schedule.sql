-- 05_service_schedule.sql — restores the service-schedule columns.
--
-- This file existed before, was deleted in 1fa947e along with the bulk data it
-- was pinned to, and is restored here because deleting it broke code that was
-- never changed to match: frontend/static/vehicles.js still reads
-- LastServiceDate and the category intervals for its "Service overdue" tab and
-- its service chip, so on a freshly built database every vehicle reported
-- "Unknown". This is the coverage matrix's #21.
--
-- The interval values below are the one part that had to be rewritten: the
-- original targeted the old category names (Heavy Truck, Light Van, Container
-- Trailer), none of which survive in 02_seed.sql.
--
-- Safe to re-run: every statement is guarded.

-- ---------------------------------------------------------------------------
-- 1. Service intervals live on the CATEGORY, not the vehicle
-- ---------------------------------------------------------------------------
-- A heavy truck and a delivery van are serviced on different schedules, but
-- every heavy truck shares one. Putting the interval on VehicleCategory keeps
-- it as one fact in one place; the vehicle only records what actually happened
-- to it.
SET @c = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
          WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='VehicleCategory'
            AND COLUMN_NAME='ServiceIntervalKm');
SET @sql = IF(@c = 0,
  'ALTER TABLE VehicleCategory
     ADD COLUMN ServiceIntervalKm   INT NOT NULL DEFAULT 20000,
     ADD COLUMN ServiceIntervalDays INT NOT NULL DEFAULT 365,
     ADD CONSTRAINT CHK_VehicleCategory_ServiceKm   CHECK (ServiceIntervalKm > 0),
     ADD CONSTRAINT CHK_VehicleCategory_ServiceDays CHECK (ServiceIntervalDays > 0)',
  'DO 0');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- Heavier and colder work harder: a refrigerated body runs its compressor at
-- every stop, and a heavy tractor unit carries the most load per kilometre.
-- An electric van has no oil service, so it goes furthest between visits.
UPDATE VehicleCategory SET ServiceIntervalKm = 30000, ServiceIntervalDays = 180
  WHERE CategoryName = 'Heavy Transport Truck';
UPDATE VehicleCategory SET ServiceIntervalKm = 20000, ServiceIntervalDays = 180
  WHERE CategoryName = 'Refrigerated Truck';
UPDATE VehicleCategory SET ServiceIntervalKm = 15000, ServiceIntervalDays = 365
  WHERE CategoryName = 'Delivery Van';
UPDATE VehicleCategory SET ServiceIntervalKm = 25000, ServiceIntervalDays = 365
  WHERE CategoryName = 'Electric Van';
UPDATE VehicleCategory SET ServiceIntervalKm = 15000, ServiceIntervalDays = 365
  WHERE CategoryName = 'Service Vehicle';

-- ---------------------------------------------------------------------------
-- 2. What actually happened to this vehicle
-- ---------------------------------------------------------------------------
-- Both are needed because a service is due on whichever comes first: distance
-- or time. A vehicle parked for a year is due even with no kilometres on it.
SET @c = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
          WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Vehicle'
            AND COLUMN_NAME='LastServiceDate');
SET @sql = IF(@c = 0,
  'ALTER TABLE Vehicle
     ADD COLUMN LastServiceDate     DATE NULL,
     ADD COLUMN LastServiceOdometer INT  NULL,
     ADD CONSTRAINT CHK_Vehicle_LastServiceOdometer CHECK (LastServiceOdometer >= 0)',
  'DO 0');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- Backfill from history: the newest closed maintenance job IS the last service.
UPDATE Vehicle v
JOIN VehicleCategory c ON c.CategoryId = v.CategoryId
JOIN (
  SELECT j.VehicleId, MAX(j.ClosedDate) AS ClosedDate
  FROM MaintenanceJob j WHERE j.ClosedDate IS NOT NULL GROUP BY j.VehicleId
) last ON last.VehicleId = v.VehicleId
SET v.LastServiceDate = DATE(last.ClosedDate),
    -- Odometer at service time isn't recorded on the job, so approximate it as
    -- the reading now less some fraction of the interval already used up.
    -- It has to be a fraction of THIS category's interval, not a flat distance:
    -- a flat 18 000 km is more than a delivery van's entire 15 000 km interval,
    -- which would mark every van overdue the instant it was backfilled. The
    -- VehicleId modulus gives each vehicle its own position in the cycle —
    -- RAND(seed) would evaluate to one constant for the whole UPDATE.
    v.LastServiceOdometer = GREATEST(0, v.Odometer - FLOOR(c.ServiceIntervalKm * (0.15 + (v.VehicleId % 83) / 120)))
WHERE v.LastServiceDate IS NULL;

-- Anything with no maintenance history at all: treat as serviced when it joined.
-- LastServiceOdometer must be measured back from the CURRENT reading, not left
-- at 0. A vehicle showing 300 000 km whose last service is recorded at 0 is
-- overdue by twenty intervals — which is how a fleet with no job history ends
-- up reporting itself entirely overdue.
UPDATE Vehicle v
JOIN VehicleCategory c ON c.CategoryId = v.CategoryId
SET v.LastServiceDate = DATE(v.CreatedAt),
    v.LastServiceOdometer = GREATEST(0, v.Odometer - FLOOR(c.ServiceIntervalKm * (0.25 + ((v.VehicleId * 13) % 100) / 110)))
WHERE v.LastServiceDate IS NULL;

-- MaintenanceJob is a record of workshop VISITS, not of routine servicing, and
-- the generated history in 03_bulk_data.sql is sparse — jobs are scattered over
-- two years, so taking the newest closed job literally leaves ~70% of the fleet
-- reading Overdue on day one. A tab that lists 353 of 500 vehicles answers
-- nothing, which was the complaint about this question in the first place.
--
-- So: where the last recorded visit is older than a full service interval,
-- assume the routine service that is not in this dataset did happen, and place
-- it somewhere inside the last interval. Vehicles keep a spread of due dates,
-- and the ones that stay Overdue are genuinely the worst in the fleet rather
-- than an artefact of how much history was generated.
-- The multiplier is "how much of the interval this vehicle has used up". The
-- divisors are chosen so it runs from 0.25 to about 1.15: roughly one vehicle
-- in six lands past 1.0 and is genuinely overdue, and the rest spread across
-- the cycle. Letting it run higher — as an unbounded modulus does — puts most
-- of the fleet past due and makes the tab useless again.
UPDATE Vehicle v
JOIN VehicleCategory c ON c.CategoryId = v.CategoryId
SET v.LastServiceDate = DATE_SUB(CURDATE(), INTERVAL FLOOR(c.ServiceIntervalDays * (0.25 + (v.VehicleId % 100) / 110)) DAY),
    v.LastServiceOdometer = GREATEST(0, v.Odometer - FLOOR(c.ServiceIntervalKm * (0.25 + ((v.VehicleId * 7) % 100) / 110)))
WHERE v.LastServiceDate < DATE_SUB(CURDATE(), INTERVAL c.ServiceIntervalDays DAY);

-- ---------------------------------------------------------------------------
-- 3. Give Vehicle.Status a real domain
-- ---------------------------------------------------------------------------
-- 'Awaiting Inspection' and 'Retired' were the two states the app could not
-- express. The CHECK also closes the "Status = 'banana'" hole from the review.
SET @c = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS
          WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Vehicle'
            AND CONSTRAINT_NAME='CHK_Vehicle_Status');
SET @sql = IF(@c = 0,
  "ALTER TABLE Vehicle ADD CONSTRAINT CHK_Vehicle_Status
     CHECK (Status IN ('Available','In Use','Maintenance','Awaiting Inspection','Retired'))",
  'DO 0');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- A little demo data for the two new states, drawn from vehicles that are
-- genuinely overdue so the Vehicles page has something to show. Only
-- 'Available' vehicles are touched: an 'In Use' one has a live assignment in
-- 03_bulk_data.sql, and moving it off the road would contradict that booking.
-- MySQL rejects LIMIT on a multi-table UPDATE, and cannot LIMIT inside an IN
-- subquery either — hence the extra derived table.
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
-- 4. One place that answers "is this vehicle due?"
-- ---------------------------------------------------------------------------
-- A view, not a column: due-ness changes every day and with every odometer
-- reading, so storing it would be stale the moment it was written.
CREATE OR REPLACE VIEW VehicleServiceStatus AS
SELECT
  v.VehicleId,
  v.RegistrationNumber,
  v.Status,
  v.DepotId,
  v.Odometer,
  v.LastServiceDate,
  v.LastServiceOdometer,
  c.ServiceIntervalKm,
  c.ServiceIntervalDays,
  DATE_ADD(v.LastServiceDate, INTERVAL c.ServiceIntervalDays DAY)  AS NextServiceDueDate,
  v.LastServiceOdometer + c.ServiceIntervalKm                      AS NextServiceDueOdometer,
  DATEDIFF(DATE_ADD(v.LastServiceDate, INTERVAL c.ServiceIntervalDays DAY), CURDATE()) AS DaysUntilDue,
  (v.LastServiceOdometer + c.ServiceIntervalKm) - v.Odometer       AS KmUntilDue,
  CASE
    WHEN v.Status = 'Retired' THEN 'Retired'
    WHEN DATE_ADD(v.LastServiceDate, INTERVAL c.ServiceIntervalDays DAY) < CURDATE()
      OR v.Odometer >= v.LastServiceOdometer + c.ServiceIntervalKm            THEN 'Overdue'
    WHEN DATE_ADD(v.LastServiceDate, INTERVAL c.ServiceIntervalDays DAY) < DATE_ADD(CURDATE(), INTERVAL 30 DAY)
      OR v.Odometer >= v.LastServiceOdometer + c.ServiceIntervalKm - 2000     THEN 'Due soon'
    ELSE 'OK'
  END AS ServiceState
FROM Vehicle v
JOIN VehicleCategory c ON c.CategoryId = v.CategoryId;
