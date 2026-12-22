%%% ch-running-balance | basic | Generators
%% q
Running balance
%% task
Write `running_balance(start, amounts)` that yields the balance after each amount. It must work on an endless stream, so do not build a list.
%% code
def running_balance(start, amounts):
    pass
%% tests
from itertools import count, islice
assert list(running_balance(100, [50, -30])) == [150, 120], "basic case"
assert list(running_balance(5, [])) == [], "no amounts means no output"
assert list(islice(running_balance(0, count(1)), 3)) == [1, 3, 6], "endless stream"
%% solution
def running_balance(start, amounts):
    balance = start
    for amount in amounts:
        balance += amount
        yield balance
%% why
O(1) memory. A good spoken extra: `itertools.accumulate(amounts, initial=start)` is close, but it also yields the starting value.

%%% ch-dedupe | basic | Collections
%% q
Remove duplicate transactions
%% task
Write `dedupe(txns)`. Each transaction is a dict with an `id`. Keep the first one seen for each id, keep the original order, and do not change the input.
%% code
def dedupe(txns):
    pass
%% tests
data = [{"id": 1, "a": 1}, {"id": 2, "a": 2}, {"id": 1, "a": 9}]
assert dedupe(data) == [{"id": 1, "a": 1}, {"id": 2, "a": 2}], "keep the first of each id, in order"
assert len(data) == 3, "input must not change"
assert dedupe([]) == [], "empty input"
%% solution
def dedupe(txns):
    seen = set()
    result = []
    for t in txns:
        if t["id"] not in seen:
            seen.add(t["id"])
            result.append(t)
    return result
%% why
O(n) because the set gives constant-time lookups on average. Using a list for `seen` would make it O(n²).

%%% ch-split-payment | intermediate | Money
%% q
Split a payment exactly
%% task
Write `split(total, n)`. `total` is a Decimal in pounds with two decimal places. Return `n` Decimals that differ by at most one penny and add up exactly to the total. Larger shares come first.
%% code
from decimal import Decimal

def split(total, n):
    pass
%% tests
from decimal import Decimal as D
assert split(D("10.00"), 3) == [D("3.34"), D("3.33"), D("3.33")], "10.00 in 3 parts"
assert split(D("0.05"), 2) == [D("0.03"), D("0.02")], "odd pennies"
for n in range(1, 40):
    parts = split(D("100.01"), n)
    assert len(parts) == n and sum(parts) == D("100.01"), f"must add up for n={n}"
%% solution
from decimal import Decimal

def split(total, n):
    pence, extra = divmod(int(total * 100), n)
    return [Decimal(pence + (i < extra)) / 100 for i in range(n)]
%% why
Work in whole pennies and hand out the remainder. Rounding each share on its own loses or creates money.

%%% ch-moving-average | intermediate | Streams
%% q
Moving average of a price stream
%% task
Write `moving_average(prices, k)`, which yields the average of each full window of `k` prices. Each step must be O(1): do not add up the window again.
%% code
from collections import deque

def moving_average(prices, k):
    pass
%% tests
assert list(moving_average([1, 2, 3, 4], 2)) == [1.5, 2.5, 3.5], "window of 2"
assert list(moving_average([5], 2)) == [], "not enough prices"
assert list(moving_average(iter([3, 3, 3]), 3)) == [3], "must accept an iterator"
%% solution
from collections import deque

def moving_average(prices, k):
    window = deque()
    total = 0
    for price in prices:
        window.append(price)
        total += price
        if len(window) > k:
            total -= window.popleft()
        if len(window) == k:
            yield total / k
%% why
Add the new price and subtract the oldest. On very long float streams rounding error builds up, so recompute the sum now and then.

%%% ch-lru | intermediate | Design
%% q
Build an LRU cache
%% task
Write a class `LRU(capacity)` with `get(key)`, which returns None if missing, and `put(key, value)`. When full, remove the least recently used item. Both must be O(1).
%% code
class LRU:
    def __init__(self, capacity):
        pass

    def get(self, key):
        pass

    def put(self, key, value):
        pass
%% tests
c = LRU(2)
c.put("a", 1)
c.put("b", 2)
assert c.get("a") == 1, "get returns the stored value"
c.put("c", 3)
assert c.get("b") is None, "b was least recently used"
assert c.get("a") == 1 and c.get("c") == 3, "a and c stay"
c.put("a", 10)
c.put("d", 4)
assert c.get("c") is None and c.get("a") == 10, "updating a key also counts as use"
%% solution
from collections import OrderedDict

