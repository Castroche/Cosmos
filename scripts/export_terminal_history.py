"""Read only hourly public data from an existing COSMOS database into research snapshots."""

import argparse
import sqlite3
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

from cosmos_quant.terminal_archive import save
from cosmos_quant.terminal_research import BASES, contiguous


def export(database: Path, destination: Path, exchange: str) -> int:
    now = datetime.now(UTC)
    count = 0
    with closing(sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        db.execute("BEGIN")
        for coin in BASES:
            records = db.execute(
                "SELECT timestamp,open,high,low,close,volume,received_at FROM market_candles "
                "WHERE exchange_id=? AND symbol=? AND timeframe='1h' "
                "ORDER BY timestamp DESC LIMIT 500",
                (exchange, f"{coin}/USDT"),
            ).fetchall()
            bars = contiguous([dict(row) for row in reversed(records)], now)
            if len(bars) < 120:
                print(f"{coin}: skipped, only {len(bars)} complete contiguous bars")
                continue
            root = destination / "terminal" / "market" / coin
            key = save(root, coin, exchange, bars)
            print(f"{coin}: {len(bars)} bars, last open {bars[-1].timestamp} -> {key}.parquet")
            count += 1
    return count


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", type=Path, default=Path("data/cosmos.db"))
    parser.add_argument("--destination", type=Path, default=Path("output/terminal-history"))
    parser.add_argument("--exchange", choices=["okx", "binance"], default="okx")
    args = parser.parse_args()
    if not export(args.database, args.destination, args.exchange):
        raise SystemExit("No complete datasets available")
