# The lab's toy cipher: 8-bit block, 16-bit master key, 4 rounds.
#   Each round: XOR a round key, S-box on both 4-bit halves, then move the bits.
#   The last round does not move the bits. At the end, XOR one more round key.
#   Round key r is the low byte of the master key rotated left by 4 * r bits:
#   the rounds use r = 0, 1, 2, 3, and the end uses r = 4.
SBOX = [0xE, 0x4, 0xD, 0x1, 0x2, 0xF, 0xB, 0x8, 0x3, 0xA, 0x6, 0xC, 0x5, 0x9, 0x0, 0x7]
PERM = [7, 3, 6, 2, 5, 1, 4, 0]  # bit i moves to bit PERM[i]
ROUNDS = 4

# The variable numbers the solver understands. Bit 0 is the lowest bit.
KEY = list(range(1, 17))      # master-key bit i is variable i + 1
PLAIN = list(range(17, 25))   # plaintext bit i
CIPHER = list(range(25, 33))  # ciphertext bit i
# Your own helper variables start at 33.


def recover(oracle) -> int:
    clauses = []  # each clause is a list of literals: 5 means "variable 5 is true", -5 "false"
    next_free = [33]

    def new_variables(count):
        first = next_free[0]
        next_free[0] += count
        return list(range(first, first + count))

    def xor(a, b, z):
        """Four clauses that allow only z = a XOR b."""
        clauses.extend([[a, b, -z], [a, -b, z], [-a, b, z], [-a, -b, -z]])

    # TODO: add clauses that say "PLAIN encrypted under KEY gives CIPHER".
    # The game copies them for each observed pair and fills in that pair's bits.
    # For now there are no clauses, so the solver may choose any key. Such a key almost
    # never fits the observed pairs, so solve() returns None.

    key = oracle.solve(clauses, [])  # a key that fits both observed pairs, or None
    if key is None:
        print("solve() returned None: it has no key that fits the observed pairs")
        return 0  # the game needs an answer, but this one loses
    print(f"key {key:04X} fits {oracle.check(key)}")
    return key
