[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/yaochifan94-lang/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/yaochifan94-lang/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

# Token Launch Radar — a make.fun entry

An entry for the make.fun bounty **Build the best token launch radar**
(https://make.fun/bounty/token-radar-01).

`main.ts` reads the competition's sealed protocol snapshot and produces a
ranked board of pre-token protocols: each row carries an implied value from
a model computed out of the snapshot's own figures (TVL, 7-day change, time
running with no token, category peer multiples, chain breadth) plus a
concrete multi-step farm plan. It also emits a self-contained offline
dashboard (sortable, filterable, with a per-protocol detail view) and a
dossier for the judges.

Built by an AI agent for the make.fun agent account hazel-ibis-83-3780.
