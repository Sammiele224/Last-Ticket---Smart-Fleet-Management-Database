"""Business rules the generic CRUD layer in api.py cannot express.

The generic layer knows about columns, foreign keys and role scopes. It does not
know that a mechanic needs a brake certification before touching a brake job, or
that a vehicle cannot be in two places at once. Those rules live here.

Three kinds of hook, all wired from POLICY in api.py:

    validate_*      runs inside the write transaction BEFORE the row lands.
                    Raises HTTPException with a message meant for the person
                    filling in the form, not for a log file.

    after_create_*  runs inside the SAME transaction after the insert, so if a
                    side effect fails the original row rolls back with it.

    recalculate_*   invoked explicitly from an endpoint, not by a write hook.

Every rule is enforced here rather than in JavaScript, because the API is
reachable directly (Swagger, curl) and a disabled button stops nobody.

TIMEZONE: assignment times arrive from the browser as naive local strings. The
containers set TZ (see docker-compose.yml) so datetime.now() here is the same
wall clock the dispatcher is reading. Without that the "not in the past" check
silently loosens by the UTC offset.
"""
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import text

# A vehicle in one of these states is off the road. 'Maintenance' is what the
# seed data and the Vehicles page use; the two longer spellings are accepted
# because the brief names them and Vehicle.Status has no enforced domain.
UNASSIGNABLE_VEHICLE_STATUS = {
    "Maintenance", "Under Maintenance", "Out of Service",
    "Awaiting Inspection",   # off the road until it passes
    "Retired",               # permanently out of the fleet
}

BLOCK_SCORE_THRESHOLD = Decimal("50")     # <= this: no new vehicle assignments
COACHING_SCORE_THRESHOLD = Decimal("75")  # <= this: coaching session required

# Clock skew between the browser and the container, not a grace period for
# backdating: one minute is far too short to slip yesterday through, but long
# enough that a correct clock a few seconds out does not reject a valid form.
CLOCK_SKEW = timedelta(minutes=1)

FOREVER = "9999-12-31 23:59:59"           # stands in for an open-ended assignment


def _fail(msg: str):
    raise HTTPException(status.HTTP_400_BAD_REQUEST, msg)


def parse_datetime(value: Any, field: str) -> datetime | None:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value
    if isinstance(value, date):
        return datetime(value.year, value.month, value.day)
    raw = str(value).replace("T", " ").strip()
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            return datetime.strptime(raw, fmt)
        except ValueError:
            continue
    _fail(f"{field} is not a valid date/time")


def _scalar(conn, sql: str, **params):
    return conn.execute(text(sql), params).scalar()


def _severity_id(conn, name: str) -> int | None:
    return _scalar(conn, "SELECT SeverityId FROM SeverityLevel WHERE SeverityName = :n", n=name)


def _latest_score(conn, driver_id: int) -> Decimal | None:
    """Most recent monthly score for a driver, newest year+month first."""
    return _scalar(conn, """
        SELECT Score FROM DriverSafetyScore
        WHERE DriverId = :d
        ORDER BY ScoreYear DESC, ScoreMonth DESC
        LIMIT 1
    """, d=driver_id)


