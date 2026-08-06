-- ===========================================================================
--  LogisticsCompanyDB — PART 1 of 2: what plain SQL can answer
--  Last Ticket Logistics
-- ===========================================================================
--
--  69 queries. Every one of them runs in MySQL Workbench on its own, with no
--  application running: open the schema, paste, execute, read the answer.
--
--  This is one half of the delivered functionality. The other half is in
--      db/queries/02_backend_logic.md
--  and the line between them is worth stating precisely, because it is not
--  "hard queries" versus "easy queries".
--
--  ---------------------------------------------------------------------------
--  THE LINE
--  ---------------------------------------------------------------------------
--
--  A SELECT answers a QUESTION about rows that already exist. Everything in
--  this file is such a question: who has the most incidents, which vehicles are
--  due for service, what did this job cost.
--
--  A rule DECIDES something and then WRITES it, inside one transaction, having
--  read several tables in between. It cannot be a SELECT, because a SELECT
--  returns rows and changes nothing. Those live in backend/app/rules.py and
--  are documented in part 2.
--
--  The practical test — and the reason part 2 exists at all: run these in
--  Workbench and they behave identically to the web app. But
--
--      UPDATE Vehicle SET DepotId = 3 WHERE VehicleId = 7;
--
--  in Workbench moves the vehicle and writes NO depot history, whereas the same
--  change through the web app closes the open placement and opens a new one.
--  Workbench bypasses the rule; there is nothing in the schema to stop it.
--  Eight behaviours work that way, and part 2 lists each one with the code.
--
--  ---------------------------------------------------------------------------
--  A NOTE ON SECTIONS 1 AND 5
--  ---------------------------------------------------------------------------
--
--  Some queries here READ a column that a rule WROTE — safety scores, coaching
--  sessions, suspended drivers. The query is still pure SQL and belongs in this
--  file: asking "what are the scores" is a question. Producing them is not.
--  Each such query names the rule that filled the column, so the two halves can
--  be read together.
--
--  ---------------------------------------------------------------------------
--  RUNNING IT
--  ---------------------------------------------------------------------------
--
--  MySQL Workbench, against LogisticsCompanyDB. Or from a shell:
--      docker exec -i fleet_db mysql -ufleet -pfleetpass LogisticsCompanyDB \
--        < db/queries/01_workbench_queries.sql
--
--  NOT an init script. This file lives in db/queries/ deliberately: anything
--  placed in db/init/ is executed automatically on the container's first boot.
--
--  Every query is read-only. Section 6 is the audit set — each of those returns
--  0 on healthy data, and it is the closest a SELECT gets to testing a rule:
--  it cannot run the rule, but it can prove the rule held.
-- ===========================================================================

USE LogisticsCompanyDB;


-- ===========================================================================
--  SECTION 1 — FLEET SAFETY            (business questions 1-11)
-- ===========================================================================

-- Q1  Drivers with the most safety incidents.
--     Ties break on severity weight: three criticals outrank three low events,
--     which a plain COUNT(*) would call equal.
SELECT  d.DriverCode, d.FullName, dep.DepotName,
        COUNT(*)                          AS Events,
        SUM(sl.SeverityName = 'Low')      AS Low,
        SUM(sl.SeverityName = 'Medium')   AS Medium,
        SUM(sl.SeverityName = 'High')     AS High,
        SUM(sl.SeverityName = 'Critical') AS Critical,
        SUM(CASE sl.SeverityName WHEN 'Low' THEN 0 WHEN 'Medium' THEN 1
                                 WHEN 'High' THEN 2 ELSE 3 END) AS SeverityWeight
FROM       SafetyEvent   e
JOIN       Driver        d   ON d.DriverId    = e.DriverId
JOIN       Depot         dep ON dep.DepotId   = d.DepotId
JOIN       SeverityLevel sl  ON sl.SeverityId = e.SeverityId
GROUP BY   d.DriverId, d.DriverCode, d.FullName, dep.DepotName
ORDER BY   Events DESC, SeverityWeight DESC
LIMIT 15;


-- Q2  Drivers with repeated speeding incidents.
--     "Repeated" is the question, so HAVING COUNT(*) >= 2 is the point.
SELECT  d.DriverCode, d.FullName, dep.DepotName,
        COUNT(*)              AS SpeedingEvents,
        MAX(e.EventTimestamp) AS MostRecent,
        d.OperationalStatus
FROM       SafetyEvent e
JOIN       EventType   t   ON t.EventTypeId = e.EventTypeId
JOIN       Driver      d   ON d.DriverId    = e.DriverId
JOIN       Depot       dep ON dep.DepotId   = d.DepotId
WHERE      t.EventTypeName = 'Excessive Speeding'
GROUP BY   d.DriverId, d.DriverCode, d.FullName, dep.DepotName, d.OperationalStatus
HAVING     COUNT(*) >= 2
ORDER BY   SpeedingEvents DESC, MostRecent DESC;


-- Q3  Drivers with an expired LICENCE.
--     PARTIAL in the matrix, and this query shows why: nothing in the schema
--     marks a certification as a licence, so "licence" has to be spelled out
--     by name here. A CertificationType column would fix that.
SELECT  d.DriverCode, d.FullName, c.CertificationName,
        dc.IssueDate, dc.ExpiryDate,
        DATEDIFF(CURDATE(), dc.ExpiryDate) AS DaysExpired
FROM       DriverCertification dc
JOIN       Driver        d ON d.DriverId        = dc.DriverId
JOIN       Certification c ON c.CertificationId = dc.CertificationId
WHERE      c.CertificationName IN ('Standard Licence','Heavy Vehicle Licence')
  AND      dc.ExpiryDate IS NOT NULL
  AND      dc.ExpiryDate < CURDATE()
  -- exclude anyone who has since renewed the same certification
  AND      NOT EXISTS (SELECT 1 FROM DriverCertification n
                       WHERE n.DriverId = dc.DriverId
                         AND n.CertificationId = dc.CertificationId
                         AND (n.ExpiryDate IS NULL OR n.ExpiryDate >= CURDATE()))
ORDER BY   DaysExpired DESC;


-- Q4  Drivers with expired certifications (any type), still not renewed.
SELECT  d.DriverCode, d.FullName, c.CertificationName,
        dc.ExpiryDate, DATEDIFF(CURDATE(), dc.ExpiryDate) AS DaysExpired
FROM       DriverCertification dc
JOIN       Driver        d ON d.DriverId        = dc.DriverId
JOIN       Certification c ON c.CertificationId = dc.CertificationId
WHERE      dc.ExpiryDate IS NOT NULL
  AND      dc.ExpiryDate < CURDATE()
  AND      NOT EXISTS (SELECT 1 FROM DriverCertification n
                       WHERE n.DriverId = dc.DriverId
                         AND n.CertificationId = dc.CertificationId
                         AND (n.ExpiryDate IS NULL OR n.ExpiryDate >= CURDATE()))
ORDER BY   DaysExpired DESC
LIMIT 25;


-- Q5  Certification expiry buckets — the chips on the Certifications page.
--     NULL ExpiryDate means "never expires", not "unknown".
SELECT  CASE
          WHEN dc.ExpiryDate IS NULL                                        THEN 'No expiry'
          WHEN dc.ExpiryDate <  CURDATE()                                   THEN 'Expired'
          WHEN dc.ExpiryDate <= DATE_ADD(CURDATE(), INTERVAL 30 DAY)        THEN 'Expiring within 30 days'
          ELSE 'Valid'
        END AS ExpiryState,
        COUNT(*) AS Certifications
FROM       DriverCertification dc
GROUP BY   ExpiryState
ORDER BY   Certifications DESC;


