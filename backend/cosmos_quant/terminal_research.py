"""Read-only research. No execution, account or model gateway dependencies."""

from __future__ import annotations

import csv
import hashlib
import math
import random
from datetime import UTC, date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Literal

import numpy as np

from .domain import Candle
from .terminal_strategy_lab import Strategy, signals, trade_metrics
from .timeframes import (
    candle_close_time,
    resample_closed_candles,
    timeframe_delta,
    timeframe_seconds,
)

Coin = Literal["BTC", "ETH", "SOL"]
BASES = {"BTC": 96200, "ETH": 3400, "SOL": 186}
ASSETS = {
    "SP500": "S&P 500",
    "XAUUSD": "Gold / USD",
    "DTWEXBGS": "US dollar",
    "DGS10": "US 10Y yield",
}


def sample(coin: Coin, timeframe: str, step: int) -> list[Candle]:
    """A deterministic, explicitly synthetic feed. Never enters market storage."""
    if timeframe != "1h":
        hours = sample(coin, "1h", step)
        if timeframe_seconds(timeframe) > 3600:
            return resample_closed_candles(hours, "1h", timeframe)
        count = math.ceil(301 * timeframe_seconds(timeframe) / 3600)
        minutes = [bar for hour in hours[-count:] for bar in _minutes(hour)]
        return resample_closed_candles(minutes, "1m", timeframe)[-301:]
    start = datetime(2025, 1, 6, tzinfo=UTC)
    noise = random.Random(f"cosmos/{coin}/{timeframe}")
    shared = random.Random(f"cosmos/{timeframe}")
    price = BASES[coin]
    bars = []
    for i in range(301 + step):
        change = shared.gauss(0, 0.003) + noise.gauss(0, 0.0025) + 0.00015
        close = price * (1 + change)
        high = max(price, close) * (1 + noise.random() * 0.003)
        low = min(price, close) * (1 - noise.random() * 0.003)
        bars.append(
            Candle(
                timestamp=start + i * timeframe_delta(timeframe),
                open=Decimal(str(round(price, 4))),
                high=Decimal(str(round(high, 4))),
                low=Decimal(str(round(low, 4))),
                close=Decimal(str(round(close, 4))),
                volume=round(noise.uniform(30, 250) * (1 + abs(change) * 100), 2),
            )
        )
        price = close
    return bars[-301:]


def _minutes(hour: Candle) -> list[Candle]:
    """Expand a synthetic hour into one consistent path for all shorter intervals."""
    rng = random.Random(hour.timestamp.isoformat())
    path = [hour.open]
    extremes = [hour.high, hour.low]
    rng.shuffle(extremes)
    for end in [*extremes, hour.close]:
        start = path[-1]
        for i in range(1, 20):
            jitter = Decimal(str(rng.uniform(-0.08, 0.08))) * (hour.high - hour.low)
            level = start + (end - start) * i / 20 + jitter
            path.append(round(max(hour.low, min(hour.high, level)), 4))
        path.append(end)
    volume = round(hour.volume / 60, 6)
    return [
        Candle(
            timestamp=hour.timestamp + i * timeframe_delta("1m"),
            open=a,
            close=b,
            high=max(a, b),
            low=min(a, b),
            volume=volume if i < 59 else hour.volume - 59 * volume,
        )
        for i, (a, b) in enumerate(zip(path, path[1:], strict=False))
    ]


def contiguous(rows: list[dict], as_of: datetime, timeframe: str = "1h") -> list[Candle]:
    tail: list[Candle] = []
    for row in rows:
        bar = Candle.model_validate(row)
        end = candle_close_time(bar, timeframe)
        if end > as_of:
            continue
        # A cached forming bar does not become complete just because the clock advanced.
        if row.get("received_at"):
            received = datetime.fromisoformat(str(row["received_at"]))
            if received.tzinfo is None:
                received = received.replace(tzinfo=UTC)
            if received < end or received > as_of:
                continue
        if tail and bar.timestamp - tail[-1].timestamp != timeframe_delta(timeframe):
            tail.clear()
        if not 0 < bar.low <= min(bar.open, bar.close) <= max(bar.open, bar.close) <= bar.high:
            tail.clear()
            continue
        tail.append(bar)
    return tail


def cross_assets(path: Path, today: date) -> dict:
    """Read a bounded local daily export, never accepting a path from the browser."""
    series = {key: {} for key in ASSETS}
    try:
        with path.open(encoding="utf-8-sig", newline="") as handle:
            if path.stat().st_size > 2_000_000:
                raise ValueError
            reader = csv.DictReader(handle)
            if not {"date", "symbol", "value"}.issubset(reader.fieldnames or []):
                raise ValueError
            for row in reader:
                key = row["symbol"]
                day = date.fromisoformat(row["date"])
                value = float(row["value"])
                if key in series and day <= today and math.isfinite(value) and abs(value) < 1e12:
                    series[key][day] = value
    except FileNotFoundError:
        return {"status": "missing", "rows": []}
    except (OSError, TypeError, ValueError, csv.Error):
        return {"status": "invalid", "rows": []}
    result = []
    for key, points in series.items():
        if not points:
            continue
        ordered = sorted(points.items())[-90:]
        result.append(
            {
                "key": key,
                "name": ASSETS[key],
                "date": ordered[-1][0],
                "values": [item[1] for item in ordered],
            }
        )
    return {"status": "loaded", "rows": result}


