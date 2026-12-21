/* Mycroft Whitehall 2028 forecast prototype: mock model.
   Every number here is invented. A small seeded simulation stands in for the
   real model (F-83) so the scenario, path and dial controls respond. */
(function () {
  if (window.WHF) return;
  /* id, name, electoral votes, region, fundamentals margin (D+), poll average (D+) or null, polls, market price for the Democratic nominee in cents or null */
  var RAW = [
    ['AL', 'Alabama', 9, 'S', -27, null, 0, null], ['AK', 'Alaska', 3, 'W', -11, -9.0, 2, 14], ['AZ', 'Arizona', 11, 'SW', -3.1, -1.9, 9, 41],
    ['AR', 'Arkansas', 6, 'S', -29, null, 0, null], ['CA', 'California', 54, 'W', 24, 25.0, 6, 97], ['CO', 'Colorado', 10, 'SW', 12, 11.0, 3, 93],
    ['CT', 'Connecticut', 7, 'NE', 15, null, 0, null], ['DE', 'Delaware', 3, 'NE', 16, null, 0, null], ['DC', 'District of Columbia', 3, 'NE', 84, null, 0, null],
    ['FL', 'Florida', 30, 'S', -9.5, -8.2, 7, 12], ['GA', 'Georgia', 16, 'S', -1.6, -0.2, 11, 47], ['HI', 'Hawaii', 4, 'W', 26, null, 0, null],
    ['ID', 'Idaho', 4, 'W', -35, null, 0, null], ['IL', 'Illinois', 19, 'MW', 13, 14.0, 2, 95], ['IN', 'Indiana', 11, 'MW', -17, null, 0, null],
    ['IA', 'Iowa', 6, 'MW', -11, -8.4, 4, 13], ['KS', 'Kansas', 6, 'MW', -14, null, 0, null], ['KY', 'Kentucky', 8, 'S', -29, null, 0, null],
    ['LA', 'Louisiana', 8, 'S', -20, null, 0, null], ['ME', 'Maine (statewide and ME-01)', 3, 'NE', 8.5, 7.0, 3, 86], ['ME2', 'Maine 2nd district', 1, 'NE', -7.5, null, 0, 24],
    ['MD', 'Maryland', 10, 'NE', 28, null, 0, null], ['MA', 'Massachusetts', 11, 'NE', 28, null, 0, null], ['MI', 'Michigan', 15, 'MW', 0.6, 1.9, 12, 56],
    ['MN', 'Minnesota', 10, 'MW', 5.0, 6.1, 5, 80], ['MS', 'Mississippi', 6, 'S', -20, null, 0, null], ['MO', 'Missouri', 10, 'MW', -17, null, 0, null],
    ['MT', 'Montana', 4, 'W', -18, null, 0, null], ['NE', 'Nebraska (statewide, NE-01, NE-03)', 4, 'MW', -22, null, 0, null], ['NE2', 'Nebraska 2nd district', 1, 'MW', 3.4, 5.0, 2, 68],
    ['NV', 'Nevada', 6, 'SW', -1.8, -0.4, 8, 46], ['NH', 'New Hampshire', 4, 'NE', 4.0, 5.2, 6, 75], ['NJ', 'New Jersey', 14, 'NE', 7.5, 9.0, 3, 88],
    ['NM', 'New Mexico', 5, 'SW', 7.0, null, 0, 87], ['NY', 'New York', 28, 'NE', 15, 16.0, 4, 96], ['NC', 'North Carolina', 16, 'S', -2.4, -1.0, 10, 43],
    ['ND', 'North Dakota', 3, 'MW', -35, null, 0, null], ['OH', 'Ohio', 17, 'MW', -10, -8.0, 5, 11], ['OK', 'Oklahoma', 7, 'S', -33, null, 0, null],
    ['OR', 'Oregon', 8, 'W', 15, null, 0, 95], ['PA', 'Pennsylvania', 19, 'NE', -0.4, 1.0, 14, 52], ['RI', 'Rhode Island', 4, 'NE', 15, null, 0, null],
    ['SC', 'South Carolina', 9, 'S', -16, null, 0, null], ['SD', 'South Dakota', 3, 'MW', -28, null, 0, null], ['TN', 'Tennessee', 11, 'S', -29, null, 0, null],
    ['TX', 'Texas', 40, 'SW', -9.5, -7.4, 8, 15], ['UT', 'Utah', 6, 'W', -20, null, 0, null], ['VT', 'Vermont', 3, 'NE', 32, null, 0, null],
    ['VA', 'Virginia', 13, 'S', 6.5, 8.0, 5, 86], ['WA', 'Washington', 12, 'W', 19, null, 0, 97], ['WV', 'West Virginia', 4, 'S', -40, null, 0, null],
    ['WI', 'Wisconsin', 10, 'MW', -0.2, 1.2, 13, 53], ['WY', 'Wyoming', 3, 'W', -45, null, 0, null]
  ];
  var states = RAW.map(function (r, i) { return { i: i, id: r[0], name: r[1], ev: r[2], reg: r[3], fund: r[4], poll: r[5], polls: r[6], price: r[7] }; });
  var REG = ['NE', 'MW', 'S', 'SW', 'W'];
  var N = 4000;
  var VAR = {
    base: { label: 'Polls and fundamentals', short: 'Default', nat: 3.0, st: 2.5 },
    polls: { label: 'Polls only', short: 'Polls only', nat: 3.4, st: 3.2 },
    fund: { label: 'Fundamentals only', short: 'Fundamentals only', nat: 4.4, st: 3.0 },
    mkt: { label: 'With market prices as an input', short: 'With markets', nat: 2.8, st: 2.4 }
  };
  function rng(seed) { var a = seed >>> 0; return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function gauss(r) { var u = 0, v = 0; while (u === 0) u = r(); v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  function meanOf(s, v) {
    if (v === 'fund') return s.fund;
    if (v === 'polls') return s.poll == null ? s.fund : s.poll;
    var m = s.poll == null ? s.fund : 0.6 * s.poll + 0.4 * s.fund;
    if (v === 'mkt' && s.price != null) m += (s.price - 50) * 0.012;
    return m;
  }
  var runs = {};
  function run(v) {
    v = VAR[v] ? v : 'base';
    if (runs[v]) return runs[v];
    var K = states.length, cfg = VAR[v], r = rng(2028), m = new Float32Array(N * K), nat = new Float32Array(N);
    var means = states.map(function (s) { return meanOf(s, v); });
    for (var n = 0; n < N; n++) {
      var g = gauss(r) * cfg.nat, re = {};
      for (var q = 0; q < REG.length; q++) re[REG[q]] = gauss(r) * 1.7;
      nat[n] = g;
      for (var k = 0; k < K; k++) m[n * K + k] = means[k] + g + re[states[k].reg] + gauss(r) * cfg.st;
    }
    return (runs[v] = { v: v, m: m, nat: nat, means: means });
  }
  var cache = {};
  /* cond: { shift: points toward Democrats, locks: { PA: 'D' | 'R' } } */
  function summary(v, cond) {
    cond = cond || {};
    var shift = cond.shift || 0, locks = cond.locks || {};
    var lk = Object.keys(locks).filter(function (k) { return locks[k]; }).sort();
    var key = v + '|' + shift + '|' + lk.map(function (k) { return k + locks[k]; }).join(',');
    if (cache[key]) return cache[key];
    var R = run(v), K = states.length, m = R.m;
    var lockIdx = lk.map(function (id) { return [states.filter(function (s) { return s.id === id; })[0].i, locks[id] === 'D' ? 1 : -1]; });
    var kept = 0, dWin = 0, rWin = 0, tie = 0, split = 0;
    var winD = new Float64Array(K), sum = new Float64Array(K), tip = new Float64Array(K), hist = new Float64Array(54), evs = [];
    var order = states.map(function (s) { return s.i; });
    for (var n = 0; n < N; n++) {
      var ok = true, b = n * K;
      for (var j = 0; j < lockIdx.length; j++) if ((m[b + lockIdx[j][0]] + shift) * lockIdx[j][1] <= 0) { ok = false; break; }
      if (!ok) continue;
      kept++;
      var ev = 0;
      for (var k = 0; k < K; k++) { var x = m[b + k] + shift; sum[k] += x; if (x > 0) { winD[k]++; ev += states[k].ev; } }
      evs.push(ev);
      hist[Math.min(53, Math.floor(ev / 10))]++;
      var w = ev >= 270 ? 1 : ev <= 268 ? -1 : 0;
      if (w > 0) dWin++; else if (w < 0) rWin++; else tie++;
      var pop = 0.5 + R.nat[n] + shift;
      if (w !== 0 && (pop > 0 ? 1 : -1) !== w) split++;
      if (w !== 0) {
        order.sort(function (a, c) { return w * (m[b + c] - m[b + a]); });
        var acc = 0;
        for (var t = 0; t < K; t++) { acc += states[order[t]].ev; if (acc >= 270) { tip[order[t]]++; break; } }
      }
    }
    evs.sort(function (a, c) { return a - c; });
    var qt = function (p) { return evs.length ? evs[Math.min(evs.length - 1, Math.floor(p * evs.length))] : 0; };
    var dn = Math.max(1, kept);
    var out = {
      v: v, n: kept, of: N, share: kept / N, pD: dWin / dn, pR: rWin / dn, pTie: tie / dn, split: split / dn,
      evMed: qt(0.5), evLo: qt(0.1), evHi: qt(0.9), hist: Array.prototype.slice.call(hist).map(function (c) { return c / dn; }),
      states: states.map(function (s, k) {
        var mu = sum[k] / dn, sd = Math.sqrt(VAR[v].nat * VAR[v].nat + 1.7 * 1.7 + VAR[v].st * VAR[v].st);
        return { id: s.id, name: s.name, ev: s.ev, pD: winD[k] / dn, mean: mu, lo: mu - 1.28 * sd, hi: mu + 1.28 * sd, tip: tip[k] / Math.max(1, dWin + rWin), poll: s.poll, polls: s.polls, price: s.price, fund: s.fund };
      })
    };
    out.byId = {};
    out.states.forEach(function (s) { out.byId[s.id] = s; });
    out.tipState = out.states.slice().sort(function (a, c) { return c.tip - a.tip; })[0];
    return (cache[key] = out);
  }
  /* weekly history of the default model's chance, Jun 2027 to Feb 2028; invented, ends at the current run */
  function history() {
    if (history.c) return history.c;
    var end = summary('base').pD, r = rng(77), pts = [], d = new Date(Date.UTC(2027, 5, 7)), x = 0.47;
    var W = 37;
    for (var i = 0; i < W; i++) {
      var left = W - 1 - i;
      x += (end - x) / (left + 1) + (left ? (r() - 0.5) * 0.028 : 0);
      if (!left) x = end;
      var polls = (r() - 0.5) * 0.02, env = (r() - 0.5) * 0.012;
      pts.push({ t: new Date(d.getTime()), p: x, polls: polls, env: env });
      d = new Date(d.getTime() + 7 * 864e5);
    }
    return (history.c = pts);
  }
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  window.WHF = {
    states: states, VAR: VAR, N: N, run: run, summary: summary, history: history,
    BATTLE: ['PA', 'MI', 'WI', 'GA', 'AZ', 'NV', 'NC'],
    RUN_AT: 'Feb 15, 2028, 6:00 AM ET', MODEL: 'whitehall-pres 0.4.2',
    pct: function (p) { return p > 0.995 ? '>99%' : p < 0.005 ? '<1%' : Math.round(p * 100) + '%'; },
    mar: function (x) { var a = Math.abs(x); return a < 0.05 ? 'Even' : (x > 0 ? 'D +' : 'R +') + a.toFixed(1); },
    pm: function (x) { return 'pm ' + (x > 0 ? 'd' : 'r'); },
    cls: function (p) { return p >= 0.95 ? 7 : p >= 0.75 ? 4 : p >= 0.6 ? 2 : p > 0.4 ? 0 : p > 0.25 ? -2 : p > 0.05 ? -4 : -7; },
    rating: function (p) { return p >= 0.95 ? 'Safe D' : p >= 0.75 ? 'Likely D' : p >= 0.6 ? 'Lean D' : p > 0.4 ? 'Toss-up' : p > 0.25 ? 'Lean R' : p > 0.05 ? 'Likely R' : 'Safe R'; },
    day: function (t) { return MON[t.getUTCMonth()] + ' ' + t.getUTCDate() + (t.getUTCFullYear() === 2027 ? ', 2027' : ', 2028'); }
  };
})();