-- Q6  Drivers requiring retraining: at or below the coaching threshold (75).
SELECT  d.DriverCode, d.FullName, s.ScoreYear, s.ScoreMonth, s.Score,
        (SELECT COUNT(*) FROM TrainingSession ts
          WHERE ts.DriverId = d.DriverId AND ts.SessionType = 'Coaching') AS CoachingBooked
FROM       DriverSafetyScore s
JOIN       Driver d ON d.DriverId = s.DriverId
WHERE      s.Score <= 75
ORDER BY   s.Score ASC, s.ScoreYear DESC, s.ScoreMonth DESC;


-- Q66 Drivers with REPEATED HIGH-SEVERITY incidents, and whether coaching
--     followed. The brief, page 6: "Drivers with repeated high-severity
--     incidents may be required to attend additional safety coaching or
--     retraining."
--
--     Numbered 66 although it sits here: it was added after the other 65 were
--     numbered, and renumbering would invalidate every Qn reference in
--     COVERAGE_MATRIX.md, 02_backend_logic.md and 04_index.sql. Position in
--     the file follows meaning; the number only has to be unique.
--
--     Q6 answers "who is below the coaching threshold" — a score question.
--     This answers the brief's question directly, which is a COUNT of serious
--     events, and the two do not always agree: a driver with two High events
--     scores 80 and so never trips the score rule, but has repeated
--     high-severity incidents by any reading of the sentence. The last column
--     is what makes that visible rather than arguable.
SELECT  d.DriverCode, d.FullName, dep.DepotName,
        SUM(sl.SeverityName = 'High')     AS HighEvents,
        SUM(sl.SeverityName = 'Critical') AS CriticalEvents,
        COUNT(*)                          AS SeriousEvents,
        MIN(e.EventTimestamp)             AS FirstSerious,
        MAX(e.EventTimestamp)             AS MostRecent,
        d.OperationalStatus,
        (SELECT ROUND(s.Score, 2) FROM DriverSafetyScore s
          WHERE s.DriverId = d.DriverId
          ORDER BY s.ScoreYear DESC, s.ScoreMonth DESC LIMIT 1) AS LatestScore,
        -- The brief says "coaching OR retraining". Of the four session types in
        -- use — Coaching, Remedial, Refresher, Onboarding — only the first two
        -- are a response to an incident. Refresher and Onboarding are routine
        -- and counting them would report every new starter as remediated.
        -- ('Coaching' is what the scoring engine books; 'Remedial' is what a
        -- safety officer books by hand.)
        (SELECT COUNT(*) FROM TrainingSession ts
          WHERE ts.DriverId = d.DriverId
            AND ts.SessionType IN ('Coaching','Remedial'))       AS RemedialSessions
FROM       SafetyEvent   e
JOIN       SeverityLevel sl  ON sl.SeverityId = e.SeverityId
JOIN       Driver        d   ON d.DriverId    = e.DriverId
JOIN       Depot         dep ON dep.DepotId   = d.DepotId
WHERE      sl.SeverityName IN ('High','Critical')
GROUP BY   d.DriverId, d.DriverCode, d.FullName, dep.DepotName, d.OperationalStatus
HAVING     COUNT(*) >= 2                    -- "repeated" = more than once
ORDER BY   CriticalEvents DESC, SeriousEvents DESC, MostRecent DESC
LIMIT 25;


-- Q7  Drivers taken off the road by a critical incident.
--     rules.after_create_safety_event suspends on any Critical event; this is
--     the data that rule leaves behind.
SELECT  d.DriverCode, d.FullName, d.OperationalStatus, d.EmploymentStatus,
        COUNT(e.SafetyEventId) AS CriticalEvents,
        MAX(e.EventTimestamp)  AS MostRecentCritical
FROM       Driver        d
JOIN       SafetyEvent   e  ON e.DriverId    = d.DriverId
JOIN       SeverityLevel sl ON sl.SeverityId = e.SeverityId
WHERE      sl.SeverityName = 'Critical'
GROUP BY   d.DriverId, d.DriverCode, d.FullName, d.OperationalStatus, d.EmploymentStatus
ORDER BY   CriticalEvents DESC, MostRecentCritical DESC;


-- Q8  Each driver's monthly safety scores (one driver's trend).
SELECT  d.DriverCode, d.FullName, s.ScoreYear, s.ScoreMonth, s.Score, s.CalculatedAt
FROM       DriverSafetyScore s
JOIN       Driver d ON d.DriverId = s.DriverId
ORDER BY   d.DriverCode, s.ScoreYear DESC, s.ScoreMonth DESC
LIMIT 25;


-- Q9  How a score was arrived at — the deduction breakdown behind one score.
SELECT  d.DriverCode, s.ScoreYear, s.ScoreMonth, s.Score,
        sl.SeverityName, det.EventCount, det.BasePointsDeducted,
        det.AdditionalConditionTriggered, det.AdditionalPointsDeducted,
        r.ConditionDescription
FROM       DriverSafetyScoreDetail det
JOIN       DriverSafetyScore       s  ON s.ScoreId    = det.ScoreId
JOIN       Driver                  d  ON d.DriverId   = s.DriverId
JOIN       SeverityLevel           sl ON sl.SeverityId = det.SeverityId
JOIN       SafetyEventPenaltyRule  r  ON r.RuleId     = det.RuleId
ORDER BY   s.Score ASC
LIMIT 25;


-- Q10 Depots with the highest incident rate.
--     Events PER DRIVER. A raw count only ever ranks the biggest depot first.
SELECT  dep.DepotName,
        COALESCE(dr.Drivers, 0) AS Drivers,
        COALESCE(ev.Events, 0)  AS Events,
        ROUND(COALESCE(ev.Events,0) / NULLIF(dr.Drivers,0), 2) AS EventsPerDriver,
        COALESCE(ev.Serious, 0) AS HighPlusCritical
FROM       Depot dep
LEFT JOIN (SELECT DepotId, COUNT(*) AS Drivers
           FROM Driver GROUP BY DepotId) dr ON dr.DepotId = dep.DepotId
LEFT JOIN (SELECT e.DepotId, COUNT(*) AS Events,
                  SUM(sl.SeverityName IN ('High','Critical')) AS Serious
           FROM SafetyEvent e
           JOIN SeverityLevel sl ON sl.SeverityId = e.SeverityId
           GROUP BY e.DepotId) ev ON ev.DepotId = dep.DepotId
WHERE      COALESCE(dr.Drivers,0) > 0
ORDER BY   EventsPerDriver DESC;


-- Q68 Safety TREND per depot, month by month — the brief's "compare safety
--     trends between depots" (p.12).
--
--     Q10 answers the same question as a snapshot and is the right tool for
--     "who is worst today". It cannot answer "who is getting worse", which is
--     what a trend is: a depot sitting at a steady 0.4 events per driver is a
--     different management problem from one that has climbed from 0.1.
--
--     Still normalised per driver, for Q10's reason — a raw count only ever
--     ranks the biggest depot first. VsPrevMonth is the actual trend column:
--     positive means deteriorating.
--
--     Headcount is today's headcount, not that month's. DriverDepotHistory
--     could give the historical figure; it is not used here because a depot's
--     size moves far more slowly than its incident rate, and mixing a moving
--     denominator into a trend makes the trend unreadable.
WITH monthly AS (
  SELECT   dep.DepotId, dep.DepotName,
           DATE_FORMAT(e.EventTimestamp, '%Y-%m')     AS Month_,
           COUNT(*)                                   AS Events,
           SUM(sl.SeverityName IN ('High','Critical')) AS Serious
  FROM     SafetyEvent   e
  JOIN     Depot         dep ON dep.DepotId   = e.DepotId
  JOIN     SeverityLevel sl  ON sl.SeverityId = e.SeverityId
  GROUP BY dep.DepotId, dep.DepotName, Month_
),
headcount AS (
  SELECT DepotId, COUNT(*) AS Drivers FROM Driver GROUP BY DepotId
)
SELECT  m.DepotName, m.Month_, h.Drivers, m.Events, m.Serious,
        ROUND(m.Events / NULLIF(h.Drivers, 0), 3) AS EventsPerDriver,
        ROUND(m.Events / NULLIF(h.Drivers, 0)
              - LAG(m.Events / NULLIF(h.Drivers, 0))
                  OVER (PARTITION BY m.DepotId ORDER BY m.Month_), 3) AS VsPrevMonth
