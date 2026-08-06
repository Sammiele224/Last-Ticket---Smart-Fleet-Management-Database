-- ---------------------------------------------------------------------------
-- Depot
-- ---------------------------------------------------------------------------

INSERT INTO Depot (DepotName, City)
VALUES
  ('Ha Noi Depot', 'Ha Noi'),
  ('Da Nang Depot', 'Da Nang'),
  ('Ho Chi Minh City Depot', 'Ho Chi Minh City'),
  ('Can Tho Depot', 'Can Tho');

-- ---------------------------------------------------------------------------
-- VehicleCategory
-- ---------------------------------------------------------------------------

-- Heavier and colder work harder: a refrigerated body runs its compressor at
-- every stop, and a heavy tractor unit carries the most load per kilometre. An
-- electric van has no oil service, so it goes furthest between visits.
INSERT INTO VehicleCategory (CategoryName, ServiceIntervalKm, ServiceIntervalDays)
VALUES
  ('Delivery Van',          15000, 365),
  ('Refrigerated Truck',    20000, 180),
  ('Electric Van',          25000, 365),
  ('Service Vehicle',       15000, 365),
  ('Heavy Transport Truck', 30000, 180);

-- ---------------------------------------------------------------------------
-- ActivityType
-- ---------------------------------------------------------------------------

INSERT INTO ActivityType (ActivityTypeName)
VALUES
  ('Routine Inspection'),
  ('Preventative Servicing'),
  ('Diagnostic Testing'),
  ('Emergency Repair'),
  ('Component Replacement'),
  ('EV Battery / Electrical Repair'),
  ('Refrigeration System Repair'),
  ('Heavy Vehicle Repair');

-- ---------------------------------------------------------------------------
-- EventType
-- ---------------------------------------------------------------------------

INSERT INTO EventType (EventTypeName)
VALUES
  ('Harsh Braking'),
  ('Rapid Acceleration'),
  ('Excessive Speeding'),
  ('Sharp Cornering'),
  ('Excessive Idling'),
  ('Fatigue Warning'),
  ('Seatbelt Violation'),
  ('Phone Distraction Alert');

-- ---------------------------------------------------------------------------
-- AlertType
-- ---------------------------------------------------------------------------

INSERT INTO AlertType (AlertTypeName)
VALUES
  ('Brake Wear Warning'),
  ('Engine Overheating Risk'),
  ('Battery Degradation'),
  ('Oil Quality Deterioration'),
  ('Transmission Fault Warning'),
  ('Cooling System Anomaly'),
  ('Tyre Pressure Irregularity');

-- ---------------------------------------------------------------------------
-- SeverityLevel
-- ---------------------------------------------------------------------------

INSERT INTO SeverityLevel (SeverityName)
VALUES
  ('Low'),
  ('Medium'),
  ('High'),
  ('Critical');

-- ---------------------------------------------------------------------------
-- Certification
-- ---------------------------------------------------------------------------

INSERT INTO Certification (CertificationName, Description)
VALUES
  ('Standard Licence',
   'Certification held by drivers for standard vehicle operation'),

  ('EV Certification',
   'Certification for operating electric vehicles'),

  ('Heavy Vehicle Licence',
   'Certification for operating heavy vehicles'),

  ('Refrigerated Transport Certification',
   'Certification for operating refrigerated transport vehicles'),

  ('Hazardous Goods Certification',
   'Certification for handling or transporting hazardous goods'),

  ('Standard Vehicle Mechanic Licence',
   'Certification required for routine and general vehicle maintenance activities'),

  ('EV Technician Certification',
   'Certification required for EV battery and electrical repair'),

  ('Refrigeration Systems Certification',
   'Certification required for refrigeration system repair'),

  ('Heavy Vehicle Mechanic Licence',
   'Certification required for heavy vehicle repair');

-- ---------------------------------------------------------------------------
-- Core entities
-- ---------------------------------------------------------------------------

