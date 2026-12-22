%%% mutable-immutable | basic | Data model
%% q
What is the difference between mutable and immutable types, and why does it matter?
%% say
Mutable objects such as list, dict and set can change in place. Immutable ones such as int, str, tuple and frozenset cannot, so any "change" makes a new object. It matters because names are references: if two names point at one list, a change through one is visible through the other. It also decides what can safely be a dict key.
%% deep
- `+=` behaves differently by type: on a list it changes the object in place, on a tuple or string it builds a new one and rebinds the name.
- A tuple is only shallowly immutable. A tuple holding a list can still change inside, and is then not hashable.
- In shared services, immutable request and config objects remove a whole class of bugs where one request changes another's data.
%% code
limits = {"FX": 100}
desk_a = limits            # same object, not a copy
desk_a["FX"] = 999
print("shared:", limits)

amounts = (10, 20)
before = amounts
amounts += (30,)           # new tuple, name rebound
print("original tuple:", before)
print("new tuple:", amounts)
%% trap
Saying "tuples can never change". The tuple's references are fixed, but an object it refers to may still be mutable.
%% follow
Can a tuple always be used as a dict key?
%% answer
Only if everything inside it is hashable. `("GBP", "USD")` works; `("GBP", [1, 2])` raises TypeError.

%%% is-vs-equals | basic | Data model
%% q
What is the difference between `is` and `==`?
%% say
`==` asks whether two values are equal, by calling `__eq__`. `is` asks whether they are the very same object in memory. I use `is` for None and other singletons, and `==` for everything else.
%% deep
- CPython caches small integers from -5 to 256 and reuses some strings, so `is` can seem to work on values. That is an implementation detail, never a guarantee.
- `x is None` is safer than `x == None` because a class can override `__eq__`. NumPy and pandas do: `series == None` gives a whole Series.
%% code
a = [100, 200]
b = [100, 200]
print(a == b, a is b)

class AlwaysEqual:
    def __eq__(self, other):
        return True

price = AlwaysEqual()
print("== None:", price == None)   # misleading
print("is None:", price is None)   # correct
%% trap
Using `is` to compare numbers or strings because it worked in a quick test with small values.
%% follow
When would you create your own object to compare with `is`?
%% answer
For a sentinel, when None is a valid value: `MISSING = object()`, then `if value is MISSING`. It separates "not supplied" from "supplied as None".

%%% mutable-default | basic | Functions
%% q
What is wrong with a function that has `items=[]` as a default argument?
%% say
Default values are created once, when the function is defined, not on each call. So every call that omits the argument shares the same list, and data leaks from one call to the next. The fix is to default to None and create the list inside.
%% deep
- In a web service this is a real data leak: one client's records can appear in another client's response.
- The default lives on the function object; you can see it in `fn.__defaults__`.
- Dataclasses reject list, dict and set defaults for this reason and make you use `field(default_factory=list)`.
%% code
def add_trade_bad(trade, book=[]):
    book.append(trade)
    return book

print(add_trade_bad("client A: BUY"))
print(add_trade_bad("client B: SELL"))   # A's trade leaks

def add_trade(trade, book=None):
    book = [] if book is None else book
    book.append(trade)
    return book

print(add_trade("client A: BUY"))
print(add_trade("client B: SELL"))
%% trap
Writing `book = book or []`. If the caller passes their own empty list, it is silently replaced and they never see the update.
%% follow
Is a default of `datetime.now()` safe?
%% answer
No, it is the same problem. The time is fixed when the module loads, so every record gets the same timestamp. Default to None and call it inside.

%%% shallow-deep-copy | basic | Data model
%% q
Explain assignment, shallow copy and deep copy.
%% say
Assignment copies nothing; it adds another name for the same object. A shallow copy makes a new outer container but shares the inner objects. A deep copy recursively copies the inner objects too, so the result is independent.
%% deep
- `list(x)`, `x[:]`, `x.copy()` and `{**x}` are all shallow.
- `deepcopy` keeps a memo, so it handles circular references. It is slow on large structures and fails on things like locks and open connections.
- Often the better design is to avoid copying: use frozen dataclasses and build a changed version with `dataclasses.replace`.
%% code
import copy