class LRU:
    def __init__(self, capacity):
        self.capacity = capacity
        self.data = OrderedDict()

    def get(self, key):
        if key not in self.data:
            return None
        self.data.move_to_end(key)
        return self.data[key]

    def put(self, key, value):
        self.data[key] = value
        self.data.move_to_end(key)
        if len(self.data) > self.capacity:
            self.data.popitem(last=False)
%% why
If they do not allow OrderedDict, use a dict plus a doubly linked list. Mention a lock if several threads share it.

%%% ch-retry | advanced | Decorators
%% q
Retry decorator
%% task
Write `retry(times, on)`, a decorator that retries only the exception types in `on`, at most `times` attempts in total, then lets the last error through. Keep the function's name.
%% code
def retry(times, on):
    pass
%% tests
calls = []
@retry(times=3, on=(ConnectionError,))
def flaky(x):
    calls.append(x)
    if len(calls) < 3:
        raise ConnectionError
    return x * 2
assert flaky(4) == 8 and len(calls) == 3, "succeeds on the third attempt"
assert flaky.__name__ == "flaky", "keep the function name"
n = []
@retry(times=2, on=(ConnectionError,))
def down():
    n.append(1)
    raise ConnectionError
try:
    down()
    assert False, "the last error must be raised"
except ConnectionError:
    assert len(n) == 2, "exactly 2 attempts"
m = []
@retry(times=5, on=(ConnectionError,))
def bug():
    m.append(1)
    raise ValueError
try:
    bug()
except ValueError:
    pass
assert len(m) == 1, "do not retry other errors"
%% solution
from functools import wraps

def retry(times, on):
    def decorate(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            for attempt in range(1, times + 1):
                try:
                    return fn(*args, **kwargs)
                except on:
                    if attempt == times:
                        raise
        return wrapper
    return decorate
%% why
Say what you would add for real use: exponential backoff with jitter, a total time budget, and idempotency for writes.

%%% ch-gather-limit | advanced | Async
%% q
Limited concurrency
%% task
Write `async def run_limited(jobs, limit)`. `jobs` is a list of functions that each return a coroutine. Run at most `limit` at once and return results in order. If a job fails, put its exception in the result list.
%% code
import asyncio

async def run_limited(jobs, limit):
    pass
%% tests
import asyncio
state = {"now": 0, "peak": 0}
def job(i):
    async def go():
        state["now"] += 1
        state["peak"] = max(state["peak"], state["now"])
        await asyncio.sleep(0.002)
        state["now"] -= 1
        if i == 3:
            raise ValueError("bad doc")
        return i
    return go
out = asyncio.run(run_limited([job(i) for i in range(8)], 3))
assert out is not None and len(out) == 8, "one result per job"
assert [r for r in out if isinstance(r, int)] == [0, 1, 2, 4, 5, 6, 7], "results in order"
assert isinstance(out[3], ValueError), "failure is returned, not raised"
assert state["peak"] == 3, f"peak should be 3, was {state['peak']}"
%% solution
import asyncio

async def run_limited(jobs, limit):
    sem = asyncio.Semaphore(limit)

    async def one(job):
        async with sem:
            return await job()

    return await asyncio.gather(*(one(j) for j in jobs),
                                return_exceptions=True)
%% why
This is the standard shape for bulk LLM calls. Taking functions rather than coroutines means nothing starts early, and a failed job can be retried.

%%% ch-reconcile | advanced | Finance
%% q
Reconcile two ledgers
%% task
Write `reconcile(ours, theirs)`. Both map trade id to amount. Return a dict with three sorted lists: `missing_theirs`, `missing_ours`, and `breaks`, which holds `(id, ours, theirs)` where the amounts differ.
%% code
def reconcile(ours, theirs):
    pass
%% tests
a = {"T1": 100, "T2": 50, "T4": 7}
b = {"T1": 100, "T2": 55, "T3": 9}
assert reconcile(a, b) == {
    "missing_theirs": ["T4"], "missing_ours": ["T3"],
    "breaks": [("T2", 50, 55)]}, "mixed case"
assert reconcile({}, {}) == {"missing_theirs": [], "missing_ours": [], "breaks": []}, "empty ledgers"
assert reconcile({"X": 0}, {})["missing_theirs"] == ["X"], "a zero amount is still a trade"
%% solution
def reconcile(ours, theirs):
    return {
        "missing_theirs": sorted(ours.keys() - theirs.keys()),
        "missing_ours": sorted(theirs.keys() - ours.keys()),
        "breaks": sorted((k, ours[k], theirs[k])
                         for k in ours.keys() & theirs.keys()
                         if ours[k] != theirs[k]),
    }
%% why
Dict key views support set operations. Follow-ups to expect: tolerances, duplicate ids, and data too large for memory, where you would join in SQL.
