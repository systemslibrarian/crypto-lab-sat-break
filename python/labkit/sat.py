"""A small SAT solver, written for this classroom game only. You do not need to read it.

On the page, the game asks the lab's CaDiCaL solver. This kit cannot run CaDiCaL, so it asks
this solver instead. It answers the same question with the same three answers (a satisfying
assignment, "no assignment exists", or "gave up at the conflict limit"), but it is much slower
and it may choose a different assignment when several exist.

It is a plain CDCL solver: two watched literals per clause, conflict-driven clause learning
(first UIP), activity-based branching that tries the 16 key variables first, phase saving and
Luby restarts. Standard library only.
"""

import heapq


class ConflictLimit(Exception):
    """The solver stopped at its conflict limit without an answer (CaDiCaL's UNKNOWN)."""


def solve(clauses, variable_count, conflict_limit=None):
    """Return {variable: bool} for a satisfying assignment, or None when there is none.

    `clauses` is a list of lists of nonzero ints in DIMACS style: 3 means variable 3 is true,
    -3 means it is false. Raises ConflictLimit after `conflict_limit` conflicts.
    """
    n = variable_count
    # Literal codes: variable v true is 2v, false is 2v + 1. code ^ 1 is the negation.
    value = [0] * (2 * n + 2)  # 1 true, -1 false, 0 open, indexed by literal code
    level = [0] * (n + 1)
    reason = [None] * (n + 1)
    watches = [[] for _ in range(2 * n + 2)]  # watches[l]: clauses that watch literal l
    trail = []
    starts = []  # trail position where each decision level starts
    activity = [0.0] * (n + 1)
    saved = [False] * (n + 1)
    for v in range(1, min(n, 16) + 1):  # the master-key bits get a head start
        activity[v] = 1.0
    heap = [(-activity[v], v) for v in range(1, n + 1)]
    heapq.heapify(heap)
    bump = [1.0]

    def assign(code, why):
        value[code] = 1
        value[code ^ 1] = -1
        v = code >> 1
        level[v] = len(starts)
        reason[v] = why
        trail.append(code)

    for clause in clauses:
        codes = []
        for literal in clause:
            code = 2 * literal if literal > 0 else 1 - 2 * literal
            if code not in codes:
                codes.append(code)
        if any(code ^ 1 in codes for code in codes):
            continue  # always true
        if not codes:
            return None
        if len(codes) == 1:
            if value[codes[0]] == -1:
                return None
            if value[codes[0]] == 0:
                assign(codes[0], None)
            continue
        watches[codes[0]].append(codes)
        watches[codes[1]].append(codes)

    head = [0]

    def propagate():
        while head[0] < len(trail):
            false = trail[head[0]] ^ 1
            head[0] += 1
            listed = watches[false]
            i = j = 0
            end = len(listed)
            while i < end:
                clause = listed[i]
                i += 1
                if clause[0] == false:
                    clause[0], clause[1] = clause[1], false
                first = clause[0]
                if value[first] == 1:
                    listed[j] = clause
                    j += 1
                    continue
                for k in range(2, len(clause)):
                    other = clause[k]
                    if value[other] != -1:
                        clause[1], clause[k] = other, false
                        watches[other].append(clause)
                        break
                else:
                    listed[j] = clause
                    j += 1
                    if value[first] == -1:
                        while i < end:
                            listed[j] = listed[i]
                            j += 1
                            i += 1
                        del listed[j:]
                        return clause
                    assign(first, clause)
            del listed[j:]
        return None

    def raise_activity(v):
        activity[v] += bump[0]
        if activity[v] > 1e100:
            for u in range(1, n + 1):
                activity[u] *= 1e-100
            bump[0] *= 1e-100
        heapq.heappush(heap, (-activity[v], v))

    seen = bytearray(n + 1)

    def analyze(conflict):
        """First-UIP learning: return the learned clause and the level to jump back to."""
        learned = [0]
        open_here = 0
        current = len(starts)
        index = len(trail) - 1
        code = None
        while True:
            for other in conflict:
                if code is not None and other == code:
                    continue
                v = other >> 1
                if not seen[v] and level[v] > 0:
                    seen[v] = 1
                    raise_activity(v)
                    if level[v] == current:
                        open_here += 1
                    else:
                        learned.append(other)
            while not seen[trail[index] >> 1]:
                index -= 1
            code = trail[index]
            index -= 1
            v = code >> 1
            seen[v] = 0
            open_here -= 1
            if open_here == 0:
                break
            conflict = reason[v]
        learned[0] = code ^ 1
        for other in learned[1:]:
            seen[other >> 1] = 0
        if len(learned) == 1:
            return learned, 0
        deepest = max(range(1, len(learned)), key=lambda at: level[learned[at] >> 1])
        learned[1], learned[deepest] = learned[deepest], learned[1]
        return learned, level[learned[1] >> 1]

    def backtrack(to_level):
        if len(starts) <= to_level:
            return
        for position in range(len(trail) - 1, starts[to_level] - 1, -1):
            code = trail[position]
            v = code >> 1
            value[code] = value[code ^ 1] = 0
            reason[v] = None
            saved[v] = not code & 1
            heapq.heappush(heap, (-activity[v], v))
        del trail[starts[to_level]:]
        del starts[to_level:]
        head[0] = len(trail)

    def luby(i):
        size, step = 1, 0
        while size < i + 1:
            step += 1
            size = 2 * size + 1
        while size - 1 != i:
            size = (size - 1) >> 1
            step -= 1
            i %= size
        return 1 << step

    if propagate() is not None:
        return None
    conflicts = 0
    restarts = 0
    until_restart = 100 * luby(restarts)
    while True:
        conflict = propagate()
        if conflict is not None:
            if not starts:
                return None
            conflicts += 1
            if conflict_limit is not None and conflicts > conflict_limit:
                raise ConflictLimit(f"no answer after {conflict_limit} conflicts")
            learned, back = analyze(conflict)
            backtrack(back)
            if len(learned) == 1:
                assign(learned[0], None)
            else:
                watches[learned[0]].append(learned)
                watches[learned[1]].append(learned)
                assign(learned[0], learned)
            bump[0] /= 0.95
            until_restart -= 1
            continue
        if until_restart <= 0:
            restarts += 1
            until_restart = 100 * luby(restarts)
            backtrack(0)
            continue
        chosen = 0
        while heap:
            score, v = heapq.heappop(heap)
            if value[2 * v] == 0 and -score == activity[v]:
                chosen = v
                break
        if chosen == 0:
            chosen = next((v for v in range(1, n + 1) if value[2 * v] == 0), 0)
            if chosen == 0:
                return {v: value[2 * v] == 1 for v in range(1, n + 1)}
        starts.append(len(trail))
        assign(2 * chosen if saved[chosen] else 2 * chosen + 1, None)
