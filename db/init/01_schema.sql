CREATE TABLE Depot (
  DepotId        INT AUTO_INCREMENT PRIMARY KEY,
  DepotName      VARCHAR(255) NOT NULL,
  City           VARCHAR(100) NOT NULL,
  CONSTRAINT UQ_Depot_DepotName UNIQUE (DepotName)
);

-- Service intervals live on the CATEGORY, not the vehicle: a heavy truck and a
-- delivery van are serviced on different schedules, but every heavy truck
-- shares one. The vehicle only records what actually happened to it.
CREATE TABLE VehicleCategory (
  CategoryId          INT AUTO_INCREMENT PRIMARY KEY,
  CategoryName        VARCHAR(50) NOT NULL,
  ServiceIntervalKm   INT NOT NULL DEFAULT 20000,
  ServiceIntervalDays INT NOT NULL DEFAULT 365,
  CONSTRAINT UQ_VehicleCategory_CategoryName UNIQUE (CategoryName),
  CONSTRAINT CHK_VehicleCategory_ServiceKm   CHECK (ServiceIntervalKm > 0),
  CONSTRAINT CHK_VehicleCategory_ServiceDays CHECK (ServiceIntervalDays > 0)
);

CREATE TABLE ActivityType (
  ActivityTypeId   INT AUTO_INCREMENT PRIMARY KEY,
  ActivityTypeName VARCHAR(100) NOT NULL,
  CONSTRAINT UQ_ActivityType_ActivityTypeName UNIQUE (ActivityTypeName)
);

CREATE TABLE EventType (
  EventTypeId   INT AUTO_INCREMENT PRIMARY KEY,
  EventTypeName VARCHAR(50) NOT NULL,
  CONSTRAINT UQ_EventType_EventTypeName UNIQUE (EventTypeName)
);

CREATE TABLE AlertType (
  AlertTypeId   INT AUTO_INCREMENT PRIMARY KEY,
  AlertTypeName VARCHAR(100) NOT NULL,
  CONSTRAINT UQ_AlertType_AlertTypeName UNIQUE (AlertTypeName)
);

CREATE TABLE SeverityLevel (
  SeverityId   INT AUTO_INCREMENT PRIMARY KEY,
  SeverityName VARCHAR(20) NOT NULL,
  CONSTRAINT UQ_SeverityLevel_SeverityName UNIQUE (SeverityName)
);

CREATE TABLE Certification (
  CertificationId   INT AUTO_INCREMENT PRIMARY KEY,
  CertificationName VARCHAR(100) NOT NULL,
  Description       VARCHAR(255) NULL,
  CONSTRAINT UQ_Certification_CertificationName UNIQUE (CertificationName)
);

CREATE TABLE Vehicle (
  VehicleId          INT AUTO_INCREMENT PRIMARY KEY,
  RegistrationNumber VARCHAR(20) NOT NULL,
  VIN                VARCHAR(20) NOT NULL,
  CategoryId         INT NOT NULL,
  Manufacturer       VARCHAR(100) NULL,
  Model              VARCHAR(100) NULL,
  ManufactureYear    INT NULL,
  Odometer           INT NOT NULL DEFAULT 0,
  Status             VARCHAR(20) NOT NULL DEFAULT 'Available',
  DepotId            INT NOT NULL,
  CreatedAt          TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  -- Both are needed because a service falls due on whichever comes first,
  -- distance or time: a vehicle parked for a year is due with no km on it.
  LastServiceDate     DATE NULL,
  LastServiceOdometer INT  NULL,
  CONSTRAINT UQ_Vehicle_RegistrationNumber UNIQUE (RegistrationNumber),
  CONSTRAINT UQ_Vehicle_VIN UNIQUE (VIN),
  CONSTRAINT CHK_Vehicle_Odometer CHECK (Odometer >= 0),
  CONSTRAINT CHK_Vehicle_ManufactureYear CHECK (ManufactureYear >= 1900),
  CONSTRAINT CHK_Vehicle_LastServiceOdometer CHECK (LastServiceOdometer >= 0),
  -- The brief's six states, less 'Active' which duplicates 'Available'. Without
  -- this, Status = 'avilable' is a valid row and every status filter misses it.
  CONSTRAINT CHK_Vehicle_Status CHECK (Status IN
    ('Available','In Use','Maintenance','Awaiting Inspection','Retired')),
  CONSTRAINT FK_Vehicle_VehicleCategory FOREIGN KEY (CategoryId) REFERENCES VehicleCategory(CategoryId),
  CONSTRAINT FK_Vehicle_Depot FOREIGN KEY (DepotId) REFERENCES Depot(DepotId)
);

