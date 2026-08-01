import hashlib
import logging
import os
import smtplib
import uuid
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from json import JSONDecodeError
from urllib.parse import urlencode

import bcrypt
import jwt
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy import text

from .database import engine

DEFAULT_SECRET = "dev-insecure-secret-change-me"
SECRET_KEY = os.getenv("JWT_SECRET") or DEFAULT_SECRET
APP_ENV = os.getenv("APP_ENV", "development").lower()
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = int(os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", os.getenv("JWT_EXPIRE_MINUTES", "15")))
REFRESH_TOKEN_EXPIRE_DAYS = int(os.getenv("REFRESH_TOKEN_EXPIRE_DAYS", "7"))
PASSWORD_RESET_TOKEN_EXPIRE_MINUTES = int(os.getenv("PASSWORD_RESET_TOKEN_EXPIRE_MINUTES", "30"))
REFRESH_TOKEN_COOKIE_NAME = os.getenv("REFRESH_TOKEN_COOKIE_NAME", "fleet_refresh_token")
PASSWORD_RESET_URL = os.getenv("PASSWORD_RESET_URL", "http://localhost:8080/reset-password.html")
PASSWORD_RESET_EMAIL_FROM = os.getenv("PASSWORD_RESET_EMAIL_FROM", "no-reply@lastticket.example.com")
SMTP_HOST = os.getenv("SMTP_HOST")
SMTP_PORT = int(os.getenv("SMTP_PORT", "587"))
SMTP_USERNAME = os.getenv("SMTP_USERNAME")
SMTP_PASSWORD = os.getenv("SMTP_PASSWORD")
SMTP_USE_TLS = os.getenv("SMTP_USE_TLS", "true").lower() in ("1", "true", "yes")

if SECRET_KEY == DEFAULT_SECRET and APP_ENV == "production":
    raise RuntimeError(
        "JWT_SECRET is still the insecure default. Set a strong value "
        "(e.g. `openssl rand -hex 32`) before running with APP_ENV=production."
    )

logger = logging.getLogger("auth")

if SECRET_KEY == DEFAULT_SECRET:
    logger.warning(
        "Using the default insecure JWT_SECRET. Fine for local development; set JWT_SECRET for production."
    )

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="api/auth/login")

router = APIRouter(prefix="/api/auth", tags=["auth"])

_CREDENTIALS_EXC = HTTPException(
    status_code=status.HTTP_401_UNAUTHORIZED,
    detail="Could not validate credentials",
    headers={"WWW-Authenticate": "Bearer"},
)


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _ensure_password_reset_table() -> None:
    try:
        with engine.begin() as conn:
            conn.execute(
                text(
                    """
                    CREATE TABLE IF NOT EXISTS PasswordResetToken (
                        ResetTokenId INT AUTO_INCREMENT PRIMARY KEY,
                        UserId INT NOT NULL,
                        TokenHash VARCHAR(64) NOT NULL UNIQUE,
                        ExpiresAt DATETIME NOT NULL,
                        IsUsed BOOLEAN NOT NULL DEFAULT FALSE,
                        CreatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                        CONSTRAINT FK_PasswordResetToken_User FOREIGN KEY (UserId) REFERENCES `User`(UserId) ON DELETE CASCADE
                    )
                    """
                )
            )
    except Exception as exc:
        logger.warning("Unable to ensure PasswordResetToken table exists: %s", exc)


def _ensure_refresh_token_table() -> None:
    try:
        with engine.begin() as conn:
            conn.execute(
                text(
                    """
                    CREATE TABLE IF NOT EXISTS RefreshToken (
                        RefreshTokenId INT AUTO_INCREMENT PRIMARY KEY,
                        UserId INT NOT NULL,
                        TokenHash VARCHAR(64) NOT NULL UNIQUE,
                        ExpiresAt DATETIME NOT NULL,
                        IsRevoked BOOLEAN NOT NULL DEFAULT FALSE,
                        IsPersistent BOOLEAN NOT NULL DEFAULT FALSE,
                        CreatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                        CreatedByIp VARCHAR(45) NULL,
                        UserAgent VARCHAR(512) NULL,
                        CONSTRAINT FK_RefreshToken_User FOREIGN KEY (UserId) REFERENCES `User`(UserId) ON DELETE CASCADE
                    )
                    """
                )
            )
    except Exception as exc:
        logger.warning("Unable to ensure RefreshToken table exists: %s", exc)


def _create_password_reset_token(user_id: int) -> str:
    _ensure_password_reset_table()
    token = uuid.uuid4().hex
    token_hash = _hash_token(token)
    expires_at = datetime.now(timezone.utc) + timedelta(minutes=PASSWORD_RESET_TOKEN_EXPIRE_MINUTES)
    with engine.begin() as conn:
        conn.execute(
            text(
                """
                INSERT INTO PasswordResetToken (UserId, TokenHash, ExpiresAt, IsUsed, CreatedAt)
                VALUES (:user_id, :token_hash, :expires_at, FALSE, NOW())
                """
            ),
            {"user_id": user_id, "token_hash": token_hash, "expires_at": expires_at},
        )
    return token


