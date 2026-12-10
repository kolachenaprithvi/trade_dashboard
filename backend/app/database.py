from __future__ import annotations

import logging
import json
import os
from collections.abc import Generator
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Connection, Engine

from .config import settings

logger = logging.getLogger("tradely.database")
_engine: Engine | None = None


def normalized_database_url() -> str:
    """Accept SQLite locally and managed PostgreSQL URLs in deployment."""
    url = settings.database_url.strip()
    if url.startswith("postgres://"):
        return "postgresql+psycopg://" + url[len("postgres://"):]
    if url.startswith("postgresql://"):
        return "postgresql+psycopg://" + url[len("postgresql://"):]
    if url.startswith("sqlite:///"):
        return url
    return ""


def _sqlite_path(url: str) -> Path | None:
    if not url.startswith("sqlite:///"):
        return None
    raw_path = url[len("sqlite:///"):]
    if not raw_path or raw_path == ":memory:":
        return None
    return Path(raw_path)


def database_configured() -> bool:
    url = normalized_database_url()
    if not url:
        return False
    if url.startswith("postgresql+"):
        return True
    path = _sqlite_path(url)
    if path is None:
        return False
    if settings.app_env.lower() == "production":
        mount = Path("/var/data")
        try:
            path.resolve().relative_to(mount)
        except (OSError, ValueError):
            return False
        return mount.is_dir() and os.access(mount, os.W_OK)
    return True


def database_is_durable() -> bool:
    url = normalized_database_url()
    if url.startswith("postgresql+"):
        return True
    return database_configured() and settings.app_env.lower() != "production"


def _get_engine() -> Engine:
    global _engine
    url = normalized_database_url()
    if not url:
        raise RuntimeError("DATABASE_URL must be a SQLite or PostgreSQL connection URL")
    if _engine is None:
        options = {"pool_pre_ping": True}
        if url.startswith("sqlite"):
            options["connect_args"] = {"check_same_thread": False, "timeout": 5}
        else:
            options["pool_size"] = 2
            options["max_overflow"] = 0
            options["pool_recycle"] = 300
        _engine = create_engine(url, **options)
    return _engine


def initialize_database() -> None:
    if not database_configured():
        logger.info("Paper trading is disabled until DATABASE_URL points to a durable database")
        return
    try:
        engine = _get_engine()
        with engine.begin() as connection:
            if engine.dialect.name == "sqlite":
                connection.exec_driver_sql("PRAGMA journal_mode = WAL")
            connection.execute(text("""
                CREATE TABLE IF NOT EXISTS paper_trades (
                    id TEXT PRIMARY KEY,
                    strategy TEXT NOT NULL,
                    instrument TEXT NOT NULL,
                    direction TEXT NOT NULL CHECK (direction IN ('LONG', 'SHORT')),
                    quantity INTEGER NOT NULL CHECK (quantity > 0),
                    multiplier DOUBLE PRECISION NOT NULL CHECK (multiplier > 0),
                    entry_price DOUBLE PRECISION NOT NULL CHECK (entry_price > 0),
                    exit_price DOUBLE PRECISION,
                    fees DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (fees >= 0),
                    stop_loss DOUBLE PRECISION,
                    target_price DOUBLE PRECISION,
                    legs TEXT NOT NULL DEFAULT '',
                    notes TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
                    pnl DOUBLE PRECISION,
                    opened_at TEXT NOT NULL,
                    closed_at TEXT
                )
            """))
            connection.execute(text("CREATE INDEX IF NOT EXISTS idx_paper_trades_opened_at ON paper_trades(opened_at)"))
            connection.execute(text("CREATE INDEX IF NOT EXISTS idx_paper_trades_strategy ON paper_trades(strategy)"))
            if engine.dialect.name == "sqlite":
                trade_columns = {row[1] for row in connection.exec_driver_sql("PRAGMA table_info(paper_trades)").all()}
                if "legs" not in trade_columns:
                    connection.exec_driver_sql("ALTER TABLE paper_trades ADD COLUMN legs TEXT NOT NULL DEFAULT ''")
            else:
                connection.execute(text("ALTER TABLE paper_trades ADD COLUMN IF NOT EXISTS legs TEXT NOT NULL DEFAULT ''"))
            connection.execute(text("""
                CREATE TABLE IF NOT EXISTS paper_strategies (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    entry_rules TEXT NOT NULL DEFAULT '',
                    exit_rules TEXT NOT NULL DEFAULT '',
                    structure TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                )
            """))
            if engine.dialect.name == "sqlite":
                strategy_columns = {row[1] for row in connection.exec_driver_sql("PRAGMA table_info(paper_strategies)").all()}
                if "structure" not in strategy_columns:
                    connection.exec_driver_sql("ALTER TABLE paper_strategies ADD COLUMN structure TEXT NOT NULL DEFAULT ''")
            else:
                connection.execute(text("ALTER TABLE paper_strategies ADD COLUMN IF NOT EXISTS structure TEXT NOT NULL DEFAULT ''"))
            connection.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS idx_paper_strategies_name_ci ON paper_strategies (lower(name))"))

            # Preserve names already used by existing ledger entries so they're selectable.
            legacy_names = connection.execute(text("SELECT DISTINCT strategy FROM paper_trades WHERE trim(strategy) <> ''")).scalars().all()
            for name in legacy_names:
                exists = connection.execute(text("SELECT 1 FROM paper_strategies WHERE lower(name) = lower(:name)"), {"name": name}).first()
                if not exists:
                    connection.execute(text("""INSERT INTO paper_strategies (id, name, created_at)
                        VALUES (:id, :name, :created_at)"""), {
                        "id": str(uuid4()), "name": name,
                        "created_at": datetime.now(timezone.utc).isoformat(),
                    })
    except Exception:
        logger.exception("Paper-trading database initialization failed")


def get_db() -> Generator[Connection, None, None]:
    if not database_configured():
        if settings.app_env.lower() == "production":
            detail = "Paper trading needs a managed PostgreSQL URL in DATABASE_URL, or SQLite mounted on a persistent /var/data disk."
        else:
            detail = "Paper-trading database is not configured. Set DATABASE_URL=sqlite:///./tradely.db in the repository-root .env file."
        raise HTTPException(status_code=503, detail=detail)
    connection = _get_engine().connect()
    transaction = connection.begin()
    try:
        yield connection
        transaction.commit()
    except Exception as exc:
        transaction.rollback()
        logger.exception("Paper-trading database request failed")
        if isinstance(exc, HTTPException):
            raise
        raise HTTPException(status_code=503, detail="Paper-trading database is temporarily unavailable.") from exc
    finally:
        connection.close()


def serialize_trade(trade) -> dict:
    result = {key: trade[key] for key in (
        "id", "strategy", "instrument", "direction", "quantity", "multiplier",
        "entry_price", "exit_price", "fees", "stop_loss", "target_price", "notes",
        "status", "pnl", "opened_at", "closed_at",
    )}
    try:
        result["legs"] = json.loads(trade["legs"]) if trade["legs"] else None
    except (KeyError, TypeError, ValueError):
        result["legs"] = None
    return result


def serialize_strategy(strategy) -> dict:
    result = {key: strategy[key] for key in (
        "id", "name", "description", "entry_rules", "exit_rules", "created_at",
    )}
    try:
        result["structure"] = json.loads(strategy["structure"]) if strategy["structure"] else None
    except (TypeError, ValueError):
        result["structure"] = None
    return result
