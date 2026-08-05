"""Generate db/init/03_bulk_data.sql — extends 02_seed.sql to 500 rows per main table.

Deterministic (fixed RNG seed) so re-running produces an identical file.
Primary keys are written explicitly rather than left to AUTO_INCREMENT, so every
foreign key in this file resolves to a known row no matter what the counters are
doing when it is loaded.
"""
import random
from datetime import date, datetime, timedelta

R = random.Random(20260805)
TODAY = date(2026, 8, 5)
OUT = []

# Row counts already inserted by 02_seed.sql -> new PKs start at seed + 1.
SEED = {
    "Depot": 4, "Workshop": 4, "Vehicle": 8, "Driver": 6, "Mechanic": 5, "User": 7,
    "DriverDepotHistory": 7, "VehicleDepotHistory": 4, "DriverCertification": 12,
    "MechanicCertification": 6, "SafetyEvent": 8, "IncidentReview": 3,
    "TrainingSession": 4, "DriverSafetyScore": 5, "DriverSafetyScoreDetail": 6,
    "VehicleAssignment": 5, "PredictiveAlert": 5, "MaintenanceJob": 4,
    "MaintenanceActivity": 6, "ActivityAssignment": 7,
}
TARGET_MAIN = 500
N_DEPOT = 20  # Workshop has UQ(DepotId): one workshop per depot, so both scale together.


def q(v):
    if v is None:
        return "NULL"
    if isinstance(v, bool):
        return "TRUE" if v else "FALSE"
    if isinstance(v, (int, float)):
        return str(v)
    if isinstance(v, datetime):
        return "'" + v.strftime("%Y-%m-%d %H:%M:%S") + "'"
    if isinstance(v, date):
        return "'" + v.isoformat() + "'"
    return "'" + str(v).replace("\\", "\\\\").replace("'", "''") + "'"


def emit(table, cols, rows, note=""):
    if not rows:
        return
    OUT.append(f"\n-- {table}: +{len(rows)} rows -> {TARGET_MAIN if table not in ('Depot','Workshop') else N_DEPOT} total"
               + (f"  ({note})" if note else ""))
    collist = ", ".join(f"`{c}`" for c in cols)
    for i in range(0, len(rows), 50):          # chunked: keeps statements under max_allowed_packet
        chunk = rows[i:i + 50]
        OUT.append(f"INSERT INTO `{table}` ({collist}) VALUES")
        OUT.append(",\n".join("  (" + ", ".join(q(v) for v in r) + ")" for r in chunk) + ";")


def dt(d, h=None, m=None):
    return datetime(d.year, d.month, d.day,
                    R.randrange(6, 20) if h is None else h,
                    R.choice([0, 15, 30, 45]) if m is None else m)


def days_ago(lo, hi):
    return TODAY - timedelta(days=R.randrange(lo, hi))


# --------------------------------------------------------------------------
# Reference data: depots + workshops (1:1 via UQ_Workshop_DepotId)
# --------------------------------------------------------------------------
CITIES = ["Can Tho", "Nha Trang", "Hue", "Vung Tau", "Bien Hoa", "Quy Nhon",
          "Buon Ma Thuot", "Thai Nguyen", "Nam Dinh", "Vinh", "Ha Long",
          "Rach Gia", "Long Xuyen", "Thanh Hoa", "Pleiku", "Phan Thiet"]

depot_rows, workshop_rows = [], []
for n, city in enumerate(CITIES):
    did = SEED["Depot"] + 1 + n
    depot_rows.append((did, f"{city} Depot", city))
    workshop_rows.append((did, did, f"{city} Workshop"))
emit("Depot", ["DepotId", "DepotName", "City"], depot_rows)
emit("Workshop", ["WorkshopId", "DepotId", "WorkshopName"], workshop_rows,
     "WorkshopId mirrors DepotId — UQ_Workshop_DepotId forces 1:1")

DEPOTS = list(range(1, N_DEPOT + 1))
WORKSHOPS = list(range(1, N_DEPOT + 1))   # WorkshopId == DepotId by construction

