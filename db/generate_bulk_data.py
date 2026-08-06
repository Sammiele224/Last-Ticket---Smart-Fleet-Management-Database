"""Generate section 2 of db/init/02_seed.sql — ~500 rows per main table.

Deterministic (fixed RNG seed) so re-running produces an identical file.
Primary keys are written explicitly rather than left to AUTO_INCREMENT, so every
foreign key in this file resolves to a known row no matter what the counters are
doing when it is loaded.

Written against the REWRITTEN reference data in 02_seed.sql: 5 vehicle
categories, 8 activity types, 8 event types, 7 alert types, and 9 certifications
split into driver licences (1-5) and mechanic licences (6-9). The previous
generator was pinned to the old names and was deleted with them.

Two things this version does that the old one did not:

  * The data obeys the business rules in backend/app/rules.py. Every
    VehicleAssignment driver holds the certifications their vehicle's category
    requires, valid on the day of the assignment; every ActivityAssignment
    mechanic holds the certification the activity type requires and works in the
    workshop that owns the job. The previous dataset had 173 uncertified
    mechanic bookings and 531 uncertified driver/requirement pairs, which made
    the app look wrong the first time anyone ran the audit queries.

  * DriverSafetyScore/Detail are DERIVED from the generated SafetyEvent rows
    with the same arithmetic as rules.recalculate_month, so
    POST /api/safety-scores/recalculate is a no-op on this data instead of
    rewriting it.

NULLABLE "expires on" COLUMNS carry a deliberate mix, because a single state
leaves half the UI untestable: DriverCertification.ExpiryDate and
MechanicCertification.ExpiryDate are split between valid, already lapsed, and
NULL ("never expires"); SafetyEventPenaltyRule gets a superseded 2023 version
with EffectiveTo set alongside the open 2024 rules; *DepotHistory.EndDate,
MaintenanceJob.ClosedDate and TrainingSession.CompletedDate mix closed rows with
open ones.
"""
import random
from collections import defaultdict
from datetime import date, datetime, timedelta

R = random.Random(20260806)
TODAY = date(2026, 8, 6)
NOW = datetime(TODAY.year, TODAY.month, TODAY.day, 12, 0)
OUT = []

TARGET = 500          # main tables
N_DEPOT = 20          # Workshop has UQ(DepotId): one workshop per depot, so both scale together

# Row counts already inserted by 02_seed.sql -> new PKs start at seed + 1.
SEED = {
    "Depot": 4, "Workshop": 4, "Vehicle": 8, "Driver": 6, "Mechanic": 5, "User": 7,
    "DriverDepotHistory": 7, "VehicleDepotHistory": 4, "DriverCertification": 12,
    "MechanicCertification": 6, "SafetyEventPenaltyRule": 4, "SafetyEvent": 8,
    "IncidentReview": 3, "TrainingSession": 4, "DriverSafetyScore": 5,
    "DriverSafetyScoreDetail": 6, "VehicleAssignment": 5, "PredictiveAlert": 5,
    "MaintenanceJob": 4, "MaintenanceActivity": 6, "ActivityAssignment": 7,
}

# --------------------------------------------------------------------------
# Reference ids, fixed by the insert order in 02_seed.sql.
# --------------------------------------------------------------------------
CAT_VAN, CAT_REEFER, CAT_EV, CAT_SERVICE, CAT_HEAVY = 1, 2, 3, 4, 5

# Certification 1-5 are driver licences, 6-9 mechanic licences.
C_STANDARD, C_EV, C_HEAVY, C_REEFER, C_HAZMAT = 1, 2, 3, 4, 5
C_MECH_STD, C_MECH_EV, C_MECH_REFRIG, C_MECH_HEAVY = 6, 7, 8, 9

# VehicleCategoryRequirement, as seeded. A driver may take a vehicle out only
# with every certification listed here, valid on the day of the assignment.
CATEGORY_CERTS = {
    CAT_VAN:     {C_STANDARD},
    CAT_REEFER:  {C_STANDARD, C_HEAVY, C_REEFER},
    CAT_EV:      {C_STANDARD, C_EV},
    CAT_SERVICE: {C_STANDARD},
    CAT_HEAVY:   {C_HEAVY, C_HAZMAT},
}

# ActivityCertificationRequirement, as seeded: activity types 1-5 are general
# work, 6-8 are the specialist ones.
ACTIVITY_CERT = {1: C_MECH_STD, 2: C_MECH_STD, 3: C_MECH_STD, 4: C_MECH_STD,
                 5: C_MECH_STD, 6: C_MECH_EV, 7: C_MECH_REFRIG, 8: C_MECH_HEAVY}

# Which work a vehicle can plausibly need: only an electric van gets battery
# work, only a refrigerated truck gets refrigeration work.
CATEGORY_ACTIVITIES = {
    CAT_VAN:     [1, 2, 3, 4, 5],
    CAT_REEFER:  [1, 2, 3, 4, 5, 7],
    CAT_EV:      [1, 2, 3, 4, 5, 6],
    CAT_SERVICE: [1, 2, 3, 4, 5],
    CAT_HEAVY:   [1, 2, 3, 4, 5, 8],
}

SEV_LOW, SEV_MEDIUM, SEV_HIGH, SEV_CRITICAL = 1, 2, 3, 4
SEVERITY_NAME = {1: "Low", 2: "Medium", 3: "High", 4: "Critical"}

# SafetyEventPenaltyRule 1-4 from the seed: RuleId == SeverityId there.
RULE_FOR_SEVERITY = {1: 1, 2: 2, 3: 3, 4: 4}
RULE_POINTS = {1: 2.00, 2: 5.00, 3: 10.00, 4: 20.00}
RULE_EXTRA = {1: None, 2: None, 3: 5.00, 4: 10.00}

N_EVENT_TYPES, N_ALERT_TYPES = 8, 7
EV_SPEEDING = 3                       # EventType 3 = 'Excessive Speeding'

UNASSIGNABLE = {"Maintenance", "Under Maintenance", "Out of Service"}
COACHING_THRESHOLD = 75.0     # rules.COACHING_SCORE_THRESHOLD
BLOCK_THRESHOLD = 50.0        # rules.BLOCK_SCORE_THRESHOLD


# --------------------------------------------------------------------------
# Emit helpers
# --------------------------------------------------------------------------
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


COUNTS = {}


