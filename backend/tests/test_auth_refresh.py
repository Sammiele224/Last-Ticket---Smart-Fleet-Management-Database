import types
from datetime import datetime, timedelta

from app.auth import refresh_token


class DummyResponse:
    def __init__(self) -> None:
        self.headers = {}
        self.cookies = {}

    def set_cookie(self, *args, **kwargs) -> None:
        self.cookies = {"args": args, "kwargs": kwargs}


class DummyRequest:
    def __init__(self, token: str) -> None:
        self.cookies = {"fleet_refresh_token": token}
        self.client = types.SimpleNamespace(host="127.0.0.1")
        self.headers = {"user-agent": "pytest"}


def test_refresh_token_handles_naive_datetime_expiry(monkeypatch):
    refresh_record = {
        "RefreshTokenId": 1,
        "UserId": 2,
        "ExpiresAt": datetime.now() - timedelta(minutes=1),
        "IsRevoked": False,
        "IsPersistent": False,
    }
    user = {
        "UserId": 2,
        "Username": "admin",
        "Email": "admin@example.com",
        "PasswordHash": "x",
        "IsActive": True,
        "RoleId": 1,
        "RoleName": "Admin",
        "DriverId": None,
        "MechanicId": None,
        "DepotId": None,
        "WorkshopId": None,
    }

    monkeypatch.setattr("app.auth._get_refresh_token", lambda token: refresh_record)
    monkeypatch.setattr("app.auth._load_user_by_id", lambda user_id: user)
    monkeypatch.setattr("app.auth._revoke_refresh_token", lambda refresh_id: None)
    monkeypatch.setattr("app.auth._create_refresh_token", lambda *args, **kwargs: "new-refresh-token")
    monkeypatch.setattr("app.auth._set_refresh_cookie", lambda response, token, persistent, expires: None)
    monkeypatch.setattr("app.auth.create_access_token", lambda subject: "new-access-token")

    response = DummyResponse()
    result = refresh_token(DummyRequest("old-refresh-token"), response)

    assert result["access_token"] == "new-access-token"
    assert result["user"]["username"] == "admin"
    assert response.headers["Cache-Control"] == "no-store"
