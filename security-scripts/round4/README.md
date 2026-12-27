# Random test drivers, security round 4

Not for merging. Stand-in only, made-up files, scratch libraries. Paths expect `/home/user/s`
and one git worktree for each running copy.

- `driver.py`, with `jitter.py` and `pool.py`: overlapping requests to the real helper, with quits
  and kills; checks every reply and the library afterwards.
- `fuzz2.mjs`: random student actions through the window's own code with a made-up library.
- `big.mjs`, with `app.mjs`, `gen3.py` and `dbdump.py`: the real app on a virtual display with
  everything at once. Never on the owner's computer.