INSERT INTO Vehicle (RegistrationNumber, VIN, CategoryId, Manufacturer, Model, ManufactureYear, Odometer, Status, DepotId) VALUES
  ('29A-12345', 'VIN0000000000001', 1, 'Hino',    '500 Series', 2021,  84000, 'Available',   1), -- 1
  ('43C-67890', 'VIN0000000000002', 2, 'Ford',    'Transit',    2022,  41000, 'In Use',      2), -- 2
  ('51D-11223', 'VIN0000000000003', 3, 'Isuzu',   'F-Series',   2020, 120500, 'Maintenance', 3), -- 3
  ('29A-99887', 'VIN0000000000004', 1, 'Hyundai', 'HD210',      2023,  15000, 'Available',   1), -- 4
  ('16C-33445', 'VIN0000000000005', 2, 'Toyota',  'HiAce',      2021,  67000, 'Available',   4), -- 5
  ('51D-55667', 'VIN0000000000006', 3, 'Isuzu',   'QKR',        2022,  33000, 'In Use',      3), -- 6
  ('43C-77889', 'VIN0000000000007', 4, 'Thaco',   'ContainerX', 2019, 210000, 'Maintenance', 2), -- 7
  ('29A-44556', 'VIN0000000000008', 1, 'Hino',    '300 Series', 2023,   9000, 'Available',   1); -- 8

INSERT INTO Workshop (DepotId, WorkshopName) VALUES
  (1, 'Hanoi Main Workshop'),   -- 1
  (2, 'Da Nang Workshop'),      -- 2
  (3, 'HCMC Service Center'),   -- 3
  (4, 'Can Tho Workshop');    -- 4

INSERT INTO Driver (DriverCode, FullName, PhoneNumber, Email, EmergencyContactName, EmergencyContactPhone, EmploymentStatus, OperationalStatus, DepotId) VALUES
  ('DRV001', 'Nguyen Van An',   '0901234567', 'an.nguyen@example.com',   'Nguyen Thi Lan', '0911111111', 'Active', 'Eligible',  1), -- 1
  ('DRV002', 'Tran Thi Binh',   '0902345678', 'binh.tran@example.com',   'Tran Van Hung',  '0912222222', 'Active', 'Eligible',  2), -- 2
  ('DRV003', 'Le Van Cuong',    '0903456789', 'cuong.le@example.com',    'Le Thi Mai',     '0913333333', 'Active', 'Suspended', 3), -- 3
  ('DRV004', 'Pham Thi Dung',   '0904567890', 'dung.pham@example.com',   'Pham Van Tho',   '0914444444', 'Active', 'Eligible',  1), -- 4
  ('DRV005', 'Hoang Van Em',    '0905678901', 'em.hoang@example.com',    'Hoang Thi Nga',  '0915555555', 'Active', 'Eligible',  4), -- 5
  ('DRV006', 'Vo Thi Phuong',   '0906789012', 'phuong.vo@example.com',   'Vo Van Loc',     '0916666666', 'Active', 'Eligible',  3); -- 6

INSERT INTO Mechanic (WorkshopId, MechanicCode, FullName, EmploymentStatus) VALUES
  (1, 'MEC001', 'Pham Van Dung',  'Active'), -- 1  (Hanoi)
  (3, 'MEC002', 'Hoang Thi Em',   'Active'), -- 2  (HCMC)
  (1, 'MEC003', 'Tran Van Phuc',  'Active'), -- 3  (Hanoi)
  (2, 'MEC004', 'Le Thi Hoa',     'Active'), -- 4  (Da Nang)
  (4, 'MEC005', 'Nguyen Van Khoa','Active'); -- 5  (Can tho)

-- ---------------------------------------------------------------------------
-- Roles & users (RBAC). PasswordHash values are real bcrypt hashes (cost 12).
-- One login per role, so every branch of the policy can be exercised.
-- Dev credentials (CHANGE before any non-local deployment):
--   admin         / admin123      Admin            (global)
--   auditor1      / auditor123    Auditor          (global, read-only)
--   hn_manager    / depot123      Depot Manager    (Ha Noi Depot)
--   hcmc_workshop / workshop123   Workshop Manager (HCMC Service Center)
--   safety1       / safety123     Safety Officer   (unscoped)
--   jdriver       / driver123     Driver           (linked to driver DRV001)
--   jmechanic     / mechanic123   Mechanic         (linked to mechanic MEC001)
-- ---------------------------------------------------------------------------

