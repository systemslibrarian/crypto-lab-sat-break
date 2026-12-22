/**
 * Challenge game: write the clauses for the lab's four-round toy SPN, let the lab's own
 * CaDiCaL solver find a key that fits two observed pairs, and use eight withheld pairs to
 * decide whether that key is the right one.
 *
 * Every game draws a new master key and new plaintexts with the lab's randomExperiment(),
 * splits them with publicEvidence() into 2 observed and 8 withheld pairs, and judges the
 * returned key with the lab's checkPairs(). The program never sees a plaintext, a ciphertext
 * or the key: the game copies the program's clauses once per observed pair and adds that
 * pair's bits itself.
 *
 * solve() hands out only a key that encrypts both observed plaintexts correctly. A key that
 * makes the clauses true but fails an observed pair is kept back, and the program gets None.
 * Without this rule, clauses such as "key bit 0 equals plaintext bit 0" would copy the hidden
 * pairs into the key, and a plain search over 65,536 keys would win without any clause about
 * the cipher. None looks the same whether the clauses have no key or the key was kept back,
 * so the answer does not tell the hidden bits. The student reads the reason after the game.
 */

import {
  createBudgetedGame,
  type KitJudgement,
  type StudentGame,
  type WireValue,
} from 'crypto-lab-hidden-bit/experiments';

import type { Pair } from '../cnf/encode.ts';
import { publicEvidence, randomExperiment, type Experiment } from '../experiment.ts';
import { checkPairs } from '../verify.ts';
import { createWorkerSolver, type KeySolver } from './solver.ts';

export const ROUNDS = 4;
export const OBSERVED_PAIRS = 2;
export const WITHHELD_PAIRS = 8;
/** solve() and check() together, per game. */
export const CALL_BUDGET = 24;
export const MAX_CLAUSES = 4096;
/** The largest variable number a clause may use. */
export const MAX_VARIABLE = 4096;
export const MAX_BLOCKED = 24;
/** The solver gives up after this many conflicts in one solve() call. */
export const CONFLICT_LIMIT = 50_000;
/** Variables 1..16 are master-key bits 0..15, as in the page's DIMACS download. */
export const KEY_VARIABLES: readonly number[] = Array.from({ length: 16 }, (_, bit) => bit + 1);
export const PLAINTEXT_VARIABLES: readonly number[] = Array.from({ length: 8 }, (_, bit) => bit + 17);
export const CIPHERTEXT_VARIABLES: readonly number[] = Array.from({ length: 8 }, (_, bit) => bit + 25);
export const FIRST_FREE_VARIABLE = 33;

export interface Evidence {
  readonly observed: readonly Pair[];
  readonly withheld: readonly Pair[];
}

export const hex = (value: number, digits: number): string => value.toString(16).toUpperCase().padStart(digits, '0');

/**
 * The formula the solver receives: one copy of the program's clauses per observed pair.
 * Key variables are shared by every copy; every other variable gets its own number in each
 * copy. Each copy also gets one-literal clauses for that pair's plaintext and ciphertext bits.
 */
export function instantiate(
  clauses: readonly (readonly number[])[],
  observed: readonly Pair[],
): { readonly clauses: number[][]; readonly variableCount: number } {
  let top = CIPHERTEXT_VARIABLES[7];
  for (const clause of clauses) for (const literal of clause) top = Math.max(top, Math.abs(literal));
  const width = top - KEY_VARIABLES.length;
  const out: number[][] = [];
  observed.forEach((pair, copy) => {
    const rename = (literal: number): number => (Math.abs(literal) <= KEY_VARIABLES.length
      ? literal
      : Math.sign(literal) * (Math.abs(literal) + copy * width));
    for (const clause of clauses) out.push(clause.map(rename));
    for (let bit = 0; bit < 8; bit += 1) {
      out.push([rename(((pair.plain >> bit) & 1) ? PLAINTEXT_VARIABLES[bit] : -PLAINTEXT_VARIABLES[bit])]);
      out.push([rename(((pair.cipher >> bit) & 1) ? CIPHERTEXT_VARIABLES[bit] : -CIPHERTEXT_VARIABLES[bit])]);
    }
  });
  return { clauses: out, variableCount: KEY_VARIABLES.length + observed.length * width };
}

export interface KeyEvaluation {
  /** How many observed plaintexts the key encrypts to their ciphertexts. */
  readonly observedCorrect: number;
  /** How many withheld plaintexts the key encrypts to their ciphertexts. */
  readonly withheldCorrect: number;
  readonly fitsObserved: boolean;
  readonly fitsWithheld: boolean;
  readonly won: boolean;
}

