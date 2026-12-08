"""User-approved AI plan changes."""

import os
import time
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import ValidationError
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.request_limits import limited_ai_owner
from app import llm
from app import ai_explanation
from app.ai_changes import model_context, describe_changes
from app.financial_conditions import build_candidate, month_name, month_number
from app.events import EVENTS
from app.ai_schemas import (
    ApplyChange,
    ApplyResult,
    Extraction,
    ParseChange,
    ProposalResponse,
    ProposalComparison,
    ExplainRequest,
    ExplainResult,
)
from app.database import get_session
from app.engine import calculate
from app.models import AIProposal, AIExplanation, AIClarification, Plan, Run
from app.sessions import get_owner
from app.plan_store import owned_plan, summary as plan_summary
from app.simulations import detail as run_detail


router = APIRouter(prefix="/ai", tags=["ai"])


@router.post("/explain", response_model=ExplainResult)
async def explain(
    payload: ExplainRequest,
    response: Response,
    owner: str = Depends(limited_ai_owner),
    session: AsyncSession = Depends(get_session),
):
    response.headers["Cache-Control"] = "no-store"
    run = await session.scalar(
        select(Run).where(Run.id == str(payload.runId), Run.owner_id == owner)
    )
    if run is None:
        raise HTTPException(404, detail="RUN_NOT_FOUND")
    if "aiComparison" not in run.input_snapshot:
        raise HTTPException(422, detail="COMPARISON_REQUIRED")

    def stored(row):
        return {
            "text": row.text,
            "source": "llm",
            "attempts": row.attempts,
            "fallbackReason": None,
            "verifiedNumbers": True,
        }

    cached = await session.get(AIExplanation, run.id)
    if (
        cached
        and cached.prompt_version == ai_explanation.PROMPT_VERSION
        and cached.model == os.getenv("LLM_MODEL", "")
    ):
        return stored(cached)
    result = await ai_explanation.generate(
        run.input_snapshot["aiComparison"], run.input_snapshot["aiExplanation"]
    )
    if result["source"] == "llm":
        if cached:
            cached.text = result["text"]
            cached.model = os.environ["LLM_MODEL"]
            cached.prompt_version = ai_explanation.PROMPT_VERSION
            cached.attempts = result["attempts"]
        else:
            session.add(
                AIExplanation(
                    run_id=run.id,
                    owner_id=owner,
                    text=result["text"],
                    model=os.environ["LLM_MODEL"],
                    prompt_version=ai_explanation.PROMPT_VERSION,
                    attempts=result["attempts"],
                )
            )
        try:
            await session.commit()
        except IntegrityError:
            await session.rollback()
            cached = await session.get(AIExplanation, run.id)
            if cached is None:
                raise
            return stored(cached)
    return result


