from datetime import UTC, date, datetime
from types import SimpleNamespace

import pytest
from cosmos_quant import routes_terminal
from cosmos_quant import terminal_research as lab
from cosmos_quant.timeframes import timeframe_delta
from fastapi import FastAPI
from fastapi.testclient import TestClient


def create_app(*, services):
    app = FastAPI()
    app.state.services = services
    routes_terminal.register(app)
    return app


def test_closed_contiguous_tail_only():
    bars = lab.sample("BTC", "1h", 0)
    now = bars[-1].timestamp
    rows = [b.model_dump() for b in bars]
    assert lab.contiguous(rows, now) == bars[:-1]
    assert lab.contiguous(rows[:200] + rows[201:], now) == bars[201:-1]
    rows[-2]["low"] = 0
    assert not lab.contiguous(rows, now)


def test_correlation_is_time_aligned():
    bars = lab.sample("BTC", "1h", 0)
    result = lab.correlations({"BTC": bars[:90], "ETH": bars[40:120], "SOL": []})
    assert result["BTC/ETH"]["count"] == 49
    assert result["BTC/ETH"]["value"] == pytest.approx(1)
    assert result["BTC/SOL"]["value"] is None


def test_holdout_costs_and_no_leakage():
    bars = lab.sample("ETH", "1h", 0)
    result = lab.evaluate(bars, 12, 5, 2)
    assert result["test"]["net"] > result["stress"]["net"]
    assert result["test"]["start"] == bars[int(len(bars) * 0.7)].timestamp
    bars[-1] = bars[-1].model_copy(update={"close": bars[-1].close * 2})
    changed = lab.evaluate(bars, 12, 5, 2)
    assert changed["train"] == result["train"]
    assert changed["candidates"] == result["candidates"]
    assert len({row["bars"] for row in result["candidates"]}) == 1
    assert result["test"]["hourly_sharpe"] is not None
    assert changed["test"]["curve"][:-1] == result["test"]["curve"][:-1]
    assert changed["dataset"] != result["dataset"]


def test_daily_import_excludes_future_and_invalid_numbers(tmp_path):
    path = tmp_path / "global-markets.csv"
    today = date(2025, 1, 3)
    assert lab.cross_assets(path, today)["status"] == "missing"
    path.write_text(
        "date,symbol,value\n2025-01-01,DGS10,4\n2025-01-04,DGS10,9\n2025-01-02,DGS10,nan"
    )
    assert lab.cross_assets(path, today)["rows"][0]["values"] == [4]
    path.write_text("invalid")
    assert lab.cross_assets(path, today)["status"] == "invalid"


def test_terminal_replay_isolated_and_bounded():
    client = TestClient(create_app(services=object()))
    prefix = "/api/terminal/"
    assert client.get(prefix + "markets?replay=true").json()["source"] == "synthetic"
    body = client.get(prefix + "replay?coin=BTC&timeframe=1h&step=1").json()
    assert body["candles"][-2]["close"] == str(lab.sample("BTC", "1h", 0)[-1].close)
    for query in ("coin=ABC", "coin=BTC&fee=-1", "coin=BTC&lookback=0", "coin=BTC&step=201"):
        assert client.get(prefix + "backtest?replay=true&" + query).status_code == 422
    assert client.get(prefix + "backtest?coin=BTC&replay=true").json()["test"]["bars"] == 91


def test_terminal_store_read_only(tmp_path):
    now = datetime.now(UTC)
    bars = lab.sample("SOL", "1h", 0)
    rows = [
        bar.model_copy(update={"timestamp": now - timeframe_delta("1h", i + 1)}).model_dump()
        for i, bar in enumerate(bars)
    ][::-1]
    services = SimpleNamespace(
        env_settings=SimpleNamespace(cosmos_data_dir=tmp_path),
        configuration_service=SimpleNamespace(
            current_configuration=lambda: SimpleNamespace(exchange_id="okx")
        ),
        store=SimpleNamespace(
            load_candles=lambda exchange, symbol, timeframe, limit: (
                rows if symbol == "SOL/USDT" else []
            )
        ),
    )
    client = TestClient(create_app(services=services))
    assert client.get("/api/terminal/markets").json()["source"] == "okx"
    cached = client.get("/api/terminal/closed-bars?coin=SOL&timeframe=1h").json()
    assert len(cached["candles"]) == 300
    assert cached["source"] == "okx"
    assert not client.get("/api/terminal/closed-bars?coin=ETH&timeframe=1h").json()["candles"]
    assert client.get("/api/terminal/closed-bars?coin=BTC&timeframe=2s").status_code == 422
    assert client.get("/api/terminal/backtest?coin=SOL").status_code == 200
    assert client.get("/api/terminal/backtest?coin=ETH").status_code == 422


def test_replay_intervals_share_one_price_path():
    hour = lab.sample("SOL", "1h", 5)[-1]
    for timeframe, count in [("1m", 60), ("5m", 12), ("15m", 4)]:
        bars = lab.sample("SOL", timeframe, 5)[-count:]
        assert bars[0].open == hour.open
        assert bars[-1].close == hour.close
        assert max(bar.high for bar in bars) == hour.high
        assert min(bar.low for bar in bars) == hour.low
        assert sum(bar.volume for bar in bars) == hour.volume
    daily = lab.sample("SOL", "1d", 5)[-1]
    assert daily.timestamp + timeframe_delta("1d") <= hour.timestamp + timeframe_delta("1h")


