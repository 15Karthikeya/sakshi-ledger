"""Local-only budget and quota regressions; no provider requests."""

import asyncio
from types import SimpleNamespace

import pytest
from livekit.agents.llm import ChatContext, FunctionCall, FunctionCallOutput

from app.services.llm_budget import (
    BudgetUnavailable,
    ContextTooLarge,
    ProviderBudget,
    QuotaUnavailable,
    active_reservation,
    reset_seconds,
    working_context,
)


def test_provider_header_and_local_reservations_are_not_counted_twice():
    quota = ProviderBudget()
    entry = quota.reserve(3000, 8000)
    token = active_reservation.set(entry)
    try:
        asyncio.run(quota.response(SimpleNamespace(status_code=200, headers={
            "x-ratelimit-remaining-tokens": "5000", "x-ratelimit-reset-tokens": "60s",
        })))
    finally:
        active_reservation.reset(token)
    assert quota.available(8000) == 5000
    quota.reserve(4000, 8000)
    assert quota.available(8000) == 1000


def test_confirmed_cached_usage_releases_local_reservation_only_once():
    quota = ProviderBudget()
    entry = quota.reserve(4000, 8000)  # Never predict a cache hit.
    quota.reconcile(entry, 900, cached_tokens=2100)
    quota.reconcile(entry, 900, cached_tokens=2100)
    assert quota.available(8000) == 7100


def test_capacity_exhaustion_has_a_deadline_but_oversize_is_a_different_error():
    quota = ProviderBudget()
    quota.reserve(7000, 8000)
    with pytest.raises(QuotaUnavailable) as exhausted:
        quota.reserve(2000, 8000)
    assert exhausted.value.retry_at > 0
    chat = ChatContext()
    chat.add_message(role="user", content="Do not truncate this input " * 1000)
    with pytest.raises(ContextTooLarge):
        working_context(chat, [], 1000, 768)


def test_working_budget_keeps_current_evidence_and_tool_pairs_without_mutating_memory():
    chat = ChatContext()
    chat.add_message(role="system", content="Never invent authorization")
    for _ in range(15):
        chat.add_message(role="user", content="earlier request " * 50)
        chat.add_message(role="assistant", content="earlier explanation " * 50)
    evidence = "Yes, save the reviewed 500 rupees only."
    chat.add_message(role="user", content=evidence)
    chat.items.extend(
        [
            FunctionCall(call_id="one", name="notebook_command", arguments="{}"),
            FunctionCallOutput(
                call_id="one", name="notebook_command", output="saved", is_error=False
            ),
        ]
    )
    before = len(chat.items)
    work, reserved = working_context(chat, [], 2000, 768)
    assert reserved <= 2000
    assert len(chat.items) == before
    assert any(getattr(item, "text_content", None) == evidence for item in work.items)
    assert {item.call_id for item in work.items if item.type == "function_call"} == {
        "one"
    }
    assert {
        item.call_id for item in work.items if item.type == "function_call_output"
    } == {"one"}


def test_oversized_current_input_is_never_truncated():
    chat = ChatContext()
    chat.add_message(role="user", content="అవును " * 1000)
    with pytest.raises(BudgetUnavailable):
        working_context(chat, [], 1000, 768)


def test_each_continuation_reserves_and_actual_usage_reconciles():
    quota = ProviderBudget()
    first = quota.reserve(5000, 8000)
    with pytest.raises(BudgetUnavailable):
        quota.reserve(4000, 8000)
    quota.reconcile(first, 2000)
    quota.reserve(4000, 8000)
    assert quota.available(8000) == 2000


def test_headers_block_immediate_retry_and_respect_remaining_tokens():
    quota = ProviderBudget()
    asyncio.run(
        quota.response(
            SimpleNamespace(
                status_code=200,
                headers={
                    "x-ratelimit-remaining-tokens": "100",
                    "x-ratelimit-reset-tokens": "1m2s",
                },
            )
        )
    )
    with pytest.raises(BudgetUnavailable):
        quota.reserve(200, 8000)
    asyncio.run(
        quota.response(SimpleNamespace(status_code=429, headers={"retry-after": "30"}))
    )
    with pytest.raises(BudgetUnavailable):
        quota.reserve(1, 8000)
    assert reset_seconds("1m2.5s") == 62.5
    assert reset_seconds("500ms") == 0.5


def test_default_pipeline_has_no_fallback_and_separate_llm_timeout():
    from app.config.settings import Settings

    settings = Settings.from_env(
        {
            "LIVEKIT_URL": "ws://localhost:7880",
            "LIVEKIT_API_KEY": "test",
            "LIVEKIT_API_SECRET": "test",
            "GROQ_API_KEY": "test",
            "LLM_TIMEOUT_SECONDS": "4",
            "PROVIDER_TIMEOUT_SECONDS": "12",
        }
    )
    assert settings.llm.provider == "groq"
    assert settings.llm.reasoning_effort == "low"
    assert settings.fallbacks == ()
    assert settings.observability.llm_timeout == 4
    assert settings.observability.provider_timeout == 12