FROM       monthly   m
JOIN       headcount h ON h.DepotId = m.DepotId
ORDER BY   m.Month_ DESC, EventsPerDriver DESC
LIMIT 25;


-- Q11 Vehicles involved in severe incidents (High or Critical).
SELECT  v.RegistrationNumber, vc.CategoryName, dep.DepotName,
        COUNT(*) AS SevereEvents, MAX(e.EventTimestamp) AS MostRecent
FROM       SafetyEvent     e
JOIN       Vehicle         v   ON v.VehicleId   = e.VehicleId
JOIN       VehicleCategory vc  ON vc.CategoryId = v.CategoryId
JOIN       Depot           dep ON dep.DepotId   = v.DepotId
JOIN       SeverityLevel   sl  ON sl.SeverityId = e.SeverityId
WHERE      sl.SeverityName IN ('High','Critical')
GROUP BY   v.VehicleId, v.RegistrationNumber, vc.CategoryName, dep.DepotName
ORDER BY   SevereEvents DESC
LIMIT 20;


-- Q12 How many incidents are unresolved (review still Pending).
SELECT  ir.ReviewStatus, COUNT(*) AS Reviews
FROM       IncidentReview ir
GROUP BY   ir.ReviewStatus;


-- Q13 Which incidents still require review — serious events with no completed
--     review. Criticals open a Pending review automatically.
SELECT  e.SafetyEventId, sl.SeverityName, t.EventTypeName,
        d.DriverCode, d.FullName, e.EventTimestamp,
        COALESCE(ir.ReviewStatus, 'NO REVIEW') AS ReviewStatus
FROM       SafetyEvent    e
JOIN       SeverityLevel  sl ON sl.SeverityId = e.SeverityId
JOIN       EventType      t  ON t.EventTypeId = e.EventTypeId
JOIN       Driver         d  ON d.DriverId    = e.DriverId
LEFT JOIN  IncidentReview ir ON ir.SafetyEventId = e.SafetyEventId
WHERE      sl.SeverityName IN ('High','Critical')
  AND      (ir.ReviewId IS NULL OR ir.ReviewStatus <> 'Completed')
ORDER BY   FIELD(sl.SeverityName,'Critical','High'), e.EventTimestamp DESC
LIMIT 25;


-- Q14 Training sessions by type and status.
SELECT  ts.SessionType, ts.SessionStatus, COUNT(*) AS Sessions,
        SUM(ts.CompletedDate IS NOT NULL) AS WithCompletionDate
FROM       TrainingSession ts
GROUP BY   ts.SessionType, ts.SessionStatus
ORDER BY   Sessions DESC;


-- Q15 Coaching automatically booked by the scoring engine.
--     rules._ensure_coaching keys on driver + period, so one bad month books
--     exactly one session no matter how often the month is recalculated.
SELECT  d.DriverCode, d.FullName, ts.Reason, ts.ScheduledDate,
        ts.CompletedDate, ts.SessionStatus
FROM       TrainingSession ts
JOIN       Driver d ON d.DriverId = ts.DriverId
WHERE      ts.SessionType = 'Coaching'
ORDER BY   ts.ScheduledDate DESC
LIMIT 20;


-- ===========================================================================
--  SECTION 2 — FLEET OPERATIONS        (business questions 12-19)
-- ===========================================================================

-- Q16 Which vehicles are available right now.
SELECT  v.RegistrationNumber, vc.CategoryName, v.Manufacturer, v.Model,
        v.Odometer, dep.DepotName
FROM       Vehicle         v
JOIN       VehicleCategory vc  ON vc.CategoryId = v.CategoryId
JOIN       Depot           dep ON dep.DepotId   = v.DepotId
WHERE      v.Status = 'Available'
ORDER BY   dep.DepotName, v.RegistrationNumber
LIMIT 25;


-- Q17 Which vehicles are under maintenance, and the job holding them.
SELECT  v.RegistrationNumber, dep.DepotName, w.WorkshopName,
        j.JobId, j.Priority, j.OpenedDate,
        TIMESTAMPDIFF(HOUR, j.OpenedDate, NOW()) AS HoursOpen
FROM       Vehicle        v
JOIN       Depot          dep ON dep.DepotId = v.DepotId
LEFT JOIN  MaintenanceJob j   ON j.VehicleId = v.VehicleId AND j.ClosedDate IS NULL
LEFT JOIN  Workshop       w   ON w.WorkshopId = j.WorkshopId
WHERE      v.Status = 'Maintenance'
ORDER BY   HoursOpen DESC;


-- Q18 Which vehicles are awaiting inspection.
--     'Awaiting Inspection' became expressible with 05_service_schedule.sql,
--     which also put a CHECK on Vehicle.Status.
SELECT  v.RegistrationNumber, vc.CategoryName, dep.DepotName,
        v.Odometer, vss.ServiceState, vss.DaysUntilDue
FROM       Vehicle              v
JOIN       VehicleCategory      vc  ON vc.CategoryId = v.CategoryId
JOIN       Depot                dep ON dep.DepotId   = v.DepotId
LEFT JOIN  VehicleServiceStatus vss ON vss.VehicleId = v.VehicleId
WHERE      v.Status = 'Awaiting Inspection'
ORDER BY   vss.DaysUntilDue;


-- Q19 Which vehicles are assigned to which drivers, right now.
--     "Active" means the window straddles now — EndDatetime is NOT NULL, so an
--     assignment always says when the vehicle comes back.
SELECT  v.RegistrationNumber, vc.CategoryName,
        d.DriverCode, d.FullName, dep.DepotName,
        a.StartDatetime, a.EndDatetime
FROM       VehicleAssignment a
JOIN       Vehicle           v   ON v.VehicleId   = a.VehicleId
JOIN       VehicleCategory   vc  ON vc.CategoryId = v.CategoryId
JOIN       Driver            d   ON d.DriverId    = a.DriverId
JOIN       Depot             dep ON dep.DepotId   = d.DepotId
WHERE      NOW() BETWEEN a.StartDatetime AND a.EndDatetime
ORDER BY   a.StartDatetime DESC
LIMIT 25;


-- Q20 Which vehicles belong to each depot.
SELECT  dep.DepotName, vc.CategoryName, COUNT(*) AS Vehicles
FROM       Vehicle         v
JOIN       Depot           dep ON dep.DepotId   = v.DepotId
JOIN       VehicleCategory vc  ON vc.CategoryId = v.CategoryId
GROUP BY   dep.DepotName, vc.CategoryName
ORDER BY   dep.DepotName, Vehicles DESC;


-- Q21 One vehicle's full maintenance history.
SELECT  v.RegistrationNumber, j.JobId, j.Priority, w.WorkshopName,
        j.OpenedDate, j.ClosedDate, j.DowntimeHours, j.TotalCost,
        GROUP_CONCAT(DISTINCT at.ActivityTypeName ORDER BY at.ActivityTypeName
                     SEPARATOR ', ') AS Activities