portfolio = {"tech": ["AAPL"], "banks": ["HSBC"]}
shallow = copy.copy(portfolio)
deep = copy.deepcopy(portfolio)

portfolio["tech"].append("NVDA")
portfolio["energy"] = ["BP"]

print("shallow:", shallow)   # sees NVDA, not energy
print("deep:   ", deep)
%% trap
Believing `dict.copy()` protects nested data. Copying a config that way and editing a nested key still changes the original.
%% follow
How would you run a stress scenario without touching the base portfolio?
%% answer
Keep positions immutable and generate new ones with the shock applied. It is cheaper than deepcopy and the base case cannot be corrupted.

%%% decimal-float | basic | Finance essentials
%% q
Why should you not use float for money, and what do you use instead?
%% say
Floats are binary, so values like 0.1 cannot be stored exactly and small errors build up. For ledgers, payments and anything that must reconcile, I use Decimal built from strings, with an explicit rounding rule, or integer minor units such as pence.
%% deep
- Build it from a string: `Decimal("0.1")`. `Decimal(0.1)` faithfully copies the float's error.
- Built-in `round` uses banker's rounding (half to even). Set the mode explicitly with `quantize`, because the rounding rule is a business requirement.
- Floats are right for models, risk simulations and embeddings, where speed matters and tiny error is acceptable. Knowing the boundary is the senior answer.
%% code
from decimal import Decimal, ROUND_HALF_UP

print(0.1 + 0.2, 0.1 + 0.2 == 0.3)
print(Decimal("0.1") + Decimal("0.2"))
print(Decimal(0.1))                     # float error carried in

fee = Decimal("2.345").quantize(Decimal("0.01"), ROUND_HALF_UP)
print("fee:", fee)
print("round():", round(2.5), round(3.5))   # half to even
%% trap
Saying "use Decimal everywhere". It is much slower than float and does not suit vectorised numerical work.
%% follow
How would you send money values in JSON?
%% answer
As a string or as integer minor units with a currency code. A JSON number is often parsed as a float by the receiver.

%%% list-tuple-set-dict | basic | Collections
%% q
When do you choose a list, tuple, set or dict?
%% say
List for ordered items that change. Tuple for a fixed record. Set for uniqueness and fast membership tests. Dict for looking up a value by key. The performance point is that `in` is linear on a list but constant time on average for a set or dict.
%% deep
- Dicts keep insertion order, guaranteed since Python 3.7. Sets do not.
- `collections` adds useful ones: `Counter`, `defaultdict`, and `deque` for fast appends and pops at both ends. `list.pop(0)` is linear.
- Checking 1 million transactions against a 50,000-entry sanctions list is billions of comparisons with a list, and about a million lookups with a set.
%% code
from collections import Counter, defaultdict

sanctioned = {"ACME-X", "SHELL-9"}
payments = [("ACME-X", 500), ("GOOD-1", 80), ("GOOD-1", 20)]

print("blocked:", [p for p in payments if p[0] in sanctioned])

totals = defaultdict(int)
for party, amount in payments:
    totals[party] += amount
print(dict(totals))
print(Counter(party for party, _ in payments).most_common(1))
%% trap
Calling set lookup O(1) without "on average", or forgetting that building the set costs O(n) first.
%% follow
Why must set members and dict keys be hashable?
%% answer
The hash decides where the item is stored. If the value could change afterwards, the hash would change too and the item could no longer be found.

%%% dict-internals | basic | Collections
%% q
How does a Python dictionary work internally?
%% say
It is a hash table. Python hashes the key, uses the hash to pick a slot, and then checks equality to confirm the match. On a collision it probes other slots. Lookup is constant time on average, and the table resizes as it fills.
%% deep
- Equal objects must have equal hashes. If you define `__eq__` without `__hash__`, Python makes instances unhashable.
- Modern CPython keeps a small index table plus a compact array of entries, which is what gives insertion order.
- String hashes are randomised per process, so never store `hash(text)` or use it to shard work across machines. Use `hashlib`.
%% code
class Instrument:
    def __init__(self, isin):
        self.isin = isin
    def __eq__(self, other):
        return isinstance(other, Instrument) and self.isin == other.isin
    def __hash__(self):
        return hash(self.isin)

