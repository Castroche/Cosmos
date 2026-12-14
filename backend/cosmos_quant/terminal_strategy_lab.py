"""Offline 1h strategy signals and equity-attributed trade metrics.

No model gateway, account, order or execution dependency. Candidate rules are
research hypotheses, not validated trading signals.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Literal

import numpy as np

Strategy = Literal["momentum", "filtered_momentum", "trend", "mean_reversion", "breakout"]


def signals(
    closes: np.ndarray, start: int, end: int, window: int,
    strategy: Strategy, side_cost: float,
) -> np.ndarray:
    """Use only closes strictly preceding each execution bar."""
    if strategy == "momentum":
        return np.sign(closes[start - 1:end - 1] - closes[start - 1 - window:end - 1 - window])
    if strategy not in {"filtered_momentum", "trend", "mean_reversion", "breakout"}:
        raise ValueError("Unknown research strategy")
    result = np.zeros(end - start)
    for i in range(start, end):
        if i < max(50, window + 2):
            continue
        history = closes[i - 50:i]
        last = history[-1]
        prior = history[-window - 1:-1]
        if not np.all(np.isfinite(history)) or np.any(history <= 0):
            raise ValueError("Invalid close prices")
        change = last / history[-window - 1] - 1
        previous_change = history[-2] / history[-window - 2] - 1
        volatility = float(np.std(np.diff(np.log(history)), ddof=1))
        fast = float(np.mean(history[-12:]))
        slow = float(np.mean(history[-48:]))
        # This is a heuristic noise/cost floor, not calibrated expected profit.
        floor = max(2 * side_cost, 0.75 * volatility * np.sqrt(window))
        if strategy == "filtered_momentum":
            if abs(change) > floor and change * previous_change > 0:
                result[i - start] = np.sign(change)
        elif strategy == "trend":
            if abs(change) > floor and (fast - slow) * change > 0:
                result[i - start] = np.sign(change)
        elif strategy == "mean_reversion":
            sigma = float(np.std(prior))
            if sigma > 0 and abs(fast / slow - 1) <= volatility * 2:
                deviation = (last - float(np.mean(prior))) / sigma
                if abs(deviation) >= 2 and abs(last / float(np.mean(prior)) - 1) > 2 * side_cost:
                    result[i - start] = -np.sign(deviation)
        elif strategy == "breakout":
            if last > float(np.max(prior)) * (1 + 2 * side_cost):
                result[i - start] = 1
            elif last < float(np.min(prior)) * (1 - 2 * side_cost):
                result[i - start] = -1
    return result


def trade_metrics(
    positions: np.ndarray, curve: np.ndarray, side_cost: float,
    timestamps: list[datetime], interval: timedelta,
) -> dict:
    """Attribute the existing equity curve to contiguous directional episodes.

    Reversal cost is split between the closing and opening episode. Values are
    in units of starting equity, not fixed-quantity exchange fills.
    """
    trades: list[dict] = []
    active: dict | None = None

    def finish(trade: dict, exit_at: datetime) -> None:
        trade["exit_at"] = exit_at
        trade["net_return"] = trade["pnl"] / trade["entry_equity"]
        trades.append(trade)

    for i, position in enumerate(positions):
        equity = float(curve[i])
        if equity <= 0:
            if active is not None:
                finish(active, timestamps[i])
                active = None
            break
        direction = int(position)
        closed_cost = 0.0
        if active is not None and direction != active["direction"]:
            closed_cost = equity * side_cost
            active["pnl"] -= closed_cost
            active["cost"] += closed_cost
            finish(active, timestamps[i])
            active = None
        if direction == 0:
            continue
        if active is None:
            active = {
                "direction": direction,
                "entry_at": timestamps[i],
                "entry_equity": equity - closed_cost,
                "pnl": 0.0,
                "cost": equity * side_cost,
            }
        active["pnl"] += float(curve[i + 1]) - equity + closed_cost
        if i == len(positions) - 1:
            active["cost"] += equity * side_cost
            finish(active, timestamps[i] + interval)
            active = None
        elif curve[i + 1] <= 0:
            finish(active, timestamps[i] + interval)
            active = None
    returns = [t["net_return"] for t in trades]
    wins = [t for t in trades if t["pnl"] > 1e-12]
    losses = [t for t in trades if t["pnl"] < -1e-12]
    gross_profit = sum(t["pnl"] for t in wins)
    gross_loss = -sum(t["pnl"] for t in losses)
    average_win = float(np.mean([t["net_return"] for t in wins])) if wins else None
    average_loss = -float(np.mean([t["net_return"] for t in losses])) if losses else None
    return {
        "trade_count": len(trades),
        "win_count": len(wins),
        "loss_count": len(losses),
        "breakeven_count": len(trades) - len(wins) - len(losses),
        "win_rate": len(wins) / len(trades) if trades else None,
        "profit_factor": gross_profit / gross_loss if gross_loss else None,
        "payoff_ratio": average_win / average_loss if average_win and average_loss else None,
        "expectancy": float(np.mean(returns)) if returns else None,
        "exposure": float(np.count_nonzero(positions) / len(positions)) if len(positions) else 0,
        "attributed_net": sum(t["pnl"] for t in trades),
        "trades": trades,
    }
