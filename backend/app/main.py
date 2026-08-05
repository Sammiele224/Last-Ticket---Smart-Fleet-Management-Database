from contextlib import asynccontextmanager

from fastapi import Body, Depends, FastAPI, HTTPException, Response, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from .auth import (
    authenticate_user,
    create_access_token,
    get_current_user,
    hash_password,
    public_user,
    touch_last_login,
    verify_password,
)
from .api import init_schema, router as api_router
from .database import engine, wait_for_db


@asynccontextmanager
async def lifespan(app: FastAPI):
    wait_for_db()
    init_schema()
    yield


app = FastAPI(
    title="Smart Fleet Management API",
    description="REST API over the LogisticsCompanyDB schema.",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(api_router)


def query_all(sql: str) -> list[dict]:
    with engine.connect() as conn:
        result = conn.execute(text(sql))
        return [dict(row) for row in result.mappings()]


@app.get("/")
def root():
    return {"service": "Smart Fleet Management API", "docs": "/docs", "health": "/api/health"}


@app.get("/api/health")
def health(response: Response):
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        return {"status": "ok", "database": "up"}
    except Exception as exc:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return {"status": "degraded", "database": "down", "error": str(exc)}


@app.post("/api/login")
def login(form: OAuth2PasswordRequestForm = Depends()):
    user = authenticate_user(form.username, form.password)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    touch_last_login(user["UserId"])
    token = create_access_token(subject=user["Username"])
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": public_user(user),
    }


@app.get("/api/me")
def me(current=Depends(get_current_user)):
    """Return the currently authenticated user."""
    return public_user(current)


def _profile_text(value, label: str, max_length: int, *, required: bool = False):
    if value is None:
        if required:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, f"{label} is required")
        return None
    if not isinstance(value, str):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"{label} must be text")
    cleaned = value.strip()
    if required and not cleaned:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"{label} is required")
    if len(cleaned) > max_length:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            f"{label} must be {max_length} characters or fewer",
        )
    return cleaned or None


def _profile_email(value, label: str, *, required: bool = False):
    cleaned = _profile_text(value, label, 100, required=required)
    if cleaned is not None and (
        cleaned.count("@") != 1 or " " in cleaned or cleaned.startswith("@") or cleaned.endswith("@")
    ):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"{label} is not a valid email address")
    return cleaned


@app.put("/api/me")
def update_me(payload: dict = Body(...), current=Depends(get_current_user)):
    """Update safe fields belonging to the signed-in user only.

    Role, scope, employee codes, employment/operational state and foreign keys
    deliberately remain under administrator/manager control.
    """
    account_fields = {"account_email"}
    driver_fields = {
        "full_name", "phone_number", "driver_email",
        "emergency_contact_name", "emergency_contact_phone",
    }
    mechanic_fields = {"full_name"}
    allowed = set(account_fields)
    if current.get("DriverId") is not None:
        allowed |= driver_fields
    elif current.get("MechanicId") is not None:
        allowed |= mechanic_fields

    unknown = set(payload) - allowed
    if unknown:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            f"Unknown or protected profile field(s): {', '.join(sorted(unknown))}",
        )
    if not payload:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "No profile fields provided")

    account_email = None
    if "account_email" in payload:
        account_email = _profile_email(payload["account_email"], "Account email", required=True)

    personal_updates = {}
    if "full_name" in payload:
        personal_updates["FullName"] = _profile_text(payload["full_name"], "Full name", 100, required=True)
    if current.get("DriverId") is not None:
        driver_mapping = {
            "phone_number": ("PhoneNumber", "Phone number", 20),
            "emergency_contact_name": ("EmergencyContactName", "Emergency contact name", 100),
            "emergency_contact_phone": ("EmergencyContactPhone", "Emergency contact phone", 20),
        }
        for source, (column, label, max_length) in driver_mapping.items():
            if source in payload:
                personal_updates[column] = _profile_text(payload[source], label, max_length)
        if "driver_email" in payload:
            personal_updates["Email"] = _profile_email(payload["driver_email"], "Driver email")

    try:
        with engine.begin() as conn:
            if account_email is not None:
                conn.execute(
                    text("UPDATE `User` SET Email = :email WHERE UserId = :id"),
                    {"email": account_email, "id": current["UserId"]},
                )
            if personal_updates:
                if current.get("DriverId") is not None:
                    table, pk, person_id = "Driver", "DriverId", current["DriverId"]
                elif current.get("MechanicId") is not None:
                    table, pk, person_id = "Mechanic", "MechanicId", current["MechanicId"]
                else:
                    raise HTTPException(status.HTTP_400_BAD_REQUEST, "This account has no personal record")
                assignments = ", ".join(f"`{column}` = :{column}" for column in personal_updates)
                conn.execute(
                    text(f"UPDATE `{table}` SET {assignments} WHERE `{pk}` = :profile_id"),
                    {**personal_updates, "profile_id": person_id},
                )
    except IntegrityError:
        raise HTTPException(status.HTTP_409_CONFLICT, "That account email is already in use")

    refreshed = dict(current)
    if account_email is not None:
        refreshed["Email"] = account_email
    return public_user(refreshed)