INSERT INTO Role (RoleName, Description) VALUES
  ('Admin',           'Global access. Manages everything.'),
  ('Driver',          'Scoped to own DriverId: own profile, certifications, assignments, safety events, scores, training.'),
  ('Mechanic',        'Scoped to own MechanicId: own profile, certifications, assigned maintenance activities/jobs.'),
  ('Depot Manager',   'Scoped to a DepotId: that depot''s vehicles, drivers, safety events, assignments.'),
  ('Workshop Manager','Scoped to a WorkshopId: that workshop''s mechanics, maintenance jobs and activities.'),
  ('Safety Officer',  'Safety subsystem: safety events, incident reviews, training sessions, driver safety scores.'),
  ('Auditor',         'Global read-only access for compliance and reporting.');

INSERT INTO `User` (Username, Email, PasswordHash, RoleId, DriverId, MechanicId, DepotId, WorkshopId) VALUES
  ('admin', 'admin@example.com',
     '$2b$12$O8yZN1kKYHVvpxj.TufENeZpQ4SqoTsFvh89Wv1HDsLacR8miWLMu',
     (SELECT RoleId FROM Role WHERE RoleName = 'Admin'),
     NULL, NULL, NULL, NULL),
  ('jdriver', 'driver.jdriver@example.com',
     '$2b$12$PXr9C2/0p5xzheP3BN4FkOizvdB38QwoReIUfCTQWj/XEyI.K8M8S',
     (SELECT RoleId FROM Role WHERE RoleName = 'Driver'),
     (SELECT DriverId FROM Driver WHERE DriverCode = 'DRV001'), NULL, NULL, NULL),
  ('jmechanic', 'mechanic.jmechanic@example.com',
     '$2b$12$MSaGk2L.IMjf6TtpttitxeRIN5wFuxNvtJIS4XRTVddz1fpUjR.1m',
     (SELECT RoleId FROM Role WHERE RoleName = 'Mechanic'),
     NULL, (SELECT MechanicId FROM Mechanic WHERE MechanicCode = 'MEC001'), NULL, NULL),
  ('hn_manager', 'depot.hanoi@example.com',
     '$2b$12$M2rMsy1Oku85RVnfxzRqUuNruNIta.TuccqNIpUNcmVPnABQStlHe',
     (SELECT RoleId FROM Role WHERE RoleName = 'Depot Manager'),
     NULL, NULL, (SELECT DepotId FROM Depot WHERE DepotName = 'Ha Noi Depot'), NULL),
  ('hcmc_workshop', 'workshop.hcmc@example.com',
     '$2b$12$GGQozPDkFEmGJpG713jnWOZPMCRCJqyfQ2/x00Lv4gkc.e6wTIBDu',
     (SELECT RoleId FROM Role WHERE RoleName = 'Workshop Manager'),
     NULL, NULL, NULL, (SELECT WorkshopId FROM Workshop WHERE WorkshopName = 'HCMC Service Center')),
  ('safety1', 'safety@example.com',
     '$2b$12$HSg87ez4C1EkV25cAlilUuwly18OWKNUqgSri5lVC2Tha8PQyERvS',
     (SELECT RoleId FROM Role WHERE RoleName = 'Safety Officer'),
     NULL, NULL, NULL, NULL),
  ('auditor1', 'auditor@example.com',
     '$2b$12$3si5chJJCeFrD.YJfc1kAemDTVh0POECBnRYQ2uyBaSq/lCduRFj2',
     (SELECT RoleId FROM Role WHERE RoleName = 'Auditor'),
     NULL, NULL, NULL, NULL);

-- ---------------------------------------------------------------------------
-- Assignment history (depot placements)
-- ---------------------------------------------------------------------------