CREATE TABLE Workshop (
  WorkshopId     INT AUTO_INCREMENT PRIMARY KEY,
  DepotId        INT NOT NULL,
  WorkshopName   VARCHAR(100) NOT NULL,
  CONSTRAINT UQ_Workshop_DepotId UNIQUE (DepotId),
  CONSTRAINT FK_Workshop_Depot FOREIGN KEY (DepotId) REFERENCES Depot(DepotId)
);

CREATE TABLE Driver (
  DriverId               INT AUTO_INCREMENT PRIMARY KEY,
  DriverCode             VARCHAR(20) NOT NULL,
  FullName               VARCHAR(100) NOT NULL,
  PhoneNumber            VARCHAR(20) NULL,
  Email                  VARCHAR(100) NULL,
  EmergencyContactName   VARCHAR(100) NULL,
  EmergencyContactPhone  VARCHAR(20) NULL,
  EmploymentStatus       VARCHAR(20) NOT NULL DEFAULT 'Active',
  OperationalStatus      VARCHAR(20) NOT NULL DEFAULT 'Eligible',
  DepotId                INT NOT NULL,
  CONSTRAINT UQ_Driver_DriverCode UNIQUE (DriverCode),
  CONSTRAINT FK_Driver_Depot FOREIGN KEY (DepotId) REFERENCES Depot(DepotId)
);

CREATE TABLE Mechanic (
  MechanicId         INT AUTO_INCREMENT PRIMARY KEY,
  WorkshopId         INT NOT NULL,
  MechanicCode       VARCHAR(50) NOT NULL,
  FullName           VARCHAR(100) NOT NULL,
  EmploymentStatus   VARCHAR(20) NOT NULL DEFAULT 'Active',
  CONSTRAINT UQ_Mechanic_MechanicCode UNIQUE (MechanicCode),
  CONSTRAINT FK_Mechanic_Workshop FOREIGN KEY (WorkshopId) REFERENCES Workshop(WorkshopId)
);

-- ----------------------------------------------------------------------------
-- Application users & role-based access control (RBAC).
-- Roles model WHO can log in and their scope. Row-level enforcement
-- (drivers only see their own data) is done in the backend API, not here.
-- ----------------------------------------------------------------------------

CREATE TABLE Role (
  RoleId      INT AUTO_INCREMENT PRIMARY KEY,
  RoleName    VARCHAR(50)  NOT NULL,
  Description VARCHAR(255) NULL,
  CONSTRAINT UQ_Role_RoleName UNIQUE (RoleName)
);

-- `User` is backticked because USER collides with a MySQL built-in.
CREATE TABLE `User` (
  UserId        INT AUTO_INCREMENT PRIMARY KEY,
  Username      VARCHAR(50)  NOT NULL,
  Email         VARCHAR(100) NOT NULL,
  PasswordHash  VARCHAR(255) NOT NULL,      -- bcrypt/argon2 hash, never plaintext
  RoleId        INT NOT NULL,
  DriverId      INT NULL,                   -- set for Driver users
  MechanicId    INT NULL,                   -- set for Mechanic users
  DepotId       INT NULL,                   -- set for Depot Manager / Dispatcher
  WorkshopId    INT NULL,                   -- set for Workshop Manager
  IsActive      BOOLEAN  NOT NULL DEFAULT TRUE,
  LastLoginAt   DATETIME NULL,
  CreatedAt     TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT UQ_User_Username UNIQUE (Username),
  CONSTRAINT UQ_User_Email    UNIQUE (Email),
  CONSTRAINT FK_User_Role     FOREIGN KEY (RoleId)     REFERENCES Role(RoleId),
  CONSTRAINT FK_User_Driver   FOREIGN KEY (DriverId)   REFERENCES Driver(DriverId)     ON DELETE SET NULL,
  CONSTRAINT FK_User_Mechanic FOREIGN KEY (MechanicId) REFERENCES Mechanic(MechanicId) ON DELETE SET NULL,
  CONSTRAINT FK_User_Depot    FOREIGN KEY (DepotId)    REFERENCES Depot(DepotId)       ON DELETE SET NULL,
  CONSTRAINT FK_User_Workshop FOREIGN KEY (WorkshopId) REFERENCES Workshop(WorkshopId) ON DELETE SET NULL
);

