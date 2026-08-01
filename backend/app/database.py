import logging
import os
import time

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine
from sqlalchemy.exc import OperationalError

DB_USER = os.getenv("MYSQL_USER", "fleet")
DB_PASSWORD = os.getenv("MYSQL_PASSWORD", "fleetpass")
DB_HOST = os.getenv("DB_HOST", "db")
DB_PORT = os.getenv("DB_PORT", "3306")
DB_NAME = os.getenv("MYSQL_DATABASE", "LogisticsCompanyDB")
logger = logging.getLogger("database")

DATABASE_URL = (
    f"mysql+pymysql://{DB_USER}:{DB_PASSWORD}@{DB_HOST}:{DB_PORT}/{DB_NAME}"
)

engine: Engine = create_engine(
    DATABASE_URL,
    pool_pre_ping=True,
    pool_recycle=3600,
    future=True,
)


def wait_for_db(max_retries: int = 30, delay: float = 2.0) -> None:
    last_error: Exception | None = None
    for attempt in range(1, max_retries + 1):
        try:
            with engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            logger.info("Database is ready (attempt %s).", attempt)
            return
        except OperationalError as exc:
            last_error = exc
            logger.warning("Waiting for database... (%s/%s)", attempt, max_retries)
            time.sleep(delay)
    raise RuntimeError(f"Database not reachable after {max_retries} attempts: {last_error}")
