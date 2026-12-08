import asyncio
import json
import logging
import secrets
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from time import monotonic
from typing import Literal
from uuid import uuid4

from fastapi import Depends, FastAPI, Header, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.engine import Connection

from .config import settings
from .database import database_configured, database_is_durable, get_db, initialize_database, serialize_strategy, serialize_trade
from .swing_trade import SwingTradeDataError, build_swing_trade_workbook, run_swing_trade_scan
from .upstox import BANK_STOCKS, INDEXES, UpstoxClient, UpstoxError

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
logger = logging.getLogger("tradely")
SWING_EXPORT_TTL_SECONDS = 30 * 60
SWING_EXPORT_LIMIT = 5
_swing_exports: dict[str, tuple[float, str, bytes]] = {}
_swing_scan_lock = asyncio.Lock()


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def require_password(supplied: str | None) -> None:
    if not settings.dashboard_password:
        raise HTTPException(status_code=503, detail="Dashboard password is not configured")
    if not supplied or not secrets.compare_digest(supplied, settings.dashboard_password):
        raise HTTPException(status_code=401, detail="Access denied")


def empty_snapshot() -> dict:
    return {"mode": "demo", "status": "token_missing", "asOf": None, "indices": {}, "bankStocks": {}, "technicals": {}, "message": "Add a server-side Upstox access token to enable market data."}


def validate_option_symbol(symbol: str) -> str:
    normalized = symbol.upper()
    if normalized not in INDEXES or normalized == "INDIA_VIX":
        raise HTTPException(status_code=404, detail="Unknown F&O index")
    return normalized


async def snapshot() -> dict:
    if not settings.upstox_access_token:
        return empty_snapshot()
    try:
        api = UpstoxClient(settings.upstox_access_token)
        all_keys = [*INDEXES.values(), *(stock["instrument_key"] for stock in BANK_STOCKS.values())]
        data = await api.quotes(all_keys)
        try:
            technical_data = await api.ohlc(list(INDEXES.values()))
        except UpstoxError:
            # Keep valid quote snapshots even if the optional OHLC endpoint is unavailable.
            technical_data = {}

        def quote_for(key: str):
            item = next((v for v in data.values() if v.get("instrument_token") == key), None)
            if not item:
                return None
            return {"instrumentKey": item.get("instrument_token", key), "lastPrice": item.get("last_price"), "change": item.get("net_change"), "volume": item.get("volume"), "oi": item.get("oi"), "timestamp": item.get("timestamp"), "ohlc": item.get("ohlc")}

        quotes = {}
        for symbol, key in INDEXES.items():
            quote = quote_for(key)
            if quote:
                quotes[symbol] = quote
        banks = {}
        for symbol, stock in BANK_STOCKS.items():
            quote = quote_for(stock["instrument_key"])
            if quote:
                banks[symbol] = {**quote, "label": stock["label"]}
        return {"mode": "snapshot", "status": "connected", "asOf": now_iso(), "indices": quotes, "bankStocks": banks, "technicals": technical_data, "message": None}
    except UpstoxError as exc:
        return {"mode": "unavailable", "status": "upstream_error", "asOf": now_iso(), "indices": {}, "bankStocks": {}, "technicals": {}, "message": str(exc)}


@asynccontextmanager
async def lifespan(_: FastAPI):
    if not settings.dashboard_password:
        logger.warning("DASHBOARD_PASSWORD is not configured; protected routes are unavailable")
    initialize_database()
    yield


