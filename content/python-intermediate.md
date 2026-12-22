%%% decorators | intermediate | Functions
%% q
What is a decorator? Write one that logs calls for audit.
%% say
A decorator is a function that takes a function and returns a replacement, usually a wrapper that adds behaviour. `@audit` above a function means `fn = audit(fn)`. I use them for logging, retries, caching, timing and permission checks, and always apply `functools.wraps`.
%% deep
- `wraps` copies the name, docstring and `__wrapped__`. Agent frameworks often build a tool's description from the docstring, so without it the tool breaks.
- Stacked decorators apply bottom up, so order matters: retry outside a timeout is different from timeout outside a retry.
- A normal wrapper around an `async def` function only times creating the coroutine. You need an async wrapper that awaits it.
%% code
from functools import wraps

AUDIT = []

def audit(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        try:
            result = fn(*args, **kwargs)
            AUDIT.append((fn.__name__, "ok"))
            return result
        except Exception as e:
            AUDIT.append((fn.__name__, type(e).__name__))
            raise
    return wrapper

@audit
def approve_loan(amount):
    """Approve a loan within limits."""
    if amount > 10_000:
        raise PermissionError("needs a human")
    return "approved"

print(approve_loan(500))
try:
    approve_loan(50_000)
except PermissionError:
    pass
print(AUDIT)
print(approve_loan.__name__, "-", approve_loan.__doc__)
%% trap
Forgetting to return the result from the wrapper, so every decorated function returns None.
%% follow
When does the decorator itself run?
%% answer
Once, when the function is defined, which is usually at import. Only the wrapper runs on each call.

%%% decorator-args | intermediate | Functions
%% q
Write a retry decorator that takes arguments.
%% say
It needs three levels: the outer function takes the settings, the middle one takes the function, and the inner one runs on each call. A good retry only catches temporary errors, waits longer each time with some randomness, and has a limit.
%% deep
- Retry only idempotent work. For a payment, send an idempotency key so a retry cannot pay twice.
- Random jitter stops many clients retrying at the same moment after an outage.
- For LLM APIs, retry 429 and 5xx and respect `Retry-After`. Do not retry 400. Many SDKs already retry, so check that you are not multiplying attempts.
%% code
import random, time
from functools import wraps

def retry(times=3, on=(ConnectionError,), base=0.01):
    def decorate(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            for attempt in range(1, times + 1):
                try:
                    return fn(*args, **kwargs)
                except on as e:
                    print(f"attempt {attempt}: {e}")
                    if attempt == times:
                        raise
                    delay = base * 2 ** (attempt - 1)
                    time.sleep(random.uniform(0, delay))
        return wrapper
    return decorate

calls = 0

@retry(times=3)
def fetch_rate():
    global calls
    calls += 1
    if calls < 3:
        raise ConnectionError("market data timeout")
    return 1.27

print(fetch_rate())
%% trap
Retrying on `Exception`. It repeats programming errors and hides them behind long delays.
%% follow
Retries make an outage worse. What do you add?
%% answer
A circuit breaker: after repeated failures, stop calling for a while and fail fast or use a fallback. Also set an overall time budget.

%%% generators | intermediate | Iteration
%% q
What is a generator and why use one?
%% say
A generator is a function that uses `yield` to produce values one at a time and pauses in between. It keeps only its current state in memory, so I can process a file larger than RAM, or stream LLM tokens to a user as they arrive.
%% deep
- Generators chain into pipelines: read, parse, filter, batch. Each item flows through before the next is read.
- `yield from` delegates to another generator and passes its return value back.
- Nothing runs until the first `next()`, so argument checks in the body happen late. Check in a normal function that returns the generator.
%% code
def read_lines():
    for i in range(1, 1_000_001):      # imagine a huge file
        yield f"T{i},{i * 10}"

def parse(lines):
    for line in lines:
        tid, amt = line.split(",")
        yield tid, int(amt)

def large(trades, limit):
    return ((t, a) for t, a in trades if a >= limit)

pipeline = large(parse(read_lines()), limit=50)
print(next(pipeline))
print(next(pipeline))
print("only a few rows were ever read")
%% trap
Calling `list()` on the generator straight away, which loads everything and loses the benefit.
%% follow
How do you clean up if the consumer stops early?
%% answer
Wrap the `yield` in `try/finally` or `with`. Closing the generator raises GeneratorExit at the yield, so the clean-up runs.

%%% context-manager-own | intermediate | Resources
%% q
How do you write your own context manager?
%% say
Either write a class with `__enter__` and `__exit__`, or use `@contextmanager` on a generator that yields once. With the generator form, the `yield` must be inside try/finally, or the clean-up is skipped when the block fails.
%% deep
- `__exit__` receives the exception details. Returning True suppresses the exception, which should be rare and deliberate.
- For async resources use `__aenter__` and `__aexit__`, or `@asynccontextmanager`. FastAPI's lifespan handler uses this to load models at start-up.
- They suit tracing: open a span, record latency and errors, close the span.
%% code
from contextlib import contextmanager

@contextmanager
def span(name, log):
    log.append(f"start {name}")
    try:
        yield
    except Exception as e:
        log.append(f"error {type(e).__name__}")
        raise
    finally:
        log.append(f"end {name}")

log = []
with span("score", log):
    pass
try:
    with span("llm-call", log):
        raise TimeoutError
except TimeoutError:
    pass
print(*log, sep="\n")
%% trap
Leaving out try/finally around `yield`. It works in the demo and leaks in the first real failure.
%% follow
Class or generator form: which do you choose?
%% answer
The generator for simple set-up and tear-down. A class when it holds state, needs methods, or must be reusable.

%%% dataclass-pydantic | intermediate | Data modelling
%% q
Compare dataclass, NamedTuple, TypedDict and Pydantic models.
%% say
A dataclass removes boilerplate for internal data but does not check types. A NamedTuple is an immutable tuple with names. A TypedDict only describes a dict to the type checker. Pydantic validates and converts at runtime, so I use it at the edges: APIs, config and LLM output. Inside trusted code I use dataclasses.
%% deep
- `@dataclass(frozen=True, slots=True)` gives immutability and lower memory.
- Pydantic converts by default, so the text "5" becomes 5. Use strict mode where silent conversion is unacceptable.
- Pydantic can produce JSON Schema, which is how it drives structured LLM output and tool definitions.
%% code
from dataclasses import dataclass
from pydantic import BaseModel, Field, ValidationError

@dataclass(frozen=True)
class Trade:
    id: str
    qty: int

print(Trade("T1", "not a number"))     # no check at all

class CreditDecision(BaseModel):
    approved: bool
    score: float = Field(ge=0, le=1)
    reason: str = Field(min_length=5)

llm_output = '{"approved": true, "score": 1.7, "reason": "ok"}'
try:
    CreditDecision.model_validate_json(llm_output)
except ValidationError as e:
    for err in e.errors():
        print(err["loc"][0], "->", err["msg"])
%% trap
Saying dataclasses validate types. The annotations are not enforced.
%% follow
The LLM returns invalid JSON. What do you do?
%% answer
Use the provider's structured output if it has one, validate anyway, retry a limited number of times with the error in the prompt, then send it to a fallback or a human. Never act on an unvalidated decision.

%%% type-hints | intermediate | Typing
%% q
What do type hints do, and how do you use Protocol?
%% say
Hints document intent and let tools like mypy or Pyright find bugs before running. Python itself ignores them at runtime. A Protocol describes the methods an object must have, without inheritance, so I can swap an LLM provider or use a fake in tests.
%% deep
- Protocol is checked duck typing. An abstract base class needs explicit inheritance and can stop incomplete classes being created.
- Use built-in generics, `list[str]`, and `X | None`. Python 3.12 added `def first[T](items: list[T]) -> T`.
- `Any` switches checking off; `object` means "anything, but check before use".
- On an old codebase, turn on strict checking one module at a time in CI.
%% code
from typing import Protocol

class LLM(Protocol):
    def complete(self, prompt: str) -> str: ...

class FakeLLM:                      # no inheritance needed
    def complete(self, prompt: str) -> str:
        return "LOW RISK"

def classify(llm: LLM, text: str) -> str:
    return llm.complete(f"Classify: {text}").lower()

print(classify(FakeLLM(), "salary payment"))

def double(x: int) -> int:
    return x * 2
print(double("ab"))                 # hints are not enforced
%% trap
Reading `Optional[int]` as "the argument may be left out". It means int or None; only a default value makes it optional to pass.
%% follow
What else uses hints at runtime?
%% answer
Pydantic, FastAPI and dataclasses read them. Agent frameworks also use them to generate tool schemas for the model.

%%% oop-inheritance | intermediate | Classes
%% q
When do you use composition over inheritance? What is the MRO?
%% say
I use inheritance for a true "is a" relationship and composition for "has a", which is most of the time, because parts can be swapped and tested alone. The MRO is the order Python searches classes for a method, and `super()` follows it.
%% deep
- `super()` means "next in the MRO", which with multiple inheritance may be a sibling and not the parent.
- Mixins work when they are small, hold no state and call `super()`.
- Example: a `RiskEngine` given a pricing model and a data source is easier to test than a tree of subclasses for each combination.
%% code
class Base:
    def process(self):
        return ["base"]

class Masking(Base):
    def process(self):
        return ["mask PII"] + super().process()

class Auditing(Base):
    def process(self):
        return ["audit"] + super().process()

class PaymentAgent(Masking, Auditing):
    pass

print(PaymentAgent().process())
print([c.__name__ for c in PaymentAgent.__mro__])
%% trap
Saying `super()` always calls the parent. Here `Masking`'s `super()` calls `Auditing`.
%% follow
What is an abstract base class for?
%% answer
It defines an interface and refuses to create a class that has not implemented the abstract methods, so the mistake shows at creation and not in production.

%%% property-encapsulation | intermediate | Classes
%% q
What does `@property` do, and how does Python handle private attributes?
%% say
`@property` lets a method be read like an attribute, so I can add validation or a calculation without changing callers. Python has no true private. One underscore means "internal, please leave alone"; two trigger name mangling, which only prevents clashes in subclasses.
%% deep
- Start with plain attributes and add a property when needed. Getters and setters up front are not idiomatic.
- A property should be cheap and predictable. Hiding a network call behind one surprises people.
- `functools.cached_property` computes once per instance and stores the result.
%% code
class Position:
    def __init__(self, qty, price):
        self.qty = qty
        self.price = price          # goes through the setter

    @property
    def price(self):
        return self._price

    @price.setter
    def price(self, value):
        if value < 0:
            raise ValueError("price cannot be negative")
        self._price = value

    @property
    def value(self):
        return self.qty * self.price

p = Position(10, 5)
p.price = 6
print(p.value)
try:
    p.price = -1
except ValueError as e:
    print(e)
%% trap
Treating double underscore as security. `obj._Position__secret` still reaches it.
%% follow
Where should secrets live?
%% answer
In a secrets manager, injected at runtime with short-lived credentials where possible. Not in code, class attributes or logs.

%%% functools-cache | intermediate | Functions
%% q
How does `lru_cache` work, and when is it dangerous?
%% say
It remembers results by argument, up to `maxsize`, and drops the least recently used. It is great for pure, repeated calculations. It is dangerous when the answer changes over time, when it holds sensitive data, or on methods, because it keeps `self` alive.
%% deep
- Arguments must be hashable. It has no expiry time, so prices and permissions go stale.
- Each process has its own cache. Use Redis when several workers must share.
- If you cache LLM answers, put the model, prompt version, parameters and the user's access scope in the key, or one client may see another's answer.
%% code
from functools import lru_cache

@lru_cache(maxsize=128)
def discount_factor(rate, years):
    print("computing", rate, years)
    return round(1 / (1 + rate) ** years, 4)

print(discount_factor(0.05, 2))
print(discount_factor(0.05, 2))     # from cache
print(discount_factor.cache_info())
%% trap
Using `@cache` on an `async def`. It caches the coroutine object, and awaiting it a second time raises RuntimeError.
%% follow
How would you add an expiry?
%% answer
Use `cachetools.TTLCache` or Redis with a TTL. Decide how stale is acceptable for each kind of data: seconds for prices, a day for holiday calendars.

%%% pandas-performance | intermediate | Data
%% q
A pandas job is slow. How do you make it faster?
%% say
I measure first, then replace `iterrows` and `apply` with vectorised column operations, because those run in compiled code. Then I load only the columns I need, use smaller types and categories, and filter before joining. If it still does not fit, I move to Polars, DuckDB or Spark.
%% deep
- `apply(axis=1)` is still a Python loop, just hidden.
- Repeated strings such as currency use far less memory as `category`.
- Parquet beats CSV for repeated reads: it is compressed, typed and reads only the columns asked for.
- Pushing the aggregation into the warehouse is often the best optimisation.
%% code
import pandas as pd
import numpy as np

df = pd.DataFrame({"ccy": ["USD", "GBP"] * 5000,
                   "amt": np.arange(10_000)})

slow = df.head(1000).apply(
    lambda r: r["amt"] * 1.27 if r["ccy"] == "GBP" else r["amt"], axis=1)
fast = np.where(df["ccy"] == "GBP", df["amt"] * 1.27, df["amt"])
print("same answer:", np.allclose(slow, fast[:1000]))

before = df["ccy"].memory_usage(deep=True)
after = df["ccy"].astype("category").memory_usage(deep=True)
print("category at least 10x smaller:", before > after * 10)
%% trap
Reaching for Spark first. A few GB usually fits on one machine once the types and columns are right.
%% follow
What is the SettingWithCopy problem?
%% answer
`df[mask]["x"] = 1` may write to a temporary copy, so your change is lost. Use one step: `df.loc[mask, "x"] = 1`. Copy-on-Write makes the chained form never work.

%%% pandas-joins | intermediate | Data
%% q
What can go wrong in a pandas merge, and how do you protect against it?
%% say
Duplicate keys multiply rows and inflate totals, missing keys drop rows or add NaN, and mismatched types fail to match. I set `validate`, use `indicator=True` to see unmatched rows, and check row counts and totals before and after.
%% deep
- `validate="many_to_one"` raises an error if the lookup table has duplicates.
- For trades and quotes use `merge_asof`: it joins each trade to the latest quote at or before it.
- Point-in-time joins also prevent leakage: a feature must use only what was known at prediction time.
%% code
import pandas as pd

trades = pd.DataFrame({"id": [1, 2, 3], "ccy": ["USD", "GBP", "JPY"],
                       "amt": [100, 200, 300]})
rates = pd.DataFrame({"ccy": ["USD", "GBP", "GBP"], "rate": [1, 1.27, 1.26]})

bad = trades.merge(rates, on="ccy")    # GBP counted twice, JPY lost
print("true total 600, after join:", bad["amt"].sum())

try:
    trades.merge(rates, on="ccy", validate="many_to_one")
except pd.errors.MergeError:
    print("MergeError: duplicate rate caught")

ok = trades.merge(rates.drop_duplicates("ccy"), on="ccy",
                  how="left", indicator=True)
print("unmatched:", ok.loc[ok["_merge"] == "left_only", "ccy"].tolist())
%% trap
Fixing inflated totals with `drop_duplicates()` after the join. It hides the cause and can delete genuine repeated trades.
%% follow
Do NaN keys match each other in a merge?
%% answer
Yes, in pandas they do, unlike NULLs in SQL. Remove or handle missing keys before joining.

%%% numpy-broadcasting | intermediate | Data
%% q
Why is NumPy fast, and what is broadcasting?
%% say
Arrays hold one type in a contiguous block, and operations run in compiled loops, so there is no Python work per element. Broadcasting lets arrays of different shapes combine by stretching dimensions of size one, without copying the data.
%% deep
- Shapes are compared from the right. Each pair must be equal, or one of them must be 1.
- Slices are views, so editing one changes the original. Fancy and boolean indexing return copies.
- Cosine similarity over embeddings is one matrix product once the vectors are normalised. That is a small vector search.
%% code
import numpy as np

docs = np.array([[1.0, 0.0], [0.6, 0.8], [0.0, 1.0]])
query = np.array([0.8, 0.6])

norms = np.linalg.norm(docs, axis=1, keepdims=True)   # (3, 1)
unit = docs / norms                                   # (3, 2) / (3, 1)
scores = unit @ (query / np.linalg.norm(query))
print(scores.round(2), "best doc:", scores.argmax())

a = np.arange(4)
view = a[:2]
view[0] = 99
print("original changed:", a)
%% trap
Mixing shapes (n,) and (n, 1). Subtracting them gives an n by n matrix with no error.
%% follow
Can integer arrays overflow?
%% answer
Yes. NumPy integers have a fixed size and wrap round silently in array operations, unlike Python's int. Watch int32 when summing notionals.

%%% testing-pytest | intermediate | Quality
%% q
How do you test Python code that calls an LLM or an external API?
%% say
I separate the logic from the call. The client is passed in, so unit tests use a fake and are fast and repeatable. I test parsing, validation, retries and failures there, keep a few integration tests, and measure answer quality separately with an evaluation set.
%% deep
- Fixtures supply shared set-up; `parametrize` covers many cases in one test.
- Patch where the name is used, not where it is defined.
- Model output varies, so test properties: valid schema, no PII, amount unchanged. Score quality over a dataset with a threshold in CI.
- Property-based testing with Hypothesis suits financial rules, such as "splitting a payment always adds up to the total".
%% code
from unittest.mock import Mock

def summarise(client, text):
    if not text.strip():
        raise ValueError("empty input")
    reply = client.complete(text)
    return reply.strip()[:100]

client = Mock()
client.complete.return_value = "  Low risk.  "
assert summarise(client, "statement") == "Low risk."
client.complete.assert_called_once_with("statement")

client.reset_mock()
try:
    summarise(client, "  ")
except ValueError as e:
    print("rejected:", e)
client.complete.assert_not_called()     # no money spent
print("all checks passed")
%% trap
Asserting the model's exact wording. It breaks on every model update and tells you nothing about quality.
%% follow
What does `autospec` protect you from?
%% answer
A plain Mock accepts any method, even a misspelt one. `create_autospec` copies the real interface, so a wrong name or signature fails the test.

%%% logging | intermediate | Quality
%% q
How should a production service log?
%% say
With the logging module and not print, as structured JSON to standard output, with levels and a correlation ID on every line so one request can be followed. Personal data is masked before it reaches the log.
%% deep
- Use `getLogger(__name__)` in modules. Only the application configures handlers; libraries never do.
- `log.info("id=%s", x)` builds the message only if that level is on.
- For LLM calls log the model, prompt version, tokens, latency, cost and outcome. Store full prompts only under an agreed retention and access policy.
- Operational logs and audit logs are different: audit records must be complete, tamper-evident and retained.
%% code
import json, logging, re, sys

class SafeJson(logging.Formatter):
    def format(self, record):
        msg = re.sub(r"\b\d{12}(\d{4})\b", r"****\1", record.getMessage())
        return json.dumps({"level": record.levelname, "msg": msg,
                           "request_id": getattr(record, "request_id", None)})

handler = logging.StreamHandler(sys.stdout)
handler.setFormatter(SafeJson())
log = logging.getLogger("payments")
log.handlers = [handler]
log.propagate = False
log.setLevel(logging.INFO)

log.info("card %s charged", "4111111111111111",
         extra={"request_id": "req-42"})
log.debug("not shown")
%% trap
Relying only on a regex to remove PII. It misses names and odd formats, so also avoid logging the fields in the first place.
%% follow
How do you carry a request ID through async code?
%% answer
With `contextvars`. Each task gets its own context, so the value does not leak between requests as a global would.

%%% regex-pii | intermediate | Text
%% q
How would you mask personal data before sending text to an LLM?
%% say
In layers. Patterns with checksums for structured data such as cards and IBANs, a named-entity model for names and addresses, and consistent placeholder tokens so the text still makes sense. The mapping stays inside our boundary so authorised users can restore the values.
%% deep
- A checksum such as Luhn reduces false positives: not every 16-digit number is a card.
- Consistent tokens keep the meaning: `<CARD_1>` is the same card throughout.
- Pseudonymised data is still personal data under GDPR, because it can be reversed.
- Test recall on realistic data. A missed value is a leak; a false hit is only an inconvenience.
%% code
import re

def luhn_ok(num):
    digits = [int(d) for d in num][::-1]
    total = sum(digits[0::2])
    total += sum(sum(divmod(d * 2, 10)) for d in digits[1::2])
    return total % 10 == 0

def mask_cards(text):
    vault = {}
    def swap(m):
        num = re.sub(r"\D", "", m.group())
        if not luhn_ok(num):
            return m.group()
        return vault.setdefault(num, f"<CARD_{len(vault) + 1}>")
    return re.sub(r"\b(?:\d[ -]?){15}\d\b", swap, text), vault

text = "Paid by 4111 1111 1111 1111, ref 1234567890123456."
safe, vault = mask_cards(text)
print(safe)
print("held internally:", len(vault))
%% trap
Asking the external LLM to remove the PII. By then the data has already left.
%% follow
What is catastrophic backtracking?
%% answer
A pattern with nested repeats, like `(a+)+$`, can take exponential time on some inputs and hang the service. Keep patterns simple, limit input length, or use the RE2 engine.

%%% fastapi | intermediate | Services
%% q
How would you serve a model with FastAPI? When do you use `def` and `async def`?
%% say
I define Pydantic request and response models, load the model once at start-up with the lifespan handler, and pass dependencies in with `Depends`. `async def` is for code that awaits I/O. Blocking code goes in a plain `def`, which FastAPI runs in a thread pool, so it does not freeze the event loop.
%% deep
- One blocking call inside `async def` stops every other request on that worker.
- Heavy CPU inference belongs in a separate process or model server.
- Production needs timeouts, authentication, rate limits, separate liveness and readiness checks, and a request ID.
- Each worker process loads its own copy of the model, so memory limits how many you can run.
%% local
%% code
# Run locally: pip install fastapi uvicorn
#              uvicorn app:app
from contextlib import asynccontextmanager
from fastapi import Depends, FastAPI, Request
from pydantic import BaseModel, Field

class ScoreIn(BaseModel):
    amount: float = Field(gt=0)
    country: str = Field(min_length=2, max_length=2)

class ScoreOut(BaseModel):
    risk: float
    model_version: str

@asynccontextmanager
async def lifespan(app):
    app.state.model = lambda x: min(x.amount / 10_000, 1.0)
    yield                       # clean up after this line

app = FastAPI(lifespan=lifespan)

def get_model(request: Request):
    return request.app.state.model

@app.post("/score", response_model=ScoreOut)
def score(body: ScoreIn, model=Depends(get_model)):
    return ScoreOut(risk=model(body), model_version="1.4.0")
%% trap
Making everything `async def` "for speed" and then calling a blocking database driver inside it.
%% follow
The request takes two minutes. What do you change?
%% answer
Return 202 with a job ID, do the work through a queue, and let the client poll or receive a webhook. For LLM text, stream the response.

%%% streaming-batching | intermediate | Data
%% q
How do you process a file that does not fit in memory?
%% say
I stream it: read a row or a chunk at a time, process it in batches, and write as I go. With batches I can also save a checkpoint, so a failure restarts from the last good batch and not from the beginning.
%% deep
- Batch size is a trade-off: larger means fewer API or database calls, but more memory and more rework after a failure.
- Writes must be idempotent, for example an upsert on transaction ID, because a batch may run twice.
- `itertools.batched` arrived in Python 3.12. `pd.read_csv(chunksize=...)` does it for pandas.
- Send bad rows to a dead-letter file and alert on the rate. Do not stop at the first one, and do not skip silently.
%% code
from itertools import islice
import csv, io

def batched(items, size):
    it = iter(items)
    while batch := list(islice(it, size)):
        yield batch

raw = io.StringIO("id,amt\nT1,10\nT2,oops\nT3,30\nT4,40\n")
total, rejected = 0, []
for n, batch in enumerate(batched(csv.DictReader(raw), 2), 1):
    for row in batch:
        try:
            total += int(row["amt"])
        except ValueError:
            rejected.append(row["id"])
    print(f"batch {n} saved, checkpoint at {batch[-1]['id']}")
print("total", total, "rejected", rejected)
%% trap
Calling `file.read()` or `readlines()`, which loads the whole file first.
%% follow
How do you prove nothing was lost?
%% answer
Reconcile: rows read = rows written + rows rejected, and compare control totals with the source. Save those numbers for each run.

%%% dates-timezones | intermediate | Finance essentials
%% q
How do you handle dates and time zones correctly?
%% say
I store timestamps in UTC with time zone information and convert to local time only for display or business rules. Naive datetimes have no zone and cause silent errors. I use `zoneinfo` for daylight saving, and a market calendar for business days.
%% deep
- `datetime.now(timezone.utc)` is correct. `utcnow()` is deprecated because it returns a naive value.
- Keep dates and timestamps apart: a settlement date is a date in a market's calendar, not a moment in time.
- A daily cut-off is a local time, so its UTC value changes when the clocks change.
- Use `time.monotonic()` or `perf_counter()` to measure duration, since the wall clock can jump.
%% code
from datetime import datetime, timezone, timedelta
from zoneinfo import ZoneInfo

ny = ZoneInfo("America/New_York")
for month in (1, 7):
    cutoff = datetime(2026, month, 15, 17, 0, tzinfo=ny)
    print(cutoff.astimezone(timezone.utc).strftime("%b %H:%M UTC"))

naive = datetime(2026, 1, 15)
aware = datetime(2026, 1, 15, tzinfo=timezone.utc)
try:
    naive < aware
except TypeError as e:
    print("TypeError:", e)

def add_business_days(d, n):
    while n:
        d += timedelta(days=1)
        n -= d.weekday() < 5
    return d
print("T+2 from Thu:", add_business_days(datetime(2026, 1, 15), 2).strftime("%a"))
%% trap
Hard-coding an offset such as UTC-5 for New York. It is wrong for more than half the year.
%% follow
What does the simple T+2 function miss?
%% answer
Public holidays, which differ by market and currency. Use a maintained calendar, and for FX check both currencies.

%%% sql-injection | intermediate | Security
%% q
How do you query a database safely from Python, including when an LLM writes the SQL?
%% say
I always pass values as parameters and never build SQL with string formatting. Parameters keep data separate from code. For LLM-written SQL I add a read-only account, a list of allowed views, row-level security, a time limit and a row limit, because the model's output is untrusted input.
%% deep
- Table and column names cannot be parameters, so check them against an allow-list.
- Enforce permissions in the database as the end user, not in the prompt. A prompt is not a security control.
- The same rule applies elsewhere: no `eval`, no `pickle.loads` and no `shell=True` on untrusted input.
%% code
import sqlite3

db = sqlite3.connect(":memory:")
db.execute("CREATE TABLE acc (owner TEXT, bal INT)")
db.executemany("INSERT INTO acc VALUES (?, ?)", [("ann", 10), ("bob", 99)])

user_input = "x' OR '1'='1"
unsafe = f"SELECT * FROM acc WHERE owner = '{user_input}'"
print("unsafe:", db.execute(unsafe).fetchall())      # everyone's data
print("safe:  ", db.execute(
    "SELECT * FROM acc WHERE owner = ?", (user_input,)).fetchall())

db.execute("PRAGMA query_only = ON")
try:
    db.execute("DELETE FROM acc")
except sqlite3.OperationalError as e:
    print("blocked:", e)
db.close()
%% trap
Checking that generated SQL "starts with SELECT". A select can still read restricted tables or overload the server.
%% follow
Why is `pickle` unsafe?
%% answer
Loading a pickle can run any code. Old model files are often pickles, so use safetensors, or load only signed files from a trusted registry.

%%% memory-slots | intermediate | Performance
%% q
How do you reduce memory when creating millions of objects?
%% say
First ask whether they need to be objects at all; a NumPy array or DataFrame is far smaller. If they do, use `__slots__`, which removes the per-instance dict. And stream with generators so they do not all exist at once.
%% deep
- `@dataclass(slots=True)` does it for you.
- With slots you cannot add new attributes, and every class in the inheritance chain needs slots to get the saving.
- `sys.getsizeof` is shallow: it does not count the objects referred to. Use `tracemalloc` to find where memory is allocated.
%% code
from dataclasses import dataclass
import tracemalloc

@dataclass
class Tick:
    price: float
    size: int

@dataclass(slots=True)
class SlimTick:
    price: float
    size: int

def cost(cls, n=20_000):
    tracemalloc.start()
    data = [cls(1.5, 10) for _ in range(n)]
    used = tracemalloc.get_traced_memory()[0]
    tracemalloc.stop()
    return used / n

print("slots uses less memory:", cost(SlimTick) < cost(Tick))
print("has __dict__:", hasattr(SlimTick(1, 1), "__dict__"))
try:
    SlimTick(1, 1).venue = "LSE"
except AttributeError:
    print("cannot add new attributes")
%% trap
Adding `__slots__` everywhere. It pays off only for very large numbers of instances.
%% follow
Why might memory not fall after you delete a large list?
%% answer
Python's allocator may keep freed memory for reuse, so the process size stays up. If it keeps growing, look for lingering references such as caches or globals.
