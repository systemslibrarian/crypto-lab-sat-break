/**
 * The Challenge asks the lab's own solver: the CaDiCaL worker in src/workers/solve.ts, through
 * the same Query / SatMessage protocol that the "Find a key" and "Find another key" buttons use.
 * Blocked keys travel as the worker's `previous` list, so the worker adds the blocking clauses.
 */
import type { Query, SatMessage } from '../sat/protocol.ts';

export interface SolveRequest {
  readonly clauses: readonly (readonly number[])[];
  readonly variableCount: number;
  /** Keys the solver must not return. */
  readonly blocked: readonly number[];
  readonly conflictLimit: number;
}

export type SolveOutcome =
  | { readonly status: 'SAT'; readonly key: number }
  | { readonly status: 'UNSAT' }
  | { readonly status: 'UNKNOWN' };

export interface KeySolver {
  solve(request: SolveRequest): Promise<SolveOutcome>;
  dispose(): void;
}

/** One worker per game. It starts at the first question and stops when the game ends. */
export function createWorkerSolver(): KeySolver {
  let worker: Worker | undefined;
  let jobId = 0;
  let settle: ((message: SatMessage | Error) => void) | undefined;

  const start = (): Worker => {
    const created = new Worker(new URL('../workers/solve.ts', import.meta.url), { type: 'module' });
    created.onmessage = (event: MessageEvent<SatMessage>) => settle?.(event.data);
    created.onerror = (event) => {
      event.preventDefault();
      settle?.(new Error('The lab’s SAT solver could not be started in this browser.'));
    };
    return created;
  };

  return {
    solve(request: SolveRequest): Promise<SolveOutcome> {
      if (settle) return Promise.reject(new Error('Ask the solver one question at a time.'));
      worker ??= start();
      jobId += 1;
      const query: Query = {
        jobId,
        variableCount: request.variableCount,
        clauses: request.clauses.map((clause) => [...clause]),
        previous: [...request.blocked],
        maxResults: 1,
        conflictLimit: request.conflictLimit,
      };
      return new Promise<SolveOutcome>((resolve, reject) => {
        let key: number | undefined;
        settle = (message) => {
          if (message instanceof Error) { settle = undefined; reject(message); return; }
          if (message.jobId !== query.jobId) return;
          if (message.kind === 'candidate') { key = message.key; return; }
          settle = undefined;
          if (message.kind === 'error') reject(new Error(`The lab’s SAT solver refused the question: ${message.error}`));
          else if (message.status === 'UNSAT') resolve({ status: 'UNSAT' });
          else if (message.status === 'UNKNOWN') resolve({ status: 'UNKNOWN' });
          else if (key !== undefined) resolve({ status: 'SAT', key });
          else reject(new Error('The lab’s SAT solver ended without an answer.'));
        };
        worker!.postMessage(query);
      });
    },
    dispose(): void {
      worker?.terminate();
      worker = undefined;
      settle?.(new Error('The game ended.'));
      settle = undefined;
    },
  };
}