/** Judge one key with the lab's own checkPairs(), and state each win condition separately. */
export function evaluateKey(key: number, evidence: Evidence): KeyEvaluation {
  const observedCorrect = checkPairs(key, evidence.observed, ROUNDS).filter((check) => check.pass).length;
  const withheldCorrect = checkPairs(key, evidence.withheld, ROUNDS).filter((check) => check.pass).length;
  const fitsObserved = observedCorrect === evidence.observed.length;
  const fitsWithheld = withheldCorrect === evidence.withheld.length;
  return { observedCorrect, withheldCorrect, fitsObserved, fitsWithheld, won: fitsObserved && fitsWithheld };
}

/** What the solver made of the program's clauses in this game. The program is never told. */
export interface SolverHistory {
  /** Keys that made the clauses true but failed an observed pair, so solve() kept them back. */
  readonly keptBack: number;
  /** solve() was called with no key left out, and no key at all made the clauses true. */
  readonly contradiction: boolean;
}

/** Why a returned key fails the observed pairs, as far as the calls to solve() show it. */
function explainClauses({ keptBack, contradiction }: SolverHistory): string {
  if (keptBack > 0) return 'The solver found a key that makes your clauses true, but it does not fit the observed pairs, so solve() returned None. Your clauses do not describe this cipher yet. Compare them with the cipher, round by round.';
  if (contradiction) return 'No key makes your clauses true for both observed pairs, not even this game’s key, so solve() returned None. At least one clause is wrong. Compare your clauses with the cipher, round by round.';
  return 'Every key that solve() returns fits both observed pairs, so this key did not come from solve().';
}

/** Say what happened in plain words, naming the first condition that failed. */
export function explainKey(
  result: KeyEvaluation,
  key: number,
  gameKey: number,
  history: SolverHistory,
): { readonly title: string; readonly detail: string } {
  const named = `Key ${hex(key, 4)}`;
  if (result.won) {
    return {
      title: 'Key recovered',
      detail: key === gameKey
        ? `${named} encrypts both observed plaintexts and all ${WITHHELD_PAIRS} withheld plaintexts correctly. It is this game’s key.`
        : `${named} encrypts both observed plaintexts and all ${WITHHELD_PAIRS} withheld plaintexts correctly. This game’s key was ${hex(gameKey, 4)}: a different key that gives the same ciphertexts on these ten plaintexts.`,
    };
  }
  if (!result.fitsObserved) {
    return {
      title: 'This key does not fit the observed pairs',
      detail: `${named} encrypts ${result.observedCorrect} of the ${OBSERVED_PAIRS} observed plaintexts correctly. ${explainClauses(history)} This game’s key was ${hex(gameKey, 4)}.`,
    };
  }
  return {
    title: 'This key fits the observed pairs, but not the withheld pairs',
    detail: `${named} encrypts both observed plaintexts correctly, but only ${result.withheldCorrect} of the ${WITHHELD_PAIRS} withheld plaintexts. Two pairs leave about one wrong key on average, so the first key that fits can be the wrong one. This game’s key was ${hex(gameKey, 4)}.`,
  };
}

const describe = (value: unknown): string => {
  if (value === null || value === undefined) return 'None';
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  if (typeof value === 'string') return 'text';
  if (Array.isArray(value)) return 'a list';
  if (value instanceof Uint8Array) return 'bytes';
  if (typeof value === 'object') return 'a dictionary';
  return String(value);
};

const isKey = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffff;

const SOLVE_USAGE = 'Call oracle.solve(clauses, blocked) with two arguments: your list of clauses and a list of keys to leave out (use [] for none).';

/** The two arguments of solve(), checked in a fixed order with a message for each mistake. */
export function readSolveArguments(argument: unknown): { readonly clauses: number[][]; readonly blocked: number[] } {
  if (!Array.isArray(argument) || argument.length !== 2 || !Array.isArray(argument[0]) || !Array.isArray(argument[1])) {
    throw new Error(SOLVE_USAGE);
  }
  const [clauses, blocked] = argument as [unknown[], unknown[]];
  if (clauses.length > MAX_CLAUSES) {
    throw new Error(`Too many clauses: oracle.solve accepts at most ${MAX_CLAUSES} clauses, and you sent ${clauses.length}.`);
  }
  clauses.forEach((clause, index) => {
    if (!Array.isArray(clause)) {
      throw new Error(`clauses[${index}] is ${describe(clause)}, not a list. Each clause is a list of literals such as [1, -17, 33]. ${SOLVE_USAGE}`);
    }
    if (clause.length === 0) throw new Error(`clauses[${index}] is empty. A clause needs at least one literal.`);
    for (const literal of clause) {
      if (typeof literal !== 'number' || !Number.isInteger(literal) || literal === 0 || Math.abs(literal) > MAX_VARIABLE) {
        throw new Error(`clauses[${index}] contains ${describe(literal)}. A literal is a whole number from -${MAX_VARIABLE} to ${MAX_VARIABLE} other than 0: 5 means variable 5 is true, -5 means it is false.`);
      }
    }
  });
  if (blocked.length > MAX_BLOCKED) {
    throw new Error(`Too many blocked keys: oracle.solve accepts at most ${MAX_BLOCKED}, and you sent ${blocked.length}.`);
  }
  for (const key of blocked) {
    if (!isKey(key)) throw new Error(`The blocked list contains ${describe(key)}. Each blocked key is a whole number from 0 to 65535.`);
  }
  if (new Set(blocked).size !== blocked.length) throw new Error('The blocked list names the same key twice.');
  return { clauses: clauses as number[][], blocked: blocked as number[] };
}

