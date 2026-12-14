"""Explicit FRED refresh for research. Keeps operator-provided CSV files intact."""

from __future__ import annotations

import asyncio
import csv
import io
import math
from datetime import UTC, date, datetime
from pathlib import Path
from tempfile import NamedTemporaryFile

import httpx

from .terminal_research import cross_assets

SERIES = ("SP500", "DTWEXBGS", "DGS10")


def parse_csv(text: str, key: str, today: date) -> list[tuple[str, str, float]]:
    reader = csv.reader(io.StringIO(text.lstrip("\ufeff")))
    header = next(reader, [])
    if (
        len(header) != 2
        or header[0].lower() not in {"observation_date", "date"}
        or header[1] != key
    ):
        raise ValueError("Unexpected FRED columns")
    points = {}
    for raw, value in reader:
        if value in ("", "."):
            continue
        day = date.fromisoformat(raw)
        number = float(value)
        if day <= today and math.isfinite(number) and abs(number) < 1e12:
            points[day] = number
    if not points:
        raise ValueError("No valid observations")
    return [(day.isoformat(), key, points[day]) for day in sorted(points)[-90:]]


async def refresh_one(client: httpx.AsyncClient, root: Path, key: str, today: date) -> bool:
    try:
        async with client.stream(
            "GET", "https://fred.stlouisfed.org/graph/fredgraph.csv", params={"id": key}
        ) as response:
            response.raise_for_status()
            payload = bytearray()
            async for chunk in response.aiter_bytes():
                payload.extend(chunk)
                if len(payload) > 2_000_000:
                    return False
        rows = parse_csv(payload.decode("utf-8"), key, today)
        with NamedTemporaryFile(
            mode="w", encoding="utf-8", dir=root, delete=False, newline=""
        ) as out:
            temp = Path(out.name)
            writer = csv.writer(out)
            writer.writerow(["date", "symbol", "value"])
            writer.writerows(rows)
        try:
            temp.replace(root / f"{key}.csv")
        finally:
            temp.unlink(missing_ok=True)
        return True
    except (httpx.HTTPError, OSError, ValueError, csv.Error):
        return False


async def refresh(data_dir: Path) -> dict:
    root = data_dir / "terminal" / "fred"
    root.mkdir(parents=True, exist_ok=True)
    today = datetime.now(UTC).date()
    async with httpx.AsyncClient(timeout=25) as client:
        results = await asyncio.gather(*(refresh_one(client, root, key, today) for key in SERIES))
    return dict(zip(SERIES, results, strict=True))


def observations(data_dir: Path, today: date) -> dict:
    manual = cross_assets(data_dir / "global-markets.csv", today)
    rows = {row["key"]: {**row, "origin": "CSV"} for row in manual["rows"]}
    for key in SERIES:
        cached = cross_assets(data_dir / "terminal" / "fred" / f"{key}.csv", today)
        for row in cached["rows"]:
            if row["key"] == key and (key not in rows or rows[key]["date"] < row["date"]):
                rows[key] = {**row, "origin": "FRED"}
    return {"status": manual["status"], "rows": list(rows.values())}