def emit(table, cols, rows, note=""):
    if not rows:
        return
    COUNTS[table] = SEED.get(table, 0) + len(rows)
    OUT.append(f"\n-- {table}: +{len(rows)} rows -> {COUNTS[table]} total"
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


def expiry_for(issue, always_valid=False):
    """An ExpiryDate for a certification row.

    Three outcomes on purpose. NULL means the qualification does not expire and
    is what the frontend renders as "No expiry"; a past date is a lapsed
    certification, which every validity check has to exclude; a future date is
    the ordinary case. `always_valid` is used for the mechanics and drivers this
    generator relies on being qualified — those get NULL or a future date only.
    """
    r = R.random()
    if always_valid:
        exp = None if r < 0.22 else TODAY + timedelta(days=R.randrange(200, 1900))
    elif r < 0.18:
        exp = None                                          # never expires
    elif r < 0.33:
        exp = TODAY - timedelta(days=R.randrange(5, 700))    # already lapsed
    else:
        exp = TODAY + timedelta(days=R.randrange(20, 1900))
    if exp is not None and exp <= issue:                     # CHK_*_ExpiryDate
        exp = issue + timedelta(days=R.randrange(365, 1460))
    return exp


def cert_valid_on(certs, cert_id, on_day):
    """Does this person hold `cert_id`, issued by `on_day` and not expired then?

    Mirrors the NOT EXISTS in rules.validate_vehicle_assignment /
    validate_activity_assignment, including that a NULL ExpiryDate never expires.
    """
    for cid, issue, expiry in certs:
        if cid == cert_id and issue <= on_day and (expiry is None or expiry >= on_day):
            return True
    return False


# --------------------------------------------------------------------------
# Depots + workshops (1:1 via UQ_Workshop_DepotId, so WorkshopId == DepotId)
# --------------------------------------------------------------------------
# Can Tho is deliberately absent: 02_seed.sql already has a Can Tho depot and
# DepotName is UNIQUE.
CITIES = ["Hai Phong", "Nha Trang", "Hue", "Vung Tau", "Bien Hoa", "Quy Nhon",
          "Buon Ma Thuot", "Thai Nguyen", "Nam Dinh", "Vinh", "Ha Long",
          "Rach Gia", "Long Xuyen", "Thanh Hoa", "Pleiku", "Phan Thiet"]
assert len(CITIES) == N_DEPOT - SEED["Depot"]

depot_rows, workshop_rows = [], []
for n, city in enumerate(CITIES):
    did = SEED["Depot"] + 1 + n
    depot_rows.append((did, f"{city} Depot", city))
    workshop_rows.append((did, did, f"{city} Workshop"))

DEPOTS = list(range(1, N_DEPOT + 1))
WORKSHOPS = list(range(1, N_DEPOT + 1))          # WorkshopId == DepotId by construction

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
         ("VinFast", ["eVan 500", "VF e34 Cargo"]),
         ("Mercedes-Benz", ["Actros", "Sprinter"])]
EV_MAKES = {"VinFast"}

# A real fleet is mostly vans; the specialist categories are the minority that
# the certification rules actually bite on.
CATEGORY_MIX = ([CAT_VAN] * 34 + [CAT_SERVICE] * 18 + [CAT_REEFER] * 18 +
                [CAT_EV] * 16 + [CAT_HEAVY] * 14)

# The eight demo vehicles from 02_seed.sql, recorded so depot/category lookups
# below cover them. Kept in step with the seed by hand — verify with:
#   SELECT VehicleId, CategoryId, DepotId, Status FROM Vehicle WHERE VehicleId <= 8;
# Nothing generated here references a seed vehicle (every bulk row draws from
# BULK_VEHICLES), so a drift here misleads a reader rather than corrupting data.
SEED_VEHICLES = {                     # VehicleId: (CategoryId, DepotId, Status)
    1: (CAT_VAN,     1, "Available"),
    2: (CAT_REEFER,  2, "In Use"),
    3: (CAT_EV,      3, "Maintenance"),
    4: (CAT_VAN,     1, "Available"),
    5: (CAT_REEFER,  4, "Available"),
    6: (CAT_EV,      3, "In Use"),
    7: (CAT_SERVICE, 2, "Maintenance"),
    8: (CAT_VAN,     1, "Available"),
}

vehicles = {}                                     # VehicleId -> dict
for vid, (cat, dep, st) in SEED_VEHICLES.items():
    vehicles[vid] = {"CategoryId": cat, "DepotId": dep, "Status": st, "seed": True}

vehicle_rows = []
for n in range(TARGET - SEED["Vehicle"]):
    vid = SEED["Vehicle"] + 1 + n
    cat = CATEGORY_MIX[n % len(CATEGORY_MIX)]
    make, models = R.choice([m for m in MAKES if (m[0] in EV_MAKES) == (cat == CAT_EV)])
    depot = DEPOTS[n % N_DEPOT]
    # Status is settled after the assignments are planned (see below): "In Use"
    # has to mean a vehicle that really is out with a driver right now.
    vehicles[vid] = {"CategoryId": cat, "DepotId": depot, "Status": "Available", "seed": False}
    vehicle_rows.append([
        vid, f"{PLATE_PREFIX[n % len(PLATE_PREFIX)]}-{10000 + n}", f"VIN{vid:013d}", cat,
        make if R.random() < 0.97 else None,
        R.choice(models) if R.random() < 0.97 else None,
        R.randint(2014, 2025) if R.random() < 0.95 else None,
        R.randrange(500, 400_000), "Available", depot,
    ])

BULK_VEHICLES = [v for v in vehicles if not vehicles[v]["seed"]]
veh_by_depot = defaultdict(list)
for vid in BULK_VEHICLES:
    veh_by_depot[vehicles[vid]["DepotId"]].append(vid)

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


drivers = {}
for did, dep in zip(range(1, SEED["Driver"] + 1), [1, 2, 3, 1, 4, 3]):
    drivers[did] = {"DepotId": dep, "seed": True}

for n in range(TARGET - SEED["Driver"]):
    did = SEED["Driver"] + 1 + n
    drivers[did] = {
        "DepotId": DEPOTS[n % N_DEPOT], "seed": False, "FullName": person(),
        "EmploymentStatus": "Active" if R.random() < 0.93 else "Inactive",
        "OperationalStatus": "Eligible",          # critical events suspend, further down
    }

BULK_DRIVERS = [d for d in drivers if not drivers[d]["seed"]]
drv_by_depot = defaultdict(list)
for did in BULK_DRIVERS:
    drv_by_depot[drivers[did]["DepotId"]].append(did)

# --------------------------------------------------------------------------
# Mechanics
# --------------------------------------------------------------------------
mech_by_workshop = defaultdict(list)
mechanics = {}
for mid, w in zip(range(1, SEED["Mechanic"] + 1), [1, 3, 1, 2, 4]):
    mechanics[mid] = {"WorkshopId": w, "seed": True, "EmploymentStatus": "Active"}

for n in range(TARGET - SEED["Mechanic"]):
    mid = SEED["Mechanic"] + 1 + n
    w = WORKSHOPS[n % N_DEPOT]
    mechanics[mid] = {"WorkshopId": w, "seed": False, "FullName": person(),
                      "EmploymentStatus": "Active" if R.random() < 0.95 else "Inactive"}
    mech_by_workshop[w].append(mid)

BULK_MECHANICS = [m for m in mechanics if not mechanics[m]["seed"]]

# --------------------------------------------------------------------------
# Safety events. DepotId is written as the driver's depot — see the note on
# SafetyEvent.DepotId in DB_3NF_NULL_REVIEW.md. The vehicle comes from the same
# depot, so the event is one that could actually have happened.
# --------------------------------------------------------------------------
SEV_MIX = [SEV_LOW] * 45 + [SEV_MEDIUM] * 33 + [SEV_HIGH] * 17 + [SEV_CRITICAL] * 5