INSERT INTO DriverDepotHistory (DriverId, DepotId, StartDate, EndDate) VALUES
  (1, 1, '2022-01-01', NULL),
  (2, 2, '2021-06-01', NULL),
  (3, 1, '2020-09-01', '2023-12-31'),   -- transferred...
  (3, 3, '2024-01-01', NULL),           -- ...to HCMC
  (4, 1, '2023-04-01', NULL),
  (5, 4, '2022-07-01', NULL),
  (6, 3, '2021-12-01', NULL);

INSERT INTO VehicleDepotHistory (VehicleId, DepotId, StartDate, EndDate) VALUES
  (1, 1, '2021-05-01', NULL),
  (3, 2, '2020-03-01', '2023-06-30'),   -- moved...
  (3, 3, '2023-07-01', NULL),           -- ...to HCMC
  (7, 2, '2019-02-01', NULL);

-- ---------------------------------------------------------------------------
-- Certifications
-- ---------------------------------------------------------------------------

-- Same stale-renumbering issue as MechanicCertification below: CertificationId
-- 7 is now "EV Technician Certification", a MECHANIC-side cert (see
-- ActivityCertificationRequirement) — a driver can't hold it. Replaced with 5
-- (Hazardous Goods Certification), a real driver licence driver 1 didn't
-- already have.
INSERT INTO DriverCertification (DriverId, CertificationId, IssueDate, ExpiryDate) VALUES
  (1, 1, '2022-01-10', '2027-01-10'),
  (1, 2, '2023-03-01', '2028-03-01'),
  (1, 5, '2024-05-01', '2026-05-01'),   -- expired
  (2, 1, '2021-06-15', '2026-06-15'),   -- expired
  (2, 4, '2023-02-01', '2027-02-01'),
  (3, 1, '2020-09-01', '2025-09-01'),   -- expired
  (3, 3, '2022-11-01', '2025-11-01'),   -- expired
  (4, 1, '2023-04-01', '2028-04-01'),
  (4, 2, '2024-01-01', '2029-01-01'),
  (5, 1, '2022-07-01', '2027-07-01'),
  (6, 1, '2021-12-01', '2026-12-01'),
  (6, 4, '2023-08-01', '2027-08-01');

-- CertificationId 5 is "Hazardous Goods Certification" — a DRIVER licence
-- (see VehicleCategoryRequirement below), never required by
-- ActivityCertificationRequirement. A mechanic "holding" it is stale data left
-- over from before Certification was renumbered (5 used to be a mechanic cert,
-- "Brake Systems"); replaced with real mechanic-side certs (6-9) so every
-- mechanic here actually qualifies for at least one ActivityType.
INSERT INTO MechanicCertification (MechanicId, CertificationId, IssueDate, ExpiryDate) VALUES
  (1, 9, '2021-01-01', '2026-01-01'),   -- expired (Heavy Vehicle Mechanic Licence)
  (1, 6, '2022-01-01', '2027-01-01'),   -- Standard Vehicle Mechanic Licence
  (2, 6, '2020-05-01', '2025-05-01'),   -- expired (Standard Vehicle Mechanic Licence)
  (3, 8, '2023-01-01', '2028-01-01'),   -- Refrigeration Systems Certification
  (4, 7, '2024-01-01', '2026-01-01'),   -- expired (EV Technician Certification)
  (5, 6, '2023-06-01', '2028-06-01');   -- Standard Vehicle Mechanic Licence

-- ---------------------------------------------------------------------------
-- Vehicle Category Requirement
-- ---------------------------------------------------------------------------

INSERT INTO VehicleCategoryRequirement
  (CategoryId, CertificationId)
SELECT
  vc.CategoryId,
  c.CertificationId
FROM VehicleCategory vc
JOIN Certification c
WHERE
  (vc.CategoryName = 'Delivery Van'
   AND c.CertificationName = 'Standard Licence')

OR (vc.CategoryName = 'Refrigerated Truck'
    AND c.CertificationName = 'Standard Licence')

OR (vc.CategoryName = 'Refrigerated Truck'
    AND c.CertificationName = 'Heavy Vehicle Licence')

OR (vc.CategoryName = 'Refrigerated Truck'
    AND c.CertificationName = 'Refrigerated Transport Certification')

