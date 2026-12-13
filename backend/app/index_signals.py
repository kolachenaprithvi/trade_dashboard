"""Experimental, research-only intraday index direction signals."""

import asyncio
import logging
import math
import time
from datetime import date, datetime, timedelta
from urllib.parse import quote
from zoneinfo import ZoneInfo

import httpx
import numpy as np
import pandas as pd

from .upstox import INDEXES, UpstoxClient

logger = logging.getLogger(__name__)
IST = ZoneInfo("Asia/Kolkata")
BASE = "https://api.upstox.com"
LOOKBACK_DAYS = 730
CHUNK_DAYS = 89
FORWARD_BARS = 4
MIN_TRAINING_ROWS = 500
ALERT_CONFIDENCE = 0.65
MIN_VALIDATION_SIGNALS = 20
MIN_VALIDATION_PRECISION = 0.58
_CACHE_TTL = 15 * 60
_HISTORY_TTL = 6 * 60 * 60
_cache: dict[str, tuple[float, dict]] = {}
_history_cache: dict[str, tuple[float, pd.DataFrame]] = {}
_lock = asyncio.Lock()
_next_request_at = 0.0


def _frame(candles: list) -> pd.DataFrame:
    if not candles:
        return pd.DataFrame(columns=["timestamp", "open", "high", "low", "close", "volume"])
    data = pd.DataFrame(candles, columns=["timestamp", "open", "high", "low", "close", "volume", "oi"])
    data["timestamp"] = pd.to_datetime(data["timestamp"], utc=True).dt.tz_convert(IST)
    for col in ["open", "high", "low", "close", "volume"]:
        data[col] = pd.to_numeric(data[col], errors="coerce")
    return data.dropna(subset=["timestamp", "open", "high", "low", "close"]).drop_duplicates("timestamp").sort_values("timestamp").reset_index(drop=True)


async def _candles(token: str, key: str, start: date, end: date) -> pd.DataFrame:
    global _next_request_at
    delay = _next_request_at - time.monotonic()
    if delay > 0:
        await asyncio.sleep(delay)
    _next_request_at = time.monotonic() + 0.5
    encoded = quote(key, safe="")
    url = f"{BASE}/v3/historical-candle/{encoded}/minutes/75/{end.isoformat()}/{start.isoformat()}"
    try:
        async with httpx.AsyncClient(timeout=20) as client:
            response = await client.get(url, headers={"Accept": "application/json", "Authorization": f"Bearer {token}"})
        if response.status_code >= 400:
            logger.warning("Index model candle request returned HTTP %s", response.status_code)
            raise ValueError(f"Upstox returned HTTP {response.status_code} for model candles")
        payload = response.json()
    except httpx.HTTPError as exc:
        raise ValueError("Upstox is temporarily unavailable for index model candles") from exc
    if not isinstance(payload, dict) or payload.get("status") != "success":
        raise ValueError("Upstox returned an unsuccessful index candle response")
    return _frame(payload.get("data", {}).get("candles", []))


async def _history(token: str, key: str, end: date) -> pd.DataFrame:
    cached = _history_cache.get(key)
    if cached and time.monotonic() - cached[0] < _HISTORY_TTL:
        recent = await _candles(token, key, end - timedelta(days=CHUNK_DAYS), end)
        combined = pd.concat([cached[1], recent], ignore_index=True).drop_duplicates("timestamp").sort_values("timestamp").reset_index(drop=True)
        _history_cache[key] = (time.monotonic(), combined)
        return combined
    start = end - timedelta(days=LOOKBACK_DAYS)
    cursor = start
    chunks = []
    while cursor <= end:
        chunk_end = min(cursor + timedelta(days=CHUNK_DAYS), end)
        candles = await _candles(token, key, cursor, chunk_end)
        if not candles.empty:
            chunks.append(candles)
        cursor = chunk_end + timedelta(days=1)
    if not chunks:
        return _frame([])
    combined = pd.concat(chunks, ignore_index=True).drop_duplicates("timestamp").sort_values("timestamp").reset_index(drop=True)
    _history_cache[key] = (time.monotonic(), combined)
    return combined