prices = {Instrument("GB0005405286"): 6.85}
print(prices[Instrument("GB0005405286")])   # equal key, new object
print(len({Instrument("A"), Instrument("A")}))
%% trap
Building a cache key with `hash(prompt)` and sharing it between services. It differs between processes.
%% follow
What is the worst-case lookup time?
%% answer
O(n), if every key collides. It is very rare in practice, and hash randomisation makes it hard to trigger on purpose with strings.

%%% comprehensions | basic | Collections
%% q
What are comprehensions, and when would you not use one?
%% say
They build a list, dict or set from an iterable in one readable expression. I use them for simple map and filter steps. I switch to a normal loop when there are side effects, error handling or several conditions, and to a generator expression when I do not need the whole result in memory.
%% deep
- They are usually a little faster than an append loop, but readability is the real reason.
- `sum(x for x in rows)` holds one item at a time; `sum([x for x in rows])` builds the full list first.
- An assignment expression avoids calling a costly function twice: `[s for t in txns if (s := score(t)) > 0.8]`.
%% code
trades = [
    {"id": "T1", "ccy": "USD", "amt": 1200},
    {"id": "T2", "ccy": "GBP", "amt": 90},
    {"id": "T3", "ccy": "USD", "amt": 300},
]
print([t["id"] for t in trades if t["amt"] > 100])
print({t["id"]: t["amt"] for t in trades})
print({t["ccy"] for t in trades} == {"USD", "GBP"})
print(sum(t["amt"] for t in trades if t["ccy"] == "USD"))
%% trap
Using a comprehension only for its side effects, such as `[save(t) for t in trades]`. It builds a useless list and hides the intent.
%% follow
Does the loop variable leak out of a comprehension?
%% answer
No, a comprehension has its own scope for it. An ordinary `for` loop's variable does stay available afterwards. A name set with `:=` also goes to the enclosing scope.

%%% args-kwargs | basic | Functions
%% q
Explain `*args` and `**kwargs`, and keyword-only arguments.
%% say
`*args` collects extra positional arguments into a tuple, and `**kwargs` collects extra keyword arguments into a dict. They are most useful in wrappers that pass arguments through. Anything after a bare `*` must be passed by name, which makes risky calls easier to read.
%% deep
- `/` makes the parameters before it positional-only, so you can rename them later without breaking callers.
- At a call, `*` and `**` do the reverse: they unpack.
- Overusing `**kwargs` in an API hides typos and defeats type checkers. Prefer explicit parameters or a typed settings object.
%% code
def transfer(amount, /, *, source, target, dry_run=True):
    mode = "DRY RUN" if dry_run else "LIVE"
    return f"{mode}: {amount} from {source} to {target}"

print(transfer(500, source="ACC1", target="ACC2"))

try:
    transfer(500, "ACC1", "ACC2")
except TypeError as e:
    print("TypeError:", e)

def logged(fn, *args, **kwargs):
    print("args:", args, "kwargs:", kwargs)
    return fn(*args, **kwargs)

print(logged(transfer, 9, source="A", target="B"))
%% trap
Thinking the names `args` and `kwargs` are special. Only the stars matter.
%% follow
Why make `dry_run` keyword-only?
%% answer
`transfer(500, a, b, False)` tells a reviewer nothing. `dry_run=False` is clear at the call site, which matters for a payment.

%%% scope-legb | basic | Functions
%% q
How does Python look up variable names?
%% say
It follows LEGB: Local, Enclosing function, Global, then Built-in. Assigning to a name anywhere in a function makes it local for the whole function, unless you declare it `global` or `nonlocal`.
%% deep
- That rule explains UnboundLocalError: reading a name before a later assignment in the same function fails even if a global exists.
- `nonlocal` rebinds a variable in the enclosing function, which is how closures keep state.
- Module-level mutable state is shared by all threads in the process, so it needs a lock or, better, a different design.
%% code
rate = 1.25

def broken():
    print(rate)      # local, because of the next line
    rate = 1.30

try:
    broken()
except UnboundLocalError as e:
    print(type(e).__name__)

def make_counter():
    count = 0
    def next_id():
        nonlocal count
        count += 1
        return f"TXN-{count:04d}"
    return next_id

