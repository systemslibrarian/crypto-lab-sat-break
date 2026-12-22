import { readFileSync } from 'node:fs';
import type { StudentGame } from 'crypto-lab-hidden-bit/experiments';
import { describe, expect, it } from 'vitest';

import { fourRoundExample, type Experiment } from '../experiment.ts';
import { createNodeSolver } from './cadical-node.ts';
import {
  CALL_BUDGET,
  CIPHERTEXT_VARIABLES,
  CONFLICT_LIMIT,
  FIRST_FREE_VARIABLE,
  KEY_VARIABLES,
  MAX_BLOCKED,
  MAX_CLAUSES,
  MAX_VARIABLE,
  OBSERVED_PAIRS,
  PLAINTEXT_VARIABLES,
  ROUNDS,
  WITHHELD_PAIRS,
  createKeyRecoveryChallenge,
  evaluateKey,
  explainKey,
  instantiate,
  readKey,
  type Evidence,
  type SolverHistory,
} from './key-recovery.ts';
import type { KeySolver } from './solver.ts';

/** Values from an independent Python script and the PicoSAT solver; see "computed_with". */
const fixture = JSON.parse(readFileSync(new URL('../../python/fixtures/key-recovery.json', import.meta.url), 'utf8')) as {
  game_key: string; plaintext_order: string[]; observed: [string, string][]; withheld: [string, string][];
  keys_fitting_observed: string[]; keys_fitting_all_ten: string[];
  checks: Record<string, { observed: number; withheld: number }>;
  circuit: number[][]; circuit_variables: number; circuit_sbox_clauses: number;
  instantiated_for_observed: { clauses: number; variables: number };
  tiny_example: { clauses: number[][]; observed: [string, string][]; variable_count: number; result: number[][] };
  readme_values: Record<string, unknown>;
};

const h = (text: string): number => parseInt(text, 16);
const pairsOf = (rows: [string, string][]) => rows.map(([plain, cipher]) => ({ plain: h(plain), cipher: h(cipher) }));
const fixtureEvidence: Evidence = { observed: pairsOf(fixture.observed), withheld: pairsOf(fixture.withheld) };
/** The lab's own fixed four-round example: key 1234 and the plaintext order of the fixture. */
const fixedExperiment = (): Experiment => fourRoundExample();

/** The worked program's clauses, as the Python solution builds them (the kit test checks that they are equal). */
const CIRCUIT = fixture.circuit;
/** The control: the same clauses without the 512 S-box clauses, so the S-box outputs are free. */
const WITHOUT_SBOXES = CIRCUIT.filter((clause) => clause.length !== 5);

type Check = { observed: number; withheld: number };
const solve = async (game: StudentGame<number>, clauses: unknown, blocked: unknown = []): Promise<number | null> =>
  await game.oracles.solve([clauses, blocked]) as number | null;
const check = async (game: StudentGame<number>, key: unknown): Promise<Check> =>
  await game.oracles.check(key) as unknown as Check;

/**
 * Clauses about nothing but the wires of one copy: in every copy whose plaintext bit `bit` is
 * `value`, the low key bits must equal the plaintext bits and the high key bits the ciphertext bits.
 */
function readoutClauses(bit: number, value: 0 | 1): number[][] {
  const unless = value ? -PLAINTEXT_VARIABLES[bit] : PLAINTEXT_VARIABLES[bit];
  return [...PLAINTEXT_VARIABLES, ...CIPHERTEXT_VARIABLES].flatMap((wire, index) => [
    [unless, -KEY_VARIABLES[index], wire],
    [unless, KEY_VARIABLES[index], -wire],
  ]);
}

/** The loop of the worked program: ask, check, leave out, ask again, at most 12 times. */
async function workedProgram(game: StudentGame<number>, clauses: number[][]): Promise<number> {
  const blocked: number[] = [];
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const key = await solve(game, clauses, blocked);
    if (key === null) break;
    if ((await check(game, key)).withheld === WITHHELD_PAIRS) return key;
    blocked.push(key);
  }
  return blocked[0] ?? 0;
}