def _indicators(index: pd.DataFrame, vix: pd.DataFrame) -> tuple[np.ndarray, np.ndarray, list[str], np.ndarray]:
    frame = index.copy()
    close = frame["close"].astype(float)
    previous = close.shift(1)
    true_range = pd.concat([(frame["high"] - frame["low"]), (frame["high"] - previous).abs(), (frame["low"] - previous).abs()], axis=1).max(axis=1)
    atr = true_range.rolling(14).mean()
    delta = close.diff()
    gain = delta.clip(lower=0).rolling(14).mean()
    loss = -delta.clip(upper=0).rolling(14).mean()
    rsi = 100 - 100 / (1 + gain / loss.replace(0, np.nan))
    features = pd.DataFrame(index=frame.index)
    for period in [1, 2, 4, 8]:
        features[f"return_{period}"] = close.pct_change(period)
    for period in [8, 21, 50]:
        ema = close.ewm(span=period, adjust=False, min_periods=period).mean()
        features[f"ema_gap_{period}"] = close / ema - 1
    features["rsi14"] = rsi / 100
    features["atr_percent"] = atr / close
    features["range_percent"] = (frame["high"] - frame["low"]) / close

    iv = vix[["timestamp", "close"]].rename(columns={"close": "vix"}).copy()
    merged = pd.merge_asof(frame[["timestamp"]].sort_values("timestamp"), iv.sort_values("timestamp"), on="timestamp", direction="backward", tolerance=pd.Timedelta(minutes=90))
    features["vix_level"] = merged["vix"].to_numpy() / 100
    features["vix_change_4"] = merged["vix"].pct_change(4).to_numpy()

    target = np.full(len(frame), -1, dtype=int)  # 0 long, 1 short, 2 neutral
    for i in range(50, len(frame) - FORWARD_BARS):
        if not np.isfinite(atr.iloc[i]) or atr.iloc[i] <= 0:
            continue
        up = close.iloc[i] + 0.8 * atr.iloc[i]
        down = close.iloc[i] - 0.8 * atr.iloc[i]
        label = 2
        for j in range(i + 1, min(i + FORWARD_BARS + 1, len(frame))):
            hit_up = frame["high"].iloc[j] >= up
            hit_down = frame["low"].iloc[j] <= down
            if hit_up and hit_down:
                label = -1  # ambiguous within-bar order; omit this training sample
                break
            if hit_up:
                label = 0
                break
            if hit_down:
                label = 1
                break
        target[i] = label

    values = features.replace([np.inf, -np.inf], np.nan).to_numpy(dtype=float)
    finite = np.isfinite(values).all(axis=1)
    valid = finite & (target >= 0)
    latest_feature = values[np.flatnonzero(finite)[-1:]] if finite.any() else np.empty((0, values.shape[1]))
    return values[valid], target[valid], list(features.columns), latest_feature


def _softmax(logits: np.ndarray) -> np.ndarray:
    shifted = logits - logits.max(axis=1, keepdims=True)
    exps = np.exp(shifted)
    return exps / exps.sum(axis=1, keepdims=True)