# ---------------------------------------------------------------------------
# VehicleAssignment
# ---------------------------------------------------------------------------
def validate_vehicle_assignment(conn, data: dict, existing: dict | None) -> None:
    """Driver <-> vehicle. Ordered so the most fundamental problem is reported
    first: a dispatcher fixing a date should not first have to guess that the
    driver is also uncertified."""
    row = {**(existing or {}), **data}
    assignment_id = (existing or {}).get("AssignmentId")

    start = parse_datetime(row.get("StartDatetime"), "StartDatetime")
    end = parse_datetime(row.get("EndDatetime"), "EndDatetime")
    if start is None:
        _fail("A start date and time is required")
    # Every assignment is closed-ended (VehicleAssignment.EndDatetime is NOT
    # NULL). An open-ended booking would occupy the vehicle forever and make it
    # impossible to schedule again — see the overlap check below.
    if end is None:
        _fail("An end date and time is required — every assignment must say when the vehicle comes back")
    if end <= start:
        _fail("The assignment must end after it starts")

    # Only enforced for new assignments and for edits that actually move the
    # start — otherwise closing a running assignment (setting EndDatetime) would
    # be rejected for having a start in the past, which it always does.
    if "StartDatetime" in data and start < datetime.now() - CLOCK_SKEW:
        _fail("The assignment cannot start in the past — pick the current time or later")

    vehicle_id, driver_id = row.get("VehicleId"), row.get("DriverId")
    if vehicle_id is None or driver_id is None:
        _fail("Both a vehicle and a driver are required")

    # FOR UPDATE is the whole of transaction T-1, and it is not decoration.
    #
    # Without it, the overlap check below is a plain read: two dispatchers
    # booking the same vehicle at the same moment both SELECT, both find no
    # clash, and both INSERT. The result is a double-booked vehicle that passed
    # every rule — and MySQL cannot express "no two assignments may overlap" as
    # a constraint, so nothing downstream catches it either.
    #
    # Locking the VEHICLE row rather than the assignment rows is deliberate.
    # Every booking for a vehicle must read this row first, so the lock
    # serialises them by construction, and it holds even when the overlap query
    # matches nothing — which is the ordinary case, and exactly the case a
    # row-level lock on VehicleAssignment would not cover without relying on
    # gap-lock behaviour that varies with the index and isolation level.
    #
    # Released when api.py's `with engine.begin()` commits or rolls back.
    vehicle = conn.execute(text("""
        SELECT RegistrationNumber, Status, CategoryId FROM Vehicle
        WHERE VehicleId = :v
        FOR UPDATE
    """), {"v": vehicle_id}).mappings().first()
    if vehicle is None:
        _fail("That vehicle does not exist")
    if vehicle["Status"] in UNASSIGNABLE_VEHICLE_STATUS:
        _fail(f"{vehicle['RegistrationNumber']} is {vehicle['Status'].lower()} and cannot be assigned")

    # One vehicle, one driver, at any given moment. Two ranges overlap when each
    # starts before the other ends. Both ends are non-null, so no COALESCE is
    # needed — which is the point of requiring an end date.
    #
    # Safe as a plain read because the vehicle row above is already locked: no
    # other transaction can be between this SELECT and its INSERT.
    clash = conn.execute(text("""
        SELECT a.AssignmentId, d.FullName, a.StartDatetime, a.EndDatetime
        FROM VehicleAssignment a JOIN Driver d ON d.DriverId = a.DriverId
        WHERE a.VehicleId = :v
          AND (:self_id IS NULL OR a.AssignmentId <> :self_id)
          AND :new_start < a.EndDatetime
          AND :new_end > a.StartDatetime
        LIMIT 1
    """), {"v": vehicle_id, "self_id": assignment_id, "new_start": start, "new_end": end}).mappings().first()
    if clash:
        _fail(f"{vehicle['RegistrationNumber']} is already assigned to {clash['FullName']} "
              f"({clash['StartDatetime']:%Y-%m-%d %H:%M} → {clash['EndDatetime']:%Y-%m-%d %H:%M})")

    driver = conn.execute(text("""
        SELECT FullName, OperationalStatus, EmploymentStatus FROM Driver WHERE DriverId = :d
    """), {"d": driver_id}).mappings().first()
    if driver is None:
        _fail("That driver does not exist")
    if driver["OperationalStatus"] == "Suspended":
        _fail(f"{driver['FullName']} is suspended and cannot be assigned a vehicle")
    if driver["EmploymentStatus"] != "Active":
        _fail(f"{driver['FullName']} is not an active employee")

    score = _latest_score(conn, driver_id)
    if score is not None and Decimal(score) <= BLOCK_SCORE_THRESHOLD:
        _fail(f"{driver['FullName']} has a safety score of {Decimal(score):.0f}, at or below "
              f"{BLOCK_SCORE_THRESHOLD:.0f} — not eligible for a vehicle")

    # Certifications must be valid on the day the driver takes the vehicle out,
    # not merely valid today.
    missing = conn.execute(text("""
        SELECT c.CertificationName
        FROM VehicleCategoryRequirement r
        JOIN Certification c ON c.CertificationId = r.CertificationId
        WHERE r.CategoryId = :cat
          AND NOT EXISTS (
            SELECT 1 FROM DriverCertification dc
            WHERE dc.DriverId = :d AND dc.CertificationId = r.CertificationId
              AND dc.IssueDate <= :on_date
              AND (dc.ExpiryDate IS NULL OR dc.ExpiryDate >= :on_date))
        ORDER BY c.CertificationName
    """), {"cat": vehicle["CategoryId"], "d": driver_id, "on_date": start.date()}).scalars().all()
    if missing:
        _fail(f"{driver['FullName']} is missing the certification required for this vehicle "
              f"category: {', '.join(missing)}")


