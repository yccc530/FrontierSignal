"""Repository sampling state, independent of source cursors and stored observations."""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import case, func, select

from .github_catalog import FIXED_REPOSITORIES, fixed_repository
from .models import Repository, RepositoryTracking, now
from .network import FetchError


def tracking_key(name):
    fixed = fixed_repository(name)
    return (fixed["catalog_name"] if fixed else name).casefold()


def tracking_name_expression():
    name = func.lower(Repository.full_name)
    return case(
        *[
            (name.in_([value.casefold() for value in (canonical, *aliases)]), canonical.casefold())
            for canonical, _, aliases in FIXED_REPOSITORIES
        ],
        else_=name,
    )


def sampling_tier(repository, at):
    if not repository.tracked:
        return "disabled"
    if fixed_repository(repository.full_name):
        return "watch"
    if repository.created_at and at - timedelta(days=90) <= repository.created_at <= at:
        return "watch"
    history = repository.star_history or {}
    active = (
        sum(
            day["stars"]
            for day in history.get("days", [])
            if (at - timedelta(days=2)).date().isoformat() <= day["date"] <= at.date().isoformat()
        )
        >= 50
    )
    return "watch" if active else "library"


@dataclass
class TrackingOutcome:
    full_name: str
    at: datetime
    tier: str
    stage: str
    error_code: str | None = None
    http_status: int | None = None
    delay: float = 0
    attempted: bool = True

    @classmethod
    def failure(cls, name, tier, stage, error):
        status = error.status if isinstance(error, FetchError) else None
        code = (
            "rate_limit"
            if isinstance(error, FetchError) and error.rate_limited
            else "not_found"
            if status == 404
            else "authentication"
            if status == 401
            else "forbidden"
            if status == 403
            else "http"
            if status is not None
            else "network"
            if isinstance(error, (FetchError, TimeoutError))
            else "invalid_response"
            if isinstance(error, (ValueError, KeyError, TypeError))
            else "unexpected"
        )
        return cls(
            name,
            now(),
            tier,
            stage,
            code,
            status,
            error.delay if isinstance(error, FetchError) else 0,
            error.attempted if isinstance(error, FetchError) else True,
        )


def next_attempt(at, seconds):
    # Also leave room for PostgreSQL clients decoding in a non-UTC session timezone.
    available = (datetime.max.replace(tzinfo=UTC) - at).total_seconds() - 86400
    return at + timedelta(seconds=min(seconds, available))


async def record_tracking_outcome(session, outcome):
    key = tracking_key(outcome.full_name)
    row = await session.get(RepositoryTracking, key)
    if row and row.updated_at > outcome.at:
        return
    if row is None:
        row = RepositoryTracking(full_name=key, consecutive_failures=0)
        session.add(row)
    row.updated_at, row.sampling_tier = outcome.at, outcome.tier
    if outcome.attempted:
        row.last_attempt_at = outcome.at
    row.error_code, row.http_status = outcome.error_code, outcome.http_status
    row.error_stage = outcome.stage if outcome.error_code else None
    if not outcome.error_code:
        row.last_success_at = outcome.at
        row.consecutive_failures = 0
        delay = 3600 if outcome.tier == "watch" else 6 * 3600
    elif outcome.error_code == "rate_limit":
        # Shared quota exhaustion is not evidence that this repository is broken.
        delay = max(60, outcome.delay)
    else:
        row.consecutive_failures += 1
        base = {
            "not_found": 6 * 3600,
            "forbidden": 3600,
            "authentication": 3600,
            "invalid_response": 1800,
        }.get(outcome.error_code, 600)
        delay = max(
            outcome.delay, min(7 * 86400, base * 2 ** min(row.consecutive_failures - 1, 10))
        )
    row.next_attempt_at = next_attempt(outcome.at, delay)
    await session.flush()


async def cooling_repositories(session):
    return set(
        await session.scalars(
            select(RepositoryTracking.full_name).where(
                RepositoryTracking.next_attempt_at > now(),
            )
        )
    )


def tracking_view(row):
    return {
        "full_name": row.full_name,
        "sampling_tier": row.sampling_tier,
        "last_attempt_at": row.last_attempt_at,
        "last_success_at": row.last_success_at,
        "next_attempt_at": row.next_attempt_at,
        "consecutive_failures": row.consecutive_failures,
        "error_code": row.error_code,
        "http_status": row.http_status,
        "error_stage": row.error_stage,
    }