app = FastAPI(title="Tradely Index Terminal API", version="0.1.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=settings.origins, allow_credentials=False, allow_methods=["GET", "POST", "PATCH"], allow_headers=["X-Dashboard-Password", "Content-Type"])


@app.get("/api/health")
def health():
    return {"ok": True, "serverTime": now_iso(), "paperTradingConfigured": database_configured(), "paperTradingPersistent": database_is_durable()}


@app.get("/api/dashboard")
async def dashboard(x_dashboard_password: str | None = Header(default=None)):
    require_password(x_dashboard_password)
    return await snapshot()


class PaperTradeCreate(BaseModel):
    strategy: str = Field(min_length=1, max_length=80)
    instrument: str = Field(min_length=1, max_length=120)
    direction: Literal["LONG", "SHORT"]
    quantity: int = Field(gt=0, le=1_000_000)
    multiplier: float = Field(default=1, gt=0, le=1_000_000, allow_inf_nan=False)
    entry_price: float = Field(gt=0, le=1_000_000_000, allow_inf_nan=False)
    fees: float = Field(default=0, ge=0, le=1_000_000_000, allow_inf_nan=False)
    stop_loss: float | None = Field(default=None, gt=0, le=1_000_000_000, allow_inf_nan=False)
    target_price: float | None = Field(default=None, gt=0, le=1_000_000_000, allow_inf_nan=False)
    notes: str = Field(default="", max_length=2000)

    @field_validator("strategy", "instrument", "notes", mode="before")
    @classmethod
    def trim_text(cls, value):
        return value.strip() if isinstance(value, str) else value


class PaperStrategyCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    description: str = Field(default="", max_length=1000)
    entry_rules: str = Field(default="", max_length=2000)
    exit_rules: str = Field(default="", max_length=2000)
    structure: dict | None = None

    @field_validator("name", "description", "entry_rules", "exit_rules", mode="before")
    @classmethod
    def trim_text(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator("structure")
    @classmethod
    def limit_strategy_structure(cls, value):
        if value is not None and len(json.dumps(value, separators=(",", ":"))) > 25000:
            raise ValueError("Saved strategy structure is too large.")
        return value


class PaperTradeClose(BaseModel):
    exit_price: float = Field(gt=0, le=1_000_000_000, allow_inf_nan=False)


class MarginInstrument(BaseModel):
    instrument_key: str = Field(pattern=r"^NSE_FO\|[A-Za-z0-9]+$")
    quantity: int = Field(gt=0, le=10_000_000)
    transaction_type: Literal["BUY", "SELL"]
    product: Literal["D"] = "D"


class MarginEstimateRequest(BaseModel):
    instruments: list[MarginInstrument] = Field(min_length=1, max_length=8)


@app.get("/api/paper-trading/strategies")
def paper_strategies(
    x_dashboard_password: str | None = Header(default=None),
    db: Connection = Depends(get_db),
):
    require_password(x_dashboard_password)
    rows = db.execute(text("SELECT * FROM paper_strategies ORDER BY lower(name), created_at")).mappings().all()
    return {"strategies": [serialize_strategy(dict(row)) for row in rows]}


@app.post("/api/paper-trading/strategies", status_code=201)
def create_paper_strategy(
    payload: PaperStrategyCreate,
    x_dashboard_password: str | None = Header(default=None),
    db: Connection = Depends(get_db),
):
    require_password(x_dashboard_password)
    existing = db.execute(text("SELECT * FROM paper_strategies WHERE lower(name) = lower(:name)"), {"name": payload.name}).mappings().one_or_none()
    if existing is not None:
        raise HTTPException(status_code=409, detail="A saved strategy with this name already exists.")
    strategy_id = str(uuid4())
    created_at = now_iso()
    try:
        db.execute(text("""INSERT INTO paper_strategies (id, name, description, entry_rules, exit_rules, structure, created_at)
            VALUES (:id, :name, :description, :entry_rules, :exit_rules, :structure, :created_at)"""), {
            "id": strategy_id, "name": payload.name, "description": payload.description,
            "entry_rules": payload.entry_rules, "exit_rules": payload.exit_rules,
            "structure": json.dumps(payload.structure, separators=(",", ":")) if payload.structure else "",
            "created_at": created_at,
        })
    except IntegrityError as exc:
        raise HTTPException(status_code=409, detail="A saved strategy with this name already exists.") from exc
    strategy = db.execute(text("SELECT * FROM paper_strategies WHERE id = :id"), {"id": strategy_id}).mappings().one()
    return serialize_strategy(dict(strategy))


@app.get("/api/paper-trading")
def paper_trades(
    limit: int = Query(default=200, ge=1, le=500),
    x_dashboard_password: str | None = Header(default=None),
    db: Connection = Depends(get_db),
):
    require_password(x_dashboard_password)
    rows = db.execute(text("SELECT * FROM paper_trades ORDER BY opened_at DESC LIMIT :limit"), {"limit": limit}).mappings().all()
    return {"trades": [serialize_trade(dict(row)) for row in rows]}


@app.post("/api/paper-trading", status_code=201)
def create_paper_trade(
    payload: PaperTradeCreate,
    x_dashboard_password: str | None = Header(default=None),
    db: Connection = Depends(get_db),
):
    require_password(x_dashboard_password)
    if not payload.strategy or not payload.instrument:
        raise HTTPException(status_code=422, detail="Strategy and instrument are required.")
    strategy = db.execute(text("SELECT name FROM paper_strategies WHERE lower(name) = lower(:name)"), {"name": payload.strategy}).mappings().one_or_none()
    if strategy is None:
        raise HTTPException(status_code=422, detail="Choose a saved strategy before recording a paper trade.")
    trade_id = str(uuid4())
    opened_at = datetime.now(timezone.utc).isoformat()
    db.execute(text("""INSERT INTO paper_trades
        (id, strategy, instrument, direction, quantity, multiplier, entry_price, fees, stop_loss, target_price, notes, status, opened_at)
        VALUES (:id, :strategy, :instrument, :direction, :quantity, :multiplier, :entry_price, :fees, :stop_loss, :target_price, :notes, 'OPEN', :opened_at)"""),
        {"id": trade_id, "strategy": strategy["name"], "instrument": payload.instrument,
         "direction": payload.direction, "quantity": payload.quantity, "multiplier": payload.multiplier,
         "entry_price": payload.entry_price, "fees": payload.fees, "stop_loss": payload.stop_loss,
         "target_price": payload.target_price, "notes": payload.notes, "opened_at": opened_at})
    trade = db.execute(text("SELECT * FROM paper_trades WHERE id = :id"), {"id": trade_id}).mappings().one()
    return serialize_trade(dict(trade))


@app.patch("/api/paper-trading/{trade_id}/close")
def close_paper_trade(
    trade_id: str,
    payload: PaperTradeClose,
    x_dashboard_password: str | None = Header(default=None),
    db: Connection = Depends(get_db),
):
    require_password(x_dashboard_password)
    trade = db.execute(text("SELECT * FROM paper_trades WHERE id = :id"), {"id": trade_id}).mappings().one_or_none()
    if trade is None:
        raise HTTPException(status_code=404, detail="Paper trade not found.")
    if trade["status"] != "OPEN":
        raise HTTPException(status_code=409, detail="This paper trade is already closed.")
    sign = 1 if trade["direction"] == "LONG" else -1
    pnl = round((payload.exit_price - trade["entry_price"]) * trade["quantity"] * trade["multiplier"] * sign - trade["fees"], 2)
    closed_at = datetime.now(timezone.utc).isoformat()
    result = db.execute(text("UPDATE paper_trades SET exit_price = :exit_price, pnl = :pnl, status = 'CLOSED', closed_at = :closed_at WHERE id = :id AND status = 'OPEN'"),
                        {"exit_price": payload.exit_price, "pnl": pnl, "closed_at": closed_at, "id": trade_id})
    if result.rowcount != 1:
        raise HTTPException(status_code=409, detail="This paper trade was already closed.")
    trade = db.execute(text("SELECT * FROM paper_trades WHERE id = :id"), {"id": trade_id}).mappings().one()
    return serialize_trade(dict(trade))


@app.get("/api/paper-trading/performance")
def paper_trade_performance(
    x_dashboard_password: str | None = Header(default=None),
    db: Connection = Depends(get_db),
):
    require_password(x_dashboard_password)
    trades = db.execute(text("SELECT * FROM paper_trades ORDER BY closed_at ASC")).mappings().all()
    closed = [row for row in trades if row["status"] == "CLOSED" and row["pnl"] is not None]
    pnl_values = [float(row["pnl"]) for row in closed]
    wins = [value for value in pnl_values if value > 0]
    losses = [value for value in pnl_values if value < 0]
    balance = peak = max_drawdown = 0.0
    for value in pnl_values:
        balance += value
        peak = max(peak, balance)
        max_drawdown = max(max_drawdown, peak - balance)
    by_strategy: dict[str, list[float]] = {}
    for row in closed:
        by_strategy.setdefault(row["strategy"], []).append(float(row["pnl"]))
    strategies = []
    for name, values in sorted(by_strategy.items(), key=lambda item: sum(item[1]), reverse=True):
        strategy_wins = [value for value in values if value > 0]
        strategy_losses = [value for value in values if value < 0]
        strategies.append({
            "strategy": name, "closed_trades": len(values), "wins": len(strategy_wins),
            "win_rate": round(len(strategy_wins) / len(values) * 100, 1),
            "net_pnl": round(sum(values), 2),
            "average_win": round(sum(strategy_wins) / len(strategy_wins), 2) if strategy_wins else None,
            "average_loss": round(sum(strategy_losses) / len(strategy_losses), 2) if strategy_losses else None,
            "expectancy": round(sum(values) / len(values), 2),
        })
    return {
        "open_trades": sum(row["status"] == "OPEN" for row in trades),
        "closed_trades": len(closed), "wins": len(wins), "losses": len(losses),
        "breakeven": len(closed) - len(wins) - len(losses),
        "win_rate": round(len(wins) / len(closed) * 100, 1) if closed else None,
        "net_realized_pnl": round(sum(pnl_values), 2),
        "average_win": round(sum(wins) / len(wins), 2) if wins else None,
        "average_loss": round(sum(losses) / len(losses), 2) if losses else None,
        "profit_factor": round(sum(wins) / abs(sum(losses)), 2) if losses else None,
        "max_drawdown": round(max_drawdown, 2),
        "strategies": strategies,
    }


@app.get("/api/futures")
async def futures(x_dashboard_password: str | None = Header(default=None)):
    require_password(x_dashboard_password)
    if not settings.upstox_access_token:
        return {"mode": "demo", "status": "token_missing", "rows": [], "message": "Configure the server-side Upstox access token."}
    try:
        api = UpstoxClient(settings.upstox_access_token)
        symbols = [symbol for symbol in INDEXES if symbol != "INDIA_VIX"]
        results = await asyncio.gather(*(api.futures_search(symbol) for symbol in symbols))
        contracts = []
        for symbol, matches in zip(symbols, results):
            candidates = [item for item in matches if item.get("instrument_type") == "FUT" and item.get("instrument_key")]
            if candidates:
                # The API filters to current_month; prefer the earliest valid expiry returned.
                contract = sorted(candidates, key=lambda item: item.get("expiry", "9999-12-31"))[0]
                contracts.append((symbol, contract))
        quotes = await api.quotes([item["instrument_key"] for _, item in contracts]) if contracts else {}
        rows = []
        for symbol, contract in contracts:
            item = next((value for value in quotes.values() if value.get("instrument_token") == contract["instrument_key"]), None)
            if not item:
                continue
            spot = INDEXES[symbol]
            spot_item = None
            # Include spot keys in the same quote request on the next request; see request keys below.
            rows.append({"symbol": symbol, "tradingSymbol": contract.get("trading_symbol"), "expiry": contract.get("expiry"), "instrumentKey": contract["instrument_key"], "lastPrice": item.get("last_price"), "change": item.get("net_change"), "oi": item.get("oi"), "previousOi": item.get("previous_oi"), "spotKey": spot, "spot": spot_item})
        return {"mode": "snapshot", "status": "connected", "asOf": now_iso(), "rows": rows, "message": None}
    except UpstoxError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

@app.get("/api/option-chain-stock/{symbol}")
async def stock_option_chain(symbol: str, expiry: str = Query(default="current_month"), x_dashboard_password: str | None = Header(default=None)):
    require_password(x_dashboard_password)
    normalized = symbol.strip().upper()
    if not normalized or len(normalized) > 30 or not normalized.replace("&", "").replace("-", "").isalnum():
        raise HTTPException(status_code=422, detail="Enter a valid NSE F&O stock symbol, such as RELIANCE or SBIN.")
    if not settings.upstox_access_token:
        return {"mode": "demo", "status": "token_missing", "rows": [], "asOf": None, "symbol": normalized}
    try:
        api = UpstoxClient(settings.upstox_access_token)
        candidates = await api.option_underlying_search(normalized)
        match = next((item for item in candidates if item.get("segment") == "NSE_FO" and item.get("instrument_type") == "CE" and item.get("underlying_symbol", "").upper() == normalized and item.get("underlying_type") == "EQUITY" and item.get("underlying_key")), None)
        if not match:
            raise HTTPException(status_code=404, detail=f"{normalized} was not found among current NSE stock F&O contracts.")
        underlying_key = match["underlying_key"]
        rows = await api.option_chain(underlying_key, expiry)
        contracts = await api.option_contracts(underlying_key)
        matching_contract = next((item for item in contracts if item.get("expiry") == (rows[0].get("expiry") if rows else None)), None)
        return {"mode": "snapshot", "status": "connected", "rows": rows, "asOf": now_iso(), "symbol": normalized, "underlyingKey": underlying_key, "spot": rows[0].get("underlying_spot_price") if rows else None, "lotSize": matching_contract.get("lot_size") if matching_contract else None}
    except UpstoxError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.get("/api/option-chain/{symbol}")
async def option_chain(symbol: str, expiry: str = Query(default="current_month"), x_dashboard_password: str | None = Header(default=None)):
    require_password(x_dashboard_password)
    normalized = validate_option_symbol(symbol)
    if not settings.upstox_access_token:
        return {"mode": "demo", "status": "token_missing", "rows": [], "asOf": None}
    try:
        api = UpstoxClient(settings.upstox_access_token)
        rows = await api.option_chain(INDEXES[normalized], expiry)
        lot_size = None
        try:
            contracts = await api.option_contracts(INDEXES[normalized], expiry)
            actual_expiry = rows[0].get("expiry") if rows else None
            contract = next((item for item in contracts if item.get("expiry") == actual_expiry), None)
            lot_size = contract.get("lot_size") if contract else None
        except UpstoxError:
            logger.info("Option contract metadata unavailable for %s", normalized)
        return {"mode": "snapshot", "status": "connected", "rows": rows, "lotSize": lot_size, "asOf": now_iso()}
    except UpstoxError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/option-margin")
async def option_margin(payload: MarginEstimateRequest, x_dashboard_password: str | None = Header(default=None)):
    require_password(x_dashboard_password)
    if not settings.upstox_access_token:
        raise HTTPException(status_code=503, detail="Configure the server-side Upstox access token to estimate strategy margin.")
    try:
        result = await UpstoxClient(settings.upstox_access_token).post(
            "/v2/charges/margin",
            {"instruments": [instrument.model_dump() for instrument in payload.instruments]},
        )
        return {
            "mode": "snapshot",
            "source": "upstox",
            "asOf": now_iso(),
            "requiredMargin": result.get("required_margin"),
            "finalMargin": result.get("final_margin"),
            "margins": result.get("margins", []),
        }
    except UpstoxError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.get("/api/account-margin")
async def account_margin(x_dashboard_password: str | None = Header(default=None)):
    require_password(x_dashboard_password)
    if not settings.upstox_access_token:
        raise HTTPException(status_code=503, detail="Configure the server-side Upstox access token to view account margin.")
    try:
        result = await UpstoxClient(settings.upstox_access_token).get("/v3/user/get-funds-and-margin", {}, api_version="3.0")
        available = result.get("available_to_trade", {}) if isinstance(result, dict) else {}
        cash = available.get("cash_available_to_trade", {}) if isinstance(available, dict) else {}
        pledge = available.get("pledge_available_to_trade", {}) if isinstance(available, dict) else {}
        return {
            "mode": "snapshot",
            "source": "upstox",
            "asOf": now_iso(),
            "availableToTrade": available.get("total"),
            "cashAvailable": cash.get("total"),
            "pledgeAvailable": pledge.get("total"),
            "marginUsed": (cash.get("margin_used", {}) or {}).get("total"),
        }
    except UpstoxError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.websocket("/ws")
async def websocket(websocket: WebSocket):
    await websocket.accept()
    try:
        auth_frame = await asyncio.wait_for(websocket.receive_json(), timeout=5)
        password = auth_frame.get("password", "") if isinstance(auth_frame, dict) else ""
        if not settings.dashboard_password or not secrets.compare_digest(password, settings.dashboard_password):
            await websocket.close(code=1008, reason="Access denied")
            return
        while True:
            data = await snapshot()
            data["serverTime"] = now_iso()
            await websocket.send_json(data)
            await asyncio.sleep(max(5, min(settings.snapshot_interval_seconds, 60)))
    except (WebSocketDisconnect, asyncio.TimeoutError):
        return
    except Exception as exc:
        logger.warning("Dashboard WebSocket ended (%s)", type(exc).__name__)
        try:
            await websocket.close(code=1011, reason="Temporary server error")
        except Exception:
            pass

@app.get("/api/candles/{symbol}")
async def candles(
    symbol: str,
    timeframe: str = Query(default="daily", pattern="^(daily|intraday|1m|3m|5m|10m|15m|30m|1h|2h|3h|4h|1d|1w|1mo|1y)$"),
    x_dashboard_password: str | None = Header(default=None),
):
    require_password(x_dashboard_password)
    normalized = symbol.upper()
    if normalized not in INDEXES:
        raise HTTPException(status_code=404, detail="Unknown market index")
    if not settings.upstox_access_token:
        return {"mode": "demo", "status": "token_missing", "symbol": normalized, "timeframe": timeframe, "candles": [], "asOf": None}
    try:
        rows = await UpstoxClient(settings.upstox_access_token).candles(INDEXES[normalized], timeframe)
        return {"mode": "snapshot", "status": "connected", "symbol": normalized, "timeframe": timeframe, "candles": rows, "asOf": now_iso()}
    except UpstoxError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/swing-trade/scan")
async def swing_trade_scan(x_dashboard_password: str | None = Header(default=None)):
    require_password(x_dashboard_password)
    if not settings.upstox_access_token:
        raise HTTPException(
            status_code=503,
            detail="Configure the server-side Upstox access token to run a swing scan.",
        )
    if _swing_scan_lock.locked():
        raise HTTPException(status_code=409, detail="A swing scan is already running. Please wait for it to finish.")
    async with _swing_scan_lock:
        try:
            result = await run_swing_trade_scan(settings.upstox_access_token)
            filename, workbook = build_swing_trade_workbook(result)
        except SwingTradeDataError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc

        now = monotonic()
        for scan_id, (expires_at, _, _) in list(_swing_exports.items()):
            if expires_at <= now:
                del _swing_exports[scan_id]
        while len(_swing_exports) >= SWING_EXPORT_LIMIT:
            oldest = min(_swing_exports, key=lambda scan_id: _swing_exports[scan_id][0])
            del _swing_exports[oldest]

        scan_id = uuid4().hex
        _swing_exports[scan_id] = (now + SWING_EXPORT_TTL_SECONDS, filename, workbook)
        return {**result, "scanId": scan_id, "fileName": filename}


@app.get("/api/swing-trade/export/{scan_id}")
def swing_trade_export(scan_id: str, x_dashboard_password: str | None = Header(default=None)):
    require_password(x_dashboard_password)
    export = _swing_exports.get(scan_id)
    if export is None or export[0] <= monotonic():
        _swing_exports.pop(scan_id, None)
        raise HTTPException(status_code=404, detail="This scan export has expired. Run the scan again.")
    _, filename, workbook = export
    return Response(
        content=workbook,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