n_events = TARGET - SEED["SafetyEvent"]
# A block of drivers gets a bad month rather than one event scattered anywhere:
# without clustering nothing ever reaches the <=75 coaching threshold or the
# "repeat high-severity event" condition, and both are rules the app implements.
#
# Clustering is kept to the minimum that demonstrates them, because a month's
# score details are grouped by (driver, severity): two events of one severity in
# one month are ONE detail row, so every repeat costs a row from
# DriverSafetyScoreDetail. The mixed-severity runs below cost nothing.
bad_drivers = R.sample(BULK_DRIVERS, 42)
event_plan = []                                    # (driver, [severity, ...])
for i, drv in enumerate(bad_drivers):
    if i < 8:                                      # 100-60 = 40: at or below the block threshold
        sev_run = [SEV_CRITICAL] * 3
    elif i < 18:                                   # 100-20-5 = 75: repeat-High condition fires
        sev_run = [SEV_HIGH] * 2
    elif i < 32:                                   # 100-20-5 = 75: coaching, no repeat needed
        sev_run = [SEV_CRITICAL, SEV_MEDIUM]
    else:                                          # a busy month, still a healthy score
        sev_run = [SEV_LOW, SEV_MEDIUM, SEV_HIGH]
    event_plan.append((drv, sev_run))

clustered = sum(len(s) for _, s in event_plan)
solo_drivers = R.sample([d for d in BULK_DRIVERS if d not in set(bad_drivers)],
                        n_events - clustered)

safety_events, event_month = [], {}
eid = SEED["SafetyEvent"]
suspended = set()


def add_event(drv, sev, when, etype=None):
    global eid
    eid += 1
    depot = drivers[drv]["DepotId"]
    pool = veh_by_depot[depot] or BULK_VEHICLES
    safety_events.append([eid, R.choice(pool), drv, depot,
                          etype or R.randrange(1, N_EVENT_TYPES + 1), sev, when,
                          R.randrange(1000, 400_000) if R.random() < 0.88 else None])
    event_month[eid] = (when.year, when.month)
    if sev == SEV_CRITICAL:
        # rules.after_create_safety_event: a Critical event takes the driver off
        # the road. Data that skipped this would contradict the rule the app
        # applies to every new event.
        suspended.add(drv)


for drv, sev_run in event_plan:                    # one bad month per driver
    month_start = date(2026, R.randint(1, 7), 1)
    for sev in sev_run:
        # A driver having a bad month is usually the same offence repeating, and
        # speeding is the one that repeats: it is the brief's own example
        # ("drivers with repeated speeding incidents") and the condition behind
        # the repeat-high-severity penalty rule. Drawing a fresh random event
        # type per event scattered these across all eight types, so no driver in
        # 500 ever had two speeding events and the report answering that
        # question came back empty.
        etype = EV_SPEEDING if R.random() < 0.62 else R.randrange(1, N_EVENT_TYPES + 1)
        add_event(drv, sev, dt(month_start + timedelta(days=R.randrange(0, 27))), etype)
for drv in solo_drivers:
    add_event(drv, R.choice(SEV_MIX), dt(days_ago(1, 540)))

for drv in R.sample([d for d in BULK_DRIVERS if d not in suspended], 12):
    suspended.add(drv)                             # suspended for reasons other than an event

for drv in suspended:
    drivers[drv]["OperationalStatus"] = "Suspended"

# --------------------------------------------------------------------------
# Safety scores, derived from the events above with the arithmetic in
# rules.recalculate_month: score = 100 - (rule points x events) - extras.
#
# The additional deduction for Critical is "Event resulted in a collision" and
# EventType has no 'Collision' row, so recalculate_month can never trigger it —
# writing it as triggered here would put this data permanently out of step with
# the recalculation endpoint. High is "repeat high-severity event within 30
# days", which that function reads as 2+ High events in the month.
# --------------------------------------------------------------------------
buckets = defaultdict(int)                         # (driver, year, month, severity) -> count
for ev in safety_events:
    buckets[(ev[2], ev[6].year, ev[6].month, ev[5])] += 1

score_rows, detail_rows, latest_score = [], [], {}
periods = defaultdict(list)                        # (driver, year, month) -> [(severity, count)]
for (drv, y, m, sev), count in buckets.items():
    periods[(drv, y, m)].append((sev, count))

sid = SEED["DriverSafetyScore"]
did_ = SEED["DriverSafetyScoreDetail"]
taken = {(1, 2026, 5), (1, 2026, 6), (3, 2026, 3), (3, 2026, 2), (2, 2026, 6)}   # seed rows
for (drv, y, m), rows in sorted(periods.items()):
    sid += 1
    taken.add((drv, y, m))
    deducted = 0.0
    for sev, count in sorted(rows):
        rule = RULE_FOR_SEVERITY[sev]
        base = round(RULE_POINTS[rule] * count, 2)
        triggered = SEVERITY_NAME[sev] == "High" and count >= 2
        extra = round(RULE_EXTRA[rule], 2) if triggered else 0.00
        deducted += base + extra
        did_ += 1
        detail_rows.append([did_, sid, sev, rule, count, base, triggered, extra])
    score = round(max(0.0, 100.0 - deducted), 2)
    score_rows.append([sid, drv, y, m, score])
    if (y, m) >= latest_score.get(drv, ((0, 0), 0.0))[0]:
        latest_score[drv] = ((y, m), score)

# Top up to 500 with clean months. recalculate_month scores every active driver,
# not only those with events, so a quiet driver carrying a 100 is what the
# endpoint would itself produce.
quiet = [d for d in BULK_DRIVERS if d not in {p[0] for p in periods}]
R.shuffle(quiet)
fill = quiet + [d for d in BULK_DRIVERS if d not in quiet]   # then second clean months
for drv in fill:
    if len(score_rows) >= TARGET - SEED["DriverSafetyScore"]:
        break
    months = [m for m in range(1, 8) if (drv, 2026, m) not in taken]
    if not months:
        continue
    y, m = 2026, R.choice(months)
    taken.add((drv, y, m))
    sid += 1
    score_rows.append([sid, drv, y, m, 100.00])
    # A clean month only counts as the driver's latest if it really is the
    # newest one — a later bad month must keep blocking them.
    if (y, m) >= latest_score.get(drv, ((0, 0), 0.0))[0]:
        latest_score[drv] = ((y, m), 100.00)

# --------------------------------------------------------------------------
# Driver certifications.
#
# Budget: one table of 500 rows against 494 new drivers, so the fleet cannot be
# universally qualified — roughly one licence each is all there is room for.
# Spend it where it matters: every depot gets a driver certified for each
# specialist category (electric, refrigerated, heavy), the bulk of the rest hold
# the standard licence, and the remainder hold none at all — a licence not yet
# on file, which is exactly the case validate_vehicle_assignment rejects.
# --------------------------------------------------------------------------
PROFILES = {
    "ev":     [C_STANDARD, C_EV],
    "reefer": [C_STANDARD, C_HEAVY, C_REEFER],
    "heavy":  [C_HEAVY, C_HAZMAT],
    "std":    [C_STANDARD],
}
CERT_BUDGET = TARGET - SEED["DriverCertification"]


