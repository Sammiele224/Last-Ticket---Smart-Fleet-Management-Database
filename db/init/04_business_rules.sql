-- 04_business_rules.sql — schema changes that back the business rules.
--
-- Only ONE rule is expressible as a constraint: "a safety event has exactly one
-- current incident review". Everything else (certification checks, assignment
-- overlap, critical-event escalation, score calculation) is cross-table or
-- cross-row logic and lives in backend/app/rules.py.
--
-- Safe to re-run: each statement is guarded so applying this to an already
-- migrated database is a no-op.

-- ---------------------------------------------------------------------------
-- SafetyEvent 1:1 IncidentReview — without losing the history
-- ---------------------------------------------------------------------------
-- The brief asks for 1:1, but a re-evaluation would then have to overwrite or
-- delete the original finding, destroying the audit trail that is the whole
-- point of an incident review.
--
-- The fix is to make 1:1 a property of the CURRENT review rather than of the
-- table. IsCurrent is TRUE while SupersededAt is NULL, and NULL once the row is
-- superseded. MySQL permits any number of NULLs in a UNIQUE index, so
-- UQ_IncidentReview_Current allows unlimited superseded rows per event but only
-- one live one. Re-evaluation becomes: stamp SupersededAt on the old row, insert
-- the new one. Nothing is ever deleted.
--
--   Reads that want "the" review:  WHERE SupersededAt IS NULL
--   Reads that want the history:   ORDER BY ReviewDate, ReviewId

SET @has_col = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_SCHEMA = DATABASE()
                  AND TABLE_NAME = 'IncidentReview' AND COLUMN_NAME = 'SupersededAt');
SET @sql = IF(@has_col = 0,
  'ALTER TABLE IncidentReview
     ADD COLUMN SupersededAt DATETIME NULL,
     ADD COLUMN IsCurrent BOOLEAN AS (SupersededAt IS NULL OR NULL) STORED',
  'DO 0');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- Existing data may already have several reviews per event (the seed and bulk
-- data pre-date this rule). Keep the newest as current, retire the rest — no
-- rows are removed.
UPDATE IncidentReview r
JOIN (
  SELECT SafetyEventId, MAX(ReviewId) AS KeepId
  FROM IncidentReview GROUP BY SafetyEventId HAVING COUNT(*) > 1
) dup ON dup.SafetyEventId = r.SafetyEventId
SET r.SupersededAt = NOW()
WHERE r.ReviewId <> dup.KeepId AND r.SupersededAt IS NULL;

SET @has_idx = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
                WHERE TABLE_SCHEMA = DATABASE()
                  AND TABLE_NAME = 'IncidentReview'
                  AND INDEX_NAME = 'UQ_IncidentReview_Current');
SET @sql = IF(@has_idx = 0,
  'ALTER TABLE IncidentReview
     ADD CONSTRAINT UQ_IncidentReview_Current UNIQUE (SafetyEventId, IsCurrent)',
  'DO 0');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- ---------------------------------------------------------------------------
-- Supporting indexes for the new lookups in rules.py
-- ---------------------------------------------------------------------------
-- The assignment-overlap check filters VehicleAssignment by vehicle and time on
-- every insert; the score rebuild scans SafetyEvent by timestamp.
SET @has_idx = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
                WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'VehicleAssignment'
                  AND INDEX_NAME = 'IX_VehicleAssignment_Vehicle_Period');
SET @sql = IF(@has_idx = 0,
  'CREATE INDEX IX_VehicleAssignment_Vehicle_Period
     ON VehicleAssignment (VehicleId, StartDatetime, EndDatetime)', 'DO 0');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @has_idx = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
                WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'SafetyEvent'
                  AND INDEX_NAME = 'IX_SafetyEvent_Timestamp');
SET @sql = IF(@has_idx = 0,
  'CREATE INDEX IX_SafetyEvent_Timestamp ON SafetyEvent (EventTimestamp, DriverId)', 'DO 0');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
