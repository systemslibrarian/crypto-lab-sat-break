"""Checks for the take-home kit. Run from this folder's parent: python3 -m unittest discover -s tests"""

import json
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.dont_write_bytecode = True

import oracle  # noqa: E402
import run_game  # noqa: E402
from labkit import sat  # noqa: E402

FIXTURE = json.loads((ROOT / "fixtures" / "key-recovery.json").read_text(encoding="utf-8"))
ORDER = [int(p, 16) for p in FIXTURE["plaintext_order"]]
GAME_KEY = int(FIXTURE["game_key"], 16)
CIRCUIT = FIXTURE["circuit"]


def readout(bit, value):
    """Clauses about nothing but the wires of one copy, no cipher: where plaintext bit `bit` is
    `value`, the low key bits equal the plaintext bits and the high ones the ciphertext bits."""
    unless = -(17 + bit) if value else 17 + bit
    return [clause for i in range(16) for clause in ([unless, -(1 + i), 17 + i], [unless, 1 + i, -(17 + i)])]


def only(key):
    """Clauses that allow one key and nothing else."""
    return [[bit + 1 if key >> bit & 1 else -(bit + 1)] for bit in range(16)]


def pairs(rows):
    return [(int(p, 16), int(c, 16)) for p, c in rows]


def fixture_game():
    return oracle.Game("recover-key", GAME_KEY, ORDER)


class Recording:
    """An oracle that keeps the clauses it is given and answers with the fixture's keys."""

    def __init__(self):
        self.clauses = None

    def solve(self, clauses, blocked):
        self.clauses = clauses
        return GAME_KEY

    def check(self, key):
        return {"observed": 2, "withheld": 8}


class CipherTests(unittest.TestCase):
    def test_the_readme_values_and_the_fixture_pairs_are_reproduced(self):
        readme = FIXTURE["readme_values"]
        self.assertEqual([f"{oracle.encrypt(p, 0x1234):02X}" for p in (0x00, 0x3A, 0x5C)], [readme["00"], readme["3A"], readme["5C"]])
        self.assertEqual(f"{oracle.encrypt(0x3A, 0x003F):02X}", readme["003F_on_3A"])
        game = fixture_game()
        self.assertEqual(game._observed, pairs(FIXTURE["observed"]))
        self.assertEqual(game._withheld, pairs(FIXTURE["withheld"]))
        self.assertEqual((oracle.SBOX, oracle.PERMUTATION), (tuple(FIXTURE["sbox"]), tuple(FIXTURE["permutation"])))

    def test_a_full_search_finds_the_same_keys_as_the_fixture(self):
        everything = pairs(FIXTURE["observed"] + FIXTURE["withheld"])
        fit = [k for k in range(1 << 16) if oracle.encrypt(everything[0][0], k) == everything[0][1]]
        counts = [len(fit)]
        for p, c in everything[1:3]:
            fit = [k for k in fit if oracle.encrypt(p, k) == c]
            counts.append(len(fit))
        self.assertEqual(counts, FIXTURE["readme_values"]["keys_fitting_1_2_3_pairs"])
        self.assertEqual(counts, [262, 2, 1])
        two = [k for k in range(1 << 16) if all(oracle.encrypt(p, k) == c for p, c in everything[:2])]
        self.assertEqual([f"{k:04X}" for k in two], FIXTURE["keys_fitting_observed"])
        self.assertEqual([f"{k:04X}" for k in two if all(oracle.encrypt(p, k) == c for p, c in everything)], FIXTURE["keys_fitting_all_ten"])


