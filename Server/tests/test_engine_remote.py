"""Remote HTTP Engine adapter tests when ENGINE_URL is configured."""

import asyncio
import json

from fastapi import HTTPException
import httpx
import pytest

from app import engine


def test_remote_engine_posts_payload_and_returns_body(monkeypatch):
    monkeypatch.setenv("ENGINE_URL", "http://engine:4000/")
    real_client = httpx.AsyncClient
    captured = []

    def handle(request):
        captured.append((request.method, str(request.url), json.loads(request.content)))
        return httpx.Response(200, content=b'{"ok":true}')

    monkeypatch.setattr(
        engine.httpx,
        "AsyncClient",
        lambda **kwargs: real_client(transport=httpx.MockTransport(handle), **kwargs),
    )
    output = asyncio.run(engine.run_engine({"months": 12, "state": {"month": 0}}))
    assert output == b'{"ok":true}'
    assert captured == [("POST", "http://engine:4000/run", {"months": 12, "state": {"month": 0}})]


def test_remote_engine_maps_timeout_connection_error_and_oversized_response(monkeypatch):
    monkeypatch.setenv("ENGINE_URL", "http://engine:4000")
    real_client = httpx.AsyncClient

    def make_client(handler):
        monkeypatch.setattr(
            engine.httpx,
            "AsyncClient",
            lambda **kwargs: real_client(transport=httpx.MockTransport(handler), **kwargs),
        )

    def timeout(request):
        raise httpx.ReadTimeout("timed out", request=request)

    make_client(timeout)
    with pytest.raises(HTTPException) as err:
        asyncio.run(engine.run_engine({"months": 12}))
    assert err.value.status_code == 503 and err.value.detail == "ENGINE_TIMEOUT"

    def unavailable(request):
        raise httpx.ConnectError("refused", request=request)

    make_client(unavailable)
    with pytest.raises(HTTPException) as err:
        asyncio.run(engine.run_engine({"months": 12}))
    assert err.value.status_code == 503 and err.value.detail == "ENGINE_UNAVAILABLE"

    make_client(lambda req: httpx.Response(422, json={"detail": "CALCULATION_FAILED"}))
    with pytest.raises(HTTPException) as err:
        asyncio.run(engine.run_engine({"months": 12}))
    assert err.value.status_code == 503 and err.value.detail == "ENGINE_ERROR"

    make_client(lambda req: httpx.Response(200, content=b"x" * 200))
    with pytest.raises(HTTPException) as err:
        asyncio.run(engine.run_engine({"months": 12}, max_output=100))
    assert err.value.status_code == 503 and err.value.detail == "ENGINE_ERROR"


def test_remote_engine_rejects_invalid_scheme(monkeypatch):
    monkeypatch.setenv("ENGINE_URL", "ftp://engine:4000")
    with pytest.raises(HTTPException) as err:
        asyncio.run(engine.run_engine({"months": 12}))
    assert err.value.status_code == 503 and err.value.detail == "ENGINE_UNAVAILABLE"