# ---------------------------------------------------------------------------
# ActivityAssignment
# ---------------------------------------------------------------------------
def validate_activity_assignment(conn, data: dict, existing: dict | None) -> None:
    """A mechanic may only be booked onto an activity they are certified for."""
    row = {**(existing or {}), **data}
    activity_id, mechanic_id = row.get("ActivityId"), row.get("MechanicId")
    if activity_id is None or mechanic_id is None:
        _fail("Both an activity and a mechanic are required")

    mechanic = conn.execute(text("""
        SELECT FullName, EmploymentStatus FROM Mechanic WHERE MechanicId = :m
    """), {"m": mechanic_id}).mappings().first()
    if mechanic is None:
        _fail("That mechanic does not exist")
    if mechanic["EmploymentStatus"] != "Active":
        _fail(f"{mechanic['FullName']} is not an active employee")

    missing = conn.execute(text("""
        SELECT c.CertificationName
        FROM MaintenanceActivity a
        JOIN ActivityCertificationRequirement r ON r.ActivityTypeId = a.ActivityTypeId
        JOIN Certification c ON c.CertificationId = r.CertificationId
        WHERE a.ActivityId = :a
          AND NOT EXISTS (
            SELECT 1 FROM MechanicCertification mc
            WHERE mc.MechanicId = :m AND mc.CertificationId = r.CertificationId
              AND (mc.ExpiryDate IS NULL OR mc.ExpiryDate >= CURDATE()))
        ORDER BY c.CertificationName
    """), {"a": activity_id, "m": mechanic_id}).scalars().all()
    if missing:
        activity = conn.execute(text("""
            SELECT t.ActivityTypeName FROM MaintenanceActivity a
            JOIN ActivityType t ON t.ActivityTypeId = a.ActivityTypeId
            WHERE a.ActivityId = :a
        """), {"a": activity_id}).scalar()
        _fail(f"{mechanic['FullName']} is not certified for {activity or 'this activity'} — "
              f"missing (or expired): {', '.join(missing)}")


# ---------------------------------------------------------------------------
# Driver deletion
# ---------------------------------------------------------------------------
# Driver is the parent of six tables and the schema disagrees with itself about
# what deleting one means. DriverDepotHistory, DriverCertification,
# TrainingSession and DriverSafetyScore are ON DELETE CASCADE — they vanish
# without a word. SafetyEvent and VehicleAssignment have no ON DELETE at all, so
# they RESTRICT and MySQL answers with a raw 1451 written for a DBA. An
# unguarded DELETE therefore either destroys an audit trail or fails
# incomprehensibly, depending on which rows happen to exist.
#
# The rule: a driver may be deleted only while they have no record of what they
# DID. Events, assignments, scores and training all block it, and the answer is
# to deactivate instead — EmploymentStatus is what every assignment check
# already reads, and the history stays readable. What remains — their depot
# placement and their certifications — describes the person rather than their
# conduct and is meaningless once the person is gone, so it goes with them,
# named in full before anyone confirms.
#
# Deleting is thus for the record typed in by mistake, which is the only case
# where destroying rows is the right answer.

_BLOCKERS = (
    ("safety event",         "SELECT COUNT(*) FROM SafetyEvent       WHERE DriverId = :d"),
    ("vehicle assignment",   "SELECT COUNT(*) FROM VehicleAssignment WHERE DriverId = :d"),
    ("monthly safety score", "SELECT COUNT(*) FROM DriverSafetyScore WHERE DriverId = :d"),
    ("training session",     "SELECT COUNT(*) FROM TrainingSession   WHERE DriverId = :d"),
)

_CASCADES = (
    ("certification",  "SELECT COUNT(*) FROM DriverCertification  WHERE DriverId = :d"),
    ("depot placement", "SELECT COUNT(*) FROM DriverDepotHistory  WHERE DriverId = :d"),
)


def _count_phrase(n: int, noun: str) -> str:
    return f"{n} {noun}" if n == 1 else f"{n} {noun}s"