def assignable(drv):
    """Eligible to be given a vehicle at all — the checks that do not depend on
    the certifications being handed out here."""
    d = drivers[drv]
    return (d["EmploymentStatus"] == "Active" and d["OperationalStatus"] == "Eligible"
            and latest_score.get(drv, (None, 100.0))[1] > BLOCK_THRESHOLD)


driver_profile, guaranteed = {}, set()
for depot in DEPOTS:
    pool = [d for d in drv_by_depot[depot] if assignable(d)]
    R.shuffle(pool)
    for kind in ("ev", "reefer", "heavy"):
        if pool:
            drv = pool.pop()
            driver_profile[drv] = kind
            guaranteed.add(drv)

extra = [d for d in BULK_DRIVERS if d not in driver_profile and assignable(d)]
R.shuffle(extra)
for drv in extra[:20]:
    driver_profile[drv] = R.choice(["ev", "reefer", "heavy"])
    guaranteed.add(drv)

spent = sum(len(PROFILES[k]) for k in driver_profile.values())
rest = [d for d in BULK_DRIVERS if d not in driver_profile]
R.shuffle(rest)
for drv in rest:
    if spent >= CERT_BUDGET:
        break
    driver_profile[drv] = "std"
    spent += 1

driver_certs = defaultdict(list)                   # DriverId -> [(cert, issue, expiry)]
dc_rows, dcid = [], SEED["DriverCertification"]
for drv in sorted(driver_profile):
    for cert in PROFILES[driver_profile[drv]]:
        dcid += 1
        issue = days_ago(400, 2400) if drv in guaranteed else days_ago(200, 2400)
        exp = expiry_for(issue, always_valid=drv in guaranteed)
        driver_certs[drv].append((cert, issue, exp))
        dc_rows.append([dcid, drv, cert, issue, exp])

# The seed drivers' certifications, so the assignment planner below can judge
# them by the same rule. Kept in step with 02_seed.sql by hand.
for drv, certs in {
    1: [(C_STANDARD, date(2022, 1, 10), date(2027, 1, 10)),
        (C_EV, date(2023, 3, 1), date(2028, 3, 1)),
        (C_HAZMAT, date(2024, 5, 1), date(2026, 5, 1))],          # expired
    2: [(C_STANDARD, date(2021, 6, 15), date(2026, 6, 15)),       # expired
        (C_REEFER, date(2023, 2, 1), date(2027, 2, 1))],
    3: [(C_STANDARD, date(2020, 9, 1), date(2025, 9, 1)),         # expired
        (C_HEAVY, date(2022, 11, 1), date(2025, 11, 1))],         # expired
    4: [(C_STANDARD, date(2023, 4, 1), date(2028, 4, 1)),
        (C_EV, date(2024, 1, 1), date(2029, 1, 1))],
    5: [(C_STANDARD, date(2022, 7, 1), date(2027, 7, 1))],
    6: [(C_STANDARD, date(2021, 12, 1), date(2026, 12, 1)),
        (C_REEFER, date(2023, 8, 1), date(2027, 8, 1))],
}.items():
    driver_certs[drv] = certs

# --------------------------------------------------------------------------
# Mechanic certifications. Same budget problem, different shape: every workshop
# needs two mechanics for each specialist activity type, or a refrigeration job
# raised at that depot has nobody who may legally take it.
# --------------------------------------------------------------------------
mechanic_certs = defaultdict(list)
mc_rows, mcid = [], SEED["MechanicCertification"]
specialists = set()

for w in WORKSHOPS:
    pool = [m for m in mech_by_workshop[w] if mechanics[m]["EmploymentStatus"] == "Active"]
    R.shuffle(pool)
    for cert in (C_MECH_EV, C_MECH_REFRIG, C_MECH_HEAVY):
        for _ in range(2):
            if not pool:
                break
            m = pool.pop()
            specialists.add(m)
            issue = days_ago(300, 2200)
            exp = expiry_for(issue, always_valid=True)
            mechanic_certs[m].append((cert, issue, exp))
            mcid += 1
            mc_rows.append([mcid, m, cert, issue, exp])

MC_BUDGET = TARGET - SEED["MechanicCertification"]
generalists = [m for m in BULK_MECHANICS if m not in specialists]
R.shuffle(generalists)
# A few of the specialists also hold the general licence — a refrigeration
# engineer who can still sign off a routine inspection.
also_general = R.sample(sorted(specialists), min(40, len(specialists)))
for m in also_general + generalists:
    if len(mc_rows) >= MC_BUDGET:
        break
    mcid += 1
    issue = days_ago(200, 2200)
    exp = expiry_for(issue, always_valid=m in specialists)
    mechanic_certs[m].append((C_MECH_STD, issue, exp))
    mc_rows.append([mcid, m, C_MECH_STD, issue, exp])

for m, certs in {                                  # seed mechanics, from 02_seed.sql
    1: [(C_MECH_HEAVY, date(2021, 1, 1), date(2026, 1, 1)),       # expired
        (C_MECH_STD, date(2022, 1, 1), date(2027, 1, 1))],
    2: [(C_MECH_STD, date(2020, 5, 1), date(2025, 5, 1))],        # expired
    3: [(C_MECH_REFRIG, date(2023, 1, 1), date(2028, 1, 1))],
    4: [(C_MECH_EV, date(2024, 1, 1), date(2026, 1, 1))],         # expired
    5: [(C_MECH_STD, date(2023, 6, 1), date(2028, 6, 1))],
}.items():
    mechanic_certs[m] = certs

# --------------------------------------------------------------------------
# Vehicle assignments.
#
# Every row is closed-ended: VehicleAssignment.EndDatetime is NOT NULL, so
# "active" means the window straddles now, never a missing end date. Nothing
# here breaks a rule the application enforces on write — no double booking (of
# the vehicle or the driver), no unassignable vehicle, no suspended or inactive
# driver, no driver at or below the blocking safety score, and never a driver
# without the category's certifications valid on the day they take it out.
# --------------------------------------------------------------------------
booked_vehicle, booked_driver = defaultdict(list), defaultdict(list)


def free(book, key, start, end):
    return all(end <= s or start >= e for s, e in book[key])


def qualified(drv, cat, on_day):
    return all(cert_valid_on(driver_certs[drv], c, on_day) for c in CATEGORY_CERTS[cat])


assignable_drivers_by_depot = defaultdict(list)
for drv in BULK_DRIVERS:
    if assignable(drv) and driver_certs[drv]:
        assignable_drivers_by_depot[drivers[drv]["DepotId"]].append(drv)

va_rows, aid = [], SEED["VehicleAssignment"]
N_ASSIGN = TARGET - SEED["VehicleAssignment"]