# --------------------------------------------------------------------------
# Vehicles
# --------------------------------------------------------------------------
PLATE_PREFIX = ["29A", "30E", "43C", "51D", "16C", "36B", "75A", "92C", "65B", "88F"]
MAKES = [("Hino", ["300 Series", "500 Series", "700 Series"]),
         ("Isuzu", ["F-Series", "QKR", "NQR", "FVR"]),
         ("Hyundai", ["HD210", "HD320", "Mighty EX8"]),
         ("Ford", ["Transit", "Cargo 1833"]),
         ("Toyota", ["HiAce", "Dyna"]),
         ("Thaco", ["ContainerX", "Ollin 700", "Auman C160"]),
         ("Mercedes-Benz", ["Actros", "Sprinter"])]
V_STATUS = ["Available"] * 60 + ["In Use"] * 30 + ["Maintenance"] * 10

vehicle_depot, vehicle_rows = {}, []
for n in range(TARGET_MAIN - SEED["Vehicle"]):
    vid = SEED["Vehicle"] + 1 + n
    make, models = R.choice(MAKES)
    depot = R.choice(DEPOTS)
    vehicle_depot[vid] = depot
    vehicle_rows.append((
        vid, f"{PLATE_PREFIX[n % len(PLATE_PREFIX)]}-{10000 + n}", f"VIN{vid:013d}",
        R.randint(1, 4), make, R.choice(models), R.randint(2014, 2025),
        R.randrange(500, 400_000), R.choice(V_STATUS), depot,
    ))
for vid in range(1, SEED["Vehicle"] + 1):      # seed vehicles, for FK realism below
    vehicle_depot[vid] = [1, 2, 3, 1, 4, 3, 2, 1][vid - 1]
emit("Vehicle", ["VehicleId", "RegistrationNumber", "VIN", "CategoryId", "Manufacturer",
                 "Model", "ManufactureYear", "Odometer", "Status", "DepotId"], vehicle_rows)

# --------------------------------------------------------------------------
# Drivers
# --------------------------------------------------------------------------
SURNAME = ["Nguyen", "Tran", "Le", "Pham", "Hoang", "Phan", "Vu", "Vo", "Dang",
           "Bui", "Do", "Ho", "Ngo", "Duong", "Ly", "Dinh", "Truong", "Mai"]
MID_M = ["Van", "Huu", "Duc", "Minh", "Quang", "Thanh", "Cong", "Xuan", "Ngoc"]
MID_F = ["Thi", "Ngoc", "Kim", "Thu", "Mai", "Hong", "Lan"]
GIVEN_M = ["An", "Binh", "Cuong", "Dung", "Em", "Phuc", "Hung", "Khoa", "Long",
           "Minh", "Nam", "Phong", "Quan", "Son", "Tuan", "Vinh", "Bao", "Chien"]
GIVEN_F = ["Anh", "Bich", "Chi", "Dung", "Giang", "Ha", "Hoa", "Huong", "Lan",
           "Linh", "Mai", "Nga", "Nhung", "Phuong", "Quyen", "Thao", "Trang", "Yen"]


def person():
    if R.random() < 0.62:
        return f"{R.choice(SURNAME)} {R.choice(MID_M)} {R.choice(GIVEN_M)}"
    return f"{R.choice(SURNAME)} {R.choice(MID_F)} {R.choice(GIVEN_F)}"


driver_depot, driver_rows = {}, []
for n in range(TARGET_MAIN - SEED["Driver"]):
    did = SEED["Driver"] + 1 + n
    name = person()
    depot = R.choice(DEPOTS)
    driver_depot[did] = depot
    slug = name.lower().replace(" ", ".")
    driver_rows.append((
        did, f"DRV{did:03d}", name, f"09{R.randrange(10_000_000, 99_999_999)}",
        f"{slug}.{did}@example.com", person(), f"09{R.randrange(10_000_000, 99_999_999)}",
        "Active" if R.random() < 0.93 else "Inactive",
        "Eligible" if R.random() < 0.90 else "Suspended", depot,
    ))
