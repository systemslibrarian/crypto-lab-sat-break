# SAT Break

## What It Is

SAT Break is a browser lab for encoding an 8-bit, 16-bit-key teaching SPN as Boolean clauses and asking the real CaDiCaL CDCL solver for consistent master keys. The target reuses the Heys S-box and the fleet's four-round cipher from Biham Lens and Return Path, with Return Path's one-to-six-round extension. It is **not production cryptography**: the entire 65,536-key space can be scanned directly.

A satisfying assignment fits the observed plaintext/ciphertext pairs. It does not by itself establish that the key is unique, that it passes withheld checks, or that its bits equal the original key.

In the **Challenge** at the end of the page, students write those clauses themselves in Python, give them to the same CaDiCaL solver, and use withheld pairs to decide whether the solver's key is the right one. The page measures how often their program recovers the key over fresh random games.

## Exhibits

1. **Meet the cipher.** Follow the short challenge and round-structure map, then choose a fixed four-round fixture, a one-round equivalent-key fixture, or a fresh random experiment. Inspect the public pairs and a separate visible-key round trace. Add up to eight distinct observations.
2. **Inspect the circuit.** Select an actual XOR, S-box, or final key-mixing gate. Change proposed bit values to see the gate's expected result and which clauses become false. Export the base public formula as DIMACS.
3. **Solve.** Find one key, find another, check a supplied key, or enumerate in batches of up to 512. The real WASM solver runs in a worker and the UI distinguishes SAT, UNSAT, incomplete, load failure, timeout, and cancellation.
4. **Verify.** Re-encrypt observed and withheld pairs directly, compare all 256 plaintexts for functional equivalence, reveal original key bits only when requested, and compare a completed SAT key set with an independent exhaustive scan.
5. **Measure.** Explicitly run five fresh measured repetitions after a warmup for either first match or complete candidate set, with identical public observations for SAT and exhaustive search. Inspect measured load, clause, solve, model, verification, and scan stages separately from the trial totals.
6. **Challenge.** Write the clauses for the four-round cipher in Python, ask the lab's solver for a key that fits two hidden observed pairs, check it on eight withheld pairs, and measure the success rate over fresh games. A take-home Python kit plays the same game.

The four-round fixture uses original key `1234`: `00 → 0C` admits 262 keys, adding `3A → 33` leaves `1234` and `7615`, and adding `5C → C7` leaves `1234`. Supplied candidate `003F` fits the first pair but encrypts `3A` to `26`, which fails the withheld `33`. In the one-round fixture, `1034` and `1234` have different bits but identical outputs for all 256 plaintexts. The visible limitation remains: every encryption check can pass without identifying the original master-key bits.

## Challenge: recover the key with your own clauses

The Challenge panel (`src/student-challenge.ts`, game in `src/challenge/key-recovery.ts`) runs the student's Python in the page with Pyodide.

- **What the program receives.** An `oracle` with two methods and nothing else. `oracle.solve(clauses, blocked)` takes clauses as lists of signed variable numbers (variables 1–16 are the master-key bits, 17–24 the plaintext bits, 25–32 the ciphertext bits, 33–4096 free) and a list of keys to leave out. The game copies the clauses once per observed pair, shares the key variables, adds that pair's plaintext and ciphertext bits as one-literal clauses, and sends the formula to the lab's own CaDiCaL worker (`src/workers/solve.ts`, conflict limit 50,000). It returns a key that fits both observed pairs, or `None`. `oracle.check(key)` returns how many of the 2 observed and 8 withheld plaintexts the key encrypts correctly. The program never sees a plaintext, a ciphertext or the key.
- **What it returns.** `def recover(oracle) -> int`: the master key as a whole number from 0 to 65535.
- **How a game is won.** Every game draws a new key and ten distinct plaintexts with the lab's `randomExperiment()` and `publicEvidence()`. The returned key must encrypt both observed plaintexts and all 8 withheld plaintexts correctly, judged by the lab's `checkPairs()`. `solve()` and `check()` together may be called 24 times; a wrong argument, a 25th call, a wrong return type or a solver that gives up is an error, never a win.
- **Why the pairs are hidden.** With visible pairs, a plain search over all 65,536 keys finds this toy key in well under a second, so the game would not need clauses at all.
- **Why `solve()` tests the solver's key.** Clauses such as "key bit 0 equals plaintext bit 0" would copy the hidden pairs into the key variables. A program could then read both pairs from the answers and search all keys itself, without any clause about the cipher. So the game encrypts the observed plaintexts with the solver's key and returns the key only when both ciphertexts are right. Otherwise the program gets the same `None` as for clauses that no key makes true, and the student reads the reason in the result after the game.
- **Predicted results.** If the cipher behaved like a random one, 65,535 / 256 ≈ 256 wrong keys would fit one pair, 65,535 / (256 × 255) ≈ 1.0 two pairs and about 0.004 three pairs. An independent count over 1,500,000 random games gives 256.3, 1.07 and 0.008 for this toy cipher. The worked program (clauses gate by gate, then solve, check, leave out, at most 12 attempts) wins every game unless 12 or more wrong keys fit both observed pairs, which happened in 2 of those 1,500,000 games. The starter and the control (the worked program without its S-box clauses) win at most about 2 games in 65,536. A program that returns the first key from `solve()` without calling `check()` would win 1 − 1/e ≈ 63% of games if the cipher behaved like a random one and the solver chose evenly among the fitting keys. With this cipher and CaDiCaL it won 1,043 of 1,747 test games (60%).
- **Python kit.** `python/` (downloaded from the panel as `sat-break-python-kit.zip`) plays the same game with `python3 run_game.py starters/recover_key.py`, on Python 3.10 or newer with no packages. Its solver `labkit/sat.py` is a small CDCL solver written for this game; it is slower than CaDiCaL and may choose a different key when several make the clauses true. So with clauses that are not exact, `solve()` can return a key in the kit and `None` on the page, or the other way round. `python/fixtures/key-recovery.json` holds values from an independent script and the PicoSAT solver, reproduced by both the Vitest and the kit tests.