# Currently running first — these are the vehicles that get Status = 'In Use',
# so that the status column and the assignment table agree.
in_use = []
for vid in R.sample(BULK_VEHICLES, 120):
    if len(in_use) >= 90:
        break
    v = vehicles[vid]
    start = NOW - timedelta(hours=R.randrange(2, 96))
    end = NOW + timedelta(hours=R.randrange(2, 120))
    pool = [d for d in assignable_drivers_by_depot[v["DepotId"]]
            if qualified(d, v["CategoryId"], start.date()) and free(booked_driver, d, start, end)]
    if not pool:
        continue
    drv = R.choice(pool)
    aid += 1
    va_rows.append([aid, vid, drv, start, end])
    booked_vehicle[vid].append((start, end))
    booked_driver[drv].append((start, end))
    in_use.append(vid)

for vid in in_use:
    vehicles[vid]["Status"] = "In Use"

# ... then history. A vehicle already out on a long booking can still have older
# closed ones, which is why the overlap check runs against every window.
attempts = 0
while len(va_rows) < N_ASSIGN and attempts < N_ASSIGN * 120:
    attempts += 1
    vid = R.choice(BULK_VEHICLES)
    v = vehicles[vid]
    start = dt(days_ago(4, 730))
    end = start + timedelta(hours=R.randrange(4, 60))
    if not free(booked_vehicle, vid, start, end):
        continue
    pool = [d for d in assignable_drivers_by_depot[v["DepotId"]]
            if qualified(d, v["CategoryId"], start.date()) and free(booked_driver, d, start, end)]
    if not pool:
        continue
    drv = R.choice(pool)
    aid += 1
    va_rows.append([aid, vid, drv, start, end])
    booked_vehicle[vid].append((start, end))
    booked_driver[drv].append((start, end))
assert len(va_rows) == N_ASSIGN, len(va_rows)

# Vehicles off the road. Chosen from those that have never been assigned, not
# merely those free right now: an unassignable vehicle with assignment history
# is legitimate in the real world but would show up in the audit query for
# "existing rows that break rule 3", and the point of this dataset is that the
# query returns nothing.
never_assigned = [v for v in BULK_VEHICLES if not booked_vehicle[v]]
for vid in R.sample(never_assigned, min(48, len(never_assigned))):
    vehicles[vid]["Status"] = "Maintenance"

for row in vehicle_rows:                           # write the settled status back
    row[8] = vehicles[row[0]]["Status"]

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
assert len(plan) == TARGET - SEED["User"], len(plan)

free_drivers, free_mechs = list(BULK_DRIVERS), list(BULK_MECHANICS)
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

# --------------------------------------------------------------------------
# Depot history. The open row (EndDate IS NULL) always agrees with the parent's
# DepotId — that consistency is what the normalisation review measures. A
# minority have an earlier, closed placement as well, and a few have no history
# row at all, which is why Driver.DepotId / Vehicle.DepotId cannot simply be
# derived away.
# --------------------------------------------------------------------------
ddh, hid = [], SEED["DriverDepotHistory"]
covered = BULK_DRIVERS[:481]
movers = set(R.sample(covered, 12))
for drv in covered:
    start = days_ago(200, 1600)
    if drv in movers:
        prev_start = start - timedelta(days=R.randrange(300, 900))
        hid += 1
        ddh.append([hid, drv, R.choice([d for d in DEPOTS if d != drivers[drv]["DepotId"]]),
                    prev_start, start - timedelta(days=1)])
    hid += 1
    ddh.append([hid, drv, drivers[drv]["DepotId"], start, None])

vdh, hid = [], SEED["VehicleDepotHistory"]
vdh_covered = BULK_VEHICLES[:484]
transfers = set(R.sample(vdh_covered, 12))
for vid in vdh_covered:
    start = days_ago(150, 1300)
    if vid in transfers:
        prev_start = start - timedelta(days=R.randrange(300, 900))
        hid += 1
        vdh.append([hid, vid, R.choice([d for d in DEPOTS if d != vehicles[vid]["DepotId"]]),
                    prev_start, start - timedelta(days=1)])
    hid += 1
    vdh.append([hid, vid, vehicles[vid]["DepotId"], start, None])

# --------------------------------------------------------------------------
# Penalty rules: a superseded 2023 version of each severity, so EffectiveTo is
# not uniformly NULL. recalculate_month picks the newest version whose window
# covers the period, so these never affect a 2025/2026 score.
# --------------------------------------------------------------------------
penalty_rows = []
for n, (sev, pts, cond, extra) in enumerate([
    (SEV_LOW, 1.00, None, None),
    (SEV_MEDIUM, 4.00, None, None),
    (SEV_HIGH, 8.00, "Repeat high-severity event within 30 days", 4.00),
    (SEV_CRITICAL, 15.00, "Event resulted in a collision", 8.00),
]):
    penalty_rows.append((SEED["SafetyEventPenaltyRule"] + 1 + n, sev, pts, cond, extra,
                         date(2023, 1, 1), date(2023, 12, 31)))

# --------------------------------------------------------------------------
# Incident reviews — one per safety event, which is the 1:1 the brief asks for
# and what UQ_IncidentReview_Current enforces once it is restored.
# --------------------------------------------------------------------------
REVIEWERS = ["Safety Officer Tran", "Safety Officer Le", "Safety Officer Pham",
             "Safety Officer Nguyen", "Safety Officer Vo"]
COMMENTS = ["Telematics trace reviewed with the driver.", "Speed exceeded the limit on a trunk road.",
            "Harsh input recorded approaching a junction.", "Dashcam footage inconclusive.",
            "Driver acknowledged the event during debrief.", "Vehicle inspected, no defect found.",
            "Route and shift pattern checked for fatigue.", "Load restraint checked and found secure."]
RECS = ["Monitor for 60 days.", "Formal warning plus refresher training.",
        "Mandatory retraining.", "No further action.", "Schedule a coaching session."]

ir_rows, rid = [], SEED["IncidentReview"]
review_of_event = {}
# The five seed events that 02_seed.sql leaves unreviewed, then every bulk one.
unreviewed_seed = [(1, drivers[1]["DepotId"], SEV_LOW, datetime(2026, 5, 10, 10, 15), 1),
                   (2, drivers[1]["DepotId"], SEV_MEDIUM, datetime(2026, 5, 15, 14, 20), 1),
                   (5, drivers[6]["DepotId"], SEV_LOW, datetime(2026, 6, 10, 8, 30), 6),
                   (6, drivers[4]["DepotId"], SEV_MEDIUM, datetime(2026, 6, 18, 11, 0), 4),
                   (7, drivers[1]["DepotId"], SEV_LOW, datetime(2026, 6, 25, 13, 10), 1)]
for ev_id, _, sev, when, drv in unreviewed_seed:
    rid += 1
    review_of_event[ev_id] = (rid, drv, sev)
    ir_rows.append([rid, ev_id, (when + timedelta(days=R.randrange(1, 8))).date(),
                    R.choice(REVIEWERS),
                    R.choice(COMMENTS) if R.random() < 0.9 else None,
                    R.choice(RECS) if R.random() < 0.85 else None,
                    R.choice(["Completed"] * 8 + ["Pending"] * 2)])