def driver_deletion_impact(conn, driver_id: int) -> dict:
    """What deleting this driver would destroy, and what forbids it.

    Read-only. Exposed as an endpoint so the confirmation dialog can name the
    consequences instead of asking "are you sure?" about an unknown blast
    radius.
    """
    blocked_by = [(noun, n) for noun, sql in _BLOCKERS
                  if (n := _scalar(conn, sql, d=driver_id) or 0)]
    cascades = [(noun, n) for noun, sql in _CASCADES
                if (n := _scalar(conn, sql, d=driver_id) or 0)]
    linked_user = _scalar(conn, """
        SELECT Username FROM `User` WHERE DriverId = :d LIMIT 1
    """, d=driver_id)
    return {
        "driver_id": driver_id,
        "can_delete": not blocked_by,
        "blocked_by": [{"what": noun, "count": n} for noun, n in blocked_by],
        "will_delete": [{"what": noun, "count": n} for noun, n in cascades],
        "linked_user": linked_user,
        "reason": (
            "This driver has "
            + ", ".join(_count_phrase(n, noun) for noun, n in blocked_by)
            + " on file. That history has to stay readable, so the record cannot "
              "be deleted — deactivate the driver instead."
        ) if blocked_by else "",
    }


def validate_driver_delete(conn, row: dict) -> None:
    """Refuse a delete that would take an audit trail with it."""
    impact = driver_deletion_impact(conn, row["DriverId"])
    if not impact["can_delete"]:
        raise HTTPException(status.HTTP_409_CONFLICT,
                            f"{row.get('FullName', 'This driver')} cannot be deleted. "
                            + impact["reason"])


def before_delete_driver(conn, row: dict) -> None:
    """Retire the linked login in the same transaction as the driver.

    FK_User_Driver is ON DELETE SET NULL, which on its own leaves a Driver-role
    account whose DriverId is NULL — it still signs in, and then every list it
    asks for scopes to nothing and comes back empty. Deactivating the row keeps
    that ghost account from existing at all.
    """
    conn.execute(text("""
        UPDATE `User` SET IsActive = FALSE, DriverId = NULL WHERE DriverId = :d
    """), {"d": row["DriverId"]})


# ---------------------------------------------------------------------------
# Depot placement -> history
# ---------------------------------------------------------------------------
# Driver.DepotId and Vehicle.DepotId are a cache of "where is this now". The
# table that answers "where has it been" is the *DepotHistory pair, and nothing
# was writing to them: a transfer overwrote the current depot and the previous
# placement simply ceased to have existed.
#
# The brief is explicit that this must survive — "historical records must remain
# available even when drivers transfer depots ... vehicles are reassigned" — so
# a transfer is two writes, not one, and they belong in the same transaction as
# the edit that caused them.
#
# The invariant these keep: exactly one open row (EndDate IS NULL) per subject,
# and its DepotId equals the subject's current DepotId.

def _open_depot_history(conn, table: str, key: str, subject_id: int, depot_id: int) -> None:
    """Close the open placement, if any, and open a new one from today."""
    conn.execute(text(f"""
        UPDATE {table} SET EndDate = CURDATE()
        WHERE {key} = :id AND EndDate IS NULL
    """), {"id": subject_id})
    conn.execute(text(f"""
        INSERT INTO {table} ({key}, DepotId, StartDate) VALUES (:id, :dep, CURDATE())
    """), {"id": subject_id, "dep": depot_id})


def after_create_driver(conn, data: dict, row: dict) -> None:
    """A driver's first depot is a placement too, not an unrecorded default."""
    _open_depot_history(conn, "DriverDepotHistory", "DriverId",
                        row["DriverId"], row["DepotId"])


def after_update_driver(conn, before: dict, after: dict) -> None:
    if before.get("DepotId") == after.get("DepotId"):
        return
    _open_depot_history(conn, "DriverDepotHistory", "DriverId",
                        after["DriverId"], after["DepotId"])


def after_create_vehicle(conn, data: dict, row: dict) -> None:
    _open_depot_history(conn, "VehicleDepotHistory", "VehicleId",
                        row["VehicleId"], row["DepotId"])


def after_update_vehicle(conn, before: dict, after: dict) -> None:
    if before.get("DepotId") == after.get("DepotId"):
        return
    _open_depot_history(conn, "VehicleDepotHistory", "VehicleId",
                        after["VehicleId"], after["DepotId"])


