"""The SAT Break game: find the toy cipher's key with your own clauses and a SAT solver.

Every game picks a new 16-bit master key and ten different plaintexts. Two of the
plaintext/ciphertext pairs are observed: the solver uses them. The other eight are withheld:
only check() uses them. Your program never sees a plaintext, a ciphertext or the key.

solve() hands out only a key that encrypts both observed plaintexts correctly. Without this
rule, clauses such as "key bit 0 equals plaintext bit 0" would copy the hidden pairs into the
key, and a plain search over all 65,536 keys would win without any clause about the cipher.

This file is a separate Python version of the game on the page. The page asks the lab's
CaDiCaL solver; this kit asks the small solver in labkit/sat.py, which answers the same
question more slowly. It uses only the Python standard library.
"""

import math
import secrets
from collections import namedtuple

from labkit import sat

EXERCISES = ("recover-key",)
ROUNDS = 4
OBSERVED_PAIRS = 2
WITHHELD_PAIRS = 8
CALL_BUDGET = 24  # solve() and check() together, per game
MAX_CLAUSES = 4096
MAX_VARIABLE = 4096
MAX_BLOCKED = 24
CONFLICT_LIMIT = 50_000
KEY_VARIABLES = tuple(range(1, 17))  # master-key bit i is variable i + 1
PLAINTEXT_VARIABLES = tuple(range(17, 25))  # plaintext bit i
CIPHERTEXT_VARIABLES = tuple(range(25, 33))  # ciphertext bit i
FIRST_FREE_VARIABLE = 33

# The lab's toy SPN: 8-bit block, 16-bit master key, Heys's 4-bit S-box on both halves,
# then a bit permutation (bit i moves to bit PERMUTATION[i]), and no permutation in the last round.
SBOX = (0xE, 0x4, 0xD, 0x1, 0x2, 0xF, 0xB, 0x8, 0x3, 0xA, 0x6, 0xC, 0x5, 0x9, 0x0, 0x7)
PERMUTATION = (7, 3, 6, 2, 5, 1, 4, 0)

Result = namedtuple("Result", "won title detail")
Evaluation = namedtuple("Evaluation", "observed_correct withheld_correct fits_observed fits_withheld won")

# The page checks every value that travels between your program and the game with these limits.
WIRE_LIMITS = {"depth": 8, "nodes": 8192, "bytes": 65536, "array": 4096, "text": 16384, "binary": 16384, "record": 128}


def round_key(master, r):
    """Round key K_r: the low byte of the master key rotated left by 4 * r bits."""
    shift = 4 * r % 16
    return (((master << shift) | (master >> (16 - shift))) & 0xFFFF) & 0xFF


def substitute(byte):
    return (SBOX[byte >> 4] << 4) | SBOX[byte & 0xF]


def permute(byte):
    out = 0
    for bit in range(8):
        if byte >> bit & 1:
            out |= 1 << PERMUTATION[bit]
    return out


def encrypt(plaintext, master, rounds=ROUNDS):
    state = plaintext
    for r in range(rounds):
        state = substitute(state ^ round_key(master, r))
        if r < rounds - 1:
            state = permute(state)
    return state ^ round_key(master, rounds)


def evaluate(key, observed, withheld):
    """Judge one key on both lists of (plaintext, ciphertext) pairs, each condition on its own."""
    observed_correct = sum(encrypt(p, key) == c for p, c in observed)
    withheld_correct = sum(encrypt(p, key) == c for p, c in withheld)
    fits_observed = observed_correct == len(observed)
    fits_withheld = withheld_correct == len(withheld)
    return Evaluation(observed_correct, withheld_correct, fits_observed, fits_withheld, fits_observed and fits_withheld)


def explain_clauses(kept_back, contradiction):
    """Why a returned key fails the observed pairs, as far as the calls to solve() show it."""
    if kept_back > 0:
        return "The solver found a key that makes your clauses true, but it does not fit the observed pairs, so solve() returned None. Your clauses do not describe this cipher yet. Compare them with the cipher, round by round."
    if contradiction:
        return "No key makes your clauses true for both observed pairs, not even this game’s key, so solve() returned None. At least one clause is wrong. Compare your clauses with the cipher, round by round."
    return "Every key that solve() returns fits both observed pairs, so this key did not come from solve()."


def judge(key, game_key, observed, withheld, kept_back=0, contradiction=False):
    """Check one answer and name the first condition that failed, in the page's words.

    `kept_back` counts the keys that solve() did not hand out, and `contradiction` says that no
    key made the clauses true in a call with no key left out.
    """
    result = evaluate(key, observed, withheld)
    named = f"Key {key:04X}"
    if result.won:
        if key == game_key:
            return Result(True, "Key recovered", f"{named} encrypts both observed plaintexts and all {WITHHELD_PAIRS} withheld plaintexts correctly. It is this game’s key.")
        return Result(True, "Key recovered", f"{named} encrypts both observed plaintexts and all {WITHHELD_PAIRS} withheld plaintexts correctly. This game’s key was {game_key:04X}: a different key that gives the same ciphertexts on these ten plaintexts.")
    if not result.fits_observed:
        return Result(False, "This key does not fit the observed pairs", f"{named} encrypts {result.observed_correct} of the {OBSERVED_PAIRS} observed plaintexts correctly. {explain_clauses(kept_back, contradiction)} This game’s key was {game_key:04X}.")
    return Result(False, "This key fits the observed pairs, but not the withheld pairs", f"{named} encrypts both observed plaintexts correctly, but only {result.withheld_correct} of the {WITHHELD_PAIRS} withheld plaintexts. Two pairs leave about one wrong key on average, so the first key that fits can be the wrong one. This game’s key was {game_key:04X}.")


