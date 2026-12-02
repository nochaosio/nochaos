import { useEffect, useRef } from 'react';
import { approach, compact, curve, ease, particleRate } from '../lib/intake.js';

const LANES = [
  ['logs', 'Logs', 'logs/s', '--c1'],
  ['traces', 'Traces', 'spans/s', '--c2'],
  ['metrics', 'Metrics', 'points/s', '--c3'],
  ['events', 'Events', 'events/s', '--c4'],
];
// Particles and guide lines stop this far from the hub's centre: just
// outside its outer ring (30 px + pulse 7 + ring 8), so they arrive at the
// circle instead of running into the number.
const STOP = 66;
const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * What arrives each second, live: one lane per signal shoots particles (as
 * many as its rate, on a log scale) along a curve into a hub that pulses on
 * every arrival; the rates ease to each new value of the usage stream, and
 * the hub counts the items received since the page opened, item by item.
 * Drawn on a canvas with the theme's series colours; numbers are written
 * straight to the DOM each frame so React does not re-render 60 times a
 * second. Static numbers for people who ask for less motion.
 */
export default function LiveIntake({ usage }) {
  const wrap = useRef(null);
  const canvas = useRef(null);
  const rateEls = useRef({});
  const totalEl = useRef(null);
  const sinceEl = useRef(null);
  const monthEl = useRef(null);
  const target = useRef({ rates: {}, month: 0 });

  // New numbers from the stream become targets the animation eases to.
  useEffect(() => {
    const rates = {};
    for (const s of usage?.signals || []) rates[s.signal] = s.items_per_sec || 0;
    target.current = { rates, month: usage?.month_items || 0 };
  }, [usage]);

  useEffect(() => {
    const el = canvas.current;
    const box = wrap.current;
    if (!el || !box) return undefined;
    const ctx = el.getContext('2d');
    const shown = { rates: {}, month: 0 };
    let since = 0;
    let particles = [];
    const owed = {};
    let pulse = 0;
    let colors = {};
    let last = performance.now();
    let frame = 0;
    let raf = 0;
    let W = 0;
    let H = 0;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const readColors = () => {
      const cs = getComputedStyle(box);
      colors = Object.fromEntries(LANES.map(([id, , , v]) => [id, cs.getPropertyValue(v).trim() || '#888']));
      colors.hub = cs.getPropertyValue('--brand').trim() || '#ccc';
      colors.ink = cs.getPropertyValue('--bg').trim() || '#000';
      colors.line = cs.getPropertyValue('--border').trim() || '#444';
    };
    const size = () => {
      W = box.clientWidth;
      H = box.clientHeight;
      el.width = Math.round(W * dpr);
      el.height = Math.round(H * dpr);
      el.style.width = `${W}px`;
      el.style.height = `${H}px`;
    };
    const geometry = () => {
      const x0 = Math.min(170, W * 0.22);
      const hub = [W - Math.min(110, W * 0.16), H / 2];
      const lanes = LANES.map((l, i) => [x0, (H * (i + 0.5)) / LANES.length]);
      return { x0, hub, lanes };
    };
    const writeNumbers = () => {
      let total = 0;
      for (const [id, , unit] of LANES) {
        const v = shown.rates[id] || 0;
        total += v;
        const n = rateEls.current[id];
        if (n) n.textContent = `${compact(v)} ${unit}`;
      }
      for (const [id, v] of Object.entries(shown.rates)) if (!LANES.some(([l]) => l === id)) total += v;
      if (totalEl.current) totalEl.current.textContent = compact(total);
      if (sinceEl.current) sinceEl.current.textContent = Math.floor(since).toLocaleString();
      if (monthEl.current) monthEl.current.textContent = compact(shown.month);
      return total;
    };
    const draw = (g) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      // lanes: faint guide curves into the hub
      ctx.lineWidth = 1;
      ctx.strokeStyle = colors.line;
      ctx.setLineDash([3, 5]);
      LANES.forEach(([id], i) => {
        const a = g.lanes[i];
        const c = [(a[0] + g.hub[0]) / 2, a[1]];
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.quadraticCurveTo(c[0], c[1], g.hub[0] - STOP, g.hub[1]);
        ctx.stroke();
      });
      ctx.setLineDash([]);
      // particles: cartoon dots, filled with an ink outline
      for (const p of particles) {
        const a = g.lanes[p.lane];
        const c = [(a[0] + g.hub[0]) / 2, a[1] + p.wobble];
        const [x, y] = curve(a, c, [g.hub[0] - STOP, g.hub[1]], ease(p.t));
        const r = p.r * (1 - p.t * 0.35);
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = colors[LANES[p.lane][0]];
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = colors.ink;
        ctx.stroke();
      }
      // hub: a ring that swells on every arrival
      const R = 30 + pulse * 7;
      ctx.beginPath();
      ctx.arc(g.hub[0], g.hub[1], R + 8, 0, Math.PI * 2);
      ctx.strokeStyle = colors.hub;
      ctx.globalAlpha = 0.25 + pulse * 0.35;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(g.hub[0], g.hub[1], R, 0, Math.PI * 2);
      ctx.lineWidth = 3;
      ctx.strokeStyle = colors.hub;
      ctx.stroke();
    };
    const tick = (now) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (frame++ % 90 === 0) readColors();
      const g = geometry();
      for (const [id] of LANES) shown.rates[id] = approach(shown.rates[id] ?? 0, target.current.rates[id] || 0, dt, 3);
      shown.month = approach(shown.month, target.current.month, dt, 2);
      const total = writeNumbers();
      since += total * dt;
      // emit particles in proportion to each lane's rate
      LANES.forEach(([id], i) => {
        owed[id] = (owed[id] || 0) + particleRate(shown.rates[id]) * dt;
        while (owed[id] >= 1 && particles.length < 400) {
          owed[id] -= 1;
          particles.push({ lane: i, t: 0, speed: 0.45 + Math.random() * 0.35, r: 3 + Math.random() * 2.5, wobble: (Math.random() - 0.5) * 26 });
        }
      });
      let arrived = 0;
      for (const p of particles) p.t += p.speed * dt;
      particles = particles.filter((p) => (p.t >= 1 ? (arrived++, false) : true));
      pulse = Math.min(1, pulse * Math.exp(-5 * dt) + arrived * 0.12);
      draw(g);
      raf = requestAnimationFrame(tick);
    };
    readColors();
    size();
    const ro = new ResizeObserver(size);
    ro.observe(box);
    if (reduced()) {
      // No motion: draw the lanes and the hub once, numbers as they come.
      const still = () => { for (const [id] of LANES) shown.rates[id] = target.current.rates[id] || 0; shown.month = target.current.month; writeNumbers(); draw(geometry()); };
      still();
      const t = setInterval(still, 1000);
      return () => { clearInterval(t); ro.disconnect(); };
    }
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, []);

  return (
    <div className="li-wrap">
    <div className="li" ref={wrap} aria-label="Data arriving per second">
      <canvas ref={canvas} className="li-canvas" aria-hidden="true" />
      <div className="li-lanes">
        {LANES.map(([id, name, unit, color]) => (
          <div key={id} className="li-lane">
            <i style={{ background: `var(${color})` }} />
            <span className="li-name">{name}</span>
            <b className="num" ref={(n) => { rateEls.current[id] = n; }}>0 {unit}</b>
          </div>
        ))}
      </div>
      <div className="li-hub">
        <b className="li-total num" ref={totalEl}>0</b>
        <span className="li-unit">items/s</span>
      </div>
    </div>
      <div className="li-side">
        <div><span className="subtle small">Received since you opened this page</span><b className="li-since num" ref={sinceEl}>0</b></div>
        <div><span className="subtle small">This month</span><b className="num" ref={monthEl}>0</b><span className="subtle small"> items</span></div>
      </div>
    </div>
  );
}