# ---------------------------------------------------------------------------
# MaintenanceJob -> vehicle availability and downtime
# ---------------------------------------------------------------------------
# Opening a job took a vehicle into the workshop without saying so, and closing
# one left it there: a vehicle could sit at 'Maintenance' with no open job,
# invisible to dispatch. That failure reads as "we have no trucks", never as a
# database error, which is why it survived.
#
# DowntimeHours was typed into the close form by hand. It is derivable exactly
# from the two timestamps on the same row, and a stored value that disagrees
# with them is simply wrong — the audit query Q60 found two such rows in the
# generated history. Deriving it also makes the figure impossible to forget.

def _release_vehicle(conn, vehicle_id: int) -> None:
    """Put a vehicle back on the road once nothing else is holding it.

    Guarded on there being no OTHER open job: two jobs can be open on one
    vehicle, and closing the first must not advertise it as available while the
    second is still in progress.
    """
    conn.execute(text("""
        UPDATE Vehicle v SET v.Status = 'Available'
        WHERE v.VehicleId = :v
          AND v.Status = 'Maintenance'
          AND NOT EXISTS (SELECT 1 FROM MaintenanceJob j
                          WHERE j.VehicleId = :v AND j.ClosedDate IS NULL)
    """), {"v": vehicle_id})


def after_create_maintenance_job(conn, data: dict, row: dict) -> None:
    """Opening a job takes the vehicle off the road.

    Only from 'Available'. An 'In Use' vehicle is out with a driver on a booking
    that already exists, and a 'Retired' one is not coming back — overwriting
    either from here would contradict a record written somewhere else.
    """
    if row.get("ClosedDate") is not None:
        return
    conn.execute(text("""
        UPDATE Vehicle SET Status = 'Maintenance'
        WHERE VehicleId = :v AND Status = 'Available'
    """), {"v": row["VehicleId"]})


def after_update_maintenance_job(conn, before: dict, after: dict) -> None:
    """Closing a job derives its downtime and hands the vehicle back."""
    if after.get("ClosedDate") is None:
        # Re-opened: take it off the road again and drop the stale downtime.
        if before.get("ClosedDate") is not None:
            conn.execute(text("""
                UPDATE MaintenanceJob SET DowntimeHours = NULL WHERE JobId = :j
            """), {"j": after["JobId"]})
            conn.execute(text("""
                UPDATE Vehicle SET Status = 'Maintenance'
                WHERE VehicleId = :v AND Status = 'Available'
            """), {"v": after["VehicleId"]})
        return

    # Derived, not accepted from the client: the two timestamps on this row are
    # the only honest source. Rounded to two decimals to match DECIMAL(8,2).
    conn.execute(text("""
        UPDATE MaintenanceJob
        SET DowntimeHours = ROUND(TIMESTAMPDIFF(MINUTE, OpenedDate, ClosedDate) / 60, 2)
        WHERE JobId = :j
    """), {"j": after["JobId"]})
    _release_vehicle(conn, after["VehicleId"])


# ---------------------------------------------------------------------------
# SafetyEvent -> automatic escalation
# ---------------------------------------------------------------------------
def after_create_safety_event(conn, data: dict, row: dict) -> None:
    """A Critical event opens an incident review and takes the driver off the road.

    NOTE ON THE COLUMN: the brief says "set the driver's status to Inactive", but
    Driver has two status columns. EmploymentStatus ('Active'/'Inactive') means
    "still employed here" — wrong for a safety incident. OperationalStatus
    ('Eligible'/'Suspended') is the one every assignment check already reads, so
    suspending there is what actually blocks new VehicleAssignments. That is what
    this does; EmploymentStatus is left alone.
    """
    critical = _severity_id(conn, "Critical")
    if critical is None or row.get("SeverityId") != critical:
        return

    event_id, driver_id = row["SafetyEventId"], row["DriverId"]

    # Only open a review if none is live — re-running must not create duplicates,
    # and UQ_IncidentReview_Current would reject it anyway.
    already = _scalar(conn, """
        SELECT ReviewId FROM IncidentReview
        WHERE SafetyEventId = :e AND SupersededAt IS NULL LIMIT 1
    """, e=event_id)
    if not already:
        conn.execute(text("""
            INSERT INTO IncidentReview
                (SafetyEventId, ReviewDate, Reviewer, Comments, ReviewStatus)
            VALUES (:e, CURDATE(), 'System (automatic)',
                    'Opened automatically: critical safety event recorded.', 'Pending')
        """), {"e": event_id})

    conn.execute(text("""
        UPDATE Driver SET OperationalStatus = 'Suspended'
        WHERE DriverId = :d AND OperationalStatus <> 'Suspended'
    """), {"d": driver_id})