for did in range(1, SEED["Driver"] + 1):
    driver_depot[did] = [1, 2, 3, 1, 4, 3][did - 1]
emit("Driver", ["DriverId", "DriverCode", "FullName", "PhoneNumber", "Email",
                "EmergencyContactName", "EmergencyContactPhone", "EmploymentStatus",
                "OperationalStatus", "DepotId"], driver_rows)

# --------------------------------------------------------------------------
# Mechanics
# --------------------------------------------------------------------------
mech_by_workshop = {w: [] for w in WORKSHOPS}
for mid, w in zip(range(1, SEED["Mechanic"] + 1), [1, 3, 1, 2, 4]):
    mech_by_workshop[w].append(mid)

mechanic_rows = []
for n in range(TARGET_MAIN - SEED["Mechanic"]):
    mid = SEED["Mechanic"] + 1 + n
    w = R.choice(WORKSHOPS)
    mech_by_workshop[w].append(mid)
    mechanic_rows.append((mid, w, f"MEC{mid:03d}", person(),
                          "Active" if R.random() < 0.95 else "Inactive"))
emit("Mechanic", ["MechanicId", "WorkshopId", "MechanicCode", "FullName",
                  "EmploymentStatus"], mechanic_rows)

# --------------------------------------------------------------------------
# Users. Every bulk login shares one bcrypt hash (the dev 'driver123' password);
# these rows exist to exercise RBAC at volume, not to be real accounts.
# --------------------------------------------------------------------------
PW = "$2b$12$PXr9C2/0p5xzheP3BN4FkOizvdB38QwoReIUfCTQWj/XEyI.K8M8S"
ROLE = {"Admin": 1, "Driver": 2, "Mechanic": 3, "Depot Manager": 4,
        "Workshop Manager": 5, "Safety Officer": 6, "Auditor": 7}
plan = (["Driver"] * 300 + ["Mechanic"] * 130 + ["Depot Manager"] * 20 +
        ["Workshop Manager"] * 20 + ["Safety Officer"] * 12 + ["Auditor"] * 8 +
        ["Admin"] * 3)
assert len(plan) == TARGET_MAIN - SEED["User"], len(plan)

free_drivers = list(range(SEED["Driver"] + 1, TARGET_MAIN + 1))
free_mechs = list(range(SEED["Mechanic"] + 1, TARGET_MAIN + 1))
R.shuffle(free_drivers); R.shuffle(free_mechs)
user_rows = []
for n, role in enumerate(plan):
    uid = SEED["User"] + 1 + n
    drv = mech = dep = wsh = None
    if role == "Driver":
        drv = free_drivers.pop()
    elif role == "Mechanic":
        mech = free_mechs.pop()
    elif role == "Depot Manager":
        dep = DEPOTS[n % N_DEPOT]
    elif role == "Workshop Manager":
        wsh = WORKSHOPS[n % N_DEPOT]
    uname = f"{role.split()[0].lower()}_u{uid}"
    user_rows.append((uid, uname, f"{uname}@example.com", PW, ROLE[role],
                      drv, mech, dep, wsh, R.random() < 0.94,
                      dt(days_ago(1, 120)) if R.random() < 0.8 else None))
emit("User", ["UserId", "Username", "Email", "PasswordHash", "RoleId", "DriverId",
              "MechanicId", "DepotId", "WorkshopId", "IsActive", "LastLoginAt"],
     user_rows, "one bcrypt hash shared across all bulk logins")

# --------------------------------------------------------------------------
# Depot history. The open row (EndDate IS NULL) always agrees with the parent's
# DepotId — that consistency is what the normalisation review measures.
# --------------------------------------------------------------------------
ddh = []
for n in range(TARGET_MAIN - SEED["DriverDepotHistory"]):
    hid = SEED["DriverDepotHistory"] + 1 + n
    drv = SEED["Driver"] + 1 + n
    ddh.append((hid, drv, driver_depot[drv], days_ago(200, 1600), None))