CREATE TABLE DriverDepotHistory (
  HistoryId   INT AUTO_INCREMENT PRIMARY KEY,
  DriverId    INT NOT NULL,
  DepotId     INT NOT NULL,
  StartDate   DATE NOT NULL,
  EndDate     DATE NULL,
  CONSTRAINT CHK_DriverDepotHistory_EndDate CHECK (EndDate IS NULL OR EndDate >= StartDate),
  CONSTRAINT FK_DriverDepotHistory_Driver FOREIGN KEY (DriverId) REFERENCES Driver(DriverId) ON DELETE CASCADE,
  CONSTRAINT FK_DriverDepotHistory_Depot FOREIGN KEY (DepotId) REFERENCES Depot(DepotId)
);

CREATE TABLE VehicleDepotHistory (
  HistoryId   INT AUTO_INCREMENT PRIMARY KEY,
  VehicleId   INT NOT NULL,
  DepotId     INT NOT NULL,
  StartDate   DATE NOT NULL,
  EndDate     DATE NULL,
  CONSTRAINT CHK_VehicleDepotHistory_EndDate CHECK (EndDate IS NULL OR EndDate >= StartDate),
  CONSTRAINT FK_VehicleDepotHistory_Vehicle FOREIGN KEY (VehicleId) REFERENCES Vehicle(VehicleId) ON DELETE CASCADE,
  CONSTRAINT FK_VehicleDepotHistory_Depot FOREIGN KEY (DepotId) REFERENCES Depot(DepotId)
);

CREATE TABLE DriverCertification (
  DriverCertId    INT AUTO_INCREMENT PRIMARY KEY,
  DriverId        INT NOT NULL,
  CertificationId INT NOT NULL,
  IssueDate       DATE NOT NULL,
  ExpiryDate      DATE NULL,
  CONSTRAINT CHK_DriverCertification_ExpiryDate CHECK (ExpiryDate IS NULL OR ExpiryDate > IssueDate),
  CONSTRAINT FK_DriverCertification_Driver FOREIGN KEY (DriverId) REFERENCES Driver(DriverId) ON DELETE CASCADE,
  CONSTRAINT FK_DriverCertification_Certification FOREIGN KEY (CertificationId) REFERENCES Certification(CertificationId)
);

CREATE TABLE MechanicCertification (
  MechanicCertId  INT AUTO_INCREMENT PRIMARY KEY,
  MechanicId      INT NOT NULL,
  CertificationId INT NOT NULL,
  IssueDate       DATE NOT NULL,
  ExpiryDate      DATE NULL,
  CONSTRAINT CHK_MechanicCertification_ExpiryDate CHECK (ExpiryDate IS NULL OR ExpiryDate > IssueDate),
  CONSTRAINT FK_MechanicCertification_Mechanic FOREIGN KEY (MechanicId) REFERENCES Mechanic(MechanicId) ON DELETE CASCADE,
  CONSTRAINT FK_MechanicCertification_Certification FOREIGN KEY (CertificationId) REFERENCES Certification(CertificationId)
);

CREATE TABLE VehicleCategoryRequirement (
  RequirementId   INT AUTO_INCREMENT PRIMARY KEY,
  CategoryId      INT NOT NULL,
  CertificationId INT NOT NULL,
  CONSTRAINT UQ_VehicleCategoryRequirement UNIQUE (CategoryId, CertificationId),
  CONSTRAINT FK_VehicleCategoryRequirement_Category FOREIGN KEY (CategoryId) REFERENCES VehicleCategory(CategoryId),
  CONSTRAINT FK_VehicleCategoryRequirement_Certification FOREIGN KEY (CertificationId) REFERENCES Certification(CertificationId)
);

CREATE TABLE ActivityCertificationRequirement (
  RequirementId   INT AUTO_INCREMENT PRIMARY KEY,
  ActivityTypeId  INT NOT NULL,
  CertificationId INT NOT NULL,
  CONSTRAINT UQ_ActivityCertificationRequirement UNIQUE (ActivityTypeId, CertificationId),
  CONSTRAINT FK_ActivityCertificationRequirement_ActivityType FOREIGN KEY (ActivityTypeId) REFERENCES ActivityType(ActivityTypeId),
  CONSTRAINT FK_ActivityCertificationRequirement_Certification FOREIGN KEY (CertificationId) REFERENCES Certification(CertificationId)
);