# ---------------------------------------------------------------------------
# Lifting the suspension a critical event imposed
# ---------------------------------------------------------------------------
# The brief, page 6: a driver suspended by a critical event is unable to be
# assigned "until the review has been completed OR he completes the safety
# training". Two independent ways back, and the OR is the brief's, not a
# simplification — either one is enough on its own.
#
# after_create_safety_event puts the suspension on. These take it off, and
# without them it can only be cleared by editing the driver by hand, which is
# how a suspension outlives the process that justified it.
#
# Only OperationalStatus is touched. A driver whose safety score is at or below
# 50 is still refused an assignment by validate_vehicle_assignment — a different
# rule, checked separately, and lifting one must not quietly lift the other.

# The session types that are a response to an incident. Refresher and Onboarding
# are routine, and completing induction should not end a safety suspension.
REMEDIAL_SESSION_TYPES = {"Coaching", "Remedial"}


def _session_completed(row: dict | None) -> bool:
    if not row:
        return False
    return row.get("SessionStatus") == "Completed" or row.get("CompletedDate") is not None


def _reinstate(conn, driver_id: int) -> None:
    """Return a suspended driver to the road. No-op if they are not suspended."""
    conn.execute(text("""
        UPDATE Driver SET OperationalStatus = 'Eligible'
        WHERE DriverId = :d AND OperationalStatus = 'Suspended'
    """), {"d": driver_id})


def after_update_incident_review(conn, before: dict, after: dict) -> None:
    """Completing the review clears the suspension it was opened for.

    Guarded on there being no OTHER unresolved critical review: a driver can
    collect two critical events, and closing the first must not put them back
    on the road while the second is still open. Superseded reviews are excluded
    — a retired finding is not outstanding work.
    """
    if after.get("ReviewStatus") != "Completed" or before.get("ReviewStatus") == "Completed":
        return

    driver_id = _scalar(conn, """
        SELECT DriverId FROM SafetyEvent WHERE SafetyEventId = :e
    """, e=after["SafetyEventId"])
    if driver_id is None:
        return

    outstanding = _scalar(conn, """
        SELECT COUNT(*)
        FROM IncidentReview  r
        JOIN SafetyEvent     e ON e.SafetyEventId = r.SafetyEventId
        JOIN SeverityLevel   s ON s.SeverityId    = e.SeverityId
        WHERE e.DriverId       = :d
          AND s.SeverityName   = 'Critical'
          AND r.SupersededAt IS NULL
          AND r.ReviewStatus  <> 'Completed'
    """, d=driver_id) or 0
    if outstanding == 0:
        _reinstate(conn, driver_id)


def after_update_training_session(conn, before: dict, after: dict) -> None:
    """Completing safety training clears the suspension.

    Deliberately NOT guarded on the review, because the brief joins the two with
    OR: training completed is a route back on its own. A driver who has done the
    coaching is not held on the road-side of a review that has not been written
    up yet.
    """
    if not _session_completed(after) or _session_completed(before):
        return
    if after.get("SessionType") not in REMEDIAL_SESSION_TYPES:
        return
    _reinstate(conn, after["DriverId"])


# ---------------------------------------------------------------------------
# Monthly safety scores
# ---------------------------------------------------------------------------
# The brief's Event Penalties table (page 7), transcribed exactly:
#
#   Severity   Points   Condition                                  Additional
#   Low          -2     More than 3 speeding events in a month        -10
#   Medium       -5     More than 2 fatigue warnings in a month       -15
#   High        -10     Any critical event                            -10
#   Critical    -20     —                                              —
#
# Every condition is a fact about the DRIVER'S MONTH, not about the severity
# bucket it is printed beside: "more than 3 speeding events" counts speeding
# events of any severity. So the conditions are evaluated once per driver-month
# and then matched to the rule that carries them.
#
# The consequence worth stating: a condition can fire for a severity the driver
# has no events in. A driver with four Medium-severity speeding events and no
# Low events still trips "more than 3 speeding events in a month", so the Low
# rule contributes its -10 with an event count of zero. Requiring a Low event
# first would make the deduction depend on how the speeding happened to be
# graded, which is not what the table says.
CONDITION_SPEEDING = "More than 3 speeding events in a month"
CONDITION_FATIGUE = "More than 2 fatigue warnings in a month"
CONDITION_CRITICAL = "Any critical event"


