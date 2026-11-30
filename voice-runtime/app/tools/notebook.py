"""Typed proposals and review responses; the device authorizes financial writes."""

from typing import Literal

from pydantic import Field, field_validator

from app.tools.base import Schema, ToolDefinition


class ContextInput(Schema):
    task_offset: int = Field(default=0, ge=0, le=100000, description="Page suspended task identities using nextTaskOffset.")
    history_offset: int | None = Field(default=None, ge=0, le=100000,
                                      description="Read one older conversation page instead of notebook facts.")
    offset: int = Field(default=0, ge=0, le=100000)
    limit: int = Field(default=6, ge=1, le=50)
    search: str = Field(default="", max_length=100)


class Command(Schema):
    @field_validator("finalResponse", "deferReview", "reviewWhenReady", "newTask", "week", mode="before")
    @classmethod
    def normalize_boolean(cls, value):
        # Sarvam also serializes JSON booleans as their literal strings.
        # No truthiness coercion: arbitrary strings/numbers stay invalid.
        if value == "true":
            return True
        if value == "false":
            return False
        return value

    @field_validator("revision", mode="before")
    @classmethod
    def normalize_revision(cls, value):
        # Sarvam sometimes quotes integer tool arguments despite an integer
        # schema. Normalize only canonical positive integers; device-side exact
        # draft/review revision checks remain mandatory and unchanged.
        if isinstance(value, str) and value.isascii() and value.isdecimal() and value[0] != "0" and len(value) <= 15:
            return int(value)
        return value

    dailyRate: str | None = Field(default=None, pattern=r"^(?:0|[1-9]\d{0,12})(?:\.\d{1,2})?$")
    workDays: int | None = Field(default=None, ge=1, le=3660)
    deferReview: bool | None = Field(default=None, description="Preserve this intention without offering its review yet; prepare other independent intentions first.")
    finalResponse: bool | None = Field(default=None, description="True only when this verified result fully answers ALL current intentions and no explanation or further tool action is needed.")
    earnedDate: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    receivedDate: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    reviewWhenReady: bool | None = Field(default=None, description="Legacy optional hint; complete proposals automatically return their final financial review. Omit this field.")
    turnId: str = Field(min_length=1, max_length=100, description="Exact current user turnId from notebook state; never invent it.")
    target: Literal["active"] | None = Field(default=None, description="For revise_entry/review_entry only: explicitly use the device-owned active draft. Omit draftId/revision; any supplied identity must still match. Never use for approval or cancellation.")
    draftId: str | None = Field(default=None, max_length=100, description="For respond_to_review REQUIRED: copy offeredReview.draftId. For revise/review prefer target=active.")
    revision: int | None = Field(default=None, ge=1, description="JSON INTEGER, never a string. For respond_to_review REQUIRED: copy offeredReview.revision.")
    reviewId: str | None = Field(default=None, max_length=100, description="For respond_to_review REQUIRED: copy offeredReview.id (not draftId).")
    evidence: str | None = Field(default=None, max_length=4000, description="For respond_to_review only: exact ENTIRE current user input, not a selective quote.")
    decision: Literal["approve", "reject"] | None = None
    recordId: str | None = Field(default=None, max_length=100)
    clear: list[Literal["earned", "received", "employer", "work"]] | None = None
    duplicateDecision: Literal["another", "replace"] | None = None
    offset: int | None = Field(default=None, ge=0, le=100000)
    limit: int | None = Field(default=None, ge=1, le=50)
    newTask: bool | None = Field(default=None, description="Required only to create a genuinely distinct transaction while another draft is unfinished. Missing facts/corrections must use revise_entry instead.")
    operation: Literal[
        "prepare_entry",
        "revise_entry",
        "query_balance",
        "generate_statement",
        "request_clarification", "review_entry", "respond_to_review",
        "cancel_entry", "resume_entry", "inspect_history", "reverse_entry",
    ]
    employerId: str | None = Field(default=None, min_length=1, max_length=100)
    employerName: str | None = Field(default=None, min_length=1, max_length=100)
    employerIds: list[str] | None = Field(default=None, min_length=1, max_length=100)
    earned: str | None = Field(
        default=None, pattern=r"^(?:0|[1-9]\d{0,12})(?:\.\d{1,2})?$",
        description="INR work value. 'I worked for 800' means earned='800'; do not use amount or ask for kind."
    )
    received: str | None = Field(
        default=None, pattern=r"^(?:0|[1-9]\d{0,12})(?:\.\d{1,2})?$",
        description="INR actually paid. 'Rahul gave me 300' means received='300'. OMIT earned entirely (never earned='0'), amount and earlier saved earnings."
    )
    amount: str | None = Field(
        default=None, pattern=r"^(?:0|[1-9]\d{0,12})(?:\.\d{1,2})?$",
        description="Only genuinely unclassified money. Stored safely in an incomplete draft; resolve with earned or received on revise_entry. Work performed for an amount ordinarily uses earned."
    )
    date: str | None = Field(
        default=None, pattern=r"^\d{4}-\d{2}-\d{2}$",
        description="Omit for an undated new entry (defaults to local today) or to keep an existing draft date.",
    )
    work: str | None = Field(default=None, min_length=1, max_length=160, description="Optional description. Never ask for it to complete a financial entry.")
    week: bool | None = None
    metric: Literal["balance", "received", "earned"] | None = None
    from_: str | None = Field(
        default=None, alias="from", pattern=r"^\d{4}-\d{2}-\d{2}$"
    )
    to: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    uncertainty: (
        Literal["employer", "amount", "kind", "date", "ambiguous", "unsupported"] | None
    ) = Field(default=None, description="Use date only when the user gave an ambiguous date. Omit when no date was given.")


class NotebookResult(Schema):
    notebook: dict


def notebook_tools(bridge):
    async def context(args, _ctx):
        if args.history_offset is not None:
            return NotebookResult(notebook=await bridge.call("history", offset=args.history_offset))
        return NotebookResult(notebook=await bridge.context(**args.model_dump(exclude={"history_offset"})))

    async def command(args, ctx):
        return NotebookResult(
            notebook=await bridge.command(
                args.model_dump(by_alias=True, exclude_none=True, exclude={"turnId"}), ctx.call_id, args.turnId
            )
        )

    return (
        ToolDefinition(
            name="notebook_context",
            title="Notebook context",
            description=(
                "Read device date, employer IDs, draft and previous query. "
                "Search names/aliases or paginate with offset/limit. "
                "Search only when the fresh turn snapshot lacks required IDs or facts."
            ),
            input_schema=ContextInput,
            output_schema=NotebookResult,
            handler=context,
        ),
        ToolDefinition(
            name="notebook_command",
            title="Notebook action",
            description=(
                "Query verified totals or prepare/revise financial drafts using INR decimal strings. "
                "For revise_entry/review_entry use target active or exact device draftId/revision. "
                "Omitted fields remain unchanged; complete drafts return a final review. "
                "Correct rejected proposals using recovery facts; never repeat or recreate them. "
                "Keep IDs/errors internal. respond_to_review requires current user permission for "
                "the exact offeredReview; never invent approval or reuse it after corrections."
            ),
            input_schema=Command,
            output_schema=NotebookResult,
            handler=command,
        ),
    )
