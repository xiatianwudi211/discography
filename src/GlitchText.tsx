// SolidJS port of React Bits' GlitchText. The animation is unchanged: two masked copies of the
// text slide in sliced bands, with optional RGB split, scan sweeps and noise glyph swaps, all
// driven by CSS custom properties in GlitchText.css. React hooks/refs become Solid effects and
// refs; the component stays dependency-free.
import { createEffect, on, onCleanup } from 'solid-js';
import type { JSX } from 'solid-js';
import './GlitchText.css';

const MODES = ['slices', 'rgb', 'scan', 'noise'];
const GLYPHS = '#%&@$?<>/\\=+*~^!';
const SLICE_STOPS = [
  [20, 50], [10, 60], [15, 55], [25, 35], [30, 40], [40, 20], [10, 60],
  [15, 55], [25, 35], [30, 40], [20, 50], [10, 60], [15, 55], [25, 35],
  [30, 40], [40, 20], [20, 50], [10, 60], [15, 55], [25, 35], [30, 40],
];

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

const bandAt = (u: number): [number, number] => {
  const x = clamp(u, 0, 1) * (SLICE_STOPS.length - 1);
  const i = Math.min(SLICE_STOPS.length - 2, Math.floor(x));
  const f = x - i;
  const [t0, b0] = SLICE_STOPS[i];
  const [t1, b1] = SLICE_STOPS[i + 1];
  return [t0 + (t1 - t0) * f, b0 + (b1 - b0) * f];
};

const pingPong = (time: number, period: number) => {
  const p = (time / period) % 2;
  return p < 1 ? 1 - p : p - 1;
};

const fitBand = (top: number, bottom: number): [number, number] => {
  const t = clamp(top, 0, 100);
  const b = clamp(bottom, 0, 100);
  return t + b >= 100 ? [0, 100] : [t, b];
};

const makeEvent = (now: number, ms: number) => {
  const r = Math.random;
  const sign = () => (r() < 0.5 ? -1 : 1);
  return {
    until: now + ms * (1 + Math.floor(r() * 3)),
    aTop: r() * 80,
    aHeight: 5 + r() * 22,
    bTop: r() * 85,
    bHeight: 3 + r() * 14,
    ax: sign() * (1.3 + r() * 1.5),
    bx: sign() * (1.1 + r() * 1.2),
    ay: (r() - 0.5) * 0.5,
    by: (r() - 0.5) * 0.5,
    skew: sign() * (0.4 + r() * 0.6),
    fresh: true,
  };
};

type GlitchEvent = ReturnType<typeof makeEvent>;

const stepLength = (speed: number) => 70 * Math.sqrt(Math.max(0.05, speed) / 0.5);

export interface GlitchTextProps {
  children?: JSX.Element;
  speed?: number;
  enableShadows?: boolean;
  enableOnHover?: boolean;
  offset?: number;
  shadowColors?: string[];
  class?: string;
  mode?: 'slices' | 'rgb' | 'scan' | 'noise';
  intensity?: number;
  skew?: number;
  flicker?: boolean;
  trigger?: 'always' | 'hover' | 'click';
  burstDuration?: number;
  color?: string;
  fontSize?: number | string;
  fontWeight?: number | string;
}

