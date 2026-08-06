-- 06_job_priority.sql — gives MaintenanceJob a priority.
--
-- Coverage matrix #20, "vehicles requiring urgent repair". The audit's finding
-- was that no urgency field existed anywhere, and that the app's "Overdue" chip
-- (open more than 72 hours) is a different idea entirely: it measures how long
-- a job has been sitting, not how badly the vehicle needs it. A brake failure
-- raised an hour ago is urgent and not overdue; a cosmetic repair open for a
-- week is overdue and not urgent. Conflating them is what made the question
-- unanswerable.
--
-- Priority lives on the JOB rather than the vehicle because urgency belongs to
-- a particular piece of work: the same vehicle can have a safety-critical
-- repair and a routine service open at once.
--
-- Safe to re-run: every statement is guarded.

SET @c = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
          WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='MaintenanceJob'
            AND COLUMN_NAME='Priority');
SET @sql = IF(@c = 0,
  "ALTER TABLE MaintenanceJob
     ADD COLUMN Priority VARCHAR(10) NOT NULL DEFAULT 'Normal',
     ADD CONSTRAINT CHK_MaintenanceJob_Priority
       CHECK (Priority IN ('Low','Normal','High','Urgent'))",
  'DO 0');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- Backfilling from evidence already in the row, rather than at random, so the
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

-- Emergency repair on a vehicle that is still off the road. Once the job is
-- closed the urgency is history, so only open jobs qualify.
UPDATE MaintenanceJob j SET j.Priority = 'Urgent'
WHERE j.ClosedDate IS NULL
  AND EXISTS (
    SELECT 1 FROM MaintenanceActivity a
    JOIN ActivityType t ON t.ActivityTypeId = a.ActivityTypeId
    WHERE a.JobId = j.JobId AND t.ActivityTypeName = 'Emergency Repair');

-- Sorting and filtering by priority is the whole point of the column, and the
-- Maintenance Jobs page filters open jobs by it on every render.
SET @c = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
          WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='MaintenanceJob'
            AND INDEX_NAME='IX_MaintenanceJob_Priority_Closed');
SET @sql = IF(@c = 0,
  'CREATE INDEX IX_MaintenanceJob_Priority_Closed ON MaintenanceJob (Priority, ClosedDate)',
  'DO 0');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
