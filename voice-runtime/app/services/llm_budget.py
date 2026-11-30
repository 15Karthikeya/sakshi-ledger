"""Bound working copies, not notebook memory; no inference, transcript logs or waits."""

import hashlib
import json
import logging
import os
import re
import sqlite3
import time
from contextlib import contextmanager
from contextvars import ContextVar
from email.utils import parsedate_to_datetime
from functools import lru_cache
from pathlib import Path
from uuid import uuid4

from livekit.agents.llm.tool_context import ToolContext


class BudgetUnavailable(Exception):
    pass


class ContextTooLarge(BudgetUnavailable):
    pass


class QuotaUnavailable(BudgetUnavailable):
    def __init__(self, retry_at):
        super().__init__("Temporary capacity exhaustion")
        self.retry_at = retry_at


active_reservation = ContextVar("sakshi_llm_reservation", default=None)


TOKENIZER_URL = (
    "https://openaipublic.blob.core.windows.net/encodings/o200k_base.tiktoken"
)
TOKENIZER_SHA256 = "446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d"
TOKENIZER_CACHE = Path(__file__).resolve().parents[2] / ".local" / "tokenizer"
QUOTA_DIRECTORY = Path(__file__).resolve().parents[3] / ".local" / "voice-quota"


@lru_cache(maxsize=1)
def tokenizer():
    import tiktoken

    os.environ.setdefault("TIKTOKEN_CACHE_DIR", str(TOKENIZER_CACHE))
    cache = Path(os.environ["TIKTOKEN_CACHE_DIR"])
    asset = cache / hashlib.sha1(TOKENIZER_URL.encode()).hexdigest()
    if not asset.is_file():
        # Never download a tokenizer in the conversational critical path.
        raise BudgetUnavailable("Run npm run setup to prepare the local tokenizer")
    if hashlib.sha256(asset.read_bytes()).hexdigest() != TOKENIZER_SHA256:
        raise BudgetUnavailable("Run npm run setup to repair the local tokenizer")
    return tiktoken.get_encoding("o200k_harmony")


def token_count(value):
    # Count the actual provider-format text and schemas using GPT-OSS's BPE.
    # Provider chat/tool templating is private: reserve extra framing headroom.
    # Special-token-looking user text is encoded as ordinary text, never markup.
    raw = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    return len(tokenizer().encode(raw, disallowed_special=())) + 256


def working_context(chat, tools, budget, completion):
    work = chat.copy()
    # An acknowledgement retry may restore the same native message ID. Repeated
    # words with different IDs are real turns and must not be deduplicated.
    seen = set()
    unique = []
    for item in reversed(work.items):
        if item.id not in seen:
            unique.append(item)
            seen.add(item.id)
    work.items = list(reversed(unique))
    schemas = ToolContext(tools).parse_function_tools("openai")

    def cost():
        messages, _ = work.to_provider_format("openai")
        return token_count({"messages": messages, "tools": schemas}) + completion

    # Keep the whole current turn (including tool pairs and exact evidence).
    # Remove oldest whole turns first; never split a financial tool exchange.
    while cost() > budget:
        users = [
            i
            for i, item in enumerate(work.items)
            if item.type == "message" and item.role == "user"
        ]
        if len(users) < 2:
            raise ContextTooLarge("Current request exceeds the working token budget")
        start, end = users[:2]
        work.items = [
            item
            for i, item in enumerate(work.items)
            if not start <= i < end
            or (item.type == "message" and item.role in {"system", "developer"})
        ]
    return work, cost()


def reset_seconds(value):
    if not value:
        return 0
    try:
        return max(0, float(value))
    except ValueError:
        pass
    try:
        return max(0, parsedate_to_datetime(value).timestamp() - time.time())
    except (ValueError, TypeError, OverflowError):
        pass
    parts = re.findall(r"(\d+(?:\.\d+)?)(ms|s|m|h)", value)
    return sum(
        float(n) * {"ms": 0.001, "s": 1, "m": 60, "h": 3600}[unit] for n, unit in parts
    )


