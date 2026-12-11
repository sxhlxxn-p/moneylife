"""Settings precedence and redacted diagnostics. Author: sxhlxxn."""
import asyncio
import importlib.util
import json
import os
from pathlib import Path

from fastapi import HTTPException
import httpx
import pytest

from app import llm
from app.settings import LLM_KEYS, configuration_status, load_llm_settings

ROOT = Path(__file__).resolve().parents[2]


def module(name, file):
    spec = importlib.util.spec_from_file_location(name, ROOT / file)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


setup = module('llm_setup_script', 'Server/scripts/setup_llm.py')
diagnostic = module('llm_diagnostic_script', 'Server/scripts/check_llm.py')


def test_file_loads_only_llm_settings_and_environment_takes_precedence(tmp_path, monkeypatch):
    for key in LLM_KEYS:
        monkeypatch.setenv(key, 'temporary-before-load')
        monkeypatch.delenv(key)
    monkeypatch.setenv('DATABASE_URL', 'existing-database')
    monkeypatch.setenv('LLM_MODEL', 'deployment-model')
    path = tmp_path / '.env'
    path.write_text("LLM_PROVIDER='openai'\nLLM_MODEL='local-model'\nOPENAI_API_KEY='test-${VALUE}'\nDATABASE_URL='ignored-database'\n")
    load_llm_settings(path)
    assert os.environ['LLM_MODEL'] == 'deployment-model'
    assert os.environ['OPENAI_API_KEY'] == 'test-${VALUE}'
    assert os.environ['DATABASE_URL'] == 'existing-database'


def test_hidden_setup_preserves_other_settings_and_writes_private_file(tmp_path, monkeypatch):
    path = tmp_path / '.env'
    path.write_text('# Existing settings\nDATABASE_URL=sqlite+aiosqlite:///local.db\nLLM_MODEL=old\n')
    calls = []
    real_chmod, real_replace = setup.os.chmod, setup.os.replace
    def chmod(target, mode, *args, **kwargs):
        calls.append(('chmod', os.fspath(target), mode))
        return real_chmod(target, mode, *args, **kwargs)
    def replace(source, destination, *args, **kwargs):
        calls.append(('replace', os.fspath(source), os.fspath(destination)))
        return real_replace(source, destination, *args, **kwargs)
    monkeypatch.setattr(setup.os, 'chmod', chmod)
    monkeypatch.setattr(setup.os, 'replace', replace)
    setup.write_settings(path, 'test-model', 'unit-test-key')
    monkeypatch.undo()
    from dotenv import dotenv_values
    values = dotenv_values(path)
    assert values['DATABASE_URL'] == 'sqlite+aiosqlite:///local.db'
    assert values['LLM_MODEL'] == 'test-model'
    assert values['OPENAI_API_KEY'] == 'unit-test-key'
    # The temporary file is made private before it atomically replaces the settings file.
    final = [call for call in calls if call[0] == 'replace' and call[2] == os.fspath(path)]
    assert len(final) == 1
    temporary = final[0][1]
    assert ('chmod', temporary, 0o600) in calls[:calls.index(final[0])]
    assert not os.path.exists(temporary)
    if os.name != 'nt':
        assert (path.stat().st_mode & 0o777) == 0o600


def test_invalid_setup_does_not_overwrite_existing_file(tmp_path):
    path = tmp_path / '.env'
    path.write_text('KEEP=value\n')
    for model, key in [('', 'key'), ('sk-looks-like-a-key', 'key'), ('model', ''), ('model\nX=1', 'key')]:
        with pytest.raises(ValueError):
            setup.write_settings(path, model, key)
        assert path.read_text() == 'KEEP=value\n'


def test_status_does_not_expose_credentials_and_empty_env_does_not_fall_back(tmp_path, monkeypatch):
    monkeypatch.setenv('OPENAI_API_KEY', '')
    monkeypatch.setenv('LLM_MODEL', 'model-not-for-output')
    monkeypatch.setenv('LLM_PROVIDER', 'openai')
    path = tmp_path / '.env'
    path.write_text('OPENAI_API_KEY=do-not-load-this\n')
    load_llm_settings(path)
    status = configuration_status()
    assert not status['configured']
    assert status['missing'] == ['OPENAI_API_KEY']
    assert 'model-not-for-output' not in json.dumps(status)
    assert 'do-not-load-this' not in json.dumps(status)


@pytest.mark.parametrize('status,code,expected', [
    (401, 'invalid_api_key', 'LLM_AUTHENTICATION_FAILED'),
    (403, None, 'LLM_ACCESS_DENIED'),
    (403, 'model_not_found', 'LLM_MODEL_UNAVAILABLE'),
    (404, None, 'LLM_MODEL_UNAVAILABLE'),
    (429, 'insufficient_quota', 'LLM_QUOTA_EXCEEDED'),
    (429, 'credit_balance_exhausted', 'LLM_QUOTA_EXCEEDED'),
    (429, 'project_spend_limit_exceeded', 'LLM_QUOTA_EXCEEDED'),
    (429, 'rate_limit_exceeded', 'LLM_RATE_LIMITED'),
    (400, None, 'LLM_REQUEST_INVALID'),
    (500, None, 'LLM_UNAVAILABLE'),
])
def test_http_failure_is_classified_without_echoing_provider_messages(status, code, expected, monkeypatch):
    monkeypatch.setenv('OPENAI_API_KEY', 'unit-test-key-never-print')
    monkeypatch.setenv('LLM_MODEL', 'test-model')
    monkeypatch.setenv('LLM_PROVIDER', 'openai')
    real_client = httpx.AsyncClient
    def handle(request):
        return httpx.Response(status, json={'error': {'code': code, 'message': 'unit-test-key-never-print'}})
    monkeypatch.setattr(llm.httpx, 'AsyncClient', lambda **kwargs: real_client(transport=httpx.MockTransport(handle), **kwargs))
    with pytest.raises(HTTPException) as error:
        asyncio.run(llm.extract('테스트', {}))
    assert error.value.detail == expected
    assert 'unit-test-key-never-print' not in str(error.value)