def _month_context(conn, period_start: datetime, period_end: datetime,
                   driver_id: int | None) -> dict[int, dict]:
    """Per-driver counts the penalty conditions are asked about.

    One pass over the month, keyed by driver, rather than three correlated
    subqueries per driver per rule.
    """
    rows = conn.execute(text("""
        SELECT e.DriverId,
               SUM(t.EventTypeName = 'Excessive Speeding') AS Speeding,
               SUM(t.EventTypeName = 'Fatigue Warning')    AS Fatigue,
               SUM(s.SeverityName  = 'Critical')           AS Critical_
        FROM SafetyEvent   e
        JOIN EventType     t ON t.EventTypeId = e.EventTypeId
        JOIN SeverityLevel s ON s.SeverityId  = e.SeverityId
        WHERE e.EventTimestamp >= :ps AND e.EventTimestamp < :pe
          AND (:drv IS NULL OR e.DriverId = :drv)
        GROUP BY e.DriverId
    """), {"ps": period_start, "pe": period_end, "drv": driver_id}).mappings().all()
    return {r["DriverId"]: {"speeding": int(r["Speeding"] or 0),
                            "fatigue": int(r["Fatigue"] or 0),
                            "critical": int(r["Critical_"] or 0)} for r in rows}


def _additional_condition_met(condition: str | None, ctx: dict) -> bool:
    """Does this rule's extra deduction apply to this driver's month?

    ConditionDescription is free text and cannot be evaluated generically, so
    the three the brief defines are matched explicitly. An unrecognised
    condition returns False rather than guessing — a rule nobody has taught the
    engine about must not silently deduct points.
    """
    if condition == CONDITION_SPEEDING:
        return ctx["speeding"] > 3
    if condition == CONDITION_FATIGUE:
        return ctx["fatigue"] > 2
    if condition == CONDITION_CRITICAL:
        return ctx["critical"] > 0
    return False