emit("DriverDepotHistory", ["HistoryId", "DriverId", "DepotId", "StartDate", "EndDate"], ddh)

vdh, hid = [], SEED["VehicleDepotHistory"]
transfers = [SEED["Vehicle"] + 1 + i for i in (5, 40, 120, 300)]
for veh in transfers:                                   # closed rows: an earlier depot
    hid += 1
    start = days_ago(1400, 1800)
    vdh.append((hid, veh, R.choice([d for d in DEPOTS if d != vehicle_depot[veh]]),
                start, start + timedelta(days=R.randrange(200, 700))))
for n in range(TARGET_MAIN - SEED["Vehicle"]):          # current row for every bulk vehicle
    hid += 1
    veh = SEED["Vehicle"] + 1 + n
    vdh.append((hid, veh, vehicle_depot[veh], days_ago(150, 1300), None))
emit("VehicleDepotHistory", ["HistoryId", "VehicleId", "DepotId", "StartDate", "EndDate"], vdh)

# --------------------------------------------------------------------------
# Certifications
# --------------------------------------------------------------------------
dc = []
for n in range(TARGET_MAIN - SEED["DriverCertification"]):
    cid = SEED["DriverCertification"] + 1 + n
    drv = SEED["Driver"] + 1 + n
    issue = days_ago(400, 2200)
    dc.append((cid, drv, R.choice([1, 1, 1, 2, 2, 3, 4, 7]), issue,
               issue + timedelta(days=R.choice([730, 1095, 1460, 1825]))))
emit("DriverCertification", ["DriverCertId", "DriverId", "CertificationId",
                            "IssueDate", "ExpiryDate"], dc)

mc = []
for n in range(TARGET_MAIN - SEED["MechanicCertification"]):
    cid = SEED["MechanicCertification"] + 1 + n
    mech = SEED["Mechanic"] + 1 + n
    issue = days_ago(300, 2000)
    mc.append((cid, mech, R.choice([5, 5, 6, 6, 7]), issue,
               issue + timedelta(days=R.choice([730, 1095, 1825]))))
emit("MechanicCertification", ["MechanicCertId", "MechanicId", "CertificationId",
                              "IssueDate", "ExpiryDate"], mc)

# --------------------------------------------------------------------------
# Safety events. DepotId is written as the driver's depot — see the review note
# on SafetyEvent.DepotId being transitively dependent on DriverId.
# --------------------------------------------------------------------------
SEV = [1] * 45 + [2] * 33 + [3] * 17 + [4] * 5
se = []
for n in range(TARGET_MAIN - SEED["SafetyEvent"]):
    sid = SEED["SafetyEvent"] + 1 + n
    drv = R.randint(1, TARGET_MAIN)
    se.append((sid, R.randint(1, TARGET_MAIN), drv, driver_depot[drv],
               R.randint(1, 6), R.choice(SEV), dt(days_ago(1, 540)),
               R.randrange(1000, 400_000) if R.random() < 0.9 else None))
emit("SafetyEvent", ["SafetyEventId", "VehicleId", "DriverId", "DepotId", "EventTypeId",
                     "SeverityId", "EventTimestamp", "Odometer"], se)

REVIEWERS = ["Safety Officer Tran", "Safety Officer Le", "Safety Officer Pham",
             "Safety Officer Nguyen", "Safety Officer Vo"]
COMMENTS = ["Telematics trace reviewed with the driver.", "Speed exceeded the limit on a trunk road.",
            "Harsh input recorded approaching a junction.", "Dashcam footage inconclusive.",
            "Driver acknowledged the event during debrief.", "Vehicle inspected, no defect found."]
RECS = ["Monitor for 60 days.", "Formal warning plus refresher training.",
        "Mandatory retraining.", "No further action.", "Schedule a coaching session."]
