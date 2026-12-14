"""Immutable, content-addressed inputs for offline terminal studies."""

from __future__ import annotations

import hashlib
import re
from datetime import UTC, datetime
from pathlib import Path
from tempfile import NamedTemporaryFile

import duckdb
import polars as pl

from .domain import Candle
from .terminal_research import BASES, contiguous

MAX_BYTES = 2_000_000


def save(root: Path, coin: str, source: str, bars: list[Candle]) -> str:
    """Publish only complete files. A repeat save of identical inputs is idempotent."""
    root.mkdir(parents=True, exist_ok=True)
    frame = pl.DataFrame(
        [
            {
                "coin": coin,
                "source": source,
                "timestamp": bar.timestamp.isoformat(),
                **{
                    key: str(getattr(bar, key))
                    for key in ("open", "high", "low", "close", "volume")
                },
            }
            for bar in bars
        ]
    )
    with NamedTemporaryFile(dir=root, suffix=".tmp", delete=False) as handle:
        temp = Path(handle.name)
    try:
        frame.write_parquet(temp, compression="zstd")
        key = hashlib.sha256(temp.read_bytes()).hexdigest()
        destination = root / f"{key}.parquet"
        temp.replace(destination)
        return key
    finally:
        temp.unlink(missing_ok=True)


def load(root: Path, key: str, coin: str, replay: bool) -> tuple[str, list[Candle]]:
    if not re.fullmatch(r"[a-f0-9]{64}", key) or coin not in BASES:
        raise ValueError("Invalid snapshot identifier")
    path = root / f"{key}.parquet"
    if path.is_symlink() or path.stat().st_size > MAX_BYTES:
        raise ValueError("Invalid snapshot file")
    if hashlib.sha256(path.read_bytes()).hexdigest() != key:
        raise ValueError("Snapshot integrity check failed")
    with duckdb.connect(config={"threads": 1, "memory_limit": "64MB"}) as db:
        data = db.execute(
            'SELECT coin, source, "timestamp", open, high, low, close, volume '
            "FROM read_parquet(?) LIMIT 501",
            [str(path)],
        ).fetchall()
    if not 120 <= len(data) <= 500:
        raise ValueError("Invalid snapshot size")
    source = data[0][1]
    if (source == "synthetic") != replay or any(row[:2] != (coin, source) for row in data):
        raise ValueError("Snapshot does not match this market or mode")
    fields = ("timestamp", "open", "high", "low", "close", "volume")
    rows = [dict(zip(fields, row[2:], strict=True)) for row in data]
    bars = contiguous(rows, datetime.now(UTC))
    if len(bars) != len(data):
        raise ValueError("Snapshot contains gaps or incomplete bars")
    return source, bars


def catalog(root: Path, coin: str, replay: bool) -> list[dict]:
    """Only inspect the newest local files. Skip damaged files without consulting live data."""
    if not root.is_dir():
        return []
    paths = sorted(root.glob("*.parquet"), key=lambda p: p.stat().st_mtime_ns, reverse=True)
    rows = []
    for path in paths[:20]:
        try:
            source, bars = load(root, path.stem, coin, replay)
            rows.append(
                {
                    "id": path.stem,
                    "source": source,
                    "count": len(bars),
                    "last_open": bars[-1].timestamp,
                }
            )
        except (OSError, ValueError, duckdb.Error):
            continue
        if len(rows) == 20:
            break
    return rows