@pytest.mark.parametrize('responses, headers, error_code', [
    ((503, 200), {}, None),
    ((503, 503), {}, 'LLM_UNAVAILABLE'),
    ((503,), {'Retry-After': '30'}, 'LLM_UNAVAILABLE'),
    ((429,), {}, 'LLM_RATE_LIMITED'),
])
def test_gemini_only_retries_temporary_503_once(responses, headers, error_code, monkeypatch):
    monkeypatch.setenv('GEMINI_API_KEY', 'test-key')
    monkeypatch.setenv('LLM_MODEL', 'gemini-3.1-flash-lite')
    monkeypatch.setenv('LLM_PROVIDER', 'gemini')
    real_client = httpx.AsyncClient
    calls = []
    async def no_wait(seconds):
        assert seconds == 1
    def handle(request):
        status = responses[len(calls)]
        calls.append(request.content)
        return httpx.Response(status, headers=headers, json={'candidates': [{
            'finishReason': 'STOP',
            'content': {'parts': [{'text': '{"status":"unsupported","changes":[],"question":"미지원 요청"}'}]},
        }]})
    monkeypatch.setattr(llm.asyncio, 'sleep', no_wait)
    monkeypatch.setattr(llm.httpx, 'AsyncClient', lambda **kwargs: real_client(transport=httpx.MockTransport(handle), **kwargs))
    if error_code is None:
        assert asyncio.run(llm.extract('주식 사줘', {})).status == 'unsupported'
    else:
        with pytest.raises(HTTPException) as error:
            asyncio.run(llm.extract('주식 사줘', {}))
        assert error.value.detail == error_code
    assert len(calls) == len(responses)
    assert all(body == calls[0] for body in calls)


def test_diagnostic_does_not_call_provider_unless_live_requested(monkeypatch):
    monkeypatch.setenv('OPENAI_API_KEY', 'unit-test-key')
    monkeypatch.setenv('LLM_MODEL', 'test-model')
    monkeypatch.setenv('LLM_PROVIDER', 'openai')
    async def forbidden(*args, **kwargs):
        pytest.fail('offline diagnostic called a provider')
    monkeypatch.setattr(llm, 'extract', forbidden)
    result = asyncio.run(diagnostic.check(False))
    assert result['configuration']['configured']
    assert not result['liveAttempted']
    assert 'unit-test-key' not in json.dumps(result)


def test_missing_config_stops_even_live_diagnostic(monkeypatch):
    monkeypatch.delenv('OPENAI_API_KEY', raising=False)
    monkeypatch.delenv('LLM_MODEL', raising=False)
    result = asyncio.run(diagnostic.check(True))
    assert not result['liveAttempted']
    assert result['error'] == 'LLM_NOT_CONFIGURED'


@pytest.mark.parametrize('amount,passed', [(200000, True), (100000, False)])
def test_live_diagnostic_makes_one_request_and_checks_semantic_result(monkeypatch, amount, passed):
    from app.ai_schemas import Extraction, ChangeIntent
    monkeypatch.setenv('OPENAI_API_KEY', 'unit-test-key')
    monkeypatch.setenv('LLM_MODEL', 'test-model')
    monkeypatch.setenv('LLM_PROVIDER', 'openai')
    calls = []
    async def extract(message, context):
        calls.append((message, context))
        return Extraction(status='ready', question=None, changes=[ChangeIntent(
            field='expense', operation='subtract', amount=amount, startMonth='2026-11', endMonth=None)])
    monkeypatch.setattr(llm, 'extract', extract)
    result = asyncio.run(diagnostic.check(True))
    assert len(calls) == 1
    assert result['liveAttempted']
    assert result['livePassed'] is passed
    assert ('error' in result) is not passed


def test_ollama_uses_configurable_base_url_and_rejects_invalid_scheme(monkeypatch):
    monkeypatch.setenv('LLM_PROVIDER', 'ollama')
    monkeypatch.setenv('LLM_MODEL', 'qwen3.5:4b')
    monkeypatch.setenv('OLLAMA_BASE_URL', 'http://ollama:11434/')
    real_client = httpx.AsyncClient
    urls = []

    def handle(request):
        urls.append(str(request.url))
        return httpx.Response(200, json={
            'done': True,
            'done_reason': 'stop',
            'message': {'content': '{"status":"unsupported","changes":[],"question":"미지원"}'},
        })

    monkeypatch.setattr(llm.httpx, 'AsyncClient', lambda **kwargs: real_client(transport=httpx.MockTransport(handle), **kwargs))
    assert asyncio.run(llm.extract('주식 사줘', {})).status == 'unsupported'
    assert urls == ['http://ollama:11434/api/chat']

    monkeypatch.setenv('OLLAMA_BASE_URL', 'ftp://ollama:11434')
    with pytest.raises(HTTPException) as err:
        asyncio.run(llm.extract('주식 사줘', {}))
    assert err.value.status_code == 503 and err.value.detail == 'LLM_UNAVAILABLE'
