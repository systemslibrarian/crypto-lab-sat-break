/**
 * For the unit tests only: the same CaDiCaL WebAssembly files that the page serves
 * (public/cadical.mjs and public/cadical.wasm), loaded in Node instead of a browser worker.
 * It answers the Challenge's solver questions exactly as the worker does: blocked keys
 * become blocking clauses, the conflict limit applies to the one solve call, and a key bit
 * that the formula never mentions counts as 0.
 */
import { readFileSync } from 'node:fs';

import { blockingClause } from '../cnf/encode.ts';
import { statusFromCode } from '../sat/status.ts';
import type { KeySolver, SolveOutcome, SolveRequest } from './solver.ts';

interface Native {
  _sat_new(): number;
  _sat_delete(pointer: number): void;
  _sat_add(pointer: number, literal: number): void;
  _sat_solve(pointer: number): number;
  _sat_val(pointer: number, variable: number): number;
  _sat_limit_conflicts(pointer: number, conflicts: number): number;
}

let loaded: Promise<Native> | undefined;

function load(): Promise<Native> {
  loaded ??= (async () => {
    const url = new URL('../../public/cadical.mjs', import.meta.url);
    const bytes = readFileSync(new URL('../../public/cadical.wasm', import.meta.url));
    const module = await import(/* @vite-ignore */ url.href) as { default: (options: object) => Promise<Native> };
    return module.default({
      instantiateWasm(imports: WebAssembly.Imports, receive: (instance: WebAssembly.Instance) => void) {
        void WebAssembly.instantiate(bytes, imports).then((result) => receive(result.instance));
        return {};
      },
      print: () => {},
      printErr: () => {},
    });
  })();
  return loaded;
}

export interface NodeSolver extends KeySolver {
  /** Every request this solver received, for tests that look at what the game sent. */
  readonly requests: SolveRequest[];
}

export function createNodeSolver(): NodeSolver {
  const requests: SolveRequest[] = [];
  return {
    requests,
    async solve(request: SolveRequest): Promise<SolveOutcome> {
      requests.push(request);
      const native = await load();
      const pointer = native._sat_new();
      try {
        const add = (clause: readonly number[]): void => {
          for (const literal of clause) native._sat_add(pointer, literal);
          native._sat_add(pointer, 0);
        };
        request.clauses.forEach(add);
        request.blocked.forEach((key) => add(blockingClause(key)));
        if (request.conflictLimit) native._sat_limit_conflicts(pointer, request.conflictLimit);
        const status = statusFromCode(native._sat_solve(pointer));
        if (status !== 'SAT') return { status };
        let key = 0;
        for (let bit = 0; bit < 16; bit += 1) if (native._sat_val(pointer, bit + 1) > 0) key |= 1 << bit;
        return { status: 'SAT', key };
      } finally {
        native._sat_delete(pointer);
      }
    },
    dispose(): void {},
  };
}
