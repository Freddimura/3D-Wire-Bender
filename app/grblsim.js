/* Wire Bender: a small virtual GRBL 1.1 with 4 axes (no DOM; also runs in Node).
   Used by Control › Try the simulator and by tests/grblsim.test.js. Keep it behaving like Rabbit GRBL:
   the app's homing, streaming, feed hold and probe logic are tested against it.
   new SimGrbl(out, {now, manual, wire}): out(text) receives everything the board sends;
   manual = no timers (call tick() yourself, boot banner sent at once); now() = clock in ms; wire() = inlet sensor;
   homeToTravel = $H leaves machine zero where stock GRBL 1.1 does, at the far end of the travel: an axis homed
   toward − then stands at $27 − its max travel ($131–$133), not at 0 (builds with HOMING_FORCE_SET_ORIGIN);
   rabbit = answer where Rabbit GRBL 1.6.2 differs from stock GRBL 1.1, as its source says (SourceRabbit/RabbitGRBL
   v1.6.2, not seen on a board yet): the welcome line "Rabbit GRBL v1.6.2 Build 20260322", $I without a firmware
   name or buffer sizes, a 256-byte receive buffer, $H seeking 1.1 × the max travel and leaving Y, Z and A at
   Home/Mpos (0) plus the pull-off ($27). */
