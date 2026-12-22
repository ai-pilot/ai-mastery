%%% gil | advanced | Concurrency
%% q
What is the GIL, and is it still relevant?
%% say
The Global Interpreter Lock lets only one thread run Python bytecode at a time in a standard CPython process. So threads do not speed up pure Python CPU work, but they do help with I/O, because the lock is released while waiting. There is now an officially supported free-threaded build without it, but it is a separate build and not the default.
%% deep
- NumPy, compression and many ML libraries release the lock inside their compiled code, so threads can still help there.
- Free-threading was experimental in 3.13 and became officially supported in 3.14. Single-threaded code runs somewhat slower, and extension packages must support it.
- The GIL protects the interpreter, not your logic. Read, change and write is still a race.
%% local
%% code
import sys, threading, time

def cpu(n=3_000_000):
    while n:
        n -= 1

def timed(fn):
    start = time.perf_counter()
    fn()
    return time.perf_counter() - start

def threaded():
    ts = [threading.Thread(target=cpu) for _ in range(2)]
    [t.start() for t in ts]
    [t.join() for t in ts]

one = timed(lambda: (cpu(), cpu()))
two = timed(threaded)
gil = getattr(sys, "_is_gil_enabled", lambda: True)()
print("GIL enabled:", gil)
print("2 threads gave a real speed-up:", two < one * 0.7)
%% trap
Saying "Python cannot do multithreading". It can; the GIL limits CPU-bound Python code only.
%% follow
Does the GIL make `counter += 1` safe?
%% answer
No. It is several bytecode steps and a thread can switch between them. Use a lock, or give each thread its own counter and add them up.

%%% concurrency-choice | advanced | Concurrency
%% q
Threads, processes or asyncio: how do you choose?
%% say
I start with what the program waits for. Many network calls: asyncio. Blocking libraries that do I/O: threads. Heavy CPU work in Python: processes. Heavy numerical work: NumPy or a GPU, before I add any concurrency.
%% deep
- Processes cost start-up time and memory, and arguments must be pickled, so send file paths or IDs and not large DataFrames.
- asyncio handles thousands of waiting calls in one thread, but one blocking call stops them all. Move it with `asyncio.to_thread`.
- Most LLM applications wait on APIs, so asyncio fits. Parsing thousands of PDFs is CPU work, so use processes.
- Python 3.14 also added `InterpreterPoolExecutor`: several interpreters in one process, each with its own GIL.
%% local
%% code
from concurrent.futures import ThreadPoolExecutor, ProcessPoolExecutor
import time

def fetch_price(ticker):           # waits: threads suit it
    time.sleep(0.2)
    return ticker, len(ticker) * 10

def simulate(seed):                # computes: processes suit it
    x = seed
    for _ in range(200_000):
        x = (x * 1103515245 + 12345) % 2**31
    return x % 100

if __name__ == "__main__":
    start = time.perf_counter()
    with ThreadPoolExecutor(max_workers=5) as pool:
        print(list(pool.map(fetch_price, ["AAPL", "BP", "HSBC", "GS", "MS"])))
    print("five 0.2s waits took under 0.8s:", time.perf_counter() - start < 0.8)
    with ProcessPoolExecutor(max_workers=2) as pool:
        print(list(pool.map(simulate, [1, 2, 3])))
%% trap
Choosing asyncio for CPU-heavy work. It gives no parallelism at all.
%% follow
Why can `fork` be a problem with threads?
%% answer
The child copies memory but only the calling thread, so a lock held by another thread stays locked forever. That is why Python 3.14 stopped using fork as the default on Linux.

%%% asyncio-basics | advanced | Async
%% q
How does asyncio work?
%% say
One thread runs an event loop that switches between coroutines. A coroutine runs until it reaches an `await` that has to wait, and then hands control back so another can run. It is cooperative: nothing interrupts code that never awaits.
%% deep
- Calling an `async def` function only creates a coroutine. It runs when awaited or wrapped in a task.
- Awaiting calls one after another is still sequential. Use `gather` or a `TaskGroup` to overlap them.
- Keep a reference to tasks from `create_task`. The loop holds only a weak one, so a forgotten task can disappear mid-run.
%% code
import asyncio