ir = []
for n in range(TARGET_MAIN - SEED["IncidentReview"]):
    rid = SEED["IncidentReview"] + 1 + n
    ev = SEED["SafetyEvent"] + 1 + (n % (TARGET_MAIN - SEED["SafetyEvent"]))
    ir.append((rid, ev, days_ago(1, 500), R.choice(REVIEWERS),
               R.choice(COMMENTS) if R.random() < 0.9 else None,
               R.choice(RECS) if R.random() < 0.85 else None,
               R.choice(["Completed"] * 7 + ["Pending"] * 3)))
emit("IncidentReview", ["ReviewId", "SafetyEventId", "ReviewDate", "Reviewer",
                        "Comments", "Recommendation", "ReviewStatus"], ir)

# Status and dates are kept in step here; nothing in the schema enforces it.
ts = []
for n in range(TARGET_MAIN - SEED["TrainingSession"]):
    sid = SEED["TrainingSession"] + 1 + n
    sched = days_ago(-60, 500)
    done = R.random() < 0.65
    ts.append((sid, R.randint(1, TARGET_MAIN),
               R.randint(1, TARGET_MAIN) if R.random() < 0.55 else None,
               R.choice(["Remedial", "Refresher", "Onboarding"]),
               R.choice(["Post-incident retraining", "Repeated speeding", "Annual safety refresher",
                         "Harsh braking pattern", "New vehicle category"]),
               sched, sched + timedelta(days=R.randrange(0, 20)) if done else None,
               "Completed" if done else "Scheduled"))
emit("TrainingSession", ["SessionId", "DriverId", "RelatedReviewId", "SessionType",
                         "Reason", "ScheduledDate", "CompletedDate", "SessionStatus"], ts)

# --------------------------------------------------------------------------
# Safety scores + their breakdown. Details are generated first so each parent
# Score can be written as exactly 100 - (sum of its deductions) — the redundancy
# the review flags.
# --------------------------------------------------------------------------
RULE_PTS = {1: 2.00, 2: 5.00, 3: 10.00, 4: 20.00}     # SafetyEventPenaltyRule 1..4
RULE_EXTRA = {1: None, 2: None, 3: 5.00, 4: 10.00}    # rule.SeverityId == rule.RuleId

n_scores = TARGET_MAIN - SEED["DriverSafetyScore"]
n_details = TARGET_MAIN - SEED["DriverSafetyScoreDetail"]
score_ids = [SEED["DriverSafetyScore"] + 1 + i for i in range(n_scores)]

per = [1] * n_scores
idx = list(range(n_scores)); R.shuffle(idx)
for i in idx[:61]:
    per[i] = 0
for i in idx[61:121]:
    per[i] = 2
assert sum(per) == n_details, (sum(per), n_details)

detail_rows, deducted, did_ = [], {s: 0.0 for s in score_ids}, SEED["DriverSafetyScoreDetail"]
for pos, sid in enumerate(score_ids):
    for _ in range(per[pos]):
        did_ += 1
        rule = R.choice([1] * 45 + [2] * 33 + [3] * 17 + [4] * 5)
        count = R.randint(1, 3)
        base = round(count * RULE_PTS[rule], 2)
        trig = RULE_EXTRA[rule] is not None and R.random() < 0.45
        extra = round(RULE_EXTRA[rule], 2) if trig else 0.00
        deducted[sid] += base + extra
        detail_rows.append((did_, sid, rule, rule, count, base, trig, extra))

score_rows, taken = [], {(1, 2026, 5), (1, 2026, 6), (3, 2026, 3), (3, 2026, 2), (2, 2026, 6)}
drv_pool = list(range(SEED["Driver"] + 1, TARGET_MAIN + 1)) + [4]   # 494 + 1 = 495
for sid, drv in zip(score_ids, drv_pool):
    month = R.randint(1, 12)
    while (drv, 2026, month) in taken:
        month = R.randint(1, 12)
    taken.add((drv, 2026, month))
    score_rows.append((sid, drv, 2026, month, round(max(0.0, 100.0 - deducted[sid]), 2)))
