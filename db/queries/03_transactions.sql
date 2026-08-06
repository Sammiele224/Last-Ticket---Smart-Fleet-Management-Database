-- ===========================================================================
--  LogisticsCompanyDB — PART 3 of 3: TRANSACTIONS
--  Last Ticket Logistics
-- ===========================================================================
--
--  Four transactions. Each is a set of writes that must all land or none land,
--  and each has a live equivalent in backend/app/rules.py — the file name and
--  function are named on every one so the two can be read against each other.
--
--  ---------------------------------------------------------------------------
--  WHY A TRANSACTION AND NOT JUST A CONSTRAINT
--  ---------------------------------------------------------------------------
--
--  A CHECK constraint judges one row against itself. A foreign key judges one
--  row against one parent. Neither can say:
--
--      "read these tables, decide, then write to two or three others, and if
--       any part fails put it all back"
--
--  That is what the four below do, and it is why they are transactions rather
--  than schema. T-1 additionally needs a LOCK, because the thing it is
--  defending against is not a bad value — it is two correct users acting at the
--  same instant.
--
--  ---------------------------------------------------------------------------
--  RUNNING THEM
--  ---------------------------------------------------------------------------
--
--  These are WRITE transactions, unlike 01_workbench_queries.sql which is
--  entirely read-only. Every one ends in ROLLBACK so the file can be run
--  against the demo database without changing it. To apply one for real,
--  change its final ROLLBACK to COMMIT.
--
--  Run one at a time in MySQL Workbench, not the whole file: each is a story
--  with a SELECT before and after so you can see what moved.
--
--  autocommit is left alone. START TRANSACTION overrides it for the duration
--  regardless of its setting, which is one less piece of session state to get
--  wrong when a statement is run on its own by mistake.
-- ===========================================================================

USE LogisticsCompanyDB;


-- ===========================================================================
--  T-1  ASSIGN A DRIVER TO A VEHICLE
--       backend/app/rules.py -> validate_vehicle_assignment()
-- ===========================================================================
--
--  The only one of the four whose reason for existing is CONCURRENCY rather
--  than atomicity.
--
--  "One vehicle, one driver, at any moment" cannot be a constraint: MySQL has
--  no exclusion constraint over time ranges. So it is a read, a decision and a
--  write — and between the read and the write, another dispatcher can do the
--  same thing. Both see no clash. Both insert. The vehicle is double-booked and
--  every rule passed.
--
--  SELECT ... FOR UPDATE on the VEHICLE row closes it. Every booking for that
--  vehicle must read that row first, so the lock serialises them by
--  construction — and it holds even when the overlap query matches nothing,
--  which is the ordinary case and precisely the one that goes wrong.
--
--  To watch it work, open two Workbench connections and run through line
--  "-- (A) pause here" in both before letting either finish: the second will
--  block on the lock until the first commits or rolls back.