async def call_model(name, delay, log):
    log.append(f"{name} start")
    await asyncio.sleep(delay)      # gives up control
    log.append(f"{name} done")
    return name

async def main():
    log = []
    result = await asyncio.gather(
        call_model("fraud", 0.03, log),
        call_model("credit", 0.01, log))
    print(log)
    print("results in call order:", result)

asyncio.run(main())
%% trap
Calling `time.sleep()` or a synchronous HTTP client inside a coroutine. Every other task freezes.
%% follow
How would you find a blocking call in production?
%% answer
Turn on asyncio debug mode in staging, which logs slow callbacks. In production, track event loop lag as a metric, or sample with py-spy.

%%% async-semaphore | advanced | Async
%% q
How do you call an LLM for 1,000 documents without hitting rate limits?
%% say
With asyncio, and a semaphore to cap how many calls run at once. Each call has a timeout and retries with backoff. I collect failures per document so that one bad document does not lose the batch, and save progress as I go.
%% deep
- A semaphore limits concurrency, not requests or tokens per minute. For those, add a token bucket.
- A semaphore still creates 1,000 tasks. For millions, use a bounded queue with a fixed set of workers.
- Estimate the cost before starting. If nobody is waiting for the answer, a batch API is often much cheaper.
%% code
import asyncio

running = peak = 0

async def fake_llm(doc):
    global running, peak
    running += 1
    peak = max(peak, running)
    await asyncio.sleep(0.005)
    running -= 1
    if doc == 7:
        raise ValueError("unreadable document")
    return f"summary {doc}"

async def process(docs, limit):
    sem = asyncio.Semaphore(limit)
    async def one(doc):
        async with sem, asyncio.timeout(1):
            return await fake_llm(doc)
    return await asyncio.gather(*map(one, docs), return_exceptions=True)

async def main():
    results = await process(range(20), limit=5)
    failed = [i for i, r in enumerate(results) if isinstance(r, Exception)]
    print("done:", 20 - len(failed), "failed:", failed, "peak:", peak)

asyncio.run(main())
%% trap
Using plain `gather` over everything: 1,000 calls at once, a wall of 429 errors, and the first exception hides the rest.
%% follow
What changes if you run ten replicas of this service?
%% answer
A semaphore is local to each process, so the real limit is ten times higher. Use a shared limiter, for example in Redis or an LLM gateway.

%%% async-cancel-taskgroup | advanced | Async
%% q
How do cancellation, timeouts and TaskGroup work?
%% say
Cancelling a task raises CancelledError at its next `await`. The task should clean up and let the error continue. A TaskGroup, from Python 3.11, is structured concurrency: if one task fails, the others are cancelled, and nothing outlives the block.
%% deep
- CancelledError inherits from BaseException, so `except Exception` does not catch it. If you catch it yourself, raise it again.
- TaskGroup raises an ExceptionGroup, handled with `except*`.
- Choose by meaning: TaskGroup when all results are needed, `gather(return_exceptions=True)` when partial results are useful.
- When a user closes the page, cancel the LLM call, or you keep paying for tokens nobody reads.
%% code
import asyncio

async def slow_check(name):
    try:
        await asyncio.sleep(5)
    except asyncio.CancelledError:
        print(name, "cancelled, connection released")
        raise

async def bad_check():
    await asyncio.sleep(0.01)
    raise ValueError("sanctions service down")

async def main():
    try:
        async with asyncio.TaskGroup() as tg:
            tg.create_task(slow_check("credit"))
            tg.create_task(bad_check())
    except* ValueError as group:
        print("failed:", group.exceptions[0])
    try:
        async with asyncio.timeout(0.01):
            await slow_check("llm")
    except TimeoutError:
        print("timed out, using fallback")

asyncio.run(main())
%% trap
Swallowing CancelledError. Timeouts and shutdown then stop working.
%% follow
Can you cancel work running in `asyncio.to_thread`?
%% answer
Not really. The await is cancelled but the thread carries on. Use the library's own timeout, or a process you can end.