(function (root) {
  'use strict';
  const AXK = ['X', 'Y', 'Z', 'A', 'B', 'C'];
  /* stock GRBL 1.1 and Rabbit GRBL 1.6.2: the welcome line, the $I answer, the receive buffer in bytes, and how
     far $H seeks as a factor of the max travel (HOMING_AXIS_SEARCH_SCALAR) */
  const STOCK = {
      welcome: "Grbl 1.1h ['$' for help]",
      info: '[VER:1.1h.20190825:Wire bender simulator]\r\n[OPT:V,15,128]',
      rx: 128,
      seek: 1.5,
    },
    RABBIT = {
      welcome: 'Rabbit GRBL v1.6.2 Build 20260322',
      info: '[VER:1.1h.20260322]\r\n[OPT:MPH]',
      rx: 256,
      seek: 1.1,
    };
  class SimGrbl {
    constructor(out, opt = {}) {
      this.out = out;
      this.opt = opt;
      this.now = opt.now || (() => performance.now());
      this.n = 4;
      this.pos = [0, 0, 0, 0, 0, 0];
      /* machine position of the home points: 0 until a $H with homeToTravel moves machine zero */
      this.homeAt = [0, 0, 0, 0, 0, 0];
      this.g54 = [0, 0, 0, 0, 0, 0];
      this.g92 = [0, 0, 0, 0, 0, 0];
      this.wcoNow = true;
      this.waitM0 = false;
      /* the E-stop on LIM X, pressed or released from outside (the tests, the feed monitor's simulator) */
      this.estop = false;
      this.abs = true;
      this.mode = 0;
      this.feed = 0;
      this.st = 'Idle';
      this.sub = '';
      this.plan = [];
      this.lines = [];
      this.rx = '';
      this.rxLost = 0;
      this.ov = [100, 100, 100];
      this.check = false;
      this.cnt = 0;
      this.home = null;
      this.S = {
        0: 10,
        1: 25,
        50: 0,
        51: 0,
        52: 0,
        53: 0,
        54: 0,
        55: 0,
        2: 0,
        3: 0,
        4: 0,
        5: 0,
        6: 0,
        10: 1,
        11: 0.01,
        12: 0.002,
        13: 0,
        20: 0,
        21: 0,
        22: 1,
        23: 14,
        24: 60,
        25: 600,
        26: 250,
        27: 2,
        30: 1000,
        31: 0,
        32: 0,
      };
      AXK.forEach((k, i) => {
        this.S[100 + i] = [66.2, 230.006, 88.889, 44.444, 80, 80][i];
        this.S[110 + i] = 3000;
        this.S[120 + i] = 200;
        this.S[130 + i] = 500;
        this.S[180 + i] = 0;
      });
      this.last = this.now();
      /* with homing on, a status query before the banner already says Alarm: the board never reports Idle first */
      if (+this.S[22]) this.st = 'Alarm';
      if (opt.manual) this.boot();
      else {
        this.timer = setInterval(() => this.tick(), 20);
        setTimeout(() => this.boot(), 250);
      }
      root.WBControl && (root.WBControl._sim = this);
    }
    /* wire at the inlet sensor: opt.wire() in tests, else the feed-monitor simulator; no source = wire present */
    wire() {
      const f = this.opt.wire || (root.WBFeed && root.WBFeed.simWire);
      return f ? !!f() : true;
    }
    /* which firmware's answers the board gives: opt.rabbit may be switched on a running simulator */
    get fw() {
      return this.opt.rabbit ? RABBIT : STOCK;
    }
    get wco() {
      return this.g54.map((v, i) => v + this.g92[i]);
    }
    boot() {
      /* power-up with homing on ($22=1): locked in Alarm until $H or $X (GRBL's HOMING_INIT_LOCK). The
         constructor set that state. Setting it again here undid a $X that arrived before the welcome line. */
      this.say('\r\n' + this.fw.welcome);
      this.say('[MSG:Simulator: no machine is attached]');
      if (this.st === 'Alarm') this.say("[MSG:'$H'|'$X' to unlock]");
    }
    say(s) {
      this.out(s + '\r\n');
    }
    stop() {
      clearInterval(this.timer);
    }
    input(bytes) {
      for (const b of bytes) {
        if (b === 0x3f) this.report();
        else if (b === 0x21) {
          if (this.st === 'Run') {
            this.st = 'Hold';
            this.sub = '1';
          } else if (this.st === 'Jog') this.jogCancel();
        } else if (b === 0x7e) {
          if (this.st === 'Hold') {
            const p = this.plan[0];
            if (p && p.pause && p.held) {
              this.plan.shift();
              this.waitM0 = false;
              this.say('ok');
            }
            this.st = this.plan.length ? 'Run' : 'Idle';
            this.sub = '';
          }
        } else if (b === 0x18) this.reset();
        else if (b === 0x85) this.jogCancel();
        else if (b >= 0x90 && b <= 0x94) {
          const d = { 0x90: 0, 0x91: 10, 0x92: -10, 0x93: 1, 0x94: -1 }[b];
          this.ov[0] = d === 0 ? 100 : Math.max(10, Math.min(200, this.ov[0] + d));
        } else if (b >= 0x95 && b <= 0x97) this.ov[1] = { 0x95: 100, 0x96: 50, 0x97: 25 }[b];
        else if (b < 0x80 && this.rxUsed() >= this.fw.rx) this.rxLost++;
        else if (b === 10) {
          this.lines.push(this.rx);
          this.rx = '';
          this.process();
        } else if (b !== 13 && b < 0x80) this.rx += String.fromCharCode(b);
      }
      this.process();
    }
    /* GRBL reads bytes out of its receive buffer as they come, except while it waits: planner full, homing, M0.
       Then they pile up in the buffer (lines not yet executed, each with its newline, and the line being received). */
    blocked() {
      return !!(this.home || this.waitM0 || this.plan.length >= 15);
    }
    rxUsed() {
      let n = this.lines.length || this.blocked() ? this.rx.length : 0;
      for (const l of this.lines) n += l.length + 1;
      return n;
    }
    jogCancel() {
      if (this.st === 'Jog' || this.plan.some((p) => p.jog)) {
        this.plan = this.plan.filter((p) => !p.jog);
        if (!this.plan.length) {
          this.st = 'Idle';
          this.sub = '';
        }
      }
    }
    reset() {
      const homing = !!this.home,
        /* a hold that is complete ("Hold:0") stands still: the reset then keeps the position, without an alarm */
        stopped = this.st === 'Hold' && this.sub === '0',
        moving =
          !homing &&
          (this.st === 'Run' || this.st === 'Jog' || (this.st === 'Hold' && !stopped)) &&
          this.plan.length;
      this.plan = [];
      this.lines = [];
      this.rx = '';
      this.home = null;
      this.waitM0 = false;
      this.g92 = [0, 0, 0, 0, 0, 0];
      this.wcoNow = true;
      this.abs = true;
      this.mode = 0;
      this.feed = 0;
      this.ov = [100, 100, 100];
      this.check = false;
      this.sub = '';
      this.st = homing || moving || this.st === 'Alarm' ? 'Alarm' : 'Idle';
      /* GRBL reports the alarm before the welcome line of the reset */
      if (homing) this.say('ALARM:6');
      else if (moving) this.say('ALARM:3');
      this.say('\r\n' + this.fw.welcome);
      if (this.st === 'Alarm') this.say("[MSG:'$H'|'$X' to unlock]");
    }
    /* CAD v3 sensors: wire on the probe input; Y/Z/A point targets (screw heads) read by inductive sensors.
       The home point sits $27 (pull-off) on the + side of each target's edge:
       Y active from there down (end of travel), Z over the zone width below it, A the same once per turn.
       Zone widths in degrees: opt.zones = {Z, A} (defaults: the narrow end of the design
       estimates, 6° and 5° in total). */
    zones() {
      return { Z: 6, A: 5, ...(this.opt.zones || {}) };
    }
    sw() {
      const p = this.pos.map((v, i) => v - this.homeAt[i]),
        o = +this.S[27] || 0,
        z = this.zones(),
        e = 1e-3,
        u = (((p[3] + o) % 360) + 360) % 360;
      return {
        Y: p[1] < -o - e,
        Z: p[2] < -o - e && p[2] > -o - z.Z,
        A: u > 360 - z.A && u < 360 - e,
      };
    }
    /* how far a homing seek toward − travels before axis i reaches its target (Infinity = never) */
    seekDist(i) {
      const p = this.pos[i] - this.homeAt[i],
        o = +this.S[27] || 0,
        z = this.zones();
      if (i === 1) return Math.max(0, p + o);
      if (i === 2) return p > -o - z.Z ? Math.max(0, p + o) : Infinity;
      if (i === 3) return (((p + o) % 360) + 360) % 360;
      return Infinity;
    }
    /* inputs as GRBL reports them: $5 inverts all limit inputs, $6 the probe (a wrong setting shows up as inputs that read active when they aren't); estop = E-stop on LIM X */
    pins() {
      const w = this.sw(),
        inv = +this.S[5] === 1,
        pi = +this.S[6] === 1,
        wire = this.wire(),
        f = (v) => (inv ? !v : v);
      return (
        (wire !== pi ? 'P' : '') +
        (f(!!this.estop) ? 'X' : '') +
        (f(w.Y) ? 'Y' : '') +
        (f(w.Z) ? 'Z' : '') +
        (f(w.A) ? 'A' : '')
      );
    }
    planned0() {
      for (let i = this.plan.length - 1; i >= 0; i--)
        if (this.plan[i].to) return this.plan[i].to.slice();
      return this.pos.slice();
    }
    process() {
      while (this.lines.length && !this.blocked()) {
        const l = this.lines.shift();
        const r = this.exec(l.replace(/\s+/g, '').toUpperCase());
        if (r != null) this.say(r);
      }
    }
    report() {
      const run = this.st === 'Run' || this.st === 'Jog';
      let s = `<${this.st}${this.sub !== '' ? ':' + this.sub : ''}|MPos:${this.pos
        .slice(0, this.n)
        .map((v) => v.toFixed(3))
        .join(',')}|FS:${run ? Math.round(this.curRate || 0) : 0},0`;
      if (this.cnt % 10 === 0 || this.wcoNow) {
        this.wcoNow = false;
        s += `|WCO:${this.wco
          .slice(0, this.n)
          .map((v) => v.toFixed(3))
          .join(',')}`;
      }
      if (this.cnt % 10 === 1) s += `|Ov:${this.ov.join(',')}`;
      {
        const pn = this.pins();
        if (pn) s += '|Pn:' + pn;
      }
      s += `|Bf:${15 - this.plan.length},${Math.max(0, this.fw.rx - 1 - this.rxUsed())}>`;
      this.cnt++;
      this.say(s);
    }
    exec(l) {
      if (!l) return 'ok';
      const alarmOK = /^\$(X|H|\$|I|G|#|N|C|\d+=)/.test(l) || l === '$';
      /* a jog is a $ command, so the alarm lock answers it with error:8 (not idle), not G-code's error:9 */
      if (this.st === 'Alarm' && l.startsWith('$J=')) return 'error:8';
      if (this.st === 'Alarm' && !alarmOK) return 'error:9';
      if (l === '$')
        return '[HLP:$$ $# $G $I $N $x=val $Nx=line $J=line $SLP $C $X $H ~ ! ? ctrl-x]\r\nok';
      const busy =
        this.st === 'Run' || this.st === 'Hold' || this.st === 'Jog' || this.st === 'Home';
      if (l === '$$') {
        if (busy) return 'error:8';
        return (
          Object.keys(this.S)
            .map(Number)
            .sort((a, b) => a - b)
            .map((k) => `$${k}=${Number.isInteger(this.S[k]) ? this.S[k] : this.S[k].toFixed(3)}`)
            .join('\r\n') + '\r\nok'
        );
      }
      if ((l === '$I' || l === '$#' || l === '$N') && busy) return 'error:8';
      if (l === '$I') return this.fw.info + '\r\nok';
      if (l === '$G')
        return `[GC:G${this.mode} G54 G17 G21 ${this.abs ? 'G90' : 'G91'} G94 M5 M9 T0 F${this.feed} S0]\r\nok`;
      if (l === '$#')
        return `[G54:${this.g54
          .slice(0, this.n)
          .map((v) => v.toFixed(3))
          .join(',')}]\r\n[G92:${this.g92
          .slice(0, this.n)
          .map((v) => v.toFixed(3))
          .join(',')}]\r\nok`;
      if (l === '$X') {
        if (this.st === 'Alarm') {
          this.st = 'Idle';
          this.say('[MSG:Caution: Unlocked]');
        }
        return 'ok';
      }
      if (l === '$H') {
        if (!this.S[22]) return 'error:5';
        if (this.st !== 'Idle' && this.st !== 'Alarm') return 'error:8';
        /* Y, then Z, then A, each seeking toward − ($23=14) for at most 1.5 × its max travel ($131–$133);
           1.1 × on Rabbit GRBL */
        const w = this.sw();
        let t = 1500,
          fail = w.Y || w.Z || w.A ? { alarm: 8 } : null;
        for (const i of [1, 2, 3]) {
          if (fail) break;
          const d = this.seekDist(i),
            max = this.fw.seek * (+this.S[130 + i] || 0),
            go = Math.min(d, max);
          t += (go / (+this.S[25] || 600)) * 60000;
          if (d > max) fail = { alarm: 9, i, go };
        }
        this.st = 'Home';
        this.home = { t: this.now() + t, fail };
        return null;
      }
      if (l === '$C') {
        if (!this.check && this.st !== 'Idle') return 'error:8';
        this.check = !this.check;
        this.st = this.check ? 'Check' : 'Idle';
        if (!this.check) {
          this.say('[MSG:Disabled]');
          this.reset();
          return null;
        }
        this.say('[MSG:Enabled]');
        return 'ok';
      }
      let m = /^\$(\d+)=([-+]?[\d.]+)$/.exec(l);
      if (m) {
        if (this.st !== 'Idle' && this.st !== 'Alarm') return 'error:8';
        if (!((+m[1]) in this.S)) return 'error:3';
        this.S[+m[1]] = +m[2];
        return 'ok';
      }
      if (l.startsWith('$J=')) {
        const w = this.words(l.slice(3));
        if (!w) return 'error:16';
        const abs = !w.G.includes(91) && (w.G.includes(90) || this.abs);
        const to = this.planned0();
        let any = false;
        for (let i = 0; i < this.n; i++) {
          const v = w[AXK[i]];
          if (v != null) {
            any = true;
            to[i] = w.G.includes(53) ? v : abs ? v + this.wco[i] : to[i] + v;
          }
        }
        if (!any || !(w.F > 0)) return 'error:16';
        if (this.st !== 'Idle' && this.st !== 'Jog') return 'error:8';
        this.plan.push({ to, rate: w.F, jog: true });
        this.st = 'Jog';
        return 'ok';
      }
      if (l.startsWith('$')) return 'error:3';
      /* M0/M1: wait for the motion before it, hold, and only answer ok after cycle start (as GRBL 1.1 does) */
      if (/^(N\d+)?M0*[01](?!\d)/.test(l.replace(/\(.*?\)/g, ''))) {
        if (this.check) return 'ok';
        this.plan.push({ pause: true });
        this.waitM0 = true;
        if (this.st === 'Idle') this.st = 'Run';
        return null;
      }
      const w = this.words(l);
      if (!w) return 'error:1';
      for (const g of w.G) {
        if (![0, 1, 4, 10, 17, 20, 21, 38.5, 53, 54, 90, 91, 92, 92.1, 93, 94].includes(g))
          return 'error:20';
      }
      if (w.G.includes(92.1)) {
        this.g92 = [0, 0, 0, 0, 0, 0];
        this.wcoNow = true;
        return 'ok';
      }
      if (w.G.includes(90)) this.abs = true;
      if (w.G.includes(91)) this.abs = false;
      if (w.F != null) this.feed = w.F;
      if (w.G.includes(0)) this.mode = 0;
      if (w.G.includes(1)) this.mode = 1;
      if (w.G.includes(4)) {
        if (w.P == null) return 'error:28';
        if (!this.check) this.plan.push({ dwell: w.P });
        if (this.st === 'Idle') this.st = 'Run';
        return 'ok';
      }
      const hasAx = AXK.some((k) => w[k] != null);
      if (w.G.includes(10)) {
        if (w.L !== 20 && w.L !== 2) return 'error:20';
        const p = this.planned0();
        for (let i = 0; i < this.n; i++) {
          const v = w[AXK[i]];
          if (v != null) this.g54[i] = w.L === 20 ? p[i] - v - this.g92[i] : v;
        }
        this.wcoNow = true;
        return 'ok';
      }
      if (w.G.includes(92)) {
        const p = this.planned0();
        for (let i = 0; i < this.n; i++) {
          const v = w[AXK[i]];
          if (v != null) this.g92[i] = p[i] - v - this.g54[i];
        }
        this.wcoNow = true;
        return 'ok';
      }
      if (!hasAx) return 'ok';
      if (this.mode === 1 && !(this.feed > 0)) return 'error:22';
      const to = this.planned0();
      for (let i = 0; i < this.n; i++) {
        const v = w[AXK[i]];
        if (v != null) to[i] = w.G.includes(53) ? v : this.abs ? v + this.wco[i] : to[i] + v;
      }
      if (w.G.includes(38.5)) {
        if (!(w.F > 0)) return 'error:22';
        if (!this.check) {
          this.plan.push({ to, rate: w.F, probe: true });
          if (this.st === 'Idle') this.st = 'Run';
        }
        return 'ok';
      }
      if (!this.check) {
        this.plan.push({
          to,
          rate: this.mode === 0 ? this.S[110] : this.feed,
          rapid: this.mode === 0,
        });
        if (this.st === 'Idle') this.st = 'Run';
      }
      return 'ok';
    }
    words(l) {
      l = l.replace(/\(.*?\)|;.*$/g, '');
      const w = { G: [] };
      const re = /([A-Z])([-+]?\d*\.?\d+)/g;
      let m,
        used = 0;
      while ((m = re.exec(l))) {
        used += m[0].length;
        const k = m[1],
          v = +m[2];
        if (k === 'G') w.G.push(v);
        else if (k === 'M' || k === 'N' || k === 'T' || k === 'S') continue;
        else w[k] = v;
      }
      return used === l.length ? w : null;
    }
    /* $H found its targets: Y, Z and A stand at their home points, and machine zero is where opt.homeToTravel
       or opt.rabbit says (Rabbit GRBL: Home/Mpos, 0 by default, plus the pull-off for an axis homed toward −) */
    atHome() {
      for (const i of [1, 2, 3]) {
        if (this.opt.homeToTravel) this.homeAt[i] = (+this.S[27] || 0) - (+this.S[130 + i] || 0);
        else if (this.opt.rabbit) this.homeAt[i] = +this.S[27] || 0;
        this.pos[i] = this.homeAt[i];
      }
    }
    /* a probe move stops where the wire leaves the sensor, not at the end of a step: a busy page makes steps of
       several cm. The next tick reports it */
    tailWithin(d, L, step) {
      const from = this.pos;
      for (let mm = 0.5; mm < step; mm += 0.5) {
        this.pos = from.map((v, i) => v + (d[i] / L) * mm);
        if (!this.wire()) return true;
      }
      this.pos = from;
      return false;
    }
    tick() {
      const now = this.now(),
        dt = Math.min(0.5, (now - this.last) / 1000);
      this.last = now;
      if (this.home) {
        if (now >= this.home.t && this.home.fail) {
          const f = this.home.fail;
          this.home = null;
          this.st = 'Alarm';
          this.lines = [];
          if (f.alarm === 9) {
            this.pos[f.i] -= f.go;
            this.say('ALARM:9');
            this.say(
              `[MSG:Sim: ${AXK[f.i]} found no target within ${this.fw.seek} × $${130 + f.i} (${f.go.toFixed(0)})]`,
            );
          } else {
            this.say('ALARM:8');
            this.say(
              '[MSG:Sim: a sensor was already active at the start, so the pull-off could not clear it]',
            );
          }
          this.say('\r\n' + this.fw.welcome);
          this.say("[MSG:'$H'|'$X' to unlock]");
          return;
        }
        if (now >= this.home.t) {
          this.atHome();
          this.home = null;
          this.st = 'Idle';
          this.say('ok');
          this.process();
        }
        return;
      }
      if (this.st === 'Hold') {
        this.sub = '0';
        this.curRate = 0;
        return;
      }
      if (this.st !== 'Run' && this.st !== 'Jog') {
        this.curRate = 0;
        return;
      }
      const p = this.plan[0];
      if (!p) {
        this.st = 'Idle';
        this.curRate = 0;
        return;
      }
      if (p.pause) {
        p.held = true;
        this.st = 'Hold';
        this.sub = '0';
        this.curRate = 0;
        return;
      }
      if (p.dwell != null) {
        p.dwell -= dt * 1000;
        if (p.dwell <= 0) {
          this.plan.shift();
          this.process();
        }
        return;
      }
      const d = p.to.map((v, i) => v - this.pos[i]),
        L = Math.hypot(...d);
      const rate = (p.rate * (p.rapid ? this.ov[1] : p.jog ? 100 : this.ov[0])) / 100;
      this.curRate = rate;
      const step = (rate / 60) * dt;
      if (p.probe && !p.started) {
        p.started = true;
        if (!this.wire()) {
          this.plan = [];
          this.st = 'Alarm';
          this.sub = '';
          this.curRate = 0;
          this.say('ALARM:4');
          this.say('[MSG:Sim: G38.5 started with no wire at the inlet sensor]');
          return;
        }
      }
      if (p.probe && !this.wire()) {
        this.say(
          `[PRB:${this.pos
            .slice(0, this.n)
            .map((v) => v.toFixed(3))
            .join(',')}:1]`,
        );
        this.plan.shift();
        if (!this.plan.length) this.st = 'Idle';
        this.process();
        return;
      }
      if (p.probe && this.tailWithin(d, L, Math.min(step, L))) return;
      if (L <= step || L < 1e-9) {
        if (p.probe)
          this.say(
            `[PRB:${p.to
              .slice(0, this.n)
              .map((v) => v.toFixed(3))
              .join(',')}:0]`,
          );
        this.pos = p.to.slice();
        this.plan.shift();
        if (!this.plan.length && (this.st === 'Run' || this.st === 'Jog')) this.st = 'Idle';
        this.process();
      } else {
        this.pos = this.pos.map((v, i) => v + (d[i] / L) * step);
      }
    }
  }

  const API = { SimGrbl, AXK };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBGrblSim = API;
})(typeof window !== 'undefined' ? window : globalThis);