next_id = make_counter()
print(next_id(), next_id())
%% trap
Saying `if` and `for` blocks create a new scope. They do not; functions, classes, modules and comprehensions do.
%% follow
Do you need `global` to append to a module-level list?
%% answer
No. Appending changes the object and does not rebind the name. You need `global` only to assign.

%%% closures-late-binding | basic | Functions
%% q
What is a closure, and what is the late binding problem?
%% say
A closure is a function that remembers variables from the function that created it. Late binding means it looks those variables up when it is called, not when it is created. So functions made in a loop all see the last value, unless you bind the current one, usually through a default argument.
%% deep
- Closures capture the variable, not its value.
- `functools.partial` is a clear alternative that fixes the value immediately.
- This appears in real agent code when tools or callbacks are registered in a loop and every tool ends up calling the last one.
%% code
bad = [lambda amt: amt * rate for rate in (1, 2, 3)]
print([f(100) for f in bad])

good = [lambda amt, rate=rate: amt * rate for rate in (1, 2, 3)]
print([f(100) for f in good])

from functools import partial
def convert(rate, amt):
    return amt * rate
print([partial(convert, r)(100) for r in (1, 2, 3)])
%% trap
Blaming lambda. A `def` inside a loop behaves in exactly the same way.
%% follow
When would you use a class instead of a closure?
%% answer
When there are several operations on the state, or when you need to inspect, test or serialise it. A closure suits one small behaviour.

%%% exceptions | basic | Errors
%% q
How do try, except, else and finally work, and what is good exception practice?
%% say
`except` handles an error, `else` runs only if there was none, and `finally` always runs, for clean-up. Good practice is to catch specific exceptions, keep the try block small, and chain with `raise ... from` so the original cause is kept.
%% deep
- A bare `except:` also catches KeyboardInterrupt and SystemExit. In asyncio it swallows cancellation too.
- Create a small hierarchy of domain errors so callers can separate "retry this" from "reject this".
- Use `logger.exception` at the boundary to keep the traceback, and never log the raw payload if it may hold personal data.
%% code
class PaymentError(Exception):
    """Base for payment failures."""

class InvalidAmount(PaymentError):
    pass

def parse_amount(raw):
    try:
        value = float(raw)
    except ValueError as e:
        raise InvalidAmount(f"bad amount: {raw!r}") from e
    else:
        return value
    finally:
        print("checked", repr(raw))

print(parse_amount("12.50"))
try:
    parse_amount("12,50x")
except PaymentError as e:
    print(e, "| cause:", type(e.__cause__).__name__)
%% trap
`except Exception: pass`. In a financial system, a silent failure is worse than a crash.
%% follow
What happens if you return inside `finally`?
%% answer
It overrides any earlier return and discards an exception in flight. Avoid it; Python 3.14 gives a SyntaxWarning for it.

%%% strings-bytes | basic | Text
%% q
What is the difference between str and bytes?
%% say
`str` is a sequence of Unicode characters and `bytes` is raw 8-bit data. You encode str to bytes when sending or storing, and decode bytes to str when reading. I decode at the edge, use str inside, and always state the encoding.
%% deep
- One character may take several bytes: "£" is two in UTF-8. This matters for fixed-width payment files and size limits.
- Older bank files are often cp1252 or an EBCDIC encoding, so guessing UTF-8 corrupts names.
- Characters, bytes and LLM tokens are three different counts. Budget context windows in tokens.
%% code
text = "Fee £25"
data = text.encode("utf-8")
print(len(text), len(data))
print(data)
print(data.decode("utf-8") == text)

try:
    "£".encode("cp1252").decode("utf-8")
except UnicodeDecodeError as e:
    print(type(e).__name__, "- wrong encoding")
%% trap
Adding `errors="ignore"` to make the error go away. It silently deletes data, for example from a customer's name.
%% follow
How do you compare text that looks the same but is stored differently?
%% answer
Normalise first with `unicodedata.normalize("NFKC", s)`, then use `casefold()`. This matters in name screening.