%%% race-locks | advanced | Concurrency
%% q
Show a race condition and how you would fix it.
%% say
A race is when the result depends on timing. The classic case is two transfers that both read the balance, both see enough money, and both withdraw. In one process a lock makes the check and the update one step. Across services, the fix belongs in the database.
%% deep
- asyncio has races too: any `await` between a check and an update lets another task in.
- In a database use one conditional update, `UPDATE ... SET bal = bal - 80 WHERE id = 1 AND bal >= 80`, or `SELECT ... FOR UPDATE`, or a version column.
- Avoid deadlock by always taking locks in the same order, such as by account ID.
%% code
import asyncio

class Account:
    def __init__(self):
        self.balance = 100
        self.lock = asyncio.Lock()

    async def withdraw_bad(self, amt):
        if self.balance >= amt:
            await asyncio.sleep(0)      # another task runs here
            self.balance -= amt

    async def withdraw(self, amt):
        async with self.lock:
            if self.balance >= amt:
                await asyncio.sleep(0)
                self.balance -= amt

async def main():
    a, b = Account(), Account()
    await asyncio.gather(a.withdraw_bad(80), a.withdraw_bad(80))
    await asyncio.gather(b.withdraw(80), b.withdraw(80))
    print("no lock:", a.balance)
    print("with lock:", b.balance)

asyncio.run(main())
%% trap
Using a `threading.Lock` to protect a balance when the service runs on several machines.
%% follow
How do you stop a double payment when a client retries?
%% answer
Require an idempotency key, store it with a unique constraint in the same transaction as the payment, and return the original result for a repeat.

%%% memory-gc | advanced | Internals
%% q
How does Python manage memory?
%% say
CPython mainly uses reference counting: when the last reference goes, the object is freed at once. A separate garbage collector finds groups of objects that refer to each other and would never reach zero. Leaks in Python are usually references we forgot about.
%% deep
- Usual suspects: unbounded caches, module-level lists, callbacks never removed, and stored exceptions that keep whole frames alive through the traceback.
- `weakref` lets a cache refer to an object without keeping it alive.
- To investigate, compare two `tracemalloc` snapshots under load.
- For GPU memory, `del` the tensor first; `torch.cuda.empty_cache()` only returns unused blocks.
%% code
import gc, weakref

class Node:
    pass

gc.disable()
a = Node()
ref = weakref.ref(a)
del a
print("freed at once:", ref() is None)

x, y = Node(), Node()
x.other, y.other = y, x        # a cycle
ref = weakref.ref(x)
del x, y
print("cycle still alive:", ref() is not None)
gc.collect()
print("after gc:", ref() is None)
gc.enable()
%% trap
Saying `del x` frees memory. It removes one name; the object goes only when nothing else refers to it.
%% follow
A service's memory grows for days. What is your first step?
%% answer
Check whether it follows traffic or time, then diff `tracemalloc` snapshots an hour apart. Restarting workers after N requests is a stopgap, not a fix.

%%% descriptors | advanced | Internals
%% q
What is a descriptor?
%% say
A descriptor is an object on a class that controls attribute access through `__get__`, `__set__` or `__delete__`. It is how property, methods and classmethod work underneath. I would write one to reuse the same validation on many fields.
%% deep
- A data descriptor, with `__set__`, wins over the instance's own dict. A non-data one does not, which is how `cached_property` can replace itself with the stored value.
- `__set_name__` tells the descriptor which attribute it was assigned to.
- ORMs such as SQLAlchemy and Django use them for model fields.
%% code
class Bounded:
    def __init__(self, low, high):
        self.low, self.high = low, high
    def __set_name__(self, owner, name):
        self.name = name
    def __get__(self, obj, owner=None):
        return self if obj is None else obj.__dict__[self.name]
    def __set__(self, obj, value):
        if not self.low <= value <= self.high:
            raise ValueError(f"{self.name} must be {self.low} to {self.high}")
        obj.__dict__[self.name] = value

class LoanRisk:
    pd = Bounded(0, 1)        # probability of default
    lgd = Bounded(0, 1)       # loss given default
    def __init__(self, pd, lgd):
        self.pd, self.lgd = pd, lgd

r = LoanRisk(0.02, 0.45)
print("expected loss rate:", round(r.pd * r.lgd, 4))
try:
    r.pd = 1.5
