# SAT Break Python kit

This kit plays the same game as the
[Challenge on the page](https://systemslibrarian.github.io/crypto-lab-sat-break/#challenge),
on your own computer. You need Python 3.10 or newer. There is nothing to install.

## Start here

1. Open `starters/recover_key.py` and read it. It already has the S-box, the bit order, the
   variable numbers and a helper that writes the four clauses of one XOR gate.
2. Run it. It sends no clauses, so `solve()` returns `None`, and the program wins no games.

   ```sh
   python3 run_game.py starters/recover_key.py
   ```

3. Change the program until it wins.

On Windows, type `py` instead of `python3`.

## The cipher

The lab's toy cipher has an 8-bit block and a 16-bit master key and runs 4 rounds:

- each round XORs a round key, puts both 4-bit halves through the S-box
  `E 4 D 1 2 F B 8 3 A 6 C 5 9 0 7` and then moves the bits: bit i goes to bit
  `[7, 3, 6, 2, 5, 1, 4, 0][i]`;
- the last round does not move the bits, and one more round key is XORed at the end;
- round key r is the low byte of the master key rotated left by 4 × r bits. The rounds use
  r = 0 to 3, and the end uses r = 4.

Bit 0 is always the lowest bit.

## The game

| Your program receives | It must return |
| --- | --- |
| `oracle.solve(clauses, blocked)` and `oracle.check(key)` | the master key as one `int` from 0 to 65535, such as `0x1234` |

Every game picks a new master key and ten different plaintexts. Two plaintext/ciphertext pairs
are observed and eight are withheld. Your program never sees any of them. A key fits a pair when
it encrypts the pair's plaintext to the pair's ciphertext.

- `oracle.solve(clauses, blocked)` takes your clauses (a list of lists of whole numbers: 5 means
  "variable 5 is true", -5 means "variable 5 is false") and a list of keys to leave out (use
  `[]` for none). The game copies your clauses once for each observed pair: variables 1 to 16
  (the master-key bits) are shared, every other variable gets new numbers in each copy, and the
  pair's plaintext and ciphertext bits are added. Then the solver looks for a key that makes all
  clauses true.
- `solve()` returns a key that fits both observed pairs, or `None`. `None` means that no other
  key makes your clauses true, or that the key the solver found does not fit the observed pairs.
  After the game, `run_game.py` prints which of the two it was. The game tests the key for this
  reason: without the test, a program could write clauses that copy the hidden bits into the key
  variables, read them from the answer, and then try all keys itself.
- Variables: 1 to 16 are master-key bits 0 to 15, 17 to 24 plaintext bits 0 to 7, 25 to 32
  ciphertext bits 0 to 7. Variables 33 to 4096 are yours.
- `oracle.check(key)` returns `{"observed": a, "withheld": b}`: how many of the 2 observed and
  the 8 withheld plaintexts this key encrypts correctly.

You win a game when your key encrypts all ten plaintexts correctly: both observed pairs and
all 8 withheld pairs. `solve()` and `check()` together may be called 24 times per game. One
call to `solve()` may carry at most 8,192 numbers and lists in all (a clause with 5 numbers
counts as 6) and 24 blocked keys. The solver gives up after 50,000 conflicts (a conflict is
a dead end in its search), and that ends the game as an error. So does any other broken rule.

How many wrong keys fit? If this cipher behaved like a random one, you would expect about 256 for
one pair, about 1 for two pairs and about 0.004 for three. Counted over 1,500,000 random games,
this toy cipher leaves on average 256, 1.07 and 0.008. So a key that fits both observed pairs can
still be wrong.

`run_game.py` prints what happened in each game, then your success rate with a 95% interval.
Add `--trials 20` to play more games.

As on the page, your program runs in its own Python process and gets only the methods of the oracle.
The secret values stay in the other process. Your program may use 4 seconds for each game. An error, a
broken rule or more time than that ends the whole run, and the stopped game is not a win and not a loss.

## What is in the kit

- `starters/`: the program for you to finish.
- `solutions/`: one worked answer. Try it yourself first.
- `oracle.py`: the cipher and the rules of the game.
- `labkit/separate_process.py`: runs your program in its own process.
- `labkit/sat.py`: a small SAT solver. The page asks the lab's CaDiCaL solver instead, which is
  much faster. One game here can take a few seconds. When several keys make your clauses true, the
  two solvers may choose different ones. So if a few clauses are missing or wrong, `solve()` can
  return a key here and `None` on the page, or the other way round.
- `run_game.py`: plays the games and counts the wins.
- `labkit/helpers.py`: small byte helpers that the page also offers. You do not need them here.
- `tests/` and `fixtures/`: checks for the kit itself. Run them with
  `python3 -m unittest discover -s tests`.

This cipher is a teaching toy with a 16-bit key. With visible pairs, trying all 65,536 keys
would be the easier way to find it. That is why this game hides the pairs. The result says nothing
about attacking AES or another real cipher.