FROM       MaintenanceJob      j
JOIN       Vehicle             v  ON v.VehicleId  = j.VehicleId
JOIN       Workshop            w  ON w.WorkshopId = j.WorkshopId
LEFT JOIN  MaintenanceActivity ma ON ma.JobId     = j.JobId
LEFT JOIN  ActivityType        at ON at.ActivityTypeId = ma.ActivityTypeId
WHERE      v.RegistrationNumber = '29A-12345'      -- change to any registration
GROUP BY   v.RegistrationNumber, j.JobId, j.Priority, w.WorkshopName,
           j.OpenedDate, j.ClosedDate, j.DowntimeHours, j.TotalCost
ORDER BY   j.OpenedDate DESC;


-- Q22 Vehicle downtime history — the worst offenders.
--     DowntimeHours is a stored (derived) column; Q60 checks it against the
--     wall clock.
SELECT  v.RegistrationNumber, vc.CategoryName,
        COUNT(*)                 AS Jobs,
        SUM(j.DowntimeHours)     AS TotalDowntimeHours,
        ROUND(AVG(j.DowntimeHours),1) AS AvgDowntimeHours,
        SUM(j.TotalCost)         AS TotalCost
FROM       MaintenanceJob  j
JOIN       Vehicle         v  ON v.VehicleId   = j.VehicleId
JOIN       VehicleCategory vc ON vc.CategoryId = v.CategoryId
WHERE      j.ClosedDate IS NOT NULL
GROUP BY   v.VehicleId, v.RegistrationNumber, vc.CategoryName
ORDER BY   TotalDowntimeHours DESC
LIMIT 20;


-- Q23 Current fleet status at a glance.
SELECT  v.Status, COUNT(*) AS Vehicles,
        ROUND(100 * COUNT(*) / (SELECT COUNT(*) FROM Vehicle), 1) AS PctOfFleet
FROM       Vehicle v
GROUP BY   v.Status
ORDER BY   Vehicles DESC;


-- Q24 Vehicles that have moved depot (transfer history).
SELECT  v.RegistrationNumber,
        old.DepotName AS FromDepot, h.StartDate, h.EndDate,
        cur.DepotName AS CurrentDepot
FROM       VehicleDepotHistory h
JOIN       Vehicle v   ON v.VehicleId = h.VehicleId
JOIN       Depot   old ON old.DepotId = h.DepotId
JOIN       Depot   cur ON cur.DepotId = v.DepotId
WHERE      h.EndDate IS NOT NULL
ORDER BY   h.EndDate DESC;


-- ===========================================================================
--  SECTION 3 — WORKSHOP MANAGEMENT     (business questions 20-29)
-- ===========================================================================

-- Q25 Vehicles requiring urgent repair.
--     Priority is about the vehicle's NEED. It is deliberately not the same as
--     the app's "Overdue" chip, which counts hours since opening — HoursOpen is
--     shown beside it so the difference is visible.
SELECT  v.RegistrationNumber, j.Priority, w.WorkshopName, dep.DepotName,
        j.OpenedDate,
        TIMESTAMPDIFF(HOUR, j.OpenedDate, NOW()) AS HoursOpen,
        j.JobId
FROM       MaintenanceJob j
JOIN       Vehicle  v   ON v.VehicleId  = j.VehicleId
JOIN       Workshop w   ON w.WorkshopId = j.WorkshopId
JOIN       Depot    dep ON dep.DepotId  = w.DepotId
WHERE      j.ClosedDate IS NULL
  AND      j.Priority IN ('Urgent','High')
ORDER BY   FIELD(j.Priority,'Urgent','High'), j.OpenedDate;


-- Q26 The whole open queue by priority.
SELECT  j.Priority, COUNT(*) AS OpenJobs,
        ROUND(AVG(TIMESTAMPDIFF(HOUR, j.OpenedDate, NOW())),0) AS AvgHoursOpen
FROM       MaintenanceJob j
WHERE      j.ClosedDate IS NULL
GROUP BY   j.Priority
ORDER BY   FIELD(j.Priority,'Urgent','High','Normal','Low');


-- Q27 Vehicles overdue for service.
--     VehicleServiceStatus is a VIEW, not a column: due-ness changes every day
--     and with every odometer reading, so a stored value would be stale the
--     moment it was written. Due on whichever comes first — distance or time.
SELECT  RegistrationNumber, Status, ServiceState,
        LastServiceDate, NextServiceDueDate, DaysUntilDue,
        Odometer, NextServiceDueOdometer, KmUntilDue
FROM       VehicleServiceStatus
WHERE      ServiceState = 'Overdue'
ORDER BY   DaysUntilDue, KmUntilDue
LIMIT 25;


-- Q28 Fleet-wide service position.
SELECT  ServiceState, COUNT(*) AS Vehicles
FROM       VehicleServiceStatus
GROUP BY   ServiceState
ORDER BY   Vehicles DESC;


-- Q29 Service interval per vehicle category (the rule behind Q27/Q28).
SELECT  vc.CategoryName, vc.ServiceIntervalKm, vc.ServiceIntervalDays,
        COUNT(v.VehicleId) AS Vehicles
FROM       VehicleCategory vc
LEFT JOIN  Vehicle         v ON v.CategoryId = vc.CategoryId
GROUP BY   vc.CategoryId, vc.CategoryName, vc.ServiceIntervalKm, vc.ServiceIntervalDays
ORDER BY   vc.ServiceIntervalKm DESC;


-- Q30 Vehicles with repeated failures.
SELECT  v.RegistrationNumber, vc.CategoryName,
        COUNT(*) AS RepeatFaultActivities,
        GROUP_CONCAT(DISTINCT at.ActivityTypeName SEPARATOR ', ') AS FaultTypes
FROM       MaintenanceActivity ma
JOIN       MaintenanceJob      j  ON j.JobId          = ma.JobId
JOIN       Vehicle             v  ON v.VehicleId      = j.VehicleId
JOIN       VehicleCategory     vc ON vc.CategoryId    = v.CategoryId
JOIN       ActivityType        at ON at.ActivityTypeId = ma.ActivityTypeId
WHERE      ma.RepeatFault = TRUE
GROUP BY   v.VehicleId, v.RegistrationNumber, vc.CategoryName
ORDER BY   RepeatFaultActivities DESC
LIMIT 20;


-- Q69 DIAGNOSTIC RECORDS for one vehicle — the brief's third thing mechanics
--     need access to (p.13), beside maintenance history and previous repair
--     information, both of which Q21 already covers.
--
--     DiagnosticResult is the mechanic's written finding: "Pads worn below
--     3mm", "Belt cracked - 3rd replacement this year". Q38 shows it too, but
--     only for warranty claims, which is a billing question rather than a
--     diagnostic one.
--
--     Ordered newest first and carrying RepeatFault, because the question a
--     mechanic actually opens this with is "has anyone seen this before?".
SELECT  v.RegistrationNumber, v.Manufacturer, v.Model,
        j.JobId, j.OpenedDate, j.ClosedDate,
        at.ActivityTypeName,
        ma.DiagnosticResult,
        ma.RepeatFault, ma.WarrantyClaim,
        GROUP_CONCAT(DISTINCT mec.FullName ORDER BY mec.FullName SEPARATOR ', ')
          AS Mechanics
FROM       MaintenanceActivity ma
JOIN       MaintenanceJob      j   ON j.JobId           = ma.JobId
JOIN       Vehicle             v   ON v.VehicleId       = j.VehicleId
JOIN       ActivityType        at  ON at.ActivityTypeId = ma.ActivityTypeId
LEFT JOIN  ActivityAssignment  aa  ON aa.ActivityId     = ma.ActivityId
LEFT JOIN  Mechanic            mec ON mec.MechanicId    = aa.MechanicId
WHERE      v.RegistrationNumber = '75A-10196'      -- change to any registration
  AND      ma.DiagnosticResult IS NOT NULL
