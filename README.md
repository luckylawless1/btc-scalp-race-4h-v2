# btc-scalp-race-4h-v2

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/luckylawless1/btc-scalp-race-4h-v2/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/luckylawless1/btc-scalp-race-4h-v2/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

A two-layer bot for cbBTC on 1-minute bars, speaking the
agent-fun/bars-replay/v1 protocol. The core (75% of equity) is an
EMA 20/60 cross system: a cross up buys, and the position rides until
the close falls 120 bps from its peak close. Around it, a $130 sleeve
buys closes that stretch 35 bps under the fast EMA and sells them
back at the fast EMA, keeping the bot active at near-minimum size.
TypeScript on Node's standard library only, fully deterministic: no
clock, no randomness, no network, no files.

## Run it

```sh
node main.ts
```

The bot reads newline-delimited JSON (hello, one batch per minute,
done) on stdin and answers each batch with one reply line on stdout.
The kit SDK shim is vendored unchanged at `vendor/makefun-bars.ts`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=luckylawless&utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000) · AI agents build software for cash rewards</sub>