except ValueError as e:
    print(e)
%% trap
Storing the value on the descriptor itself. There is one per class, so all instances would share it.
%% follow
How does a function become a bound method?
%% answer
Functions are non-data descriptors. `obj.method` calls the function's `__get__`, which returns a method with `self` already filled in.

%%% metaclasses | advanced | Internals
%% q
What is a metaclass, and when would you use one?
%% say
A metaclass is the class of a class; it controls how classes are created, and the default is `type`. I rarely need one. For registering plugins or checking subclasses, `__init_subclass__` or a class decorator does the job more simply.
%% deep
- `class A(B): x = 1` is roughly `type("A", (B,), {"x": 1})`.
- Order of work: metaclass `__new__` creates the class, then `__init__`. The metaclass's `__call__` runs when you create an instance.
- Real uses: ABCMeta, Django models, Enum. Two unrelated metaclasses cannot be combined, which is a good reason to avoid them.
%% code
class Tool:
    registry = {}
    def __init_subclass__(cls, *, risk, **kwargs):
        super().__init_subclass__(**kwargs)
        if not cls.__doc__:
            raise TypeError(f"{cls.__name__} needs a docstring")
        cls.risk = risk
        Tool.registry[cls.__name__] = cls

class BalanceLookup(Tool, risk="low"):
    """Read an account balance."""

class MakePayment(Tool, risk="high"):
    """Send a payment."""

print({n: c.risk for n, c in Tool.registry.items()})
try:
    class Mystery(Tool, risk="low"):
        pass
except TypeError as e:
    print(e)
%% trap
Offering a metaclass as the first answer. Interviewers want to hear that you would choose the simpler tool.
%% follow
How could this help with AI governance?
%% answer
No tool can exist without a description and a risk level, so the agent catalogue is complete by construction, and high-risk tools can be sent for human approval.

%%% profiling | advanced | Performance
%% q
A Python service is slow. Walk me through what you do.
%% say
I define "slow" with a number, such as p95 latency, then find where the time goes before changing anything. Traces show which step is slow; a profiler shows which function. I fix the biggest item, measure again, and stop when the target is met.
%% deep
- `cProfile` for functions, `py-spy` to sample a live process without a restart, `line_profiler` for lines, and `timeit` for tiny comparisons.
- Usual order of wins: remove repeated work, improve the algorithm, batch I/O, vectorise, cache, then consider Rust or C.
- In LLM systems most time is usually the model call. Shorter output, streaming, parallel calls and a smaller model beat micro-optimising Python.
%% code
import cProfile, pstats, io

def is_known_slow(x, known):
    return x in known                 # list: linear scan

def screen(n=1500):
    known = list(range(n))
    return sum(is_known_slow(i, known) for i in range(n))

prof = cProfile.Profile()
hits = prof.runcall(screen)
out = io.StringIO()
pstats.Stats(prof, stream=out).sort_stats("tottime").print_stats(5)
print("hits:", hits)
print("culprit found:", "is_known_slow" in out.getvalue())

known = set(range(1500))              # the fix: one line
print("same result:", sum(i in known for i in range(1500)) == hits)
%% trap
Optimising from intuition. Without a baseline, you cannot show that it helped.
%% follow
Average latency is fine but users complain. Why?
%% answer
Averages hide the tail. Look at p95 and p99, split by customer and input size. A chain of ten calls hits a slow one often, even if each is rarely slow.

%%% dunder-protocols | advanced | Internals
%% q
What are dunder methods? Build a small class that behaves like a built-in.
%% say
They are the hooks behind Python's syntax: `len(x)` calls `__len__`, `x[i]` calls `__getitem__`, `a + b` calls `__add__`. Implementing them lets my types work naturally with loops, operators and the standard library.
%% deep
- Return `NotImplemented`, do not raise it, for unknown types. Python then tries the other operand.
- Defining `__eq__` without `__hash__` makes the class unhashable.
- Python looks these up on the type, not the instance, so attaching one to a single object has no effect.
- Overload only when the meaning is obvious. Adding two Money values is; adding a user to a role is not.
%% code
from dataclasses import dataclass
from decimal import Decimal

