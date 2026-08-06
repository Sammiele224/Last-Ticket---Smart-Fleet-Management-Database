from datetime import datetime
from typing import Any

from fastapi import APIRouter, Body, Depends, HTTPException, status
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from . import rules
from .auth import get_current_user, hash_password
from .database import DB_NAME, engine

ADMIN = "Admin"
AUDITOR = "Auditor"
DEPOT_MGR = "Depot Manager"
WORKSHOP_MGR = "Workshop Manager"
SAFETY = "Safety Officer"
DRIVER = "Driver"
MECHANIC = "Mechanic"

ALL_ROLES = {ADMIN, AUDITOR, DEPOT_MGR, WORKSHOP_MGR, SAFETY, DRIVER, MECHANIC}

SCOPE_ROLE_FIELD = {
    DEPOT_MGR: "DepotId",
    WORKSHOP_MGR: "WorkshopId",
    DRIVER: "DriverId",
    MECHANIC: "MechanicId",
}


def _hash_password_payload(payload: dict) -> dict:
    pw = payload.pop("Password", None)
    if pw is not None:
        payload["PasswordHash"] = hash_password(pw)
    return payload


LOOKUP = {"read": ALL_ROLES, "write": {ADMIN}, "scope": {}}

POLICY: dict[str, dict] = {
    "Depot": LOOKUP,
    "VehicleCategory": LOOKUP,
    "ActivityType": LOOKUP,
    "EventType": LOOKUP,
    "AlertType": LOOKUP,
    "SeverityLevel": LOOKUP,
    "Certification": LOOKUP,
    "VehicleCategoryRequirement": LOOKUP,
    "ActivityCertificationRequirement": LOOKUP,

    "Role": {"read": {ADMIN, AUDITOR}, "write": {ADMIN}, "scope": {}},
    "User": {
        "read": {ADMIN}, "write": {ADMIN}, "scope": {},
        "hidden": {"PasswordHash"},
        "extra_write": {"Password"},
        "write_hook": _hash_password_payload,
    },

    "Vehicle": {
        "read": ALL_ROLES, "write": {ADMIN, DEPOT_MGR},
        "scope": {DEPOT_MGR: "DepotId"},
        "after_create": rules.after_create_vehicle,
        "after_update": rules.after_update_vehicle,
    },
    "Workshop": {
        "read": ALL_ROLES, "write": {ADMIN, DEPOT_MGR},
        "scope": {DEPOT_MGR: "DepotId", WORKSHOP_MGR: "WorkshopId"},
    },
    "Driver": {
        "read": {ADMIN, AUDITOR, DEPOT_MGR, SAFETY, DRIVER},
        "write": {ADMIN, DEPOT_MGR},
        "scope": {DEPOT_MGR: "DepotId", DRIVER: "DriverId"},
        "after_create": rules.after_create_driver,
        "after_update": rules.after_update_driver,
        "validate_delete": rules.validate_driver_delete,
        "before_delete": rules.before_delete_driver,
    },
    "Mechanic": {
        "read": {ADMIN, AUDITOR, WORKSHOP_MGR, MECHANIC},
        "write": {ADMIN, WORKSHOP_MGR},
        "scope": {WORKSHOP_MGR: "WorkshopId", MECHANIC: "MechanicId"},
    },

    "DriverDepotHistory": {
        "read": {ADMIN, AUDITOR, DEPOT_MGR, DRIVER}, "write": {ADMIN, DEPOT_MGR},
        "scope": {DEPOT_MGR: "DepotId", DRIVER: "DriverId"},
    },
    "VehicleDepotHistory": {
        "read": {ADMIN, AUDITOR, DEPOT_MGR}, "write": {ADMIN, DEPOT_MGR},
        "scope": {DEPOT_MGR: "DepotId"},
    },

    "DriverCertification": {
        "read": {ADMIN, AUDITOR, SAFETY, DRIVER}, "write": {ADMIN, SAFETY},
        "scope": {DRIVER: "DriverId"},
    },
    "MechanicCertification": {
        "read": {ADMIN, AUDITOR, MECHANIC}, "write": {ADMIN},
        "scope": {MECHANIC: "MechanicId"},
    },

    "SafetyEventPenaltyRule": {"read": {ADMIN, AUDITOR, SAFETY}, "write": {ADMIN, SAFETY}, "scope": {}},
    "SafetyEvent": {
        "read": {ADMIN, AUDITOR, SAFETY, DEPOT_MGR, DRIVER},
        "write": {ADMIN, SAFETY, DEPOT_MGR},
        "scope": {DEPOT_MGR: "DepotId", DRIVER: "DriverId"},
        "after_create": rules.after_create_safety_event,
    },
    # Both carry after_update because completing either one is a route back from
    # the suspension a critical event imposed — the brief joins them with OR.
    "IncidentReview": {
        "read": {ADMIN, AUDITOR, SAFETY}, "write": {ADMIN, SAFETY}, "scope": {},
        "after_update": rules.after_update_incident_review,
    },
    "TrainingSession": {
        "read": {ADMIN, AUDITOR, SAFETY, DRIVER}, "write": {ADMIN, SAFETY},
        "scope": {DRIVER: "DriverId"},
        "after_update": rules.after_update_training_session,
    },
    "DriverSafetyScore": {
        "read": {ADMIN, AUDITOR, SAFETY, DRIVER}, "write": {ADMIN, SAFETY},
        "scope": {DRIVER: "DriverId"},
    },
    "DriverSafetyScoreDetail": {"read": {ADMIN, AUDITOR, SAFETY}, "write": {ADMIN, SAFETY}, "scope": {}},

    "VehicleAssignment": {
        "read": {ADMIN, AUDITOR, DRIVER}, "write": {ADMIN},
        "scope": {DRIVER: "DriverId"},
        "validate": rules.validate_vehicle_assignment,
    },
    "PredictiveAlert": {"read": {ADMIN, AUDITOR, WORKSHOP_MGR, DEPOT_MGR}, "write": {ADMIN, WORKSHOP_MGR}, "scope": {}},

    # MECHANIC reads both, and deliberately UNSCOPED. The brief: "Mechanics need
    # access to vehicle maintenance history, diagnostic records, previous repair
    # information." Scoping those to the mechanic's own workshop would hide
    # precisely what makes them useful — a vehicle that has moved depot carries
    # its repair history with it, and "has this fault come back?" is a question
    # about the vehicle, not about who happens to be holding it today.
    # Write stays with the workshop manager; a mechanic reads, and records their
    # labour through ActivityAssignment below.
    "MaintenanceJob": {
        "read": {ADMIN, AUDITOR, WORKSHOP_MGR, MECHANIC}, "write": {ADMIN, WORKSHOP_MGR},
        "scope": {WORKSHOP_MGR: "WorkshopId"},
        "after_create": rules.after_create_maintenance_job,
        "after_update": rules.after_update_maintenance_job,
    },
    "MaintenanceActivity": {
        "read": {ADMIN, AUDITOR, WORKSHOP_MGR, MECHANIC}, "write": {ADMIN, WORKSHOP_MGR},
        "scope": {},
    },
    "ActivityAssignment": {
        "read": {ADMIN, AUDITOR, WORKSHOP_MGR, MECHANIC}, "write": {ADMIN, WORKSHOP_MGR},
        "scope": {MECHANIC: "MechanicId"},
        "validate": rules.validate_activity_assignment,
    },
}

