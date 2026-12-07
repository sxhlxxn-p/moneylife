from copy import deepcopy
import pytest
from sqlalchemy import select, func
from app import database
from app.models import Plan, Run
from sqlalchemy.ext.asyncio import AsyncSession
import asyncio


def command(payload, event=12, accepted=True):
    base = deepcopy(payload)
    base['state'].update(month=event, changes=[], events=[], logs=[])
    return {'requestId': 'c96744a7-76a7-4eee-a3a7-ceb14e129f08', 'base': base,
            'eventMonth': event, 'accepted': accepted}

@pytest.mark.parametrize('event', [12, 30, 48, 72, 96])
def test_event_saves_immutable_original_child_and_run(client, payload, event):
    body = command(payload, event)
    response = client.post('/event-branches', json=body)
    assert response.status_code == 201, response.text
    result = response.json()
    assert result['plan']['parentPlanId'] == result['basePlan']['id']
    assert result['run']['planId'] == result['plan']['id']
    assert result['basePlan']['state']['events'] == []
    assert result['plan']['state']['events'] == [event]
    assert all(c['m'] == event+1 or event == 30 for c in result['plan']['state']['changes'])
    if event == 30:
        assert [result['run']['monthlyResults'][m]['income'] for m in [31,32,33]] == [0,0,0]
        assert result['run']['monthlyResults'][34]['income'] == 2500000
    assert client.get('/plans/'+result['basePlan']['id']).json()['state']['changes'] == []
    assert client.post('/event-branches', json=body).json() == result
    assert len(client.get('/plans').json()) == 2
    body['accepted'] = False
    assert client.post('/event-branches', json=body).status_code == 409


def test_rejected_event_is_recorded_without_financial_changes(client, payload):
    result = client.post('/event-branches', json=command(payload, accepted=False)).json()
    assert result['plan']['state']['changes'] == []
    assert result['plan']['state']['events'] == [12]
    path = f"/plans/{result['plan']['id']}/before-independence"
    assert client.get(path).json() == result['basePlan']
    client.cookies.clear()
    assert client.get(path).status_code == 404


def test_invalid_event_and_foreign_parent_rejected(client, payload):
    body = command(payload)
    body['base']['state']['month'] = 13
    assert client.post('/event-branches', json=body).status_code == 422
    body = command(payload)
    parent = client.post('/plans', json=body['base']).json()['id']
    client.cookies.clear()
    body['base']['parentPlanId'] = parent
    assert client.post('/event-branches', json=body).status_code == 404
    assert client.get(f'/plans/{parent}/before-independence').status_code == 404


def test_engine_failure_does_not_save_either_plan(client, payload, monkeypatch):
    from app import events
    from fastapi import HTTPException
    async def fail(*args, **kwargs):
        raise HTTPException(503, 'ENGINE_UNAVAILABLE')
    monkeypatch.setattr(events, 'calculate', fail)
    assert client.post('/event-branches', json=command(payload)).status_code == 503
    assert client.get('/plans').json() == []


def test_event_log_trim_preserves_earlier_choice_logs(client, payload):
    from app.events import EVENTS
    body = command(payload, 30)
    choice12 = {'month': 12, 'text': EVENTS[12]['a']}
    filler = [{'month': 29 - i % 29, 'text': f'기록 {i}'} for i in range(79)]
    body['base']['state']['events'] = [12]
    body['base']['state']['logs'] = [*filler, choice12]
    response = client.post('/event-branches', json=body)
    assert response.status_code == 201, response.text
    logs = response.json()['plan']['state']['logs']
    assert len(logs) == 80
    assert logs[0] == {'month': 30, 'text': EVENTS[30]['a']}
    assert logs[-1] == choice12
    assert filler[-1] not in logs
    assert logs[1:79] == filler[:78]


def test_retain_logs_keeps_multiple_choices_under_pressure():
    from app.events import EVENTS, retain_logs
    choices = [{'month': m, 'text': EVENTS[m][k]} for m, k in [(96, 'a'), (48, 'b'), (12, 'a')]]
    notes = [{'month': 50, 'text': f'메모 {i}'} for i in range(80)]
    logs = [choices[0], *notes[:40], choices[1], *notes[40:], choices[2]]
    kept = retain_logs(logs)
    assert len(kept) == 80
    assert all(choice in kept for choice in choices)
    assert kept == [choices[0], *notes[:40], choices[1], *notes[40:77], choices[2]]
    # A month/text mismatch is not a choice log and is evicted first.
    fake = {'month': 30, 'text': EVENTS[12]['a']}
    assert retain_logs([*choices, fake], 3) == choices
    # When every entry is a choice log, the tail-most entry is dropped.
    assert retain_logs(choices, 2) == choices[:2]
    assert retain_logs(logs[:10]) == logs[:10]


def test_event_exceeding_history_limit_is_rejected_without_storage(client, payload):
    body = command(payload)
    body['base']['state']['changes'] = [{'type': 'expense', 'v': 0, 'm': 1}] * 200
    response = client.post('/event-branches', json=body)
    assert response.status_code == 422
    assert client.get('/plans').json() == []