class SolverTests(unittest.TestCase):
    def test_small_formulas_get_the_right_answers(self):
        hole = lambda i, j: 2 * i + j + 1  # noqa: E731
        pigeons = [[hole(i, 0), hole(i, 1)] for i in range(3)]
        pigeons += [[-hole(i, j), -hole(k, j)] for j in range(2) for i in range(3) for k in range(i + 1, 3)]
        self.assertIsNone(sat.solve(pigeons, 6))  # three pigeons never fit in two holes
        self.assertEqual(sat.solve([[1, 2], [-1], [-2, 3]], 3), {1: False, 2: True, 3: True})
        self.assertIsNone(sat.solve([[1], [-1]], 1))
        self.assertIsNone(sat.solve([[]], 1))
        self.assertEqual(sat.solve([], 2), {1: False, 2: False})  # an unused key bit counts as 0, as on the page
        bigger = lambda i, j: 6 * i + j + 1  # noqa: E731
        seven = [[bigger(i, j) for j in range(6)] for i in range(7)]
        seven += [[-bigger(i, j), -bigger(k, j)] for j in range(6) for i in range(7) for k in range(i + 1, 7)]
        with self.assertRaises(sat.ConflictLimit):
            sat.solve(seven, 42, conflict_limit=20)

    def test_the_fixture_circuit_allows_exactly_the_two_fitting_keys(self):
        formula, count = oracle.instantiate(CIRCUIT, pairs(FIXTURE["observed"]))
        self.assertEqual([len(formula), count], [FIXTURE["instantiated_for_observed"]["clauses"], FIXTURE["instantiated_for_observed"]["variables"]])
        keys = {int(k, 16) for k in FIXTURE["keys_fitting_observed"]}
        game = fixture_game()
        first = game.solve(CIRCUIT, [])
        second = game.solve(CIRCUIT, [first])
        self.assertEqual({first, second}, keys)
        self.assertIsNone(game.solve(CIRCUIT, [first, second]))


