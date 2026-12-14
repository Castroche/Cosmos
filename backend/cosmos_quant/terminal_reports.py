"""On-demand research summaries. Only public market features reach the gateway."""

from __future__ import annotations

import asyncio
import json
from datetime import datetime, timedelta

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .ai_gateway import AIErrorCode, AIProviderError
from .domain import Candle
from .terminal_macro import observations
from .terminal_research import Coin, describe, fingerprint


class ResearchBrief(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    market: str = Field(min_length=1, max_length=1200)
    macro: str = Field(min_length=1, max_length=1200)
    counterevidence: str = Field(min_length=1, max_length=1200)
    limitations: str = Field(min_length=1, max_length=800)


async def generate(services, coin: Coin, bars: list[Candle], now: datetime) -> dict:
    if len(bars) < 25:
        raise HTTPException(422, "Load at least 25 closed 1H bars before requesting a report.")
    stats = describe(bars)
    macro, events = await asyncio.gather(
        asyncio.to_thread(observations, services.env_settings.cosmos_data_dir, now.date()),
        asyncio.to_thread(services.durable_official_events),
    )
    evidence = {
        "instrument": coin + "/USDT",
        "compiled_at": now.isoformat(),
        "last_close": stats.pop("values")[-1],
        "hourly": {**stats, "as_of": stats["as_of"].isoformat()},
        "macro": [
            {"series": item["key"], "date": item["date"], "last": item["values"][-1]}
            for item in macro["rows"]
        ],
        "calendar": [
            {"event": event.event_type.value, "time": event.scheduled_at.isoformat()}
            for event in events
            if now - timedelta(days=1) <= event.scheduled_at <= now + timedelta(days=7)
        ][:12],
    }
    try:
        result, _ = await services.ai_gateway.generate_json(
            system=(
                "Produce a concise Chinese research note using only the supplied observations. "
                "Describe 24-hour change, 12-hour momentum and hourly log-return volatility "
                "(fractions), macro context, counterevidence and limitations. Flag stale, "
                "missing and mismatched dates. Scheduled events have no known outcome. "
                "Never invent market data or provide orders, price targets or sizing. "
                "Return only the requested JSON object."
            ),
            prompt=json.dumps(evidence, allow_nan=False),
            schema=ResearchBrief.model_json_schema(),
            schema_name="terminal_research_brief",
            operation="terminal_research_brief",
            max_tokens=1400,
            thinking_enabled=False,
        )
        brief = ResearchBrief.model_validate(result.data)
    except AIProviderError as exc:
        if exc.code == AIErrorCode.NOT_CONFIGURED:
            raise HTTPException(
                503, "Configure a model in System before requesting a report."
            ) from exc
        raise HTTPException(502, f"Research model unavailable ({exc.code.value}).") from exc
    except ValidationError as exc:
        raise HTTPException(502, "The model returned an invalid report.") from exc
    return {
        "report": brief,
        "provider": result.provider,
        "model": result.model,
        "evidence": evidence,
        "dataset": fingerprint(bars),
    }