def instantiate(clauses, observed):
    """One copy of the clauses per observed pair, as the page builds it.

    Key variables 1..16 are shared by every copy; every other variable gets its own number in
    each copy. Each copy also gets one-literal clauses for its pair's plaintext and ciphertext bits.
    """
    top = max([CIPHERTEXT_VARIABLES[-1]] + [abs(literal) for clause in clauses for literal in clause])
    width = top - len(KEY_VARIABLES)
    out = []
    for copy, (plaintext, ciphertext) in enumerate(observed):
        def rename(literal, shift=copy * width):
            if abs(literal) <= len(KEY_VARIABLES):
                return literal
            return literal + shift if literal > 0 else literal - shift
        out.extend([rename(literal) for literal in clause] for clause in clauses)
        for bit in range(8):
            out.append([rename(PLAINTEXT_VARIABLES[bit] if plaintext >> bit & 1 else -PLAINTEXT_VARIABLES[bit])])
            out.append([rename(CIPHERTEXT_VARIABLES[bit] if ciphertext >> bit & 1 else -CIPHERTEXT_VARIABLES[bit])])
    return out, len(KEY_VARIABLES) + len(observed) * width


def blocking_clause(key):
    """The clause "the key is not this one": at least one key bit differs."""
    return [-(bit + 1) if key >> bit & 1 else bit + 1 for bit in range(16)]


def _whole(value):
    """The page reads numbers from JSON, so 7 and 7.0 are the same whole number there."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float) and math.isfinite(value) and value.is_integer():
        return int(value)
    return None


def _describe(value):
    if value is None:
        return "None"
    if isinstance(value, bool):
        return str(value)
    if isinstance(value, str):
        return "text"
    if isinstance(value, (list, tuple)):
        return "a list"
    if isinstance(value, (bytes, bytearray)):
        return "bytes"
    if isinstance(value, dict):
        return "a dictionary"
    whole = _whole(value)
    return str(whole) if whole is not None else repr(value)


def _is_key(value):
    whole = _whole(value)
    return whole is not None and 0 <= whole <= 0xFFFF


def check_wire(value):
    """Refuse a value that the page could not carry, with the page's own messages."""
    state = {"nodes": 0, "bytes": 0}

    def charge(amount):
        state["bytes"] += amount
        if state["bytes"] > WIRE_LIMITS["bytes"]:
            raise ValueError("Wire value exceeds the total size limit.")

    def visit(item, depth):
        if depth > WIRE_LIMITS["depth"]:
            raise ValueError("Wire value exceeds the nesting limit.")
        state["nodes"] += 1
        if state["nodes"] > WIRE_LIMITS["nodes"]:
            raise ValueError("Wire value exceeds the value-count limit.")
        if item is None or isinstance(item, bool):
            charge(1)
        elif isinstance(item, (int, float)):
            charge(8)
        elif isinstance(item, str):
            if len(item) > WIRE_LIMITS["text"]:
                raise ValueError("Wire string exceeds the length limit.")
            charge(2 * len(item))
        elif isinstance(item, bytes):
            if len(item) > WIRE_LIMITS["binary"]:
                raise ValueError("Wire byte array exceeds the length limit.")
            charge(len(item))
        elif isinstance(item, (list, tuple)):
            if len(item) > WIRE_LIMITS["array"]:
                raise ValueError("Wire array exceeds the length limit.")
            charge(8)
            for part in item:
                visit(part, depth + 1)
        elif isinstance(item, dict):
            if len(item) > WIRE_LIMITS["record"]:
                raise ValueError("Wire record exceeds the property-count limit.")
            charge(8)
            for name, part in item.items():
                charge(2 * len(name))
                visit(part, depth + 1)

    visit(value, 0)


SOLVE_USAGE = "Call oracle.solve(clauses, blocked) with two arguments: your list of clauses and a list of keys to leave out (use [] for none)."