## When to Use It

Use this lab to study bit-level constraint encoding, model verification, evidence growth, key enumeration, and the difference between function recovery and key identity. Do **not** use its timings or toy cipher to make a claim about attacking AES or about SAT generally outperforming exhaustive search.

## Live Demo

The deployed lab is [SAT Break](https://systemslibrarian.github.io/crypto-lab-sat-break/). The GitHub Actions gate builds, tests, and publishes it to GitHub Pages.

## What Can Go Wrong

- A SAT model can fit the observed pairs and fail a withheld pair. That is insufficient evidence, not a solver defect.
- Passing sampled withheld checks is weaker than comparing all 256 plaintexts.
- A different one-round master key can implement the exact same function. Even a complete codebook match does not prove original bits.
- Reaching a cap, Stop, UNKNOWN, or timeout does not prove all keys have been found. Only a blocking query returning UNSAT or an explicitly identified exhaustive scan can establish completeness.
- A candidate that fails a direct observed-pair check signals an internal encoding, solver, or decoding problem; the page suppresses recovery claims in that state.

## Real-World Usage

SAT encodings are used to analyze precisely specified constraints, including cryptographic problems. This lab shows the mechanics on a deliberately exhaustive teaching target. Its plain CNF build does not include native XOR constraints or Gaussian elimination, and it makes no performance prediction for larger ciphers. See the [CaDiCaL project](https://github.com/arminbiere/cadical) and [solver provenance](docs/solver-build.md).

## How to Run Locally

Use Node 22 or newer:

```sh
npm ci
npm run dev
```

The pinned WASM artifacts are checked in. To reproduce them with Emscripten, run `bash solver/build.sh`; see [solver provenance](docs/solver-build.md). For a production build, run `npm run build` then `npm run preview -- --port 4216 --strictPort` and visit `/crypto-lab-sat-break/` under the preview origin.

## Build & Verify

`npm test` runs the 16 Python kit tests and then the cipher and CNF unit suite (76 Vitest tests, 11 of them for the Challenge game), including all 16 fixed four-round known-answer vectors, a separately written compatibility reference, gate truth tables, count formulas, and public-query isolation. `npm run test:claims` drives the real WASM adapter through the built page and runs the 16 Challenge browser tests in `e2e/challenge.spec.ts`. `npm run test:a11y` runs axe and painted contrast checks at desktop and phone width through the actual teaching states, including a finished and a failed Challenge run. The deploy workflow blocks publication until all three suites and the build pass. `npm run test:challenge-mutations` applies 55 deliberate mistakes to the Challenge game and requires the named test to fail for each; the result is in `mutation-evidence-challenge.json`. The exact executed counts belong in the completion report, not a hard-coded promise here.

The source cipher files were copied with attribution from Return Path repository revision `544d941c94ee6dd394e34adf9bfc9eb7ab78748e`. Its `spn.ts` has Git blob `d3687258f9a5cf115425c16935bcbf697e0e3d54`. The catalog standard was read at revision `57e0d1dd3587762eb3f64444e81813aca1718fa4`. The overlap check found no SAT/CNF solver entry in the current local catalog and no such implementation in the plausible sibling sources inspected; this is a bounded check, not a claim that every lab was searched.

## Performance

Measurements are local to the selected browser, fixture, rounds, pair count, and task. The lab displays sample count and spread, including worker startup and direct SAT candidate verification in trial totals. CNF encoding is timed once when evidence changes and shown separately because it is excluded from trial totals. Stage medians are measured separately and need not add to the total median. Additional observations shrink the mathematical candidate set for a fixed experiment but do not guarantee faster solve time. No speedup ratio is shown when timing is below resolution.

## Further reading

<!-- BEGIN GENERATED FURTHER READING -->

The research papers and specifications behind this lab: where each construction comes from, the attacks and analyses that test it, and the standards it follows. Each note says what that source adds to this lab.

- **Origin of logical cryptanalysis.** Fabio Massacci, Laura Marraro. Logical Cryptanalysis as a SAT Problem. Journal of Automated Reasoning 24(1–2), pp. 165–203, 2000. [doi:10.1023/A:1006326723002](https://doi.org/10.1023/A:1006326723002). The paper that named the approach this lab takes: a cipher, here the Data Encryption Standard, is encoded as a SAT problem for SAT solvers to solve. Exhibits 02 and 03 and the Challenge do the same with the toy cipher.
- **SAT solvers on a real block cipher.** Nicolas T. Courtois, Gregory V. Bard. Algebraic Cryptanalysis of the Data Encryption Standard. Cryptography and Coding 2007, LNCS, pp. 152–169, 2007. [doi:10.1007/978-3-540-77272-9_10](https://doi.org/10.1007/978-3-540-77272-9_10). Reduced-round DES written as equations and attacked with algebraic tools, SAT solvers among them; one of the attacks needs a single known plaintext. An open copy is ePrint 2006/402.
- **Key recovery from two known plaintexts.** Marek Bielik, Martin Jureček, Olha Jurečková, Róbert Lórencz. Yet Another Algebraic Cryptanalysis of Small Scale Variants of AES. Proceedings of the 19th International Conference on Security and Cryptography, pp. 415–427, 2022. [doi:10.5220/0011327900003283](https://doi.org/10.5220/0011327900003283). Small-scale variants of AES are written as equations in the key bits alone. One attack recovers the key of one round of AES-128 from two known plaintexts and their ciphertexts, and the paper compares Gröbner bases with a SAT solver. The Challenge also gives the solver two observed pairs.
- **How many pairs identify a key.** Claude E. Shannon. Communication Theory of Secrecy Systems. Bell System Technical Journal 28(4), pp. 656–715, 1949. [doi:10.1002/j.1538-7305.1949.tb00928.x](https://doi.org/10.1002/j.1538-7305.1949.tb00928.x). The paper that founded the mathematical theory of secrecy systems. Its random-cipher model and unicity distance ask how much material an attacker needs before only one key fits; the lab’s four-round example counts the same thing with known pairs: 262 keys fit one pair, 2 fit two and 1 fits three.
- **Source of the S-box.** Howard M. Heys. A Tutorial on Linear and Differential Cryptanalysis. Cryptologia 26(3), pp. 189–221, 2002. [doi:10.1080/0161-110291890885](https://doi.org/10.1080/0161-110291890885). The tutorial’s cipher has a 16-bit block. This lab takes its 4-bit S-box and applies it to both halves of an 8-bit block.
- **XOR reasoning inside the solver.** Mate Soos, Karsten Nohl, Claude Castelluccia. Extending SAT Solvers to Cryptographic Problems. Theory and Applications of Satisfiability Testing – SAT 2009, LNCS 5584, pp. 244–257, 2009. [doi:10.1007/978-3-642-02777-2_24](https://doi.org/10.1007/978-3-642-02777-2_24). Cipher formulas hold many XOR constraints, which plain CNF spells out clause by clause; this paper handles them inside the solver with Gaussian elimination. This lab’s build leaves that out, so each two-input XOR gate costs four clauses (Exhibit 02).
- **Solvers built for cryptanalysis.** Saeed Nejati, Vijay Ganesh. CDCL(Crypto) SAT Solvers for Cryptanalysis. arXiv:2005.13415, 2020. [doi:10.48550/arXiv.2005.13415](https://doi.org/10.48550/arXiv.2005.13415). A different approach from this lab’s general solver: the code of the SAT solver itself is extended with knowledge about the cryptographic function under attack. The examples in the paper are hash functions.
- **The solver in this lab.** Armin Biere, Tobias Faller, Katalin Fazekas, Mathias Fleury, Nils Froleyks, Florian Pollitt. CaDiCaL 2.0. Computer Aided Verification (CAV 2024), LNCS 14681, pp. 133–152, 2024. [doi:10.1007/978-3-031-65627-9_7](https://doi.org/10.1007/978-3-031-65627-9_7). The tool paper that the CaDiCaL project asks users to cite. This lab runs CaDiCaL, built to WebAssembly from the pinned revision c607304, in a browser worker.

<!-- END GENERATED FURTHER READING -->

The page and this list share `src/reading.json`. Run `npm run reading:write` after editing it; the build runs `npm run reading:check`.

## Related demos

<!-- BEGIN GENERATED RELATED DEMOS -->

- [Biham Lens](https://systemslibrarian.github.io/crypto-lab-biham-lens/)
- [Return Path](https://systemslibrarian.github.io/crypto-lab-return-path/)
- [Matsui Line](https://systemslibrarian.github.io/crypto-lab-matsui-line/)
- [Feistel Forge](https://systemslibrarian.github.io/crypto-lab-feistel-forge/)

<!-- END GENERATED RELATED DEMOS -->

MIT licensed. CaDiCaL retains its [upstream MIT notice](solver/LICENSE.cadical).

So whether you eat or drink or whatever you do, do it all for the glory of God. — 1 Corinthians 10:31