class ProviderBudget:
    """Small structural ledger shared by native worker processes/reconnections."""

    def __init__(self, database=None):
        if database is not None:
            database.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(
            str(database) if database else ":memory:", timeout=0, isolation_level=None
        )
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS quota (
                id INTEGER PRIMARY KEY, cooldown REAL, remaining INTEGER, reset REAL);
            INSERT OR IGNORE INTO quota(id,cooldown,remaining,reset) VALUES (1, 0, NULL, 0);
            CREATE TABLE IF NOT EXISTS reservations (
                id TEXT PRIMARY KEY, created REAL, tokens INTEGER);
        """)
        # Additive migration of structural counters; no financial/transcript data.
        columns = {row[1] for row in self.db.execute("PRAGMA table_info(reservations)")}
        for name in ("settled", "accounted", "cached"):
            if name not in columns:
                self.db.execute(f"ALTER TABLE reservations ADD COLUMN {name} INTEGER DEFAULT 0")

    @contextmanager
    def transaction(self):
        try:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                yield
            except BaseException:
                self.db.execute("ROLLBACK")
                raise
            else:
                self.db.execute("COMMIT")
        except sqlite3.OperationalError:
            # Fail immediately instead of blocking a voice turn behind another
            # worker. No inference has been admitted when reservation fails.
            raise BudgetUnavailable("Provider quota ledger temporarily busy") from None

    def _available(self, limit):
        now = time.time()
        self.db.execute("DELETE FROM reservations WHERE created <= ?", (now - 60,))
        cooldown, remaining, reset = self.db.execute(
            "SELECT cooldown, remaining, reset FROM quota WHERE id=1"
        ).fetchone()
        if now < cooldown:
            raise QuotaUnavailable(cooldown)
        used = self.db.execute(
            "SELECT COALESCE(SUM(tokens),0) FROM reservations"
        ).fetchone()[0]
        available = limit - used
        # A remaining-token header already includes completed/acknowledged
        # requests. Only reservations not represented by that snapshot reduce it.
        unaccounted = self.db.execute(
            "SELECT COALESCE(SUM(tokens),0) FROM reservations WHERE accounted=0"
        ).fetchone()[0]
        return (
            min(available, remaining - unaccounted)
            if remaining is not None and now < reset
            else available
        )

    def available(self, limit):
        with self.transaction():
            return self._available(limit)

    def reserve(self, tokens, limit):
        with self.transaction():
            if tokens > self._available(limit):
                raise QuotaUnavailable(self._retry_at(tokens, limit))
            entry = str(uuid4())
            self.db.execute(
                "INSERT INTO reservations(id,created,tokens) VALUES (?,?,?)", (entry, time.time(), tokens)
            )
            return entry

    def reconcile(self, entry, tokens, *, cached_tokens=0):
        with self.transaction():
            # Do not invent a refund to a provider header: it may already exclude
            # cached input. Only the local rolling ledger uses confirmed net usage.
            self.db.execute(
                "UPDATE reservations SET tokens=?, settled=1, cached=? WHERE id=?", (tokens, cached_tokens, entry)
            )

    def _retry_at(self, tokens, limit):
        now = time.time()
        cooldown, remaining, reset = self.db.execute(
            "SELECT cooldown,remaining,reset FROM quota WHERE id=1").fetchone()
        rows = self.db.execute("SELECT created,tokens FROM reservations ORDER BY created").fetchall()
        used = sum(row[1] for row in rows)
        ready = now
        for created, consumed in rows:
            if limit - used >= tokens:
                break
            used -= consumed
            ready = max(ready, created + 60)
        unaccounted = self.db.execute("SELECT COALESCE(SUM(tokens),0) FROM reservations WHERE accounted=0").fetchone()[0]
        if remaining is not None and remaining - unaccounted < tokens and reset > now:
            ready = max(ready, reset)
        return max(ready, cooldown, now + 1)

    def retry_at(self, tokens, limit):
        with self.transaction():
            return self._retry_at(tokens, limit)

    async def response(self, response):
        headers = response.headers
        now = time.time()
        reset = reset_seconds(headers.get("x-ratelimit-reset-tokens", ""))
        remaining = headers.get("x-ratelimit-remaining-tokens")
        valid_snapshot = False
        with self.transaction():
            if remaining is not None:
                try:
                    amount = max(0, int(remaining))
                except ValueError:
                    pass
                else:
                    valid_snapshot = True
                    self.db.execute(
                        "UPDATE quota SET remaining=?, reset=? WHERE id=1",
                        (amount, now + (reset or 60)),
                    )
                    entry = active_reservation.get()
                    self.db.execute(
                        "UPDATE reservations SET accounted=1 WHERE settled=1 OR id=?", (entry,))
            if response.status_code == 429:
                if valid_snapshot:
                    # A rejected generation with an authoritative quota snapshot
                    # must not also keep an estimated generation reservation.
                    # The header/cooldown still accounts for provider-side usage.
                    self.db.execute("UPDATE reservations SET tokens=0,settled=1 WHERE id=?", (active_reservation.get(),))
                delay = max(reset_seconds(headers.get("retry-after", "")), reset,
                            reset_seconds(headers.get("x-ratelimit-reset-requests", "")))
                self.db.execute(
                    "UPDATE quota SET cooldown=MAX(cooldown,?) WHERE id=1",
                    (now + (delay or 60),),
                )
                logging.getLogger("sakshi.voice").info(
                    "voice_metric type=rate_limit cooldown_seconds=%.3f snapshot=%s",
                    delay or 60, valid_snapshot,
                )


_budgets = {}


def provider_budget(config):
    # Hash the entire provider identity; neither keys nor financial data are stored.
    key = hashlib.sha256(
        (config.base_url + "\0" + config.model + "\0" + config.api_key).encode()
    ).hexdigest()
    if key not in _budgets:
        _budgets[key] = ProviderBudget(QUOTA_DIRECTORY / f"{key}.sqlite3")
    return _budgets[key]


def prepare_tokenizer():
    import tiktoken

    os.environ.setdefault("TIKTOKEN_CACHE_DIR", str(TOKENIZER_CACHE))
    tiktoken.get_encoding("o200k_harmony")
    print("Local GPT-OSS tokenizer prepared (no inference).")


if __name__ == "__main__":
    prepare_tokenizer()