SLUGS: dict[str, str] = {
    "Depot": "depots",
    "VehicleCategory": "vehicle-categories",
    "ActivityType": "activity-types",
    "EventType": "event-types",
    "AlertType": "alert-types",
    "SeverityLevel": "severity-levels",
    "Certification": "certifications",
    "VehicleCategoryRequirement": "vehicle-category-requirements",
    "ActivityCertificationRequirement": "activity-certification-requirements",
    "Role": "roles",
    "User": "users",
    "Vehicle": "vehicles",
    "Workshop": "workshops",
    "Driver": "drivers",
    "Mechanic": "mechanics",
    "DriverDepotHistory": "driver-depot-history",
    "VehicleDepotHistory": "vehicle-depot-history",
    "DriverCertification": "driver-certifications",
    "MechanicCertification": "mechanic-certifications",
    "SafetyEventPenaltyRule": "safety-event-penalty-rules",
    "SafetyEvent": "safety-events",
    "IncidentReview": "incident-reviews",
    "TrainingSession": "training-sessions",
    "DriverSafetyScore": "driver-safety-scores",
    "DriverSafetyScoreDetail": "driver-safety-score-details",
    "VehicleAssignment": "vehicle-assignments",
    "PredictiveAlert": "predictive-alerts",
    "MaintenanceJob": "maintenance-jobs",
    "MaintenanceActivity": "maintenance-activities",
    "ActivityAssignment": "activity-assignments",
}