START TRANSACTION;

  SET @vehicle := 1;
  SET @driver  := 1;
  -- This window is chosen to sit in the only gap that satisfies BOTH guards in
  -- step 5, which is itself worth seeing: vehicle 1 is booked until
  -- 2026-12-31, and driver 1's Standard Licence — the one certification a
  -- Delivery Van requires — expires on 2027-01-10. Nine days.
  --   move it into December  -> refused, vehicle already booked
  --   move it past 10 Jan    -> refused, licence expired on the day
  SET @start   := '2027-01-05 08:00:00';
  SET @end     := '2027-01-05 18:00:00';

  -- 1. Take the lock. Nothing else may book this vehicle until we finish.
  SELECT VehicleId, RegistrationNumber, Status
  FROM   Vehicle
  WHERE  VehicleId = @vehicle
  FOR UPDATE;
  -- (A) pause here when testing with two connections

  -- 2. Is the vehicle even assignable?
  SELECT CASE WHEN Status IN ('Maintenance','Awaiting Inspection','Retired')
              THEN CONCAT(RegistrationNumber, ' is ', Status, ' — cannot be assigned')
              ELSE 'vehicle OK' END AS VehicleCheck
  FROM   Vehicle WHERE VehicleId = @vehicle;

  -- 3. Does the period clash? Two ranges overlap when each starts before the
  --    other ends. EndDatetime is NOT NULL, so no COALESCE is needed.
  SELECT COUNT(*) AS Clashes
  FROM   VehicleAssignment
  WHERE  VehicleId = @vehicle
    AND  @start < EndDatetime
    AND  @end   > StartDatetime;

  -- 4. Is the driver eligible, and certified for this category ON THE DAY?
  --    Relational division: NOT EXISTS inside NOT EXISTS is what "every
  --    required certification" means.
  SELECT d.FullName, d.EmploymentStatus, d.OperationalStatus,
         (SELECT s.Score FROM DriverSafetyScore s WHERE s.DriverId = d.DriverId
           ORDER BY s.ScoreYear DESC, s.ScoreMonth DESC LIMIT 1) AS LatestScore,
         (SELECT GROUP_CONCAT(c.CertificationName)
          FROM   VehicleCategoryRequirement r
          JOIN   Certification c ON c.CertificationId = r.CertificationId
          JOIN   Vehicle v ON v.VehicleId = @vehicle
          WHERE  r.CategoryId = v.CategoryId
            AND  NOT EXISTS (SELECT 1 FROM DriverCertification dc
                             WHERE dc.DriverId        = d.DriverId
                               AND dc.CertificationId = r.CertificationId
                               AND dc.IssueDate      <= DATE(@start)
                               AND (dc.ExpiryDate IS NULL
                                    OR dc.ExpiryDate >= DATE(@start)))
         ) AS MissingCertifications
  FROM   Driver d WHERE d.DriverId = @driver;

  -- 5. Insert, with the overlap guard IN the statement rather than in a comment
  --    above it. A plain VALUES insert here would narrate a rule the file does
  --    not actually apply, and the re-check has to happen inside the lock in any
  --    case — steps 2-4 are for the reader; this is the one that decides.
  --    Both conditions are guarded, not just the overlap. Guarding one and
  --    narrating the other would let this transaction create exactly the
  --    violation Q67 exists to report — an assignment whose driver was not
  --    certified on the day it starts.
  INSERT INTO VehicleAssignment (VehicleId, DriverId, StartDatetime, EndDatetime)
  SELECT @vehicle, @driver, @start, @end
  FROM   DUAL
  WHERE  NOT EXISTS (SELECT 1 FROM (SELECT * FROM VehicleAssignment) existing
                     WHERE existing.VehicleId = @vehicle
                       AND @start < existing.EndDatetime
                       AND @end   > existing.StartDatetime)
    AND  NOT EXISTS (SELECT 1
                     FROM   VehicleCategoryRequirement r
                     JOIN   Vehicle v ON v.VehicleId = @vehicle
                     WHERE  r.CategoryId = v.CategoryId
                       AND  NOT EXISTS (SELECT 1 FROM DriverCertification dc
                                        WHERE dc.DriverId        = @driver
                                          AND dc.CertificationId = r.CertificationId
                                          AND dc.IssueDate      <= DATE(@start)
                                          AND (dc.ExpiryDate IS NULL
                                               OR dc.ExpiryDate >= DATE(@start))));

  SELECT ROW_COUNT() AS RowsInserted,
         CASE WHEN ROW_COUNT() = 1
              THEN CONCAT('assignment ', LAST_INSERT_ID(), ' created')
              ELSE 'refused — already booked, or the driver is not certified on that day'
         END AS Result;

ROLLBACK;   -- change to COMMIT to keep it


-- ===========================================================================
--  T-2  TRANSFER A DRIVER TO ANOTHER DEPOT
--       backend/app/rules.py -> after_update_driver() / _open_depot_history()
-- ===========================================================================
--
--  Driver.DepotId is a CACHE of "where is this driver now". DriverDepotHistory
--  is the record of "where have they been". A transfer has to write both, and
--  a half-done transfer is worse than no transfer: either the driver is at the
--  new depot with no record of leaving the old one, or the history says they
--  moved while every screen still shows the old depot.
--
--  The invariant, and the reason the two UPDATEs cannot be separated: exactly
--  one open row (EndDate IS NULL) per driver, and its DepotId equals
--  Driver.DepotId. The verification at the end checks precisely that.
--
--  Note this is the transaction Workbench users are most likely to break by
--  hand — a bare `UPDATE Driver SET DepotId = ...` is legal, leaves no history,
--  and nothing in the schema objects.