@router.post("/parse-change", response_model=ProposalResponse)
async def parse_change(
    payload: ParseChange,
    response: Response,
    owner: str = Depends(limited_ai_owner),
    session: AsyncSession = Depends(get_session),
):
    response.headers["Cache-Control"] = "no-store"
    plan = await owned_plan(str(payload.planId), owner, session)
    if plan.state["month"] == 120:
        raise HTTPException(422, detail="SIMULATION_FINISHED")
    original_message, turns = payload.message, []
    if payload.clarificationId is not None:
        prior = await session.scalar(
            select(AIClarification).where(
                AIClarification.id == str(payload.clarificationId),
                AIClarification.owner_id == owner,
            )
        )
        if prior is None:
            raise HTTPException(404, "CLARIFICATION_NOT_FOUND")
        if prior.plan_id != plan.id:
            raise HTTPException(409, "CLARIFICATION_PLAN_MISMATCH")
        if prior.expires_at <= int(time.time()):
            raise HTTPException(410, "CLARIFICATION_EXPIRED")
        if len(prior.turns) >= 3:
            raise HTTPException(422, "CLARIFICATION_LIMIT")
        original_message = prior.original_message
        turns = [*prior.turns, {"question": prior.question, "answer": payload.message}]
    context = model_context(plan.state)
    if turns:
        context["clarificationTurns"] = turns
    extraction_message = original_message
    unresolved_start = False
    if turns and turns[-1]["question"] == llm.START_MONTH_QUESTION:
        answer = turns[-1]["answer"].strip().rstrip(".")
        if answer == "독립한 다음 달부터":
            independently_housed = 12 in plan.state["events"] and any(
                entry["month"] == 12 and entry["text"] == EVENTS[12]["a"]
                for entry in plan.state["logs"]
            )
            if independently_housed:
                start = month_name(month_number(plan.state["startMonth"]) + 13)
                extraction_message = llm.UNANCHORED_START.sub(
                    f"{start}부터", original_message, count=1
                )
                context.pop("clarificationTurns", None)
            else:
                unresolved_start = True
        elif not llm.MONTH_REFERENCE.search(answer):
            unresolved_start = True
    if unresolved_start:
        extraction = Extraction(
            status="needs_clarification", changes=[], question=llm.START_MONTH_QUESTION
        )
    else:
        extraction = await llm.extract(extraction_message, context)
    common = {
        "basePlanId": plan.id,
        "message": original_message,
        "model": os.getenv("LLM_MODEL"),
        "promptVersion": llm.PROMPT_VERSION,
    }
    if extraction.status != "ready":
        if extraction.status == "needs_clarification":
            clarification = AIClarification(
                id=str(uuid4()),
                owner_id=owner,
                plan_id=plan.id,
                expires_at=int(time.time()) + 1800,
                original_message=original_message,
                question=extraction.question,
                turns=turns,
            )
            session.add(clarification)
            await session.commit()
            return {
                **common,
                "status": extraction.status,
                "question": extraction.question,
                "clarificationId": clarification.id,
                "expiresAt": clarification.expires_at,
            }
        return {**common, "status": extraction.status, "question": extraction.question}
    try:
        candidate, preview = build_candidate(plan.state, extraction.changes)
        preview_details = describe_changes(plan.state, extraction.changes)
    except (ValueError, ValidationError):
        return {
            **common,
            "status": "invalid_change",
            "question": "변경 후 금액이나 적용 기간이 유효하지 않습니다. 금액과 연월을 확인해주세요.",
        }
    proposal = AIProposal(
        id=str(uuid4()),
        owner_id=owner,
        base_plan_id=plan.id,
        expires_at=int(time.time()) + 1800,
        message=original_message,
        intents=[change.model_dump() for change in extraction.changes],
        candidate=candidate,
        model=os.getenv("LLM_MODEL", "test-double"),
        prompt_version=llm.PROMPT_VERSION,
    )
    session.add(proposal)
    await session.commit()
    return {
        **common,
        "status": "ready",
        "proposalId": proposal.id,
        "changes": proposal.intents,
        "preview": preview,
        "previewDetails": preview_details,
        "expiresAt": proposal.expires_at,
    }


async def applied(proposal, owner, session):
    plan = await owned_plan(proposal.applied_plan_id, owner, session)
    run = await session.scalar(
        select(Run).where(Run.id == proposal.applied_run_id, Run.owner_id == owner)
    )
    return {
        "plan": {**plan_summary(plan), "state": plan.state},
        "run": run_detail(run),
        "comparison": run.input_snapshot["aiComparison"],
        "explanation": run.input_snapshot["aiExplanation"],
        "explanationSource": "template",
        "toolsExecuted": ["run_simulation:base", "run_simulation:candidate", "compare_plans"],
    }


def compare_summaries(reference, result):
    return {
        "baseGoalMonth": reference.summary.goalMonth,
        "candidateGoalMonth": result.summary.goalMonth,
        "finalAssetsDifference": result.summary.finalNetAssets - reference.summary.finalNetAssets,
        "shortageMonthsDifference": result.summary.shortageMonths
        - reference.summary.shortageMonths,
    }


