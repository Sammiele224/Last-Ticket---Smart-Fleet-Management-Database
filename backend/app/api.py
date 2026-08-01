from typing import Any

import bcrypt
from fastapi import APIRouter, Body, Depends, HTTPException, status
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from .auth import get_current_user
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
        payload["PasswordHash"] = bcrypt.hashpw(pw.encode(), bcrypt.gensalt()).decode()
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
    },
    "Workshop": {
        "read": ALL_ROLES, "write": {ADMIN, DEPOT_MGR},
        "scope": {DEPOT_MGR: "DepotId", WORKSHOP_MGR: "WorkshopId"},
    },
    "Driver": {
        "read": {ADMIN, AUDITOR, DEPOT_MGR, SAFETY, DRIVER},
        "write": {ADMIN, DEPOT_MGR},
        "scope": {DEPOT_MGR: "DepotId", DRIVER: "DriverId"},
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
    },
    "IncidentReview": {"read": {ADMIN, AUDITOR, SAFETY}, "write": {ADMIN, SAFETY}, "scope": {}},
    "TrainingSession": {
        "read": {ADMIN, AUDITOR, SAFETY, DRIVER}, "write": {ADMIN, SAFETY},
        "scope": {DRIVER: "DriverId"},
    },
    "DriverSafetyScore": {
        "read": {ADMIN, AUDITOR, SAFETY, DRIVER}, "write": {ADMIN, SAFETY},
        "scope": {DRIVER: "DriverId"},
    },
    "DriverSafetyScoreDetail": {"read": {ADMIN, AUDITOR, SAFETY}, "write": {ADMIN, SAFETY}, "scope": {}},

    "VehicleAssignment": {
        "read": {ADMIN, AUDITOR, DRIVER}, "write": {ADMIN},
        "scope": {DRIVER: "DriverId"},
    },
    "PredictiveAlert": {"read": {ADMIN, AUDITOR, WORKSHOP_MGR, DEPOT_MGR}, "write": {ADMIN, WORKSHOP_MGR}, "scope": {}},

    "MaintenanceJob": {
        "read": {ADMIN, AUDITOR, WORKSHOP_MGR}, "write": {ADMIN, WORKSHOP_MGR},
        "scope": {WORKSHOP_MGR: "WorkshopId"},
    },
    "MaintenanceActivity": {"read": {ADMIN, AUDITOR, WORKSHOP_MGR}, "write": {ADMIN, WORKSHOP_MGR}, "scope": {}},
    "ActivityAssignment": {
        "read": {ADMIN, AUDITOR, WORKSHOP_MGR, MECHANIC}, "write": {ADMIN, WORKSHOP_MGR},
        "scope": {MECHANIC: "MechanicId"},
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
        if "auto_increment" in (r["EXTRA"] or "").lower():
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


def _validate_user_payload(table: str, payload: dict, *, is_create: bool) -> dict:
    if table != "User":
        return payload

    if "Username" in payload:
        username = str(payload["Username"]).strip()
        if not username:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Username is required")
        payload["Username"] = username

    if "Email" in payload:
        email = str(payload["Email"]).strip()
        if "@" not in email or "." not in email:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Email must be a valid address")
        payload["Email"] = email

    if "RoleId" in payload:
        role_id = payload["RoleId"]
        if isinstance(role_id, str) and role_id.isdigit():
            role_id = int(role_id)
        if not isinstance(role_id, int) or role_id <= 0:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "RoleId must be a positive integer")
        payload["RoleId"] = role_id

    if "Password" in payload:
        password = str(payload["Password"]).strip()
        if len(password) < 8:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Password must be at least 8 characters")
        payload["Password"] = password

    if is_create and "Password" not in payload:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Password is required for new users")

    return payload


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
    data = _validate_user_payload(table, data, is_create=True)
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
            conn.execute(text(f"INSERT INTO `{table}` ({cols}) VALUES ({binds})"), data)
            new_id = conn.execute(text("SELECT LAST_INSERT_ID()")).scalar()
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
    data = _validate_user_payload(table, data, is_create=False)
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
            sets = ", ".join(f"`{c}` = :{c}" for c in data)
            conn.execute(
                text(f"UPDATE `{table}` SET {sets} WHERE `{pk}` = :__id"),
                {**data, "__id": item_id},
            )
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