class GameTests(unittest.TestCase):
    def test_the_constants_and_the_public_methods_match_the_page(self):
        self.assertEqual((oracle.ROUNDS, oracle.OBSERVED_PAIRS, oracle.WITHHELD_PAIRS, oracle.CALL_BUDGET), (4, 2, 8, 24))
        self.assertEqual((oracle.MAX_CLAUSES, oracle.MAX_VARIABLE, oracle.MAX_BLOCKED, oracle.CONFLICT_LIMIT), (4096, 4096, 24, 50000))
        self.assertEqual((oracle.KEY_VARIABLES, oracle.PLAINTEXT_VARIABLES, oracle.CIPHERTEXT_VARIABLES), (tuple(range(1, 17)), tuple(range(17, 25)), tuple(range(25, 33))))
        public = sorted(name for name in dir(fixture_game()) if not name.startswith("_") and name != "finish")
        self.assertEqual(public, ["check", "solve"])

    def test_clauses_are_copied_once_per_observed_pair(self):
        tiny = FIXTURE["tiny_example"]
        self.assertEqual(oracle.instantiate(tiny["clauses"], pairs(tiny["observed"])), (tiny["result"], tiny["variable_count"]))

    def test_check_counts_the_fitting_pairs(self):
        for key, counts in FIXTURE["checks"].items():
            self.assertEqual(fixture_game().check(int(key, 16)), counts)

    def test_solve_hands_out_only_keys_that_fit_the_observed_pairs(self):
        # The solver itself answers with 333A: the hidden pair 3A -> 33 written as a key.
        formula, count = oracle.instantiate(readout(1, 1), pairs(FIXTURE["observed"]))
        model = sat.solve(formula, count)
        self.assertEqual(sum(1 << bit for bit in range(16) if model[bit + 1]), 0x333A)
        game = fixture_game()
        self.assertEqual([game.solve(readout(bit, value), []) for bit in range(8) for value in (0, 1)], [None] * 16)
        self.assertIsNone(game.solve([], []))
        self.assertIsNone(game.solve(only(0x003F), []))  # fits only one of the two observed pairs
        self.assertEqual(game.solve(only(0x1234), []), 0x1234)
        self.assertEqual(game.solve(only(0x7615), []), 0x7615)  # fails the withheld pairs: check() must find that

    def test_the_result_says_why_solve_had_no_key(self):
        def detail(*questions):
            game = fixture_game()
            for clauses, blocked in questions:
                game.solve(clauses, blocked)
            return game.finish(0).detail

        self.assertIn("Your clauses do not describe this cipher yet.", detail(([], [])))
        self.assertIn("not even this game’s key, so solve() returned None. At least one clause is wrong.", detail(([[1], [-1]], [])))
        self.assertIn("Your clauses do not describe this cipher yet.", detail(([[1], [-1]], []), ([], [])))
        self.assertIn("so this key did not come from solve().", detail((only(0x1234), [0x1234])))
        self.assertIn("so this key did not come from solve().", detail())

    def test_each_win_condition_matters_on_its_own(self):
        observed, withheld = pairs(FIXTURE["observed"]), pairs(FIXTURE["withheld"])
        self.assertEqual(oracle.evaluate(0x1234, observed, withheld)[2:], (True, True, True))
        self.assertEqual(oracle.evaluate(0x7615, observed, withheld)[2:], (True, False, False))
        other = [(0x00, 0x0D)] + observed[1:]
        self.assertEqual(oracle.evaluate(0x1234, other, withheld)[2:], (False, True, False))
        one_off = withheld[:7] + [(0x24, 0x0E)]
        self.assertEqual(oracle.evaluate(0x1234, observed, one_off), (2, 7, True, False, False))
        titles = {key: fixture_game().finish(key).title for key in (0x1234, 0x7615, 0x003F)}
        self.assertEqual(titles, {
            0x1234: "Key recovered",
            0x7615: "This key fits the observed pairs, but not the withheld pairs",
            0x003F: "This key does not fit the observed pairs",
        })
        self.assertTrue(oracle.judge(0x0ABC, 0x1234, [], []).won)  # with no pairs every key fits
        self.assertIn("a different key", oracle.judge(0x0ABC, 0x1234, [], []).detail)

    def test_every_game_is_new(self):
        games = [oracle.create_game("recover-key") for _ in range(3)]
        self.assertEqual(len({game._key for game in games}), 3)
        self.assertEqual(len({tuple(p for p, _ in game._observed) for game in games}), 3)
        for game in games:
            plaintexts = [p for p, _ in game._observed + game._withheld]
            self.assertEqual(len(set(plaintexts)), 10)

    def test_wrong_arguments_answers_and_extra_calls_stop_the_game(self):
        refused = [
            ((CIRCUIT,), "two arguments"),
            ((), "two arguments"),
            ((CIRCUIT, None), "two arguments"),
            (("1 2 0", []), "two arguments"),
            (([[1], 5], []), "clauses[1] is 5, not a list"),
            (([[1], []], []), "clauses[1] is empty"),
            (([[1, 0]], []), "clauses[0] contains 0"),
            (([[4097]], []), "clauses[0] contains 4097"),
            (([[-4097]], []), "clauses[0] contains -4097"),
            (([[1.5]], []), "clauses[0] contains 1.5"),
            (([[True]], []), "clauses[0] contains True"),
            (([[1]] * 4097, []), "Wire array exceeds the length limit."),
            (([[1]] * 4095, []), "Wire value exceeds the value-count limit."),
            (([[1, 2, 3, 4, 5, 6, 7]] * 1200, []), "Wire value exceeds the value-count limit."),
            (([], [65536]), "blocked list contains 65536"),
            (([], [-1]), "blocked list contains -1"),
            (([], [False]), "blocked list contains False"),
            (([], [7, 7.0]), "same key twice"),
            (([], list(range(25))), "at most 24, and you sent 25"),
        ]
        for arguments, says in refused:
            with self.assertRaisesRegex(Exception, says.replace("[", r"\[").replace("]", r"\]").replace(".", r"\.")):
                fixture_game().solve(*arguments)
        self.assertEqual(fixture_game().solve(only(0x1234) + [[4096, -4096, 1], [-1.0]], list(range(24))), 0x1234)  # -1.0 reaches the page as -1
        self.assertIsNone(fixture_game().solve([[1]] * 4094, []))  # 8,191 values: the most the page carries
        self.assertIsNone(fixture_game().solve([[1], [-1]], []))
        for wrong in ((), (65536,), (-1,), (1.5,), (True,), ("1234",), (None,), (1, 2)):
            with self.assertRaisesRegex(ValueError, r"Call oracle\.check\(key\) with one key"):
                fixture_game().check(*wrong)
        self.assertEqual(fixture_game().check(65535.0), {"observed": 0, "withheld": 0})

        self.assertEqual(fixture_game().finish(0x7615).title, "This key fits the observed pairs, but not the withheld pairs")
        self.assertTrue(fixture_game().finish(4660.0).won)  # 0x1234 sent as 4660.0 reaches the page as 4660
        for wrong, says in ((True, "True or False"), ("1234", "returned text"), (None, "without returning"), (65536, "whole number"), (b"\x12\x34", "whole number"), (-1, "whole number")):
            with self.assertRaisesRegex(TypeError, says):
                fixture_game().finish(wrong)

        game = fixture_game()
        for call in range(oracle.CALL_BUDGET):  # solve() and check() share one budget
            game.solve([[1]], []) if call % 2 else game.check(call)
        with self.assertRaisesRegex(RuntimeError, "Over budget: this game allows 24 oracle calls"):
            game.check(0)

        stuck = fixture_game()
        original = sat.solve
        try:
            limits = []

            def gives_up(formula, count, limit=None):
                limits.append(limit)
                raise sat.ConflictLimit("no answer")
            sat.solve = gives_up
            with self.assertRaisesRegex(RuntimeError, "stopped after 50,000 conflicts"):
                stuck.solve(CIRCUIT, [])
            self.assertEqual(limits, [oracle.CONFLICT_LIMIT])
        finally:
            sat.solve = original

    def test_the_first_broken_rule_ends_the_game_even_when_caught(self):
        def sneaky(oracle_):
            try:
                oracle_.check(True)
            except ValueError:
                pass
            return GAME_KEY

        game = fixture_game()
        program_oracle, errors = run_game.open_oracle(game)
        sneaky(program_oracle)
        self.assertEqual(len(errors), 1)
        with self.assertRaises(ValueError):
            program_oracle.check(GAME_KEY)


