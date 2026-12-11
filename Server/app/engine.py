"""Call the shared JS engine without shell execution."""

import asyncio
import json
import os
from pathlib import Path
import shutil

from fastapi import HTTPException
import httpx
from pydantic import ValidationError

from app.schemas import EngineResult


RUNNER = Path(__file__).resolve().parents[2] / "Engine" / "src" / "runner.cjs"
ENGINE_TIMEOUT = 5
slots = asyncio.Semaphore(4)


def _remote_engine_url() -> str | None:
    raw = os.getenv("ENGINE_URL", "").strip().rstrip("/")
    if not raw:
        return None
    if not raw.startswith(("http://", "https://")):
        raise HTTPException(status_code=503, detail="ENGINE_UNAVAILABLE")
    return raw


async def _run_remote_engine(base_url: str, payload: dict, max_output: int) -> bytes:
    try:
        async with httpx.AsyncClient(timeout=ENGINE_TIMEOUT, trust_env=False) as client:
            response = await client.post(f"{base_url}/run", json=payload)
    except httpx.TimeoutException:
        raise HTTPException(status_code=503, detail="ENGINE_TIMEOUT") from None
    except httpx.HTTPError:
        raise HTTPException(status_code=503, detail="ENGINE_UNAVAILABLE") from None
    if response.status_code != 200 or len(response.content) > max_output:
        raise HTTPException(status_code=503, detail="ENGINE_ERROR")
    return response.content


async def run_engine(payload: dict, max_output: int = 1_000_000) -> bytes:
    remote = _remote_engine_url()
    if remote is not None:
        return await _run_remote_engine(remote, payload, max_output)
    node = shutil.which(os.getenv("NODE_BINARY", "node"))
    if not node or not RUNNER.is_file():
        raise HTTPException(status_code=503, detail="ENGINE_UNAVAILABLE")
    async with slots:
        try:
            process = await asyncio.create_subprocess_exec(
                node,
                str(RUNNER),
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
        except OSError:
            raise HTTPException(status_code=503, detail="ENGINE_UNAVAILABLE") from None
        try:
            stdout, _ = await asyncio.wait_for(
                process.communicate(json.dumps(payload, ensure_ascii=False).encode()),
                timeout=ENGINE_TIMEOUT,
            )
        except (TimeoutError, asyncio.CancelledError) as error:
            if process.returncode is None:
                process.kill()
            await process.communicate()
            if isinstance(error, asyncio.CancelledError):
                raise
            raise HTTPException(status_code=503, detail="ENGINE_TIMEOUT") from None
    if process.returncode != 0 or len(stdout) > max_output:
        raise HTTPException(status_code=503, detail="ENGINE_ERROR")
    return stdout


async def calculate(state: dict, months: int) -> EngineResult:
    stdout = await run_engine({"state": state, "months": months})
    try:
        result = EngineResult.model_validate_json(stdout)
        if len(result.monthlyResults) != months + 1:
            raise ValueError("Invalid period")
        for index, row in enumerate(result.monthlyResults):
            if row.month != index or row.total != row.cash + row.saved - row.unpaid:
                raise ValueError("Inconsistent result")
        rows = result.monthlyResults
        final = rows[-1]
        goal = next((row.month for row in rows if row.total >= state["initial"]["target"]), None)
        first_shortage = next((row.month for row in rows if row.short > 0), None)
        if result.summary.model_dump() != {
            "goalMonth": goal,
            "finalNetAssets": final.total,
            "finalCash": final.cash,
            "finalSaved": final.saved,
            "firstShortageMonth": first_shortage,
            "shortageMonths": sum(row.short > 0 for row in rows),
            "unmetTotal": final.unpaid,
        }:
            raise ValueError("Inconsistent summary")
        return result
    except (ValidationError, ValueError):
        raise HTTPException(status_code=503, detail="ENGINE_OUTPUT_INVALID") from None
