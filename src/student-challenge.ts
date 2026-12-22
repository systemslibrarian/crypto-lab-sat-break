import 'crypto-lab-hidden-bit/experiments/style.css';
import {
  mountStudentWorkspace,
  type StudentExercise,
  type StudentWorkspace,
} from 'crypto-lab-hidden-bit/experiments';

import recoverKeySolution from '../python/solutions/recover_key.py?raw';
import recoverKeyStarter from '../python/starters/recover_key.py?raw';
import {
  CALL_BUDGET,
  CONFLICT_LIMIT,
  MAX_BLOCKED,
  MAX_VARIABLE,
  OBSERVED_PAIRS,
  WITHHELD_PAIRS,
  createKeyRecoveryChallenge,
} from './challenge/key-recovery.ts';

/** The shared panel can also run JavaScript. This lab offers Python only, so this is never shown. */
const UNUSED_JAVASCRIPT = 'async function attack() { return 0; }';

const number = (value: number): string => value.toLocaleString('en-US');

const RECOVERY_SUCCESS = `Success is the share of fresh games you won. A game counts as won only when your key encrypts both observed plaintexts and all ${WITHHELD_PAIRS} withheld plaintexts of that game to the right ciphertexts, checked with this lab’s own cipher code. The result is about this toy cipher with a 16-bit key. It says nothing about attacking AES or another real cipher.`;

const API_HINT = `def recover(oracle) -> int. oracle.solve(clauses, blocked) takes two lists. clauses is a list of clauses, and each clause is a list of whole numbers: 5 means “variable 5 is true”, -5 means “variable 5 is false”. blocked is a list of keys to leave out (use [] for none). solve() returns a key that fits both observed pairs, or None. None means that no other key makes your clauses true, or that the key the solver found does not fit the observed pairs. Variables 1–16 are the master-key bits, 17–24 the plaintext bits, 25–32 the ciphertext bits, and 33 to ${number(MAX_VARIABLE)} are yours. oracle.check(key) returns a dictionary {"observed": a, "withheld": b}: how many of the ${OBSERVED_PAIRS} observed and the ${WITHHELD_PAIRS} withheld plaintexts the key encrypts correctly.`;

const READING = [
  { href: 'https://doi.org/10.1007/978-3-540-77272-9_10', label: 'Courtois and Bard (2007): a real block cipher, DES, written as equations and attacked with SAT solvers among other tools' },
  { href: 'https://doi.org/10.1080/0161-110291890885', label: 'Heys (2002): the tutorial cipher whose S-box this lab uses' },
];

/** The shared quick reference speaks about bytes. In this lab recover() returns a whole number. */
const QUICK_REFERENCE = {
  entry: 'Your entry point is <code>recover(oracle)</code>. It returns the master key as one <code>int</code> from 0 to 65535, such as <code>return 0x1234</code>: not bytes and not text.',
  shapes: 'Two arguments: <code>key = oracle.solve(clauses, blocked)</code>, where <code>clauses</code> is a list of lists of whole numbers and <code>blocked</code> is a list of keys (or <code>[]</code>). It returns an <code>int</code> or <code>None</code>. <code>oracle.check(key)</code> returns a dictionary such as <code>{"observed": 2, "withheld": 8}</code>.',
};

export const recoverKey: StudentExercise<number> = {
  id: 'recover-key',
  label: 'Recover the key with your own clauses',
  description:
    'A key fits a pair when it encrypts the pair’s plaintext to the pair’s ciphertext. A SAT solver knows nothing about ciphers. It only looks for true or false values that make every clause true. So your clauses must describe the toy cipher exactly: then every key the solver finds fits the observed pairs.',
  inputHint:
    'Return the master key as one whole number from 0 to 65535 (an int), for example 0x1234. Bit i of that number is master-key bit i.',
  apiHint: API_HINT,
  metric: { kind: 'recovery', explanation: RECOVERY_SUCCESS },
  card: {
    construction:
      'The lab’s toy cipher has an 8-bit block and a 16-bit master key and runs 4 rounds. Each round XORs a round key, puts both 4-bit halves through the S-box and then moves the bits. The last round does not move them, and one more round key is XORed at the end. The S-box and the new place of each bit are in the starter. Round key r is the low byte of the master key rotated left by 4 × r bits: the rounds use r = 0 to 3, and the end uses r = 4. The trace in part 01 calls these five round keys K1 to K5.',
    game:
      `Every game has a new key. Its ${OBSERVED_PAIRS} observed pairs go to the solver, and its ${WITHHELD_PAIRS} withheld pairs are used only by check() and to judge your answer. The game copies your clauses once for each observed pair: the key variables are shared, every other variable gets new numbers in each copy, and the pair’s plaintext and ciphertext bits are added. Then the lab’s CaDiCaL solver looks for a key that makes all clauses true. The game tests that key with the cipher, and solve() returns it only when it fits both observed pairs. Return a key that fits all ten pairs.`,
    budget:
      `solve() and check() together: ${CALL_BUDGET} calls per game. One call to solve() may carry at most ${number(8192)} numbers and lists in all (a clause with 5 numbers counts as 6) and ${MAX_BLOCKED} blocked keys. The solver gives up after ${number(CONFLICT_LIMIT)} conflicts (a conflict is a dead end in its search), and that ends the game as an error.`,
    predict:
      'Before you run anything: how many wrong keys do you expect to fit two observed pairs? How often would a program win if it returned the first key from solve() without calling check()?',
    notes: [
      'For your prediction: there are 65,535 wrong keys, and a wrong key fits one pair with probability about 1/256.',
      'Moving bits needs no clauses. The next round simply uses the S-box output variables in their new places.',
      'Your program never sees a plaintext or a ciphertext, so it cannot simply try all 65,536 keys. With visible pairs that would be the easier way on this toy cipher: the lab’s own exhaustive scan needs well under a second.',
      'Why does solve() test a key before it returns it? Without this test, a program could write clauses that copy the hidden plaintext and ciphertext bits into the key variables, read them from the answer, and then try all keys itself.',
    ],
    links: READING,
  },
  starter: UNUSED_JAVASCRIPT,
  python: { starter: recoverKeyStarter, apiHint: API_HINT },
  worked: {
    source: UNUSED_JAVASCRIPT,
    pythonSource: recoverKeySolution,
    title: 'Clauses gate by gate, then check every key',
    prediction: 'Every fresh game is won: 100% success. In about 6 games in 10, a wrong key also fits both observed pairs; the check on the withheld pairs shows that it is wrong.',
    explanation:
      'Each XOR gate becomes four clauses and each S-box 64: for every input value, one clause per output bit says “if the input is this value, this output bit has its S-box value”. Moving bits needs no clauses, only new names, and each round key is the master-key variables in rotated order. Now every key that makes the clauses true fits both observed pairs. Each pair rules out all but about 1 key in 256. If the cipher behaved like a random one, about 256 of the 65,535 wrong keys would fit one pair, about 1 two pairs and about 0.004 three pairs. Counted over 1,500,000 random games, this toy cipher leaves on average 256, 1.07 and 0.008. The program therefore checks each key on the withheld pairs, leaves out a key that fails, and asks again. This toy key is small: with visible pairs, a plain search over all keys finds it too. That is why the game hides the pairs.',
  },
  createGame: () => createKeyRecoveryChallenge(),
};