def _get_password_reset_token(token: str) -> dict | None:
    _ensure_password_reset_table()
    token_hash = _hash_token(token)
    with engine.connect() as conn:
        row = conn.execute(
            text("SELECT ResetTokenId, UserId, ExpiresAt, IsUsed FROM PasswordResetToken WHERE TokenHash = :token_hash"),
            {"token_hash": token_hash},
        ).mappings().first()
    return dict(row) if row else None


def _use_password_reset_token(reset_token_id: int) -> None:
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE PasswordResetToken SET IsUsed = TRUE WHERE ResetTokenId = :id"),
            {"id": reset_token_id},
        )


def _send_password_reset_email(to_email: str, username: str, reset_link: str) -> None:
    if not SMTP_HOST:
        logger.info("SMTP not configured; skipping password reset email for %s", to_email)
        return

    message = EmailMessage()
    message["Subject"] = "Reset your fleet account password"
    message["From"] = PASSWORD_RESET_EMAIL_FROM
    message["To"] = to_email
    message.set_content(
        f"Hello {username},\n\n"
        f"Use the following link to reset your password:\n{reset_link}\n\n"
        "If you did not request this, you can ignore this message."
    )

    with smtplib.SMTP(SMTP_HOST, SMTP_PORT) as server:
        if SMTP_USE_TLS:
            server.starttls()
        if SMTP_USERNAME and SMTP_PASSWORD:
            server.login(SMTP_USERNAME, SMTP_PASSWORD)
        server.send_message(message)


def verify_password(plain: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(plain.encode("utf-8"), password_hash.encode("utf-8"))
    except (ValueError, TypeError):
        return False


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


def _load_user_by_id(user_id: int) -> dict | None:
    return _load_user("u.UserId = :user_id", {"user_id": user_id})


def authenticate_user(identifier: str, password: str) -> dict | None:
    user = _load_user(
        "(u.Username = :identifier OR u.Email = :identifier)",
        {"identifier": identifier},
    )
    if not user or not user["IsActive"]:
        return None
    if not verify_password(password, user["PasswordHash"]):
        return None
    return user


def create_access_token(subject: str) -> str:
    expire = datetime.now(timezone.utc) + timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    payload = {"sub": subject, "exp": expire}
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)


def _create_refresh_token(user_id: int, persistent: bool, expires: timedelta, created_by_ip: str | None = None, user_agent: str | None = None) -> str:
    _ensure_refresh_token_table()
    token = uuid.uuid4().hex + uuid.uuid4().hex
    token_hash = _hash_token(token)
    expires_at = datetime.now(timezone.utc) + expires
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO RefreshToken "
                "(UserId, TokenHash, ExpiresAt, IsRevoked, IsPersistent, CreatedAt, CreatedByIp, UserAgent) "
                "VALUES (:user_id, :token_hash, :expires_at, FALSE, :persistent, NOW(), :created_by_ip, :user_agent)"
            ),
            {
                "user_id": user_id,
                "token_hash": token_hash,
                "expires_at": expires_at,
                "persistent": persistent,
                "created_by_ip": created_by_ip,
                "user_agent": user_agent,
            },
        )
    return token


def _get_refresh_token(token: str) -> dict | None:
    token_hash = _hash_token(token)
    sql = text(
        "SELECT RefreshTokenId, UserId, ExpiresAt, IsRevoked, IsPersistent "
        "FROM RefreshToken WHERE TokenHash = :token_hash"
    )
    with engine.connect() as conn:
        row = conn.execute(sql, {"token_hash": token_hash}).mappings().first()
    return dict(row) if row else None


def _revoke_refresh_token(refresh_id: int) -> None:
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE RefreshToken SET IsRevoked = TRUE WHERE RefreshTokenId = :id"),
            {"id": refresh_id},
        )


def _revoke_user_refresh_tokens(user_id: int) -> None:
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE RefreshToken SET IsRevoked = TRUE WHERE UserId = :user_id"),
            {"user_id": user_id},
        )


def _set_refresh_cookie(response: Response, token: str, persistent: bool, expires: timedelta) -> None:
    cookie_kwargs = {
        "httponly": True,
        "samesite": "strict",
        "path": "/api",
        "secure": APP_ENV == "production",
    }
    if persistent:
        expiry = datetime.now(timezone.utc) + expires
        cookie_kwargs["max_age"] = int(expires.total_seconds())
        cookie_kwargs["expires"] = expiry.strftime("%a, %d %b %Y %H:%M:%S GMT")
    response.set_cookie(REFRESH_TOKEN_COOKIE_NAME, token, **cookie_kwargs)


def _clear_refresh_cookie(response: Response) -> None:
    response.delete_cookie(REFRESH_TOKEN_COOKIE_NAME, path="/api")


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