SCHEMA: dict[str, dict] = {}


def init_schema() -> None:
    sql = text(
        """
        SELECT TABLE_NAME, COLUMN_NAME, COLUMN_KEY, EXTRA
        FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = :db
        ORDER BY TABLE_NAME, ORDINAL_POSITION
        """
    )
    with engine.connect() as conn:
        rows = conn.execute(sql, {"db": DB_NAME}).mappings().all()

    tables: dict[str, dict] = {}
    for r in rows:
        t = tables.setdefault(
            r["TABLE_NAME"], {"pk": None, "auto": set(), "columns": [], "colset": set()}
        )
        col = r["COLUMN_NAME"]
        t["columns"].append(col)
        t["colset"].add(col)
        if r["COLUMN_KEY"] == "PRI":
            t["pk"] = col
        # "auto" means "the database fills this in, never accept it from a
        # client". Generated columns (IncidentReview.IsCurrent) belong here too:
        # MySQL rejects any INSERT/UPDATE that names one, so without this a
        # write carrying the column back would fail with a raw driver error.
        extra = (r["EXTRA"] or "").lower()
        if "auto_increment" in extra or "generated" in extra:
            t["auto"].add(col)
    SCHEMA.clear()
    SCHEMA.update(tables)


def _forbid():
    raise HTTPException(status.HTTP_403_FORBIDDEN, "Your role may not perform this action on this resource")


def _can(role: str, allowed: set) -> bool:
    return role == ADMIN or role in allowed


def _scope_for(table: str, policy: dict, user: dict) -> tuple[str, Any] | None:
    role = user["RoleName"]
    col = policy.get("scope", {}).get(role)
    if not col:
        return None
    return col, user.get(SCOPE_ROLE_FIELD[role])


def _visible_columns(table: str, policy: dict) -> list[str]:
    hidden = policy.get("hidden", set())
    return [c for c in SCHEMA[table]["columns"] if c not in hidden]


def _select_cols(table: str, policy: dict) -> str:
    return ", ".join(f"`{c}`" for c in _visible_columns(table, policy))


def _validate_payload(table: str, policy: dict, payload: dict) -> dict:
    schema = SCHEMA[table]
    hidden = policy.get("hidden", set())
    extra = policy.get("extra_write", set())
    writable = (schema["colset"] - schema["auto"] - hidden) | extra
    unknown = set(payload) - writable
    if unknown:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            f"Unknown or non-writable field(s): {', '.join(sorted(unknown))}",
        )
    return dict(payload)


def _fetch_row(conn, table: str, policy: dict, pk_val: Any):
    pk = SCHEMA[table]["pk"]
    row = conn.execute(
        text(f"SELECT {_select_cols(table, policy)} FROM `{table}` WHERE `{pk}` = :id"),
        {"id": pk_val},
    ).mappings().first()
    return dict(row) if row else None


def _fetch_scope_value(conn, table: str, pk_val: Any, scope_col: str):
    pk = SCHEMA[table]["pk"]
    return conn.execute(
        text(f"SELECT `{scope_col}` FROM `{table}` WHERE `{pk}` = :id"), {"id": pk_val}
    ).scalar_one_or_none()


router = APIRouter(prefix="/api", tags=["resources"])


@router.get("/resources")
def list_resources(current=Depends(get_current_user)):
    role = current["RoleName"]
    out = []
    for table, policy in POLICY.items():
        if table not in SCHEMA or not _can(role, policy["read"]):
            continue
        out.append({
            "resource": SLUGS[table],
            "table": table,
            "path": f"/api/{SLUGS[table]}",
            "can_read": True,
            "can_write": _can(role, policy["write"]),
            "scoped_by": policy.get("scope", {}).get(role),
            "primary_key": SCHEMA[table]["pk"],
        })
    return out