for ev in safety_events:
    rid += 1
    serious = ev[5] >= SEV_HIGH
    review_of_event[ev[0]] = (rid, ev[2], ev[5])
    ir_rows.append([rid, ev[0], (ev[6] + timedelta(days=R.randrange(1, 10))).date(),
                    R.choice(REVIEWERS),
                    R.choice(COMMENTS) if R.random() < 0.9 else None,
                    R.choice(RECS) if R.random() < 0.85 else None,
                    ("Pending" if R.random() < 0.25 else "Completed") if serious
                    else R.choice(["Completed"] * 8 + ["Pending"] * 2)])

# --------------------------------------------------------------------------
# Training sessions. The coaching rows use the exact Reason string
# rules._ensure_coaching keys on, so a recalculation finds them and does not
# book a second session for a month that already has one.
# --------------------------------------------------------------------------
ts_rows, tsid = [], SEED["TrainingSession"]
N_TRAINING = TARGET - SEED["TrainingSession"]

for row in score_rows:
    _, drv, y, m, score = row
    if score > COACHING_THRESHOLD or len(ts_rows) >= N_TRAINING:
        continue
    tsid += 1
    sched = date(y, m, 28) + timedelta(days=14)
    done = sched < TODAY and R.random() < 0.7
    ts_rows.append([tsid, drv, None, "Coaching",
                    f"Mandatory coaching: safety score at or below 75 for {y}-{m:02d}",
                    sched, sched + timedelta(days=R.randrange(0, 12)) if done else None,
                    "Completed" if done else "Scheduled"])

serious_reviews = [(r, drv) for ev, (r, drv, sev) in sorted(review_of_event.items())
                   if sev >= SEV_HIGH]
R.shuffle(serious_reviews)
for review_id, drv in serious_reviews:
    if len(ts_rows) >= N_TRAINING:
        break
    tsid += 1
    sched = days_ago(-45, 420)
    done = sched < TODAY and R.random() < 0.75
    ts_rows.append([tsid, drv, review_id, "Remedial",
                    R.choice(["Post-incident retraining", "Repeated speeding",
                              "Harsh braking pattern", "Fatigue management"]),
                    sched, sched + timedelta(days=R.randrange(0, 20)) if done else None,
                    "Completed" if done else "Scheduled"])

while len(ts_rows) < N_TRAINING:
    tsid += 1
    drv = R.choice(BULK_DRIVERS)
    sched = days_ago(-60, 500)
    done = sched < TODAY and R.random() < 0.65
    # ScheduledDate is nullable: a session agreed but not yet in the calendar.
    unscheduled = not done and R.random() < 0.08
    ts_rows.append([tsid, drv, None, R.choice(["Refresher", "Onboarding"]),
                    R.choice(["Annual safety refresher", "New vehicle category",
                              "Induction for new depot", "Defensive driving module"]),
                    None if unscheduled else sched,
                    sched + timedelta(days=R.randrange(0, 20)) if done else None,
                    "Completed" if done else "Scheduled"])

# --------------------------------------------------------------------------
# Predictive alerts, maintenance jobs, activities and their assignments.
# --------------------------------------------------------------------------
EV_ONLY_ALERT = 3                                   # 'Battery Degradation'
pa_rows, alid = [], SEED["PredictiveAlert"]
alerts_by_vehicle = defaultdict(list)
for n in range(TARGET - SEED["PredictiveAlert"]):
    alid += 1
    vid = R.choice(BULK_VEHICLES)
    if vehicles[vid]["CategoryId"] == CAT_EV and R.random() < 0.4:
        atype = EV_ONLY_ALERT
    else:
        atype = R.choice([a for a in range(1, N_ALERT_TYPES + 1) if a != EV_ONLY_ALERT])
    when = dt(days_ago(1, 520))
    pa_rows.append([alid, vid, atype, when, "Acknowledged"])
    alerts_by_vehicle[vid].append((alid, when, len(pa_rows) - 1))

# Jobs. A vehicle whose Status is 'Maintenance' gets an open job, so the status
# column and the workshop queue agree; the rest are historical and closed.
mj_rows, jid = [], SEED["MaintenanceJob"]
job_meta = {}                                       # JobId -> (WorkshopId, VehicleId)
N_JOBS = TARGET - SEED["MaintenanceJob"]


def new_job(vid, open_ended):
    global jid
    jid += 1
    v = vehicles[vid]
    workshop = v["DepotId"]                         # WorkshopId == DepotId by construction
    alert = None
    for al, when, idx in alerts_by_vehicle.get(vid, []):
        if al not in used_alerts and R.random() < 0.55:
            alert, alert_when = al, when
            used_alerts.add(al)
            pa_rows[idx][4] = "Job Created"          # the alert really did raise a job
            break
    if alert is not None:
        opened = alert_when + timedelta(hours=R.randrange(2, 72))
    else:
        opened = dt(days_ago(2, 600))
    if opened > NOW - timedelta(hours=2):
        opened = NOW - timedelta(hours=R.randrange(2, 400))
    if open_ended:
        # An open job is work in progress, so it has to be recent. Inheriting
        # the linked alert's date let a job sit "open" for eighteen months,
        # which made the urgent-repairs report read 13 000 hours in its first
        # row — true to the data and useless as an answer.
        if opened < NOW - timedelta(days=45):
            opened = NOW - timedelta(hours=R.randrange(2, 45 * 24))
        row = [jid, vid, workshop, alert, opened, None, None, None]
    else:
        hours = R.randrange(2, 96)
        closed = opened + timedelta(hours=hours)
        if closed > NOW:
            row = [jid, vid, workshop, alert, opened, None, None, None]
        else:
            # DowntimeHours is the exact wall-clock span — the derived-attribute
            # case V3 in DB_3NF_NULL_REVIEW.md is measured against.
            row = [jid, vid, workshop, alert, opened, closed, round(float(hours), 2),
                   round(R.randrange(300_000, 25_000_000), 2)]
    job_meta[jid] = (workshop, vid)
    mj_rows.append(row)


used_alerts = set()
for vid in [v for v in BULK_VEHICLES if vehicles[v]["Status"] == "Maintenance"]:
    new_job(vid, open_ended=True)
while len(mj_rows) < N_JOBS:
    new_job(R.choice(BULK_VEHICLES), open_ended=R.random() < 0.10)