export function readCheckArgument(argument: unknown): number {
  if (!isKey(argument)) {
    throw new Error(`Call oracle.check(key) with one key, a whole number from 0 to 65535. It received ${describe(argument)}.`);
  }
  return argument;
}

export function readKey(raw: unknown): number {
  if (isKey(raw)) return raw;
  if (typeof raw === 'boolean') {
    throw new Error('recover(oracle) returned True or False. Return the master key as a whole number from 0 to 65535, for example 0x1234.');
  }
  if (typeof raw === 'string') {
    throw new Error('recover(oracle) returned text. Return the master key as a whole number from 0 to 65535: int("1234", 16) turns the hex text 1234 into one.');
  }
  throw new Error(`recover(oracle) must return the master key as a whole number from 0 to 65535 (an int such as 0x1234), but it returned ${describe(raw)}.`);
}

export interface KeyRecoveryOptions {
  /** A fixed key and plaintext order for tests. Real games always draw new ones. */
  readonly experiment?: Experiment;
  /** Another solver for tests. The page uses the lab's own CaDiCaL worker. */
  readonly solver?: KeySolver;
}

/** One fresh game for the browser Challenge. */
export function createKeyRecoveryChallenge(options: KeyRecoveryOptions = {}): StudentGame<number> {
  const experiment = options.experiment ?? randomExperiment(ROUNDS);
  const evidence: Evidence = publicEvidence(experiment, OBSERVED_PAIRS);
  const solver = options.solver ?? createWorkerSolver();
  let solveCalls = 0;
  let checkCalls = 0;
  let keptBack = 0;
  let contradiction = false;

  const game = createBudgetedGame<number>({
    budget: CALL_BUDGET,
    methods: {
      solve: {
        counted: true,
        async run(argument: unknown): Promise<WireValue> {
          const { clauses, blocked } = readSolveArguments(argument);
          const formula = instantiate(clauses, evidence.observed);
          solveCalls += 1;
          const outcome = await solver.solve({ ...formula, blocked, conflictLimit: CONFLICT_LIMIT });
          if (outcome.status === 'UNKNOWN') {
            throw new Error(`The solver stopped after ${CONFLICT_LIMIT.toLocaleString('en-US')} conflicts without an answer. Clauses that follow the cipher gate by gate are solved far sooner.`);
          }
          if (outcome.status === 'UNSAT') {
            if (blocked.length === 0) contradiction = true;
            return null;
          }
          if (!evaluateKey(outcome.key, evidence).fitsObserved) {
            keptBack += 1;
            return null;
          }
          return outcome.key;
        },
      },
      check: {
        counted: true,
        run(argument: unknown): WireValue {
          const key = readCheckArgument(argument);
          checkCalls += 1;
          const { observedCorrect, withheldCorrect } = evaluateKey(key, evidence);
          return { observed: observedCorrect, withheld: withheldCorrect };
        },
      },
    },
    parseResult: readKey,
    judge(key: number): KitJudgement {
      const result = evaluateKey(key, evidence);
      const pairs = (list: readonly Pair[]): WireValue => list.map((pair) => `${hex(pair.plain, 2)} -> ${hex(pair.cipher, 2)}`);
      return {
        won: result.won,
        ...explainKey(result, key, experiment.hiddenKey, { keptBack, contradiction }),
        record: {
          exercise: 'recover-key',
          returned_key: hex(key, 4),
          game_key: hex(experiment.hiddenKey, 4),
          observed_pairs: pairs(evidence.observed),
          withheld_pairs: pairs(evidence.withheld),
          observed_correct: result.observedCorrect,
          withheld_correct: result.withheldCorrect,
          fits_observed: result.fitsObserved,
          fits_withheld: result.fitsWithheld,
          solver_calls: solveCalls,
          keys_kept_back: keptBack,
          check_calls: checkCalls,
        },
      };
    },
  });
  return {
    ...game,
    dispose(): void {
      game.dispose?.();
      solver.dispose();
    },
  };
}
