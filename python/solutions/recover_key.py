SBOX = [0xE, 0x4, 0xD, 0x1, 0x2, 0xF, 0xB, 0x8, 0x3, 0xA, 0x6, 0xC, 0x5, 0x9, 0x0, 0x7]
PERM = [7, 3, 6, 2, 5, 1, 4, 0]  # bit i moves to bit PERM[i]
ROUNDS = 4

KEY = list(range(1, 17))      # master-key bit i is variable i + 1
PLAIN = list(range(17, 25))   # plaintext bit i
CIPHER = list(range(25, 33))  # ciphertext bit i


def round_key(r):
    """The 8 key variables of round key r: the master key rotated left by 4 * r bits, low byte.
    After the rotation, bit i of the round key is master-key bit (i - 4 * r) mod 16."""
    return [KEY[(i - 4 * r) % 16] for i in range(8)]


def recover(oracle) -> int:
    clauses = []
    next_free = [33]

    def new_variables(count):
        first = next_free[0]
        next_free[0] += count
        return list(range(first, first + count))

    def xor(a, b, z):
        """Four clauses that allow only z = a XOR b."""
        clauses.extend([[a, b, -z], [a, -b, z], [-a, b, z], [-a, -b, -z]])

    def sbox(x, y):
        """y = SBOX[x] for 4 input and 4 output variables. For each input value v there is one
        clause per output bit: "x is not v, or output bit j has the value SBOX[v] gives it"."""
        for v in range(16):
            x_is_not_v = [-x[i] if v >> i & 1 else x[i] for i in range(4)]
            for j in range(4):
                clauses.append(x_is_not_v + [y[j] if SBOX[v] >> j & 1 else -y[j]])

    state = PLAIN
    for r in range(ROUNDS):
        mixed = new_variables(8)
        for i in range(8):
            xor(state[i], round_key(r)[i], mixed[i])  # XOR the round key
        out = new_variables(8)
        sbox(mixed[:4], out[:4])  # low half
        sbox(mixed[4:], out[4:])  # high half
        if r < ROUNDS - 1:
            state = [0] * 8
            for i in range(8):
                state[PERM[i]] = out[i]  # moving bits needs no clauses: only new names
        else:
            state = out
    for i in range(8):
        xor(state[i], round_key(ROUNDS)[i], CIPHER[i])  # the last key gives the ciphertext

    # Two pairs leave about one wrong key on average, so a key that fits them can still be
    # wrong. Check each key on the withheld pairs. If it fails, leave it out and ask again.
    # 12 attempts with 2 calls each use the whole budget of 24 calls.
    blocked = []
    for attempt in range(12):
        key = oracle.solve(clauses, blocked)
        if key is None:  # no other key fits the observed pairs
            break
        fit = oracle.check(key)
        print(f"attempt {attempt + 1}: key {key:04X} fits {fit}")
        if fit["withheld"] == 8:
            return key
        blocked.append(key)
    return blocked[0] if blocked else 0  # no key passed: the game needs an answer, but it loses
