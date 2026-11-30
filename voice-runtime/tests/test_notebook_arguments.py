"""Regressions from real Sarvam text-only tool calls."""
import pytest
from pydantic import ValidationError

from app.tools.notebook import Command


@pytest.mark.parametrize("revision", [1, "1", "42"])
def test_provider_integer_revision_is_normalized(revision):
    command = Command.model_validate({
        "turnId": "turn", "operation": "respond_to_review",
        "draftId": "draft", "revision": revision, "reviewId": "review",
        "decision": "approve", "evidence": "Yeah, I confirm.",
    })
    assert type(command.revision) is int
    assert command.model_dump()["revision"] == int(revision)


@pytest.mark.parametrize("revision", [True, 1.0, "0", "01", "-1", "1.0", " 1", "1e0", "", "١", "9999999999999999"])
def test_revision_normalization_rejects_noncanonical_values(revision):
    with pytest.raises(ValidationError):
        Command.model_validate({"turnId": "turn", "operation": "review_entry", "revision": revision})


def test_revision_schema_remains_an_integer_contract():
    variants = Command.model_json_schema()["properties"]["revision"]["anyOf"]
    assert {variant["type"] for variant in variants} == {"integer", "null"}


@pytest.mark.parametrize("field", ["finalResponse", "deferReview", "reviewWhenReady", "newTask", "week"])
@pytest.mark.parametrize("raw, expected", [("true", True), ("false", False), (True, True), (False, False)])
def test_provider_boolean_literals_are_normalized(field, raw, expected):
    command = Command.model_validate({"turnId": "turn", "operation": "prepare_entry", field: raw})
    assert getattr(command, field) is expected


@pytest.mark.parametrize("raw", [1, 0, "yes", "True", " false", "", []])
def test_boolean_normalization_does_not_use_truthiness(raw):
    with pytest.raises(ValidationError):
        Command.model_validate({"turnId": "turn", "operation": "prepare_entry", "finalResponse": raw})