CREATE TABLE SafetyEventPenaltyRule (
  RuleId                      INT AUTO_INCREMENT PRIMARY KEY,
  SeverityId                  INT NOT NULL,
  PointsDeducted              DECIMAL(5,2) NOT NULL,
  ConditionDescription        VARCHAR(255) NULL,
  AdditionalDeductionPoints   DECIMAL(5,2) NULL,
  EffectiveFrom               DATE NOT NULL,
  EffectiveTo                 DATE NULL,
  CONSTRAINT CHK_SafetyEventPenaltyRule_EffectiveTo CHECK (EffectiveTo IS NULL OR EffectiveTo > EffectiveFrom),
  CONSTRAINT FK_SafetyEventPenaltyRule_SeverityLevel FOREIGN KEY (SeverityId) REFERENCES SeverityLevel(SeverityId)
);

CREATE TABLE SafetyEvent (
  SafetyEventId   INT AUTO_INCREMENT PRIMARY KEY,
  VehicleId       INT NOT NULL,
  DriverId        INT NOT NULL,
  DepotId         INT NOT NULL,
  EventTypeId     INT NOT NULL,
  SeverityId      INT NOT NULL,
  EventTimestamp  DATETIME NOT NULL,
  Odometer        INT NULL,
  CONSTRAINT CHK_SafetyEvent_Odometer CHECK (Odometer >= 0),
  CONSTRAINT FK_SafetyEvent_Vehicle FOREIGN KEY (VehicleId) REFERENCES Vehicle(VehicleId),
  CONSTRAINT FK_SafetyEvent_Driver FOREIGN KEY (DriverId) REFERENCES Driver(DriverId),
  CONSTRAINT FK_SafetyEvent_Depot FOREIGN KEY (DepotId) REFERENCES Depot(DepotId),
  CONSTRAINT FK_SafetyEvent_EventType FOREIGN KEY (EventTypeId) REFERENCES EventType(EventTypeId),
  CONSTRAINT FK_SafetyEvent_SeverityLevel FOREIGN KEY (SeverityId) REFERENCES SeverityLevel(SeverityId)
);

-- One LIVE review per event, but every superseded finding is kept.
--
-- A true 1:1 cannot hold history: re-evaluating an incident would have to
-- overwrite the original finding, destroying the audit trail that is the whole
-- point of a review. So 1:1 is made a property of the CURRENT review, not of
-- the table. IsCurrent is TRUE while the row is live and NULL once superseded,
-- and MySQL allows any number of NULLs in a UNIQUE index — so the constraint
-- permits unlimited superseded rows per event and exactly one live one.
--
-- Re-evaluation is: stamp SupersededAt on the old row, insert the new one.
-- Nothing is ever deleted. Read the current review WHERE SupersededAt IS NULL.
--
-- This is the only business rule in the system expressible as a constraint,
-- and therefore the only one that cannot be bypassed by writing to the API
-- directly. rules.after_create_safety_event depends on the column existing.
CREATE TABLE IncidentReview (
  ReviewId       INT AUTO_INCREMENT PRIMARY KEY,
  SafetyEventId  INT NOT NULL,
  ReviewDate     DATE NOT NULL,
  Reviewer       VARCHAR(100) NOT NULL,
  Comments       VARCHAR(500) NULL,
  Recommendation VARCHAR(255) NULL,
  ReviewStatus   VARCHAR(20) NOT NULL DEFAULT 'Pending',
  SupersededAt   DATETIME NULL,
  IsCurrent      BOOLEAN AS (SupersededAt IS NULL OR NULL) STORED,
  CONSTRAINT UQ_IncidentReview_Current UNIQUE (SafetyEventId, IsCurrent),
  CONSTRAINT FK_IncidentReview_SafetyEvent FOREIGN KEY (SafetyEventId) REFERENCES SafetyEvent(SafetyEventId) ON DELETE CASCADE
);

CREATE TABLE TrainingSession (
  SessionId        INT AUTO_INCREMENT PRIMARY KEY,
  DriverId         INT NOT NULL,
  RelatedReviewId  INT NULL,
  SessionType      VARCHAR(20) NOT NULL,
  Reason           VARCHAR(255) NULL,
  ScheduledDate    DATE NULL,
  CompletedDate    DATE NULL,
  SessionStatus    VARCHAR(20) NOT NULL DEFAULT 'Scheduled',
  CONSTRAINT CHK_TrainingSession_Dates CHECK (CompletedDate IS NULL OR ScheduledDate IS NULL OR CompletedDate >= ScheduledDate),
  CONSTRAINT FK_TrainingSession_Driver FOREIGN KEY (DriverId) REFERENCES Driver(DriverId) ON DELETE CASCADE,
  CONSTRAINT FK_TrainingSession_IncidentReview FOREIGN KEY (RelatedReviewId) REFERENCES IncidentReview(ReviewId) ON DELETE SET NULL
);