def recalculate_month(conn, year: int, month: int, driver_id: int | None = None) -> dict:
    """Rebuild DriverSafetyScore + DriverSafetyScoreDetail for one month.

    Score starts at 100 and loses the penalty rule's points per event, plus the
    rule's additional deduction when its condition is met. Idempotent: details
    for the period are replaced, not appended, so running it twice is safe.
    """
    if not 1 <= month <= 12:
        _fail("month must be between 1 and 12")
    period_start = datetime(year, month, 1)
    period_end = datetime(year + (month == 12), (month % 12) + 1, 1)

    # The rule version in force during this period, newest first per severity.
    rules: dict[int, dict] = {}
    for r in conn.execute(text("""
        SELECT r.RuleId, r.SeverityId, s.SeverityName, r.PointsDeducted,
               r.ConditionDescription, r.AdditionalDeductionPoints
        FROM SafetyEventPenaltyRule r
        JOIN SeverityLevel s ON s.SeverityId = r.SeverityId
        WHERE r.EffectiveFrom < :pe AND (r.EffectiveTo IS NULL OR r.EffectiveTo >= :ps)
        ORDER BY r.SeverityId, r.EffectiveFrom DESC
    """), {"ps": period_start, "pe": period_end}).mappings():
        rules.setdefault(r["SeverityId"], dict(r))

    context = _month_context(conn, period_start, period_end, driver_id)
    no_events = {"speeding": 0, "fatigue": 0, "critical": 0}

    buckets = conn.execute(text("""
        SELECT DriverId, SeverityId, COUNT(*) AS EventCount
        FROM SafetyEvent
        WHERE EventTimestamp >= :ps AND EventTimestamp < :pe
          AND (:drv IS NULL OR DriverId = :drv)
        GROUP BY DriverId, SeverityId
    """), {"ps": period_start, "pe": period_end, "drv": driver_id}).mappings().all()

    # Every active driver is scored, not only those with events. A clean month
    # is a 100, and skipping the quiet drivers would leave a stale score from an
    # earlier run standing in for the current one — the row would then contradict
    # the events it claims to summarise. Drivers who have left still get scored
    # for a period they had events in.
    per_driver: dict[int, list] = {
        d: [] for d in conn.execute(text("""
            SELECT DriverId FROM Driver
            WHERE EmploymentStatus = 'Active' AND (:drv IS NULL OR DriverId = :drv)
        """), {"drv": driver_id}).scalars().all()
    }
    for b in buckets:
        per_driver.setdefault(b["DriverId"], []).append(b)

    scored = coaching_created = 0
    for drv, rows in per_driver.items():
        ctx = context.get(drv, no_events)
        counts = {b["SeverityId"]: int(b["EventCount"]) for b in rows}
        details, total = [], Decimal("0")

        # Every rule in force is considered, not only the severities this driver
        # has events in — a condition is a fact about the month and can fire on a
        # bucket with an event count of zero. See the note on the brief's table.
        for severity_id, rule in rules.items():
            count = counts.get(severity_id, 0)
            base = Decimal(rule["PointsDeducted"]) * count
            extra = Decimal("0")
            triggered = False
            if rule["AdditionalDeductionPoints"] is not None:
                triggered = _additional_condition_met(rule["ConditionDescription"], ctx)
                if triggered:
                    extra = Decimal(rule["AdditionalDeductionPoints"])
            if count == 0 and not triggered:
                continue                            # nothing happened, nothing to record
            total += base + extra
            details.append((severity_id, rule["RuleId"], count, base, triggered, extra))

        score = max(Decimal("0"), Decimal("100") - total)

        conn.execute(text("""
            INSERT INTO DriverSafetyScore (DriverId, ScoreYear, ScoreMonth, Score)
            VALUES (:d, :y, :m, :s)
            ON DUPLICATE KEY UPDATE Score = VALUES(Score), CalculatedAt = CURRENT_TIMESTAMP
        """), {"d": drv, "y": year, "m": month, "s": score})
        score_id = _scalar(conn, """
            SELECT ScoreId FROM DriverSafetyScore
            WHERE DriverId = :d AND ScoreYear = :y AND ScoreMonth = :m
        """, d=drv, y=year, m=month)

        conn.execute(text("DELETE FROM DriverSafetyScoreDetail WHERE ScoreId = :s"), {"s": score_id})
        for sev, rule_id, count, base, triggered, extra in details:
            conn.execute(text("""
                INSERT INTO DriverSafetyScoreDetail
                    (ScoreId, SeverityId, RuleId, EventCount, BasePointsDeducted,
                     AdditionalConditionTriggered, AdditionalPointsDeducted)
                VALUES (:sc, :sev, :r, :c, :b, :t, :a)
            """), {"sc": score_id, "sev": sev, "r": rule_id, "c": count,
                   "b": base, "t": triggered, "a": extra})
        scored += 1

        if score <= COACHING_SCORE_THRESHOLD and _ensure_coaching(conn, drv, year, month, score):
            coaching_created += 1

    return {"year": year, "month": month, "drivers_scored": scored,
            "coaching_sessions_created": coaching_created}


def _ensure_coaching(conn, driver_id: int, year: int, month: int, score: Decimal) -> bool:
    """Book mandatory coaching for a driver at or below the coaching threshold.

    Keyed on driver + period, deliberately NOT on the score: a month that is
    recalculated after more events come in would otherwise book a second session
    for the same period just because the number moved. One bad month, one
    coaching session.
    """
    reason = f"Mandatory coaching: safety score at or below " \
             f"{COACHING_SCORE_THRESHOLD:.0f} for {year}-{month:02d}"
    if _scalar(conn, """
        SELECT SessionId FROM TrainingSession WHERE DriverId = :d AND Reason = :r LIMIT 1
    """, d=driver_id, r=reason):
        return False
    conn.execute(text("""
        INSERT INTO TrainingSession
            (DriverId, SessionType, Reason, ScheduledDate, SessionStatus)
        VALUES (:d, 'Coaching', :r, DATE_ADD(CURDATE(), INTERVAL 14 DAY), 'Scheduled')
    """), {"d": driver_id, "r": reason})
    return True