@router.post("/login")
async def login(request: Request, response: Response):
    content_type = request.headers.get("content-type", "")
    if "application/json" in content_type:
        payload = await request.json()
        identifier = payload.get("identifier") or payload.get("username")
        password = payload.get("password")
        remember_me = bool(payload.get("remember_me", False))
    else:
        form = await request.form()
        identifier = form.get("username")
        password = form.get("password")
        remember_me = bool(form.get("remember"))

    if not identifier or not password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Username/email and password are required.",
        )

    user = authenticate_user(identifier.strip(), password)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username, email, or password",
            headers={"WWW-Authenticate": "Bearer"},
        )

    access_token = create_access_token(subject=user["Username"])
    remember_duration = timedelta(days=REFRESH_TOKEN_EXPIRE_DAYS) if remember_me else timedelta(days=1)
    refresh_token = _create_refresh_token(
        user["UserId"],
        remember_me,
        remember_duration,
        request.client.host if request.client else None,
        request.headers.get("user-agent"),
    )
    _set_refresh_cookie(response, refresh_token, remember_me, remember_duration)
    touch_last_login(user["UserId"])
    response.headers["Cache-Control"] = "no-store"

    return {
        "access_token": access_token,
        "token_type": "bearer",
        "user": public_user(user),
    }


@router.post("/refresh-token")
def refresh_token(request: Request, response: Response):
    token = request.cookies.get(REFRESH_TOKEN_COOKIE_NAME)
    if not token:
        raise _CREDENTIALS_EXC

    refresh = _get_refresh_token(token)
    if not refresh or refresh["IsRevoked"]:
        raise _CREDENTIALS_EXC

    expires_at = refresh["ExpiresAt"]
    if isinstance(expires_at, datetime):
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)
        else:
            expires_at = expires_at.astimezone(timezone.utc)
        if expires_at < datetime.now(timezone.utc):
            _revoke_refresh_token(refresh["RefreshTokenId"])
            raise _CREDENTIALS_EXC
    else:
        _revoke_refresh_token(refresh["RefreshTokenId"])
        raise _CREDENTIALS_EXC

    user = _load_user_by_id(refresh["UserId"])
    if not user or not user["IsActive"]:
        raise _CREDENTIALS_EXC

    new_refresh_token = _create_refresh_token(
        user["UserId"],
        bool(refresh["IsPersistent"]),
        timedelta(days=REFRESH_TOKEN_EXPIRE_DAYS) if refresh["IsPersistent"] else timedelta(days=1),
        request.client.host if request.client else None,
        request.headers.get("user-agent"),
    )
    _revoke_refresh_token(refresh["RefreshTokenId"])
    _set_refresh_cookie(response, new_refresh_token, bool(refresh["IsPersistent"]), timedelta(days=REFRESH_TOKEN_EXPIRE_DAYS) if refresh["IsPersistent"] else timedelta(days=1))

    access_token = create_access_token(subject=user["Username"])
    response.headers["Cache-Control"] = "no-store"
    return {"access_token": access_token, "token_type": "bearer", "user": public_user(user)}


@router.post("/logout")
def logout(request: Request, response: Response):
    token = request.cookies.get(REFRESH_TOKEN_COOKIE_NAME)
    if token:
        refresh = _get_refresh_token(token)
        if refresh:
            _revoke_refresh_token(refresh["RefreshTokenId"])
    _clear_refresh_cookie(response)
    response.headers["Cache-Control"] = "no-store"
    return {"detail": "Logged out"}


@router.post("/forgot-password")
async def forgot_password(request: Request):
    try:
        payload = await request.json()
    except JSONDecodeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Request body must be valid JSON") from exc

    identifier = (payload.get("identifier") or "").strip()
    if not identifier:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please provide a username or email address.",
        )

    user = _load_user(
        "(u.Username = :identifier OR u.Email = :identifier)",
        {"identifier": identifier},
    )
    if user:
        reset_token = _create_password_reset_token(user["UserId"])
        reset_url = PASSWORD_RESET_URL
        query = urlencode({"token": reset_token})
        reset_link = f"{reset_url}?{query}"
        try:
            _send_password_reset_email(user["Email"], user["Username"], reset_link)
        except Exception as exc:
            logger.exception("Password reset email failed: %s", exc)

    return {
        "detail": "If an account exists for that username or email, password reset instructions have been sent.",
    }


@router.post("/reset-password")
async def reset_password(request: Request):
    try:
        payload = await request.json()
    except JSONDecodeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Request body must be valid JSON") from exc

    token = payload.get("token")
    password = payload.get("password")

    if not token or not password or len(password) < 8:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A valid reset token and a password with at least 8 characters are required.",
        )

    reset = _get_password_reset_token(token)
    if not reset or reset["IsUsed"] or reset["ExpiresAt"] < datetime.now(timezone.utc):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This password reset link is invalid or has expired.",
        )

    password_hash = bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE `User` SET PasswordHash = :hash WHERE UserId = :user_id"),
            {"hash": password_hash, "user_id": reset["UserId"]},
        )
    _use_password_reset_token(reset["ResetTokenId"])
    _revoke_user_refresh_tokens(reset["UserId"])

    return {"detail": "Your password has been reset. Please sign in with your new password."}