CREATE TABLE DriverSafetyScore (
  ScoreId       INT AUTO_INCREMENT PRIMARY KEY,
  DriverId      INT NOT NULL,
  ScoreYear     INT NOT NULL,
  ScoreMonth    INT NOT NULL,
  Score         DECIMAL(5,2) NOT NULL,
  CalculatedAt  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT UQ_DriverSafetyScore UNIQUE (DriverId, ScoreYear, ScoreMonth),
  CONSTRAINT CHK_DriverSafetyScore_Month CHECK (ScoreMonth BETWEEN 1 AND 12),
  CONSTRAINT FK_DriverSafetyScore_Driver FOREIGN KEY (DriverId) REFERENCES Driver(DriverId) ON DELETE CASCADE
);

CREATE TABLE DriverSafetyScoreDetail (
  DetailId                     INT AUTO_INCREMENT PRIMARY KEY,
  ScoreId                      INT NOT NULL,
  SeverityId                   INT NOT NULL,
  RuleId                       INT NOT NULL,
  EventCount                   INT NOT NULL DEFAULT 0,
  BasePointsDeducted           DECIMAL(6,2) NOT NULL DEFAULT 0,
  AdditionalConditionTriggered BOOLEAN NOT NULL DEFAULT FALSE,
  AdditionalPointsDeducted     DECIMAL(6,2) NOT NULL DEFAULT 0,
  CONSTRAINT FK_DriverSafetyScoreDetail_DriverSafetyScore FOREIGN KEY (ScoreId) REFERENCES DriverSafetyScore(ScoreId) ON DELETE CASCADE,
  CONSTRAINT FK_DriverSafetyScoreDetail_SeverityLevel FOREIGN KEY (SeverityId) REFERENCES SeverityLevel(SeverityId),
  CONSTRAINT FK_DriverSafetyScoreDetail_SafetyEventPenaltyRule FOREIGN KEY (RuleId) REFERENCES SafetyEventPenaltyRule(RuleId)
);

CREATE TABLE VehicleAssignment (
  AssignmentId    INT AUTO_INCREMENT PRIMARY KEY,
  VehicleId       INT NOT NULL,
  DriverId        INT NOT NULL,
  StartDatetime   DATETIME NOT NULL,
  EndDatetime     DATETIME NOT NULL,
  -- EndDatetime is NOT NULL, so the old "IS NULL OR" escape hatch is dead logic.
  CONSTRAINT CHK_VehicleAssignment_EndDate CHECK (EndDatetime > StartDatetime),
  CONSTRAINT FK_VehicleAssignment_Vehicle FOREIGN KEY (VehicleId) REFERENCES Vehicle(VehicleId),
  CONSTRAINT FK_VehicleAssignment_Driver FOREIGN KEY (DriverId) REFERENCES Driver(DriverId)
);

CREATE TABLE PredictiveAlert (
  AlertId       INT AUTO_INCREMENT PRIMARY KEY,
  VehicleId     INT NOT NULL,
  AlertTypeId   INT NOT NULL,
  GeneratedAt   DATETIME NOT NULL,
  ActionTaken   VARCHAR(20) NOT NULL DEFAULT 'Acknowledged',
  CONSTRAINT FK_PredictiveAlert_Vehicle FOREIGN KEY (VehicleId) REFERENCES Vehicle(VehicleId),
  CONSTRAINT FK_PredictiveAlert_AlertType FOREIGN KEY (AlertTypeId) REFERENCES AlertType(AlertTypeId)
);