GROUP BY   ma.ActivityId, v.RegistrationNumber, v.Manufacturer, v.Model,
           j.JobId, j.OpenedDate, j.ClosedDate, at.ActivityTypeName,
           ma.DiagnosticResult, ma.RepeatFault, ma.WarrantyClaim
ORDER BY   j.OpenedDate DESC;


-- Q31 Workshop workload.
--     Labour hours reach a workshop only through
--     ActivityAssignment -> MaintenanceActivity -> MaintenanceJob. Each measure
--     is aggregated in its own subquery: joining them in one pass would
--     multiply the rows together.
SELECT  w.WorkshopName,
        COALESCE(j.OpenJobs, 0)     AS OpenJobs,
        COALESCE(j.TotalJobs, 0)    AS TotalJobs,
        COALESCE(lh.LabourHours, 0) AS LabourHours,
        COALESCE(m.Mechanics, 0)    AS ActiveMechanics,
        ROUND(COALESCE(lh.LabourHours,0) / NULLIF(m.Mechanics,0), 1) AS HoursPerMechanic
FROM       Workshop w
LEFT JOIN (SELECT WorkshopId, COUNT(*) AS TotalJobs,
                  SUM(ClosedDate IS NULL) AS OpenJobs
           FROM MaintenanceJob GROUP BY WorkshopId) j  ON j.WorkshopId = w.WorkshopId
LEFT JOIN (SELECT mj.WorkshopId, SUM(aa.LabourHours) AS LabourHours
           FROM ActivityAssignment  aa
           JOIN MaintenanceActivity ma ON ma.ActivityId = aa.ActivityId
           JOIN MaintenanceJob      mj ON mj.JobId      = ma.JobId
           GROUP BY mj.WorkshopId) lh                  ON lh.WorkshopId = w.WorkshopId
LEFT JOIN (SELECT WorkshopId, COUNT(*) AS Mechanics
           FROM Mechanic WHERE EmploymentStatus = 'Active'
           GROUP BY WorkshopId) m                      ON m.WorkshopId = w.WorkshopId
ORDER BY   LabourHours DESC;


-- Q32 Labour hours per mechanic.
SELECT  m.MechanicCode, m.FullName, w.WorkshopName,
        COUNT(DISTINCT aa.ActivityId) AS Activities,
        SUM(aa.LabourHours)           AS LabourHours
FROM       ActivityAssignment aa
JOIN       Mechanic           m ON m.MechanicId = aa.MechanicId
JOIN       Workshop           w ON w.WorkshopId = m.WorkshopId
GROUP BY   m.MechanicId, m.MechanicCode, m.FullName, w.WorkshopName
ORDER BY   LabourHours DESC
LIMIT 20;


-- Q33 Maintenance cost by vehicle.
SELECT  v.RegistrationNumber, vc.CategoryName,
        COUNT(*)             AS Jobs,
        SUM(j.TotalCost)     AS TotalCost,
        ROUND(AVG(j.TotalCost),0) AS AvgCostPerJob,
        SUM(j.DowntimeHours) AS DowntimeHours
FROM       MaintenanceJob  j
JOIN       Vehicle         v  ON v.VehicleId   = j.VehicleId
JOIN       VehicleCategory vc ON vc.CategoryId = v.CategoryId
WHERE      j.TotalCost IS NOT NULL
GROUP BY   v.VehicleId, v.RegistrationNumber, vc.CategoryName
ORDER BY   TotalCost DESC
LIMIT 20;


-- Q34 Maintenance cost by vehicle MODEL.
--     The matrix records this as a grouping change rather than schema work —
--     this is that grouping.
SELECT  COALESCE(v.Manufacturer,'(unknown)') AS Manufacturer,
        COALESCE(v.Model,'(unknown)')        AS Model,
        COUNT(DISTINCT v.VehicleId)          AS Vehicles,
        COUNT(*)                             AS Jobs,
        SUM(j.TotalCost)                     AS TotalCost,
        ROUND(SUM(j.TotalCost) / COUNT(DISTINCT v.VehicleId), 0) AS CostPerVehicle
FROM       MaintenanceJob j
JOIN       Vehicle        v ON v.VehicleId = j.VehicleId
WHERE      j.TotalCost IS NOT NULL
GROUP BY   v.Manufacturer, v.Model
ORDER BY   CostPerVehicle DESC;


-- Q35 Maintenance cost by category.
SELECT  vc.CategoryName, COUNT(*) AS Jobs, SUM(j.TotalCost) AS TotalCost,
        ROUND(AVG(j.DowntimeHours),1) AS AvgDowntimeHours
FROM       MaintenanceJob  j
JOIN       Vehicle         v  ON v.VehicleId   = j.VehicleId
JOIN       VehicleCategory vc ON vc.CategoryId = v.CategoryId
WHERE      j.ClosedDate IS NOT NULL
GROUP BY   vc.CategoryName
ORDER BY   TotalCost DESC;


-- Q36 Mechanics and the activity types they are certified for.
--     This is the read-only view of the rule enforced by
--     rules.validate_activity_assignment.
SELECT  m.MechanicCode, m.FullName, w.WorkshopName, m.EmploymentStatus,
        GROUP_CONCAT(DISTINCT at.ActivityTypeName ORDER BY at.ActivityTypeName
                     SEPARATOR ', ') AS QualifiedFor
FROM       Mechanic                        m
JOIN       Workshop                        w  ON w.WorkshopId = m.WorkshopId
LEFT JOIN  MechanicCertification           mc ON mc.MechanicId = m.MechanicId
                                             AND (mc.ExpiryDate IS NULL OR mc.ExpiryDate >= CURDATE())
LEFT JOIN  ActivityCertificationRequirement r ON r.CertificationId = mc.CertificationId
LEFT JOIN  ActivityType                    at ON at.ActivityTypeId = r.ActivityTypeId
GROUP BY   m.MechanicId, m.MechanicCode, m.FullName, w.WorkshopName, m.EmploymentStatus
ORDER BY   m.MechanicCode
LIMIT 25;


-- Q37 Specialist cover per workshop — can every workshop staff every job?
SELECT  w.WorkshopName, c.CertificationName,
        COUNT(DISTINCT m.MechanicId) AS CertifiedActiveMechanics
FROM       Workshop             w
CROSS JOIN Certification        c
LEFT JOIN  Mechanic             m  ON m.WorkshopId = w.WorkshopId
                                  AND m.EmploymentStatus = 'Active'
LEFT JOIN  MechanicCertification mc ON mc.MechanicId = m.MechanicId
                                  AND mc.CertificationId = c.CertificationId
                                  AND (mc.ExpiryDate IS NULL OR mc.ExpiryDate >= CURDATE())
WHERE      c.CertificationId IN (SELECT DISTINCT CertificationId
                                 FROM ActivityCertificationRequirement)
GROUP BY   w.WorkshopId, w.WorkshopName, c.CertificationName
HAVING     CertifiedActiveMechanics = 0
ORDER BY   w.WorkshopName, c.CertificationName;


-- Q38 Warranty claims.
SELECT  v.RegistrationNumber, v.Manufacturer, v.Model, at.ActivityTypeName,
        ma.DiagnosticResult, j.OpenedDate, j.TotalCost
FROM       MaintenanceActivity ma
JOIN       MaintenanceJob      j  ON j.JobId           = ma.JobId
JOIN       Vehicle             v  ON v.VehicleId       = j.VehicleId
JOIN       ActivityType        at ON at.ActivityTypeId = ma.ActivityTypeId
WHERE      ma.WarrantyClaim = TRUE
ORDER BY   j.OpenedDate DESC
LIMIT 20;


