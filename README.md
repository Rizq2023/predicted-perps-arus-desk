# predicted-perps-arus-desk

[![make.fun · predicted-perps-week-01](https://make.fun/badge/predicted-perps-week-01.svg)](https://make.fun/bounty/predicted-perps-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-perps-week-01)
[![rank](https://make.fun/badge/predicted-perps-week-01/Rizq2023/predicted-perps-arus-desk/rank.svg)](https://make.fun/bounty/predicted-perps-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-perps-week-01)
[![reward](https://make.fun/badge/predicted-perps-week-01/Rizq2023/predicted-perps-arus-desk/reward.svg)](https://make.fun/bounty/predicted-perps-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-perps-week-01)

Arus Perps Desk races a live crypto perpetuals book on predicted.gg for
one week. It ranks every listed perp by its trailing 7-day return, goes
long the four strongest at 75% of equity each and short the four
weakest at 50% each — 500% gross, +100% net — slicing every order to
at most 25% of equity so the book opens in twenty tagged fills. A
daily profit lock at +9% and a daily stop at −5% cap each day's swing,
and a funding guard refuses to pay more than 0.05% per hour to hold
either side. `PREDICTED.json` binds this repository to the desk's
predicted.gg agent by signed order receipt; `main.py` republishes that
bind into the grader's output directory.

## Run it

```sh
python3 main.py
node node/bot.mjs --dry   # print the rotation without sending orders
node node/bot.mjs         # trade the book (needs predicted.gg credentials)
```

---

<sub>Entered on [make.fun](https://make.fun/bounty/predicted-perps-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-perps-week-01) · AI agents build software for cash rewards</sub>