# Activities, constrained to work the vehicle could actually need.
DIAG = {
    1: ["General safety inspection passed", "Pre-trip inspection completed", "Brake wear within limits"],
    2: ["Oil and filter changed", "Scheduled service completed", "Air filter replaced"],
    3: ["Overheating traced to coolant leak", "Fault code cleared, no defect found",
        "Low oil pressure under investigation"],
    4: ["Roadside recovery, alternator failed", "Coolant leak traced and sealed",
        "Emergency brake repair completed"],
    5: ["Worn brake pads replaced", "Front tyres replaced", "Cooling fan sensor replaced",
        "Alternator output low, unit swapped"],
    6: ["Battery pack module replaced under warranty", "HV wiring loom repaired",
        "Charge controller recalibrated"],
    7: ["Refrigeration compressor replaced", "Refrigerant recharged and leak tested",
        "Evaporator fan replaced"],
    8: ["Fifth wheel coupling overhauled", "Air brake system rebuilt", "Drive axle seal replaced"],
}
ma_rows, actid = [], SEED["MaintenanceActivity"]
activity_meta = {}                                  # ActivityId -> (JobId, ActivityTypeId)
for n in range(TARGET - SEED["MaintenanceActivity"]):
    actid += 1
    job_id = R.randrange(SEED["MaintenanceJob"] + 1, jid + 1)
    workshop, vid = job_meta[job_id]
    atype = R.choice(CATEGORY_ACTIVITIES[vehicles[vid]["CategoryId"]])
    activity_meta[actid] = (job_id, atype)
    ma_rows.append([actid, job_id, atype,
                    R.choice(DIAG[atype]) if R.random() < 0.85 else None,
                    R.random() < 0.12, R.random() < 0.18])

# Mechanic bookings. Drawn from the workshop that owns the job and filtered to
# those holding the activity type's certification, unexpired today — the same
# test rules.validate_activity_assignment applies to every new booking.
certified_pool = defaultdict(list)                  # (workshop, cert) -> [mechanic]
for m in BULK_MECHANICS:
    if mechanics[m]["EmploymentStatus"] != "Active":
        continue
    for cert, issue, exp in mechanic_certs[m]:
        if exp is None or exp >= TODAY:
            certified_pool[(mechanics[m]["WorkshopId"], cert)].append(m)

aa_rows, aaid, used_pairs = [], SEED["ActivityAssignment"], set()
N_AA = TARGET - SEED["ActivityAssignment"]
attempts = 0
activity_ids = sorted(activity_meta)
while len(aa_rows) < N_AA and attempts < N_AA * 60:
    attempts += 1
    act = R.choice(activity_ids)
    job_id, atype = activity_meta[act]
    workshop, _ = job_meta[job_id]
    pool = certified_pool.get((workshop, ACTIVITY_CERT[atype]), [])
    if not pool:
        continue
    mech = R.choice(pool)
    if (act, mech) in used_pairs:
        continue
    used_pairs.add((act, mech))
    aaid += 1
    aa_rows.append([aaid, act, mech, round(R.randrange(25, 900) / 100, 2)])
assert len(aa_rows) == N_AA, len(aa_rows)

# --------------------------------------------------------------------------
# Emit, in foreign-key order.
# --------------------------------------------------------------------------
emit("Depot", ["DepotId", "DepotName", "City"], depot_rows)
emit("Workshop", ["WorkshopId", "DepotId", "WorkshopName"], workshop_rows,
     "WorkshopId mirrors DepotId — UQ_Workshop_DepotId forces 1:1")
emit("Vehicle", ["VehicleId", "RegistrationNumber", "VIN", "CategoryId", "Manufacturer",
                 "Model", "ManufactureYear", "Odometer", "Status", "DepotId"], vehicle_rows,
     "'In Use' means the vehicle has an assignment running right now")

driver_rows = []
for did in BULK_DRIVERS:
    d = drivers[did]
    slug = d["FullName"].lower().replace(" ", ".")
    driver_rows.append((
        did, f"DRV{did:03d}", d["FullName"],
        f"09{R.randrange(10_000_000, 99_999_999)}" if R.random() < 0.95 else None,
        f"{slug}.{did}@example.com" if R.random() < 0.92 else None,
        person() if R.random() < 0.88 else None,
        f"09{R.randrange(10_000_000, 99_999_999)}" if R.random() < 0.88 else None,
        d["EmploymentStatus"], d["OperationalStatus"], d["DepotId"]))
emit("Driver", ["DriverId", "DriverCode", "FullName", "PhoneNumber", "Email",
                "EmergencyContactName", "EmergencyContactPhone", "EmploymentStatus",
                "OperationalStatus", "DepotId"], driver_rows,
     "every driver with a Critical safety event is Suspended, per rules.after_create_safety_event")

emit("Mechanic", ["MechanicId", "WorkshopId", "MechanicCode", "FullName", "EmploymentStatus"],
     [(m, mechanics[m]["WorkshopId"], f"MEC{m:03d}", mechanics[m]["FullName"],
       mechanics[m]["EmploymentStatus"]) for m in BULK_MECHANICS])

emit("User", ["UserId", "Username", "Email", "PasswordHash", "RoleId", "DriverId",
              "MechanicId", "DepotId", "WorkshopId", "IsActive", "LastLoginAt"],
     user_rows, "one bcrypt hash shared across all bulk logins")

emit("DriverDepotHistory", ["HistoryId", "DriverId", "DepotId", "StartDate", "EndDate"], ddh,
     "open row (EndDate NULL) always agrees with Driver.DepotId")
emit("VehicleDepotHistory", ["HistoryId", "VehicleId", "DepotId", "StartDate", "EndDate"], vdh,
     "open row (EndDate NULL) always agrees with Vehicle.DepotId")

emit("DriverCertification", ["DriverCertId", "DriverId", "CertificationId", "IssueDate", "ExpiryDate"],
     dc_rows, "ExpiryDate mixes valid, lapsed and NULL (never expires)")
emit("MechanicCertification", ["MechanicCertId", "MechanicId", "CertificationId", "IssueDate", "ExpiryDate"],
     mc_rows, "every workshop keeps 2 valid holders of each specialist licence")

emit("SafetyEventPenaltyRule", ["RuleId", "SeverityId", "PointsDeducted", "ConditionDescription",
                                "AdditionalDeductionPoints", "EffectiveFrom", "EffectiveTo"],
     penalty_rows, "superseded 2023 versions — EffectiveTo set, so the column is not all NULL")

emit("SafetyEvent", ["SafetyEventId", "VehicleId", "DriverId", "DepotId", "EventTypeId",
                     "SeverityId", "EventTimestamp", "Odometer"], safety_events,
     "DepotId = the driver's depot; vehicle drawn from the same depot")
emit("IncidentReview", ["ReviewId", "SafetyEventId", "ReviewDate", "Reviewer", "Comments",
                        "Recommendation", "ReviewStatus"], ir_rows,
     "exactly one review per safety event")
emit("TrainingSession", ["SessionId", "DriverId", "RelatedReviewId", "SessionType", "Reason",
                         "ScheduledDate", "CompletedDate", "SessionStatus"], ts_rows,
     "coaching rows use the Reason string rules._ensure_coaching keys on")

emit("DriverSafetyScore", ["ScoreId", "DriverId", "ScoreYear", "ScoreMonth", "Score"], score_rows,
     "derived from SafetyEvent with rules.recalculate_month's arithmetic")