def describe(bars: list[Candle]) -> dict:
    closes = [float(b.close) for b in bars]
    return {
        "values": closes,
        "as_of": bars[-1].timestamp + timeframe_delta("1h") if bars else None,
        "change": closes[-1] / closes[-25] - 1 if len(closes) >= 25 else None,
        "momentum": closes[-1] / closes[-13] - 1 if len(closes) >= 13 else None,
        "volatility": float(np.std(np.diff(np.log(closes[-25:])))) if len(closes) >= 25 else None,
    }


def correlations(book: dict[str, list[Candle]]) -> dict:
    returns = {
        key: {
            b.timestamp: float(b.close / a.close - 1) for a, b in zip(bars, bars[1:], strict=False)
        }
        for key, bars in book.items()
    }
    result = {}
    for a, left in returns.items():
        for b, right in returns.items():
            stamps = sorted(left.keys() & right.keys())[-168:]
            x = [left[t] for t in stamps]
            y = [right[t] for t in stamps]
            score = None
            if len(stamps) >= 24 and np.ptp(x) and np.ptp(y):
                score = float(np.corrcoef(x, y)[0, 1])
            result[f"{a}/{b}"] = {"count": len(stamps), "value": score}
    return result


def evaluate(
    bars: list[Candle], lookback: int, fee: float, slip: float,
    strategy: Strategy = "momentum",
) -> dict:
    """Signal at t-1 close, execution at t open. Independent flat-start periods."""
    opens = np.array([float(b.open) for b in bars])
    closes = np.array([float(b.close) for b in bars])
    split = int(len(bars) * 0.7)
    if not 2 <= lookback <= 48 or len(bars) < 120:
        raise ValueError("Requires 120 bars and a lookback between 2 and 48")
    if not all(math.isfinite(x) and x >= 0 for x in (fee, slip)):
        raise ValueError("Costs must be finite and nonnegative")

    def period(start: int, end: int, multiplier: int, window: int = lookback) -> dict:
        # Signal inputs stop at the preceding close. Stress holds signals fixed.
        positions = signals(closes, start, end, window, strategy, (fee + slip) / 10_000)
        turnover = np.abs(np.diff(positions, prepend=0.0))
        turnover[-1] += abs(positions[-1])
        exit_prices = np.append(opens[start + 1 : end], closes[end - 1])
        pnl = positions * (exit_prices / opens[start:end] - 1)
        net = pnl - turnover * multiplier * (fee + slip) / 10_000
        curve = np.cumprod(np.r_[1.0, np.maximum(0.0, 1 + net)])
        drawdown = 1 - curve / np.maximum.accumulate(curve)
        sigma = float(np.std(net, ddof=1))
        return {
            "hourly_sharpe": float(net.mean()) / sigma if sigma > 1e-12 else None,
            "net": float(curve[-1] - 1),
            "drawdown": float(drawdown.max()),
            "turnover": float(turnover.sum()),
            "curve": curve.tolist(),
            "start": bars[start].timestamp,
            "bars": len(positions),
            **trade_metrics(
                positions, curve, (fee + slip) * multiplier / 10_000,
                [bar.timestamp for bar in bars[start:end]],
                timeframe_delta("1h"),
            ),
        }

    # Match the evaluation dates across candidates. Do not inspect the holdout
    # or select trading parameters on behalf of the operator.
    candidates = []
    for window in (3, 6, 12, 24, 48):
        metrics = period(49, split, 1, window)
        candidates.append(
            {
                "lookback": window,
                **{key: metrics[key] for key in ("net", "drawdown", "turnover", "bars")},
            }
        )
    return {
        "candidates": candidates,
        "dataset": fingerprint(bars),
        "lookback": lookback,
        "strategy": strategy,
        "strategy_version": "terminal-research-2.1-v1",
        "execution_model": "hourly_rebalanced_exposure",
        "fee": fee,
        "slip": slip,
        "train": period(lookback + 1, split, 1),
        "test": period(split, len(bars), 1),
        "stress": period(split, len(bars), 2),
    }


def fingerprint(bars: list[Candle]) -> str:
    digest = hashlib.sha256()
    for bar in bars:
        digest.update(
            f"{bar.timestamp.isoformat()}|{bar.open}|{bar.high}|{bar.low}|{bar.close}|{bar.volume}\n".encode()
        )
    return digest.hexdigest()