emit("DriverSafetyScore", ["ScoreId", "DriverId", "ScoreYear", "ScoreMonth", "Score"],
     score_rows, "Score = 100 - sum of its detail deductions")
emit("DriverSafetyScoreDetail", ["DetailId", "ScoreId", "SeverityId", "RuleId", "EventCount",
                                 "BasePointsDeducted", "AdditionalConditionTriggered",
                                 "AdditionalPointsDeducted"], detail_rows,
     "SeverityId duplicates RuleId's severity; Base = EventCount x rule points")

# --------------------------------------------------------------------------
# Assignments, alerts, jobs, activities
# --------------------------------------------------------------------------
# Every assignment is closed-ended: VehicleAssignment.EndDatetime is NOT NULL.
# "Active" therefore means the window straddles now, not "end is missing".
#
# No vehicle is double-booked, because that is what the application enforces on
# every write — seed data that broke the rule would make the app look wrong the
# first time anyone looked closely.
NOW = datetime(TODAY.year, TODAY.month, TODAY.day, 12, 0)
booked: dict[int, list] = {}


def free(vehicle_id, start, end):
    return all(end <= s or start >= e for s, e in booked.get(vehicle_id, []))


va = []
for n in range(TARGET_MAIN - SEED["VehicleAssignment"]):
    aid = SEED["VehicleAssignment"] + 1 + n
    for _ in range(60):                      # retry until the slot is free
        if R.random() < 0.16:                # currently running
            start = NOW - timedelta(hours=R.randrange(2, 96))
            end = NOW + timedelta(hours=R.randrange(2, 120))
        else:                                # finished some time ago
            start = dt(days_ago(4, 700))
            end = start + timedelta(hours=R.randrange(4, 60))
        veh = R.randint(1, TARGET_MAIN)
        if free(veh, start, end):
            break
    booked.setdefault(veh, []).append((start, end))
    va.append((aid, veh, R.randint(1, TARGET_MAIN), start, end))
emit("VehicleAssignment", ["AssignmentId", "VehicleId", "DriverId", "StartDatetime",
                           "EndDatetime"], va,
     "every row closed-ended; no vehicle double-booked")

pa = []
for n in range(TARGET_MAIN - SEED["PredictiveAlert"]):
    aid = SEED["PredictiveAlert"] + 1 + n
    pa.append((aid, R.randint(1, TARGET_MAIN), R.randint(1, 5), dt(days_ago(1, 520)),
               R.choice(["Acknowledged"] * 4 + ["Job Created"] * 3 + ["Escalated"] * 2 + ["Resolved"] * 3)))
emit("PredictiveAlert", ["AlertId", "VehicleId", "AlertTypeId", "GeneratedAt",
                         "ActionTaken"], pa)

# DowntimeHours is written as the exact wall-clock span, which is precisely why
# the review calls it a derived (redundant) attribute.
job_workshop, mj = {}, []
free_alerts = list(range(SEED["PredictiveAlert"] + 1, TARGET_MAIN + 1)); R.shuffle(free_alerts)
for n in range(TARGET_MAIN - SEED["MaintenanceJob"]):
    jid = SEED["MaintenanceJob"] + 1 + n
    veh = R.randint(1, TARGET_MAIN)
    wsh = vehicle_depot[veh]                    # WorkshopId == DepotId by construction
    job_workshop[jid] = wsh
    opened = dt(days_ago(2, 600))
    open_job = R.random() < 0.15
    if open_job:
        closed, hours, cost = None, None, None
    else:
        hours = R.randrange(2, 96)
        closed = opened + timedelta(hours=hours)
        cost = round(R.randrange(300_000, 25_000_000), 2)
    mj.append((jid, veh, wsh, free_alerts.pop() if R.random() < 0.45 and free_alerts else None,
               opened, closed, None if hours is None else round(float(hours), 2), cost))
for jid in range(1, SEED["MaintenanceJob"] + 1):
    job_workshop[jid] = [3, 2, 3, 1][jid - 1]
