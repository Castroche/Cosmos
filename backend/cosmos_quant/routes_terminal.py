from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from typing import Annotated, Literal

import duckdb
from fastapi import HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from . import terminal_archive, terminal_macro, terminal_reports
from . import terminal_research as research
from .dependencies import ServiceDependency
from .terminal_strategy_lab import Strategy

Step = Annotated[int, Query(ge=0, le=200)]
Interval = Literal["1m", "5m", "15m", "1h", "4h", "1d"]


def _history(services, coin, replay, step, now):
    if replay:
        return research.sample(coin, "1h", step)
    config = services.configuration_service.current_configuration()
    rows = services.store.load_candles(config.exchange_id, f"{coin}/USDT", "1h", 500)
    return research.contiguous(rows, now)


class SnapshotRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    coin: research.Coin
    replay: bool
    step: int = Field(ge=0, le=200)
    dataset: str = Field(pattern=r"^[a-f0-9]{64}$")


def _root(services, coin, replay):
    mode = "sample" if replay else "market"
    return services.env_settings.cosmos_data_dir / "terminal" / mode / coin


def register(app):
    @app.post("/api/terminal/macro/refresh")
    async def refresh_macro(*, services: ServiceDependency):
        return await terminal_macro.refresh(services.env_settings.cosmos_data_dir)

    @app.get("/api/terminal/closed-bars")
    def closed_bars(coin: research.Coin, timeframe: Interval, *, services: ServiceDependency):
        exchange = services.configuration_service.current_configuration().exchange_id
        rows = services.store.load_candles(exchange, f"{coin}/USDT", timeframe, 301)
        bars = research.contiguous(rows, datetime.now(UTC), timeframe)
        return {"source": exchange, "timeframe": timeframe, "candles": bars[-300:]}

    @app.get("/api/terminal/depth")
    async def depth(coin: research.Coin, *, services: ServiceDependency):
        reader = getattr(services.runtime.market, "cached_depth", None)
        return {"book": reader(f"{coin}/USDT") if reader else None}

    @app.post("/api/terminal/report")
    async def report(coin: research.Coin, *, services: ServiceDependency):
        now = datetime.now(UTC)
        bars = await asyncio.to_thread(_history, services, coin, False, 0, now)
        return await terminal_reports.generate(services, coin, bars, now)

    @app.get("/api/terminal/snapshots")
    def snapshots(coin: research.Coin, replay: bool, *, services: ServiceDependency):
        root = _root(services, coin, replay)
        return terminal_archive.catalog(root, coin, replay)

    @app.post("/api/terminal/snapshots")
    def freeze(request: SnapshotRequest, *, services: ServiceDependency):
        coin, replay = request.coin, request.replay
        bars = _history(services, coin, replay, request.step, datetime.now(UTC))
        if len(bars) < 120 or research.fingerprint(bars) != request.dataset:
            raise HTTPException(409, "Inputs changed. Rerun the study before saving.")
        source = (
            "synthetic"
            if replay
            else services.configuration_service.current_configuration().exchange_id
        )
        root = _root(services, coin, replay)
        return {"id": terminal_archive.save(root, coin, source, bars)}

    @app.get("/api/terminal/markets")
    def markets(*, services: ServiceDependency, replay: bool = False, step: Step = 0):
        now = datetime.now(UTC)
        book = {key: _history(services, key, replay, step, now) for key in research.BASES}
        external = (
            {"status": "replay", "rows": []}
            if replay
            else terminal_macro.observations(services.env_settings.cosmos_data_dir, now.date())
        )
        return {
            "source": "synthetic"
            if replay
            else services.configuration_service.current_configuration().exchange_id,
            "assets": {key: research.describe(bars) for key, bars in book.items()},
            "correlations": research.correlations(book),
            "external": external,
        }

    @app.get("/api/terminal/replay")
    def replay_bars(coin: research.Coin, timeframe: Interval, step: Step = 0):
        return {"source": "synthetic", "candles": research.sample(coin, timeframe, step)}

    @app.get("/api/terminal/backtest")
    def backtest(
        coin: research.Coin,
        *,
        services: ServiceDependency,
        strategy: Strategy = "momentum",
        lookback: Annotated[int, Query(ge=2, le=48)] = 12,
        fee: Annotated[float, Query(ge=0, le=100, allow_inf_nan=False)] = 5,
        slip: Annotated[float, Query(ge=0, le=100, allow_inf_nan=False)] = 2,
        replay: bool = False,
        step: Step = 0,
        snapshot: Annotated[str | None, Query(pattern=r"^[a-f0-9]{64}$")] = None,
    ):
        if snapshot:
            try:
                source, bars = terminal_archive.load(
                    _root(services, coin, replay), snapshot, coin, replay
                )
            except (OSError, ValueError, duckdb.Error) as exc:
                raise HTTPException(409, "The requested snapshot is missing or damaged.") from exc
        else:
            source = (
                "synthetic"
                if replay
                else services.configuration_service.current_configuration().exchange_id
            )
            bars = _history(services, coin, replay, step, datetime.now(UTC))
        if len(bars) < 120:
            raise HTTPException(
                422,
                "Requires 120 consecutive closed 1H bars. Load the 1H chart or switch to replay.",
            )
        return {
            "coin": coin,
            "replay": replay,
            "source": source,
            "snapshot": snapshot,
            **research.evaluate(bars, lookback, fee, slip, strategy),
        }