OR (vc.CategoryName = 'Electric Van'
    AND c.CertificationName = 'Standard Licence')

OR (vc.CategoryName = 'Electric Van'
    AND c.CertificationName = 'EV Certification')

OR (vc.CategoryName = 'Service Vehicle'
    AND c.CertificationName = 'Standard Licence')

OR (vc.CategoryName = 'Heavy Transport Truck'
    AND c.CertificationName = 'Heavy Vehicle Licence')

OR (vc.CategoryName = 'Heavy Transport Truck'
    AND c.CertificationName = 'Hazardous Goods Certification');

-- ---------------------------------------------------------------------------
-- Activity Certification Requirement
-- ---------------------------------------------------------------------------

INSERT INTO ActivityCertificationRequirement
  (ActivityTypeId, CertificationId)
SELECT
  a.ActivityTypeId,
  c.CertificationId
FROM ActivityType a
JOIN Certification c
WHERE
  (a.ActivityTypeName = 'Routine Inspection'
   AND c.CertificationName = 'Standard Vehicle Mechanic Licence')

OR (a.ActivityTypeName = 'Preventative Servicing'
    AND c.CertificationName = 'Standard Vehicle Mechanic Licence')

OR (a.ActivityTypeName = 'Diagnostic Testing'
    AND c.CertificationName = 'Standard Vehicle Mechanic Licence')

OR (a.ActivityTypeName = 'Emergency Repair'
    AND c.CertificationName = 'Standard Vehicle Mechanic Licence')

OR (a.ActivityTypeName = 'Component Replacement'
    AND c.CertificationName = 'Standard Vehicle Mechanic Licence')

OR (a.ActivityTypeName = 'EV Battery / Electrical Repair'
    AND c.CertificationName = 'EV Technician Certification')

OR (a.ActivityTypeName = 'Refrigeration System Repair'
    AND c.CertificationName = 'Refrigeration Systems Certification')

OR (a.ActivityTypeName = 'Heavy Vehicle Repair'
    AND c.CertificationName = 'Heavy Vehicle Mechanic Licence');

-- ---------------------------------------------------------------------------
-- Safety scoring rules
-- ---------------------------------------------------------------------------

-- Transcribed from the brief's Event Penalties table (page 7). The condition
-- text is the exact wording, because rules._additional_condition_met matches on
-- it — free text cannot be evaluated generically, so the string IS the link
-- between the data and the code that applies it.
--
-- Each condition is a fact about the driver's MONTH, not about the severity row
-- it sits beside: "more than 3 speeding events" counts speeding of any severity.
INSERT INTO SafetyEventPenaltyRule (SeverityId, PointsDeducted, ConditionDescription, AdditionalDeductionPoints, EffectiveFrom, EffectiveTo) VALUES
  (1,  2.00, 'More than 3 speeding events in a month',  10.00, '2024-01-01', NULL), -- 1 Low
  (2,  5.00, 'More than 2 fatigue warnings in a month', 15.00, '2024-01-01', NULL), -- 2 Medium
  (3, 10.00, 'Any critical event',                      10.00, '2024-01-01', NULL), -- 3 High
  (4, 20.00, NULL,                                       NULL, '2024-01-01', NULL); -- 4 Critical

-- ---------------------------------------------------------------------------
-- Safety events & reviews
-- ---------------------------------------------------------------------------