@router.post("/safety-scores/recalculate")
def recalculate_safety_scores(
    payload: dict = Body(default={}),
    current=Depends(get_current_user),
):
    """Rebuild monthly safety scores from the recorded safety events.

    Body: {"year": 2026, "month": 7, "driver_id": 12}. `driver_id` is optional;
    omit it to rebuild the whole fleet. Defaults to the current month.

    Scores are a derived quantity — there is no other writer — so this is
    deliberately explicit rather than a hook on SafetyEvent: one event should
    not silently rewrite a month that has already been reported on.
    """
    if not _can(current["RoleName"], {ADMIN, SAFETY}):
        _forbid()
    today = datetime.now()
    try:
        year = int(payload.get("year") or today.year)
        month = int(payload.get("month") or today.month)
        driver_id = payload.get("driver_id")
        driver_id = int(driver_id) if driver_id is not None else None
    except (TypeError, ValueError):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "year, month and driver_id must be numbers")

    with engine.begin() as conn:
        return rules.recalculate_month(conn, year, month, driver_id)


@router.get("/drivers/{driver_id}/deletion-impact", tags=["Driver"],
            summary="What deleting this driver would destroy")
def driver_deletion_impact(driver_id: int, current=Depends(get_current_user)):
    """Preflight for the delete button.

    Registered before the generic routes so it is not swallowed by
    /drivers/{item_id}. Read-only, and gated on the same permission as the
    delete it describes — telling someone what they are not allowed to do is
    itself a disclosure.
    """
    policy = POLICY["Driver"]
    if not _can(current["RoleName"], policy["write"]):
        _forbid()
    with engine.connect() as conn:
        row = _fetch_row(conn, "Driver", policy, driver_id)
        if row is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
        scope = _scope_for("Driver", policy, current)
        if scope and row.get(scope[0]) != scope[1]:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
        return rules.driver_deletion_impact(conn, driver_id)


def _list(table: str, limit: int, offset: int, current: dict):
    policy = POLICY[table]
    if not _can(current["RoleName"], policy["read"]):
        _forbid()
    limit = max(1, min(limit, 1000))
    sql = f"SELECT {_select_cols(table, policy)} FROM `{table}`"
    params: dict = {}
    scope = _scope_for(table, policy, current)
    if scope:
        col, val = scope
        if val is None:
            return []
        sql += f" WHERE `{col}` = :scope_val"
        params["scope_val"] = val
    sql += f" ORDER BY `{SCHEMA[table]['pk']}` LIMIT {limit} OFFSET {max(0, offset)}"
    with engine.connect() as conn:
        rows = conn.execute(text(sql), params).mappings().all()
    return [dict(r) for r in rows]


def _get_one(table: str, item_id: str, current: dict):
    policy = POLICY[table]
    if not _can(current["RoleName"], policy["read"]):
        _forbid()
    with engine.connect() as conn:
        row = _fetch_row(conn, table, policy, item_id)
        if row is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
        scope = _scope_for(table, policy, current)
        if scope and row.get(scope[0]) != scope[1]:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    return row


def _create(table: str, payload: dict, current: dict):
    policy = POLICY[table]
    if not _can(current["RoleName"], policy["write"]):
        _forbid()
    data = _validate_payload(table, policy, payload)
    if "write_hook" in policy:
        data = policy["write_hook"](data)

    scope = _scope_for(table, policy, current)
    if scope:
        col, val = scope
        if val is None:
            _forbid()
        data[col] = val

    if not data:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "No writable fields provided")

    cols = ", ".join(f"`{c}`" for c in data)
    binds = ", ".join(f":{c}" for c in data)
    try:
        with engine.begin() as conn:
            if "validate" in policy:
                policy["validate"](conn, data, None)
            conn.execute(text(f"INSERT INTO `{table}` ({cols}) VALUES ({binds})"), data)
            new_id = conn.execute(text("SELECT LAST_INSERT_ID()")).scalar()
            row = _fetch_row(conn, table, policy, new_id)
            # Side effects run in the SAME transaction: if escalating a critical
            # safety event fails, the event itself rolls back rather than
            # leaving the driver un-suspended and nobody the wiser.
            if "after_create" in policy:
                policy["after_create"](conn, data, row)
                row = _fetch_row(conn, table, policy, new_id)
    except IntegrityError as e:
        raise HTTPException(status.HTTP_409_CONFLICT, f"Constraint violation: {e.orig}")
    except SQLAlchemyError as e:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Database error: {e.orig if hasattr(e,'orig') else e}")
    return row


