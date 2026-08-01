import importlib
import sys
import types
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


class ParseCorsOriginsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.fastapi_module = types.ModuleType("fastapi")
        self.fastapi_module.Depends = lambda *args, **kwargs: None
        self.fastapi_module.FastAPI = lambda *args, **kwargs: types.SimpleNamespace(add_middleware=lambda *a, **k: None, include_router=lambda *a, **k: None, get=lambda *a, **k: (lambda f: f), post=lambda *a, **k: (lambda f: f))
        self.fastapi_module.HTTPException = type("HTTPException", (Exception,), {})
        self.fastapi_module.Response = object
        self.fastapi_module.status = types.SimpleNamespace(HTTP_401_UNAUTHORIZED=401, HTTP_403_FORBIDDEN=403, HTTP_404_NOT_FOUND=404, HTTP_400_BAD_REQUEST=400, HTTP_503_SERVICE_UNAVAILABLE=503, HTTP_409_CONFLICT=409, HTTP_201_CREATED=201)
        self.fastapi_module.Depends = lambda *args, **kwargs: None

        self.cors_module = types.ModuleType("fastapi.middleware.cors")
        self.cors_module.CORSMiddleware = object

        self.security_module = types.ModuleType("fastapi.security")
        self.security_module.OAuth2PasswordRequestForm = object

        self.sqlalchemy_module = types.ModuleType("sqlalchemy")
        self.sqlalchemy_module.text = lambda *args, **kwargs: None

        self.auth_module = types.ModuleType("app.auth")
        self.auth_module.authenticate_user = lambda *args, **kwargs: None
        self.auth_module.create_access_token = lambda *args, **kwargs: "token"
        self.auth_module.get_current_user = lambda *args, **kwargs: None
        self.auth_module.public_user = lambda user: user
        self.auth_module.touch_last_login = lambda *args, **kwargs: None
        self.auth_module.router = object()

        self.api_module = types.ModuleType("app.api")
        self.api_module.init_schema = lambda: None
        self.api_module.router = object()

        self.database_module = types.ModuleType("app.database")
        self.database_module.engine = object()
        self.database_module.wait_for_db = lambda *args, **kwargs: None

        sys.modules["fastapi"] = self.fastapi_module
        sys.modules["fastapi.middleware"] = types.ModuleType("fastapi.middleware")
        sys.modules["fastapi.middleware.cors"] = self.cors_module
        sys.modules["fastapi.security"] = self.security_module
        sys.modules["sqlalchemy"] = self.sqlalchemy_module
        sys.modules["app.auth"] = self.auth_module
        sys.modules["app.api"] = self.api_module
        sys.modules["app.database"] = self.database_module

        sys.modules.pop("app.main", None)
        self.main_module = importlib.import_module("app.main")

    def test_wildcard_defaults_to_star(self) -> None:
        self.assertEqual(self.main_module.parse_cors_origins("*"), ["*"])

    def test_parses_csv_and_strips_whitespace(self) -> None:
        self.assertEqual(
            self.main_module.parse_cors_origins("https://a.example.com, https://b.example.com"),
            ["https://a.example.com", "https://b.example.com"],
        )

    def test_blank_values_fall_back_to_star(self) -> None:
        self.assertEqual(self.main_module.parse_cors_origins("   "), ["*"])


if __name__ == "__main__":
    unittest.main()