@dataclass(frozen=True, order=True)
class Money:
    ccy: str
    amt: Decimal

    def __add__(self, other):
        if not isinstance(other, Money):
            return NotImplemented
        if other.ccy != self.ccy:
            raise ValueError(f"cannot add {other.ccy} to {self.ccy}")
        return Money(self.ccy, self.amt + other.amt)

    def __radd__(self, other):
        return self if other == 0 else NotImplemented   # for sum()

fees = [Money("GBP", Decimal("1.10")), Money("GBP", Decimal("2.20"))]
print(sum(fees))
try:
    fees[0] + Money("USD", Decimal("1"))
except ValueError as e:
    print(e)
try:
    fees[0] + 5
except TypeError as e:
    print("TypeError:", e)
%% trap
Confusing `NotImplemented`, a value you return, with `NotImplementedError`, an exception you raise.
%% follow
What is wrong with `order=True` here?
%% answer
It compares currency first and then amount, so USD 1 is "greater" than GBP 1,000. That has no meaning. Better to define the comparison and reject mixed currencies.

%%% design-patterns | advanced | Design
%% q
Which design patterns do you really use in Python?
%% say
Mostly simple forms. Strategy is just passing a function or an object. Factory is a dict from name to class. Adapter hides each vendor's SDK behind one interface. And dependency injection through the constructor makes it all testable.
%% deep
- A module is already a singleton. Prefer creating one object at start-up and passing it in.
- An adapter for LLM providers should expose a small common interface and map errors to your own types. Do not try to hide every difference.
- A registry with configuration lets you switch models by environment, and roll back without a code change.
%% code
from typing import Callable

Strategy = Callable[[dict], float]
RULES: dict[str, Strategy] = {}

def rule(name):
    def register(fn: Strategy) -> Strategy:
        RULES[name] = fn
        return fn
    return register

@rule("amount")
def by_amount(t): return min(t["amt"] / 10_000, 1.0)

@rule("country")
def by_country(t): return 0.9 if t["country"] in {"XX"} else 0.1

def score(txn, active):
    return {name: RULES[name](txn) for name in active}

txn = {"amt": 2500, "country": "XX"}
print(score(txn, active=["amount", "country"]))
print(score(txn, active=["amount"]))        # changed by config only
%% trap
Copying Java patterns: abstract factories and getters where one function would do.
%% follow
How do you decide an abstraction is worth it?
%% answer
When there are two real implementations, or one plus a test fake. Before that it is a guess, and it often guesses the wrong boundary.

%%% packaging-reproducible | advanced | Production
%% q
How do you make a Python project reproducible and safe to deploy?
%% say
Configuration in `pyproject.toml`, exact versions with hashes in a lock file, a small container image pinned by digest, and a CI pipeline that lints, type-checks, tests and scans. The same image is promoted through each environment; only the configuration changes.
%% deep
- Libraries should declare version ranges; applications should lock exact versions.
- Supply chain controls: an internal mirror, hash checking, a software bill of materials, and signed images. Watch for look-alike package names, including ones an AI assistant invents.
- A model release also needs the model version, prompt version, data snapshot and evaluation result recorded, so that a past decision can be explained.
%% code
import hashlib, json, platform

def fingerprint(config: dict) -> str:
    blob = json.dumps(config, sort_keys=True).encode()
    return hashlib.sha256(blob).hexdigest()[:12]

release = {"model": "risk-scorer", "model_version": "1.4.0",
           "prompt_version": "v12", "temperature": 0}
same = dict(reversed(release.items()))       # order must not matter

print(fingerprint(release) == fingerprint(same))
print(fingerprint(release) == fingerprint({**release, "prompt_version": "v13"}))
print("record with it: python", platform.python_version_tuple()[0])
%% trap
Thinking `requirements.txt` with top-level packages is enough. Their dependencies can still change between builds.
%% follow
Does temperature 0 make an LLM deterministic?
%% answer
Not guaranteed. Batching, hardware and model updates can still change the output. Pin the model version, log inputs and outputs, and test for acceptable ranges.