def _update(table: str, item_id: str, payload: dict, current: dict):
    policy = POLICY[table]
    if not _can(current["RoleName"], policy["write"]):
        _forbid()
    data = _validate_payload(table, policy, payload)
    if "write_hook" in policy:
        data = policy["write_hook"](data)

    pk = SCHEMA[table]["pk"]
    data.pop(pk, None)
    scope = _scope_for(table, policy, current)
    if scope:
        col, val = scope
        data[col] = val

    if not data:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "No writable fields provided")

    try:
        with engine.begin() as conn:
            existing = _fetch_row(conn, table, policy, item_id)
            if existing is None:
                raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
            if scope:
                current_scope = _fetch_scope_value(conn, table, item_id, scope[0])
                if current_scope != scope[1]:
                    raise HTTPException(status.HTTP_403_FORBIDDEN, "Outside your scope")
            if "validate" in policy:
                policy["validate"](conn, data, existing)
            sets = ", ".join(f"`{c}` = :{c}" for c in data)
            conn.execute(
                text(f"UPDATE `{table}` SET {sets} WHERE `{pk}` = :__id"),
                {**data, "__id": item_id},
            )
            row = _fetch_row(conn, table, policy, item_id)
            # Same transaction, and it receives BOTH sides of the edit: a hook
            # that reacts to a change (a depot transfer, a job being closed)
            # cannot see what changed from the new row alone.
            if "after_update" in policy:
                policy["after_update"](conn, existing, row)
                row = _fetch_row(conn, table, policy, item_id)
    except IntegrityError as e:
        raise HTTPException(status.HTTP_409_CONFLICT, f"Constraint violation: {e.orig}")
    except SQLAlchemyError as e:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Database error: {e.orig if hasattr(e,'orig') else e}")
    return row


def _delete(table: str, item_id: str, current: dict):
    policy = POLICY[table]
    if not _can(current["RoleName"], policy["write"]):
        _forbid()
    pk = SCHEMA[table]["pk"]
    scope = _scope_for(table, policy, current)
    try:
        with engine.begin() as conn:
            existing = _fetch_row(conn, table, policy, item_id)
            if existing is None:
                raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
            if scope:
                current_scope = _fetch_scope_value(conn, table, item_id, scope[0])
                if current_scope != scope[1]:
                    raise HTTPException(status.HTTP_403_FORBIDDEN, "Outside your scope")
            # Both hooks run inside the delete's own transaction. validate_delete
            # refuses rows whose children would be cascaded away silently — the
            # database cannot express "cascade, but only when there is nothing
            # worth keeping". before_delete tidies up references the FKs would
            # otherwise leave in a half-state.
            if "validate_delete" in policy:
                policy["validate_delete"](conn, existing)
            if "before_delete" in policy:
                policy["before_delete"](conn, existing)
            conn.execute(text(f"DELETE FROM `{table}` WHERE `{pk}` = :id"), {"id": item_id})
    except IntegrityError as e:
        raise HTTPException(status.HTTP_409_CONFLICT, f"Cannot delete, referenced by other records: {e.orig}")
    return {"deleted": True, "table": table, pk: item_id}


def _register(table: str, slug: str) -> None:
    def list_rows(limit: int = 500, offset: int = 0, current=Depends(get_current_user)):
        return _list(table, limit, offset, current)

    def create_row(payload: dict = Body(...), current=Depends(get_current_user)):
        return _create(table, payload, current)

    def get_row(item_id: str, current=Depends(get_current_user)):
        return _get_one(table, item_id, current)

    def update_row(item_id: str, payload: dict = Body(...), current=Depends(get_current_user)):
        return _update(table, item_id, payload, current)

    def delete_row(item_id: str, current=Depends(get_current_user)):
        return _delete(table, item_id, current)

    router.add_api_route(f"/{slug}", list_rows, methods=["GET"], tags=[table], summary=f"List {table}")
    router.add_api_route(f"/{slug}", create_row, methods=["POST"],
                         status_code=status.HTTP_201_CREATED, tags=[table], summary=f"Create {table}")
    router.add_api_route(f"/{slug}/{{item_id}}", get_row, methods=["GET"], tags=[table], summary=f"Get {table}")
    router.add_api_route(f"/{slug}/{{item_id}}", update_row, methods=["PUT"], tags=[table], summary=f"Update {table}")
    router.add_api_route(f"/{slug}/{{item_id}}", delete_row, methods=["DELETE"], tags=[table], summary=f"Delete {table}")


for _table, _slug in SLUGS.items():
    _register(_table, _slug)