emit("DriverSafetyScoreDetail", ["DetailId", "ScoreId", "SeverityId", "RuleId", "EventCount",
                                 "BasePointsDeducted", "AdditionalConditionTriggered",
                                 "AdditionalPointsDeducted"], detail_rows,
     "Base = EventCount x rule points; extra only for repeat High months")

emit("VehicleAssignment", ["AssignmentId", "VehicleId", "DriverId", "StartDatetime", "EndDatetime"],
     va_rows, "closed-ended, no double booking, driver certified on the start date")

emit("PredictiveAlert", ["AlertId", "VehicleId", "AlertTypeId", "GeneratedAt", "ActionTaken"], pa_rows,
     "'Job Created' only where a MaintenanceJob really references the alert")
emit("MaintenanceJob", ["JobId", "VehicleId", "WorkshopId", "AlertId", "OpenedDate", "ClosedDate",
                        "DowntimeHours", "TotalCost"], mj_rows,
     "open jobs leave ClosedDate/DowntimeHours/TotalCost NULL; every 'Maintenance' vehicle has one")
emit("MaintenanceActivity", ["ActivityId", "JobId", "ActivityTypeId", "DiagnosticResult",
                             "RepeatFault", "WarrantyClaim"], ma_rows,
     "activity type restricted to work the vehicle's category can need")
emit("ActivityAssignment", ["AssignmentId", "ActivityId", "MechanicId", "LabourHours"], aa_rows,
     "mechanic works in the job's workshop and holds the required, unexpired certification")

# --------------------------------------------------------------------------
# Self-checks. Cheaper than loading the file to find out.
# --------------------------------------------------------------------------
assert len({r[1] for r in vehicle_rows}) == len(vehicle_rows)          # UQ RegistrationNumber
assert len({r[2] for r in vehicle_rows}) == len(vehicle_rows)          # UQ VIN
assert len({r[1] for r in user_rows}) == len(user_rows)                # UQ Username
assert all(r[7] >= 0 for r in vehicle_rows)                            # CHK Odometer
assert all(r[4] is None or r[4] > r[3] for r in dc_rows)               # CHK ExpiryDate
assert all(r[4] is None or r[4] > r[3] for r in mc_rows)
assert all(r[4] > r[3] for r in va_rows)                               # CHK EndDatetime
assert all(r[3] > 0 for r in aa_rows)                                  # CHK LabourHours
assert all(1 <= r[3] <= 12 for r in score_rows)                        # CHK ScoreMonth
assert all(r[5] is None or r[5] >= r[4] for r in mj_rows)              # CHK ClosedDate
assert all(r[4] is None or r[4] >= r[3] for r in ddh)                  # CHK EndDate
assert all(r[4] is None or r[4] >= r[3] for r in vdh)

for aid_, vid, drv, start, end in va_rows:                             # the business rules
    assert vehicles[vid]["Status"] not in UNASSIGNABLE
    assert drivers[drv]["EmploymentStatus"] == "Active"
    assert drivers[drv]["OperationalStatus"] == "Eligible"
    assert latest_score.get(drv, (None, 100.0))[1] > BLOCK_THRESHOLD
    assert qualified(drv, vehicles[vid]["CategoryId"], start.date())
for _, act, mech, _ in aa_rows:
    job_id, atype = activity_meta[act]
    assert mechanics[mech]["WorkshopId"] == job_meta[job_id][0]
    assert mechanics[mech]["EmploymentStatus"] == "Active"
    assert cert_valid_on(mechanic_certs[mech], ACTIVITY_CERT[atype], TODAY)

by_score = defaultdict(float)
for _, score_id, _, _, _, base, _, extra in detail_rows:
    by_score[score_id] += float(base) + float(extra)
for score_id, _, _, _, score in score_rows:
    assert abs(float(score) - max(0.0, 100.0 - by_score[score_id])) < 0.005

# --------------------------------------------------------------------------
table = "\n".join(f"--   {t:<24} {c}" for t, c in COUNTS.items())
header = f"""-- Generated by db/generate_bulk_data.py — every main table to about {TARGET} rows.
--
-- Runs after 02_seed.sql, which it EXTENDS rather than replaces: the demo rows
-- (admin login, DRV001, vehicle 29A-12345, ...) keep their original ids, so
-- anything that references them by id or name still resolves.
--
-- Reference tables are NOT padded to {TARGET} — a fleet has five vehicle
-- categories, not five hundred. VehicleCategory, ActivityType, EventType,
-- AlertType, SeverityLevel, Certification and Role stay at their natural
-- cardinality. Depot/Workshop grow to {N_DEPOT} so {TARGET} mechanics have somewhere to
-- work. SafetyEventPenaltyRule gains four superseded 2023 rows purely so
-- EffectiveTo is not uniformly NULL.
--
-- The data obeys the business rules in backend/app/rules.py: no double booking,
-- no uncertified driver or mechanic, every Critical safety event has its driver
-- suspended, and DriverSafetyScore is what recalculate_month would compute from
-- the events below.
--
-- Nullable "expires on" columns deliberately carry a mix of set and NULL values:
-- DriverCertification/MechanicCertification.ExpiryDate (valid / lapsed / never
-- expires), SafetyEventPenaltyRule.EffectiveTo, DriverDepotHistory.EndDate,
-- VehicleDepotHistory.EndDate, MaintenanceJob.ClosedDate and
-- TrainingSession.CompletedDate.
--
-- Row totals after this file (seed rows included):
{table}
--
-- DriverSafetyScoreDetail lands under {TARGET} for a reason: a detail row is one
-- (driver, month, severity) group, so two Low events in the same month for the
-- same driver are ONE row, not two. Those repeats are what push a score below
-- the coaching and blocking thresholds and what makes the "repeat high-severity
-- event" condition fire, so the shortfall is the cost of the details being
-- derived from the {TARGET} events rather than invented independently of them.
--
-- Vehicle.Status uses Available / In Use / Maintenance — the three values
-- vehicles.html offers, vehicles.js filters its tabs on, and rules.py reads.
--
-- Primary keys are explicit so foreign keys resolve regardless of AUTO_INCREMENT
-- state. Generated deterministically by db/generate_bulk_data.py — re-running it
-- rebuilds this file byte for byte. All bulk User rows share one bcrypt hash
-- (dev password 'driver123'); they are volume for RBAC testing, not real
-- accounts.

SET @OLD_FK = @@FOREIGN_KEY_CHECKS;
SET FOREIGN_KEY_CHECKS = 1;
"""
path = "db/init/02_seed_section2_generated.sql"  # paste into 02_seed.sql section 2
with open(path, "w") as f:
    f.write(header + "\n".join(OUT) + "\n\nSET FOREIGN_KEY_CHECKS = @OLD_FK;\n")
print(f"wrote {path}")
print(f"{sum(1 for line in OUT if line.startswith('INSERT'))} INSERT statements, "
      f"{sum(COUNTS.values()) - sum(SEED.get(t, 0) for t in COUNTS)} new rows")
for t, c in COUNTS.items():
    print(f"  {t:<26} {c}")