%%% truthiness | basic | Data model
%% q
What is truthiness, and how can it cause bugs?
%% say
Every object can be tested as true or false. None, zero, and empty strings and containers are false; almost everything else is true. The bug is treating zero as missing: `if not price` rejects a genuine price of zero, so I test `is None` when that is what I mean.
%% deep
- Python calls `__bool__`, then falls back to `__len__`.
- `and` and `or` return one of their operands, not necessarily True or False.
- A pandas Series or NumPy array raises an error in `if`, because "true for which element?" is ambiguous. Use `.any()`, `.all()` or `.empty`.
%% code
def risk_label_bad(score=None):
    score = score or 0.5          # 0.0 is replaced
    return score

def risk_label(score=None):
    return 0.5 if score is None else score

print("bad: ", risk_label_bad(0.0))
print("good:", risk_label(0.0))
print([bool(x) for x in (0, "", [], None, "0", [0])])
%% trap
Reading an environment flag with `bool(os.getenv("DEBUG"))`. The text "False" is a non-empty string, so it is true.
%% follow
What does `[] or "default"` return?
%% answer
The string "default", because `or` returns the first true operand, or the last one if none is true.

%%% iterables-iterators | basic | Iteration
%% q
What is the difference between an iterable and an iterator?
%% say
An iterable is anything you can loop over; it can give you an iterator through `iter()`. An iterator produces items one at a time with `next()` and raises StopIteration at the end. A list can be looped over many times, but an iterator is used up after one pass.
%% deep
- A `for` loop calls `iter()` once, then `next()` until StopIteration.
- `zip`, `map`, `filter`, files and generators are iterators, so a second pass gives nothing and no error.
- Accept `Iterable` in type hints when you loop once, and `Sequence` when you need length, indexing or several passes.
%% code
amounts = [10, 20, 30]
it = iter(amounts)
print(next(it), next(it), next(it))
print(next(it, "finished"))

pairs = zip(["USD", "GBP"], [1.0, 1.27])
print(dict(pairs))
print(dict(pairs))      # already used up
%% trap
Passing a generator to a function that loops over it twice, such as one that computes a mean and then a variance. The second loop sees nothing.
%% follow
How do you make zip fail when the inputs differ in length?
%% answer
Use `zip(a, b, strict=True)`, from Python 3.10. Without it, extra items are dropped silently, which is dangerous in a reconciliation.

%%% classes-basics | basic | Classes
%% q
Explain instance, class and static methods, and class versus instance attributes.
%% say
An instance method takes `self` and works on one object. A class method takes `cls` and is mostly used for alternative constructors. A static method takes neither and is just a function kept with the class. Class attributes are shared by all instances; instance attributes belong to one.
%% deep
- A mutable class attribute is shared state, the class version of the mutable default bug.
- Use `cls(...)` rather than the class name in a constructor, so subclasses get their own type.
- If a static method does not really belong to the class, a module-level function is simpler.
%% code
class Account:
    bank = "Demo Bank"              # shared

    def __init__(self, owner, balance):
        self.owner = owner          # per instance
        self.balance = balance

    def deposit(self, amount):
        self.balance += amount

    @classmethod
    def from_csv(cls, line):
        owner, balance = line.split(",")
        return cls(owner, int(balance))

    @staticmethod
    def valid_sort_code(code):
        return len(code) == 6 and code.isdigit()

acc = Account.from_csv("Asha,100")
acc.deposit(50)
print(acc.owner, acc.balance, acc.bank)
print(Account.valid_sort_code("12-34"))
%% trap
Calling `__init__` the constructor without qualification. `__new__` creates the object; `__init__` initialises it.
%% follow
What happens on `acc.bank = "Other"`?
%% answer
It creates an instance attribute that hides the class one for that object only. Other accounts are unaffected.

%%% str-repr | basic | Classes
%% q
What is the difference between `__str__` and `__repr__`?
%% say
`__repr__` is for developers: unambiguous, and ideally something you could use to recreate the object. `__str__` is for users. If only `__repr__` exists, Python uses it for both, so that is the one I always write.
%% deep
- Containers show their items with `__repr__`, and so do debuggers and many log messages.
- Because it ends up in logs, a repr must never show secrets or full account numbers. Dataclasses offer `field(repr=False)`.
- In an f-string, `{x!r}` forces the repr, which is handy for spotting stray spaces.
%% code
class Card:
    def __init__(self, number, holder):
        self.number = number
        self.holder = holder
    def __repr__(self):
        return f"Card(number='****{self.number[-4:]}', holder={self.holder!r})"
    def __str__(self):
        return f"Card ending {self.number[-4:]}"