export default function GlitchText(props: GlitchTextProps) {
  let rootRef!: HTMLDivElement;
  const charRefs: (HTMLSpanElement | undefined)[] = [];

  // Read props inside the frame so a change of settings takes effect without restarting it.
  const settings = () => ({
    speed: props.speed ?? 0.5,
    offset: props.offset ?? 10,
    intensity: props.intensity ?? 0.5,
    skew: props.skew ?? 0,
    flicker: props.flicker ?? false,
    enableShadows: props.enableShadows ?? true,
    shadowColors: props.shadowColors ?? ['#ff0000', '#00ffff'],
    burstDuration: props.burstDuration ?? 0.6,
  });
  type Settings = ReturnType<typeof settings>;

  const safeMode = () => (props.mode && MODES.includes(props.mode) ? props.mode : 'slices');
  const activeTrigger = () => props.trigger === 'hover' || props.trigger === 'click' ? props.trigger : props.enableOnHover ? 'hover' : 'always';
  const text = () => (typeof props.children === 'string' ? props.children : undefined);
  const chars = () => (safeMode() === 'noise' && text() !== undefined ? Array.from(text()!) : null);
  const charCount = () => chars()?.length ?? 0;

  createEffect(on([safeMode, activeTrigger, charCount], () => {
    const root = rootRef;
    if (!root) return;

    const reduce = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
    const cells = charRefs.slice(0, charCount()).filter((cell): cell is HTMLSpanElement => Boolean(cell));
    const written: Record<string, string> = {};
    const swaps = new Map<number, number>();
    let raf = 0;
    let last = 0;
    let clock = 0;
    let visible = true;
    let hovering = false;
    let burstStart = 0;
    let burstEnd = 0;
    let nextStep = 0;
    let event: GlitchEvent | null = null;
    let alpha = 1;
    let jitter = [1, 1, 0, 0];

    const write = (name: string, value: string) => {
      if (written[name] === value) return;
      written[name] = value;
      root.style.setProperty(name, value);
    };

    const rest = () => {
      write('--glitch-a-top', '0%');
      write('--glitch-a-bottom', '100%');
      write('--glitch-b-top', '0%');
      write('--glitch-b-bottom', '100%');
      write('--glitch-a-x', '0px');
      write('--glitch-a-y', '0px');
      write('--glitch-b-x', '0px');
      write('--glitch-b-y', '0px');
      write('--glitch-a-shadow', 'none');
      write('--glitch-b-shadow', 'none');
      write('--glitch-skew', '0deg');
      write('--glitch-alpha', '1');
      write('--glitch-split', '0');
      swaps.forEach((_, i) => cells[i]?.removeAttribute('data-glyph'));
      swaps.clear();
      event = null;
    };

    const isActive = (now: number) =>
      !reduce && visible && (activeTrigger() === 'always' || (activeTrigger() === 'hover' && hovering) || now < burstEnd);

    const swap = (i: number, now: number, ms: number, s: Settings) => {
      const cell = cells[i];
      if (!cell || cell.textContent === ' ') return;
      cell.setAttribute('data-glyph', GLYPHS[Math.floor(Math.random() * GLYPHS.length)]);
      cell.style.setProperty('--glitch-glyph', s.enableShadows ? s.shadowColors[i % s.shadowColors.length] : 'currentColor');
      swaps.set(i, now + ms * (1 + Math.floor(Math.random() * 3)));
    };

    const step = (now: number, s: Settings, power: number) => {
      const ms = stepLength(s.speed);
      if (event && now >= event.until) event = null;
      if (!event && Math.random() < power * power * 0.35) event = makeEvent(now, ms);
      jitter = [0.6 + Math.random() * 0.8, 0.6 + Math.random() * 0.8, Math.random() * 2 - 1, Math.random() * 2 - 1];
      alpha = s.flicker && Math.random() < 0.04 + 0.16 * power ? 0.45 + Math.random() * 0.35 : 1;

      if (cells.length) {
        swaps.forEach((until, i) => {
          if (now < until) return;
          cells[i]?.removeAttribute('data-glyph');
          swaps.delete(i);
        });
        const chance = 0.01 + 0.16 * power * power;
        cells.forEach((_, i) => {
          if (Math.random() < (swaps.has(i) ? 0.35 : chance)) swap(i, now, ms, s);
        });
        if (event?.fresh) {
          const start = Math.floor(Math.random() * cells.length);
          const run = 2 + Math.floor(Math.random() * 3);
          for (let k = 0; k < run; k++) swap((start + k) % cells.length, now, ms, s);
        }
      }
      if (event) event.fresh = false;
      nextStep = now + ms * (0.7 + Math.random() * 0.6);
    };

    const frame = (now: number) => {
      raf = 0;
      if (!isActive(now)) {
        rest();
        last = 0;
        return;
      }

      const s = settings();
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      clock += dt;

      const bursting = now < burstEnd;
      const burstLeft = bursting ? 1 - ((now - burstStart) / Math.max(1, burstEnd - burstStart)) * 0.55 : 0;
      const power = Math.max(clamp(s.intensity, 0, 1), burstLeft);
      if (now >= nextStep) step(now, s, power);

      const live = event && now < event.until ? event : null;
      const scale = 0.4 + 1.2 * power;
      const off = Math.max(0, s.offset);
      const pace = Math.max(0.05, s.speed);
      let a: [number, number] = [0, 100];
      let b: [number, number] = [0, 100];
      let ax = 0;
      let ay = 0;
      let bx = 0;
      let by = 0;
      let split = 0;

      if (safeMode() === 'slices') {
        a = bandAt(pingPong(clock, 3 * pace));
        b = bandAt(pingPong(clock, 2 * pace));
        ax = off * scale;
        bx = -off * scale;
        if (live) {
          a = [live.aTop, 100 - live.aTop - live.aHeight];
          b = [live.bTop, 100 - live.bTop - live.bHeight];
          ax = off * scale * live.ax;
          bx = off * scale * live.bx;
          ay = off * live.ay;
          by = off * live.by;
        }
      } else if (safeMode() === 'rgb') {
        const spread = off * (0.22 + 0.45 * power);
        ax = spread * jitter[0];
        bx = -spread * jitter[1];
        ay = off * 0.06 * jitter[2];
        by = off * 0.06 * jitter[3];
        if (live) {
          ax = off * scale * Math.abs(live.ax);
          bx = -off * scale * Math.abs(live.bx);
          ay = off * live.ay;
          by = off * live.by;
        }
        split = s.enableShadows ? 0.9 : 0.4;
      } else if (safeMode() === 'scan') {
        const pass = 2.4 * pace;
        const cycle = pass * (1 + (1 - power) * 1.2);
        const local = clock % cycle;
        const height = 9 + 9 * power;
        if (local < pass) {
          const dir = Math.floor(clock / cycle) % 2 ? -1 : 1;
          const center = -height + (local / pass) * (100 + 2 * height);
          const trail = center - height * 1.5;
          const thin = height * 0.35;
          a = [center - height / 2, 100 - (center + height / 2)];
          b = [trail - thin / 2, 100 - (trail + thin / 2)];
          ax = off * scale * 1.5 * dir * (0.75 + 0.25 * Math.sin(clock * 23));
          bx = -ax * 0.5;
        }
        if (live) {
          b = [live.bTop, 100 - live.bTop - live.bHeight];
          bx = off * scale * live.bx * 1.4;
        }
      }

      a = fitBand(a[0], a[1]);
      b = fitBand(b[0], b[1]);
      const shadows = s.enableShadows && safeMode() !== 'rgb';

      write('--glitch-a-top', `${a[0].toFixed(2)}%`);
      write('--glitch-a-bottom', `${a[1].toFixed(2)}%`);
      write('--glitch-b-top', `${b[0].toFixed(2)}%`);
      write('--glitch-b-bottom', `${b[1].toFixed(2)}%`);
      write('--glitch-a-x', `${ax.toFixed(2)}px`);
      write('--glitch-a-y', `${ay.toFixed(2)}px`);
      write('--glitch-b-x', `${bx.toFixed(2)}px`);
      write('--glitch-b-y', `${by.toFixed(2)}px`);
      write('--glitch-a-shadow', shadows ? `${(-ax / 2).toFixed(2)}px 0 ${s.shadowColors[0]}` : 'none');
      write('--glitch-b-shadow', shadows ? `${(-bx / 2).toFixed(2)}px 0 ${s.shadowColors[1]}` : 'none');
      write('--glitch-skew', `${(live ? s.skew * live.skew : 0).toFixed(2)}deg`);
      write('--glitch-alpha', alpha.toFixed(2));
      write('--glitch-split', String(split));

      raf = requestAnimationFrame(frame);
    };

    const wake = () => {
      if (raf || !isActive(performance.now())) return;
      last = 0;
      raf = requestAnimationFrame(frame);
    };

    const onEnter = () => { hovering = true; wake(); };
    const onLeave = () => { hovering = false; };
    const onClick = () => {
      const now = performance.now();
      const s = settings();
      burstStart = now;
      burstEnd = now + Math.max(0.1, s.burstDuration) * 1000;
      event = makeEvent(now, stepLength(s.speed));
      nextStep = now;
      wake();
    };

    if (activeTrigger() === 'hover') {
      root.addEventListener('pointerenter', onEnter);
      root.addEventListener('pointerleave', onLeave);
    }
    if (activeTrigger() === 'click') root.addEventListener('click', onClick);

    const observer = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(([entry]) => {
          visible = entry.isIntersecting;
          if (visible) wake();
        })
      : null;
    observer?.observe(root);
    wake();

    onCleanup(() => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
      root.removeEventListener('pointerenter', onEnter);
      root.removeEventListener('pointerleave', onLeave);
      root.removeEventListener('click', onClick);
      rest();
    });
  }));

  const rootStyle = () => ({
    color: props.color,
    fontSize: typeof props.fontSize === 'number' ? `${props.fontSize}px` : props.fontSize,
    fontWeight: props.fontWeight,
    '--glitch-color-a': (props.enableShadows ?? true) ? (props.shadowColors?.[0] ?? '#ff0000') : 'currentColor',
    '--glitch-color-b': (props.enableShadows ?? true) ? (props.shadowColors?.[1] ?? '#00ffff') : 'currentColor',
  });

  return (
    <div ref={rootRef} class={`glitch glitch--${safeMode()} ${props.class ?? ''}`} style={rootStyle()}>
      <span class="glitch__text" aria-hidden={chars() ? 'true' : undefined}>
        {chars()
          ? chars()!.map((char, i) => (
              <span ref={(el) => { charRefs[i] = el; }} class="glitch__char">{char}</span>
            ))
          : props.children}
      </span>
      {chars() && <span class="glitch__sr">{props.children}</span>}
      <span class="glitch__slice glitch__slice--b" aria-hidden="true">{props.children}</span>
      <span class="glitch__slice glitch__slice--a" aria-hidden="true">{props.children}</span>
    </div>
  );
}