@app.post("/api/me/password")
def change_my_password(payload: dict = Body(...), current=Depends(get_current_user)):
    """Change the signed-in user's password after verifying the current one."""
    allowed = {"current_password", "new_password"}
    unknown = set(payload) - allowed
    if unknown:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Unknown password field")
    current_password = payload.get("current_password")
    new_password = payload.get("new_password")
    if not isinstance(current_password, str) or not current_password:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Current password is required")
    if not verify_password(current_password, current["PasswordHash"]):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Current password is incorrect")
    if not isinstance(new_password, str):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "New password is required")
    new_password_bytes = new_password.encode("utf-8")
    if len(new_password_bytes) < 8:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "New password must be at least 8 characters")
    if len(new_password_bytes) > 72:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "New password must be at most 72 UTF-8 bytes")
    if verify_password(new_password, current["PasswordHash"]):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "New password must be different from the current password")

    with engine.begin() as conn:
        conn.execute(
            text("UPDATE `User` SET PasswordHash = :password_hash WHERE UserId = :id"),
            {"password_hash": hash_password(new_password), "id": current["UserId"]},
        )
    return {"message": "Password changed successfully"}


@app.get("/api/dashboard/stats")
def dashboard_stats(current=Depends(get_current_user)):
    counts = {}
    for label, table in {
        "depots": "Depot",
        "vehicles": "Vehicle",
        "drivers": "Driver",
        "workshops": "Workshop",
        "mechanics": "Mechanic",
        "open_maintenance_jobs": "MaintenanceJob",
    }.items():
        where = " WHERE ClosedDate IS NULL" if table == "MaintenanceJob" else ""
        rows = query_all(f"SELECT COUNT(*) AS n FROM {table}{where}")
        counts[label] = rows[0]["n"]
    return counts


@app.get("/api/dashboard/depots")
def dashboard_depots(current=Depends(get_current_user)):
    return query_all("SELECT DepotId, DepotName, City FROM Depot ORDER BY DepotId")


@app.get("/api/dashboard/vehicles")
def dashboard_vehicles(current=Depends(get_current_user)):
    return query_all(
        """
        SELECT v.VehicleId, v.RegistrationNumber, v.VIN, c.CategoryName,
               v.Manufacturer, v.Model, v.ManufactureYear, v.Odometer,
               v.Status, d.DepotName
        FROM Vehicle v
        JOIN VehicleCategory c ON c.CategoryId = v.CategoryId
        JOIN Depot d ON d.DepotId = v.DepotId
        ORDER BY v.VehicleId
        """
    )


@app.get("/api/dashboard/drivers")
def dashboard_drivers(current=Depends(get_current_user)):
    return query_all(
        """
        SELECT dr.DriverId, dr.DriverCode, dr.FullName, dr.PhoneNumber,
               dr.Email, dr.EmploymentStatus, dr.OperationalStatus, d.DepotName
        FROM Driver dr
        JOIN Depot d ON d.DepotId = dr.DepotId
        ORDER BY dr.DriverId
        """
    )
