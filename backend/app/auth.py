import os
from datetime import datetime, timedelta, timezone

import bcrypt
import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy import text

from .database import engine

DEFAULT_SECRET = "dev-insecure-secret-change-me"
SECRET_KEY = os.getenv("JWT_SECRET", DEFAULT_SECRET)
APP_ENV = os.getenv("APP_ENV", "development").lower()
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = int(os.getenv("JWT_EXPIRE_MINUTES", "480"))

# Safe by default: never let the insecure demo secret ship to production. New
# developers won't touch auth, so make an insecure deploy fail loudly instead.
if SECRET_KEY == DEFAULT_SECRET:
    if APP_ENV == "production":
        raise RuntimeError(
            "JWT_SECRET is still the insecure default. Set a strong value "
            "(e.g. `openssl rand -hex 32`) before running with APP_ENV=production."
        )
    print(
        "[auth] WARNING: using the default insecure JWT_SECRET. Fine for local "
        "development; set JWT_SECRET (and APP_ENV=production) for any real deployment."
    )

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="api/login")

_CREDENTIALS_EXC = HTTPException(
    status_code=status.HTTP_401_UNAUTHORIZED,
    detail="Could not validate credentials",
    headers={"WWW-Authenticate": "Bearer"},
)


def verify_password(plain: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(plain.encode("utf-8"), password_hash.encode("utf-8"))
    except (ValueError, TypeError):
        return False


def hash_password(plain: str) -> str:
    """Hash a password with bcrypt; plaintext is never stored."""
    return bcrypt.hashpw(plain.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def _load_user(where_clause: str, params: dict) -> dict | None:
    sql = text(
        f"""
        SELECT u.UserId, u.Username, u.Email, u.PasswordHash, u.IsActive,
               u.RoleId, r.RoleName,
               u.DriverId, u.MechanicId, u.DepotId, u.WorkshopId
        FROM `User` u
        JOIN Role r ON r.RoleId = u.RoleId
        WHERE {where_clause}
        """
    )
    with engine.connect() as conn:
        row = conn.execute(sql, params).mappings().first()
    return dict(row) if row else None


def authenticate_user(username: str, password: str) -> dict | None:
    user = _load_user("u.Username = :username", {"username": username})
    if not user or not user["IsActive"]:
        return None
    if not verify_password(password, user["PasswordHash"]):
        return None
    return user


def create_access_token(subject: str) -> str:
    expire = datetime.now(timezone.utc) + timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    payload = {"sub": subject, "exp": expire}
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)


def touch_last_login(user_id: int) -> None:
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE `User` SET LastLoginAt = :now WHERE UserId = :id"),
            {"now": datetime.now(timezone.utc), "id": user_id},
        )


def public_user(user: dict) -> dict:
    return {
        "user_id": user["UserId"],
        "username": user["Username"],
        "email": user["Email"],
        "role": user["RoleName"],
        "scope": {
            "driver_id": user["DriverId"],
            "mechanic_id": user["MechanicId"],
            "depot_id": user["DepotId"],
            "workshop_id": user["WorkshopId"],
        },
    }


def get_current_user(token: str = Depends(oauth2_scheme)) -> dict:
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        username = payload.get("sub")
        if not username:
            raise _CREDENTIALS_EXC
    except jwt.PyJWTError:
        raise _CREDENTIALS_EXC

    user = _load_user("u.Username = :username", {"username": username})
    if not user or not user["IsActive"]:
        raise _CREDENTIALS_EXC
    return user
