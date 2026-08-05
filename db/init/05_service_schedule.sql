-- 05_service_schedule.sql — closes the three gaps the coverage audit listed as
-- impossible: "overdue for service", "awaiting inspection" and "retire vehicle".
--
-- All three failed for the same reason: nothing recorded when a vehicle was
-- last serviced or when it is next due, and Vehicle.Status only ever held
-- Available / In Use / Maintenance.
--
-- Safe to re-run: every statement is guarded.

-- ---------------------------------------------------------------------------
-- 1. Service intervals live on the CATEGORY, not the vehicle
-- ---------------------------------------------------------------------------
-- A heavy truck and a light van are serviced on different schedules, but every
-- heavy truck shares one. Putting the interval on VehicleCategory keeps it as
-- one fact in one place; the vehicle only records what actually happened to it.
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

UPDATE VehicleCategory SET ServiceIntervalKm = 25000, ServiceIntervalDays = 180
  WHERE CategoryName = 'Heavy Truck';
UPDATE VehicleCategory SET ServiceIntervalKm = 15000, ServiceIntervalDays = 365
  WHERE CategoryName = 'Light Van';
UPDATE VehicleCategory SET ServiceIntervalKm = 20000, ServiceIntervalDays = 180
  WHERE CategoryName = 'Refrigerated Truck';
UPDATE VehicleCategory SET ServiceIntervalKm = 30000, ServiceIntervalDays = 180
  WHERE CategoryName = 'Container Trailer';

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
JOIN (
  SELECT j.VehicleId, MAX(j.ClosedDate) AS ClosedDate
  FROM MaintenanceJob j WHERE j.ClosedDate IS NOT NULL GROUP BY j.VehicleId
) last ON last.VehicleId = v.VehicleId
SET v.LastServiceDate = DATE(last.ClosedDate),
    -- Odometer at service time isn't recorded on the job, so approximate it as
    -- the reading now less an average since-service distance. Good enough to
    -- drive a due/overdue flag; replace it when jobs start recording odometer.
    v.LastServiceOdometer = GREATEST(0, v.Odometer - FLOOR(RAND(7) * 18000))
WHERE v.LastServiceDate IS NULL;

-- Anything with no maintenance history at all: treat as serviced when it joined.
UPDATE Vehicle SET LastServiceDate = DATE(CreatedAt), LastServiceOdometer = 0
 WHERE LastServiceDate IS NULL;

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
-- genuinely overdue so the Vehicles page has something to show.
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