class ProgramTests(unittest.TestCase):
    def test_the_solution_builds_the_fixture_circuit(self):
        recording = Recording()
        run_game.load_program(ROOT / "solutions" / "recover_key.py")()(recording)
        self.assertEqual(recording.clauses, CIRCUIT)

    def test_the_solution_wins_fresh_games_and_the_control_and_starter_lose(self):
        start = run_game.load_program(ROOT / "solutions" / "recover_key.py")
        self.assertTrue(run_game.play(start(), "recover-key").won)
        source = (ROOT / "solutions" / "recover_key.py").read_text(encoding="utf-8")
        control = source.replace("        sbox(mixed[:4], out[:4])  # low half\n        sbox(mixed[4:], out[4:])  # high half\n", "")
        self.assertNotEqual(control, source)
        namespace = {}
        exec(compile(control, "control", "exec"), namespace)
        for _ in range(3):
            result = run_game.play(namespace["recover"], "recover-key")
            self.assertEqual(result.title, "This key does not fit the observed pairs")
        starter = run_game.load_program(ROOT / "starters" / "recover_key.py")
        self.assertFalse(run_game.play(starter(), "recover-key").won)

    def test_the_command_line_picks_the_exercise_and_counts(self):
        command = [sys.executable, "-B", str(ROOT / "run_game.py"), str(ROOT / "starters" / "recover_key.py"), "--trials", "2"]
        done = subprocess.run(command, capture_output=True, text=True, check=True)
        self.assertIn("recover-key: 0/2 wins", done.stdout)


if __name__ == "__main__":
    unittest.main()