-- EventTypeId: 1 Harsh Braking · 2 Rapid Acceleration · 3 Excessive Speeding
--              4 Sharp Cornering · 5 Excessive Idling · 6 Fatigue Warning
--              7 Seatbelt Violation · 8 Phone Distraction Alert
-- SeverityId:  1 Low · 2 Medium · 3 High · 4 Critical
INSERT INTO SafetyEvent (VehicleId, DriverId, DepotId, EventTypeId, SeverityId, EventTimestamp, Odometer) VALUES
  (1, 1, 1, 1, 1, '2026-05-10 10:15:00',  84010), -- 1 D1 harsh braking (low)
  (1, 1, 1, 2, 2, '2026-05-15 14:20:00',  84200), -- 2 D1 rapid acceleration (medium)
  (2, 2, 2, 2, 2, '2026-06-01 09:00:00',  41200), -- 3 D2 rapid acceleration (medium)
  (3, 3, 3, 5, 4, '2026-03-20 16:45:00', 120000), -- 4 D3 excessive idling (CRITICAL)
  (6, 6, 3, 1, 1, '2026-06-10 08:30:00',  32800), -- 5 D6 harsh braking (low)
  (4, 4, 1, 3, 2, '2026-06-18 11:00:00',  14800), -- 6 D4 excessive speeding (medium)
  (1, 1, 1, 4, 1, '2026-06-25 13:10:00',  84500), -- 7 D1 sharp cornering (low)
  (3, 3, 3, 2, 3, '2026-02-11 17:30:00', 119000); -- 8 D3 rapid acceleration (high)

INSERT INTO IncidentReview (SafetyEventId, ReviewDate, Reviewer, Comments, Recommendation, ReviewStatus) VALUES
  (4, '2026-03-22', 'Safety Officer Tran', 'Collision at intersection; vehicle damage moderate.', 'Mandatory retraining and suspension review.', 'Completed'), -- 1
  (8, '2026-02-13', 'Safety Officer Tran', 'Repeated speeding on highway.',                        'Formal warning plus refresher training.',    'Completed'), -- 2
  (3, '2026-06-03', 'Safety Officer Le',   'Speeding 15km/h over limit.',                          'Monitor for 60 days.',                        'Pending');   -- 3

INSERT INTO TrainingSession (DriverId, RelatedReviewId, SessionType, Reason, ScheduledDate, CompletedDate, SessionStatus) VALUES
  (3, 1, 'Remedial',   'Post-collision retraining',   '2026-04-01', '2026-04-05', 'Completed'),
  (3, 2, 'Remedial',   'Repeated speeding',           '2026-03-01', '2026-03-03', 'Completed'),
  (2, 3, 'Refresher',  'Speeding monitoring',         '2026-07-01', NULL,         'Scheduled'),
  (1, NULL, 'Onboarding','Annual safety refresher',   '2026-08-01', NULL,         'Scheduled');

-- ---------------------------------------------------------------------------
-- Driver safety scores (monthly) + breakdown
-- Score IDs (AUTO_INCREMENT): 1..5 in insert order below.
-- ---------------------------------------------------------------------------

INSERT INTO DriverSafetyScore (DriverId, ScoreYear, ScoreMonth, Score) VALUES
  (1, 2026, 5, 93.00),  -- 1
  (1, 2026, 6, 98.00),  -- 2
  (3, 2026, 3, 70.00),  -- 3
  (3, 2026, 2, 90.00),  -- 4
  (2, 2026, 6, 95.00);  -- 5

-- These reproduce exactly what rules.recalculate_month computes, so a fresh
-- database and a recalculated one agree — audit query Q63 checks that each
-- score equals 100 minus the sum of its own breakdown.
--
-- Score 3 is the one worth reading: the driver's single Critical event costs 20
-- on the Critical rule, and separately satisfies the HIGH rule's condition
-- ("Any critical event") for a further 10 — even though the driver had no High
-- events that month, which is why that row carries an EventCount of 0.
INSERT INTO DriverSafetyScoreDetail (ScoreId, SeverityId, RuleId, EventCount, BasePointsDeducted, AdditionalConditionTriggered, AdditionalPointsDeducted) VALUES
  (1, 1, 1, 1,  2.00, FALSE,  0.00),  -- D1 May: 1 low                     -> 93
  (1, 2, 2, 1,  5.00, FALSE,  0.00),  -- D1 May: 1 medium
  (2, 1, 1, 1,  2.00, FALSE,  0.00),  -- D1 Jun: 1 low                     -> 98
  (3, 3, 3, 0,  0.00, TRUE,  10.00),  -- D3 Mar: no High events, but a critical occurred
  (3, 4, 4, 1, 20.00, FALSE,  0.00),  -- D3 Mar: 1 critical                -> 70
  (4, 3, 3, 1, 10.00, FALSE,  0.00),  -- D3 Feb: 1 high, no critical       -> 90
  (5, 2, 2, 1,  5.00, FALSE,  0.00);  -- D2 Jun: 1 medium                  -> 95