def test_reservations_and_cooldown_survive_another_worker(tmp_path):
    database = tmp_path / "quota.sqlite3"
    first = ProviderBudget(database)
    first.reserve(6000, 8000)
    second = ProviderBudget(database)
    assert second.available(8000) == 2000
    with pytest.raises(BudgetUnavailable):
        second.reserve(3000, 8000)
    asyncio.run(
        first.response(SimpleNamespace(status_code=429, headers={"retry-after": "30"}))
    )
    with pytest.raises(BudgetUnavailable):
        second.reserve(1, 8000)


def test_real_instructions_and_tools_leave_room_for_seven_short_exchanges():
    from unittest.mock import MagicMock

    from app.agents.orchestrator import MainAgent
    from app.bootstrap import build_orchestrator
    from app.config.settings import Settings

    settings = Settings.from_env(
        {
            "LIVEKIT_URL": "ws://localhost:7880",
            "LIVEKIT_API_KEY": "test",
            "LIVEKIT_API_SECRET": "test",
            "GROQ_API_KEY": "test",
        }
    )
    agent = MainAgent(settings, build_orchestrator(settings, MagicMock()))
    chat = ChatContext()
    chat.add_message(role="system", content=agent.instructions)
    for i in range(7):
        chat.add_message(
            role="user", content=f"Tell me about the earlier employer {i}."
        )
        chat.add_message(
            role="assistant", content="Which period would you like to check?"
        )
    work, reserved = working_context(chat, agent.tools, 4000, 768)
    assert reserved <= 4000
    assert (
        sum(item.type == "message" and item.role == "user" for item in work.items) == 7
    )


def test_native_node_failure_keeps_request_without_replay():
    from unittest.mock import AsyncMock, patch

    from livekit.agents import Agent, APIConnectionError

    from app.main import SakshiAgent
    from app.observability.config import ObservabilitySettings

    quota = ProviderBudget()
    calls = []

    async def failed(*args):
        calls.append(True)
        yield "Partial reply. "
        raise APIConnectionError("test-only timeout")

    async def check():
        bridge = SimpleNamespace(turn_id="turn", unavailable_turns=set(), call=AsyncMock(return_value={"announce": True}))
        agent = SimpleNamespace(
            voice_config=SimpleNamespace(
                observability=ObservabilitySettings(), llm=SimpleNamespace(provider="groq"), tts=SimpleNamespace(language="en-IN")
            ),
            bridge=bridge,
            llm_calls={},
        )
        chat = ChatContext()
        chat.add_message(role="user", content="Keep this unanswered request")
        with (
            patch.object(Agent.default, "llm_node", failed),
            patch("app.main.provider_budget", return_value=quota),
        ):
            chunks = [
                chunk async for chunk in SakshiAgent.llm_node(agent, chat, [], None)
            ]
        assert calls == [True]
        assert chunks[0] == "Partial reply. "
        assert "continue your request" in chunks[-1]
        assert bridge.unavailable_turns == {"turn"}
        assert quota.available(8000) < 8000  # Unknown billing stays reserved.

    asyncio.run(check())


@pytest.mark.parametrize("handled", [True, False])
def test_rate_limit_chooses_local_speech_or_cloud_cooldown(handled):
    from unittest.mock import AsyncMock, patch

    from livekit.agents import Agent, APIStatusError

    from app.main import SakshiAgent
    from app.observability.config import ObservabilitySettings

    async def rate_limited(*args):
        raise APIStatusError("test-only rate limit", status_code=429)
        yield

    async def check():
        result = {"handled": handled, "localSay": "Review this entry"}
        bridge = SimpleNamespace(turn_id="turn", closed=False, lock=asyncio.Lock(),
                                 unavailable_turns=set(), call=AsyncMock(side_effect=[result, {"announce": True}]))
        agent = SimpleNamespace(
            voice_config=SimpleNamespace(
                observability=ObservabilitySettings(), llm=SimpleNamespace(provider="groq"), tts=SimpleNamespace(language="en-IN")
            ),
            bridge=bridge, llm_calls={}, session=object(),
        )
        chat = ChatContext()
        chat.add_message(role="user", content="I earned 500 from Sharma")
        with (
            patch.object(Agent.default, "llm_node", rate_limited),
            patch("app.main.provider_budget", return_value=ProviderBudget()),
            patch("app.main.say_local_reply") as say,
        ):
            chunks = [chunk async for chunk in SakshiAgent.llm_node(agent, chat, [], None)]
        actions = [call.args[0] for call in bridge.call.await_args_list]
        if handled:
            assert actions == ["model_limited"] and chunks == []
            say.assert_called_once_with(bridge, agent.session, result)
        else:
            assert actions == ["model_limited", "failure"]
            assert bridge.call.await_args.kwargs["reason"] == "rate_limit"
            assert len(chunks) == 1
            say.assert_not_called()

    asyncio.run(check())