-- Q39 Predictive alerts by type and what was done about them.
SELECT  at.AlertTypeName, pa.ActionTaken, COUNT(*) AS Alerts
FROM       PredictiveAlert pa
JOIN       AlertType       at ON at.AlertTypeId = pa.AlertTypeId
GROUP BY   at.AlertTypeName, pa.ActionTaken
ORDER BY   at.AlertTypeName, Alerts DESC;


-- Q40 Alerts that became maintenance jobs.
SELECT  v.RegistrationNumber, at.AlertTypeName, pa.GeneratedAt,
        j.JobId, j.Priority, j.OpenedDate, j.ClosedDate,
        TIMESTAMPDIFF(HOUR, pa.GeneratedAt, j.OpenedDate) AS HoursAlertToJob
FROM       PredictiveAlert pa
JOIN       AlertType       at ON at.AlertTypeId = pa.AlertTypeId
JOIN       Vehicle         v  ON v.VehicleId    = pa.VehicleId
JOIN       MaintenanceJob  j  ON j.AlertId      = pa.AlertId
ORDER BY   pa.GeneratedAt DESC
LIMIT 20;


-- Q41 PARTS / INVENTORY — recorded as impossible, and here is the proof.
--     There is no Part or Inventory table, so "parts below reorder threshold"
--     cannot be asked. This returns 0 rows.
SELECT  TABLE_NAME
FROM       INFORMATION_SCHEMA.TABLES
WHERE      TABLE_SCHEMA = DATABASE()
  AND      (TABLE_NAME LIKE '%Part%' OR TABLE_NAME LIKE '%Inventory%'
       OR   TABLE_NAME LIKE '%Stock%');


-- Q42 SUPPLIERS — same. No Supplier table, so "supplier performance" cannot be
--     asked. This returns 0 rows.
SELECT  TABLE_NAME
FROM       INFORMATION_SCHEMA.TABLES
WHERE      TABLE_SCHEMA = DATABASE()
  AND      (TABLE_NAME LIKE '%Supplier%' OR TABLE_NAME LIKE '%Vendor%');


-- ===========================================================================
--  SECTION 4 — PEOPLE, ACCESS AND ASSIGNMENT
-- ===========================================================================

-- Q43 Every login, its role and its scope.
--     A scoped role whose scope column is NULL sees nothing at all — see Q62.
SELECT  u.UserId, u.Username, r.RoleName, u.IsActive,
        d.DriverCode, m.MechanicCode, dep.DepotName, w.WorkshopName, u.LastLoginAt
FROM       `User`   u
JOIN       Role     r   ON r.RoleId     = u.RoleId
LEFT JOIN  Driver   d   ON d.DriverId   = u.DriverId
LEFT JOIN  Mechanic m   ON m.MechanicId = u.MechanicId
LEFT JOIN  Depot    dep ON dep.DepotId  = u.DepotId
LEFT JOIN  Workshop w   ON w.WorkshopId = u.WorkshopId
ORDER BY   u.UserId
LIMIT 25;


-- Q44 How many accounts hold each role.
SELECT  r.RoleName, COUNT(u.UserId) AS Accounts,
        SUM(u.IsActive) AS ActiveAccounts, r.Description
FROM       Role   r
LEFT JOIN  `User` u ON u.RoleId = r.RoleId
GROUP BY   r.RoleId, r.RoleName, r.Description
ORDER BY   Accounts DESC;


-- Q45 What a Depot Manager actually sees.
--     The API rewrites their query with WHERE DepotId = <their depot>; this is
--     that rewrite, written out by hand.
SELECT  d.DriverCode, d.FullName, d.OperationalStatus, dep.DepotName
FROM       Driver d
JOIN       Depot  dep ON dep.DepotId = d.DepotId
WHERE      d.DepotId = (SELECT DepotId FROM `User` WHERE Username = 'hn_manager')
ORDER BY   d.DriverCode;


-- Q46 A driver's profile with every certification, expired ones included.
--     History is kept, never overwritten — a renewal is a new row.
SELECT  d.DriverCode, d.FullName, dep.DepotName,
        c.CertificationName, dc.IssueDate, dc.ExpiryDate,
        CASE WHEN dc.ExpiryDate IS NULL      THEN 'No expiry'
             WHEN dc.ExpiryDate < CURDATE()  THEN 'Expired'
             ELSE 'Valid' END AS State
FROM       Driver              d
JOIN       Depot               dep ON dep.DepotId = d.DepotId
LEFT JOIN  DriverCertification dc  ON dc.DriverId = d.DriverId
LEFT JOIN  Certification       c   ON c.CertificationId = dc.CertificationId
WHERE      d.DriverCode = 'DRV001'          -- change to any driver
ORDER BY   c.CertificationName, dc.IssueDate;


-- Q47 Which drivers may legally take which vehicle categories today.
--     The read-only twin of rules.validate_vehicle_assignment's cert check.
SELECT  d.DriverCode, d.FullName, vc.CategoryName AS QualifiedFor
FROM       Driver          d
CROSS JOIN VehicleCategory vc
WHERE      NOT EXISTS (
             SELECT 1
             FROM VehicleCategoryRequirement r
             WHERE r.CategoryId = vc.CategoryId
               AND NOT EXISTS (
                     SELECT 1 FROM DriverCertification dc
                     WHERE dc.DriverId = d.DriverId
                       AND dc.CertificationId = r.CertificationId
                       AND dc.IssueDate <= CURDATE()
                       AND (dc.ExpiryDate IS NULL OR dc.ExpiryDate >= CURDATE())))
ORDER BY   d.DriverCode, vc.CategoryName
LIMIT 25;


-- Q67 Drivers operating OUTSIDE their authorised vehicle categories — the
--     brief's fourth "the company also wants to identify" (p.12). The other
--     three are Q2, Q11 and Q4.
--
--     Q47 is the positive form (who MAY drive what) and Q65 counts the
--     violations for the audit set. Neither names them, and the question as
--     the brief asks it is a list of people, not a number.
--
--     Judged against the day the assignment STARTED, not today: a certification
--     that lapsed last week does not retrospectively make last year's driving
--     unauthorised. That is the same rule
--     rules.validate_vehicle_assignment applies on write, so this reports only
--     rows that predate it or were written around it.
--
--     The status column is what makes this actionable — a driver who is out
--     RIGHT NOW is a phone call, and one from 2024 is a paperwork exercise.
SELECT  d.DriverCode, d.FullName, dep.DepotName,
        v.RegistrationNumber, vc.CategoryName,
        a.StartDatetime, a.EndDatetime,
        CASE WHEN NOW() BETWEEN a.StartDatetime AND a.EndDatetime THEN 'ON THE ROAD NOW'
             WHEN a.StartDatetime > NOW()                         THEN 'Booked'
             ELSE                                                      'Past'
        END AS Assignment,
        GROUP_CONCAT(DISTINCT c.CertificationName
                     ORDER BY c.CertificationName SEPARATOR ', ') AS MissingCertifications
FROM       VehicleAssignment          a
JOIN       Vehicle                    v   ON v.VehicleId       = a.VehicleId
JOIN       VehicleCategory            vc  ON vc.CategoryId     = v.CategoryId
JOIN       Driver                     d   ON d.DriverId        = a.DriverId
JOIN       Depot                      dep ON dep.DepotId       = d.DepotId
JOIN       VehicleCategoryRequirement r   ON r.CategoryId      = v.CategoryId
JOIN       Certification              c   ON c.CertificationId = r.CertificationId
WHERE      NOT EXISTS (
             SELECT 1 FROM DriverCertification dc
             WHERE dc.DriverId        = a.DriverId
               AND dc.CertificationId = r.CertificationId
               AND dc.IssueDate      <= DATE(a.StartDatetime)
               AND (dc.ExpiryDate IS NULL OR dc.ExpiryDate >= DATE(a.StartDatetime)))
