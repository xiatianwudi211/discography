// SolidJS port of the supplied React PulseHeart. The like toggle, the swell/overshoot beat, the
// rolling digits and the reduced-motion path are kept; React state/refs are replaced with signals
// and refs so the project stays on Solid. The three icons are inlined instead of pulling in
// @hugeicons, so the component has no new dependency.
import { createEffect, createMemo, createSignal, onCleanup } from 'solid-js';
import './PulseHeart.css';

const OUT = 0.4;
const ICONS: Record<string, string[]> = {
  heart: ['M12 21s-7.5-4.6-9.7-9.1C.6 8.6 2.5 4.5 6.3 4.5c2.2 0 3.7 1.3 5.7 3.5 2-2.2 3.5-3.5 5.7-3.5 3.8 0 5.7 4.1 3.9 7.4C19.5 16.4 12 21 12 21Z'],
  star: ['M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3-5.8 3 1.1-6.5L2.6 9.4l6.5-.9L12 2.6Z'],
  thumb: ['M7 10v10H4a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2h3Z', 'M7 10l4.5-7a2 2 0 0 1 3.7 1.4L14.5 9H19a2 2 0 0 1 2 2.4l-1.3 6A2 2 0 0 1 17.7 19H7'],
};

const back = (k: number, c: number) => {
  const u = k - 1;
  return 1 + (c + 1) * u ** 3 + c * u ** 2;
};
const swellOf = (t: number, c: number) => (t <= 0 ? 0 : t < OUT ? 1 - (1 - t / OUT) ** 3 : 1 - back((t - OUT) / (1 - OUT), c));
const format = (n: number) => new Intl.NumberFormat().format(n);
const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

type Cell = { ch: string } | { top: string; bottom: string };
type Roll = { a: string; b: string; at: number; up: boolean };

export type PulseHeartProps = {
  liked?: boolean;
  defaultLiked?: boolean;
  count?: number;
  onChange?: (liked: boolean, count: number) => void;
  showCount?: boolean;
  icon?: 'heart' | 'star' | 'thumb';
  idleOutline?: boolean;
  size?: number;
  corner?: number;
  likedColor?: string;
  idleColor?: string;
  pillColor?: string;
  textColor?: string;
  duration?: number;
  dotSize?: number;
  overshoot?: number;
  beat?: number;
  rollDuration?: number;
  disabled?: boolean;
  label?: string;
  class?: string;
};