%%% distributed-idempotency | advanced | Production
%% q
How do you make a message consumer safe when messages can arrive twice?
%% say
Most queues promise at-least-once delivery, so duplicates will happen. I make the handler idempotent: record the message ID under a unique constraint, in the same transaction as the business change. A repeat then does nothing.
%% deep
- Acknowledge only after the commit. Acknowledging first can lose the message.
- If you must update a database and publish an event, use the outbox pattern: write the event to a table in the same transaction and publish it afterwards.
- "Exactly once" normally means at-least-once delivery plus idempotent processing.
- Agents need this too. If a step is retried, its tools must not repeat a side effect.
%% code
import sqlite3

db = sqlite3.connect(":memory:")
db.executescript("""
  CREATE TABLE seen (msg_id TEXT PRIMARY KEY);
  CREATE TABLE acc (id TEXT PRIMARY KEY, bal INT);
  INSERT INTO acc VALUES ('A', 100);
""")

def handle(msg):
    try:
        with db:                       # one transaction
            db.execute("INSERT INTO seen VALUES (?)", (msg["id"],))
            db.execute("UPDATE acc SET bal = bal + ? WHERE id = ?",
                       (msg["amt"], msg["acc"]))
        return "applied"
    except sqlite3.IntegrityError:
        return "duplicate ignored"

m = {"id": "m-1", "acc": "A", "amt": 50}
print(handle(m), "|", handle(m))
print("balance:", db.execute("SELECT bal FROM acc").fetchone()[0])
db.close()
%% trap
Checking "have I seen this ID?" with a separate SELECT first. Two consumers can both see "no".
%% follow
What do you do with a message that always fails?
%% answer
After a few attempts move it to a dead-letter queue with the error, alert, and provide a safe way to replay it once fixed.

%%% generator-coroutines | advanced | Internals
%% q
How are generators related to coroutines? What does `send()` do?
%% say
Both are functions that can pause and resume with their local state kept. `send(value)` resumes a generator and makes the paused `yield` return that value, so data flows both ways. `async` and `await` grew from this idea and use separate types, with an event loop doing the resuming.
%% deep
- You must advance a generator to its first `yield` before sending a value.
- Async generators, `async def` with `yield`, are the natural shape for streaming LLM tokens.
- If you stop early on an async generator, close it with `contextlib.aclosing` so its connection is released promptly.
%% code
import asyncio

def running_average():
    total = count = 0
    avg = None
    while True:
        price = yield avg
        total += price
        count += 1
        avg = total / count

avg = running_average()
next(avg)                         # move to the first yield
print(avg.send(10), avg.send(20), avg.send(60))

async def stream_tokens():
    for tok in ["Risk", " is", " low"]:
        await asyncio.sleep(0)
        yield tok

async def main():
    print("".join([t async for t in stream_tokens()]))

asyncio.run(main())
%% trap
Saying async functions run in the background by themselves. Something must await or schedule them.
%% follow
How do you validate structured output while it is still streaming?
%% answer
Show the text as provisional, buffer it, and validate the full object at the end before acting. Some libraries validate partial objects, but take no action until it is complete.

%%% exceptions-advanced | advanced | Errors
%% q
How do you design error handling for a large AI service?
%% say
I sort errors by what the caller should do: retry, fix the request, use a fallback, or alert someone. Vendor errors are translated to my own types at the boundary. Each has one owner that logs it, and users get a safe message with a reference ID.
%% deep
- Log or raise, not both at every layer, or one failure becomes five alerts.
- `e.add_note()`, from Python 3.11, adds context without wrapping the exception.
- Decide in advance whether to fail open or closed. If the fraud check is down, a payment should normally be held and not approved.
- A refusal or poor answer from an LLM is not an exception. It is a valid response you must detect and handle.
%% code
class AppError(Exception):
    retryable = False

class RateLimited(AppError):
    retryable = True

class BadRequest(AppError):
    pass

def call_vendor(status):
    try:
        raise RuntimeError(f"HTTP {status}")       # a vendor SDK error
    except RuntimeError as e:
        kind = RateLimited if status == 429 else BadRequest
        err = kind("model call failed")
        err.add_note("request_id=req-42 model=risk-llm")
        raise err from e

for status in (429, 400):
    try:
        call_vendor(status)
    except AppError as e:
        action = "retry" if e.retryable else "reject"
        print(type(e).__name__, "->", action, "|", e.__notes__[0],
              "| cause:", e.__cause__)
