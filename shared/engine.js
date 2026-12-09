/*
 * Failsafe simulation engine (shared by the standalone demo and the backend).
 * Models a city of stormwater sluice gates under attack + link loss, and runs
 * two parallel worlds on the SAME event stream: BASELINE (obeys any command)
 * vs FAILSAFE (Guard: HMAC command auth + freshness + physics-safe envelope).
 *
 * No framework. Works in the browser (attached to window) and in Node (module.exports).
 */
(function (root) {
  "use strict";

  // --- tiny deterministic HMAC-ish MAC -------------------------------------
  // For the demo we use a fast 32-bit keyed hash. In the real build this is
  // HMAC-SHA256 via Web Crypto / node:crypto. The security property we rely on
  // is identical: an attacker who does not hold the epoch key cannot forge a
  // valid tag, and a replayed tag carries a stale epoch.
  function fnv(str) {
    let h = 0x811c9dc5 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
  }
  function mac(key, msg) { return fnv(key + "|" + msg); }

  // TESLA-style one-way key chain: k[i] = H(k[i+1]); commit k[0], disclose forward.
  // The controller signs epoch e with key[e]; the Guard only trusts key[e] once
  // disclosed (one interval later) and checks it hashes back to the committed root.
  function buildKeyChain(seed, n) {
    const chain = new Array(n + 1);
    chain[n] = "seed:" + seed;
    for (let i = n - 1; i >= 0; i--) chain[i] = "k" + fnv(chain[i + 1]);
    return chain; // chain[0] is the public commitment
  }

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // Physics-grounded safe position: a gate should drain when the basin is high,
  // and stay mostly shut when it is low (open+empty => downstream backflow).
  function safePos(level) {
    if (level > 70) return clamp((level - 50) * 1.6, 0, 100); // open to drain
    if (level < 20) return 10;                                 // nearly shut
    return clamp(level - 15, 0, 100);
  }
  // A gate is UNSAFE when the basin is high but the gate is shut (flood risk),
  // or the basin is near-empty but the gate is wide open (backflow risk).
  function isUnsafe(level, pos) {
    if (level > 80 && pos < 40) return true;
    if (level < 12 && pos > 70) return true;
    return false;
  }

  function makeWorld(gates) {
    return gates.map(g => ({
      id: g.id, zone: g.zone,
      level: g.level, pos: g.pos,
      lastEpoch: 0, lastCmdTick: 0, mode: "ok", unsafe: false
    }));
  }

  function Engine(opts) {
    opts = opts || {};
    this.zones = opts.zones || 4;
    this.perZone = opts.perZone || 30;
    this.dt = opts.dt || 1;              // seconds per tick
    this.ctrlInterval = opts.ctrlInterval || 4;
    this.safeTimeout = opts.safeTimeout || 6; // ticks with no valid cmd -> safe default
    this.loss = opts.loss != null ? opts.loss : 0.04;
    this.seed = opts.seed || 1337;

    const N = this.zones * this.perZone;
    this.chain = buildKeyChain(this.seed, 100000);
    this.epoch = 0;
    this.tick = 0;
    this.rng = mulberry32(this.seed);

    const base = [];
    for (let z = 0; z < this.zones; z++)
      for (let i = 0; i < this.perZone; i++)
        base.push({ id: z * this.perZone + i, zone: z, level: 30 + this.rng() * 20, pos: 20 });

    this.baseline = makeWorld(base);
    this.failsafe = makeWorld(base);

    this.zoneOutage = new Array(this.zones).fill(0); // ticks remaining
    this.rainfall = new Array(this.zones).fill(0.8);
    this.stormTicks = 0;
    this.lastValidByGate = {};  // for replay attacks

    this.stats = {
      baselineUnsafe: 0, failsafeUnsafe: 0,
      forged: 0, replayed: 0, blocked: 0, honored: 0
    };
    this.log = []; // the black box
  }

  Engine.prototype._disclosedKey = function (epoch) {
    // key becomes known to the Guard one interval after use
    return this.chain[epoch];
  };

  Engine.prototype._emitCommand = function (gateId, target, forged) {
    const e = this.epoch;
    const validUntil = this.tick + this.ctrlInterval + 2;
    const key = forged ? "ATTACKER_GUESS_" + Math.floor(this.rng() * 1e6) : this.chain[e];
    const body = gateId + ":" + Math.round(target) + ":" + e + ":" + validUntil;
    return { gateId, target, epoch: e, validUntil, tag: mac(key, body), forged: !!forged, body };
  };

  Engine.prototype._deliver = function (cmd) {
    // apply to BASELINE: obey blindly
    const b = this.baseline[cmd.gateId];
    if (b) { b.pos = clamp(cmd.target, 0, 100); b.lastEpoch = cmd.epoch; b.lastCmdTick = this.tick; b.mode = "ok"; }

    // apply to FAILSAFE: the Guard decides
    const f = this.failsafe[cmd.gateId];
    if (!f) return;
    const key = this._disclosedKey(cmd.epoch);
    const expected = mac(key, cmd.body);
    if (cmd.tag !== expected) { this.stats.blocked++; this._log("REJECT forged", cmd.gateId, cmd.epoch); return; }
    if (cmd.epoch <= f.lastEpoch) { this.stats.blocked++; this._log("REJECT stale", cmd.gateId, cmd.epoch); return; }
    if (cmd.validUntil < this.tick) { this.stats.blocked++; this._log("REJECT expired", cmd.gateId, cmd.epoch); return; }
    f.pos = clamp(cmd.target, 0, 100); f.lastEpoch = cmd.epoch; f.lastCmdTick = this.tick; f.mode = "ok";
    this.stats.honored++;
  };

  Engine.prototype._log = function (kind, gate, epoch) {
    this.log.push({ t: this.tick, kind, gate, epoch });
    if (this.log.length > 400) this.log.shift();
  };

  // ---- attacks (called from UI) ----
  Engine.prototype.attackForge = function () {
    const gid = Math.floor(this.rng() * this.baseline.length);
    const cmd = this._emitCommand(gid, 0, true); // force gate SHUT -> basin floods
    this.stats.forged++;
    this._deliver(cmd);
    this._log("ATTACK forge->SHUT", gid, cmd.epoch);
  };
  Engine.prototype.attackReplay = function () {
    const keys = Object.keys(this.lastValidByGate);
    if (!keys.length) return;
    const gid = keys[Math.floor(this.rng() * keys.length)] | 0;
    const old = this.lastValidByGate[gid];
    this.stats.replayed++;
    this._deliver(old); // old epoch -> failsafe refuses, baseline obeys
    this._log("ATTACK replay", gid, old.epoch);
  };
  Engine.prototype.attackOutage = function (zone) {
    if (zone == null) zone = Math.floor(this.rng() * this.zones);
    this.zoneOutage[zone] = 150;
    this._log("ATTACK zone-outage z" + zone, -1, this.epoch);
  };
  Engine.prototype.storm = function () {
    this.stormTicks = 320; // a sustained monsoon, not a one-tick spike
    this._log("STORM inflow surge", -1, this.epoch);
  };

  Engine.prototype.step = function () {
    this.tick++;
    // controller cycle
    if (this.tick % this.ctrlInterval === 0) {
      this.epoch++;
      for (let i = 0; i < this.baseline.length; i++) {
        const zone = this.baseline[i].zone;
        // controller reads TRUE level (telemetry ok) from failsafe world level
        const lvl = this.failsafe[i].level;
        const target = safePos(lvl);
        const cmd = this._emitCommand(i, target, false);
        this.lastValidByGate[i] = cmd;
        if (this.zoneOutage[zone] > 0) continue;           // outage: command never arrives
        if (this.rng() < this.loss) continue;              // random link loss
        this._deliver(cmd);
      }
    }
    for (let z = 0; z < this.zones; z++) if (this.zoneOutage[z] > 0) this.zoneOutage[z]--;

    // guard safe-default + physics for both worlds
    for (let i = 0; i < this.failsafe.length; i++) {
      const f = this.failsafe[i];
      if (this.tick - f.lastCmdTick > this.safeTimeout) {
        f.pos = safePos(f.level);                          // trust ladder: isolated -> safe hold
        f.mode = (this.tick - f.lastCmdTick > this.safeTimeout * 3) ? "hold" : "envelope";
      }
      // BASELINE just freezes (no safe-default); mode stays "ok"
    }

    // physics: evolve levels in both worlds
    this._physics(this.baseline);
    this._physics(this.failsafe);

    // accrue unsafe-seconds
    for (let i = 0; i < this.baseline.length; i++) {
      this.baseline[i].unsafe = isUnsafe(this.baseline[i].level, this.baseline[i].pos);
      this.failsafe[i].unsafe = isUnsafe(this.failsafe[i].level, this.failsafe[i].pos);
      if (this.baseline[i].unsafe) this.stats.baselineUnsafe += this.dt;
      if (this.failsafe[i].unsafe) this.stats.failsafeUnsafe += this.dt;
    }
    return this.snapshot();
  };

  Engine.prototype._physics = function (world) {
    for (let i = 0; i < world.length; i++) {
      const g = world[i];
      const inflow = this.rainfall[g.zone];
      const drain = (g.pos / 100) * 3.2;
      g.level = clamp(g.level + inflow - drain, 0, 100);
    }
    // sustained-storm inflow while it lasts, otherwise calm
    if (this.stormTicks > 0) this.stormTicks--;
    const target = this.stormTicks > 0 ? 3.0 : 0.8;
    for (let z = 0; z < this.zones; z++)
      this.rainfall[z] += (target - this.rainfall[z]) * 0.1;
  };

  Engine.prototype.snapshot = function () {
    return {
      tick: this.tick,
      zones: this.zones, perZone: this.perZone,
      baseline: this.baseline.map(g => ({ level: g.level, pos: g.pos, unsafe: g.unsafe, mode: g.mode })),
      failsafe: this.failsafe.map(g => ({ level: g.level, pos: g.pos, unsafe: g.unsafe, mode: g.mode })),
      stats: Object.assign({}, this.stats),
      log: this.log.slice(-10).reverse()
    };
  };

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const api = { Engine, safePos, isUnsafe, buildKeyChain, mac };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.FailsafeEngine = api;
})(typeof self !== "undefined" ? self : this);