def test_snapshot_round_trip_isolation_and_tamper_check(tmp_path):
    services = SimpleNamespace(env_settings=SimpleNamespace(cosmos_data_dir=tmp_path))
    client = TestClient(create_app(services=services))
    route = "/api/terminal/"
    source = {"coin": "ETH", "replay": True, "step": 2}
    study = client.get(route + "backtest", params=source).json()
    body = {**source, "dataset": study["dataset"]}
    assert client.post(route + "snapshots", json={**body, "step": 5}).status_code == 409
    response = client.post(route + "snapshots", json=body)
    assert response.status_code == 200
    key = response.json()["id"]
    assert client.post(route + "snapshots", json=body).json()["id"] == key
    assert client.get(route + "snapshots?coin=ETH&replay=true").json()[0]["id"] == key
    assert client.get(route + "snapshots?coin=ETH&replay=false").json() == []
    frozen = client.get(route + "backtest", params={**source, "step": 25, "snapshot": key})
    assert frozen.status_code == 200
    assert frozen.json()["test"] == study["test"]
    assert client.get(route + "backtest", params={**source, "snapshot": "../a"}).status_code == 422
    assert (
        client.get(
            route + "backtest", params={**source, "snapshot": key, "coin": "BTC"}
        ).status_code
        == 409
    )
    path = next(tmp_path.rglob("*.parquet"))
    path.write_bytes(b"damaged")
    assert client.get(route + "backtest", params={**source, "snapshot": key}).status_code == 409
    assert client.get(route + "snapshots?coin=ETH&replay=true").json() == []


def test_report_gateway_sees_only_public_observations(tmp_path):
    from unittest.mock import AsyncMock

    data = dict(market="market", macro="calendar", counterevidence="risks", limitations="gaps")
    gateway = AsyncMock(
        return_value=(SimpleNamespace(provider="fake", model="test", data=data), [])
    )
    source = lab.sample("BTC", "1h", 0)
    services = SimpleNamespace(
        env_settings=SimpleNamespace(cosmos_data_dir=tmp_path, exchange_secret="secret-field"),
        configuration_service=SimpleNamespace(
            current_configuration=lambda: SimpleNamespace(exchange_id="okx")
        ),
        store=SimpleNamespace(load_candles=lambda *args: [bar.model_dump() for bar in source]),
        ai_gateway=SimpleNamespace(generate_json=gateway),
        durable_official_events=lambda: [],
    )
    client = TestClient(create_app(services=services))
    route = "/api/terminal/report?coin=BTC"
    assert client.get(route).status_code == 405
    assert not gateway.called
    report = client.post(route)
    assert report.status_code == 200
    assert report.json()["report"] == data
    prompt = gateway.call_args.kwargs["prompt"]
    assert "secret-field" not in prompt
    assert "BTC/USDT" in prompt
    data["order"] = "unexpected"
    assert client.post(route).status_code == 502
    source.clear()
    assert client.post(route).status_code == 422
    assert gateway.call_count == 2


def test_old_forming_candle_is_never_treated_as_complete():
    bars = lab.sample("BTC", "1h", 0)
    rows = [b.model_dump() for b in bars]
    rows[-1]["received_at"] = (bars[-1].timestamp + timeframe_delta("5m")).isoformat()
    assert lab.contiguous(rows, datetime.now(UTC)) == bars[:-1]
    rows[-2]["received_at"] = (bars[-2].timestamp + timeframe_delta("1h")).isoformat()
    assert lab.contiguous(rows, datetime.now(UTC)) == bars[:-1]
    rows[-1]["received_at"] = (bars[-1].timestamp + timeframe_delta("1h")).isoformat()
    assert lab.contiguous(rows, datetime.now(UTC)) == bars


def test_fred_csv_dates_and_isolated_cache(tmp_path):
    from cosmos_quant.terminal_macro import observations, parse_csv

    today = date(2026, 1, 15)
    raw = "observation_date,DGS10\n2026-01-10,4.1\n2026-01-11,.\n2026-01-16,9.99"
    assert parse_csv(raw, "DGS10", today) == [("2026-01-10", "DGS10", 4.1)]
    with pytest.raises(ValueError):
        parse_csv(raw, "SP500", today)
    root = tmp_path / "terminal" / "fred"
    root.mkdir(parents=True)
    local = tmp_path / "global-markets.csv"
    local.write_text("date,symbol,value\n2026-01-10,DGS10,4.0\n2026-01-10,XAUUSD,10")
    (root / "DGS10.csv").write_text("date,symbol,value\n2026-01-11,DGS10,4.1")
    result = observations(tmp_path, today)
    by_key = {item["key"]: item for item in result["rows"]}
    assert by_key["DGS10"]["origin"] == "FRED"
    assert by_key["DGS10"]["values"] == [4.1]
    assert by_key["XAUUSD"]["origin"] == "CSV"
    assert "4.0" in local.read_text()
