import os
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, Response, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy import text

from .auth import (
    authenticate_user,
    create_access_token,
    get_current_user,
    public_user,
    touch_last_login,
    router as auth_router,
)
from .api import init_schema, router as api_router
from .database import engine, wait_for_db


def parse_cors_origins(raw_value: str | None) -> list[str]:
    if not raw_value:
        return ["*"]

    candidates = [item.strip() for item in raw_value.split(",") if item.strip()]
    return candidates or ["*"]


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
    allow_origins=parse_cors_origins(os.getenv("CORS_ALLOWED_ORIGINS")),
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router)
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
