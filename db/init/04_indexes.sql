-- Secondary composite B-tree indexes for the fleet's high-frequency queries.
--
-- Primary keys and foreign keys already create single-column indexes. These
-- indexes are intentionally different: their column order matches multi-column
-- WHERE predicates used by backend/app/rules.py.
--
-- This script runs after the seed/bulk inserts, which avoids maintaining the
-- indexes while the initial dataset is being loaded. The guards also make the
-- script safe to apply manually to an existing database.

-- VehicleAssignment overlap validation first selects one vehicle, then checks
-- whether the requested period intersects an existing period. MySQL can use
-- VehicleId as the equality prefix and StartDatetime as the following range.
SET @has_assignment_period_index = (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'VehicleAssignment'
    AND INDEX_NAME = 'IX_VehicleAssignment_Vehicle_Period'
);
SET @index_sql = IF(
  @has_assignment_period_index = 0,
  'CREATE INDEX IX_VehicleAssignment_Vehicle_Period
     ON VehicleAssignment (VehicleId, StartDatetime, EndDatetime)',
  'DO 0'
);
PREPARE index_statement FROM @index_sql;
EXECUTE index_statement;
DEALLOCATE PREPARE index_statement;

-- Monthly score recalculation filters SafetyEvent by a timestamp range and
-- then groups the matching rows by driver. EventTimestamp leads because both
-- whole-fleet and single-driver recalculations always include the date range.
SET @has_safety_timestamp_index = (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'SafetyEvent'
    AND INDEX_NAME = 'IX_SafetyEvent_Timestamp_Driver'
);
SET @index_sql = IF(
  @has_safety_timestamp_index = 0,
  'CREATE INDEX IX_SafetyEvent_Timestamp_Driver
     ON SafetyEvent (EventTimestamp, DriverId)',
  'DO 0'
);
PREPARE index_statement FROM @index_sql;
EXECUTE index_statement;
DEALLOCATE PREPARE index_statement;