START TRANSACTION;

  SET @driver   := 1;
  SET @newdepot := 2;

  -- Before
  SELECT d.DriverCode, d.FullName, d.DepotId AS CurrentDepot,
         (SELECT COUNT(*) FROM DriverDepotHistory h
           WHERE h.DriverId = d.DriverId) AS HistoryRows
  FROM   Driver d WHERE d.DriverId = @driver;

  -- 1. Close the placement they are leaving.
  UPDATE DriverDepotHistory
  SET    EndDate = CURDATE()
  WHERE  DriverId = @driver AND EndDate IS NULL;

  -- 2. Open the placement they are joining.
  INSERT INTO DriverDepotHistory (DriverId, DepotId, StartDate)
  VALUES (@driver, @newdepot, CURDATE());

  -- 3. Move the cache last, so it is never ahead of the history.
  UPDATE Driver SET DepotId = @newdepot WHERE DriverId = @driver;

  -- Verify the invariant before deciding to commit. Both must be 1.
  SELECT (SELECT COUNT(*) FROM DriverDepotHistory
           WHERE DriverId = @driver AND EndDate IS NULL)      AS OpenPlacements,
         (SELECT COUNT(*) FROM Driver d
           JOIN DriverDepotHistory h ON h.DriverId = d.DriverId
                                    AND h.EndDate IS NULL
           WHERE d.DriverId = @driver AND h.DepotId = d.DepotId) AS CacheAgrees;

ROLLBACK;   -- change to COMMIT to keep it


-- ===========================================================================
--  T-3  CLOSE A MAINTENANCE JOB
--       backend/app/rules.py -> after_update_maintenance_job() / _release_vehicle()
-- ===========================================================================
--
--  Three writes that belong together: stamp the closing time, derive the
--  downtime from the job's own two timestamps, and hand the vehicle back to
--  the fleet.
--
--  The release is CONDITIONAL, and that condition is the interesting part: the
--  vehicle only goes back to 'Available' if no OTHER job is still open on it.
--  A vehicle can be in the workshop for two things at once, and closing the
--  first must not advertise it as roadworthy while the second is in progress.
--  A trigger on MaintenanceJob could not express that without querying its own
--  table mid-statement, which MySQL forbids.
--
--  DowntimeHours is DERIVED here, never typed. It is exactly
--  TIMESTAMPDIFF(MINUTE, OpenedDate, ClosedDate)/60, and a stored value that
--  disagrees with those two columns is simply wrong — audit query Q60 checks
--  for it and returns 0.

START TRANSACTION;

  SET @job := (SELECT JobId FROM MaintenanceJob WHERE ClosedDate IS NULL LIMIT 1);
  SET @closed := NOW();

  -- Before
  SELECT j.JobId, v.RegistrationNumber, v.Status AS VehicleStatus,
         j.OpenedDate, j.ClosedDate, j.DowntimeHours
  FROM   MaintenanceJob j JOIN Vehicle v ON v.VehicleId = j.VehicleId
  WHERE  j.JobId = @job;

  -- 1. Close it, and derive the downtime in the same statement so the two can
  --    never disagree.
  UPDATE MaintenanceJob
  SET    ClosedDate    = @closed,
         DowntimeHours = ROUND(TIMESTAMPDIFF(MINUTE, OpenedDate, @closed) / 60, 2)
  WHERE  JobId = @job;

  -- 2. Release the vehicle ONLY if nothing else is holding it.
  UPDATE Vehicle v
  SET    v.Status = 'Available'
  WHERE  v.VehicleId = (SELECT VehicleId FROM MaintenanceJob WHERE JobId = @job)
    AND  v.Status = 'Maintenance'
    AND  NOT EXISTS (SELECT 1 FROM (SELECT * FROM MaintenanceJob) j2
                     WHERE j2.VehicleId = v.VehicleId
                       AND j2.ClosedDate IS NULL);

  -- After
  SELECT j.JobId, v.RegistrationNumber, v.Status AS VehicleStatus,
         j.ClosedDate, j.DowntimeHours,
         TIMESTAMPDIFF(MINUTE, j.OpenedDate, j.ClosedDate) / 60 AS WallClockHours
  FROM   MaintenanceJob j JOIN Vehicle v ON v.VehicleId = j.VehicleId
  WHERE  j.JobId = @job;