CREATE TABLE MaintenanceJob (
  JobId         INT AUTO_INCREMENT PRIMARY KEY,
  VehicleId     INT NOT NULL,
  WorkshopId    INT NOT NULL,
  AlertId       INT NULL,
  OpenedDate    DATETIME NOT NULL,
  ClosedDate    DATETIME NULL,
  DowntimeHours DECIMAL(8,2) NULL,
  TotalCost     DECIMAL(15,2) NULL,
  -- Urgency belongs to the WORK, not the vehicle: the same vehicle can have a
  -- safety-critical repair and a routine service open at once. Deliberately not
  -- the same idea as "overdue", which measures how long a job has been sitting.
  Priority      VARCHAR(10) NOT NULL DEFAULT 'Normal',
  CONSTRAINT CHK_MaintenanceJob_ClosedDate CHECK (ClosedDate IS NULL OR ClosedDate >= OpenedDate),
  CONSTRAINT CHK_MaintenanceJob_DowntimeHours CHECK (DowntimeHours >= 0),
  CONSTRAINT CHK_MaintenanceJob_TotalCost CHECK (TotalCost >= 0),
  CONSTRAINT CHK_MaintenanceJob_Priority CHECK (Priority IN ('Low','Normal','High','Urgent')),
  CONSTRAINT FK_MaintenanceJob_Vehicle FOREIGN KEY (VehicleId) REFERENCES Vehicle(VehicleId),
  CONSTRAINT FK_MaintenanceJob_Workshop FOREIGN KEY (WorkshopId) REFERENCES Workshop(WorkshopId),
  CONSTRAINT FK_MaintenanceJob_PredictiveAlert FOREIGN KEY (AlertId) REFERENCES PredictiveAlert(AlertId) ON DELETE SET NULL
);

CREATE TABLE MaintenanceActivity (
  ActivityId       INT AUTO_INCREMENT PRIMARY KEY,
  JobId            INT NOT NULL,
  ActivityTypeId   INT NOT NULL,
  DiagnosticResult VARCHAR(255) NULL,
  RepeatFault      BOOLEAN NOT NULL DEFAULT FALSE,
  WarrantyClaim    BOOLEAN NOT NULL DEFAULT FALSE,
  CONSTRAINT FK_MaintenanceActivity_MaintenanceJob FOREIGN KEY (JobId) REFERENCES MaintenanceJob(JobId) ON DELETE CASCADE,
  CONSTRAINT FK_MaintenanceActivity_ActivityType FOREIGN KEY (ActivityTypeId) REFERENCES ActivityType(ActivityTypeId)
);

CREATE TABLE ActivityAssignment (
  AssignmentId INT AUTO_INCREMENT PRIMARY KEY,
  ActivityId   INT NOT NULL,
  MechanicId   INT NOT NULL,
  LabourHours  DECIMAL(6,2) NOT NULL,
  CONSTRAINT CHK_ActivityAssignment_LabourHours CHECK (LabourHours > 0),
  CONSTRAINT UQ_ActivityAssignment UNIQUE (ActivityId, MechanicId),
  CONSTRAINT FK_ActivityAssignment_MaintenanceActivity FOREIGN KEY (ActivityId) REFERENCES MaintenanceActivity(ActivityId) ON DELETE CASCADE,
  CONSTRAINT FK_ActivityAssignment_Mechanic FOREIGN KEY (MechanicId) REFERENCES Mechanic(MechanicId)
);

-- ----------------------------------------------------------------------------
-- Secondary indexes
--
-- InnoDB already indexes every primary key and every foreign key column, so
-- these are only the ones that are NOT already covered: composites whose column
-- order matches a multi-column predicate the application actually runs.
-- ----------------------------------------------------------------------------

-- The double-booking check in rules.validate_vehicle_assignment picks one
-- vehicle (equality) and then tests whether a period intersects (range).
-- Equality column first is the correct order for a composite.
CREATE INDEX IX_VehicleAssignment_Vehicle_Period
  ON VehicleAssignment (VehicleId, StartDatetime, EndDatetime);

-- rules.recalculate_month filters SafetyEvent by a timestamp range and then
-- groups by driver. The range leads because both the whole-fleet and the
-- single-driver recalculation always carry it.
CREATE INDEX IX_SafetyEvent_Timestamp_Driver
  ON SafetyEvent (EventTimestamp, DriverId);

-- The Maintenance Jobs page filters open jobs by priority on every render.
CREATE INDEX IX_MaintenanceJob_Priority_Closed
  ON MaintenanceJob (Priority, ClosedDate);

-- ----------------------------------------------------------------------------
-- Derived reporting view
--
-- A view, not a column: whether a service is due changes every day and with
-- every odometer reading, so a stored value would be stale the moment it was
-- written. Due on whichever comes first — distance or time.
-- ----------------------------------------------------------------------------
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