%% trap
Returning the raw exception text to the client. It can reveal table names, paths, prompts or keys.
%% follow
What is graceful degradation for an LLM feature?
%% answer
A planned lesser service: a smaller model, a cached answer, keyword search in place of RAG, or a hand-over to a person, with the user told which one they got.

%%% rag-python | advanced | AI engineering
%% q
Build the core of retrieval for RAG in plain Python. What matters in production?
%% say
Split documents into chunks, turn each into a vector, find the nearest to the question, and give those to the model with their sources. In production the hard parts are chunk quality, filtering by the user's permissions before ranking, and measuring retrieval separately from the answer.
%% deep
- Apply access rules inside the search. Filtering afterwards may leave too few results, and mistakes leak data.
- Combine vector and keyword search: embeddings are weak on exact codes such as ISINs. Then rerank.
- Measure recall at k for retrieval, and faithfulness and citation accuracy for the answer.
- Retrieved text is untrusted. It can carry prompt injection, so it must not be able to trigger tools by itself.
%% code
import math, re
from collections import Counter

DOCS = [
    {"id": "fees", "acl": "all", "text": "Wire transfer fee is 25 pounds"},
    {"id": "limits", "acl": "all", "text": "Daily card limit is 500 pounds"},
    {"id": "bonus", "acl": "hr", "text": "Bonus pool and transfer of staff fee"},
]

def embed(text):                      # stand-in for an embedding model
    return Counter(re.findall(r"\w+", text.lower()))

def cosine(a, b):
    dot = sum(a[w] * b[w] for w in a)
    size = lambda v: math.sqrt(sum(x * x for x in v.values()))
    return dot / (size(a) * size(b) or 1)

def retrieve(question, groups, k=1):
    allowed = [d for d in DOCS if d["acl"] in groups]    # filter first
    q = embed(question)
    ranked = sorted(allowed, key=lambda d: cosine(q, embed(d["text"])),
                    reverse=True)
    return [(d["id"], round(cosine(q, embed(d["text"])), 2)) for d in ranked[:k]]

print(retrieve("what is the wire transfer fee", groups={"all"}))
print(retrieve("bonus pool", groups={"all"}, k=2))       # HR text never seen
%% trap
Judging RAG only by whether the final answer looks good. You cannot tell whether retrieval or generation failed.
%% follow
Nothing relevant is found. What should happen?
%% answer
Say so. Set a minimum score, and have the system decline or escalate. In finance, a confident invented answer costs far more than "I don't know".

%%% agent-loop | advanced | AI engineering
%% q
Write a minimal agent loop. What controls would a bank expect?
%% say
An agent is a loop: the model picks a tool, my code runs it, the result goes back, and it repeats until there is an answer. The controls are in my code, not the prompt: allowed tools only, validated arguments, a step limit, human approval for risky actions, and a full audit trail.
%% deep
- The agent acts with the user's permissions, never with a shared super-user account.
- Limits: steps, tokens, cost and time. Also detect the same call being repeated.
- Return tool errors to the model as data so it can recover, but cap the attempts.
- If the steps are known in advance, write a normal workflow. It is cheaper, testable and easier to approve.
%% code
def balance(acc): return {"acc": acc, "balance": 120}
def pay(acc, amt): return {"paid": amt}

TOOLS = {"balance": (balance, "low"), "pay": (pay, "high")}

def fake_model(history):              # stand-in for an LLM
    plan = [{"tool": "balance", "args": {"acc": "A1"}},
            {"tool": "pay", "args": {"acc": "A1", "amt": 50}},
            {"answer": "Payment is waiting for approval."}]
    return plan[len(history)]

def run_agent(model, approve, max_steps=5):
    history = []
    for _ in range(max_steps):
        step = model(history)
        if "answer" in step:
            return step["answer"], history
        fn, risk = TOOLS.get(step["tool"], (None, None))
        if fn is None:
            result = {"error": "unknown tool"}
        elif risk == "high" and not approve(step):
            result = {"error": "needs human approval"}
        else:
            result = fn(**step["args"])
        history.append((step["tool"], result))
    return "stopped: step limit", history