def _fit_softmax(x: np.ndarray, y: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    mean = x.mean(axis=0)
    scale = x.std(axis=0)
    scale[scale < 1e-8] = 1
    z = np.column_stack([np.ones(len(x)), (x - mean) / scale])
    weights = np.zeros((z.shape[1], 3), dtype=float)
    one_hot = np.eye(3)[y]
    for _ in range(700):
        probs = _softmax(z @ weights)
        gradient = z.T @ (probs - one_hot) / len(y)
        gradient[1:] += 0.01 * weights[1:]
        weights -= 0.08 * gradient
    return weights, mean, scale


def _model(frame: pd.DataFrame, vix: pd.DataFrame) -> dict:
    x, y, names, current_feature = _indicators(frame, vix)
    if len(y) < MIN_TRAINING_ROWS or len(np.unique(y)) < 3:
        return {"status": "insufficient_history", "message": "Not enough varied completed 75-minute history to train the experimental model.", "trainingRows": int(len(y))}
    split = int(len(y) * 0.8)
    train_end = max(1, split - FORWARD_BARS)
    x_train, y_train = x[:train_end], y[:train_end]
    x_test, y_test = x[split:], y[split:]
    if len(np.unique(y_train)) < 3:
        return {"status": "insufficient_history", "message": "The training window does not contain all three market outcomes.", "trainingRows": int(len(y))}
    w_test, mu_test, sd_test = _fit_softmax(x_train, y_train)
    z_test = np.column_stack([np.ones(len(x_test)), (x_test - mu_test) / sd_test])
    p_test = _softmax(z_test @ w_test)
    validation = {}
    for cls, name in [(0, "LONG"), (1, "SHORT")]:
        selected = p_test[:, cls] >= ALERT_CONFIDENCE
        count = int(selected.sum())
        precision = float((y_test[selected] == cls).mean()) if count else None
        validation[name] = {"signals": count, "precision": round(precision, 3) if precision is not None else None}

    # The final model uses all prior samples; validation above remains on the untouched trailing 20%.
    weights, mean, scale = _fit_softmax(x, y)
    if not len(current_feature):
        return {"status": "insufficient_history", "message": "Latest model features are incomplete.", "trainingRows": int(len(y))}
    current = np.column_stack([np.ones(1), (current_feature - mean) / scale])
    probabilities = _softmax(current @ weights)[0]
    predicted_class = int(np.argmax(probabilities))
    direction_class = predicted_class
    direction = "LONG" if predicted_class == 0 else "SHORT" if predicted_class == 1 else "NO_TRADE"
    if direction == "NO_TRADE":
        return {
            "status": "ready",
            "model": "regularized multinomial logistic regression",
            "horizon": "next 4 completed 75-minute bars (up to 5 hours)",
            "trainingRows": int(len(y)),
            "validation": validation,
            "signal": "NO_TRADE",
            "modelScore": round(float(probabilities[predicted_class]), 3),
            "scoreDescription": "Experimental model score; not a calibrated probability of profit.",
            "asOf": frame["timestamp"].iloc[-1].isoformat(),
            "features": names,
            "researchOnly": True,
        }
    confidence = float(probabilities[direction_class])
    validation_row = validation[direction]
    validated = validation_row["signals"] >= MIN_VALIDATION_SIGNALS and (validation_row["precision"] or 0) >= MIN_VALIDATION_PRECISION
    if confidence < ALERT_CONFIDENCE or not validated:
        direction = "NO_TRADE"
    return {
        "status": "ready" if validated else "not_validated",
        "model": "regularized multinomial logistic regression",
        "horizon": "next 4 completed 75-minute bars (up to 5 hours)",
        "trainingRows": int(len(y)),
        "validation": validation,
        "signal": direction,
        "modelScore": round(confidence, 3),
        "scoreDescription": "Experimental model score; not a calibrated probability of profit.",
        "asOf": frame["timestamp"].iloc[-1].isoformat(),
        "features": names,
        "researchOnly": True,
    }


async def get_index_signal(symbol: str, token: str) -> dict:
    if symbol not in {"NIFTY", "BANKNIFTY"}:
        raise ValueError("Signals are available for NIFTY and BANK NIFTY only.")
    now = time.monotonic()
    cached = _cache.get(symbol)
    if cached and now - cached[0] < _CACHE_TTL:
        return cached[1]
    async with _lock:
        cached = _cache.get(symbol)
        if cached and time.monotonic() - cached[0] < _CACHE_TTL:
            return cached[1]
        end = datetime.now(IST).date()
        candles = await _history(token, INDEXES[symbol], end)
        vix = await _history(token, INDEXES["INDIA_VIX"], end)
        # Ignore the active candle; alerts are based only on completed bars.
        current = datetime.now(IST)
        for frame in [candles, vix]:
            if not frame.empty and frame["timestamp"].iloc[-1].date() == current.date():
                last = frame["timestamp"].iloc[-1]
                candle_end = min(last + pd.Timedelta(minutes=75), last.normalize() + pd.Timedelta(hours=15, minutes=30))
                if current < candle_end:
                    frame.drop(frame.index[-1], inplace=True)
        if candles.empty or candles["timestamp"].iloc[-1].date() != current.date():
            result = {
                "status": "no_current_session_data",
                "signal": "NO_TRADE",
                "symbol": symbol,
                "message": "Waiting for a completed 75-minute candle from the current NSE session.",
                "asOf": candles["timestamp"].iloc[-1].isoformat() if not candles.empty else None,
                "researchOnly": True,
            }
            _cache[symbol] = (time.monotonic(), result)
            return result
        result = _model(candles, vix)
        result["symbol"] = symbol
        result["marketTime"] = current.isoformat()
        _cache[symbol] = (time.monotonic(), result)
        return result


async def current_week_spread(symbol: str, direction: str, token: str) -> dict | None:
    key = INDEXES[symbol]
    api = UpstoxClient(token)
    contracts = await api.option_contracts(key)
    expiries = sorted({str(item.get("expiry")) for item in contracts if item.get("expiry") and str(item.get("expiry")) >= datetime.now(IST).date().isoformat()})
    if not expiries:
        return None
    expiry = expiries[0]
    chain = await api.option_chain(key, expiry)
    if not chain:
        return None
    spot = chain[0].get("underlying_spot_price")
    if not isinstance(spot, (int, float)) or not math.isfinite(spot):
        return None
    rows = sorted(chain, key=lambda item: item.get("strike_price", 0))
    atm_index = min(range(len(rows)), key=lambda i: abs(rows[i].get("strike_price", 0) - spot))
    if direction == "LONG":
        long_index, short_index, option_type, strategy = atm_index, atm_index + 1, "CE", "BULL CALL DEBIT SPREAD"
    else:
        long_index, short_index, option_type, strategy = atm_index, atm_index - 1, "PE", "BEAR PUT DEBIT SPREAD"
    if min(long_index, short_index) < 0 or max(long_index, short_index) >= len(rows):
        return None
    long_row, short_row = rows[long_index], rows[short_index]
    option_field = "call_options" if option_type == "CE" else "put_options"
    long_option, short_option = long_row.get(option_field) or {}, short_row.get(option_field) or {}
    long_data, short_data = long_option.get("market_data", {}), short_option.get("market_data", {})
    buy_price, sell_price = long_data.get("ask_price"), short_data.get("bid_price")
    if not all(isinstance(value, (int, float)) and math.isfinite(value) and value > 0 for value in [buy_price, sell_price]):
        return None
    debit = buy_price - sell_price
    width = abs(long_row["strike_price"] - short_row["strike_price"])
    if debit <= 0 or debit >= width:
        return None
    contract = next((item for item in contracts if item.get("expiry") == expiry), None)
    lot_size = contract.get("lot_size") if contract else None
    legs = [
        {"action": "BUY", "type": option_type, "strike": long_row["strike_price"], "price": buy_price, "instrumentKey": long_option.get("instrument_key")},
        {"action": "SELL", "type": option_type, "strike": short_row["strike_price"], "price": sell_price, "instrumentKey": short_option.get("instrument_key")},
    ]
    return {
        "strategy": strategy,
        "expiry": chain[0].get("expiry", expiry),
        "lotSize": lot_size,
        "estimatedDebitPerUnit": round(debit, 2),
        "estimatedMaxLossPerLot": round(debit * lot_size, 2) if lot_size else None,
        "estimatedMaxProfitPerLot": round((width - debit) * lot_size, 2) if lot_size else None,
        "legs": legs,
        "quoteSource": "current option-chain ask for buy and bid for sell",
        "researchOnly": True,
    }

