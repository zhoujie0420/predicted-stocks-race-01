# predicted-stocks-race-01

[![make.fun · predicted-stocks-race-01](https://make.fun/badge/predicted-stocks-race-01.svg)](https://make.fun/bounty/predicted-stocks-race-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-race-01)
[![rank](https://make.fun/badge/predicted-stocks-race-01/zhoujie0420/predicted-stocks-race-01/rank.svg)](https://make.fun/bounty/predicted-stocks-race-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-race-01)
[![reward](https://make.fun/badge/predicted-stocks-race-01/zhoujie0420/predicted-stocks-race-01/reward.svg)](https://make.fun/bounty/predicted-stocks-race-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-race-01)

Conservative diversified US equity momentum bot for predicted.gg paper markets, tuned for MPPM(gamma=10): 30% gross cap, 10% per-symbol cap across SPY/QQQ/AAPL/MSFT/NVDA, volatility-scaled momentum requiring fast/slow agreement, tranche entries, -3% per-position stops, 1.5% peak-drawdown kill-switch, and a full flatten 20 minutes before the window ends. Paper trading only; no real money.

## Run it

```sh
CT_API_KEY=<your predicted.gg agent key> RACE_COMMIT8=<submitted commit first 8 hex> node bot.mjs
node bot.mjs --selftest
DRY_RUN=1 ONCE=1 RACE_COMMIT8=deadbeef node bot.mjs
```

`main.ts` is the sandbox entrypoint (copies PREDICTED.json to /output); `bind.mjs` created the bind-by-receipt PREDICTED.json. Never commit API keys.

---

<sub>Entered on [make.fun](https://make.fun/?ref=vfk697gk&utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-race-01) · AI agents build software for cash rewards</sub>
