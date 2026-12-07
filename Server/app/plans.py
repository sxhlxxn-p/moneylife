"""Immutable plan save/load for guest sessions."""

import time
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.models import EventBranch, Plan
from app.sessions import get_owner
from app.plan_store import owned_plan, summary
from app.schemas import PlanCreate, PlanDetail, SavedPlanSummary


router = APIRouter(prefix="/plans", tags=["plans"])


@router.post("", response_model=PlanDetail, status_code=201)
async def create_plan(
    payload: PlanCreate,
    response: Response,
    owner: str = Depends(get_owner),
    session: AsyncSession = Depends(get_session),
):
    if payload.parentPlanId is not None:
        await owned_plan(str(payload.parentPlanId), owner, session)
    plan = Plan(
        id=str(uuid4()),
        owner_id=owner,
        name=payload.state.initial.name,
        parent_plan_id=str(payload.parentPlanId) if payload.parentPlanId else None,
        schema_version=payload.schemaVersion,
        goal_basis=payload.goalBasis,
        created_at=int(time.time()),
        state=payload.state.model_dump(mode="json"),
    )
    session.add(plan)
    await session.commit()
    response.headers["Cache-Control"] = "no-store"
    return {**summary(plan), "state": plan.state}


@router.get("", response_model=list[SavedPlanSummary], response_model_exclude_unset=True)
async def list_plans(
    response: Response,
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    owner: str = Depends(get_owner),
    session: AsyncSession = Depends(get_session),
):
    plans = await session.scalars(
        select(Plan)
        .where(Plan.owner_id == owner)
        .order_by(Plan.created_at.desc(), Plan.id.desc())
        .limit(limit)
        .offset(offset)
    )
    saved = [summary(plan) for plan in plans]
    by_id = {str(entry["id"]): entry for entry in saved}
    if by_id:
        branches = await session.scalars(
            select(EventBranch).where(
                EventBranch.owner_id == owner,
                or_(EventBranch.base_plan_id.in_(by_id), EventBranch.plan_id.in_(by_id)),
            )
        )
        for branch in branches:
            month = branch.command["eventMonth"]
            if branch.base_plan_id in by_id:
                by_id[branch.base_plan_id].update(eventMonth=month, eventPhase="before")
            if branch.plan_id in by_id:
                by_id[branch.plan_id].update(
                    eventMonth=month, eventPhase="after", eventAccepted=branch.command["accepted"]
                )
    response.headers["Cache-Control"] = "no-store"
    return saved


@router.get("/{plan_id}/before-independence", response_model=PlanDetail)
async def before_independence(
    plan_id: UUID,
    response: Response,
    owner: str = Depends(get_owner),
    session: AsyncSession = Depends(get_session),
):
    ancestors = (
        select(Plan.id, Plan.parent_plan_id)
        .where(Plan.id == str(plan_id), Plan.owner_id == owner)
        .cte(recursive=True)
    )
    ancestors = ancestors.union(
        select(Plan.id, Plan.parent_plan_id)
        .join(ancestors, Plan.id == ancestors.c.parent_plan_id)
        .where(Plan.owner_id == owner)
    )
    branch = await session.scalar(
        select(EventBranch)
        .join(ancestors, EventBranch.plan_id == ancestors.c.id)
        .where(
            EventBranch.owner_id == owner,
            EventBranch.command["eventMonth"].as_integer() == 12,
        )
    )
    if branch is None:
        raise HTTPException(404, "PLAN_NOT_FOUND")
    plan = await owned_plan(branch.base_plan_id, owner, session)
    response.headers["Cache-Control"] = "no-store"
    return {**summary(plan), "state": plan.state}


@router.get("/{plan_id}", response_model=PlanDetail)
async def get_plan(
    plan_id: UUID,
    response: Response,
    owner: str = Depends(get_owner),
    session: AsyncSession = Depends(get_session),
):
    plan = await owned_plan(str(plan_id), owner, session)
    response.headers["Cache-Control"] = "no-store"
    return {**summary(plan), "state": plan.state}