c = Card("4111111111111111", "R. Shah")
print(c)
print([c])
%% trap
Leaving a dataclass's automatic repr on an object with an API key or card number, which then appears in logs.
%% follow
How do you stop a secret being printed in Pydantic?
%% answer
Use `SecretStr`. It shows as asterisks, and you must call `get_secret_value()` to read it.

%%% context-with | basic | Resources
%% q
What does the `with` statement do?
%% say
It guarantees set-up and clean-up around a block, even if an exception is raised. Entering calls `__enter__` and leaving calls `__exit__`. I use it for files, locks, connections and database transactions.
%% deep
- Without it, an exception between open and close leaks a file handle or a pooled connection. Under load that becomes an outage.
- Libraries differ on what exit means. In `sqlite3`, `with conn` commits or rolls back but does not close the connection.
- Several managers can share one `with`, and they close in reverse order.
%% code
import sqlite3
from contextlib import closing

with closing(sqlite3.connect(":memory:")) as conn:
    conn.execute("CREATE TABLE ledger (acc TEXT, amt INT)")
    conn.execute("INSERT INTO ledger VALUES ('A', 100)")
    conn.commit()
    try:
        with conn:      # one transaction
            conn.execute("UPDATE ledger SET amt = amt - 70")
            raise RuntimeError("network lost")
    except RuntimeError as e:
        print("rolled back:", e)
    print(conn.execute("SELECT amt FROM ledger").fetchone()[0])
%% trap
Assuming `with` hides exceptions. They still propagate unless `__exit__` returns a true value.
%% follow
Why not rely on garbage collection to close files?
%% answer
The timing is not guaranteed, especially with reference cycles or outside CPython. Data may also stay unflushed.

%%% modules-main | basic | Project basics
%% q
What does `if __name__ == "__main__"` do, and what happens on import?
%% say
When a file runs directly, its `__name__` is `"__main__"`; when it is imported, it is the module's name. The check lets one file be both a script and an importable module. The first import runs the module's top-level code once and caches it in `sys.modules`.
%% deep
- It is required for multiprocessing with the spawn start method, the default on Windows and macOS, because child processes import the main module.
- Heavy work at import, such as loading a model or opening a connection, slows start-up and makes tests painful. Do it in a function.
- Circular imports usually mean two modules share something that belongs in a third.
%% code
import sys, json

print("running as:", __name__)
print("cached:", "json" in sys.modules)

import json as again
print("same module object:", again is json)

def main():
    print("doing the work")

if __name__ == "__main__":
    main()
%% trap
Thinking a second `import` runs the file again. It returns the cached module.
%% follow
How do you isolate dependencies between projects?
%% answer
One virtual environment per project and a lock file with exact versions, for example with uv or Poetry. In a regulated firm, also scan them and use an approved package mirror.

%%% sorting | basic | Collections
%% q
How does sorting work in Python, and how do you sort by several fields?
%% say
`sorted()` returns a new list and `list.sort()` sorts in place and returns None. Both take a `key` function, are stable, and run in O(n log n). For several fields I return a tuple from the key, and negate a number to reverse just that field.
%% deep
- Stable means equal items keep their original order, so you can also sort several times, least important key first.
- `operator.itemgetter` and `attrgetter` are quick, readable keys.
- For the top 10 of a million items, `heapq.nlargest` is O(n log k) and avoids sorting everything.
%% code
import heapq

trades = [("GBP", 50), ("USD", 900), ("GBP", 700), ("USD", 20)]

print(sorted(trades, key=lambda t: (t[0], -t[1])))
print(heapq.nlargest(2, trades, key=lambda t: t[1]))

result = trades.sort()
print("sort() returns", result)
%% trap
Writing `trades = trades.sort()`, which replaces your list with None.
%% follow
How do you sort when some values are None?
%% answer
Use a key such as `(x is None, x or 0)`. Comparing None with a number raises TypeError, and this puts missing values last.