emit("MaintenanceJob", ["JobId", "VehicleId", "WorkshopId", "AlertId", "OpenedDate",
                        "ClosedDate", "DowntimeHours", "TotalCost"], mj,
     "DowntimeHours == ClosedDate - OpenedDate exactly")

DIAG = ["Worn brake pads replaced", "Coolant leak traced and sealed", "Front tyres replaced",
        "Battery replaced under warranty", "Injector cleaned and recalibrated",
        "Wiring loom repaired", "General safety inspection passed", "Oil and filter changed",
        "Alternator output low, unit swapped", "Air filter replaced"]
act_job, ma = {}, []
for n in range(TARGET_MAIN - SEED["MaintenanceActivity"]):
    aid = SEED["MaintenanceActivity"] + 1 + n
    jid = R.randint(1, TARGET_MAIN)
    act_job[aid] = jid
    ma.append((aid, jid, R.randint(1, 6),
               R.choice(DIAG) if R.random() < 0.85 else None,
               R.random() < 0.12, R.random() < 0.18))
for aid, jid in zip(range(1, SEED["MaintenanceActivity"] + 1), [1, 1, 2, 2, 3, 4]):
    act_job[aid] = jid
emit("MaintenanceActivity", ["ActivityId", "JobId", "ActivityTypeId", "DiagnosticResult",
                             "RepeatFault", "WarrantyClaim"], ma)

# Mechanics are drawn from the workshop that owns the job, so labour stays inside
# the workshop that did the work.
aa, used = [], {(1, 2), (2, 2), (3, 4), (4, 4), (5, 2), (6, 1), (6, 3)}
n_aa = TARGET_MAIN - SEED["ActivityAssignment"]
aid_ = SEED["ActivityAssignment"]
attempts = 0
while len(aa) < n_aa and attempts < n_aa * 40:
    attempts += 1
    act = R.randint(1, TARGET_MAIN)
    pool = mech_by_workshop.get(job_workshop[act_job[act]]) or list(range(1, TARGET_MAIN + 1))
    mech = R.choice(pool)
    if (act, mech) in used:
        continue
    used.add((act, mech))
    aid_ += 1
    aa.append((aid_, act, mech, round(R.randrange(25, 900) / 100, 2)))
assert len(aa) == n_aa, len(aa)
emit("ActivityAssignment", ["AssignmentId", "ActivityId", "MechanicId", "LabourHours"], aa,
     "mechanic always belongs to the workshop that owns the job")

# --------------------------------------------------------------------------
header = f"""-- 03_bulk_data.sql — brings every main table to {TARGET_MAIN} rows.
--
-- Runs after 02_seed.sql, which it EXTENDS rather than replaces: the demo rows
-- (admin login, DRV001, vehicle 29A-12345, ...) keep their original ids, so
-- anything that references them by id or name still resolves.
--
-- Reference tables are NOT padded to {TARGET_MAIN} — a fleet has four vehicle
-- categories, not five hundred. Depot/Workshop grow to {N_DEPOT} so {TARGET_MAIN}
-- mechanics have somewhere to work; VehicleCategory, ActivityType, EventType,
-- AlertType, SeverityLevel, Certification, Role and SafetyEventPenaltyRule are
-- left at their natural cardinality.
--
-- Primary keys are explicit so foreign keys resolve regardless of AUTO_INCREMENT
-- state. Generated deterministically — see the generator in the project notes.
-- All bulk User rows share one bcrypt hash (dev password 'driver123'); they are
-- volume for RBAC testing, not real accounts.

SET @OLD_FK = @@FOREIGN_KEY_CHECKS;
SET FOREIGN_KEY_CHECKS = 1;
"""
path = "db/init/03_bulk_data.sql"
with open(path, "w") as f:
    f.write(header + "\n".join(OUT) + "\n\nSET FOREIGN_KEY_CHECKS = @OLD_FK;\n")
print(f"wrote {path}")
print(f"{sum(1 for l in OUT if l.startswith('INSERT'))} INSERT statements")