export default function PulseHeart(props: PulseHeartProps) {
  const controlled = () => props.liked !== undefined;
  const [inner, setInner] = createSignal(props.defaultLiked ?? false);
  const [total, setTotal] = createSignal(props.count ?? 0);
  const liked = () => controlled() ? props.liked! : inner();
  const [shown, setShown] = createSignal({ liked: liked(), count: props.count ?? 0 });
  const [roll, setRoll] = createSignal<Roll | null>(null);

  let rootRef!: HTMLButtonElement;
  let pillRef!: HTMLSpanElement;
  let heartRef!: HTMLSpanElement;
  let glyphRef!: SVGGElement | undefined;
  let rollRef: HTMLSpanElement | undefined;
  let raf = 0;
  let rollTimer = 0;
  let viaPointer = false;
  const shownRef = { current: shown() };
  const logical = { liked: liked(), count: total() };
  const cfg = { duration: props.duration ?? 560, dotSize: props.dotSize ?? 0.3, overshoot: props.overshoot ?? 1.7, beat: props.beat ?? 3, rollDuration: props.rollDuration ?? 350 };

  createEffect(() => { const c = props.count ?? 0; setTotal(c); });
  createEffect(() => {
    const l = liked(), t = total();
    logical.liked = l; logical.count = t;
    if (raf) return;
    if (shownRef.current.liked === l && shownRef.current.count === t) return;
    shownRef.current = { liked: l, count: t };
    setShown(shownRef.current);
  });
  createEffect(() => {
    const r = roll();
    const el = rollRef;
    if (!el || !r) return;
    el.style.transition = 'none';
    el.style.transform = `translateY(${r.up ? '0' : '-1em'})`;
    el.getBoundingClientRect();
    el.style.transition = '';
    el.style.transform = `translateY(${r.up ? '-1em' : '0'})`;
  });
  onCleanup(() => { cancelAnimationFrame(raf); clearTimeout(rollTimer); });

  const startRoll = (from: number, to: number) => {
    if (from === to) return;
    const a = format(from), b = format(to);
    const changed = a.length === b.length ? [...b].flatMap((ch, i) => (ch !== a[i] ? [i] : [])) : [];
    setRoll({ a, b, at: changed.length === 1 ? changed[0] : -1, up: to > from });
    clearTimeout(rollTimer);
    rollTimer = window.setTimeout(() => setRoll(null), cfg.rollDuration);
  };

  const run = (nextLiked: boolean, nextCount: number) => {
    if (!rootRef || !heartRef || !pillRef) return;
    rootRef.dataset.running = '';
    let swapped = false;
    let prev = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - t0) / cfg.duration);
      const step = prev ? now - prev : 1000 / 60;
      prev = now;
      const s = swellOf(t, cfg.overshoot);
      const k = 1 - (1 - cfg.dotSize) * s;
      if (glyphRef) glyphRef.setAttribute('transform', `translate(12 12) scale(${k}) translate(-12 -12)`);
      else heartRef.style.transform = `scale(${k})`;
      pillRef.style.transform = `scale(${1 - (cfg.beat / 100) * s})`;
      if (!swapped && t + step / 2 / cfg.duration >= OUT) {
        swapped = true;
        rootRef.dataset.liked = String(nextLiked);
        startRoll(shownRef.current.count, nextCount);
        shownRef.current = { liked: nextLiked, count: nextCount };
        setShown(shownRef.current);
      }
      if (t < 1) { raf = requestAnimationFrame(tick); return; }
      raf = 0;
      if (glyphRef) glyphRef.removeAttribute('transform');
      heartRef.style.transform = '';
      pillRef.style.transform = '';
      delete rootRef.dataset.running;
      if (logical.liked !== shownRef.current.liked || logical.count !== shownRef.current.count) {
        shownRef.current = { liked: logical.liked, count: logical.count };
        setShown(shownRef.current);
      }
    };
    raf = requestAnimationFrame(tick);
  };

  const handlePointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || props.disabled) return;
    viaPointer = true;
    if (!reducedMotion() && rootRef) rootRef.dataset.pressed = '';
  };
  const handlePointerUp = () => { if (rootRef) delete rootRef.dataset.pressed; };
  const handlePointerCancel = () => { viaPointer = false; handlePointerUp(); };
  const handleKeyDown = () => { viaPointer = false; };
  const handleClick = (e: MouseEvent) => {
    if (props.disabled || raf) return;
    const pointer = viaPointer && e.detail !== 0;
    viaPointer = false;
    const nextLiked = !liked();
    const nextCount = total() + (nextLiked ? 1 : -1);
    if (!controlled()) setInner(nextLiked);
    setTotal(nextCount);
    props.onChange?.(nextLiked, nextCount);
    if (pointer && !reducedMotion()) run(nextLiked, nextCount);
    else if (rootRef) rootRef.dataset.instant = '';
  };

  const cells = createMemo<Cell[]>(() => {
    const r = roll();
    if (r) {
      if (r.at === -1) return [{ top: r.up ? r.a : r.b, bottom: r.up ? r.b : r.a }];
      return [...r.b].map((ch, i) => (i === r.at ? { top: r.up ? r.a[i] : ch, bottom: r.up ? ch : r.a[i] } : { ch }));
    }
    return [...format(shown().count)].map((ch) => ({ ch }));
  });
  const paths = () => ICONS[props.icon ?? 'heart'] || ICONS.heart;
  const labelText = () => props.label ?? '喜欢';

  return (
    <button
      ref={rootRef}
      type="button"
      aria-pressed={liked()}
      disabled={props.disabled}
      data-liked={String(shown().liked)}
      data-solid={props.idleOutline ? undefined : ''}
      data-no-count={props.showCount ? undefined : ''}
      class={`pulse-heart${props.class ? ` ${props.class}` : ''}`}
      style={{
        '--ph-size': `${props.size ?? 40}px`,
        '--ph-corner': `${props.corner ?? 32}px`,
        '--ph-pill': props.pillColor ?? '#232326',
        '--ph-idle': props.idleColor ?? '#8b8b93',
        '--ph-liked': props.likedColor ?? '#ff4d6d',
        '--ph-text': props.textColor ?? '#f5f5f5',
        '--ph-roll': `${props.rollDuration ?? 350}ms`,
        '--ph-stroke': `${(1.5 * (props.size ?? 40)) / 24}px`,
      }}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onKeyDown={handleKeyDown}
      onClick={handleClick}
    >
      <span ref={pillRef} class="pulse-heart__pill">
        <span ref={heartRef} class="pulse-heart__heart" aria-hidden="true">
          {(() => {
            const p = paths();
            return (
              <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                <g ref={glyphRef}>
                  {p.map((d) => <path d={d} vector-effect="non-scaling-stroke" />)}
                </g>
              </svg>
            );
          })()}
        </span>
        {props.showCount ? (
          <span class="pulse-heart__count" aria-hidden="true">
            {cells().map((cell) => ('ch' in cell
              ? <span>{cell.ch}</span>
              : <span class="pulse-heart__slot"><span ref={rollRef} class="pulse-heart__roll"><span>{cell.top}</span><span>{cell.bottom}</span></span></span>
            ))}
          </span>
        ) : null}
        <span class="pulse-heart__sr">{props.showCount ? `${labelText()}，${format(total())}` : labelText()}</span>
      </span>
    </button>
  );
}