ROLLBACK;   -- change to COMMIT to keep it


-- ===========================================================================
--  T-4  RECORD A CRITICAL SAFETY EVENT
--       backend/app/rules.py -> after_create_safety_event()
-- ===========================================================================
--
--  The brief: a critical event takes the driver off the road and opens a
--  review. Three writes, and the atomicity matters more here than anywhere
--  else in the system — if the escalation fails after the event lands, a driver
--  who should be suspended stays on the road and nobody knows, because the
--  event was recorded and looks handled.
--
--  Sharing one transaction means a failed escalation rolls the EVENT back too.
--  Better to lose the record and retry than to keep a record that lies about
--  what followed it.
--
--  The review insert is guarded by UQ_IncidentReview_Current — the one business
--  rule in this system the database itself enforces. IsCurrent is TRUE while
--  live and NULL once superseded, and a UNIQUE index ignores NULLs, so the
--  constraint allows unlimited superseded reviews per event and exactly one
--  live one. A second live review fails with 1062 and takes the transaction
--  with it.

START TRANSACTION;

  SET @driver   := 5;
  SET @vehicle  := 5;
  SET @critical := (SELECT SeverityId FROM SeverityLevel WHERE SeverityName = 'Critical');

  -- Before
  SELECT DriverCode, FullName, OperationalStatus FROM Driver WHERE DriverId = @driver;

  -- 1. The event itself.
  INSERT INTO SafetyEvent (VehicleId, DriverId, DepotId, EventTypeId,
                           SeverityId, EventTimestamp, Odometer)
  SELECT @vehicle, @driver, d.DepotId, 1, @critical, NOW(), v.Odometer
  FROM   Driver d JOIN Vehicle v ON v.VehicleId = @vehicle
  WHERE  d.DriverId = @driver;

  SET @event := LAST_INSERT_ID();

  -- 2. Open the review — but only if none is already live for this event.
  --    UQ_IncidentReview_Current would reject a duplicate anyway; checking
  --    first turns a constraint violation into an ordinary no-op.
  INSERT INTO IncidentReview (SafetyEventId, ReviewDate, Reviewer, Comments, ReviewStatus)
  SELECT @event, CURDATE(), 'System (automatic)',
         'Opened automatically: critical safety event recorded.', 'Pending'
  FROM   DUAL
  WHERE  NOT EXISTS (SELECT 1 FROM IncidentReview
                     WHERE SafetyEventId = @event AND SupersededAt IS NULL);

  -- 3. Take the driver off the road.
  --    OperationalStatus, not EmploymentStatus: the brief says "made inactive",
  --    but EmploymentStatus means "still employed here" and marking someone
  --    Inactive would say they had left the company. OperationalStatus is what
  --    every assignment check actually reads.
  UPDATE Driver
  SET    OperationalStatus = 'Suspended'
  WHERE  DriverId = @driver AND OperationalStatus <> 'Suspended';

  -- After
  SELECT d.DriverCode, d.FullName, d.OperationalStatus,
         r.ReviewId, r.Reviewer, r.ReviewStatus, r.IsCurrent
  FROM   Driver d
  LEFT JOIN IncidentReview r ON r.SafetyEventId = @event
  WHERE  d.DriverId = @driver;

ROLLBACK;   -- change to COMMIT to keep it


-- ===========================================================================
--  WHAT ROLLBACK PROVES, AND WHAT IT DOES NOT
-- ===========================================================================
--
--  Run any of the four and then re-run its "Before" SELECT: the database is
--  unchanged. That is the atomicity guarantee doing its job, and it is worth
--  seeing once.
--
--  What it does NOT prove is isolation. T-1's lock only shows itself with two
--  connections running at once — a single session can never observe its own
--  lock. The two-connection recipe is in T-1's header, and it is the only way
--  to see the defect the FOR UPDATE exists to prevent.
-- ===========================================================================