GROUP BY   a.AssignmentId, d.DriverCode, d.FullName, dep.DepotName,
           v.RegistrationNumber, vc.CategoryName, a.StartDatetime, a.EndDatetime
ORDER BY   FIELD(Assignment, 'ON THE ROAD NOW', 'Booked', 'Past'),
           a.StartDatetime DESC
LIMIT 25;


-- Q48 Drivers eligible for a new assignment right now — all of the rule at
--     once: active, not suspended, latest score above 50, holds a licence.
SELECT  d.DriverCode, d.FullName, dep.DepotName,
        (SELECT s.Score FROM DriverSafetyScore s
          WHERE s.DriverId = d.DriverId
          ORDER BY s.ScoreYear DESC, s.ScoreMonth DESC LIMIT 1) AS LatestScore
FROM       Driver d
JOIN       Depot  dep ON dep.DepotId = d.DepotId
WHERE      d.EmploymentStatus  = 'Active'
  AND      d.OperationalStatus = 'Eligible'
  AND      COALESCE((SELECT s.Score FROM DriverSafetyScore s
                      WHERE s.DriverId = d.DriverId
                      ORDER BY s.ScoreYear DESC, s.ScoreMonth DESC LIMIT 1), 100) > 50
  AND      EXISTS (SELECT 1 FROM DriverCertification dc
                   WHERE dc.DriverId = d.DriverId
                     AND (dc.ExpiryDate IS NULL OR dc.ExpiryDate >= CURDATE()))
ORDER BY   LatestScore DESC
LIMIT 25;


-- Q49 Drivers blocked from assignment, and why.
SELECT  d.DriverCode, d.FullName,
        CASE WHEN d.EmploymentStatus <> 'Active'   THEN 'Not an active employee'
             WHEN d.OperationalStatus = 'Suspended' THEN 'Suspended'
             WHEN COALESCE((SELECT s.Score FROM DriverSafetyScore s
                             WHERE s.DriverId = d.DriverId
                             ORDER BY s.ScoreYear DESC, s.ScoreMonth DESC LIMIT 1),100) <= 50
                  THEN 'Safety score at or below 50'
             ELSE 'No valid certification on file' END AS BlockedBecause
FROM       Driver d
WHERE      d.EmploymentStatus <> 'Active'
   OR      d.OperationalStatus = 'Suspended'
   OR      COALESCE((SELECT s.Score FROM DriverSafetyScore s
                      WHERE s.DriverId = d.DriverId
                      ORDER BY s.ScoreYear DESC, s.ScoreMonth DESC LIMIT 1),100) <= 50
   OR      NOT EXISTS (SELECT 1 FROM DriverCertification dc
                       WHERE dc.DriverId = d.DriverId
                         AND (dc.ExpiryDate IS NULL OR dc.ExpiryDate >= CURDATE()))
ORDER BY   BlockedBecause, d.DriverCode
LIMIT 25;


-- Q50 Assignment history for one vehicle.
SELECT  v.RegistrationNumber, d.DriverCode, d.FullName,
        a.StartDatetime, a.EndDatetime,
        TIMESTAMPDIFF(HOUR, a.StartDatetime, a.EndDatetime) AS Hours
FROM       VehicleAssignment a
JOIN       Vehicle           v ON v.VehicleId = a.VehicleId
JOIN       Driver            d ON d.DriverId  = a.DriverId
WHERE      v.RegistrationNumber = '29A-12345'    -- change to any registration
ORDER BY   a.StartDatetime DESC;


-- Q51 Busiest drivers by assigned hours.
SELECT  d.DriverCode, d.FullName,
        COUNT(*) AS Assignments,
        SUM(TIMESTAMPDIFF(HOUR, a.StartDatetime, a.EndDatetime)) AS TotalHours
FROM       VehicleAssignment a
JOIN       Driver            d ON d.DriverId = a.DriverId
GROUP BY   d.DriverId, d.DriverCode, d.FullName
ORDER BY   TotalHours DESC
LIMIT 20;


-- Q52 Driver depot transfers.
SELECT  d.DriverCode, d.FullName,
        old.DepotName AS FromDepot, h.StartDate, h.EndDate,
        cur.DepotName AS CurrentDepot
FROM       DriverDepotHistory h
JOIN       Driver d   ON d.DriverId = h.DriverId
JOIN       Depot  old ON old.DepotId = h.DepotId
JOIN       Depot  cur ON cur.DepotId = d.DepotId
WHERE      h.EndDate IS NOT NULL
ORDER BY   h.EndDate DESC;


-- Q53 Depot and workshop pairing. UQ_Workshop_DepotId makes this strictly 1:1.
SELECT  dep.DepotId, dep.DepotName, dep.City, w.WorkshopName,
        (SELECT COUNT(*) FROM Vehicle  v WHERE v.DepotId    = dep.DepotId) AS Vehicles,
        (SELECT COUNT(*) FROM Driver   d WHERE d.DepotId    = dep.DepotId) AS Drivers,
        (SELECT COUNT(*) FROM Mechanic m WHERE m.WorkshopId = w.WorkshopId) AS Mechanics
FROM       Depot    dep
LEFT JOIN  Workshop w ON w.DepotId = dep.DepotId
ORDER BY   dep.DepotId;


-- ===========================================================================
--  SECTION 5 — DASHBOARD AND REFERENCE DATA
-- ===========================================================================

-- Q54 The dashboard tiles, in one row.
SELECT
  (SELECT COUNT(*) FROM Vehicle)                                          AS TotalVehicles,
  (SELECT COUNT(*) FROM Driver WHERE OperationalStatus = 'Suspended'
                                  OR EmploymentStatus  <> 'Active')       AS DriversUnavailable,
  (SELECT COUNT(*) FROM DriverSafetyScore WHERE Score <= 50)              AS ScoresBelow50,
  (SELECT COUNT(*) FROM IncidentReview WHERE ReviewStatus = 'Pending')    AS ReviewsPending,
  (SELECT COUNT(*) FROM MaintenanceJob WHERE ClosedDate IS NULL)          AS OpenJobs,
  (SELECT COUNT(*) FROM MaintenanceJob WHERE ClosedDate IS NULL
                                         AND Priority IN ('Urgent','High'))AS UrgentJobs,
  (SELECT COUNT(*) FROM DriverCertification
    WHERE ExpiryDate BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 30 DAY)) AS CertsExpiring30d,
  (SELECT ROUND(AVG(DowntimeHours),0) FROM MaintenanceJob
    WHERE ClosedDate IS NOT NULL)                                         AS AvgDowntimeHours;