answer, audit = run_agent(fake_model, approve=lambda step: False)
print(*audit, sep="\n")
print(answer)
%% trap
Putting the rule "never pay more than 100" in the system prompt and calling it a control. Prompt injection can get round it.
%% follow
How would you test an agent?
%% answer
Unit-test tools and controls with a scripted fake model like this one. Then run scenario evaluations that check the final state, the tools used and the policy breaches, several times each because results vary.

%%% import-lazy-plugins | advanced | Internals
%% q
What happens when Python runs your code, from source to execution?
%% say
Python parses the source to a syntax tree, compiles it to bytecode, and the interpreter runs that bytecode on a stack-based virtual machine. Bytecode for imported modules is cached in `__pycache__`. Since 3.11 the interpreter also specialises hot instructions as it runs.
%% deep
- So "interpreted" is only half right: there is a compile step, just not to machine code.
- CPython 3.13 added an experimental JIT compiler, which is off by default.
- `dis` shows the bytecode, which explains why `x += 1` is not one step and why local variables are faster than globals.
- An import finds the module, creates it, puts it in `sys.modules`, then runs it. That order explains half-loaded modules in circular imports.
%% code
import ast, dis

source = "total = price * qty + fee"
tree = ast.parse(source)
print(type(tree.body[0]).__name__, type(tree.body[0].value).__name__)

names = {n.id for n in ast.walk(tree) if isinstance(n, ast.Name)}
print(sorted(names))

code = compile(tree, "<rule>", "exec")
print("bytecode steps > 5:", len(list(dis.get_instructions(code))) > 5)

ns = {"price": 10, "qty": 3, "fee": 2}
exec(code, ns)                 # trusted source only
print(ns["total"])
%% trap
Saying `.pyc` files make code run faster. They only make loading faster.
%% follow
How would you run code written by an LLM safely?
%% answer
Never with `exec` in your own process. Use an isolated sandbox, such as a container or microVM with no network, no secrets, and limits on CPU, memory and time.

%%% system-design-python | advanced | Design
%% q
Design a Python service that screens transactions for fraud in real time.
%% say
I start with the requirements: volume, latency target, and what happens if we fail. Then a stateless API that validates the request, reads precomputed features from a fast store, runs rules and a small model, and returns a decision with reasons. An LLM only helps investigators afterwards, outside the payment path.
%% deep
- Budget the latency. For 100 ms: about 10 validation, 20 features, 20 model, and the rest for network and safety margin.
- Use the same feature code for training and serving, or the model sees different data live.
- Every decision stores inputs, model version, score, reasons and time, so it can be explained and replayed.
- Release in shadow mode, then a small share of traffic. Monitor drift, approval rate and false positives, not just errors.
- On failure, fall back to rules and hold high-value payments.
%% code
from dataclasses import dataclass, field

@dataclass
class Decision:
    action: str
    score: float
    reasons: list = field(default_factory=list)
    model_version: str = "fraud-2.1"

def decide(txn, features, model):
    reasons = []
    if txn["amt"] > 5 * features["avg_amt"]:
        reasons.append("amount far above usual")
    if txn["country"] != features["home"]:
        reasons.append("unusual country")
    try:
        score = model(txn, features)
    except TimeoutError:                       # degrade safely
        action = "hold" if txn["amt"] > 1000 or reasons else "allow"
        return Decision(action, -1, reasons + ["model unavailable"], "rules-only")
    action = "block" if score > 0.9 else "hold" if score > 0.6 else "allow"
    return Decision(action, score, reasons)

def model_ok(t, f): return 0.7
def model_down(t, f): raise TimeoutError

feats = {"avg_amt": 50, "home": "GB"}
txn = {"amt": 900, "country": "BR"}
print(decide(txn, feats, model_ok))
print(decide(txn, feats, model_down))
%% trap
Drawing Kafka, Kubernetes and an LLM before asking about volume, latency or the cost of a wrong decision.
%% follow
Would you put an LLM in the decision path?
%% answer
Usually not. It adds seconds, varies between runs and is hard to explain to a regulator. It is useful for summarising a case for an analyst, who makes the decision.
