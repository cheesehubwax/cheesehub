# Checkpoint builder rules

- Immutable month-start baseline in integer units on its own data branch; the builder writes only when all hosts complete, two reads agree and indexed ≤ eosio.null balance with a non-growing unindexed remainder; never weaken to a tolerance, since history cannot change and a mismatch means a missing record.
- Import only src/lib/nullBreakdownCore and hyperionCursor (dependency-free), so the workflow runs without installing the app.
