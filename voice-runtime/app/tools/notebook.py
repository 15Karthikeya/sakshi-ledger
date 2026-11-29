"""Narrow typed ledger tools: no model tool can approve or save a record."""

from typing import Literal

from pydantic import Field

from app.tools.base import Schema, ToolDefinition


class ContextInput(Schema):
    offset: int = Field(default=0, ge=0, le=100000)
    limit: int = Field(default=20, ge=1, le=50)
    search: str = Field(default="", max_length=100)


class Command(Schema):
    operation: Literal[
        "prepare_entry",
        "revise_entry",
        "query_balance",
        "generate_statement",
        "request_clarification",
    ]
    employerId: str | None = Field(default=None, min_length=1, max_length=100)
    employerName: str | None = Field(default=None, min_length=1, max_length=100)
    employerIds: list[str] | None = Field(default=None, min_length=1, max_length=100)
    earned: str | None = Field(
        default=None, pattern=r"^(?:0|[1-9]\d{0,12})(?:\.\d{1,2})?$"
    )
    received: str | None = Field(
        default=None, pattern=r"^(?:0|[1-9]\d{0,12})(?:\.\d{1,2})?$"
    )
    amount: str | None = Field(
        default=None, pattern=r"^(?:0|[1-9]\d{0,12})(?:\.\d{1,2})?$"
    )
    date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    work: str | None = Field(default=None, min_length=1, max_length=160)
    week: bool | None = None
    metric: Literal["balance", "received", "earned"] | None = None
    from_: str | None = Field(
        default=None, alias="from", pattern=r"^\d{4}-\d{2}-\d{2}$"
    )
    to: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    uncertainty: (
        Literal["employer", "amount", "kind", "date", "ambiguous", "unsupported"] | None
    ) = None


class NotebookResult(Schema):
    notebook: dict


def notebook_tools(bridge):
    async def context(args, _ctx):
        return NotebookResult(notebook=await bridge.context(**args.model_dump()))

    async def command(args, ctx):
        return NotebookResult(
            notebook=await bridge.command(
                args.model_dump(by_alias=True, exclude_none=True), ctx.call_id
            )
        )

    return (
        ToolDefinition(
            name="notebook_context",
            title="Notebook context",
            description=(
                "Read device date, employer IDs, draft and previous query. "
                "Search names/aliases or paginate with offset/limit. "
                "Call before resolving names, corrections or date follow-ups."
            ),
            input_schema=ContextInput,
            output_schema=NotebookResult,
            handler=context,
        ),
        ToolDefinition(
            name="notebook_command",
            title="Notebook action",
            description=(
                "Query exact amounts, open statements, prepare or revise a draft. "
                "Amounts are INR decimal strings. Never confirms or saves. "
                "Omitted fields on revise remain unchanged. "
                "Use uncertainty to ask; no guessed facts."
            ),
            input_schema=Command,
            output_schema=NotebookResult,
            handler=command,
        ),
    )
