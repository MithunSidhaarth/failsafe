# Failsafe

A trust-and-fallback layer for a smart city's actuators: a remote command has to be authentic and fresh,
and when it is not, the gate falls back to the position its own physics say is safe.

Built for Hacker Town (BMSCE IEEE Student Branch, IEEE Week 2026) · Track 2, Smart City IoT ·
Problem Statement 4, Protecting the City's Data.

## The problem

An actuator the network can reach, an attacker can reach too. The link that carries commands is the same
link that dies in a storm, at the moment control matters most. So every gate faces two failures at once:
the command it receives may be forged, replayed or stale, and the command it needs may never arrive.
Encrypting telemetry fixes neither. The attack, and the damage, land on the actuator.

## The rule

No action without a fresh, authentic command. On any doubt, fall to a locally verifiable safe position.

How the Guard decides (`Engine._deliver` and `Engine.step` in `shared/engine.js`):

| Signal | What the Guard does |
| --- | --- |
| tag does not match | reject, log the decision |
| stale epoch, or the command's validity window has passed | reject, log the decision |
| no valid command for 6 ticks | move to the physics-safe position, then safe-hold there |

What the demo actually implements:

- **Offline command authentication.** A TESLA-style one-way key chain: the Guard holds only the chain
  commitment and accepts an epoch key once it hashes back to that root. No key server, no cloud to trust.
- **Freshness.** A per-gate last-seen epoch plus a per-command validity window (`validUntil`), so a
  command that arrives late is not obeyed.
- **A physics-safe default.** `safePos()` derives the fallback position from the gate's own basin level:
  open to drain when the basin is high, nearly shut when it is low. The safe state is computed on the
  actuator, not received from the network.
- **A black box.** Every rejection and every isolated fallback is written to the decision log in the
  console, so the city can see what a gate did while it was dark.

Scope notes, so nothing here is overstated: the demo's tag is a fast 32-bit keyed hash standing in for
HMAC-SHA256 (see the comment at the top of `shared/engine.js`), and the black-box log lives in memory,
not yet in a persisted, hash-chained ledger. Both are on the roadmap below.

## Run it

Standalone, no install (the engine runs in the browser):

```
open demo/standalone.html
```

Full stack, authoritative engine on the server with the console over WebSocket:

```
cd backend && npm install && npm start
# then open http://localhost:8787/?live=1
```

In the console, `Inject forged open`, `Replay old command`, `Zone outage` and `Monsoon surge` put the two
cities under the same event stream. The metric is `unsafe-actuation-seconds`, the total time any gate
spent in a dangerous state.

## Layout

```
shared/engine.js      simulation engine + Guard: key chain, tag check, freshness, safe envelope
frontend/             console UI: two cities, live metric, attack controls, decision log
backend/src/server.js authoritative engine, WebSocket stream, static server
demo/standalone.html  self-contained build of the console
```

The engine is one framework-free file so every team member can read, explain and change any part of it.

## Roadmap

- Real HMAC-SHA256 tags (Web Crypto / node:crypto) instead of the demo hash
- Per-gate counters and a tighter validity window, so a command lost in transit cannot be replayed
  inside its window
- Persisted, hash-chained black-box ledger, reconciled across gates after a blackout
- MCU firmware port over LoRaWAN
- Multi-utility policy editor (water, power, traffic)

## Team

Team Byte Me, Hacker Town Round 1. AI tools (Claude, Copilot) were used to accelerate; we write and can
explain every line.

## License

MIT, see `LICENSE`.