def read_solve_arguments(argument):
    """The checks of the page, in the page's order. `argument` is what the page receives."""
    if not isinstance(argument, (list, tuple)) or len(argument) != 2 or not isinstance(argument[0], (list, tuple)) or not isinstance(argument[1], (list, tuple)):
        raise ValueError(SOLVE_USAGE)
    clauses, blocked = argument
    if len(clauses) > MAX_CLAUSES:
        raise ValueError(f"Too many clauses: oracle.solve accepts at most {MAX_CLAUSES} clauses, and you sent {len(clauses)}.")
    plain = []
    for index, clause in enumerate(clauses):
        if not isinstance(clause, (list, tuple)):
            raise ValueError(f"clauses[{index}] is {_describe(clause)}, not a list. Each clause is a list of literals such as [1, -17, 33]. {SOLVE_USAGE}")
        if not clause:
            raise ValueError(f"clauses[{index}] is empty. A clause needs at least one literal.")
        literals = []
        for literal in clause:
            whole = _whole(literal)
            if whole is None or whole == 0 or abs(whole) > MAX_VARIABLE:
                raise ValueError(f"clauses[{index}] contains {_describe(literal)}. A literal is a whole number from -{MAX_VARIABLE} to {MAX_VARIABLE} other than 0: 5 means variable 5 is true, -5 means it is false.")
            literals.append(whole)
        plain.append(literals)
    if len(blocked) > MAX_BLOCKED:
        raise ValueError(f"Too many blocked keys: oracle.solve accepts at most {MAX_BLOCKED}, and you sent {len(blocked)}.")
    for key in blocked:
        if not _is_key(key):
            raise ValueError(f"The blocked list contains {_describe(key)}. Each blocked key is a whole number from 0 to 65535.")
    keys = [_whole(key) for key in blocked]
    if len(set(keys)) != len(keys):
        raise ValueError("The blocked list names the same key twice.")
    return plain, keys


def read_key(answer):
    if _is_key(answer):
        return _whole(answer)
    if answer is None:
        raise TypeError("recover(oracle) finished without returning anything. End it with return key.")
    if isinstance(answer, bool):
        raise TypeError("recover(oracle) returned True or False. Return the master key as a whole number from 0 to 65535, for example 0x1234.")
    if isinstance(answer, str):
        raise TypeError('recover(oracle) returned text. Return the master key as a whole number from 0 to 65535: int("1234", 16) turns the hex text 1234 into one.')
    raise TypeError(f"recover(oracle) must return the master key as a whole number from 0 to 65535 (an int such as 0x1234), but it returned {_describe(answer)}.")


def new_secret():
    """A new master key and ten different plaintexts, from the operating system's random source."""
    key = secrets.randbelow(1 << 16)
    plaintexts = secrets.SystemRandom().sample(range(256), OBSERVED_PAIRS + WITHHELD_PAIRS)
    return key, plaintexts


class Game:
    """One fresh game. Your program receives its public methods as `oracle`."""

    def __init__(self, exercise, key=None, plaintexts=None):
        if exercise not in EXERCISES:
            raise ValueError(f"choose one of: {', '.join(EXERCISES)}")
        if key is None:
            key, plaintexts = new_secret()
        pairs = [(p, encrypt(p, key)) for p in plaintexts]
        self._key = key
        self._observed = pairs[:OBSERVED_PAIRS]
        self._withheld = pairs[OBSERVED_PAIRS:OBSERVED_PAIRS + WITHHELD_PAIRS]
        self._calls = 0
        self._kept_back = 0
        self._contradiction = False

    def _spend(self, name):
        self._calls += 1
        if self._calls > CALL_BUDGET:
            raise RuntimeError(f"Over budget: this game allows {CALL_BUDGET} oracle calls, and your program made call number {self._calls} (oracle.{name}). The game ends as an error, never a win.")

    def solve(self, *arguments):
        """Ask the solver for a key that makes your clauses true and fits both observed pairs, or None."""
        argument = arguments[0] if len(arguments) == 1 else list(arguments)
        check_wire(argument)
        self._spend("solve")
        clauses, blocked = read_solve_arguments(argument)
        formula, variable_count = instantiate(clauses, self._observed)
        formula.extend(blocking_clause(key) for key in blocked)
        try:
            model = sat.solve(formula, variable_count, CONFLICT_LIMIT)
        except sat.ConflictLimit:
            raise RuntimeError(f"The solver stopped after {CONFLICT_LIMIT:,} conflicts without an answer. Clauses that follow the cipher gate by gate are solved far sooner.") from None
        if model is None:
            if not blocked:
                self._contradiction = True
            return None
        key = sum(1 << bit for bit in range(16) if model[bit + 1])
        if not evaluate(key, self._observed, self._withheld).fits_observed:
            self._kept_back += 1
            return None
        return key

    def check(self, *arguments):
        """How many of the 2 observed and the 8 withheld plaintexts this key encrypts correctly."""
        argument = arguments[0] if len(arguments) == 1 else list(arguments)
        check_wire(argument)
        self._spend("check")
        if not _is_key(argument):
            raise ValueError(f"Call oracle.check(key) with one key, a whole number from 0 to 65535. It received {_describe(argument)}.")
        result = evaluate(_whole(argument), self._observed, self._withheld)
        return {"observed": result.observed_correct, "withheld": result.withheld_correct}

    def finish(self, answer):
        return judge(read_key(answer), self._key, self._observed, self._withheld, self._kept_back, self._contradiction)


def create_game(exercise):
    return Game(exercise)
