from datetime import UTC, datetime, timedelta

import numpy as np
import pytest

from cosmos_quant import terminal_research as lab
from cosmos_quant.terminal_strategy_lab import signals, trade_metrics


@pytest.mark.parametrize("strategy", ["momentum", "filtered_momentum", "trend",
                                      "mean_reversion", "breakout"])
def test_strategy_research_is_causal(strategy):
    bars = lab.sample("BTC", "1h", 0)
    original = lab.evaluate(bars, 12, 5, 2, strategy)
    bars[-1] = bars[-1].model_copy(update={"close": bars[-1].close * 2})
    changed = lab.evaluate(bars, 12, 5, 2, strategy)
    assert changed["train"] == original["train"]
    assert changed["candidates"] == original["candidates"]
    assert changed["test"]["curve"][:-1] == original["test"]["curve"][:-1]
    assert original["test"]["trade_count"] == original["stress"]["trade_count"]
    assert original["test"]["attributed_net"] == pytest.approx(original["test"]["net"])


def test_flat_market_stays_flat():
    closes = np.full(150, 100.0)
    for strategy in ("filtered_momentum", "trend", "mean_reversion", "breakout"):
        assert not signals(closes, 50, 150, 48, strategy, 0.0007).any()


def test_reversal_and_exit_cost_are_attributed_once():
    positions = np.array([1, -1, 0])
    cost = 0.001
    curve = np.cumprod([1.0, 1 - cost, 1 - 2 * cost, 1 - cost])
    start = datetime(2026, 1, 1, tzinfo=UTC)
    interval = timedelta(hours=1)
    result = trade_metrics(positions, curve, cost, [start + i * interval for i in range(3)],
                           interval)
    assert result["trade_count"] == 2
    assert result["win_rate"] == 0
    assert result["attributed_net"] == pytest.approx(curve[-1] - 1)
    assert result["exposure"] == pytest.approx(2 / 3)


def test_no_trades_have_undefined_performance_ratios():
    result = trade_metrics(np.zeros(2), np.ones(3), 0.001,
                           [datetime(2026, 1, 1, tzinfo=UTC)] * 2, timedelta(hours=1))
    assert result["trade_count"] == 0
    assert result["win_rate"] is None
    assert result["profit_factor"] is None
    assert result["expectancy"] is None
