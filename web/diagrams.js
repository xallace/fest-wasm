/* Strength of Materials Lab · engineering plates (diagrams.js)
 *
 * Contract:
 *   window.FestDiagrams = { render(moduleId, svgEl, ctx), exportPrintSvg(svgEl, filename) }
 *   moduleId ∈ rosette mohr hooke shaft flow yield notch neuber static sn haigh
 *   ctx = { inputs: {…}, out: { <opName>: <parsed "ok" payload> }, error: string|null }
 *
 * Screen colours come exclusively from CSS custom properties (--draw-*, --accent, --st-*),
 * read via getComputedStyle. Print export renders strictly in black on white (#000 / #fff).
 * Text uses Iosevka Charon / Iosevka Charon Mono directly. Classic IIFE (no import/export).
 */
(function (root) {
  "use strict";

  const NS = "http://www.w3.org/2000/svg";
  const FONT_MONO = "'Iosevka Charon Mono', ui-monospace, monospace";
  const FONT_SUB = "'Iosevka Charon', ui-sans-serif, sans-serif";
  const MINUS = "\u2212";
  const INF = "\u221e";
  const MODULES = ["rosette", "mohr", "hooke", "shaft", "flow", "yield", "notch", "neuber", "static", "sn", "haigh"];
  const TOKENS = {
    paper: "--draw-paper", grid: "--draw-grid", ink: "--draw-ink", soft: "--draw-ink-soft",
    dim: "--draw-dim", fill: "--draw-part-fill", accent: "--accent",
    ok: "--st-ok", warn: "--st-warn", fail: "--st-fail",
  };
  let UID = 0;

  /* ------------------------------------------------------------------ palette */
  function palette(print) {
    const P = { print: !!print };
    if (print) {
      Object.keys(TOKENS).forEach((k) => { P[k] = "#000"; });
      P.paper = "#fff";
      return P;
    }
    let cs = null;
    try { cs = getComputedStyle(document.documentElement); } catch (e) { cs = null; }
    Object.entries(TOKENS).forEach(([k, v]) => {
      const val = cs ? cs.getPropertyValue(v).trim() : "";
      P[k] = val || (k === "paper" ? "transparent" : "currentColor");
    });
    return P;
  }

  /* --------------------------------------------------------------- formatting */
  const fin = (v) => typeof v === "number" && Number.isFinite(v);
  const rad = (d) => (d * Math.PI) / 180;
  const deg = (r) => (r * 180) / Math.PI;
  const f2 = (v) => String(Math.round(v * 100) / 100);
  function num(v, d = 1) {
    if (!fin(v)) return INF;
    const lim = 0.5 * Math.pow(10, -d);
    const s = (Math.abs(v) < lim ? 0 : v).toFixed(d);
    return s.charAt(0) === "-" ? MINUS + s.slice(1) : s;
  }
  const SUPS = { 0: "\u2070", 1: "\u00b9", 2: "\u00b2", 3: "\u00b3", 4: "\u2074", 5: "\u2075", 6: "\u2076", 7: "\u2077", 8: "\u2078", 9: "\u2079", "-": "\u207b" };
  const sup = (n) => String(n).split("").map((c) => SUPS[c] || c).join("");
  function sci(v, d = 2) {
    if (!fin(v)) return INF;
    if (v === 0) return "0";
    const e = Math.floor(Math.log10(Math.abs(v)));
    if (e >= -1 && e <= 3) return num(v, e >= 2 ? 0 : d);
    const m = v / Math.pow(10, e);
    if (d === 0 && Math.abs(m - 1) < 1e-6) return "10" + sup(e);
    return num(m, d) + "\u00b710" + sup(e);
  }
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  function pick(obj, keys, fallback) {
    if (obj) for (const k of keys) if (fin(obj[k])) return obj[k];
    return fallback;
  }
  function niceCeil(v) {
    if (!(v > 0)) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v * (1 - 1e-9)) return m * p;
    return 10 * p;
  }
  function niceStep(span, count) {
    const raw = span / Math.max(1, count);
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const e = raw / p;
    return (e >= 7.5 ? 10 : e >= 3.5 ? 5 : e >= 1.5 ? 2 : 1) * p;
  }
  function niceTicks(a, b, count) {
    const st = niceStep(b - a, count);
    const out = [];
    for (let v = Math.ceil(a / st - 1e-9) * st; v <= b + st * 1e-9; v += st) out.push(Math.abs(v) < st * 1e-9 ? 0 : +v.toPrecision(12));
    out.step = st;
    return out;
  }
  function linFmt(ticks) {
    const st = ticks.step || 1;
    const d = Math.max(0, Math.min(4, -Math.floor(Math.log10(st) + 1e-9)));
    return (v) => num(v, d);
  }
  function logTicks(a, b, mode) {
    const out = [];
    const e0 = Math.floor(Math.log10(a)), e1 = Math.ceil(Math.log10(b)), ratio = b / a;
    const mults = mode === "decade" || ratio > 1e3 ? [1] : ratio > 30 ? [1, 2, 5] : ratio > 6 ? [1, 2, 3, 5] : [1, 1.5, 2, 3, 4, 5, 6, 8];
    for (let e = e0; e <= e1; e++) for (const m of mults) {
      const v = +(m * Math.pow(10, e)).toPrecision(6);
      if (v >= a * (1 - 1e-9) && v <= b * (1 + 1e-9)) out.push(v);
    }
    return out;
  }
  function logMinor(a, b) {
    const out = [];
    for (let e = Math.floor(Math.log10(a)); e <= Math.ceil(Math.log10(b)); e++) for (let m = 2; m <= 9; m++) {
      const v = m * Math.pow(10, e);
      if (v > a && v < b) out.push(v);
    }
    return out;
  }
  const powFmt = (v) => {
    const e = Math.log10(v);
    return Math.abs(e - Math.round(e)) < 1e-9 ? "10" + sup(Math.round(e)) : "";
  };
  const plainFmt = (v) => num(v, v < 0.1 ? 2 : v < 10 ? 1 : 0);
  function wrap(s, n) {
    const words = String(s).split(/\s+/), lines = [];
    let cur = "";
    words.forEach((w) => {
      if ((cur + " " + w).trim().length > n && cur) { lines.push(cur); cur = w; } else cur = (cur + " " + w).trim();
    });
    if (cur) lines.push(cur);
    return lines;
  }

  /* -------------------------------------------- rich text: σ_x, R_{p0.2}, \_ */
  function richParts(str, plain) {
    const s = String(str);
    if (plain) return [{ t: s, sub: false }];
    const parts = [];
    let i = 0, buf = "";
    while (i < s.length) {
      const c = s[i];
      if (c === "\\" && s[i + 1] === "_") {
        buf += "_"; i += 2; continue;
      }
      if (c === "_" && i + 1 < s.length) {
        if (buf) { parts.push({ t: buf, sub: false }); buf = ""; }
        let j = i + 1, sub = "";
        if (s[j] === "{") {
          const end = s.indexOf("}", j);
          sub = s.slice(j + 1, end < 0 ? s.length : end);
          i = end < 0 ? s.length : end + 1;
        } else {
          while (j < s.length && /[A-Za-z0-9\u03b1-\u03c9]/.test(s[j])) { sub += s[j]; j++; }
          i = j;
        }
        parts.push({ t: sub, sub: true });
      } else { buf += c; i++; }
    }
    if (buf) parts.push({ t: buf, sub: false });
    return parts;
  }
  const textWidth = (str, size, plain) => richParts(str, plain).reduce((w, p) => w + p.t.length * size * (p.sub ? 0.43 : 0.6), 0);
  const R = (x, y, w, h) => ({ x, y, w, h });
  const polar = (cx, cy, r, a) => [cx + r * Math.cos(rad(a)), cy - r * Math.sin(rad(a))];
  function arcPath(cx, cy, r, a0, a1) {
    const p0 = polar(cx, cy, r, a0), p1 = polar(cx, cy, r, a1);
    const large = Math.abs(a1 - a0) > 180 ? 1 : 0, sweep = a1 > a0 ? 0 : 1;
    return `M${f2(p0[0])} ${f2(p0[1])} A${f2(r)} ${f2(r)} 0 ${large} ${sweep} ${f2(p1[0])} ${f2(p1[1])}`;
  }

  /* -------------------------------------------------------------------- scene */
  class Scene {
    constructor(P, compact) {
      this.P = P; this.compact = !!compact; this.k = compact ? 1.55 : 1;
      this.W = 720; this.H = 440; this.parts = []; this.defs = []; this.boxes = [];
      this.id = "fd" + (++UID).toString(36); this.nid = 0;
    }
    uid() { return this.id + "-" + (++this.nid); }
    add(s) { this.parts.push(s); }
    fs(n) { return n * this.k; }
    layout(kind, ratio) {
      const c = this.compact;
      let A, B, H;
      if (kind === "single") { H = c ? 640 : 440; A = R(10, 10, 700, H - 20); }
      else if (kind === "stack") {
        if (c) { A = R(10, 10, 700, 400); B = R(10, 420, 700, 580); H = 1010; }
        else { const ha = Math.round(420 * (ratio || 0.45)); A = R(10, 10, 700, ha); B = R(10, 20 + ha, 700, 410 - ha); H = 440; }
      } else {
        if (c) { A = R(10, 10, 700, 480); B = R(10, 506, 700, 600); H = 1116; }
        else { const wa = Math.round(684 * (ratio || 0.42)); A = R(10, 10, wa, 420); B = R(26 + wa, 10, 684 - wa, 420); H = 440; }
      }
      this.H = H;
      return { A, B, H };
    }
    style(o) {
      const P = this.P, a = [`fill="${o.fill || "none"}"`];
      if (o.fillOp != null) a.push(`fill-opacity="${o.fillOp}"`);
      if (o.stroke !== null) a.push(`stroke="${o.stroke || P.ink}"`, `stroke-width="${f2((o.w == null ? 1 : o.w) * this.k)}"`);
      if (o.dash) a.push(`stroke-dasharray="${o.dash.map((d) => f2(d * this.k)).join(" ")}"`);
      if (o.op != null) a.push(`stroke-opacity="${o.op}"`);
      a.push(o.butt ? 'stroke-linejoin="round"' : 'stroke-linecap="round" stroke-linejoin="round"');
      return a.join(" ");
    }
    line(x1, y1, x2, y2, o = {}) { this.add(`<line x1="${f2(x1)}" y1="${f2(y1)}" x2="${f2(x2)}" y2="${f2(y2)}" ${this.style(o)}/>`); }
    path(d, o = {}) { this.add(`<path d="${d}" ${this.style(o)}/>`); }
    pts(p) { return p.map((q) => f2(q[0]) + "," + f2(q[1])).join(" "); }
    poly(p, o = {}) { if (p.length > 1) this.add(`<polyline points="${this.pts(p)}" ${this.style(o)}/>`); }
    polygon(p, o = {}) { if (p.length > 2) this.add(`<polygon points="${this.pts(p)}" ${this.style(o)}/>`); }
    circle(cx, cy, r, o = {}) { this.add(`<circle cx="${f2(cx)}" cy="${f2(cy)}" r="${f2(Math.max(r, 0))}" ${this.style(o)}/>`); }
    rect(x, y, w, h, o = {}) {
      const rx = o.rx ? ` rx="${f2(o.rx)}"` : "";
      this.add(`<rect x="${f2(x)}" y="${f2(y)}" width="${f2(Math.max(w, 0))}" height="${f2(Math.max(h, 0))}"${rx} ${this.style(o)}/>`);
    }
    dot(x, y, o = {}) {
      const c = o.color || this.P.accent;
      this.circle(x, y, (o.r || 3.4) * this.k, o.hollow
        ? { fill: this.P.paper, stroke: c, w: 1.5 }
        : { fill: c, stroke: this.P.paper, w: 1.1 });
    }
    text(x, y, str, o = {}) {
      const P = this.P, size = this.fs(o.size || 11), anchor = o.anchor || "start";
      const parts = richParts(str, o.plain);
      const sd = f2(size * 0.3), ss = f2(size * 0.72);
      let inner = "", shifted = false;
      parts.forEach((p) => {
        if (p.sub) { inner += `<tspan dy="${sd}" font-size="${ss}">${esc(p.t)}</tspan>`; shifted = true; }
        else { inner += shifted ? `<tspan dy="-${sd}">${esc(p.t)}</tspan>` : esc(p.t); shifted = false; }
      });
      const halo = o.halo === false ? "" : ` paint-order="stroke" stroke="${P.paper}" stroke-width="${f2(3 * this.k)}" stroke-linejoin="round"`;
      const rot = o.rotate ? ` transform="rotate(${o.rotate} ${f2(x)} ${f2(y)})"` : "";
      const ls = o.spacing ? ` letter-spacing="${o.spacing}"` : "";
      const wt = o.weight ? ` font-weight="${o.weight}"` : "";
      this.add(`<text x="${f2(x)}" y="${f2(y)}" font-family="${o.font || FONT_MONO}" font-size="${f2(size)}" fill="${o.fill || P.ink}" text-anchor="${anchor}"${wt}${halo}${rot}${ls}>${inner}</text>`);
      const w = textWidth(str, size, o.plain);
      if (o.reserve !== false && !o.rotate) {
        const bx = anchor === "middle" ? x - w / 2 : anchor === "end" ? x - w : x;
        this.boxes.push([bx - 2, y - size * 0.85, w + 4, size * 1.15]);
      }
      return w;
    }
    free(x, y, w, h) {
      for (const b of this.boxes) if (x < b[0] + b[2] && x + w > b[0] && y < b[1] + b[3] && y + h > b[1]) return false;
      return true;
    }
    panelTitle(r, t) {
      this.text(r.x + 2 * this.k, r.y + 11 * this.k, String(t), { size: 9.8, fill: this.P.soft, font: FONT_SUB, spacing: "0.04em", plain: false });
    }
    arrow(x1, y1, x2, y2, o = {}) {
      const k = this.k, dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy);
      if (!(L > 1e-6)) return;
      const ux = dx / L, uy = dy / L, hl = Math.min((o.head || 7) * k, L * 0.45), hw = hl * 0.42;
      const color = o.color || this.P.ink;
      const sx = o.both ? x1 + ux * hl * 0.9 : x1, sy = o.both ? y1 + uy * hl * 0.9 : y1;
      const ex = x2 - ux * hl * 0.9, ey = y2 - uy * hl * 0.9;
      if (o.halo) this.line(sx, sy, ex, ey, { stroke: this.P.paper, w: (o.w || 1.2) + 2.6 });
      this.line(sx, sy, ex, ey, { stroke: color, w: o.w || 1.2, dash: o.dash, op: o.op });
      const head = (tx, ty, vx, vy) => {
        const bx = tx - vx * hl, by = ty - vy * hl;
        this.polygon([[tx, ty], [bx - vy * hw, by + vx * hw], [bx + vy * hw, by - vx * hw]], { fill: color, stroke: null, fillOp: o.op });
      };
      head(x2, y2, ux, uy);
      if (o.both) head(x1, y1, -ux, -uy);
    }
    arcArrow(cx, cy, r, a0, a1, o = {}) {
      if (!(Math.abs(a1 - a0) > 0.3) || !(r > 0)) return;
      const color = o.color || this.P.ink;
      this.path(arcPath(cx, cy, r, a0, a1), { stroke: color, w: o.w || 1.1 });
      const step = Math.sign(a1 - a0) * Math.min(Math.abs(a1 - a0) * 0.5, deg((7 * this.k) / r));
      const p0 = polar(cx, cy, r, a1 - step), p1 = polar(cx, cy, r, a1);
      this.arrow(p0[0], p0[1], p1[0], p1[1], { color, w: o.w || 1.1, head: 6 });
    }
    callout(ax, ay, tx, ty, label, o = {}) {
      const P = this.P, k = this.k, size = this.fs(o.size || 10.5);
      const color = o.color || P.ink, w = textWidth(label, size), h = size * 1.48, gx = 4 * k;
      const bd = o.bounds || R(4, 4, this.W - 8, this.H - 8);
      let right = o.side ? o.side === "right" : tx >= ax;
      const boxX = (r, t) => (r ? t + gx : t - gx - w);
      if (right && boxX(true, tx) + w > bd.x + bd.w) { right = false; tx = ax - Math.abs(tx - ax); }
      else if (!right && boxX(false, tx) < bd.x) { right = true; tx = ax + Math.abs(tx - ax); }
      tx = Math.min(Math.max(tx, bd.x + (right ? 0 : w + gx)), bd.x + bd.w - (right ? w + gx : 0));
      let y = ty;
      for (let i = 0; i < 20; i++) {
        const cand = ty + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * h;
        if (cand - size * 0.6 < bd.y || cand + size * 0.6 > bd.y + bd.h) continue;
        if (this.free(boxX(right, tx) - 2, cand - size * 0.6, w + 4, size * 1.3)) { y = cand; break; }
      }
      const ex = o.vertical ? ax : tx - (right ? 1 : -1) * 8 * k;
      const d = `M${f2(ax)} ${f2(ay)} L${f2(ex)} ${f2(y)} L${f2(tx)} ${f2(y)}`;
      this.path(d, { stroke: P.paper, w: 3.2, op: P.print ? 1 : 0.85 });
      this.path(d, { stroke: color, w: 0.9, op: 0.9 });
      if (!o.noDot) this.dot(ax, ay, { color, r: 2.3 });
      this.text(right ? tx + gx : tx - gx, y + size * 0.35, label, { size: o.size || 10.5, fill: o.textColor || color, anchor: right ? "start" : "end" });
    }
    legend(x, y, items, o = {}) {
      const P = this.P, k = this.k, size = this.fs(9.8), row = 15 * k;
      const wmax = items.reduce((m, it) => Math.max(m, textWidth(it.label, size)), 0);
      const bw = wmax + 36 * k, bh = items.length * row + 8 * k;
      const bx = o.anchor === "end" ? x - bw : x, by = o.valign === "bottom" ? y - bh : y;
      this.rect(bx, by, bw, bh, { fill: P.paper, fillOp: 0.88, stroke: P.dim, w: 0.8, rx: 6 * k, op: P.print ? 0.5 : 1 });
      items.forEach((it, i) => {
        const yy = by + 4 * k + row * (i + 0.5);
        const x0 = bx + 8 * k, x1 = bx + 26 * k;
        if (it.kind === "dot") this.dot((x0 + x1) / 2, yy, { color: it.color, hollow: it.hollow });
        else if (it.kind === "area") this.rect(x0, yy - 4.5 * k, x1 - x0, 9 * k, { fill: it.color, fillOp: it.fillOp || 0.2, stroke: it.color, w: 1 });
        else this.line(x0, yy, x1, yy, { stroke: it.color, w: it.w || 1.6, dash: it.dash });
        this.text(bx + 31 * k, yy + size * 0.35, it.label, { size: 9.8, fill: P.ink, reserve: false });
      });
      this.boxes.push([bx, by, bw, bh]);
    }
    specLines(x, y, lines, o = {}) {
      lines.forEach((ln, i) => this.text(x, y + i * 14 * this.k, ln, { size: o.size || 10, fill: o.fill || this.P.soft, anchor: o.anchor || "start" }));
    }
    frame(r, o) {
      const P = this.P, k = this.k;
      const pl = r.x + (o.padL != null ? o.padL : 48) * k, pr = r.x + r.w - (o.padR != null ? o.padR : 12) * k;
      const pt = r.y + (o.padT != null ? o.padT : 32) * k, pb = r.y + r.h - (o.padB != null ? o.padB : 32) * k;
      let { xMin, xMax, yMin, yMax } = o;
      if (!(xMax > xMin)) xMax = xMin + 1;
      if (!(yMax > yMin)) yMax = yMin + 1;
      if (o.equal) {
        const s = Math.min((pr - pl) / (xMax - xMin), (pb - pt) / (yMax - yMin));
        const cx = (xMin + xMax) / 2, cy = (yMin + yMax) / 2, hw = (pr - pl) / s / 2, hh = (pb - pt) / s / 2;
        xMin = cx - hw; xMax = cx + hw; yMin = cy - hh; yMax = cy + hh;
      }
      const tx = o.xLog ? Math.log10 : (v) => v, ty = o.yLog ? Math.log10 : (v) => v;
      const ax0 = tx(xMin), ax1 = tx(xMax), ay0 = ty(yMin), ay1 = ty(yMax);
      const X = (v) => pl + ((tx(v) - ax0) / (ax1 - ax0)) * (pr - pl);
      const Y = o.yFlip ? (v) => pt + ((ty(v) - ay0) / (ay1 - ay0)) * (pb - pt) : (v) => pb - ((ty(v) - ay0) / (ay1 - ay0)) * (pb - pt);
      if (o.title) this.panelTitle(r, o.title);
      const gridO = { stroke: P.grid, w: 1, op: P.print ? 0.22 : 1 };
      const minorO = { stroke: P.grid, w: 0.6, op: P.print ? 0.1 : 0.55 };
      const tick = { stroke: P.soft, w: 1 };
      if (o.xLog) logMinor(xMin, xMax).forEach((v) => this.line(X(v), pt, X(v), pb, minorO));
      if (o.yLog) logMinor(yMin, yMax).forEach((v) => this.line(pl, Y(v), pr, Y(v), minorO));
      if (o.xTicks !== false) {
        const xt = o.xLog ? logTicks(xMin, xMax, o.xTickMode) : niceTicks(xMin, xMax, o.xCount || (this.compact ? 5 : 7));
        const fx = o.xFmt || (o.xLog ? plainFmt : linFmt(xt));
        xt.forEach((t) => {
          const x = X(t);
          this.line(x, pt, x, pb, gridO);
          this.line(x, pb, x, pb + 4 * k, tick);
          const s = fx(t);
          if (s) this.text(x, pb + 15 * k, s, { size: 9.5, fill: P.soft, anchor: "middle", halo: false });
        });
      }
      if (o.yTicks !== false) {
        const yt = o.yLog ? logTicks(yMin, yMax, o.yTickMode) : niceTicks(yMin, yMax, o.yCount || (this.compact ? 5 : 6));
        const fy = o.yFmt || (o.yLog ? plainFmt : linFmt(yt));
        yt.forEach((t) => {
          const y = Y(t);
          this.line(pl, y, pr, y, gridO);
          if (o.yLabels !== false) {
            this.line(pl - 4 * k, y, pl, y, tick);
            this.text(pl - 6 * k, y + 3.3 * k, fy(t), { size: 9.5, fill: P.soft, anchor: "end", halo: false });
          }
        });
      }
      if (!o.yLog && yMin < 0 && yMax > 0) this.line(pl, Y(0), pr, Y(0), { stroke: P.soft, w: 1.1 });
      if (!o.xLog && xMin < 0 && xMax > 0) this.line(X(0), pt, X(0), pb, { stroke: P.soft, w: 1.1 });
      this.rect(pl, pt, pr - pl, pb - pt, { stroke: P.dim, w: 1, op: P.print ? 0.6 : 1 });
      if (o.xLabel) this.text(pr, pb + 28 * k, o.xLabel, { size: 10, fill: P.soft, anchor: "end" });
      if (o.yLabel) this.text(pl, pt - 7 * k, o.yLabel, { size: 10, fill: P.soft });
      const cid = this.uid();
      this.defs.push(`<clipPath id="${cid}"><rect x="${f2(pl)}" y="${f2(pt)}" width="${f2(pr - pl)}" height="${f2(pb - pt)}"/></clipPath>`);
      return {
        X, Y, pl, pr, pt, pb, xMin, xMax, yMin, yMax,
        sx: (pr - pl) / (ax1 - ax0), sy: (pb - pt) / (ay1 - ay0),
        box: R(pl, pt, pr - pl, pb - pt),
        clipOpen: () => this.add(`<g clip-path="url(#${cid})">`),
        clipClose: () => this.add("</g>"),
      };
    }
    markup() {
      const bg = `<rect x="0" y="0" width="${this.W}" height="${this.H}" fill="${this.P.paper}"/>`;
      return (this.defs.length ? `<defs>${this.defs.join("")}</defs>` : "") + bg + this.parts.join("");
    }
  }

  /* ------------------------------------------------------ shared plate parts */
  function rosetteGlyph(S, r, ang, meas, phi1, o = {}) {
    const P = S.P, k = S.k;
    if (o.title) S.panelTitle(r, o.title);
    const cx = r.x + r.w * 0.46, cy = r.y + r.h * (o.cyFrac || 0.52);
    const Rr = Math.min(r.w * 0.25, r.h * (o.rFrac || 0.27));
    S.circle(cx, cy, 2.2 * k, { fill: P.soft, stroke: null });
    ang.forEach((a, i) => {
      const x0 = cx + Rr * 0.3, len = Rr * 0.64, hw = Rr * 0.12;
      S.add(`<g transform="rotate(${f2(-a)} ${f2(cx)} ${f2(cy)})">`);
      S.rect(x0 - Rr * 0.1, cy - hw * 0.55, Rr * 0.1, hw * 1.1, { fill: P.soft, fillOp: 0.45, stroke: null });
      S.rect(x0, cy - hw, len, hw * 2, { fill: P.paper, stroke: P.ink, w: 1, rx: 2 * k });
      for (let j = 0; j < 5; j++) {
        const yy = cy - hw * 0.68 + (j * hw * 1.36) / 4;
        S.line(x0 + len * 0.1, yy, x0 + len * 0.92, yy, { stroke: P.accent, w: 0.8, op: 0.85 });
      }
      S.add("</g>");
      const c = Math.cos(rad(a)), sn = Math.sin(rad(a));
      const [lx, ly] = polar(cx, cy, Rr * 1.12, a);
      const anchor = c > 0.35 ? "start" : c < -0.35 ? "end" : "middle";
      const y0 = sn > 0.35 ? ly - 16 * k : sn < -0.35 ? ly + 12 * k : ly - 1 * k;
      S.text(lx, y0, `ε_${"abc"[i]} = ${num(meas[i], 0)}`, { size: 10.5, anchor });
      S.text(lx, y0 + 12 * k, `${num(a, 0)}°`, { size: 9.5, fill: P.soft, anchor });
    });
    if (fin(phi1)) {
      const L1 = Rr * 1.02;
      const p = polar(cx, cy, L1, phi1), q = polar(cx, cy, L1, phi1 + 180);
      S.arrow(q[0], q[1], p[0], p[1], { color: P.accent, w: 1.7, both: true, halo: true });
      const p2 = polar(cx, cy, L1 * 0.62, phi1 + 90), q2 = polar(cx, cy, L1 * 0.62, phi1 + 270);
      S.arrow(q2[0], q2[1], p2[0], p2[1], { color: P.soft, w: 1.1, both: true, dash: [4, 3], halo: true });
      const t1 = polar(cx, cy, L1 + 9 * k, phi1 + 180), t2 = polar(cx, cy, L1 * 0.62 + 9 * k, phi1 + 270);
      S.text(t1[0], t1[1] + 4 * k, o.l1 || "ε_1", { size: 10.5, fill: P.accent, anchor: "middle" });
      S.text(t2[0], t2[1] + 4 * k, o.l2 || "ε_2", { size: 10.5, fill: P.soft, anchor: "middle" });
      S.arcArrow(cx, cy, Rr * 0.42, 0, phi1, { color: P.accent, w: 1 });
    }
  }

  function stressElement(S, r, o) {
    const P = S.P, k = S.k;
    if (o.title) S.panelTitle(r, o.title);
    const cx = r.x + r.w / 2, cy = r.y + r.h * (o.cyFrac || 0.5);
    const h = Math.min(r.w, r.h) * (o.hFrac || 0.15);
    const smax = Math.max(Math.abs(o.s1), Math.abs(o.s2), Math.abs(o.tau || 0), 1e-9);
    S.line(cx - h * 2.9, cy, cx + h * 2.9, cy, { stroke: P.dim, w: 0.8, dash: [10, 3, 2, 3] });
    S.text(cx + h * 2.9, cy + 11 * k, "x", { size: 9.5, fill: P.soft, anchor: "end" });
    if (o.base) S.rect(cx - h, cy - h, 2 * h, 2 * h, { stroke: P.dim, w: 1, dash: [3, 3] });
    const ca = Math.cos(rad(o.phi)), sa = Math.sin(rad(o.phi));
    const C = (u, v) => [cx + u * ca - v * sa, cy - (u * sa + v * ca)];
    S.polygon([C(h, h), C(-h, h), C(-h, -h), C(h, -h)], { fill: P.accent, fillOp: 0.1, stroke: P.accent, w: 1.6 });
    const gap = 5 * k, len = (s) => (14 + (30 * Math.abs(s)) / smax) * k;
    const normal = (s, axis, label, color) => {
      if (!(Math.abs(s) > 1e-9 * smax)) return;
      [1, -1].forEach((sg) => {
        const L = len(s);
        const at = (d) => (axis === 1 ? C(sg * d, 0) : C(0, sg * d));
        const near = at(h + gap), far = at(h + gap + L);
        if (s > 0) S.arrow(near[0], near[1], far[0], far[1], { color, w: 1.6, halo: true });
        else S.arrow(far[0], far[1], near[0], near[1], { color, w: 1.6, halo: true });
        if (sg === 1 && label) {
          const t = at(h + gap + L + 9 * k), dx = t[0] - cx;
          S.text(t[0], t[1] + 4 * k, label, { size: 10.5, fill: color, anchor: dx > h * 0.4 ? "start" : dx < -h * 0.4 ? "end" : "middle" });
        }
      });
    };
    normal(o.s1, 1, o.l1, P.accent);
    normal(o.s2, 2, o.l2, P.soft);
    if (o.tau && Math.abs(o.tau) > 1e-9 * smax) {
      const sg = Math.sign(o.tau), off = h + 3 * k, e = h * 0.78, sh = (a, b) => S.arrow(a[0], a[1], b[0], b[1], { color: P.ink, w: 1.2, head: 6, halo: true });
      sh(C(off, -sg * e), C(off, sg * e));
      sh(C(-off, sg * e), C(-off, -sg * e));
      sh(C(-sg * e, off), C(sg * e, off));
      sh(C(sg * e, -off), C(-sg * e, -off));
      if (o.lt) { const t = C(-h - 12 * k, -h - 12 * k); S.text(t[0], t[1] + 4 * k, o.lt, { size: 10.5, fill: P.ink, anchor: t[0] < cx ? "end" : "start" }); }
    }
    if (Math.abs(o.phi) > 0.3) S.arcArrow(cx, cy, h * 0.55, 0, o.phi, { color: P.ink, w: 1 });
  }

  function mohrPlot(S, r, c) {
    const P = S.P, k = S.k;
    const Rm = Math.max(c.R, 0);
    const span = Math.max(Rm, c.minSpan || 1);
    let xMin = c.C - span * 1.4, xMax = c.C + span * 1.4;
    if (Math.abs(c.C) < 2.5 * span) { xMin = Math.min(xMin, -span * 0.35); xMax = Math.max(xMax, span * 0.35); }
    const F = S.frame(r, { xMin, xMax, yMin: -span * 1.46, yMax: span * 1.46, equal: true, xLabel: c.xLabel, yLabel: c.yLabel, title: c.title });
    const cx = F.X(c.C), cy = F.Y(0), rp = Rm * F.sx;
    F.clipOpen();
    S.circle(cx, cy, rp, { fill: P.accent, fillOp: 0.08, stroke: P.accent, w: 1.8 });
    S.line(F.X(c.X[0]), F.Y(c.X[1]), F.X(c.Y[0]), F.Y(c.Y[1]), { stroke: P.soft, w: 1, dash: [5, 4] });
    S.circle(cx, cy, 2 * k, { fill: P.soft, stroke: null });
    F.clipClose();
    const aX = deg(Math.atan2(c.X[1], c.X[0] - c.C));
    if (c.arcs) c.arcs.forEach((a, i) => {
      const rr = Math.min(rp * (0.3 + 0.17 * i), (30 + 20 * i) * k);
      if (!(rr > 6 * k) || !(Math.abs(a.delta) > 0.5)) return;
      S.arcArrow(cx, cy, rr, aX, aX + a.delta, { color: a.color, w: 1.1 });
      const frac = a.frac != null ? a.frac : 0.5;
      const mid = aX + a.delta * frac;
      const m = polar(cx, cy, rr + 9 * k, mid);
      const nearAxis = Math.abs(m[1] - cy) < 13 * k;
      let ly = nearAxis ? (Math.sin(rad(mid)) < 0 ? cy + 16 * k : cy - 12 * k) : m[1] + 3.5 * k;
      const anc = Math.cos(rad(mid)) >= 0 ? "start" : "end";
      const lw = textWidth(a.label, S.fs(9.5)), bx = anc === "start" ? m[0] : m[0] - lw;
      if (!S.free(bx - 2, ly - S.fs(9.5) * 0.85, lw + 4, S.fs(9.5) * 1.2)) {
        ly += ly >= cy ? 14 * k : -14 * k;
      }
      S.text(m[0], ly, a.label, { size: 9.5, fill: a.color, anchor: anc });
    });
    const bd = F.box;
    const at = (x, y) => [F.X(x), F.Y(y)];
    const radial = (pt, ang, label, color, dist) => {
      const t = polar(cx, cy, rp + (dist || 26) * k, ang);
      S.callout(pt[0], pt[1], t[0], t[1], label, { color, bounds: bd });
    };
    (c.extra || []).forEach((e) => {
      const p = at(e.x, e.y);
      S.dot(p[0], p[1], { color: P.soft, hollow: true, r: 3 });
      const a = deg(Math.atan2(e.y, e.x - c.C)), t = polar(cx, cy, rp + 11 * k, a);
      S.text(t[0], t[1] + 3.5 * k, e.label, { size: 10, fill: P.soft, anchor: "middle" });
    });
    const pX = at(c.X[0], c.X[1]), pY = at(c.Y[0], c.Y[1]);
    S.dot(pX[0], pX[1], { color: P.ink });
    S.dot(pY[0], pY[1], { color: P.ink });
    const yBelow = Math.min(cy + rp + 15 * k, bd.y + bd.h - 10 * k);
    const yAbove = Math.max(cy - rp - 14 * k, bd.y + 12 * k);
    const p1 = at(c.C + Rm, 0), p2 = at(c.C - Rm, 0);
    S.dot(p1[0], cy, { color: P.accent });
    S.dot(p2[0], cy, { color: P.accent });
    const l1Up = c.Pphi && c.Pphi[1] < 0 && c.Pphi[0] > c.C;
    S.callout(p1[0], cy, p1[0] - 8 * k, l1Up ? yAbove : yBelow, c.l1, { color: P.accent, bounds: bd, side: "left", vertical: true, noDot: true });
    const l2Up = c.Y[1] < 0;
    S.callout(p2[0], cy, p2[0] + 8 * k, l2Up ? yAbove : yBelow, c.l2, { color: P.accent, bounds: bd, side: "right", vertical: true, noDot: true });
    if (c.lTop) { const p = at(c.C, Rm); S.dot(p[0], p[1], { color: P.soft, r: 2.6 }); radial(p, 62, c.lTop, P.soft, 20); }
    if (c.Pphi) { const p = at(c.Pphi[0], c.Pphi[1]); S.line(cx, cy, p[0], p[1], { stroke: P.accent, w: 1.4 }); S.dot(p[0], p[1], { color: P.accent, r: 4.4 }); radial(p, deg(Math.atan2(c.Pphi[1], c.Pphi[0] - c.C)), c.lP, P.accent, 26); }
    radial(pX, aX, c.lX, P.ink, 18);
    radial(pY, aX + 180, c.lY, P.ink, 18);
    return F;
  }

  function noResult(S, msg) {
    S.layout("single");
    const P = S.P, k = S.k, W = S.W, H = S.H;
    S.rect(16 * k, 16 * k, W - 32 * k, H - 32 * k, { stroke: P.dim, dash: [6, 5], rx: 12 * k, w: 1 });
    S.text(W / 2, H / 2 - 14 * k, "No result", { size: 18, anchor: "middle", font: FONT_SUB, fill: P.ink, plain: true });
    const lines = wrap(msg || "The model rejected this input combination.", Math.floor(70 / k)).slice(0, 4);
    lines.forEach((ln, i) => S.text(W / 2, H / 2 + (12 + i * 15) * k, ln, { size: 11, anchor: "middle", fill: P.soft, plain: true }));
    S.text(W / 2, H / 2 + (24 + lines.length * 15) * k, "Adjust the inputs to get a result.", { size: 10, anchor: "middle", fill: P.soft, plain: true });
  }

  const need = (o, name, msg) => { if (!o || typeof o !== "object") throw new Error(msg || `No result from ${name}.`); return o; };

  /* ======================================================== module drawings */

  /* 1. rosette · strain-gauge rosette + Mohr's strain circle */
  function rosette(S, inp, out) {
    const r = need(out.strain_rosette, "strain_rosette");
    const m = need(r.mohr, "strain_rosette.mohr");
    const scale = Math.max(Math.abs(m.eps_1), Math.abs(m.eps_2), Math.abs(r.eps_x)) < 0.05 ? 1e6 : 1;
    const ang = String(inp.type) === "60" ? [0, 60, 120] : [0, 45, 90];
    const meas = [inp.eps_a, inp.eps_b, inp.eps_c].map(Number);
    const L = S.layout("split", 0.43);
    rosetteGlyph(S, L.A, ang, meas, m.phi_1_deg, { title: "Strain-gauge rosette [µm/m]" });
    S.specLines(L.A.x + 4 * S.k, L.A.y + L.A.h - 22 * S.k, [
      `ε_x = ${num(r.eps_x * scale, 0)}  ε_y = ${num(r.eps_y * scale, 0)}  γ_{xy} = ${num(r.gamma_xy * scale, 0)}`,
      "angles counter-clockwise from gauge a",
    ]);
    const C = m.center * scale, Rr = m.radius * scale, g = (r.gamma_xy * scale) / 2;
    const extra = Array.isArray(r.gauges) && r.gauges.length === 3
      ? r.gauges.map((gg, i) => ({ x: gg.eps * scale, y: gg.half_gamma * scale, label: "abc"[i] }))
      : [];
    mohrPlot(S, L.B, {
      C, R: Rr, X: [r.eps_x * scale, g], Y: [r.eps_y * scale, -g], minSpan: 50,
      xLabel: "ε [µm/m]", yLabel: "γ/2 [µm/m]", title: "Mohr's strain circle (1882)",
      l1: `ε_1 = ${num(m.eps_1 * scale, 0)}`, l2: `ε_2 = ${num(m.eps_2 * scale, 0)}`,
      lTop: `γ_max/2 = ${num((m.gamma_max * scale) / 2, 0)}`, lX: "X (ε_x, γ_{xy}/2)", lY: "Y (ε_y, −γ_{xy}/2)",
      arcs: [{ delta: -2 * m.phi_1_deg, label: `2φ_1 = ${num(2 * m.phi_1_deg, 1)}°`, color: S.P.accent }],
      extra,
    });
  }

  /* 2. mohr · plane stress, rotated element + Mohr's stress circle */
  function mohr(S, inp, out) {
    const r = need(out.mohr_stress, "mohr_stress");
    const sx = +inp.sigma_x, sy = +inp.sigma_y, t = +inp.tau_xy, phi = +inp.phi_deg;
    const sPerp = fin(r.sigma_phi_perp_mpa) ? r.sigma_phi_perp_mpa : sx + sy - r.sigma_phi_mpa;
    const L = S.layout("split", 0.4);
    stressElement(S, L.A, {
      title: "Element rotated by φ", phi, s1: r.sigma_phi_mpa, s2: sPerp, tau: r.tau_phi_mpa, base: true,
      l1: `σ_φ = ${num(r.sigma_phi_mpa)}`, l2: `σ_{φ+90} = ${num(sPerp)}`, lt: `τ_φ = ${num(r.tau_phi_mpa)}`,
    });
    S.specLines(L.A.x + 4 * S.k, L.A.y + L.A.h - 22 * S.k, [
      `φ = ${num(phi, 0)}°  ·  φ_1 = ${num(r.phi_1_deg)}°  [MPa]`,
      "angles counter-clockwise from x",
    ]);
    mohrPlot(S, L.B, {
      C: r.center_mpa, R: r.radius_mpa, X: [sx, t], Y: [sy, -t], minSpan: 20,
      xLabel: "σ [MPa]", yLabel: "τ [MPa]", title: "Mohr's stress circle (1882)",
      l1: `σ_1 = ${num(r.sigma_1_mpa)} MPa`, l2: `σ_2 = ${num(r.sigma_2_mpa)} MPa`,
      lTop: `τ_max = ${num(r.tau_max_inplane_mpa)} MPa`, lX: `X (${num(sx, 0)}, ${num(t, 0)})`, lY: `Y (${num(sy, 0)}, ${num(-t, 0)})`,
      Pphi: [r.sigma_phi_mpa, r.tau_phi_mpa], lP: `P_φ (${num(r.sigma_phi_mpa)}, ${num(r.tau_phi_mpa)})`,
      arcs: [
        { delta: -2 * phi, frac: 0.78, label: `2φ = ${num(2 * phi, 0)}°`, color: S.P.accent },
        { delta: -2 * r.phi_1_deg, frac: 0.42, label: `2φ_1 = ${num(2 * r.phi_1_deg)}°`, color: S.P.soft },
      ],
    });
  }

  /* 3. hooke · rosette → isotropic Hooke stresses + 3D Mohr circles */
  function hooke(S, inp, out) {
    const r = need(out.hooke_rosette, "hooke_rosette");
    const ms = need(r.mohr_stress, "hooke_rosette.mohr_stress"), P = S.P, k = S.k;
    const L = S.layout("split", 0.4);
    const A1 = R(L.A.x, L.A.y, L.A.w, L.A.h * 0.46), A2 = R(L.A.x, L.A.y + L.A.h * 0.46, L.A.w, L.A.h * 0.54);
    rosetteGlyph(S, A1, [0, 45, 90], [inp.eps_a, inp.eps_b, inp.eps_c].map(Number), null, { title: "Rosette 0°/45°/90° [µm/m]", cyFrac: 0.62, rFrac: 0.3 });
    stressElement(S, A2, {
      title: "Principal element", phi: ms.phi_1_deg, s1: ms.sigma_1_mpa, s2: ms.sigma_2_mpa, tau: 0, cyFrac: 0.5, hFrac: 0.13,
      l1: `σ_1 = ${num(ms.sigma_1_mpa)}`, l2: `σ_2 = ${num(ms.sigma_2_mpa)}`,
    });
    S.specLines(A2.x + 4 * k, A2.y + A2.h - 22 * k, [
      `E = ${num(+inp.e_gpa, 0)} GPa  ·  ν = ${num(+inp.nu, 2)}`,
      `φ_1 = ${num(ms.phi_1_deg)}°  ·  σ_z = 0  ·  ε_z = ${num(r.eps_z * 1e6, 0)} µm/m`,
    ]);
    const s = (Array.isArray(r.principal_stresses_3d_mpa) ? r.principal_stresses_3d_mpa.slice() : [ms.sigma_1_mpa, ms.sigma_2_mpa, 0]).map(Number).sort((a, b) => b - a);
    const C13 = (s[0] + s[2]) / 2, R13 = (s[0] - s[2]) / 2;
    const span = Math.max(R13, 10);
    const xMin = Math.min(s[2], 0) - span * 0.35, xMax = Math.max(s[0], 0) + span * 0.35;
    const F = S.frame(L.B, { xMin, xMax, yMin: -span * 1.3, yMax: span * 1.3, equal: true, xLabel: "σ [MPa]", yLabel: "τ [MPa]", title: "Mohr's circles · 3D stress state" });
    const cy = F.Y(0);
    F.clipOpen();
    S.circle(F.X(C13), cy, R13 * F.sx, { fill: P.accent, fillOp: 0.13, stroke: P.accent, w: 1.8 });
    [[s[0], s[1]], [s[1], s[2]]].forEach(([a, b]) => S.circle(F.X((a + b) / 2), cy, ((a - b) / 2) * F.sx, { fill: P.paper, stroke: P.accent, w: 1.1, dash: [5, 3] }));
    S.line(F.X(r.sigma_x_mpa), F.Y(r.tau_xy_mpa), F.X(r.sigma_y_mpa), F.Y(-r.tau_xy_mpa), { stroke: P.soft, w: 1, dash: [4, 4] });
    F.clipClose();
    S.dot(F.X(r.sigma_x_mpa), F.Y(r.tau_xy_mpa), { color: P.ink });
    S.dot(F.X(r.sigma_y_mpa), F.Y(-r.tau_xy_mpa), { color: P.ink });
    const bd = F.box;
    ["σ_1", "σ_2", "σ_3"].forEach((n, i) => {
      const x = F.X(s[i]);
      S.dot(x, cy, { color: P.accent });
      const ty = i === 1 ? cy - 28 * k : cy + 28 * k;
      const dx = i === 0 ? -18 : 22;
      S.callout(x, cy, x + dx * k, ty, `${n} = ${num(s[i])}`, { color: P.accent, bounds: bd, noDot: true });
    });
    const top = [F.X(C13), F.Y(R13)];
    S.dot(top[0], top[1], { color: P.soft, r: 2.6 });
    S.callout(top[0], top[1], top[0] + 30 * k, top[1] - 14 * k, `τ_max = ${num(R13)} MPa`, { color: P.soft, bounds: bd });
    S.callout(F.X(r.sigma_x_mpa), F.Y(r.tau_xy_mpa), F.X(r.sigma_x_mpa) + 24 * k, F.Y(r.tau_xy_mpa) + 18 * k, `X (σ_x = ${num(r.sigma_x_mpa)}, τ_{xy} = ${num(r.tau_xy_mpa)})`, { color: P.ink, bounds: bd });
  }

  /* 4. shaft · hollow/solid shaft cross-section + stress profiles */
  function shaft(S, inp, out) {
    const o = need(out.shaft_loads, "shaft_loads"), P = S.P, k = S.k;
    const D = +inp.outer_d_mm, d = Math.max(0, +inp.inner_d_mm || 0);
    if (!(D > 0) || !(d < D)) throw new Error("Inner diameter d must be smaller than outer diameter D.");
    const Fk = +inp.axial_kn, Mb = +inp.bending_nm, Mt = +inp.torque_nm;
    const sz = o.sigma_axial_mpa, tt = o.tau_torsion_mpa || 0;
    const sTop = o.sigma_top_mpa, sBot = o.sigma_bottom_mpa, zMax = o.z_max_mm || D / 2;
    const crit = Math.abs(sTop) >= Math.abs(sBot) ? { s: sTop, z: zMax, top: true } : { s: sBot, z: -zMax, top: false };
    const sv = o.sigma_vm_mpa;
    const L = S.layout("split", 0.42), a = L.A;

    S.panelTitle(a, d > 0 ? "Cross-section · hollow shaft" : "Cross-section · solid shaft");
    const cx = a.x + a.w * 0.47, cy = a.y + a.h * 0.48;
    const Ro = Math.min(a.w * 0.3, a.h * 0.27), sc = Ro / (D / 2), Ri = (d / 2) * sc;
    const hid = S.uid();
    S.defs.push(`<pattern id="${hid}" width="${f2(6 * k)}" height="${f2(6 * k)}" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="${f2(6 * k)}" stroke="${P.soft}" stroke-width="${f2(0.8 * k)}" stroke-opacity="${P.print ? 0.7 : 0.55}"/></pattern>`);
    const ring = (rr) => `M${f2(cx - rr)} ${f2(cy)} a${f2(rr)} ${f2(rr)} 0 1 0 ${f2(2 * rr)} 0 a${f2(rr)} ${f2(rr)} 0 1 0 ${f2(-2 * rr)} 0`;
    const dPath = ring(Ro) + (Ri > 0.5 ? " " + ring(Ri) : "");
    S.add(`<path d="${dPath}" fill-rule="evenodd" fill="${P.print ? "#000" : P.fill}" fill-opacity="${P.print ? 0.06 : 1}" stroke="none"/>`);
    S.add(`<path d="${dPath}" fill-rule="evenodd" fill="url(#${hid})" stroke="${P.ink}" stroke-width="${f2(1.4 * k)}"/>`);
    S.line(cx - Ro - 16 * k, cy, cx + Ro + 16 * k, cy, { stroke: P.dim, w: 0.9, dash: [10, 3, 2, 3] });
    S.line(cx, cy - Ro - 22 * k, cx, cy + Ro + 16 * k, { stroke: P.dim, w: 0.9, dash: [10, 3, 2, 3] });
    S.text(cx + Ro + 18 * k, cy + 4 * k, "y", { size: 10, fill: P.soft });
    S.text(cx - 8 * k, cy - Ro - 16 * k, "+z", { size: 10, fill: P.soft, anchor: "end" });
    const yD = cy + Ro + 34 * k;
    S.line(cx - Ro, cy + 6 * k, cx - Ro, yD + 4 * k, { stroke: P.soft, w: 0.7 });
    S.line(cx + Ro, cy + 6 * k, cx + Ro, yD + 4 * k, { stroke: P.soft, w: 0.7 });
    S.arrow(cx - Ro, yD, cx + Ro, yD, { color: P.soft, w: 0.9, head: 6, both: true });
    S.text(cx, yD - 5 * k, `⌀D = ${num(D, 0)} mm`, { size: 10, anchor: "middle" });
    if (Ri > 14 * k) {
      const yd = cy - Ri * 0.42, hx = Math.sqrt(Ri * Ri - (Ri * 0.42) ** 2);
      S.arrow(cx - hx, yd, cx + hx, yd, { color: P.soft, w: 0.9, head: 5, both: true });
      S.text(cx, yd - 5 * k, `⌀d = ${num(d, 0)}`, { size: 9.5, anchor: "middle" });
    }
    if (Math.abs(Fk) > 0) {
      const fy = cy + Math.max(Ri * 0.45, 12 * k), fx = cx;
      S.circle(fx, fy, 6 * k, { fill: P.paper, stroke: P.accent, w: 1.3 });
      if (Fk > 0) S.circle(fx, fy, 1.8 * k, { fill: P.accent, stroke: null });
      else { S.line(fx - 4 * k, fy - 4 * k, fx + 4 * k, fy + 4 * k, { stroke: P.accent, w: 1.2 }); S.line(fx - 4 * k, fy + 4 * k, fx + 4 * k, fy - 4 * k, { stroke: P.accent, w: 1.2 }); }
      S.text(fx + 10 * k, fy + 4 * k, `F = ${num(Fk, 0)} kN`, { size: 9.5, fill: P.accent });
    }
    if (Math.abs(Mt) > 0) {
      S.arcArrow(cx, cy, Ro + 12 * k, 18, 72, { color: P.accent, w: 1.4 });
      const mp = polar(cx, cy, Ro + 20 * k, 46);
      S.text(mp[0] + 4 * k, mp[1] - 4 * k, `M_t = ${num(Mt, 0)} N·m`, { size: 10, fill: P.accent, anchor: "start" });
    }
    if (Math.abs(Mb) > 0) {
      const x0 = cx - Ro - 4 * k, x1 = Math.max(a.x + 8 * k, x0 - 46 * k), yb = cy - Ro * 0.62;
      S.arrow(x0, yb, x1, yb, { color: P.accent, w: 1.4, head: 7 });
      S.arrow(x0, yb, x1 + 7 * k, yb, { color: P.accent, w: 1.4, head: 7 });
      S.text(x1, yb - 7 * k, `M_b = ${num(Mb, 0)} N·m`, { size: 10, fill: P.accent });
    }
    S.dot(cx, cy - crit.z * sc, { color: P.warn, r: 3.8 });
    S.specLines(a.x + 4 * k, a.y + a.h - 22 * k, [
      `A = ${num(o.area_mm2, 0)} mm²  ·  W_b = ${num(o.w_b_mm3, 0)} mm³`,
      `W_t = ${num(o.w_t_mm3, 0)} mm³  ·  +z points up`,
    ]);

    const b = L.B, b1 = R(b.x, b.y, b.w * 0.6, b.h), b2 = R(b.x + b.w * 0.6, b.y, b.w * 0.4, b.h);
    const sAbs = Math.max(Math.abs(sTop), Math.abs(sBot), 1);
    const zLim = zMax * 1.24;
    const F1 = S.frame(b1, { xMin: -sAbs * 1.65, xMax: sAbs * 1.65, yMin: -zLim, yMax: zLim, padT: 42, xLabel: "σ_x [MPa]", yLabel: "z [mm]", title: "Normal stress σ_x(z)", xCount: S.compact ? 4 : 5 });
    const F2 = S.frame(b2, { xMin: 0, xMax: Math.max(Math.abs(tt), 1) * 1.55, yMin: -zLim, yMax: zLim, padT: 42, xLabel: "τ_t [MPa]", title: "Shear τ_t(r)", padL: 10, yLabels: false, xCount: 3 });
    [F1, F2].forEach((Fr) => {
      if (d > 0) {
        Fr.clipOpen();
        const yHi = Fr.Y(d / 2), yLo = Fr.Y(-d / 2);
        S.rect(Fr.pl, yHi, Fr.pr - Fr.pl, yLo - yHi, { fill: P.soft, fillOp: P.print ? 0.08 : 0.1, stroke: null });
        if (Fr === F1) S.text((Fr.pl + Fr.pr) / 2, Fr.Y(0) + 3.5 * k, "bore", { size: 9.5, fill: P.soft, anchor: "middle" });
        Fr.clipClose();
      }
    });
    const prof = Array.isArray(o.profile) && o.profile.length > 2 ? o.profile : null;
    const runs = [];
    if (prof) {
      let cur = [];
      prof.forEach((pt) => {
        if (pt.in_material !== false) cur.push(pt);
        else if (cur.length) { runs.push(cur); cur = []; }
      });
      if (cur.length) runs.push(cur);
    }
    F1.clipOpen();
    S.line(F1.X(sz), F1.pt, F1.X(sz), F1.pb, { stroke: P.soft, w: 0.9, dash: [4, 4] });
    runs.forEach((run) => {
      if (run.length < 2) return;
      const pts = run.map((p) => [F1.X(p.sigma_mpa), F1.Y(p.z_mm)]);
      S.polygon([[F1.X(0), pts[0][1]], ...pts, [F1.X(0), pts[pts.length - 1][1]]], { fill: P.accent, fillOp: 0.16, stroke: null });
      S.poly(pts, { stroke: P.accent, w: 2 });
    });
    F1.clipClose();
    F2.clipOpen();
    runs.forEach((run) => {
      if (run.length < 2) return;
      const pts = run.map((p) => [F2.X(Math.abs(p.tau_mpa)), F2.Y(p.z_mm)]);
      S.polygon([[F2.X(0), pts[0][1]], ...pts, [F2.X(0), pts[pts.length - 1][1]]], { fill: P.soft, fillOp: 0.18, stroke: null });
      S.poly(pts, { stroke: P.ink, w: 1.6 });
    });
    F2.clipClose();
    const sf = +inp.r_e_mpa > 0 && sv > 0 ? +inp.r_e_mpa / sv : Infinity;
    const svc = sf >= 1.5 ? P.ok : sf >= 1.0 ? P.warn : P.fail;
    S.text(a.x + 2 * k, a.y + 26 * k, `σ_{v,M} = ${num(sv)} MPa · ${crit.top ? "top" : "bottom"} fibre`, { size: 10.2, fill: svc });
    S.callout(F1.X(sTop), F1.Y(zMax), F1.X(sTop) + (sTop >= 0 ? -16 : 16) * k, F1.Y(zMax) - 12 * k, `σ_top = ${num(sTop)}`, { color: P.accent, bounds: F1.box, side: sTop >= 0 ? "left" : "right" });
    S.callout(F1.X(sBot), F1.Y(-zMax), F1.X(sBot) + (sBot >= 0 ? -16 : 16) * k, F1.Y(-zMax) + 12 * k, `σ_bottom = ${num(sBot)}`, { color: P.accent, bounds: F1.box, side: sBot >= 0 ? "left" : "right" });
    S.callout(F2.X(tt), F2.Y(zMax), F2.X(tt) - 14 * k, F2.Y(zMax) + 2 * k, `τ_t = ${num(tt)}`, { color: P.ink, bounds: F2.box, side: "left" });
  }

  /* 5. flow · Ramberg–Osgood (1943) & Ludwik (1909) flow curves */
  function flow(S, inp, out) {
    const r = need(out.flow_curve, "flow_curve", "P2 and P3 must lie in the plastic range below the Hooke line.");
    const ro = need(r.ramberg_osgood, "flow_curve.ramberg_osgood"), lu = r.ludwik, E = r.e_mpa || ro.e_mpa, P = S.P, k = S.k;
    const sp = Array.isArray(r.support_points) && r.support_points.length === 3
      ? r.support_points.map((p) => [p.eps * 100, p.sigma_mpa])
      : [[0.1, +inp.s1], [0.5, +inp.s2], [2.0, +inp.s3]];
    const rustCurve = Array.isArray(r.curve) && r.curve.length > 2 ? r.curve : null;
    if (!rustCurve) throw new Error("Flow curve returned too few points.");
    const xMax = fin(r.eps_max) && r.eps_max > 0 ? r.eps_max * 100 : 2.5;
    const maxY = Math.max(...rustCurve.map((p) => Math.max(p.sigma_ludwik_mpa || 0, p.sigma_ro_mpa || 0)));
    const yMax = niceCeil(Math.max(sp[2][1] * 1.18, maxY * 1.08, 400));
    const L = S.layout("single");
    const F = S.frame(L.A, { xMin: 0, xMax, yMin: 0, yMax, xLabel: "total strain ε [%]", yLabel: "σ [MPa]", title: "Flow curve · Ramberg–Osgood (1943) & Ludwik (1909)" });
    const roCurve = (Fr, eMax) => rustCurve.filter((p) => p.eps * 100 <= eMax * 1.05 && fin(p.sigma_ro_mpa)).map((p) => [Fr.X(p.eps * 100), Fr.Y(p.sigma_ro_mpa)]);
    const luCurve = (Fr, eMax) => rustCurve.filter((p) => p.eps * 100 <= eMax * 1.05 && fin(p.sigma_ludwik_mpa)).map((p) => [Fr.X(p.eps * 100), Fr.Y(p.sigma_ludwik_mpa)]);
    const guides = (Fr) => {
      S.line(Fr.X(0), Fr.Y(0), Fr.X((yMax / E) * 100), Fr.Y(yMax), { stroke: P.soft, w: 1, dash: [2, 4] });
      S.line(Fr.X(0.2), Fr.Y(0), Fr.X(0.2 + (yMax / E) * 100), Fr.Y(yMax), { stroke: P.warn, w: 1, dash: [6, 4] });
    };
    F.clipOpen();
    guides(F);
    S.poly(luCurve(F, xMax), { stroke: P.soft, w: 1.6, dash: [7, 4] });
    S.poly(roCurve(F, xMax), { stroke: P.accent, w: 2.3 });
    F.clipClose();
    const rp = ro.r_p02_mpa, rpE = (rp / E + 0.002) * 100;
    S.dot(F.X(rpE), F.Y(rp), { color: P.warn });
    sp.forEach(([e, s]) => S.dot(F.X(e), F.Y(s), { color: P.ok, r: 4 }));
    const legItems = [
      { label: `Ramberg–Osgood  H = ${num(ro.h_mpa, 0)}, n = ${num(ro.n, 2)}`, color: P.accent, w: 2.3 },
      { label: lu ? `Ludwik  K_L = ${num(lu.k_l_mpa, 0)}, n_L = ${num(lu.n_l, 3)}` : "Ludwik", color: P.soft, dash: [7, 4] },
      { label: `Hooke  E = ${num(E / 1000, 1)} GPa`, color: P.soft, dash: [2, 4], w: 1 },
      { label: "0.2 % offset line", color: P.warn, dash: [6, 4], w: 1 },
      { label: "support points P_1…P_3", color: P.ok, kind: "dot" },
    ];
    if (S.compact) S.legend(F.pr - 8 * k, F.pb - 8 * k, legItems, { anchor: "end", valign: "bottom" });
    else S.legend(F.pl + (F.pr - F.pl) * 0.22, F.pb - 10 * k, legItems, { valign: "bottom" });
    S.callout(F.X(rpE), F.Y(rp), F.X(rpE) + 42 * k, F.Y(rp) + 38 * k, `R_{p0.2} = ${num(rp, 0)} MPa (RO) · ${num(lu ? lu.r_p02_mpa : NaN, 0)} (Ludwik)`, { color: P.warn, bounds: F.box, noDot: true });
    sp.forEach(([e, s], i) => {
      const dx = i === 0 ? 22 : i === 1 ? -18 : -30;
      const dy = i === 0 ? (S.compact ? -32 : -22) : i === 1 ? -34 : -22;
      S.callout(F.X(e), F.Y(s), F.X(e) + dx * k, F.Y(s) + dy * k, `P_${i + 1} (${num(e, 1)} %, ${num(s, 0)})`, { color: P.ok, bounds: F.box, noDot: true });
    });
    if (!S.compact) {
      const iw = (F.pr - F.pl) * 0.34, ih = (F.pb - F.pt) * 0.44;
      const ib = R(F.pr - iw - 8 * k, F.pb - ih - 8 * k, iw, ih);
      S.rect(ib.x, ib.y, ib.w, ib.h, { fill: P.paper, stroke: P.dim, w: 0.9, rx: 6 * k });
      const Fi = S.frame(ib, { xMin: 0, xMax: 0.6, yMin: 0, yMax, padL: 36, padB: 20, padT: 18, padR: 8, xCount: 3, yCount: 3 });
      S.text(ib.x + 6 * k, ib.y + 12 * k, "zoom ε ≤ 0.6 %", { size: 9, fill: P.soft, font: FONT_SUB });
      Fi.clipOpen();
      guides(Fi);
      S.line(Fi.X(0.01), Fi.Y(0), Fi.X(0.01 + (yMax / E) * 100), Fi.Y(yMax), { stroke: P.soft, w: 0.8, dash: [1, 3] });
      S.poly(luCurve(Fi, 0.6), { stroke: P.soft, w: 1.4, dash: [7, 4] });
      S.poly(roCurve(Fi, 0.6), { stroke: P.accent, w: 2 });
      Fi.clipClose();
      const r01 = ro.r_p001_mpa;
      S.dot(Fi.X((r01 / E + 0.0001) * 100), Fi.Y(r01), { color: P.warn, r: 2.8 });
      S.dot(Fi.X(rpE), Fi.Y(rp), { color: P.warn, r: 2.8 });
      S.text(Fi.X(rpE) + 6 * k, Fi.Y(rp) + 12 * k, `R_{p0.01} = ${num(r01, 0)}`, { size: 9, fill: P.warn });
    }
  }

  /* 6. yield · Rankine (1858), Tresca (1864), von Mises (1913) yield loci */
  function yieldPlate(S, inp, out) {
    const h = need(out.yield_criteria, "yield_criteria"), P = S.P, k = S.k;
    const sx = +inp.sigma_x, sy = +inp.sigma_y, t = +inp.tau_xy, Re = +inp.r_e_mpa, Rm = +inp.r_m_mpa;
    if (!(Re > 0)) throw new Error("Yield strength R_e must be positive.");
    const m = (sx + sy) / 2, rr = Math.hypot((sx - sy) / 2, t), p1 = m + rr, p2 = m - rr;
    const L = S.layout("split", 0.56);
    const lim = Math.max(Re, Math.abs(p1), Math.abs(p2)) * 1.28;
    const F = S.frame(L.A, { xMin: -lim, xMax: lim, yMin: -lim, yMax: lim, equal: true, xLabel: "σ_1 [MPa]", yLabel: "σ_2 [MPa]", title: "Yield loci · plane stress (σ_3 = 0)", xCount: 5, yCount: 5 });
    const T = (a, b) => [F.X(a), F.Y(b)];
    F.clipOpen();
    S.polygon([[Re, Re], [-Re, Re], [-Re, -Re], [Re, -Re]].map(([a, b]) => T(a, b)), { stroke: P.soft, w: 1.2, dash: [2, 4] });
    const el = [];
    for (let i = 0; i < 180; i++) {
      const th = (2 * Math.PI * i) / 180, u = Math.SQRT2 * Re * Math.cos(th), v = Math.sqrt(2 / 3) * Re * Math.sin(th);
      el.push(T((u + v) / Math.SQRT2, (u - v) / Math.SQRT2));
    }
    S.polygon(el, { fill: P.accent, fillOp: 0.09, stroke: P.accent, w: 2 });
    S.polygon([[Re, 0], [Re, Re], [0, Re], [-Re, 0], [-Re, -Re], [0, -Re]].map(([a, b]) => T(a, b)), { stroke: P.warn, w: 1.4, dash: [7, 4] });
    const svp = Math.sqrt(p1 * p1 - p1 * p2 + p2 * p2);
    const sF = fin(h.s_yield_vm) ? h.s_yield_vm : (svp > 1e-9 ? Re / svp : Infinity);
    if (fin(sF)) {
      const f = Math.max(sF, 1);
      S.line(F.X(0), F.Y(0), F.X(p1 * f), F.Y(p2 * f), { stroke: P.ink, w: 1, dash: [4, 3] });
    }
    F.clipClose();
    const pc = !fin(sF) || sF >= 1.5 ? P.ok : sF >= 1 ? P.warn : P.fail;
    if (fin(sF)) {
      const b = T(p1 * sF, p2 * sF);
      S.dot(b[0], b[1], { color: P.accent, hollow: true });
      S.callout(b[0], b[1], b[0] + 26 * k, b[1] - 22 * k, `von Mises limit · S_y = ${num(sF, 2)}`, { color: P.accent, bounds: F.box, noDot: true });
    }
    const pp = T(p1, p2);
    S.dot(pp[0], pp[1], { color: pc, r: 4.4 });
    S.callout(pp[0], pp[1], pp[0] + 24 * k, pp[1] + 26 * k, `(σ_1, σ_2) = (${num(p1)}, ${num(p2)})`, { color: pc, bounds: F.box, noDot: true });
    S.callout(F.X(Re), F.Y(0), F.X(Re) + 14 * k, F.Y(0) + 18 * k, `R_e = ${num(Re, 0)}`, { color: P.soft, bounds: F.box });

    const b = L.B, bt = R(b.x, b.y, b.w, b.h * 0.56);
    const rows = [
      { n: "Rankine (max principal)", v: h.sigma_rankine_mpa, c: P.soft },
      { n: "Tresca (max shear)", v: h.sigma_tresca_mpa, c: P.warn },
      { n: "von Mises (distortion)", v: h.sigma_vm_mpa, c: P.accent },
    ];
    const vmax = niceCeil(Math.max(Re, ...rows.map((q) => q.v || 0)) * 1.22);
    const G = S.frame(bt, { xMin: 0, xMax: vmax, yMin: 0, yMax: 3, yLabels: false, yTicks: false, xLabel: "σ_eq [MPa]", title: "Equivalent stress vs R_e", padL: 10, xCount: S.compact ? 5 : 4 });
    rows.forEach((q, i) => {
      const yc = G.Y(2.5 - i), bh = (G.pb - G.pt) * 0.11;
      S.text(G.pl + 4 * k, yc - bh - 5 * k, q.n, { size: 9.8, fill: P.soft });
      S.rect(G.X(0), yc - bh / 2, G.X(Math.max(q.v, 0)) - G.X(0), bh, { fill: q.c, fillOp: 0.75, stroke: null, rx: 2 * k });
      const S_ = q.v > 0 ? Re / q.v : Infinity;
      S.text(G.X(Math.max(q.v, 0)) + 6 * k, yc + 4 * k, `${num(q.v)} · S = ${num(S_, 2)}`, { size: 9.8 });
    });
    S.line(G.X(Re), G.pt, G.X(Re), G.pb, { stroke: P.fail, w: 1.3, dash: [5, 3] });
    S.text(G.X(Re), G.pt - 4 * k, "R_e", { size: 9.8, fill: P.fail, anchor: "middle" });
    S.legend(b.x + 4 * k, b.y + b.h * 0.6, [
      { label: "Rankine square (1858)", color: P.soft, dash: [2, 4], w: 1.2 },
      { label: "Tresca hexagon (1864)", color: P.warn, dash: [7, 4], w: 1.4 },
      { label: "von Mises ellipse (1913)", color: P.accent, w: 2 },
      { label: "load point (σ_1, σ_2)", color: pc, kind: "dot" },
    ]);
    S.specLines(b.x + 4 * k, b.y + b.h - 22 * k, [
      `τ_oct = ${num(h.tau_oct_mpa)}  ·  σ_hyd = ${num(h.sigma_hydrostatic_mpa)} MPa`,
      `triaxiality η = ${num(h.triaxiality, 2)}  ·  R_m = ${num(fin(Rm) ? Rm : Re * 1.4, 0)} MPa`,
    ]);
  }

  /* 7. notch · shaft notch geometry + Neuber (1937/1958) K_t(r/t) curves */
  function notch(S, inp, out) {
    const k8 = need(out.notch_kt_curve, "notch_kt_curve"), P = S.P, k = S.k;
    const res = need(k8.current, "notch_kt_curve.current");
    const D = +inp.d_major_mm, d = +inp.d_minor_mm, r = +inp.radius_mm;
    const kfRaw = inp.notch_form;
    const form = kfRaw && typeof kfRaw === "object" && kfRaw.VNotch ? "VNotch" : String(kfRaw || "Shoulder");
    const vAng = kfRaw && typeof kfRaw === "object" && kfRaw.VNotch ? +kfRaw.VNotch.flank_angle_deg : (+inp.flank_angle_deg || 60);
    const t = (D - d) / 2;
    if (!(t > 0) || !(r > 0)) throw new Error("Geometry requires D > d and r > 0.");
    const L = S.layout("stack", 0.48), a = L.A;
    const title = form === "Shoulder" ? "Shouldered shaft · fillet radius r" : form === "VNotch" ? `V-notched shaft (${num(vAng, 0)}°) · root radius r` : "U-grooved shaft · groove radius r";
    S.panelTitle(a, title);
    const len = D * 2.6;
    const sc = Math.min((a.w - 190 * k) / len, (a.h - 62 * k) / D);
    const xm = a.x + a.w * 0.5, ym = a.y + 14 * k + (a.h - 26 * k) / 2;
    const SX = (x) => xm + x * sc, SY = (y) => ym - y * sc;
    const up = [];
    let root, rMid, rr = r, tDimX;
    const arc = (cxm, cym, rad_, a0, a1, n = 24) => { for (let i = 0; i <= n; i++) { const th = a0 + ((a1 - a0) * i) / n; up.push([cxm + rad_ * Math.cos(th), cym + rad_ * Math.sin(th)]); } };
    if (form === "Shoulder") {
      rr = Math.min(r, t);
      const xs = -len * 0.12;
      up.push([-len / 2, D / 2], [xs, D / 2]);
      arc(xs + rr, d / 2 + rr, rr, Math.PI, 1.5 * Math.PI);
      up.push([len / 2, d / 2]);
      root = [xs + rr * (1 - Math.SQRT1_2), d / 2 + rr * (1 - Math.SQRT1_2)];
      rMid = root;
      tDimX = xs - len * 0.08;
    } else if (form === "VNotch") {
      const psi = rad(Math.min(Math.max(vAng, 0), 140) / 2), yc = d / 2 + r;
      const tp = [r * Math.cos(psi), yc - r * Math.sin(psi)];
      const s = (D / 2 - tp[1]) / Math.cos(psi);
      if (s > 0) {
        const xo = tp[0] + s * Math.sin(psi);
        up.push([-len / 2, D / 2], [-xo, D / 2], [-tp[0], tp[1]]);
        arc(0, yc, r, Math.PI + psi, 2 * Math.PI - psi);
        up.push([xo, D / 2], [len / 2, D / 2]);
      } else {
        const dx = Math.sqrt(Math.max(r * r - (r - t) ** 2, 0));
        up.push([-len / 2, D / 2], [-dx, D / 2]);
        arc(0, yc, r, Math.atan2(t - r, -dx) + 2 * Math.PI, Math.atan2(t - r, dx) + 2 * Math.PI);
        up.push([len / 2, D / 2]);
      }
      root = [0, d / 2];
      rMid = [r * Math.cos(rad(-60)), yc + r * Math.sin(rad(-60))];
      tDimX = -len * 0.3;
    } else {
      const yc = d / 2 + r;
      up.push([-len / 2, D / 2]);
      if (r >= t) {
        const dx = Math.sqrt(Math.max(r * r - (r - t) ** 2, 0));
        up.push([-dx, D / 2]);
        let a0 = Math.atan2(t - r, -dx); const a1 = Math.atan2(t - r, dx);
        if (a0 > a1) a0 -= 2 * Math.PI;
        arc(0, yc, r, a0, a1);
      } else {
        up.push([-r, D / 2], [-r, yc]);
        arc(0, yc, r, Math.PI, 2 * Math.PI);
        up.push([r, D / 2]);
      }
      up.push([len / 2, D / 2]);
      root = [0, d / 2];
      rMid = [r * Math.cos(rad(-50)), yc + r * Math.sin(rad(-50))];
      tDimX = -len * 0.3;
    }
    const top = up.map(([x, y]) => [SX(x), SY(y)]);
    const bot = up.slice().reverse().map(([x, y]) => [SX(x), SY(-y)]);
    S.polygon(top.concat(bot), { fill: P.print ? "#000" : P.fill, fillOp: P.print ? 0.06 : undefined, stroke: P.ink, w: 1.4 });
    S.line(SX(-len / 2) - 12 * k, ym, SX(len / 2) + 12 * k, ym, { stroke: P.dim, w: 0.9, dash: [10, 3, 2, 3] });
    const xl = SX(-len / 2) - 16 * k;
    S.arrow(xl, SY(D / 2), xl, SY(-D / 2), { color: P.soft, w: 0.9, head: 6, both: true });
    S.text(xl - 8 * k, ym - 16 * k, `⌀D = ${num(D, 0)}`, { size: 10, anchor: "end" });
    const xr = form === "Shoulder" ? SX(len / 2) + 16 * k : SX(0);
    S.arrow(xr, SY(d / 2), xr, SY(-d / 2), { color: P.soft, w: 0.9, head: 6, both: true });
    S.text(xr + 8 * k, ym - 16 * k, `⌀d = ${num(d, 0)}`, { size: 10, anchor: "start" });
    const xt = SX(tDimX);
    S.line(xt - 4 * k, SY(d / 2), SX(root[0]), SY(d / 2), { stroke: P.soft, w: 0.6, dash: [2, 2] });
    S.arrow(xt, SY(D / 2), xt, SY(d / 2), { color: P.soft, w: 0.9, head: 5, both: true });
    S.text(xt - 5 * k, (SY(D / 2) + SY(d / 2)) / 2 + 4 * k, `t = ${num(t, 1)}`, { size: 9.5, anchor: "end" });
    const pr = [SX(rMid[0]), SY(rMid[1])];
    S.callout(pr[0], pr[1], pr[0] + 34 * k, SY(D / 2) - 8 * k, `r = ${num(r, 1)}${form === "Shoulder" && r > t ? " (drawn ≤ t)" : ""}`, { color: P.ink, bounds: a });
    const rt = [SX(root[0]), SY(-root[1])];
    S.dot(rt[0], rt[1], { color: P.warn, r: 3.8 });
    S.callout(rt[0], rt[1], rt[0] + 40 * k, SY(-D / 2) + 14 * k, "σ_max = K_t · σ_n", { color: P.warn, bounds: a, noDot: true });
    [[SX(-len / 2) - 22 * k, -1], [SX(len / 2) + 22 * k, 1]].forEach(([x0, sg]) => S.arrow(x0, ym, x0 + sg * 28 * k, ym, { color: P.accent, w: 1.4 }));

    const b = L.B, curve = Array.isArray(k8.points) ? k8.points : [];
    const family = Array.isArray(k8.family) ? k8.family : [];
    const series = [
      { key: "k_tz", n: "tension K_tz", c: P.accent, dash: null, v: res.k_tz },
      { key: "k_tb", n: "bending K_tb", c: P.ink, dash: [7, 4], v: res.k_tb },
      { key: "k_tt", n: "torsion K_tt", c: P.soft, dash: [2, 4], v: res.k_tt },
    ];
    const rtNow = res.r_over_t;
    if (curve.length > 2) {
      const pts = curve.filter((p) => p.r_over_t > 0);
      const xs = pts.map((p) => p.r_over_t);
      const yMax = niceCeil(Math.max(...pts.map((p) => Math.max(p.k_tz || 0, p.k_tb || 0, p.k_tt || 0)), res.k_tz) * 1.08);
      const G = S.frame(b, { xMin: Math.min(...xs, rtNow), xMax: Math.max(...xs, rtNow), xLog: true, yMin: 1, yMax, xLabel: "r / t", yLabel: "K_t", title: `Neuber (1937/1958) K_t vs r/t · d/D = ${num(res.d_ratio, 3)}` });
      G.clipOpen();
      family.forEach((fam) => {
        const fp = (fam.points || []).filter((p) => p.r_over_t > 0 && fin(p.k_tz));
        if (fp.length > 2) S.poly(fp.map((p) => [G.X(p.r_over_t), G.Y(p.k_tz)]), { stroke: P.dim, w: 0.9, op: P.print ? 0.35 : 0.7 });
      });
      series.forEach((s) => S.poly(pts.filter((p) => fin(p[s.key])).map((p) => [G.X(p.r_over_t), G.Y(p[s.key])]), { stroke: s.c, w: s.key === "k_tz" ? 2.2 : 1.7, dash: s.dash }));
      S.line(G.X(rtNow), G.pt, G.X(rtNow), G.pb, { stroke: P.warn, w: 1, dash: [4, 3] });
      G.clipClose();
      series.forEach((s, i) => {
        S.dot(G.X(rtNow), G.Y(s.v), { color: s.c });
        const dx = i === 2 ? -24 : 34, dy = i === 2 ? 16 : -(22 - i * 10);
        S.callout(G.X(rtNow), G.Y(s.v), G.X(rtNow) + dx * k, G.Y(s.v) + dy * k, `${s.n} = ${num(s.v, 2)}`, { color: s.c, bounds: G.box, noDot: true });
      });
      const leg = series.map((s) => ({ label: s.n, color: s.c, dash: s.dash, w: 1.8 }));
      if (family.length) leg.push({ label: `K_tz family (d/D = ${family.map((f) => num(f.d_ratio, 1)).join("/")})`, color: P.dim, w: 1 });
      S.legend(G.pr - 6 * k, G.pt + 6 * k, leg, { anchor: "end" });
    }
  }

  /* 8. neuber · Neuber (1961) vs Dixon–Strannigan (1964) notch plasticity */
  function neuber(S, inp, out) {
    const n = need(out.neuber_curve, "neuber_curve"), P = S.P, k = S.k;
    const cv = Array.isArray(n.curve) ? n.curve : [];
    if (cv.length < 2) throw new Error("The Neuber curve has too few points.");
    const xMax = cv[cv.length - 1].eps_max * 100;
    const yMax = niceCeil(Math.max(n.sigma_n_target_dixon_mpa, n.sigma_n_target_neuber_mpa, n.sigma_max_target_mpa) * 1.16);
    const L = S.layout("single");
    const F = S.frame(L.A, { xMin: 0, xMax, yMin: 0, yMax, xLabel: "notch-root strain ε_max [%]", yLabel: "σ [MPa]", title: "Component flow curve · Neuber (1961) vs Dixon–Strannigan (1964)" });
    const p1 = cv.find((p) => p.eps_max > 0);
    const E = p1 && p1.sigma_max_mpa > 0 ? p1.sigma_max_mpa / p1.eps_max : 210000;
    const line = (key) => cv.map((p) => [F.X(p.eps_max * 100), F.Y(p[key])]);
    F.clipOpen();
    S.line(F.X(0), F.Y(0), F.X(((yMax * n.k_t) / E) * 100), F.Y(yMax), { stroke: P.soft, w: 1, dash: [2, 4] });
    S.line(F.pl, F.Y(n.sigma_nf_mpa), F.pr, F.Y(n.sigma_nf_mpa), { stroke: P.dim, w: 1, dash: [6, 4] });
    S.poly(line("sigma_max_mpa"), { stroke: P.warn, w: 1.4 });
    S.poly(line("sigma_n_dixon_mpa"), { stroke: P.soft, w: 1.9, dash: [7, 4] });
    S.poly(line("sigma_n_neuber_mpa"), { stroke: P.accent, w: 2.4 });
    F.clipClose();
    const xe = F.X(xMax);
    S.callout(xe, F.Y(n.sigma_n_target_neuber_mpa), xe - 26 * k, F.Y(n.sigma_n_target_neuber_mpa) + 42 * k, `σ_n Neuber = ${num(n.sigma_n_target_neuber_mpa)}`, { color: P.accent, bounds: F.box, side: "left" });
    S.callout(xe, F.Y(n.sigma_n_target_dixon_mpa), xe - 36 * k, F.Y(n.sigma_n_target_dixon_mpa) - 16 * k, `σ_n Dixon = ${num(n.sigma_n_target_dixon_mpa)}`, { color: P.soft, bounds: F.box });
    S.callout(xe, F.Y(n.sigma_max_target_mpa), xe - 60 * k, F.Y(n.sigma_max_target_mpa) - 14 * k, `σ_max = ${num(n.sigma_max_target_mpa)} (local)`, { color: P.warn, bounds: F.box });
    S.text(F.pr - 6 * k, F.Y(n.sigma_nf_mpa) + 14 * k, `σ_nF = ${num(n.sigma_nf_mpa)} · first yield`, { size: 9.8, fill: P.soft, anchor: "end" });
    S.specLines(F.pl + 8 * k, F.pt + 16 * k, [
      `K_t = ${num(n.k_t, 2)}  ·  target ε_max = ${num(xMax, 2)} %`,
      `n_pl = ${num(n.n_pl_target, 2)}  ·  K_σ = ${num(n.k_sigma_target, 2)}  ·  K_ε = ${num(n.k_eps_target, 2)}`,
    ], { fill: P.ink });
    S.legend(F.pr - 6 * k, F.pb - 8 * k, [
      { label: "σ_n Neuber (1961)", color: P.accent, w: 2.4 },
      { label: "σ_n Dixon–Strannigan (1964)", color: P.soft, dash: [7, 4] },
      { label: "local σ_max (ideal-plastic)", color: P.warn, w: 1.4 },
      { label: "elastic σ_n = E·ε / K_t", color: P.soft, dash: [2, 4], w: 1 },
    ], { anchor: "end", valign: "bottom" });
  }

  /* 9. static · stress-category static assessment against user targets */
  function staticPlate(S, inp, out) {
    const z = need(out.static_assessment, "static_assessment"), P = S.P, k = S.k;
    const re = +inp.r_e_mpa, rm = +inp.r_m_mpa, sm = +inp.sigma_m;
    if (!(rm >= re)) throw new Error("Tensile strength R_m must not be below yield strength R_e.");
    const L = S.layout("split", 0.58);
    const lims = [
      { n: "σ_allow", v: z.sigma_allow_mpa, c: P.ok },
      { n: "R_e", v: re, c: P.warn },
      { n: "R_flow", v: z.flow_stress_mpa, c: P.soft },
      { n: "R_m", v: rm, c: P.fail },
    ].filter((q) => fin(q.v));
    const vmax = niceCeil(Math.max(rm, z.sigma_local_eq_mpa || 0) * 1.1);
    const G = S.frame(L.A, { xMin: 0, xMax: vmax, yMin: 0, yMax: 2, yTicks: false, yLabels: false, padL: 12, padT: 58, xLabel: "equivalent stress σ_eq [MPa]", title: "Stress categories vs material limits", xCount: S.compact ? 4 : 6 });
    const bh = (G.pb - G.pt) * 0.17;
    const rowY = [G.Y(1.45), G.Y(0.5)];
    S.text(G.pl + 4 * k, rowY[0] - bh / 2 - 7 * k, "primary membrane P_m (Tresca)", { size: 9.8, fill: P.soft });
    S.rect(G.X(0), rowY[0] - bh / 2, G.X(z.sigma_primary_tresca_mpa) - G.X(0), bh, { fill: P.accent, fillOp: 0.8, stroke: null, rx: 2 * k });
    S.text(G.X(z.sigma_primary_tresca_mpa) + 6 * k, rowY[0] + 4 * k, num(z.sigma_primary_tresca_mpa), { size: 10 });
    S.text(G.pl + 4 * k, rowY[1] - bh / 2 - 7 * k, "membrane + peak, local yield (von Mises)", { size: 9.8, fill: P.soft });
    const smx = Math.min(Math.max(sm, 0), z.sigma_local_eq_mpa);
    S.rect(G.X(0), rowY[1] - bh / 2, G.X(smx) - G.X(0), bh, { fill: P.accent, fillOp: 0.8, stroke: null, rx: 2 * k });
    S.rect(G.X(smx), rowY[1] - bh / 2, G.X(z.sigma_local_eq_mpa) - G.X(smx), bh, { fill: P.accent, fillOp: 0.32, stroke: P.accent, w: 0.8, rx: 2 * k });
    S.text(G.X(z.sigma_local_eq_mpa) + 6 * k, rowY[1] + 4 * k, num(z.sigma_local_eq_mpa), { size: 10 });
    lims.slice().sort((p, q) => p.v - q.v).forEach((q, i) => {
      const x = G.X(q.v);
      S.line(x, G.pt, x, G.pb, { stroke: q.c, w: 1.2, dash: [5, 3] });
      S.text(x, G.pt - (8 + (i % 2) * 13) * k, `${q.n} ${num(q.v, 0)}`, { size: 9.5, fill: q.c, anchor: "middle" });
    });

    const rows = [
      { n: "S_y yield", v: z.s_yield, req: z.req_sf, ok: z.pass_yield, soft: z.pass_plastic },
      { n: "S_pl limited plastic", v: z.s_plastic, req: z.req_spl, ok: z.pass_plastic },
      { n: "S_u ductile collapse", v: z.s_ultimate, req: z.req_sb, ok: z.pass_ultimate },
    ];
    const xm = niceCeil(Math.max(4, ...rows.map((q) => (fin(q.v) ? q.v : 0)), z.req_sb || 2.5) * 1.12);
    const H = S.frame(L.B, { xMin: 0, xMax: xm, yMin: 0, yMax: 3.6, yTicks: false, yLabels: false, padL: 12, xLabel: "safety factor S", title: "Safety factors · user targets", xCount: 4 });
    rows.forEach((q, i) => {
      const yc = H.Y(3.1 - i * 1.05);
      const ok = q.ok != null ? !!q.ok : (!fin(q.v) || !fin(q.req) || q.v >= q.req);
      const c = ok ? P.ok : q.soft ? P.warn : P.fail;
      S.text(H.pl + 4 * k, yc - 12 * k, q.n, { size: 9.8, fill: P.soft });
      S.text(H.pr - 4 * k, yc - 12 * k, fin(q.v) ? num(q.v, 2) : INF, { size: 10.5, fill: c, anchor: "end" });
      S.line(H.X(0), yc, H.X(xm), yc, { stroke: P.dim, w: 3, op: P.print ? 0.3 : 1 });
      if (fin(q.req)) {
        S.line(H.X(q.req), yc - 7 * k, H.X(q.req), yc + 7 * k, { stroke: P.ink, w: 1.6 });
        S.text(H.X(q.req), yc + 18 * k, `target ${num(q.req, 2)}`, { size: 9, fill: P.soft, anchor: "middle" });
      }
      const xv = H.X(Math.min(fin(q.v) ? q.v : xm, xm));
      S.line(H.X(0), yc, xv, yc, { stroke: c, w: 3 });
      S.dot(xv, yc, { color: c, r: 5 });
    });
    const pass = !!z.passed;
    S.text(H.pl + 4 * k, H.Y(0.15), pass ? "Check passed" : "Check failed", { size: 12, fill: pass ? P.ok : P.fail, font: FONT_SUB, weight: 600 });
    if (z.reverse_yield_warning) S.text(H.pr - 4 * k, H.Y(0.15), "reverse-yield warning", { size: 9.5, fill: P.warn, anchor: "end" });
  }

  /* 10. sn · Basquin (1910) synthetic log-log S–N curve */
  function sn(S, inp, out) {
    const w = need(out.sn_curve, "sn_curve"), P = S.P, k = S.k;
    const ND = (w.knee_endurance && w.knee_endurance.n) || w.n_d || 2e6;
    const kk = w.k_slope || (+inp.k_slope > 0 ? +inp.k_slope : 7);
    const sAD = (w.knee_endurance && w.knee_endurance.sigma_an_mpa) || w.sigma_an_endurance_mpa;
    const san = (w.operating_point && fin(w.operating_point.sigma_an_mpa)) ? w.operating_point.sigma_an_mpa : +inp.sigma_an_mpa;
    const sB = fin(w.sigma_an_static_mpa) && w.sigma_an_static_mpa > 0 ? w.sigma_an_static_mpa : Infinity;
    if (!(sAD > 0) || !(san > 0)) throw new Error("The S–N curve requires positive amplitudes.");
    const arr = Array.isArray(w.curve) ? w.curve : [];
    const cpts = arr.map((p) => [p.n, p.sigma_an_mpa]).filter((p) => p[0] > 0 && p[1] > 0);
    if (cpts.length < 2) throw new Error("The S–N curve returned too few points.");
    const NMin = Math.min(1e3, cpts[0][0]);
    const NMax = Math.max(1e8, ND * 100, cpts[cpts.length - 1][0]);
    if (cpts[cpts.length - 1][0] < NMax) cpts.push([NMax, sAD]);
    const yTop = Math.max(Math.max(...cpts.map((p) => p[1])), san) * 1.35;
    const yBot = Math.min(sAD, san) * 0.62;
    const L = S.layout("single");
    const F = S.frame(L.A, { xMin: NMin, xMax: NMax, xLog: true, yLog: true, yMin: yBot, yMax: yTop, xTickMode: "decade", xFmt: powFmt, xLabel: "cycles to failure N", yLabel: "nominal amplitude σ_{a,n} [MPa]", title: "Synthetic S–N curve · Basquin (1910)" });
    const curve = cpts.map(([N, s]) => [F.X(N), F.Y(s)]);
    const bp = w.operating_point;
    const ok = bp ? !!bp.endurance_safe : !!w.endurance_safe;
    const sd = w.s_endurance;
    const opc = !fin(sd) || sd >= 1.5 ? P.ok : sd >= 1 ? P.warn : P.fail;
    F.clipOpen();
    S.polygon([[F.pl, F.pb], ...curve, [F.pr, F.pb]], { fill: P.ok, fillOp: P.print ? 0.05 : 0.06, stroke: null });
    if (fin(sB) && sB < yTop) S.line(F.pl, F.Y(sB), F.pr, F.Y(sB), { stroke: P.fail, w: 1, dash: [6, 4] });
    S.line(F.pl, F.Y(san), F.pr, F.Y(san), { stroke: opc, w: 1.2, dash: [5, 4] });
    S.poly(curve, { stroke: P.accent, w: 2.5 });
    S.line(F.X(ND), F.Y(sAD), F.X(ND), F.pb, { stroke: P.soft, w: 0.9, dash: [3, 3] });
    F.clipClose();
    if (w.knee_static && w.knee_static.n >= NMin && w.knee_static.n <= NMax && w.knee_static.sigma_an_mpa <= yTop) {
      S.dot(F.X(w.knee_static.n), F.Y(w.knee_static.sigma_an_mpa), { color: P.fail, hollow: true, r: 3.8 });
    }
    const kx = F.X(ND), ky = F.Y(sAD);
    S.dot(kx, ky, { color: P.accent, r: 4 });
    const kneeDy = !ok && Math.abs(F.Y(san) - (ky - 28 * k)) < 18 * k ? 24 * k : -28 * k;
    S.callout(kx, ky, kx + 18 * k, ky + kneeDy, `knee N_D = ${sci(ND, 0)} · σ_{an,D} = ${num(sAD)} MPa`, { color: P.accent, bounds: F.box, side: "right", noDot: true });
    const NB = bp && fin(bp.n) ? bp.n : w.life_cycles;
    if (!ok && fin(NB) && NB > 0) {
      const xb = F.X(Math.min(Math.max(NB, NMin), NMax)), yb = F.Y(san);
      S.line(xb, yb, xb, F.pb, { stroke: opc, w: 1, dash: [3, 3] });
      S.dot(xb, yb, { color: opc, r: 4.6 });
      S.callout(xb, yb, xb - 30 * k, yb - 26 * k, `N_B = ${sci(NB, 2)} cycles`, { color: opc, bounds: F.box, noDot: true });
    } else {
      const xb = F.pr - 70 * k, yb = F.Y(san);
      S.arrow(xb, yb, F.pr - 8 * k, yb, { color: opc, w: 1.6 });
      S.dot(xb, yb, { color: opc, r: 4.6 });
      S.text(xb - 8 * k, yb + 16 * k, "below endurance limit · N_B → ∞", { size: 9.8, fill: opc, anchor: "end" });
    }
    S.text(F.pl + 8 * k, F.Y(san) - 7 * k, `σ_{an} = ${num(san, 0)} MPa`, { size: 10, fill: opc });
    if (fin(sB) && sB < yTop) S.text(F.pr - 6 * k, F.Y(sB) - 6 * k, `static limit σ_{an,u} = ${num(sB, 0)}`, { size: 9.5, fill: P.fail, anchor: "end" });
    const smn = +inp.sigma_mn_mpa || 0;
    const info = [
      `S_D = ${num(sd, 2)}  ·  slope k = ${num(kk, 1)}`,
      `σ_{W,comp} = ${num(w.sigma_w_comp_mpa)} MPa  ·  K_f = ${num(+inp.k_f, 2)}`,
    ];
    if (Math.abs(smn) > 1e-6) info.push(`mean stress σ_{mn} = ${num(smn, 0)} MPa`);
    S.specLines(F.pr - 8 * k, F.pt + 16 * k, info, { anchor: "end", fill: P.ink });
  }

  /* 11. haigh · Haigh (1917) mean-stress envelope + residual stress shift */
  function haigh(S, inp, out) {
    const d = need(out.haigh_envelope, "haigh_envelope"), P = S.P, k = S.k;
    const pts = Array.isArray(d.envelope) ? d.envelope : [];
    if (pts.length < 2) throw new Error("The Haigh envelope has too few points.");
    const sa = fin(d.sigma_a_load_mpa) ? d.sigma_a_load_mpa : +inp.sigma_a_load_mpa;
    const smL = fin(d.sigma_m_load_mpa) ? d.sigma_m_load_mpa : +inp.sigma_m_load_mpa;
    const smG = d.sigma_m_total_mpa, saz = d.sigma_a_allow_mpa, rp = d.r_p02_mpa;
    const xs = pts.map((p) => p.sigma_m_mpa);
    const xMin = Math.min(...xs, smG, smL) * 1.06, xMax = Math.max(...xs, smG, smL) * 1.06;
    const yMax = niceCeil(Math.max(...pts.map((p) => p.sigma_a_allow_mpa), sa, saz || 0) * 1.3);
    const L = S.layout("single");
    const F = S.frame(L.A, { xMin, xMax, yMin: 0, yMax, xLabel: "mean stress σ_m [MPa]", yLabel: "amplitude σ_a [MPa]", title: `Haigh (1917) diagram · ${d.material_name} (${d.category || "reference"})` });
    const cv = (key) => pts.map((p) => [F.X(p.sigma_m_mpa), F.Y(p[key])]);
    F.clipOpen();
    const allow = cv("sigma_a_allow_mpa");
    S.polygon([[F.X(pts[0].sigma_m_mpa), F.Y(0)], ...allow, [F.X(pts[pts.length - 1].sigma_m_mpa), F.Y(0)]], { fill: P.accent, fillOp: 0.12, stroke: null });
    S.poly(cv("sigma_a_fatigue_mpa"), { stroke: P.soft, w: 1.4, dash: [7, 4] });
    S.poly(cv("sigma_a_yield_mpa"), { stroke: P.warn, w: 1.2, dash: [5, 4] });
    S.poly(allow, { stroke: P.accent, w: 2.4 });
    F.clipClose();
    const sd = d.s_fatigue;
    const opc = !fin(sd) || sd >= 1.5 ? P.ok : sd >= 1 ? P.warn : P.fail;
    if (Math.abs(smG - smL) > 1e-6) {
      S.dot(F.X(smL), F.Y(sa), { color: P.soft, hollow: true });
      S.arrow(F.X(smL), F.Y(sa), F.X(smG), F.Y(sa), { color: P.soft, w: 1.2, dash: [4, 3] });
      S.text((F.X(smL) + F.X(smG)) / 2, F.Y(sa) - 8 * k, `σ_res = ${num(d.sigma_residual_mpa, 0)}`, { size: 9.8, fill: P.soft, anchor: "middle" });
    }
    if (fin(saz) && saz > 0) {
      const x = F.X(smG);
      S.dot(x, F.Y(saz), { color: P.accent, hollow: true });
      S.arrow(x, F.Y(sa), x, F.Y(saz), { color: opc, w: 1.1, head: 6, both: true, dash: [3, 3] });
      S.callout(x, F.Y(saz), x + 30 * k, F.Y(saz) - 20 * k, `σ_{a,allow} = ${num(saz)}`, { color: P.accent, bounds: F.box, noDot: true });
      S.text(x + 8 * k, (F.Y(sa) + F.Y(saz)) / 2 + 4 * k, `S_D = ${num(sd, 2)}`, { size: 10.5, fill: opc });
    }
    S.dot(F.X(smG), F.Y(sa), { color: opc, r: 5 });
    S.callout(F.X(smG), F.Y(sa), F.X(smG) + 30 * k, F.Y(sa) + 26 * k, `load (σ_m = ${num(smG, 0)}, σ_a = ${num(sa, 0)})`, { color: opc, bounds: F.box, noDot: true });
    if (smG >= 0) S.callout(F.X(0), F.Y(d.sigma_w_mpa), F.X(0) - 26 * k, F.Y(d.sigma_w_mpa) + 28 * k, `σ_W = ${num(d.sigma_w_mpa)}`, { color: P.ink, bounds: F.box, side: "left" });
    else S.callout(F.X(0), F.Y(d.sigma_w_mpa), F.X(0) + 28 * k, F.Y(d.sigma_w_mpa) - 26 * k, `σ_W = ${num(d.sigma_w_mpa)}`, { color: P.ink, bounds: F.box, side: "right" });
    if (fin(rp) && rp > 0 && rp <= xMax) S.callout(F.X(rp), F.Y(0), F.X(rp) - 20 * k, F.Y(0) - 26 * k, `R_{p0.2} = ${num(rp, 0)}`, { color: P.warn, bounds: F.box });
    S.legend(F.pl + 8 * k, F.pt + 8 * k, [
      { label: "allowable amplitude σ_{a,allow}", color: P.accent, kind: "area", fillOp: 0.2 },
      { label: `fatigue limit (${d.model_label || "Haigh"})`, color: P.soft, dash: [7, 4] },
      { label: "yield limit σ_m + σ_a = R_{p0.2}", color: P.warn, dash: [5, 4], w: 1.2 },
      { label: `load point · S_y = ${num(d.s_yield, 2)}`, color: opc, kind: "dot" },
    ]);
  }

  const DRAW = { rosette, mohr, hooke, shaft, flow, yield: yieldPlate, notch, neuber, static: staticPlate, sn, haigh };

  /* ================================================================ public */
  function build(moduleId, ctx, opts) {
    const P = palette(opts && opts.print), compact = !!(opts && opts.compact);
    const c = ctx || {}, inp = c.inputs || {}, out = c.out || {};
    try {
      const fn = DRAW[moduleId];
      if (!fn) throw new Error(`Unknown module "${moduleId}".`);
      if (c.error) throw new Error(String(c.error));
      const S = new Scene(P, compact);
      fn(S, inp, out);
      if (P.print) S.text(S.W - 8, S.H - 6, `Strength of Materials Lab · ${moduleId}`, { size: 8.5, fill: P.soft, anchor: "end", plain: true });
      const m = S.markup();
      if (/NaN|Infinity|undefined/.test(m)) throw new Error("The model returned a non-finite value for this input.");
      return { markup: m, W: S.W, H: S.H, error: null };
    } catch (err) {
      const S2 = new Scene(P, compact);
      const msg = err && err.message ? err.message : String(err);
      noResult(S2, msg);
      return { markup: S2.markup(), W: S2.W, H: S2.H, error: msg };
    }
  }

  function render(moduleId, svgEl, ctx) {
    if (!svgEl) return null;
    let w = 0;
    try { w = svgEl.clientWidth || svgEl.getBoundingClientRect().width || 0; } catch (e) { w = 0; }
    const res = build(moduleId, ctx, { print: false, compact: w > 0 && w < 560 });
    svgEl.setAttribute("viewBox", `0 0 ${res.W} ${res.H}`);
    svgEl.setAttribute("font-family", FONT_MONO);
    svgEl.setAttribute("data-module", moduleId);
    svgEl.setAttribute("data-state", res.error ? "no-result" : "ok");
    svgEl.innerHTML = res.markup;
    svgEl.__festLast = { moduleId, ctx };
    return res;
  }

  function printSvgString(moduleId, ctx) {
    const res = build(moduleId, ctx, { print: true, compact: false });
    return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="${NS}" viewBox="0 0 ${res.W} ${res.H}" width="${res.W * 2}" height="${res.H * 2}" font-family="${FONT_MONO}">${res.markup}</svg>`;
  }

  function exportPrintSvg(svgEl, filename) {
    const last = svgEl && svgEl.__festLast;
    if (!last) return null;
    const xml = printSvgString(last.moduleId, last.ctx);
    try {
      const url = URL.createObjectURL(new Blob([xml], { type: "image/svg+xml" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = filename || `strength-lab-${last.moduleId}.svg`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { /* headless/non-DOM fallback: XML string is still returned */ }
    return xml;
  }

  root.FestDiagrams = {
    version: "2.0.0",
    modules: MODULES.slice(),
    render,
    exportPrintSvg,
    printSvgString,
    markup: (moduleId, ctx, opts) => build(moduleId, ctx, opts || { print: true }),
  };
})(typeof window !== "undefined" ? window : globalThis);
