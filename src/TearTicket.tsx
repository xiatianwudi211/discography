// SolidJS port of the supplied React TearTicket. The geometry, tear physics and interaction are
// kept; React/motion are replaced with refs, signals and a small rAF loop so the project stays on
// Solid without pulling in a second UI runtime.
import { createEffect, createMemo, createSignal, onCleanup, onMount, type JSX } from 'solid-js';
import './TearTicket.css';

const TILT_EASE = 0.16;
const GRAVITY = 2400;
const ART_INSET = 8;
const ART_SPAN = 0.78;
const RETRACT = 0.17;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const rad = (deg: number) => (deg * Math.PI) / 180;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const noise = (seed: number) => {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const f = (n: number) => n.toFixed(2);

type Point = { x: number; y: number };
type EndPoint = Point & { v: number };
type Bridge = { y0: number; y1: number; mid: number; x: number; y: number; pts: number[][] };
type Geometry = {
  vertical: boolean;
  cross: number;
  body: string;
  stub: string;
  bridges: Bridge[];
  ends: EndPoint[];
  bodyOutline: string;
  stubOutline: string;
};

const buildGeometry = (
  W: number, H: number, S: number, R: number, holes: number, hole: number, notch: number,
  rough: number, vertical: boolean
): Geometry => {
  const main = vertical ? H : W;
  const cross = vertical ? W : H;
  const x = main - S;
  const hr = hole / 2;
  const n = Math.max(1, Math.round(holes));
  const span = cross - 2 * notch;
  const bridge = Math.max(2, (span - n * hole) / (n + 1));
  const random = noise(n * 7919 + Math.round(cross));
  const at = (u: number, v: number): EndPoint => (vertical ? { x: v, y: u, v: u } : { x: u, y: v, v });
  const pt = (u: number, v: number) => (vertical ? `${f(v)},${f(u)}` : `${f(u)},${f(v)}`);
  const arc = (r: number, sweep: number, u: number, v: number) =>
    `A${f(r)},${f(r)} 0 0 ${vertical ? 1 - sweep : sweep} ${pt(u, v)}`;
  const bridges: Bridge[] = [];
  for (let i = 0; i <= n; i += 1) {
    const y0 = notch + i * (bridge + hole);
    const y1 = y0 + bridge;
    const steps = Math.max(2, Math.round(bridge / 2.2));
    const pts: number[][] = [];
    for (let k = 1; k < steps; k += 1) pts.push([x + (random() - 0.5) * 2 * rough, y0 + (bridge * k) / steps]);
    bridges.push({ y0, y1, mid: (y0 + y1) / 2, pts, ...at(x, (y0 + y1) / 2) });
  }
  let body = `M${pt(R, 0)}L${pt(x - notch, 0)}${arc(notch, 0, x, notch)}`;
  bridges.forEach((b, i) => {
    b.pts.forEach((p) => { body += `L${pt(p[0], p[1])}`; });
    body += `L${pt(x, b.y1)}`;
    if (i < n) body += arc(hr, 0, x, b.y1 + hole);
  });
  body += `${arc(notch, 0, x - notch, cross)}L${pt(R, cross)}${arc(R, 1, 0, cross - R)}L${pt(0, R)}${arc(R, 1, R, 0)}Z`;
  let stub = `M${pt(x + notch, 0)}L${pt(main - R, 0)}${arc(R, 1, main, R)}L${pt(main, cross - R)}${arc(R, 1, main - R, cross)}L${pt(x + notch, cross)}${arc(notch, 0, x, cross - notch)}`;
  for (let i = n; i >= 0; i -= 1) {
    const b = bridges[i];
    for (let k = b.pts.length - 1; k >= 0; k -= 1) stub += `L${pt(b.pts[k][0], b.pts[k][1])}`;
    stub += `L${pt(x, b.y0)}`;
    if (i > 0) stub += arc(hr, 0, x, b.y0 - hole);
  }
  stub += `${arc(notch, 0, x + notch, 0)}Z`;
  const ends = [at(x, notch), at(x, cross - notch)];
  const bodyOutline = `M${pt(x, cross - notch)}${arc(notch, 0, x - notch, cross)}L${pt(R, cross)}${arc(R, 1, 0, cross - R)}L${pt(0, R)}${arc(R, 1, R, 0)}L${pt(x - notch, 0)}${arc(notch, 0, x, notch)}`;
  const stubOutline = `M${pt(x, notch)}${arc(notch, 0, x + notch, 0)}L${pt(main - R, 0)}${arc(R, 1, main, R)}L${pt(main, cross - R)}${arc(R, 1, main - R, cross)}L${pt(x + notch, cross)}${arc(notch, 0, x, cross - notch)}`;
  return { vertical, cross, body, stub, bridges, ends, bodyOutline, stubOutline };
};

export type TearTicketProps = {
  children?: JSX.Element;
  stub?: JSX.Element;
  image?: string;
  imageAlt?: string;
  scrim?: boolean;
  imageRadius?: number;
  orientation?: 'horizontal' | 'vertical';
  torn?: boolean;
  defaultTorn?: boolean;
  onTear?: () => void;
  width?: number;
  height?: number;
  stubSize?: number;
  radius?: number;
  holes?: number;
  holeSize?: number;
  notch?: number;
  roughness?: number;
  tearAngle?: number;
  stretch?: number;
  resistance?: number;
  rotate?: number;
  tilt?: boolean;
  tiltMax?: number;
  tiltReach?: number;
  parallax?: number;
  perspective?: number;
  background?: string;
  color?: string;
  border?: boolean;
  borderColor?: string;
  borderWidth?: number;
  stubBackground?: string;
  recenter?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
};

type Sim = {
  raf: number;
  last: number;
  phase: 'idle' | 'held' | 'free' | 'drop' | 'return';
  id: number | null;
  sign: number;
  hinge: Point;
  hingeV: number;
  grab: Point;
  start: Point;
  point: Point;
  a0: number;
  theta: number;
  thetaV: number;
  sx: number;
  sy: number;
  vx: number;
  vy: number;
  spin: number;
  pvx: number;
  pvy: number;
  pt: number;
  fade: number;
  age: number;
  bx: number;
  bv: number;
  snapped: boolean[];
  snapAt: number[];
  span: number[];
};

export default function TearTicket(props: TearTicketProps) {
  const val = <T,>(value: T | undefined, fallback: T): T => value === undefined ? fallback : value;
  const width = () => val(props.width, 460);
  const height = () => val(props.height, 250);
  const stubSize = () => val(props.stubSize, 150);
  const radius = () => val(props.radius, 16);
  const holes = () => val(props.holes, 12);
  const holeSize = () => val(props.holeSize, 6);
  const notch = () => val(props.notch, 3);
  const roughness = () => val(props.roughness, 0);
  const vertical = () => props.orientation === 'vertical';
  const tiltMax = () => val(props.tiltMax, 9);
  const tiltReach = () => val(props.tiltReach, 260);
  const parallax = () => val(props.parallax, 6);
  const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const controlled = () => props.torn !== undefined;
  const [innerUsed, setInnerUsed] = createSignal(props.defaultTorn ?? false);
  const used = () => controlled() ? Boolean(props.torn) : innerUsed();
  const [grabbing, setGrabbing] = createSignal(false);
  const [instant, setInstant] = createSignal(used());
  const [fit, setFit] = createSignal(1);
  const geo = createMemo(() => buildGeometry(width(), height(), stubSize(), radius(), holes(), holeSize(), notch(), roughness(), vertical()));

  let rootRef!: HTMLDivElement;
  let stageRef!: HTMLDivElement;
  let bodyRef!: HTMLDivElement;
  let stubRef!: HTMLDivElement;
  const fibres: (SVGPathElement | null)[] = [];

  const cfg = {
    geo: geo(), tearAngle: 30, stretch: 30, resistance: 0.45, reduce: Boolean(reduce), controlled: false
  };
  createEffect(() => {
    cfg.geo = geo();
    cfg.tearAngle = val(props.tearAngle, 30);
    cfg.stretch = val(props.stretch, 30);
    cfg.resistance = val(props.resistance, 0.45);
    cfg.controlled = controlled();
  });

  const sim: Sim = {
    raf: 0, last: 0, phase: 'idle', id: null, sign: 1,
    hinge: { x: 0, y: 0 }, hingeV: 0, grab: { x: 0, y: 0 }, start: { x: 0, y: 0 }, point: { x: 0, y: 0 },
    a0: 0, theta: 0, thetaV: 0, sx: 0, sy: 0, vx: 0, vy: 0, spin: 0, pvx: 0, pvy: 0, pt: 0,
    fade: 1, age: 0, bx: 0, bv: 0, snapped: [], snapAt: [], span: []
  };

  const paint = (now: number) => {
    const s = sim;
    if (stubRef) {
      stubRef.style.transform = `translate(${s.sx.toFixed(2)}px, ${s.sy.toFixed(2)}px) rotate(${((s.theta * s.sign * 180) / Math.PI).toFixed(3)}deg)`;
      stubRef.style.opacity = s.fade.toFixed(3);
    }
    const up = cfg.geo.vertical;
    if (bodyRef) bodyRef.style.transform = `translate${up ? 'Y' : 'X'}(${s.bx.toFixed(2)}px)`;
    const cos = Math.cos(s.theta * s.sign);
    const sin = Math.sin(s.theta * s.sign);
    const lx = up ? 1.6 : 0;
    const ly = up ? 0 : 1.6;
    let busy = false;
    cfg.geo.bridges.forEach((b, i) => {
      const dx = b.x - s.hinge.x;
      const dy = b.y - s.hinge.y;
      const tx = s.hinge.x + dx * cos - dy * sin + s.sx;
      const ty = s.hinge.y + dx * sin + dy * cos + s.sy;
      const ox = b.x + (up ? 0 : s.bx);
      const oy = b.y + (up ? s.bx : 0);
      const gx = tx - ox;
      const gy = ty - oy;
      const gap = Math.hypot(gx, gy);
      const near = fibres[i * 2];
      const far = fibres[i * 2 + 1];
      if (!near || !far) return;
      const live = s.phase !== 'idle' && !cfg.reduce;
      if (!s.snapped[i]) {
        if (!live || gap < 0.35) {
          near.style.opacity = '0';
          far.style.opacity = '0';
          return;
        }
        const k = clamp(gap / cfg.stretch, 0, 1);
        const sag = gap * 0.18;
        const w = (1.7 - 1.15 * k).toFixed(2);
        const px = (up ? sag : 0) + gx / 2;
        const py = (up ? 0 : sag) + gy / 2;
        near.setAttribute('d', `M${f(ox - lx)},${f(oy - ly)}Q${f(ox - lx + px)},${f(oy - ly + py)} ${f(tx - lx)},${f(ty - ly)}`);
        far.setAttribute('d', `M${f(ox + lx)},${f(oy + ly)}Q${f(ox + lx + gx - px)},${f(oy + ly + gy - py)} ${f(tx + lx)},${f(ty + ly)}`);
        near.style.strokeWidth = w;
        far.style.strokeWidth = w;
        near.style.opacity = '1';
        far.style.opacity = '1';
        s.span[i] = gap;
        return;
      }
      const t = (now - s.snapAt[i]) / 1000 / RETRACT;
      if (!live || t >= 1 || !s.snapAt[i]) {
        near.style.opacity = '0';
        far.style.opacity = '0';
        return;
      }
      busy = true;
      const left = (1 - t) * (1 - t);
      const len = (s.span[i] || cfg.stretch) * 0.5 * left;
      const ux = gap > 0.01 ? gx / gap : 1;
      const uy = gap > 0.01 ? gy / gap : 0;
      near.setAttribute('d', `M${f(ox)},${f(oy)}L${f(ox + ux * len)},${f(oy + uy * len)}`);
      far.setAttribute('d', `M${f(tx)},${f(ty)}L${f(tx - ux * len)},${f(ty - uy * len)}`);
      near.style.strokeWidth = '0.9';
      far.style.strokeWidth = '0.9';
      near.style.opacity = left.toFixed(2);
      far.style.opacity = left.toFixed(2);
    });
    return busy;
  };

  const finish = () => {
    if (stubRef) stubRef.style.visibility = 'hidden';
    if (!cfg.controlled) setInnerUsed(true);
    props.onTear?.();
  };

  const step = (now: number) => {
    const s = sim;
    const dt = clamp((now - s.last) / 1000, 0.001, 0.034);
    s.last = now;
    const limit = rad(cfg.tearAngle);
    if (s.phase === 'held') {
      const count = cfg.geo.bridges.length;
      let intact = 0;
      for (let i = 0; i < count; i += 1) if (!s.snapped[i]) intact += 1;
      const hold = count ? intact / count : 0;
      const follow = 0.92 * (1 - clamp(cfg.resistance, 0, 0.95) * hold);
      const a = Math.atan2(s.point.y - s.hinge.y, s.point.x - s.hinge.x);
      const want = clamp(wrap(a - s.a0) * s.sign * follow, 0, limit + 0.1);
      s.theta += (want - s.theta) * (1 - Math.exp(-dt / 0.035));
      const up = cfg.geo.vertical;
      const away = clamp(((up ? s.point.y - s.start.y : s.point.x - s.start.x) || 0) * 0.05, -2, 4);
      const side = clamp(((up ? s.point.x - s.start.x : s.point.y - s.start.y) || 0) * 0.05, -3, 3);
      const px = up ? side : away;
      const py = up ? away : side;
      s.sx += (px - s.sx) * (1 - Math.exp(-dt / 0.05));
      s.sy += (py - s.sy) * (1 - Math.exp(-dt / 0.05));
      const slack = Math.hypot(s.sx, s.sy);
      let left = 0;
      cfg.geo.bridges.forEach((b, i) => {
        if (s.snapped[i]) return;
        const d = Math.abs(b.mid - s.hingeV);
        if (2 * d * Math.sin(s.theta / 2) + slack > cfg.stretch || s.theta >= limit) {
          s.snapped[i] = true;
          s.snapAt[i] = now;
          s.bv -= 560 / cfg.geo.bridges.length;
        } else left += 1;
      });
      if (left === 0) { s.phase = 'free'; s.bv -= 150; }
    } else if (s.phase === 'free') {
      const cos = Math.cos(s.theta * s.sign);
      const sin = Math.sin(s.theta * s.sign);
      const gx = s.grab.x - s.hinge.x;
      const gy = s.grab.y - s.hinge.y;
      const wx = s.point.x - s.hinge.x - (gx * cos - gy * sin);
      const wy = s.point.y - s.hinge.y - (gx * sin + gy * cos);
      s.sx += (wx - s.sx) * (1 - Math.exp(-dt / 0.045));
      s.sy += (wy - s.sy) * (1 - Math.exp(-dt / 0.045));
      const hang = limit * 0.55 + clamp(s.pvx * 0.0009 * s.sign, -0.3, 0.3);
      s.theta += (hang - s.theta) * (1 - Math.exp(-dt / 0.12));
    } else if (s.phase === 'drop') {
      s.age += dt;
      s.vy += GRAVITY * dt;
      s.sx += s.vx * dt;
      s.sy += s.vy * dt;
      s.theta += s.spin * dt;
      if (s.age > 0.16) s.fade = clamp(1 - (s.age - 0.16) / 0.42, 0, 1);
      if (s.fade <= 0) { s.phase = 'idle'; finish(); }
    } else if (s.phase === 'return') {
      s.thetaV += (-300 * s.theta - 24 * s.thetaV) * dt;
      s.theta += s.thetaV * dt;
      s.sx += (0 - s.sx) * (1 - Math.exp(-dt / 0.07));
      s.sy += (0 - s.sy) * (1 - Math.exp(-dt / 0.07));
      if (Math.abs(s.theta) < 0.0008 && Math.abs(s.thetaV) < 0.01 && Math.hypot(s.sx, s.sy) < 0.05) {
        s.theta = 0; s.thetaV = 0; s.sx = 0; s.sy = 0; s.phase = 'idle';
      }
    }
    s.bv += (-520 * s.bx - 30 * s.bv) * dt;
    s.bx += s.bv * dt;
    const busy = paint(now);
    const moving = Math.abs(s.bx) > 0.02 || Math.abs(s.bv) > 0.5;
    if (s.phase !== 'idle' || moving || busy) s.raf = requestAnimationFrame(step);
    else { s.bx = 0; s.bv = 0; paint(now); s.raf = 0; }
  };

  const run = () => {
    if (sim.raf) return;
    sim.last = performance.now();
    sim.raf = requestAnimationFrame(step);
  };

  const reset = () => {
    cancelAnimationFrame(sim.raf);
    Object.assign(sim, {
      raf: 0, phase: 'idle', id: null, theta: 0, thetaV: 0, sx: 0, sy: 0, fade: 1, age: 0, bx: 0, bv: 0
    });
    sim.snapped = [];
    sim.snapAt = [];
    sim.span = [];
    if (stubRef) stubRef.style.visibility = '';
    paint(performance.now());
  };

  createEffect(() => {
    if (used()) {
      if (sim.phase === 'idle' && stubRef) stubRef.style.visibility = 'hidden';
      return;
    }
    setInstant(false);
    reset();
  });
  createEffect(() => { geo(); reset(); });

  const local = (e: PointerEvent) => {
    const r = stageRef.getBoundingClientRect();
    const k = r.width / width() || 1;
    return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k };
  };

  const tearNow = () => {
    cancelAnimationFrame(sim.raf);
    sim.raf = 0;
    sim.phase = 'idle';
    setInstant(true);
    finish();
  };

  const onStubDown = (e: PointerEvent) => {
    const s = sim;
    if (props.disabled || used() || e.button !== 0 || s.id !== null || s.phase === 'drop') return;
    try { (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const p = local(e);
    s.id = e.pointerId;
    s.start = p;
    s.point = p;
    s.pt = performance.now();
    s.pvx = 0;
    s.pvy = 0;
    if (s.theta < 0.01) {
      const far = (vertical() ? p.x : p.y) < cfg.geo.cross / 2;
      const end = cfg.geo.ends[far ? 1 : 0];
      s.sign = (far ? 1 : -1) * (vertical() ? -1 : 1);
      s.hinge = { x: end.x, y: end.y };
      s.hingeV = end.v;
      if (stubRef) stubRef.style.transformOrigin = `${s.hinge.x}px ${s.hinge.y}px`;
    }
    const cos = Math.cos(-s.theta * s.sign);
    const sin = Math.sin(-s.theta * s.sign);
    const ux = p.x - s.sx - s.hinge.x;
    const uy = p.y - s.sy - s.hinge.y;
    s.grab = { x: s.hinge.x + ux * cos - uy * sin, y: s.hinge.y + ux * sin + uy * cos };
    s.a0 = Math.atan2(s.grab.y - s.hinge.y, s.grab.x - s.hinge.x) - (s.theta * s.sign) / 0.92;
    s.phase = 'held';
    s.thetaV = 0;
    setGrabbing(true);
    run();
  };

  const onStubMove = (e: PointerEvent) => {
    const s = sim;
    if (s.id !== e.pointerId) return;
    const p = local(e);
    const now = performance.now();
    const dt = Math.max(0.004, (now - s.pt) / 1000);
    s.pvx += ((p.x - s.point.x) / dt - s.pvx) * 0.35;
    s.pvy += ((p.y - s.point.y) / dt - s.pvy) * 0.35;
    s.pt = now;
    s.point = p;
    if (cfg.reduce && Math.hypot(p.x - s.start.x, p.y - s.start.y) > 28) {
      s.id = null;
      setGrabbing(false);
      tearNow();
    }
  };

  const onStubUp = (e: PointerEvent) => {
    const s = sim;
    if (s.id !== e.pointerId) return;
    s.id = null;
    try {
      if ((e.currentTarget as HTMLDivElement).hasPointerCapture(e.pointerId)) {
        (e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);
      }
    } catch { /* ignore */ }
    setGrabbing(false);
    if (s.phase === 'free') {
      const still = performance.now() - s.pt > 80;
      s.vx = still ? 0 : clamp(s.pvx, -1600, 1600);
      s.vy = still ? 0 : clamp(s.pvy, -1600, 1200);
      s.spin = clamp(s.vx * 0.004, -6, 6) + 1.2 * s.sign;
      s.age = 0;
      s.phase = 'drop';
    } else if (s.phase === 'held') s.phase = 'return';
    run();
  };

  const onStubKey = (e: KeyboardEvent) => {
    if (props.disabled || used() || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    if (!e.repeat) tearNow();
  };

  let tiltX = 0;
  let tiltY = 0;
  let targetX = 0;
  let targetY = 0;
  let tiltRaf = 0;
  const depth = () => tiltMax() > 0 ? parallax() / tiltMax() : 0;
  const tiltFrame = () => {
    tiltX += (targetX - tiltX) * TILT_EASE;
    tiltY += (targetY - tiltY) * TILT_EASE;
    rootRef.style.setProperty('--tt-rx', `${tiltX.toFixed(3)}deg`);
    rootRef.style.setProperty('--tt-ry', `${tiltY.toFixed(3)}deg`);
    rootRef.style.setProperty('--tt-art-x', `${(-tiltY * depth()).toFixed(2)}px`);
    rootRef.style.setProperty('--tt-art-y', `${(tiltX * depth()).toFixed(2)}px`);
    rootRef.style.setProperty('--tt-ink-x', `${(tiltY * depth() * 0.22).toFixed(2)}px`);
    rootRef.style.setProperty('--tt-ink-y', `${(-tiltX * depth() * 0.22).toFixed(2)}px`);
    if (Math.abs(targetX - tiltX) > 0.01 || Math.abs(targetY - tiltY) > 0.01) tiltRaf = requestAnimationFrame(tiltFrame);
    else tiltRaf = 0;
  };
  const onTiltMove = (e: PointerEvent) => {
    if (!val(props.tilt, true) || cfg.reduce || props.disabled || e.pointerType === 'touch' || sim.id !== null) return;
    const r = rootRef.getBoundingClientRect();
    const nx = clamp((e.clientX - (r.left + r.width / 2)) / (r.width / 2 + tiltReach()), -1, 1);
    const ny = clamp((e.clientY - (r.top + r.height / 2)) / (r.height / 2 + tiltReach()), -1, 1);
    targetY = nx * tiltMax();
    targetX = -ny * tiltMax();
    if (!tiltRaf) tiltRaf = requestAnimationFrame(tiltFrame);
  };

  onMount(() => {
    const measure = () => setFit(Math.min(1, rootRef.clientWidth / width()) || 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(rootRef);
    window.addEventListener('pointermove', onTiltMove, { passive: true });
    onCleanup(() => {
      ro.disconnect();
      window.removeEventListener('pointermove', onTiltMove);
      cancelAnimationFrame(sim.raf);
      cancelAnimationFrame(tiltRaf);
    });
  });

  return (
    <div
      ref={rootRef}
      class={`tear-ticket${props.className ? ` ${props.className}` : ''}`}
      data-used={used() ? '' : undefined}
      data-orientation={val(props.orientation, 'horizontal')}
      data-shift={used() && val(props.recenter, true) ? (vertical() ? 'y' : 'x') : undefined}
      data-instant={instant() ? '' : undefined}
      data-grabbing={grabbing() ? '' : undefined}
      data-disabled={props.disabled ? '' : undefined}
      style={{
        '--tt-w': `${width()}px`,
        '--tt-h': `${height()}px`,
        '--tt-stub': `${stubSize()}px`,
        '--tt-bg': val(props.background, '#27272a'),
        '--tt-stub-bg': props.stubBackground || val(props.background, '#27272a'),
        '--tt-ink': val(props.color, '#f5f5f5'),
        '--tt-edge': props.borderColor || `color-mix(in srgb, ${val(props.color, '#f5f5f5')} 16%, transparent)`,
        '--tt-edge-w': val(props.borderWidth, 1),
        '--tt-parallax': `${parallax()}px`,
        '--tt-body-w': `${vertical() ? width() : width() - stubSize()}px`,
        '--tt-body-h': `${vertical() ? height() - stubSize() : height()}px`,
        '--tt-inset': `${ART_INSET}px`,
        '--tt-span': ART_SPAN,
        '--tt-art-radius': `${val(props.imageRadius, 8)}px`,
        '--tt-fit': fit(),
        '--tt-rotate': `${val(props.rotate, 4)}deg`,
        '--tt-perspective': `${val(props.perspective, 1000)}px`,
        height: `${height() * fit()}px`
      }}
    >
      <div ref={stageRef} class="tear-ticket__stage">
        <div class="tear-ticket__plane">
          <div ref={bodyRef} class="tear-ticket__piece">
            {val(props.border, true) ? (
              <svg class="tear-ticket__edge" viewBox={`0 0 ${width()} ${height()}`} aria-hidden="true">
                <path d={geo().bodyOutline} />
              </svg>
            ) : null}
            <div class="tear-ticket__paper" style={{ 'clip-path': `path('${geo().body}')` }}>
              {props.image ? (
                <div class="tear-ticket__art">
                  <img class="tear-ticket__image" src={props.image} alt={props.imageAlt ?? ''} draggable={false} />
                  {val(props.scrim, true) ? <div class="tear-ticket__scrim" /> : null}
                </div>
              ) : null}
              <div class="tear-ticket__content">{props.children}</div>
            </div>
          </div>
          <svg class="tear-ticket__fibres" aria-hidden="true">
            {geo().bridges.map((_, i) => (
              <g>
                <path ref={(el) => { fibres[i * 2] = el; }} />
                <path ref={(el) => { fibres[i * 2 + 1] = el; }} />
              </g>
            ))}
          </svg>
          <div
            ref={stubRef}
            class="tear-ticket__piece tear-ticket__piece--stub"
            role="button"
            tabIndex={props.disabled || used() ? -1 : 0}
            aria-label={val(props.ariaLabel, '撕开票根')}
            aria-hidden={used() || undefined}
            aria-disabled={props.disabled || undefined}
            onPointerDown={onStubDown}
            onPointerMove={onStubMove}
            onPointerUp={onStubUp}
            onPointerCancel={onStubUp}
            onLostPointerCapture={onStubUp}
            onKeyDown={onStubKey}
            onDragStart={(e) => e.preventDefault()}
          >
            {val(props.border, true) ? (
              <svg class="tear-ticket__edge" viewBox={`0 0 ${width()} ${height()}`} aria-hidden="true">
                <path d={geo().stubOutline} />
              </svg>
            ) : null}
            <div class="tear-ticket__paper tear-ticket__paper--stub" style={{ 'clip-path': `path('${geo().stub}')` }}>
              <div class="tear-ticket__stub">{props.stub}</div>
            </div>
          </div>
        </div>
      </div>
      <span class="tear-ticket__sr" role="status">{used() ? 'Used' : ''}</span>
    </div>
  );
}