@router.get("/proposals/{proposal_id}/comparison", response_model=ProposalComparison)
async def preview_comparison(
    proposal_id: UUID,
    response: Response,
    owner: str = Depends(limited_ai_owner),
    session: AsyncSession = Depends(get_session),
):
    response.headers["Cache-Control"] = "no-store"
    proposal = await session.scalar(
        select(AIProposal).where(AIProposal.id == str(proposal_id), AIProposal.owner_id == owner)
    )
    if proposal is None:
        raise HTTPException(404, detail="PROPOSAL_NOT_FOUND")
    if proposal.expires_at <= int(time.time()):
        raise HTTPException(410, detail="PROPOSAL_EXPIRED")
    base = await owned_plan(proposal.base_plan_id, owner, session)
    reference = await calculate(base.state, 120)
    candidate = await calculate(proposal.candidate, 120)
    next_month = base.state["month"] + 1
    return {
        **compare_summaries(reference, candidate),
        "nextMonthBaseCash": reference.monthlyResults[next_month].cash,
        "nextMonthCandidateCash": candidate.monthlyResults[next_month].cash,
    }


@router.post("/proposals/{proposal_id}/apply", response_model=ApplyResult)
async def apply_change(
    proposal_id: UUID,
    payload: ApplyChange,
    response: Response,
    owner: str = Depends(limited_ai_owner),
    session: AsyncSession = Depends(get_session),
):
    response.headers["Cache-Control"] = "no-store"
    proposal = await session.scalar(
        select(AIProposal).where(AIProposal.id == str(proposal_id), AIProposal.owner_id == owner)
    )
    if proposal is None:
        raise HTTPException(404, detail="PROPOSAL_NOT_FOUND")
    if proposal.applied_plan_id:
        return await applied(proposal, owner, session)
    if proposal.expires_at <= int(time.time()):
        raise HTTPException(410, detail="PROPOSAL_EXPIRED")
    base = await owned_plan(proposal.base_plan_id, owner, session)
    # Fixed server orchestration: no model-selected executable name, URL or arbitrary tools.
    reference = await calculate(base.state, 120)
    result = await calculate(proposal.candidate, 120)
    comparison = compare_summaries(reference, result)

    def goal(month):
        return (
            "기간 내 미달성"
            if month is None
            else ("시작 시점 달성" if month == 0 else f"{month}개월차")
        )

    explanation = (
        f"같은 120개월을 비교했습니다. 목표 최초 달성은 기존 {goal(reference.summary.goalMonth)}, "
        f"변경 후 {goal(result.summary.goalMonth)}입니다. "
        f"기간 말 총자산 차이는 {comparison['finalAssetsDifference']:+,}원, "
        f"현금 부족 기간 차이는 {comparison['shortageMonthsDifference']:+d}개월입니다. "
        "입력한 조건과 가정에 따른 계산입니다."
    )
    plan_id, run_id = str(uuid4()), str(uuid4())
    # Claim and both inserts commit together. Losing concurrent requests cannot create duplicate children.
    claim = await session.execute(
        update(AIProposal)
        .where(AIProposal.id == proposal.id, AIProposal.applied_plan_id.is_(None))
        .values(applied_plan_id=plan_id, applied_run_id=run_id)
    )
    if claim.rowcount != 1:
        await session.rollback()
        await session.refresh(proposal)
        return await applied(proposal, owner, session)
    candidate = proposal.candidate
    plan = Plan(
        id=plan_id,
        owner_id=owner,
        name=candidate["initial"]["name"],
        parent_plan_id=base.id,
        schema_version=1,
        goal_basis="net_assets",
        created_at=int(time.time()),
        state=candidate,
    )
    run = Run(
        id=run_id,
        owner_id=owner,
        request_id=proposal.id,
        plan_id=plan_id,
        plan_version=1,
        engine_version=result.engineVersion,
        months=120,
        created_at=time.time_ns() // 1000,
        input_snapshot={
            "schemaVersion": 1,
            "goalBasis": "net_assets",
            "state": candidate,
            "months": 120,
            "aiProposalId": proposal.id,
            "aiComparison": comparison,
            "aiExplanation": explanation,
            "model": proposal.model,
            "promptVersion": proposal.prompt_version,
        },
        monthly_results=[row.model_dump() for row in result.monthlyResults],
        summary=result.summary.model_dump(),
    )
    session.add_all([plan, run])
    await session.commit()
    await session.refresh(proposal)
    return await applied(proposal, owner, session)