-- ---------------------------------------------------------------------------
-- Vehicle assignments (driver <-> vehicle over time)
-- ---------------------------------------------------------------------------

-- EndDatetime is NOT NULL (schema requires every assignment to say when the
-- vehicle comes back — an open-ended booking would occupy it forever). The
-- last two rows are long-running placements, still active today: "active"
-- means the window straddles now, never a missing end date.
INSERT INTO VehicleAssignment (VehicleId, DriverId, StartDatetime, EndDatetime) VALUES
  (1, 1, '2025-01-05 09:00:00', '2025-01-05 18:00:00'),
  (4, 4, '2025-11-10 08:00:00', '2025-11-10 17:00:00'),
  (6, 6, '2026-07-21 06:00:00', '2026-07-21 15:00:00'),
  (1, 1, '2026-07-20 08:00:00', '2026-12-31 17:00:00'),  -- ongoing
  (2, 2, '2026-07-22 07:30:00', '2026-12-31 17:00:00');  -- ongoing

-- ---------------------------------------------------------------------------
-- Predictive alerts, maintenance jobs, activities & assignments
-- Alert IDs 1..5, Job IDs 1..4, Activity IDs 1..6 (AUTO_INCREMENT order below).
-- ---------------------------------------------------------------------------

INSERT INTO PredictiveAlert (VehicleId, AlertTypeId, GeneratedAt, ActionTaken) VALUES
  (3, 3, '2026-03-01 08:00:00', 'Job Created'),   -- 1 brake wear
  (7, 1, '2026-05-20 12:00:00', 'Job Created'),   -- 2 engine overheat
  (1, 4, '2026-07-01 09:00:00', 'Acknowledged'),  -- 3 tyre pressure
  (6, 2, '2026-06-15 07:00:00', 'Acknowledged'),  -- 4 low battery
  (3, 5, '2026-07-10 10:00:00', 'Job Created');   -- 5 oil pressure

INSERT INTO MaintenanceJob (VehicleId, WorkshopId, AlertId, OpenedDate, ClosedDate, DowntimeHours, TotalCost) VALUES
  (3, 3, 1, '2026-03-02 08:00:00', '2026-03-04 16:00:00', 20.00,  4500000.00), -- 1
  (7, 2, 2, '2026-05-21 09:00:00', '2026-05-25 17:00:00', 40.00, 12000000.00), -- 2
  (3, 3, 5, '2026-07-11 08:00:00', NULL,                   NULL,        NULL),  -- 3 open
  (1, 1, NULL,'2026-07-02 10:00:00','2026-07-02 14:00:00',  4.00,   800000.00); -- 4

INSERT INTO MaintenanceActivity (JobId, ActivityTypeId, DiagnosticResult, RepeatFault, WarrantyClaim) VALUES
  (1, 3, 'Worn brake pads replaced',                 FALSE, FALSE), -- 1
  (1, 1, 'General safety inspection passed',          FALSE, FALSE), -- 2
  (2, 5, 'Overheating traced to coolant leak',        FALSE, TRUE),  -- 3
  (2, 6, 'Cooling fan sensor replaced',               FALSE, FALSE), -- 4
  (3, 5, 'Low oil pressure under investigation',      TRUE,  FALSE), -- 5
  (4, 4, 'Front tyres replaced',                      FALSE, FALSE); -- 6

INSERT INTO ActivityAssignment (ActivityId, MechanicId, LabourHours) VALUES
  (1, 2, 3.50),   -- HCMC mechanic on brake repair
  (2, 2, 1.00),
  (3, 4, 5.00),   -- Da Nang mechanic on engine diagnostics
  (4, 4, 2.00),
  (5, 2, 4.00),
  (6, 1, 2.00),   -- Hanoi mechanics on tyre replacement
  (6, 3, 1.50);