export function mountSatBreakChallenge(panel: HTMLElement): StudentWorkspace {
  panel.classList.add('student-workspace');
  return mountStudentWorkspace(panel, {
    exercises: [recoverKey],
    kind: 'Recover',
    level: 'Advanced',
    heading: 'Challenge',
    kicker: 'STUDENT-WRITTEN PYTHON',
    goal: 'Write the clauses for this lab’s toy cipher, let the lab’s SAT solver find a key, and use withheld pairs to make sure it is the right one.',
    intro:
      'Above, the lab builds the clauses for you. Now you write them yourself in Python, gate by gate and round by round, and give them to the same solver. The game keeps every pair hidden from your program, so you need the solver to find the key. Often more than one key fits two pairs, so you also check each key on pairs the solver never saw.',
    rules:
      `Every game draws a new 16-bit master key and ten different plaintexts. The solver uses ${OBSERVED_PAIRS} of the pairs. It never sees the other ${WITHHELD_PAIRS}: only check() tests a key on them. You win a game when your key encrypts all ten plaintexts to the right ciphertexts. solve() and check() together may be called ${CALL_BUDGET} times per game. An exception, a wrong argument, a wrong return type, one call too many or a timeout stops the run as an error. It is never counted as a win.`,
    runtimeHint:
      'Every game starts your program again from the beginning, with a new key. Your Python runs inside this page in a separate worker, and the solver runs in another worker. A program that needs more than 4 seconds, solver time included, is stopped, and the next run starts clean.',
    traceHint:
      'This shows each call of the last game: the clauses your program sent (shortened), the key that came back as a decimal number (null means None), and each check. The game’s key and its pairs never reach your program.',
    languages: ['python'],
    classroom: {
      title: 'A classroom experiment',
      steps: [
        'Before you run anything, work out how many wrong keys you expect to fit one, two and three random pairs.',
        'Run the starter without changing it. It sends no clauses. Explain why solve() returns None.',
        'Write the clauses for all four rounds. Return the first key from solve() without calling check(), run 20 games and compare the success rate with your prediction.',
        'Add the check on the withheld pairs and the loop that leaves out a wrong key. Measure again.',
        'Explain why two pairs are the fewest that can single out a 16-bit key, and why two pairs still leave a wrong key in many games.',
      ],
      handIn: 'Hand in your program, the two success rates you measured and two sentences that answer the last step.',
    },
    defaultTrials: 10,
    maxTrials: 20,
    pythonKit: { href: 'sat-break-python-kit.zip', label: 'Download the Python kit' },
    exportFilename: 'sat-break-challenge.json',
    onMount: (mounted) => {
      for (const item of mounted.querySelectorAll('#student-python-reference li')) {
        const text = item.textContent ?? '';
        if (text.includes('returns serialized bytes')) item.innerHTML = QUICK_REFERENCE.entry;
        else if (text.includes('byte format on the card')) item.innerHTML = QUICK_REFERENCE.shapes;
      }
      // The shared panel gives the box with the printed text the same name as the section around
      // it. A screen reader would list two equal regions, so the box gets a name of its own.
      const printed = mounted.querySelector('#student-output');
      printed?.removeAttribute('aria-labelledby');
      printed?.setAttribute('aria-label', 'Printed text');
    },
  });
}