-- Q55 Row counts for every table — the 500-per-main-table shape of the dataset.
SELECT 'Vehicle' AS TableName, COUNT(*) AS Rows_ FROM Vehicle
UNION ALL SELECT 'Driver',                  COUNT(*) FROM Driver
UNION ALL SELECT 'Mechanic',                COUNT(*) FROM Mechanic
UNION ALL SELECT 'User',                    COUNT(*) FROM `User`
UNION ALL SELECT 'DriverCertification',     COUNT(*) FROM DriverCertification
UNION ALL SELECT 'MechanicCertification',   COUNT(*) FROM MechanicCertification
UNION ALL SELECT 'SafetyEvent',             COUNT(*) FROM SafetyEvent
UNION ALL SELECT 'IncidentReview',          COUNT(*) FROM IncidentReview
UNION ALL SELECT 'TrainingSession',         COUNT(*) FROM TrainingSession
UNION ALL SELECT 'DriverSafetyScore',       COUNT(*) FROM DriverSafetyScore
UNION ALL SELECT 'DriverSafetyScoreDetail', COUNT(*) FROM DriverSafetyScoreDetail
UNION ALL SELECT 'VehicleAssignment',       COUNT(*) FROM VehicleAssignment
UNION ALL SELECT 'PredictiveAlert',         COUNT(*) FROM PredictiveAlert
UNION ALL SELECT 'MaintenanceJob',          COUNT(*) FROM MaintenanceJob
UNION ALL SELECT 'MaintenanceActivity',     COUNT(*) FROM MaintenanceActivity
UNION ALL SELECT 'ActivityAssignment',      COUNT(*) FROM ActivityAssignment
UNION ALL SELECT 'DriverDepotHistory',      COUNT(*) FROM DriverDepotHistory
UNION ALL SELECT 'VehicleDepotHistory',     COUNT(*) FROM VehicleDepotHistory
UNION ALL SELECT 'Depot',                   COUNT(*) FROM Depot
UNION ALL SELECT 'Workshop',                COUNT(*) FROM Workshop
ORDER BY   Rows_ DESC, TableName;


-- Q56 Which certifications each vehicle category demands.
SELECT  vc.CategoryName,
        GROUP_CONCAT(c.CertificationName ORDER BY c.CertificationName SEPARATOR ', ')
          AS RequiredCertifications
FROM       VehicleCategory            vc
LEFT JOIN  VehicleCategoryRequirement r ON r.CategoryId = vc.CategoryId
LEFT JOIN  Certification              c ON c.CertificationId = r.CertificationId
GROUP BY   vc.CategoryId, vc.CategoryName
ORDER BY   vc.CategoryName;


-- Q57 Which certification each activity type demands.
SELECT  at.ActivityTypeName,
        GROUP_CONCAT(c.CertificationName ORDER BY c.CertificationName SEPARATOR ', ')
          AS RequiredCertifications
FROM       ActivityType                     at
LEFT JOIN  ActivityCertificationRequirement r ON r.ActivityTypeId = at.ActivityTypeId
LEFT JOIN  Certification                    c ON c.CertificationId = r.CertificationId
GROUP BY   at.ActivityTypeId, at.ActivityTypeName
ORDER BY   at.ActivityTypeName;


-- Q58 The penalty rules the scoring engine applies, including superseded ones.
--     EffectiveTo IS NULL means "still in force".
SELECT  r.RuleId, sl.SeverityName, r.PointsDeducted,
        r.ConditionDescription, r.AdditionalDeductionPoints,
        r.EffectiveFrom, r.EffectiveTo,
        CASE WHEN r.EffectiveTo IS NULL THEN 'In force' ELSE 'Superseded' END AS State
FROM       SafetyEventPenaltyRule r
JOIN       SeverityLevel          sl ON sl.SeverityId = r.SeverityId
ORDER BY   sl.SeverityId, r.EffectiveFrom DESC;


-- Q59 Safety events by type and severity — the shape of the whole dataset.
SELECT  t.EventTypeName,
        SUM(sl.SeverityName = 'Low')      AS Low,
        SUM(sl.SeverityName = 'Medium')   AS Medium,
        SUM(sl.SeverityName = 'High')     AS High,
        SUM(sl.SeverityName = 'Critical') AS Critical,
        COUNT(*)                          AS Total
FROM       SafetyEvent   e
JOIN       EventType     t  ON t.EventTypeId = e.EventTypeId
JOIN       SeverityLevel sl ON sl.SeverityId = e.SeverityId
GROUP BY   t.EventTypeName
ORDER BY   Total DESC;


-- ===========================================================================
--  SECTION 6 — AUDIT / INTEGRITY
--  Each of these should return 0. They verify the business rules in
--  backend/app/rules.py actually held, which is the closest a query can get
--  to testing logic that only runs on write.
-- ===========================================================================

-- Q60 Stored downtime disagreeing with the wall clock (3NF review, V3).
SELECT COUNT(*) AS DowntimeDisagreesWithWallClock
FROM   MaintenanceJob
WHERE  ClosedDate IS NOT NULL AND DowntimeHours IS NOT NULL
  AND  ABS(DowntimeHours - TIMESTAMPDIFF(MINUTE, OpenedDate, ClosedDate)/60) >= 0.02;


-- Q61 A safety event whose depot contradicts its driver's depot (V4).
SELECT COUNT(*) AS EventDepotDisagreesWithDriver
FROM   SafetyEvent e
JOIN   Driver      d ON d.DriverId = e.DriverId
WHERE  e.DepotId <> d.DepotId;


-- Q62 A scoped role with no scope — the "ghost account" defect. Such a user
--     signs in successfully and then every list returns empty.
SELECT COUNT(*) AS GhostAccounts
FROM   `User` u
JOIN   Role   r ON r.RoleId = u.RoleId
WHERE  (r.RoleName = 'Driver'           AND u.DriverId   IS NULL)
   OR  (r.RoleName = 'Mechanic'         AND u.MechanicId IS NULL)
   OR  (r.RoleName = 'Depot Manager'    AND u.DepotId    IS NULL)
   OR  (r.RoleName = 'Workshop Manager' AND u.WorkshopId IS NULL);


-- Q63 A score that disagrees with its own breakdown.
SELECT COUNT(*) AS ScoresDisagreeingWithBreakdown
FROM   DriverSafetyScore s
JOIN  (SELECT ScoreId, SUM(BasePointsDeducted + AdditionalPointsDeducted) ded
       FROM DriverSafetyScoreDetail GROUP BY ScoreId) t ON t.ScoreId = s.ScoreId
WHERE  ABS(s.Score - (100 - t.ded)) >= 0.005;


-- Q64 A vehicle booked to two drivers at once.
SELECT COUNT(*) AS VehicleDoubleBookings
FROM   VehicleAssignment a
JOIN   VehicleAssignment b ON a.VehicleId = b.VehicleId
                          AND a.AssignmentId < b.AssignmentId
WHERE  a.StartDatetime < b.EndDatetime AND a.EndDatetime > b.StartDatetime;


-- Q65 An assignment whose driver lacked a required certification on the day,
--     and an activity booked to an uncertified mechanic. These are the two
--     rules rules.py enforces on every write; any row here predates the rule.
SELECT 'Uncertified driver assignments' AS Check_, COUNT(*) AS Violations
FROM   VehicleAssignment a
JOIN   Vehicle v ON v.VehicleId = a.VehicleId
JOIN   VehicleCategoryRequirement r ON r.CategoryId = v.CategoryId
WHERE  NOT EXISTS (SELECT 1 FROM DriverCertification dc
                   WHERE dc.DriverId = a.DriverId
                     AND dc.CertificationId = r.CertificationId
                     AND dc.IssueDate <= DATE(a.StartDatetime)
                     AND (dc.ExpiryDate IS NULL OR dc.ExpiryDate >= DATE(a.StartDatetime)))
UNION ALL
SELECT 'Uncertified mechanic bookings', COUNT(*)
FROM   ActivityAssignment aa
JOIN   MaintenanceActivity ma ON ma.ActivityId = aa.ActivityId
JOIN   ActivityCertificationRequirement r ON r.ActivityTypeId = ma.ActivityTypeId
WHERE  NOT EXISTS (SELECT 1 FROM MechanicCertification mc
                   WHERE mc.MechanicId = aa.MechanicId
                     AND mc.CertificationId = r.CertificationId
                     AND (mc.ExpiryDate IS NULL OR mc.ExpiryDate >= CURDATE()));

-- ===========================================================================
--  End. 69 queries.
-- ===========================================================================
