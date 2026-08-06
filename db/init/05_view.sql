-- ===========================================================================
--  05_view.sql — DERIVED READING VIEWS
-- ===========================================================================
--
--  Runs last. A view is a stored SELECT, so it needs its tables to exist but
--  not their rows; putting it here keeps 01_schema.sql to structure alone and
--  means a view can be rewritten without touching the model.
--
--  These are for reading — MySQL Workbench, the reports page, and the coverage
--  queries in db/queries/01_workbench_queries.sql. Nothing writes through them.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- VehicleServiceStatus — is this vehicle due for a service?
-- ---------------------------------------------------------------------------
-- A VIEW, not a column, and that is the whole design decision. Due-ness changes
-- every single day and again with every odometer reading, so a stored value
-- would be stale the moment after it was written and there is no event that
-- could reliably refresh it. Computing it on read is the only version that is
-- never wrong.
--
-- Due on whichever comes FIRST, distance or time: a vehicle parked for a year
-- is due with no kilometres on it, and one that covers its interval in three
-- months is due early. Both halves of each CASE branch are therefore ORed.
--
-- 'Retired' short-circuits ahead of everything else — a vehicle out of the
-- fleet is not overdue for anything, and reporting it as such would put
-- permanent noise at the top of the workshop's list.
--
-- Answers business questions 21 and 22 (Q18, Q27, Q28, Q29) and drives the
-- service chip on the Vehicles page.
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