describe('SAT key-recovery Challenge', () => {
  it('pins the game constants, the variable numbers and the two oracle methods', () => {
    expect([ROUNDS, OBSERVED_PAIRS, WITHHELD_PAIRS, CALL_BUDGET]).toEqual([4, 2, 8, 24]);
    expect([MAX_CLAUSES, MAX_VARIABLE, MAX_BLOCKED, CONFLICT_LIMIT]).toEqual([4096, 4096, 24, 50_000]);
    expect(KEY_VARIABLES).toEqual(Array.from({ length: 16 }, (_, bit) => bit + 1));
    expect(PLAINTEXT_VARIABLES).toEqual([17, 18, 19, 20, 21, 22, 23, 24]);
    expect(CIPHERTEXT_VARIABLES).toEqual([25, 26, 27, 28, 29, 30, 31, 32]);
    expect(FIRST_FREE_VARIABLE).toBe(33);
    const game = createKeyRecoveryChallenge({ experiment: fixedExperiment(), solver: createNodeSolver() });
    expect(Object.keys(game.oracles).sort()).toEqual(['check', 'solve']);
  });

  it('reproduces the independent fixture: the pairs, the two fitting keys and every check', async () => {
    expect(fixture.readme_values).toMatchObject({ '00': '0C', '3A': '33', '5C': 'C7', '003F_on_3A': '26', keys_fitting_1_2_3_pairs: [262, 2, 1] });
    expect(fourRoundExample().plaintextOrder.slice(0, 10).map((p) => p.toString(16).toUpperCase().padStart(2, '0'))).toEqual(fixture.plaintext_order);
    expect(fourRoundExample().hiddenKey).toBe(h(fixture.game_key));
    const game = createKeyRecoveryChallenge({ experiment: fixedExperiment(), solver: createNodeSolver() });
    for (const [key, counts] of Object.entries(fixture.checks)) {
      expect(await check(game, h(key))).toEqual(counts);
      const result = evaluateKey(h(key), fixtureEvidence);
      expect([result.observedCorrect, result.withheldCorrect]).toEqual([counts.observed, counts.withheld]);
    }
    const outcome = await game.finish(h(fixture.game_key));
    expect(outcome.record).toMatchObject({
      observed_pairs: fixture.observed.map(([p, c]) => `${p} -> ${c}`),
      withheld_pairs: fixture.withheld.map(([p, c]) => `${p} -> ${c}`),
    });
  });

  it('copies the clauses once per observed pair, adds that pair’s bits and passes the blocked keys on', async () => {
    const tiny = fixture.tiny_example;
    expect(instantiate(tiny.clauses, pairsOf(tiny.observed))).toEqual({ clauses: tiny.result, variableCount: tiny.variable_count });
    const formula = instantiate(CIRCUIT, fixtureEvidence.observed);
    expect([formula.clauses.length, formula.variableCount]).toEqual([fixture.instantiated_for_observed.clauses, fixture.instantiated_for_observed.variables]);
    expect(fixture.circuit_variables).toBe(96);

    const solver = createNodeSolver();
    const game = createKeyRecoveryChallenge({ experiment: fixedExperiment(), solver });
    const keys = new Set(fixture.keys_fitting_observed.map(h));
    const first = await solve(game, CIRCUIT);
    expect(keys.has(first!)).toBe(true);
    const second = await solve(game, CIRCUIT, [first]);
    expect(keys.has(second!) && second !== first).toBe(true);
    expect(await solve(game, CIRCUIT, [first, second])).toBeNull();
    expect(solver.requests.map((request) => request.blocked)).toEqual([[], [first], [first, second]]);
    expect(solver.requests.every((request) => request.conflictLimit === CONFLICT_LIMIT)).toBe(true);
    expect(solver.requests[0]).toMatchObject({ variableCount: formula.variableCount });
    expect(solver.requests[0].clauses).toEqual(formula.clauses);
  });

  it('is won by the worked clauses in fresh games and lost without the S-box clauses', async () => {
    expect(CIRCUIT.length - WITHOUT_SBOXES.length).toBe(fixture.circuit_sbox_clauses);
    for (let trial = 0; trial < 3; trial += 1) {
      const game = createKeyRecoveryChallenge({ solver: createNodeSolver() });
      const outcome = await game.finish(game.parseResult(await workedProgram(game, CIRCUIT)));
      expect(outcome).toMatchObject({ won: true, title: 'Key recovered' });

      const control = createKeyRecoveryChallenge({ solver: createNodeSolver() });
      const lost = await control.finish(control.parseResult(await workedProgram(control, WITHOUT_SBOXES)));
      expect(lost).toMatchObject({ won: false, title: 'This key does not fit the observed pairs' });
    }
  });

  it('hands out only keys that fit the observed pairs, so no clause can read the hidden bits', async () => {
    // The two observed plaintexts are 00 and 3A, and bit 1 is set only in 3A. The solver itself
    // answers with 333A, which is the hidden pair 3A -> 33 written as a key.
    const readout = readoutClauses(1, 1);
    const direct = await createNodeSolver().solve({ ...instantiate(readout, fixtureEvidence.observed), blocked: [], conflictLimit: CONFLICT_LIMIT });
    expect(direct).toEqual({ status: 'SAT', key: 0x333a });
    const game = createKeyRecoveryChallenge({ experiment: fixedExperiment(), solver: createNodeSolver() });
    expect(await solve(game, readout)).toBeNull();
    expect(await solve(game, [])).toBeNull();
    // 003F fits only one of the two observed pairs, and 1234 fits both.
    const only = (key: number): number[][] => KEY_VARIABLES.map((variable, bit) => [(key >> bit) & 1 ? variable : -variable]);
    expect(await solve(game, only(0x003f))).toBeNull();
    expect(await solve(game, only(0x1234))).toBe(0x1234);
    // Every other question about the wires gets None too, whatever the hidden bits are.
    for (let bit = 0; bit < 8; bit += 1) {
      for (const value of [0, 1] as const) expect(await solve(game, readoutClauses(bit, value))).toBeNull();
    }
    // A key that fits both observed pairs but no withheld pair is handed out: check() must find it.
    const other = createKeyRecoveryChallenge({ experiment: fixedExperiment(), solver: createNodeSolver() });
    expect(await solve(other, CIRCUIT, [0x1234])).toBe(0x7615);
  });

  it('says after the game why the solver had no key for the program', async () => {
    const detail = async (key: number, ...questions: [number[][], number[]][]): Promise<string> => {
      const game = createKeyRecoveryChallenge({ experiment: fixedExperiment(), solver: createNodeSolver() });
      for (const [clauses, blocked] of questions) await solve(game, clauses, blocked);
      return (await game.finish(key)).detail;
    };
    expect(await detail(0, [[], []])).toContain('Your clauses do not describe this cipher yet.');
    expect(await detail(0, [[[1], [-1]], []])).toContain('not even this game’s key, so solve() returned None. At least one clause is wrong.');
    expect(await detail(0, [[[1], [-1]], []], [[], []])).toContain('Your clauses do not describe this cipher yet.');
    // No key is left after both fitting keys are left out: that is no sign of a wrong clause.
    expect(await detail(0, [CIRCUIT, [0x1234, 0x7615]])).toContain('so this key did not come from solve().');
    expect(await detail(0)).toContain('so this key did not come from solve().');
  });

  it('draws a new key and new plaintexts for every game', async () => {
    const records: Record<string, unknown>[] = [];
    for (let trial = 0; trial < 3; trial += 1) {
      const game = createKeyRecoveryChallenge({ solver: createNodeSolver() });
      records.push((await game.finish(0)).record as Record<string, unknown>);
    }
    expect(new Set(records.map((record) => record.game_key)).size).toBe(3);
    const plaintextsOf = (record: Record<string, unknown>): string => (record.observed_pairs as string[]).map((pair) => pair.slice(0, 2)).join(' ');
    expect(new Set(records.map(plaintextsOf)).size).toBe(3);
    for (const record of records) {
      const plaintexts = [...record.observed_pairs as string[], ...record.withheld_pairs as string[]].map((pair) => pair.slice(0, 2));
      expect(new Set(plaintexts).size).toBe(OBSERVED_PAIRS + WITHHELD_PAIRS);
    }
  });

  it('needs a key that fits the observed pairs and the withheld pairs, each on its own', () => {
    const conditions = (key: number, evidence: Evidence) => {
      const { fitsObserved, fitsWithheld, won } = evaluateKey(key, evidence);
      return { fitsObserved, fitsWithheld, won };
    };
    expect(conditions(0x1234, fixtureEvidence)).toEqual({ fitsObserved: true, fitsWithheld: true, won: true });
    // 7615 fits both observed pairs (the README's second key) and no withheld pair.
    expect(conditions(0x7615, fixtureEvidence)).toEqual({ fitsObserved: true, fitsWithheld: false, won: false });
    // Observed pairs of another key: 1234 now fits only the withheld pairs.
    const swapped: Evidence = { observed: pairsOf([['00', '0D'], ['3A', '33']]), withheld: fixtureEvidence.withheld };
    expect(conditions(0x1234, swapped)).toEqual({ fitsObserved: false, fitsWithheld: true, won: false });
    expect(evaluateKey(0x1234, swapped)).toMatchObject({ observedCorrect: 1, withheldCorrect: 8 });
    // One withheld pair wrong is enough to lose.
    const oneOff: Evidence = { observed: fixtureEvidence.observed, withheld: [...fixtureEvidence.withheld.slice(0, 7), { plain: 0x24, cipher: 0x0e }] };
    expect(evaluateKey(0x1234, oneOff)).toMatchObject({ withheldCorrect: 7, fitsWithheld: false, won: false });
    expect(evaluateKey(0x003f, fixtureEvidence)).toMatchObject({ observedCorrect: 1, fitsObserved: false, won: false });
  });

  it('explains every outcome in plain words', () => {
    const quiet: SolverHistory = { keptBack: 0, contradiction: false };
    expect(explainKey(evaluateKey(0x1234, fixtureEvidence), 0x1234, 0x1234, quiet)).toEqual({
      title: 'Key recovered',
      detail: 'Key 1234 encrypts both observed plaintexts and all 8 withheld plaintexts correctly. It is this game’s key.',
    });
    expect(explainKey({ observedCorrect: 2, withheldCorrect: 8, fitsObserved: true, fitsWithheld: true, won: true }, 0x0abc, 0x1234, quiet)).toEqual({
      title: 'Key recovered',
      detail: 'Key 0ABC encrypts both observed plaintexts and all 8 withheld plaintexts correctly. This game’s key was 1234: a different key that gives the same ciphertexts on these ten plaintexts.',
    });
    const reasons: [SolverHistory, string][] = [
      [quiet, 'Every key that solve() returns fits both observed pairs, so this key did not come from solve().'],
      [{ keptBack: 1, contradiction: true }, 'The solver found a key that makes your clauses true, but it does not fit the observed pairs, so solve() returned None. Your clauses do not describe this cipher yet. Compare them with the cipher, round by round.'],
      [{ keptBack: 0, contradiction: true }, 'No key makes your clauses true for both observed pairs, not even this game’s key, so solve() returned None. At least one clause is wrong. Compare your clauses with the cipher, round by round.'],
    ];
    for (const [history, reason] of reasons) {
      expect(explainKey(evaluateKey(0x003f, fixtureEvidence), 0x003f, 0x1234, history)).toEqual({
        title: 'This key does not fit the observed pairs',
        detail: `Key 003F encrypts 1 of the 2 observed plaintexts correctly. ${reason} This game’s key was 1234.`,
      });
    }
    expect(explainKey(evaluateKey(0x7615, fixtureEvidence), 0x7615, 0x1234, quiet)).toEqual({
      title: 'This key fits the observed pairs, but not the withheld pairs',
      detail: 'Key 7615 encrypts both observed plaintexts correctly, but only 0 of the 8 withheld plaintexts. Two pairs leave about one wrong key on average, so the first key that fits can be the wrong one. This game’s key was 1234.',
    });
  });

  it('stops the game on wrong arguments, wrong answers, too many calls and a solver that gives up', async () => {
    const fresh = () => createKeyRecoveryChallenge({ experiment: fixedExperiment(), solver: createNodeSolver() });
    const USAGE = /^Call oracle\.solve\(clauses, blocked\) with two arguments/;
    const refused: [string, unknown, RegExp][] = [
      ['one argument', CIRCUIT, USAGE],
      ['no argument', [], USAGE],
      ['blocked is None', [CIRCUIT, null], USAGE],
      ['clauses is text', ['1 2 0', []], USAGE],
      ['three clauses and no blocked list', [[1, 2], [3], [4]], USAGE],
      ['a clause is a number', [[[1], 5], []], /clauses\[1\] is 5, not a list/],
      ['an empty clause', [[[1], []], []], /clauses\[1\] is empty/],
      ['literal 0', [[[1, 0]], []], /clauses\[0\] contains 0/],
      ['a literal too large', [[[MAX_VARIABLE + 1]], []], /clauses\[0\] contains 4097/],
      ['a literal too small', [[[-MAX_VARIABLE - 1]], []], /clauses\[0\] contains -4097/],
      ['a fraction', [[[1.5]], []], /clauses\[0\] contains 1.5/],
      ['True as a literal', [[[true]], []], /clauses\[0\] contains True/],
      ['too many clauses', [Array.from({ length: MAX_CLAUSES + 1 }, () => [1]), []], /at most 4096 clauses/],
      ['a blocked key too large', [[], [65536]], /blocked list contains 65536/],
      ['a negative blocked key', [[], [-1]], /blocked list contains -1/],
      ['a blocked bool', [[], [false]], /blocked list contains False/],
      ['the same key twice', [[], [7, 7]], /same key twice/],
      ['too many blocked keys', [[], Array.from({ length: MAX_BLOCKED + 1 }, (_, key) => key)], /at most 24, and you sent 25/],
    ];
    for (const [name, argument, says] of refused) {
      await expect(fresh().oracles.solve(argument as never), name).rejects.toThrow(says);
    }
    // The largest allowed values are accepted and reach the solver.
    expect(await solve(fresh(), [...CIRCUIT, [MAX_VARIABLE, -MAX_VARIABLE, 1]], [0x7615, ...Array.from({ length: MAX_BLOCKED - 1 }, (_, key) => key)])).toBe(0x1234);
    const largest = createNodeSolver();
    const most = createKeyRecoveryChallenge({ experiment: fixedExperiment(), solver: largest });
    expect(await solve(most, Array.from({ length: MAX_CLAUSES }, () => [1]))).toBeNull();
    expect(largest.requests[0].clauses.length).toBe(OBSERVED_PAIRS * (MAX_CLAUSES + 16));

    for (const argument of [[], 65536, -1, 1.5, true, '1234', null, [1, 2]]) {
      await expect(fresh().oracles.check(argument as never)).rejects.toThrow('Call oracle.check(key) with one key');
    }
    expect(await check(fresh(), 65535)).toEqual({ observed: 0, withheld: 0 });

    expect(readKey(0)).toBe(0);
    expect(readKey(65535)).toBe(65535);
    expect(() => readKey(true)).toThrow('returned True or False');
    expect(() => readKey('1234')).toThrow('returned text');
    for (const wrong of [65536, -1, 1.5, null, [0x12, 0x34], new Uint8Array([0x12, 0x34])]) {
      expect(() => readKey(wrong)).toThrow('must return the master key as a whole number from 0 to 65535');
    }

    const busy = fresh();
    for (let call = 0; call < CALL_BUDGET; call += 1) {
      if (call % 2) await check(busy, call); else await solve(busy, [[1]]);
    }
    await expect(busy.oracles.check(0)).rejects.toThrow('Over budget');
    await expect(busy.oracles.solve([[], []])).rejects.toThrow('This game has ended');

    const givesUp: KeySolver = { solve: async () => ({ status: 'UNKNOWN' }), dispose: () => {} };
    const stuck = createKeyRecoveryChallenge({ experiment: fixedExperiment(), solver: givesUp });
    await expect(stuck.oracles.solve([CIRCUIT, []])).rejects.toThrow('stopped after 50,000 conflicts');
  });

  it('keeps a record of each finished game and stops its solver at the end', async () => {
    let stopped = 0;
    const solver = createNodeSolver();
    const counting: KeySolver = { solve: (request) => solver.solve(request), dispose: () => { stopped += 1; } };
    const game = createKeyRecoveryChallenge({ experiment: fixedExperiment(), solver: counting });
    const key = await solve(game, CIRCUIT, [0x1234]);
    expect(await solve(game, [])).toBeNull();
    await check(game, key);
    await check(game, 0x1234);
    const outcome = await game.finish(0x7615);
    expect(outcome.won).toBe(false);
    expect(outcome.record).toEqual({
      exercise: 'recover-key',
      returned_key: '7615',
      game_key: '1234',
      observed_pairs: ['00 -> 0C', '3A -> 33'],
      withheld_pairs: fixture.withheld.map(([p, c]) => `${p} -> ${c}`),
      observed_correct: 2,
      withheld_correct: 0,
      fits_observed: true,
      fits_withheld: false,
      solver_calls: 2,
      keys_kept_back: 1,
      check_calls: 2,
    });
    expect(outcome.queries.map((entry) => entry.method)).toEqual(['solve', 'solve', 'check', 'check']);
    expect(outcome.queries[0].output).toBe('30229');
    game.dispose?.();
    expect(stopped).toBe(1);
    expect(fixture.keys_fitting_all_ten).toEqual([fixture.game_key]);
  });
});
