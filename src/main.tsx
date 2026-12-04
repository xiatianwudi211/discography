import { render } from 'solid-js/web';
import { For, Match, Show, Switch, batch, createComputed, createEffect, createMemo, createSignal, on, onCleanup, onMount, untrack } from 'solid-js';
import { A, HashRouter, Navigate, Route, useLocation, useNavigate, useParams } from '@solidjs/router';
import type { Accessor } from 'solid-js';
import { GalleryScene, PLAYER_BUTTONS, prefersReducedMotion } from './scene';
import type { PlayerButton, PointerState } from './scene';
import { aboutPath, galleryLink, galleryModes, galleryPath, loadCollection, moveQueryToHash } from './collection';
import { mountGradientASCII } from './GradientASCII';
import TearTicket from './TearTicket';
import PulseHeart from './PulseHeart';
import type { Album, Collection, GalleryLink, GalleryMode, Theme } from './collection';
import type { PageSource } from 'leafthrough';
import './style.css';

// Diagnostics on the screen, with `?diag=1` before the hash: what the preview player and the
// frame loop do, for looking at a phone. Nothing is made without the flag.
const DIAG_PARAMS = new URLSearchParams(window.location.search);
const DIAG = DIAG_PARAMS.has('diag');
// With &log=<url> every line is also posted to that address, so a phone's log can be read on a
// computer on the same network; the last press in a burst is followed by a trace of the frame
// intervals and the spin since half a second before it.
const DIAG_LOG = DIAG ? DIAG_PARAMS.get('log') : null;
const diag = (() => {
  if (!DIAG) return { log: (_line: string) => {}, live: (_line: string) => {}, trace: (_label: string) => {}, spinOf: () => 0 };
  const box = document.createElement('pre');
  // Small, so it covers none of the controls: the live line and the last four lines, each cut
  // short; the whole log goes over the network (DIAG_LOG) and to window.__diag.lines.
  box.style.cssText = 'position:fixed;left:0;top:env(safe-area-inset-top,0px);z-index:99;margin:0;padding:4px 6px;max-width:100vw;max-height:16vh;overflow:hidden;font:9px/1.25 ui-monospace,monospace;color:#fff;background:rgba(0,0,0,.6);white-space:pre;pointer-events:none';
  document.body.appendChild(box);
  const lines: string[] = [];
  let live = '';
  const t0 = performance.now();
  const draw = () => { box.textContent = `${live}\n${lines.slice(-4).map((line) => line.split('\n')[0].slice(0, 70)).join('\n')}`; };
  const send = (text: string) => { if (DIAG_LOG) fetch(DIAG_LOG, { method: 'POST', mode: 'cors', keepalive: true, body: text }).catch(() => {}); };
  const log = (line: string) => { const stamped = `${((performance.now() - t0) / 1000).toFixed(2)} ${line}`; lines.push(stamped); draw(); send(stamped); };
  // A gap between animation frames over 80 ms is a stall of the frame loop. The last 600 frames'
  // intervals and spin rates are kept for the traces.
  const result = { log, live: (line: string) => { live = line; draw(); }, trace: (_label: string) => {}, spinOf: () => 0 };
  const frames: { t: number; dt: number; spin: number }[] = [];
  let last = performance.now();
  let gapCount = 0;
  let gapMax = 0;
  let lastGapReport = last;
  const tick = (now: number) => {
    if (now - last > 80) { gapCount++; gapMax = Math.max(gapMax, now - last); }
    // Reporting every slow frame creates network and DOM work on the same thread we measure.
    if (gapCount && now - lastGapReport >= 3000) {
      log(`${gapCount} frame gaps >80 ms, max ${Math.round(gapMax)} ms in 3 s`);
      gapCount = gapMax = 0;
      lastGapReport = now;
    }
    frames.push({ t: now, dt: now - last, spin: result.spinOf() });
    if (frames.length > 600) frames.shift();
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  // Runs of equal values written once with a count: 17×30 means thirty frames of 17 ms.
  const runs = (values: string[]) => { const out: string[] = []; let count = 0; values.forEach((value, n) => { count += 1; if (value !== values[n + 1]) { out.push(count > 1 ? `${value}×${count}` : value); count = 0; } }); return out.join(' '); };
  let traceTimer = 0;
  result.trace = (label: string) => {
    window.clearTimeout(traceTimer);
    const at = performance.now();
    traceTimer = window.setTimeout(() => {
      const span = frames.filter((frame) => frame.t >= at - 500);
      log(`trace ${label}: ${span.length} frames from -0.5 s to +2.5 s\n  dt ms: ${runs(span.map((frame) => String(Math.round(frame.dt))))}\n  spin: ${runs(span.map((frame) => frame.spin.toFixed(1)))}`);
    }, 2500);
  };
  document.addEventListener('visibilitychange', () => log(`visibility ${document.visibilityState}`));
  (window as unknown as { __diag: { lines: string[] } }).__diag = { lines };
  return result;
})();
// Codrops "Sketch 013" cursor: two circles — a royal-blue dot pinned to the pointer and a
// molten-gold circle easing after it — fused by an SVG goo filter, so they stretch into a
// liquid strand and snap back together as the mouse moves. Interactive elements swell the pair;
// a press squashes it; after a pause a small tag says what a click will do. Mouse only.
const labelDelay = 3000;
const restSlop = 3;
const canBubble = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

interface BubbleOptions {
  label: Accessor<string>;
  revealed: Accessor<boolean>;
  quiet?: Accessor<boolean>;
}
interface SurfaceProps {
  onPointerMove: (event: PointerEvent) => void;
  onPointerEnter: (event: PointerEvent) => void;
  onPointerLeave: () => void;
  onPointerDown: () => void;
  onPointerUp: () => void;
}
interface ButtonProps {
  'data-bubble': string;
  'on:pointermove': (event: PointerEvent) => void;
  onPointerEnter: (event: PointerEvent) => void;
  onPointerLeave: () => void;
}

function createFilterCursor(options: BubbleOptions) {
  const reducedMotion = prefersReducedMotion();
  let goo!: HTMLDivElement;
  let trail!: HTMLSpanElement;
  let tag!: HTMLSpanElement;
  const [shown, setShown] = createSignal(false);
  const [over, setOver] = createSignal(false);
  const [pressed, setPressed] = createSignal(false);
  const [tip, setTip] = createSignal({ text: '', shown: false });
  let tipTimer = 0;
  const label = createMemo(options.label);
  const quiet = () => Boolean(options.quiet?.());
  const keyboardFocus = () => Boolean(document.querySelector(':focus-visible'));
  const rest = { x: 0, y: 0 };
  const mouse = { x: window.innerWidth / 2, y: window.innerHeight / 2, tx: window.innerWidth / 2, ty: window.innerHeight / 2, raf: 0, started: false };
  const noop = () => {};

  function frame() {
    if (!goo || !trail || !tag) { mouse.raf = 0; return; }
    const ease = reducedMotion ? 1 : 0.17;
    mouse.tx += (mouse.x - mouse.tx) * ease;
    mouse.ty += (mouse.y - mouse.ty) * ease;
    goo.style.transform = `translate3d(${mouse.x}px, ${mouse.y}px, 0)`;
    // Keep the trailing circle inside the goo filter's region: a long flick still reads as one
    // stretched liquid strand instead of the second circle flying off and being clipped away.
    const dx = mouse.tx - mouse.x;
    const dy = mouse.ty - mouse.y;
    const distance = Math.hypot(dx, dy);
    const scale = distance > 44 ? 44 / distance : 1;
    trail.style.transform = `translate3d(${dx * scale}px, ${dy * scale}px, 0)`;
    tag.style.setProperty('--x', `${mouse.x}px`);
    tag.style.setProperty('--y', `${mouse.y}px`);
    if (Math.abs(mouse.x - mouse.tx) + Math.abs(mouse.y - mouse.ty) > 0.4) mouse.raf = requestAnimationFrame(frame);
    else mouse.raf = 0;
  }
  function wake() { if (!mouse.raf) mouse.raf = requestAnimationFrame(frame); }
  function armTip() {
    clearTimeout(tipTimer);
    setTip((current) => ({ ...current, shown: false }));
    if (label()) tipTimer = window.setTimeout(() => setTip({ text: label(), shown: Boolean(label()) && !keyboardFocus() && !quiet() }), labelDelay);
  }
  createEffect(on(label, armTip));
  const closeTipForFocus = () => requestAnimationFrame(() => { if (keyboardFocus()) setTip((c) => ({ ...c, shown: false })); });

  function move(event: PointerEvent) {
    if (!canBubble || event.pointerType !== 'mouse') return;
    mouse.x = event.clientX;
    mouse.y = event.clientY;
    if (!mouse.started) { mouse.tx = mouse.x; mouse.ty = mouse.y; mouse.started = true; }
    if (Math.hypot(mouse.x - rest.x, mouse.y - rest.y) > restSlop) { rest.x = mouse.x; rest.y = mouse.y; armTip(); }
    // The 3D scene's pointer state already knows when a click will do something; DOM controls
    // carry a data-bubble marker. Either one swells the pair of circles.
    const hit = document.elementFromPoint(mouse.x, mouse.y)?.closest<HTMLElement>('[data-bubble], a, button');
    setOver((Boolean(label()) || Boolean(hit)) && !quiet());
    if (!shown()) setShown(true);
    wake();
  }
  function down() { setPressed(true); }
  function up() { setPressed(false); }
  function leave() { setShown(false); setOver(false); setTip((c) => ({ ...c, shown: false })); }

  if (canBubble) {
    document.documentElement.classList.add('has-filter-cursor');
    // A window-level listener keeps the cursor alive over the tear ticket and the big title too,
    // where the gallery's own surface handlers never run.
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('blur', leave);
    document.addEventListener('mouseleave', leave);
    window.addEventListener('keydown', closeTipForFocus, true);
    document.addEventListener('focusin', closeTipForFocus);
    wake();
  }
  onCleanup(() => {
    clearTimeout(tipTimer);
    cancelAnimationFrame(mouse.raf);
    document.documentElement.classList.remove('has-filter-cursor');
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerdown', down, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('blur', leave);
    document.removeEventListener('mouseleave', leave);
    window.removeEventListener('keydown', closeTipForFocus, true);
    document.removeEventListener('focusin', closeTipForFocus);
  });
  return {
    over,
    hide: leave,
    // The gallery spreads these over its surfaces and controls; the window listener above does
    // the tracking, so these handlers only keep the marker attributes in place.
    surface: { onPointerMove: noop, onPointerEnter: noop, onPointerLeave: noop, onPointerDown: noop, onPointerUp: noop } satisfies SurfaceProps,
    button: { 'data-bubble': '', 'on:pointermove': noop, onPointerEnter: noop, onPointerLeave: noop } satisfies ButtonProps as ButtonProps,
    view: () => (
      <>
        <svg class="cursor-goo-defs" aria-hidden="true" width="0" height="0">
          <defs>
            {/* No hard alpha threshold: the blurred layer is only lifted gently, so the two
                radial-gradient circles melt into each other with feathered edges instead of the
                crisp, cut-out goo of the original. The crisp source sits on top of its own halo. */}
            <filter id="cursor-goo" x="-80%" y="-80%" width="260%" height="260%" color-interpolation-filters="sRGB">
              <feGaussianBlur in="SourceGraphic" stdDeviation="10" result="blur" />
              <feColorMatrix in="blur" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1.2 0" result="halo" />
              <feMerge>
                <feMergeNode in="halo" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
        </svg>
        <div class="cursor-goo" ref={goo} aria-hidden="true" classList={{ 'is-shown': shown() && options.revealed(), 'is-over': over(), 'is-pressed': pressed(), 'is-quiet': quiet() }}>
          <span class="cursor-goo__trail" ref={trail} />
          <span class="cursor-goo__dot" />
        </div>
        <span class="cursor-tag" ref={tag} aria-hidden="true" classList={{ 'is-shown': shown() && options.revealed() && tip().shown && !quiet() }}>{tip().text}</span>
      </>
    ),
  };
}

// Applies a theme: page colours as CSS variables, the browser bar colour and the title.
function applyTheme(theme: Theme, title: string) {
  const root = document.documentElement.style;
  root.setProperty('--bg', theme.background);
  root.setProperty('--bg-center', theme.backgroundCenter);
  root.setProperty('--bg-edge', theme.backgroundEdge);
  root.setProperty('--ink', theme.ink);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.background);
  document.title = title;
}

// 30-second previews ship with the site itself: public/previews/<Apple track ID>.m4a, listed in
// previews/manifest.json. Apple's storefronts disagree about which albums carry previews — the
// five early records are missing from the US store, the five later ones from the JP store — so
// the manifest was built by merging both. Playing a track never depends on a live lookup now;
// the network is only a fallback, and every request has a timeout so a stalled connection can
// never leave the player loading forever.
const PREVIEW_TIMEOUT = 12000;
interface PreviewEntry { file: string; url: string }
const lookupCache = new Map<string, Promise<Map<number, string>>>();
let previewManifest: Promise<Map<number, PreviewEntry>> | null = null;
const previewBase = () => import.meta.env.BASE_URL;
// Vite rewrites asset URLs in index.html and CSS, but not string literals inside JSX. The site is
// served from /discography/ on GitHub Pages, so a leading "/" would point at the domain root and
// 404. Resolve every JSX asset against the current document instead (works with hash routes too).
const assetUrl = (path: string) => new URL(`${import.meta.env.BASE_URL}${path}`, window.location.href).href;

// Combines the caller's abort signal with a hard timeout, without relying on AbortSignal.any.
function timedSignal(signal: AbortSignal, ms: number) {
  const controller = new AbortController();
  const relay = () => controller.abort();
  if (signal.aborted) controller.abort();
  else signal.addEventListener('abort', relay, { once: true });
  const timer = window.setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, done: () => { window.clearTimeout(timer); signal.removeEventListener('abort', relay); } };
}

function loadManifest(): Promise<Map<number, PreviewEntry>> {
  if (!previewManifest) {
    const { signal, done } = timedSignal(new AbortController().signal, 6000);
    previewManifest = fetch(`${previewBase()}previews/manifest.json`, { signal })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`${response.status}`))))
      .then((raw: Record<string, PreviewEntry>) => new Map(Object.entries(raw).map(([id, entry]) => [Number(id), entry])))
      .catch(() => new Map<number, PreviewEntry>())
      .finally(done);
  }
  return previewManifest;
}

// A runtime lookup is only a fallback when a track is absent from the manifest. One lookup per
// album and storefront is cached for the visit; a failed one is dropped so it can be retried.
function loadPreviews(collection: number, country = 'us', signal?: AbortSignal) {
  const key = `${country}:${collection}`;
  let loading = lookupCache.get(key);
  if (!loading) {
    const { signal: bounded, done } = timedSignal(signal ?? new AbortController().signal, PREVIEW_TIMEOUT);
    loading = fetch(`https://itunes.apple.com/lookup?id=${collection}&entity=song&limit=200&country=${encodeURIComponent(country)}`, { signal: bounded })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`${response.status}`))))
      .then(({ results }: { results: { wrapperType: string; trackId?: number; previewUrl?: string }[] }) =>
        new Map(results.filter((result) => result.trackId && result.previewUrl).map((result) => [result.trackId!, result.previewUrl!])))
      .finally(done);
    loading.catch(() => lookupCache.delete(key));
    lookupCache.set(key, loading);
  }
  return loading;
}

// The bubble's label over each of the player's buttons, and the button's accessible name.
const BUTTON_LABELS: Record<PlayerButton, string> = { previous: '上一首', play: '播放', pause: '暂停', next: '下一首' };
const BUTTON_NAMES: Record<PlayerButton, string> = { previous: '上一首', play: '播放', pause: '暂停', next: '下一首' };

// The player's printed button symbols as the scene draws them (playerMark), for the transport row
// under the player.
const playerIcon = (kind: PlayerButton) => ({
  previous: <><path d="M1.2-1.1-.55 0 1.2 1.1z" /><rect x="-1.225" y="-1.15" width=".55" height="2.3" rx=".12" /></>,
  play: <path d="M-.85-1.2 1.2 0-.85 1.2z" />,
  pause: <><rect x="-.925" y="-1.15" width=".65" height="2.3" rx=".12" /><rect x=".275" y="-1.15" width=".65" height="2.3" rx=".12" /></>,
  next: <><path d="M-1.2-1.1.55 0-1.2 1.1z" /><rect x=".675" y="-1.15" width=".55" height="2.3" rx=".12" /></>,
})[kind];

type PreviewState = 'stopped' | 'loading' | 'playing' | 'paused';

// What the page can do with the previews: from the keyboard, the transport row and the player's
// buttons; whether the transport row can play anything, and the current track (-1 while stopped),
// which phones show under it.
interface Previews {
  current: Accessor<number>;
  failed: Accessor<boolean>;
  playable: Accessor<boolean>;
  toggle(): void;
  button(button: PlayerButton): void;
}

// The player view's 30-second previews. The player's buttons (and the transport row, which presses
// them) play, pause and skip; the next track follows when one ends. Tracks Apple has no preview for
// are skipped. Playing and pausing spin and stop the disc (onPlaying); the display follows the
// track and time (onDisplay). Leaving the player stops the music.
function createPreviews(options: {
  album: () => Album; shown: () => boolean;
  onPlaying: (playing: boolean) => void; onDisplay: (track: number | null, seconds: number) => void;
}): Previews {
  // Web Audio: a preview is fetched and decoded asynchronously into a buffer, and starts as
  // a buffer source; the next track's is decoded ahead while one plays, so a
  // change starts at once, within the press. Audio elements were tried first, two in turn, one
  // primed with the next track: on iPhones (an iPhone 15 Pro, iOS 27) starting the primed element
  // blocked the page for 0.8 s when the old one had been paused first, a few milliseconds the
  // other way round, and setting an element up for the following track cost 0.1 to 0.2 s each
  // time; the disc's spin froze with both. The context is made and resumed on a press, a user
  // gesture, as browsers require; once it runs, the next track can follow on its own.
  let context: AudioContext | null = null;
  let resumePending: Promise<void> | null = null;
  const unlock = () => {
    if (!context) {
      // Web Audio defaults to an ambient iOS session, which Silent Mode mutes. These previews
      // are user-started music, so use the playback session when the browser exposes it.
      const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
      if (session) {
        try { session.type = 'playback'; }
        catch (error) { diag.log(`audio session: ${(error as Error)?.name ?? error}`); }
      }
      context = new AudioContext();
      const made = context;
      // Suspended by the system (a call on a phone, the page hidden), the music is paused, as
      // it is when the tab is left (onVisibility).
      made.addEventListener('statechange', () => { diag.log(`audio context ${made.state}`); if (made.state !== 'running') pause(); });
    }
    if (context.state !== 'running' && !resumePending) {
      resumePending = context.resume().catch((error: unknown) => {
        diag.log(`audio context resume failed: ${(error as Error)?.name ?? error}`);
      }).finally(() => { resumePending = null; });
    }
    return context;
  };
  const [current, setCurrent] = createSignal(-1);
  const [state, setState] = createSignal<PreviewState>('stopped');
  const [seconds, setSeconds] = createSignal(0);
  const [failed, setFailed] = createSignal(false);
  const tracks = () => options.album().tracks ?? [];
  let request = 0;
  let lastSelectionAt = -Infinity;
  let announcedPlaying = false;
  const announcePlaying = (playing: boolean) => {
    if (announcedPlaying === playing) return;
    announcedPlaying = playing;
    options.onPlaying(playing);
  };
  // Keep decoded previews for the selected track and its playable neighbours. On navigation,
  // cancel in-flight work for every other track (including the old prefetch), and discard late
  // decodes rather than processing every track the user passed through.
  const buffers = new Map<number, AudioBuffer>();
  const decoding = new Map<number, { promise: Promise<AudioBuffer | null>; abort: AbortController }>();
  let prefetchTimer = 0;
  const trim = (index: number) => {
    const keep = new Set([index, previousTrack(index), nextTrack(index)]);
    for (const key of buffers.keys()) if (!keep.has(key)) buffers.delete(key);
    for (const [key, task] of decoding) if (key !== index) {
      task.abort.abort();
      decoding.delete(key);
    }
  };
  const cancelDecoding = () => {
    window.clearTimeout(prefetchTimer);
    for (const task of decoding.values()) task.abort.abort();
    decoding.clear();
  };
  function decode(index: number): Promise<AudioBuffer | null> {
    const ready = buffers.get(index);
    if (ready) return Promise.resolve(ready);
    const pending = decoding.get(index);
    if (pending) return pending.promise;
    const album = options.album();
    const apple = tracks()[index]?.apple;
    const collection = album.appleMusic;
    if (!apple) return Promise.resolve(null);
    const abort = new AbortController();
    const task = { abort, promise: Promise.resolve<AudioBuffer | null>(null) };
    task.promise = (async () => {
      const manifest = await loadManifest();
      if (abort.signal.aborted) return null;
      const entry = manifest.get(apple);
      // Try the bundled file first (same origin, no storefront or network dependency), then its
      // original Apple URL, then a fresh lookup across storefronts as a last resort.
      const candidates = entry
        ? [`${previewBase()}previews/${entry.file}`, entry.url]
        : [`${previewBase()}previews/${apple}.m4a`];
      const fetchBuffer = async (url: string): Promise<ArrayBuffer | null> => {
        if (!url || abort.signal.aborted) return null;
        const { signal, done } = timedSignal(abort.signal, PREVIEW_TIMEOUT);
        try {
          const response = await fetch(url, { signal });
          if (!response.ok) return null;
          return await response.arrayBuffer();
        } catch { return null; }
        finally { done(); }
      };
      const at = performance.now();
      let data: ArrayBuffer | null = null;
      for (const url of candidates) {
        data = await fetchBuffer(url);
        if (data) break;
        if (abort.signal.aborted) return null;
      }
      if (!data && collection) {
        const countries = [...new Set([album.appleMusicCountry ?? 'us', 'us', 'jp', 'gb', 'au', 'ca'])];
        for (const country of countries) {
          if (abort.signal.aborted) return null;
          const urls = await loadPreviews(collection, country, abort.signal).catch(() => null);
          const url = urls?.get(apple);
          if (!url) continue;
          data = await fetchBuffer(url);
          if (data) break;
          if (abort.signal.aborted) return null;
        }
      }
      if (!data || abort.signal.aborted) return null;
      // Give the press frame a chance to paint before allocating the decoded buffer.
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      if (abort.signal.aborted) return null;
      const buffer = await (context ?? unlock()).decodeAudioData(data);
      if (abort.signal.aborted || decoding.get(index) !== task) return null;
      buffers.set(index, buffer);
      diag.log(`decoded ${index} in ${(performance.now() - at).toFixed(0)} ms`);
      return buffer;
    })().catch(() => null).finally(() => {
      if (decoding.get(index) === task) decoding.delete(index);
    });
    decoding.set(index, task);
    return task.promise;
  }
  const prefetch = (index: number, selected: number, expected: PreviewState) => {
    window.clearTimeout(prefetchTimer);
    if (index < 0) return;
    prefetchTimer = window.setTimeout(() => {
      if (current() === selected && state() === expected) void decode(index);
    }, 200);
  };

  // The source playing now, when it started on the context's clock and from where in the track;
  // paused, `offset` is where it stopped.
  let source: AudioBufferSourceNode | null = null;
  let startedAt = 0;
  let offset = 0;
  let clock = 0;
  const position = () => (source && context ? offset + context.currentTime - startedAt : offset);
  const stopSource = () => {
    window.clearInterval(clock);
    if (!source) return;
    const node = source;
    source = null;
    node.onended = null;
    node.stop();
    node.disconnect();
  };
  // The display follows the track's seconds.
  const tick = () => {
    const now = Math.floor(position());
    if (now === seconds()) return;
    setSeconds(now);
    options.onDisplay(current() + 1, now);
  };
  const start = (index: number, buffer: AudioBuffer, from: number) => {
    stopSource();
    const ctx = context!;
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(ctx.destination);
    node.onended = () => {
      if (node !== source) return;
      source = null;
      window.clearInterval(clock);
      const next = nextTrack(index);
      if (next >= 0) void play(next, true, false);
      else stop();
    };
    node.start(0, from);
    source = node;
    startedAt = ctx.currentTime;
    offset = from;
    setState('playing');
    announcePlaying(true);
    clock = window.setInterval(tick, 250);
    tick();
    diag.log(`started ${index} at ${from.toFixed(1)} s`);
    trim(index);
    prefetch(nextTrack(index), index, 'playing');
  };
  const pause = () => {
    if (state() !== 'playing' && state() !== 'loading') return;
    offset = position();
    stopSource();
    setState('paused');
    announcePlaying(false);
  };

  function stop() {
    request++;
    lastSelectionAt = -Infinity;
    stopSource();
    cancelDecoding();
    buffers.clear();
    offset = 0;
    setCurrent(-1);
    setState('stopped');
    setSeconds(0);
    announcePlaying(false);
    options.onDisplay(null, 0);
  }

  // Plays track `index`, or with autoplay false only cues it: the track is chosen and shown, paused
  // at its start, as a CD player skips while paused. On the current track, Play pauses it or goes
  // on from where it paused. A track decoded ahead starts at once, within the press; otherwise it
  // is fetched and decoded first (loading). `pressed` is false when a track follows on its own.
  async function play(index: number, autoplay = true, pressed = true) {
    const track = tracks()[index];
    if (!track?.apple) return;
    setFailed(false);
    diag.log(`play(${index}) autoplay=${autoplay} ready=${buffers.has(index)} state=${state()}`);
    const same = index === current() && state() !== 'stopped';
    if (autoplay && same && state() === 'playing') return pause();
    if (autoplay && same && state() === 'loading') return;
    const now = performance.now();
    const rapidSelection = pressed && !same && now - lastSelectionAt < 500;
    if (pressed && !same) lastSelectionAt = now;
    const ticket = ++request;
    stopSource();
    window.clearTimeout(prefetchTimer);
    if (!same) {
      offset = 0;
      setCurrent(index);
      setSeconds(0);
      options.onDisplay(index + 1, 0);
    }
    trim(index);
    setState(autoplay ? 'loading' : 'paused');
    if (!autoplay) {
      announcePlaying(false);
      prefetch(index, index, 'paused');
      return;
    }
    if (rapidSelection && !buffers.has(index)) {
      // A decoder already handed data to Safari cannot be cancelled. During a burst of skips,
      // wait for the selection to settle before fetching and decoding another uncached preview.
      // The ticket keeps only the last selection; cached tracks still switch immediately.
      await new Promise<void>((resolve) => window.setTimeout(resolve, 320));
      if (ticket !== request || state() !== 'loading') return;
    }
    const buffer = await decode(index);
    if (ticket !== request) return;
    if (!buffer) {
      setFailed(true);
      stop();
      return;
    }
    setFailed(false);
    // Paused meanwhile (the tab hidden, say): it stays cued.
    if (state() !== 'loading') return;
    const ctx = unlock();
    const running = () => ctx.state === 'running';
    if (!running()) {
      await resumePending;
      if (ticket !== request || state() !== 'loading') return;
      if (!running()) {
        pause();
        return;
      }
    }
    start(index, buffer, offset);
  }
  // Back to the start of the current track, going on if it was playing.
  const restart = () => {
    const index = current();
    const buffer = buffers.get(index);
    offset = 0;
    if (state() === 'playing' && buffer) start(index, buffer, 0);
    setSeconds(0);
    options.onDisplay(index + 1, 0);
  };

  // Leaving the tab (or the app, on a phone) pauses the music, and the disc brakes with it; it
  // stays paused until Play, as a CD player would.
  const onVisibility = () => { if (document.hidden) pause(); };
  document.addEventListener('visibilitychange', onVisibility);

  // The next track with a preview after `index`, or -1.
  const nextTrack = (index: number) => tracks().findIndex((track, n) => n > index && track.apple);
  // The last track with a preview before `index`, or -1.
  const previousTrack = (index: number) => tracks().reduce((found, track, n) => (n < index && track.apple ? n : found), -1);

  // The player's buttons, as on a CD player. Play resumes, or starts the first track; pause holds
  // the track; next skips ahead; previous restarts the track after its first three seconds, and
  // otherwise goes back one. Only Play starts the music: unless a track is playing, next and
  // previous only cue one, paused at its start. Stopped counts as sitting at the first track.
  function button(kind: PlayerButton) {
    diag.log(`button ${kind} state=${state()}`);
    diag.trace(kind);
    unlock();
    const stopped = state() === 'stopped';
    const index = stopped ? -1 : current();
    const autoplay = state() === 'playing' || state() === 'loading';
    if (kind === 'play') {
      if (index < 0) void play(nextTrack(-1));
      else if (state() === 'paused') void play(index);
    } else if (kind === 'pause') {
      pause();
    } else if (kind === 'next') {
      const next = nextTrack(stopped ? nextTrack(-1) : index);
      if (next >= 0) void play(next, autoplay);
    } else if (stopped) {
      const first = nextTrack(-1);
      if (first >= 0) void play(first, false);
    } else {
      const previous = previousTrack(index);
      if (position() > 3 || previous < 0) restart();
      else void play(previous, autoplay);
    }
  }

  createEffect(on(options.shown, (shown) => {
    if (!shown) stop();
  }, { defer: true }));
  onCleanup(() => {
    document.removeEventListener('visibilitychange', onVisibility);
    request++;
    stopSource();
    cancelDecoding();
    void context?.close();
  });
  // For the checks (scripts/check-album.mjs).
  if (import.meta.env.DEV) (window as unknown as { __previews: unknown }).__previews = {
    state, position, current,
    cached: () => [...buffers.keys()], pending: () => [...decoding.keys()],
  };

  return {
    current: () => (state() === 'stopped' ? -1 : current()),
    failed,
    playable: () => nextTrack(-1) >= 0,
    toggle: () => {
      unlock();
      return current() >= 0 && state() !== 'stopped' ? play(current()) : play(nextTrack(-1));
    },
    button,
  };
}

// 内页右侧的专辑介绍：每张专辑一段中文短文，配合从曲目表算出的资料。
const albumNotes: Record<string, string> = {
  zeitakubyou: '乐队第二张录音室专辑，也是独立发行时期的最后一张作品。硬核与情绪摇滚的棱角在这里最为锋利，急促的鼓点与粗粝吉他之下，旋律始终没有退让。',
  'kanjou-effect': '第三张专辑，首次进入 Oricon 专辑榜前十。情绪的起伏被推到更前台，干净的旋律线与厚重的音墙交替出现，早期代表作也由此确立。',
  'niche-syndrome': '签约厂牌后的首张专辑。高速硬核与抒情慢歌被放进同一张唱片，《Wherever You Are》让更多人听见了乐队柔软的一面。',
  'zankyo-reference': '第五张录音室专辑，名字取自声音消散后的余响。收录动画主题曲《NO SCARED》，成为乐队从地下走向主流的关键一步。',
  'jinsei-x-boku': '第六张专辑，也是首次大量使用英文歌词的作品。日语与英语在同一张唱片里交错，编曲空间被拉开，现场演出的格局随之改变。',
  '35xxxv-deluxe-edition': '第七张专辑的豪华版，远赴海外制作。流行旋律、电子质感与原有的硬核底色交织，标志乐队正式把目光投向国际舞台。',
  ambitions: '第八张专辑，全英文创作。音色更明亮，合唱与旋律线被放到前景，褪去早期棱角的同时保留了标志性的浓度。',
  'eye-of-the-storm': '第九张专辑，围绕风暴中心的自我审视展开。情绪浓烈而克制，硬朗的节奏里透出对困境的正面回应。',
  'luxury-disease': '第十张录音室专辑，与资深制作人合作完成。旋律更开阔，制作更精细，在摇滚骨架里加入流行与电子的点缀。',
  detox: '第十一张录音室专辑。以「排毒」为题，像一次清理与重建：更直接的节奏、更简练的编曲，把乐队带回最初的冲劲。',
};
const kindLabel = (kind?: string) => (kind === 'Studio album' ? '录音室专辑' : kind || '专辑');
const albumDuration = (album: Album) => {
  const seconds = (album.tracks ?? []).reduce((sum, track) => sum + (track.length ?? 0), 0);
  return seconds ? `${Math.floor(seconds / 60)} 分 ${String(seconds % 60).padStart(2, '0')} 秒` : '时长未收录';
};

// The inside pages of an album's booklet, for the scene, which adds the cover and back page its case
// already shows. The archive stores many booklet pages as two-page spreads: they are split only in
// memory, preserving the source scans on disk. A scan that fails to load is left out. Kept per
// album, so the booklet opens again without decoding its scans again.
const bookletCache = new Map<string, Promise<PageSource[]>>();
function bookletPages(album: Album) {
  const cached = bookletCache.get(album.id);
  if (cached) return cached;
  const loadImage = async (src: string) => {
    const image = new Image();
    image.decoding = 'async';
    image.src = src;
    await image.decode();
    return image;
  };
  const square = (image: HTMLImageElement, panel: number, panels: number) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1024;
    const panelWidth = image.naturalWidth / panels;
    const context = canvas.getContext('2d')!;
    if (album.bookletFit === 'contain') {
      // Preserve the complete half-spread, especially its centre edge. Centre-cropping each
      // half separately drops two strips of artwork and breaks continuous shapes at the spine.
      const scale = 1024 / Math.max(panelWidth, image.naturalHeight);
      const width = panelWidth * scale, height = image.naturalHeight * scale;
      const x = (1024 - width) / 2, y = (1024 - height) / 2;
      context.drawImage(image, panel * panelWidth, 0, panelWidth, image.naturalHeight, x, y, width, height);
      // Extend only the outermost pixel into the narrow padding, without stretching the art.
      if (y > 0) {
        context.drawImage(image, panel * panelWidth, 0, panelWidth, 1, x, 0, width, y);
        context.drawImage(image, panel * panelWidth, image.naturalHeight - 1, panelWidth, 1, x, y + height, width, y);
      }
      if (x > 0) {
        context.drawImage(image, panel * panelWidth, 0, 1, image.naturalHeight, 0, y, x, height);
        context.drawImage(image, (panel + 1) * panelWidth - 1, 0, 1, image.naturalHeight, x + width, y, x, height);
      }
      return canvas;
    }
    const crop = Math.min(panelWidth, image.naturalHeight);
    context.drawImage(image, panel * panelWidth + (panelWidth - crop) / 2, (image.naturalHeight - crop) / 2, crop, crop, 0, 0, 1024, 1024);
    return canvas;
  };
  const pages = Promise.all((album.bookletScans ?? []).map((src) => loadImage(src).catch(() => null))).then((scans) => {
    const pages: PageSource[] = [];
    for (const scan of scans) {
      if (!scan) continue;
      const ratio = scan.naturalWidth / scan.naturalHeight;
      const panels = ratio > 3.4 ? 4 : ratio > 1.45 ? 2 : 1;
      for (let panel = 0; panel < panels; panel++) pages.push(square(scan, panel, panels));
    }
    return pages;
  });
  bookletCache.set(album.id, pages);
  return pages;
}

function App(props: { collection: Collection; link: GalleryLink; jump: () => GalleryLink | null; onPath: (path: string) => void }) {
  const { albums, theme } = props.collection;
  let stage!: HTMLDivElement;
  let scene: GalleryScene | undefined;
  // The scene is built a frame after the page, so the loading screen paints first (onMount).
  let sceneRaf = 0;
  let sceneTimer = 0;
  let removeDevSpeed: (() => void) | undefined;
  // A link can name the album in front and its view; without one the row starts at the first.
  const indexOf = (album: string | null) => Math.max(0, albums.findIndex((item) => item.id === album));
  let linked = props.link;
  const startIndex = indexOf(linked.album);
  const [active, setActive] = createSignal(startIndex);
  const [loading, setLoading] = createSignal({ loaded: 0, total: albums.length });
  const [ready, setReady] = createSignal(false);
  const [revealed, setRevealed] = createSignal(false);
  const reducedMotion = prefersReducedMotion();
  // The first visit opens on the ONE OK ROCK mark. A downward swipe, wheel or keyboard gesture
  // reveals the existing gallery; deep links keep their original destination.
  const skipIntro = linked.mode !== null || linked.about || reducedMotion;
  const [introVisible, setIntroVisible] = createSignal(!skipIntro);
  // Tearing the stub reveals a full-screen ONE OK ROCK title; one more downward gesture opens the
  // catalog. The big wordmark therefore lives only at the very start, never behind the gallery.
  const [titleVisible, setTitleVisible] = createSignal(false);
  let introPointer: number | null = null;
  let introStartY = 0;
  let titlePointer: number | null = null;
  let titleStartY = 0;
  // The like on the vinyl deck: one collection-wide heart, remembered between visits.
  const LIKE_KEY = 'oor-player-liked';
  const [liked, setLiked] = createSignal(localStorage.getItem(LIKE_KEY) === '1');
  const [likeCount, setLikeCount] = createSignal(1204 + (liked() ? 1 : 0));
  function onLikeChange(next: boolean, count: number) {
    setLiked(next);
    setLikeCount(count);
    try { localStorage.setItem(LIKE_KEY, next ? '1' : '0'); } catch { /* private mode */ }
  }
  // The caption shows its own index, so it can fade out on the old album before switching.
  const [shown, setShown] = createSignal(startIndex);
  const [captionHidden, setCaptionHidden] = createSignal(false);
  const selected = () => albums[shown()];
  let captionTimer = 0;

  let backButton!: HTMLButtonElement;
  let prevArrow!: HTMLButtonElement;
  let captionButton!: HTMLButtonElement;
  let nextArrow!: HTMLButtonElement;
  let bookletButton!: HTMLButtonElement;
  // The About view has been removed; the flag stays false so the gallery's route and focus code
  // keep working without that page.
  const [aboutOpen] = createSignal(false);
  // The three.js scene owns the player view: the disc still goes into it by the same animation as
  // before, only its model is now a turntable. No separate player page or overlay.
  createEffect(() => document.documentElement.classList.toggle('has-intro', introVisible() || titleVisible()));
  onCleanup(() => document.documentElement.classList.remove('has-intro'));
  // A jump (see Gallery) is under way: the view is leaving, and the page's controls fade with it.
  const [leaving, setLeaving] = createSignal(false);
  // The view is changing (a jump, the intro, a case opening or closing, the disc going in or out):
  // Close, Escape, Enter, Space, the wordmark, the caption, Booklet and Listen do nothing until it has
  // finished, as clicks on the scene don't (see GalleryScene.viewBusy). Moving along the row works.
  const busy = () => pointer().busy || leaving() || introVisible() || titleVisible();
  const [pointer, setPointer] = createSignal<PointerState>({ hovered: -1, active: 0, opened: -1, dragging: false, overDisc: false, overBooklet: false, listening: false, seated: false, discOut: false, overButton: null, busy: false, reading: false, bookletOut: false, overPage: null });
  // The booklet is out in the middle of the screen (or coming out), where LeafThrough turns its
  // pages; the arrows turn them. Which pages show (first and last, of count), once it has landed.
  const bookletOpen = createMemo(() => pointer().reading);
  const [bookletPage, setBookletPage] = createSignal({ first: 0, last: 0, count: 0, loops: false });
  // Whether a page turns on from here: on phones the back cover turns too, back onto the cover.
  const pagesAhead = () => bookletPage().loops || bookletPage().last < bookletPage().count - 1;
  const pageArrows = () => bookletOpen() && bookletPage().count > 0;
  // The pages shown, "2–3" for a spread, "1" for a cover or a phone's single page, for the live region.
  const pageRange = () => `${bookletPage().first + 1}${bookletPage().last > bookletPage().first ? `–${bookletPage().last + 1}` : ''}`;
  const browsing = () => pointer().opened < 0;
  // The disc is in the player (or going in): the transport row shows and the row of cases is out of view.
  const listening = createMemo(() => pointer().listening);
  // The disc has landed on the spindle: only then do the player's screen, its buttons and the
  // transport row under it work.
  const seated = createMemo(() => pointer().seated);
  // Booklet and Listen: while a case is open with its disc and booklet in it, so after an eject, or
  // after the booklet is closed, only once it is back in the case.
  const caseActions = createMemo(() => pointer().opened >= 0 && !pointer().discOut && !pointer().bookletOut);
  const previews = createPreviews({
    album: selected, shown: listening,
    onPlaying: (playing) => { diag.log(`onPlaying(${playing})`); scene?.setPlaying(playing); }, onDisplay: (track, seconds) => scene?.setDisplay(track, seconds),
  });
  let playButton!: HTMLButtonElement;
  // The track phones show under the transport row: on a change the old one fades out, then the new
  // one fades in, as the caption does.
  const [trackShown, setTrackShown] = createSignal(-1);
  const [trackSwitching, setTrackSwitching] = createSignal(false);
  let trackTimer = 0;
  createEffect(on(previews.current, (index) => {
    clearTimeout(trackTimer);
    if (reducedMotion || trackShown() === index) {
      setTrackShown(index);
      setTrackSwitching(false);
      return;
    }
    setTrackSwitching(true);
    trackTimer = window.setTimeout(() => {
      setTrackShown(index);
      setTrackSwitching(false);
    }, 200);
  }, { defer: true }));
  onCleanup(() => clearTimeout(trackTimer));
  // The transport button that was just pressed, here or on the player itself: its symbol dips in
  // and springs back with the player's button (pressButton's 0.07 s in).
  const [pressed, setPressed] = createSignal<PlayerButton | null>(null);
  let pressTimer = 0;
  const pressTwin = (kind: PlayerButton) => {
    clearTimeout(pressTimer);
    setPressed(kind);
    pressTimer = window.setTimeout(() => setPressed(null), 90);
  };
  // The transport row hangs just under the player: its top, from where the scene says the player's
  // lowest edge is (the gap is its margin in style.css). Measured when the player view starts and after a resize (two frames on, once
  // the scene has resized too).
  const [transportTop, setTransportTop] = createSignal<number | null>(null);
  const placeTransport = () => {
    if (listening() && scene) setTransportTop(scene.playerBottom());
  };
  createEffect(on(listening, placeTransport));
  const onResize = () => requestAnimationFrame(() => requestAnimationFrame(placeTransport));
  window.addEventListener('resize', onResize);
  onCleanup(() => window.removeEventListener('resize', onResize));
  // A transport button with keyboard focus lights its symbol on the player.
  const lightOnFocus = (kind: PlayerButton) => ({
    onFocus: (event: FocusEvent) => scene?.focusButton((event.currentTarget as HTMLElement).matches(':focus-visible') ? kind : null),
    onBlur: () => scene?.focusButton(null),
  });
  // The album on Apple Music and Spotify, and where to buy the CD: the artist's shop when
  // collection.json names one, otherwise an Amazon search.
  const spotifyLink = () => `https://open.spotify.com/album/${selected().spotify}`;
  const appleLink = () => `https://music.apple.com/${selected().appleMusicCountry ?? 'us'}/album/${selected().appleMusic}`;
  const buyLink = () => selected().buy ?? `https://www.amazon.com/s?k=${encodeURIComponent(`${selected().artist} ${selected().title} CD`)}&i=popular`;
  // What a click does, for the bubble cursor.
  const bubbleLabel = () => {
    if (aboutOpen()) return '';
    const { hovered, active: front, opened, dragging, overDisc, overBooklet, overButton, bookletOut, overPage } = pointer();
    // On the booklet's pages a click turns them, on (right of the spine) or back (left), while there
    // are pages that way. Only Close or Escape puts it away.
    if (bookletOut) {
      if (!bookletOpen()) return '';
      const { first } = bookletPage();
      if (overPage === 'next') return pagesAhead() ? '下一页' : '';
      if (overPage === 'prev') return first > 0 ? '上一页' : '';
      return '';
    }
    // In the player: its buttons, and the landed disc, which a click ejects (as Back does).
    if (listening()) return overButton ? BUTTON_LABELS[overButton] : overDisc ? '退出唱片' : '';
    // Over an open case the disc goes in the player
    // and the booklet opens; elsewhere on the case the bubble stays a plain dot.
    if (opened >= 0) return hovered === opened ? (overDisc ? '播放' : overBooklet ? '内页' : '') : '';
    if (dragging) return '拖动';
    if (hovered < 0) return '';
    if (hovered === front) return '打开';
    return hovered < front ? '上一张' : '下一张';
  };
  const cursor = createFilterCursor({ label: bubbleLabel, revealed, quiet: () => listening() && Boolean(pointer().overButton) });

  // Fades the caption out, swaps in the new album, and fades it back in. Moves through several
  // albums in a row keep it hidden until they settle.
  createEffect(on(active, (index) => {
    clearTimeout(captionTimer);
    if (reducedMotion || !revealed()) {
      setShown(index);
      return;
    }
    setCaptionHidden(true);
    captionTimer = window.setTimeout(() => {
      setShown(index);
      setCaptionHidden(false);
    }, 220);
  }, { defer: true }));

  // The loading counter, 0 to 100. Loading finishes album by album, so it counts up smoothly towards
  // the real progress rather than jumping. Once the gallery is ready it hurries to 100, and the
  // loading screen only fades once it shows 100.
  const [percent, setPercent] = createSignal(0);
  const progress = () => (ready() ? 100 : loading().total ? (loading().loaded / loading().total) * 100 : 0);
  let percentRaf = 0;
  function countUp() {
    const target = progress();
    const next = reducedMotion || Math.abs(target - percent()) < 0.5 ? target : percent() + (target - percent()) * (ready() ? 0.3 : 0.18);
    setPercent(next);
    percentRaf = next !== target ? requestAnimationFrame(countUp) : 0;
  }
  createEffect(on(progress, () => {
    if (!percentRaf) percentRaf = requestAnimationFrame(countUp);
  }));
  const loaded = () => ready() && percent() === 100;

  // Every page shares one gradient-ASCII background: royal blue melting into molten gold, with the
  // OOR mark laid over it as a watermark. It stays mounted across the intro, gallery, about page
  // and vinyl deck, so switching views never flashes a different colour underneath.
  let asciiHost!: HTMLDivElement;
  let disposeAscii: (() => void) | undefined;
  createEffect(() => {
    if (!loaded() || !asciiHost) return;
    disposeAscii?.();
    disposeAscii = mountGradientASCII(asciiHost, {
      colors: ['#1d4ed8', '#4169E1', '#D4AF37', '#FFB81C', '#F6E27A'],
      shape: 'horizon',
      characters: ' =+xX0S8#@',
      cellSize: 18,
      density: 0.8,
      glyphOpacity: 0.85,
      glow: 0.2,
      depthOfField: 0,
      flicker: 0.2,
      softness: 0.5,
      scale: 1,
      flow: 0.5,
      speed: 1,
      gradientOpacity: 0.9,
      grain: 0.08,
      variation: 0,
      mouseInteraction: true,
      scrambleRadius: 0.1,
      clickEffect: 'wave',
      // One site-wide layer, so no reveal delay when the cover is dismissed and no replay when
      // switching views: the field is simply there behind everything.
      intro: false,
      lightMode: false,
    });
  onCleanup(() => disposeAscii?.());
});
onCleanup(() => disposeAscii?.());

// Keeps the route on the album in front and its view (see Gallery), except while a jump is still
  // on its way to the route it came from.
  createEffect(() => {
    const mode: GalleryMode | null = bookletOpen() ? 'booklet' : listening() ? 'listen' : pointer().opened >= 0 ? 'open' : null;
    const path = aboutOpen() ? aboutPath : galleryPath(albums[active()].id, mode);
    if (revealed() && !leaving()) props.onPath(path);
  });

  // A jump: the view leaves and the gallery starts again on the link's view with the intro, fading
  // in as on the first reveal, as if the page had opened there. The steps in between don't play.
  // The gallery fades out as the view leaves; the player or the booklet drops out of view first, so
  // then it stays until they have gone.
  let stageFade: Animation | undefined;
  function fadeStage(to: 0 | 1, duration: number) {
    stageFade?.cancel();
    if (reducedMotion) return;
    const from = to ? 0 : Number(getComputedStyle(stage).opacity);
    stageFade = stage.animate([{ opacity: from }, { opacity: to }], { duration, easing: 'ease', fill: 'forwards' });
    if (to) stageFade.onfinish = () => stageFade?.cancel();
  }
  onCleanup(() => stageFade?.cancel());
  // #/about is the row as it is, the album in front, under the page about the project, which shows
  // as the jump starts (the gallery, hidden by then, starts again behind it).
  createEffect(on(props.jump, (link) => {
    if (!link) return;
    linked = link;
    const index = link.about ? active() : indexOf(link.album);
    const open = !link.about && link.mode !== null;
    const listen = !link.about && link.mode === 'listen';
    const read = !link.about && link.mode === 'booklet';
    if (!revealed() || !scene) {
      scene?.show(index, open, listen, read);
      return;
    }
    // The view under the about page (the browser's Back from it): only it goes. The booklet comes
    // out of the open case or goes back as its own controls would do it.
    if (!leaving() && index === active() && open === pointer().opened >= 0 && listen === listening()) {
      if (read && !bookletOpen()) scene.openBooklet();
      else if (!read && bookletOpen()) scene.closeBooklet();
      return;
    }
    // One step from the view shown, with nothing over it (mostly the browser's Back or Forward):
    // it plays as the page's own controls would, the case opening or closing, the disc going in or
    // out, the row moving to another album. Further away, or while the view is still changing, it
    // jumps.
    if (!busy() && !pointer().bookletOut && !aboutOpen() && !read && !link.about) {
      const shownOpen = pointer().opened >= 0;
      const shownListen = listening();
      if (index === active()) {
        if (!shownOpen && open && !listen) { scene.open(); return; }
        if (shownOpen && !shownListen && !open) { scene.close(); return; }
        if (shownOpen && !shownListen && listen) { scene.insert(); return; }
        if (shownListen && open && !listen) { scene.eject(); return; }
      } else if (!shownOpen && !open) {
        scene.goTo(index, 'click');
        return;
      }
    }
    (document.activeElement as HTMLElement | null)?.blur();
    if (aboutOpen()) fadeStage(0, 0);
    else if (!listening() && !pointer().bookletOut) fadeStage(0, 600);
    setLeaving(true);
    scene.show(index, open, listen, read, () => {
      if (link.about) stageFade?.cancel();
      else fadeStage(1, 700);
      batch(() => {
        setActive(index);
        setLeaving(false);
      });
    });
  }, { defer: true }));

  // Focus moves only when the control holding it is about to go away, and only if it got focus by
  // keyboard (otherwise it is let go), to what takes its place. As the case opens: from About to
  // Close in the same corner, from the arrows to Booklet or Listen on their side, and from the
  // caption (disabled once the case is open) to Listen. As it closes, the other way: from Close to
  // About, and from Booklet or Listen to the arrow on their side (the other one at either end of the
  // row). How Close got focus is noted when it gets it (backByKeyboard): any key press, Escape
  // included, makes the focused element count as keyboard-focused from then on. A memo, so this
  // runs only when the case opens or closes, not on every pointer change, and a computation, so
  // focus is read before the controls go inert or disabled, which drops it.
  const isOpen = createMemo(() => pointer().opened >= 0);
  createComputed(on(isOpen, (open) => {
    const focused = document.activeElement;
    const byKeyboard = Boolean(focused?.matches(':focus-visible'));
    if (open) {
      const target = !byKeyboard ? null : focused === prevArrow ? bookletButton
        : focused === nextArrow || focused === captionButton ? bookletButton : null;
      if (target) requestAnimationFrame(() => target.focus({ preventScroll: true }));
      return;
    }
    requestAnimationFrame(() => {
      if (focused === backButton) backButton.blur();
      else if (focused === bookletButton && byKeyboard) {
        (prevArrow.disabled ? nextArrow : prevArrow).focus({ preventScroll: true });
      }
    });
  }, { defer: true }));

  // The same for the player view: from Listen to Play when the disc goes in by keyboard, and from
  // the transport row or the store links (inert once the disc comes out), if they had keyboard
  // focus, to Booklet or Listen on their side (Listen from the transport row) once the disc is back
  // in its case and those return. Which it was is noted before the controls change (a computation
  // runs before the DOM updates).
  let playAfterInsert = false;
  let afterEject: HTMLButtonElement | null = null;
  createComputed(on(listening, (listen) => {
    const focused = document.activeElement as HTMLElement | null;
    const byKeyboard = Boolean(focused?.matches(':focus-visible'));
    if (listen) playAfterInsert = false;
    else if (byKeyboard && focused?.closest('.transport, .case-action')) afterEject = bookletButton;
  }, { defer: true }));
  createEffect(on(seated, (landed) => {
    if (!landed || !playAfterInsert) return;
    playAfterInsert = false;
    requestAnimationFrame(() => playButton.focus({ preventScroll: true }));
  }, { defer: true }));
  // Focuses a control once it has faded in far enough to be visible.
  const focusWhenShown = (target: HTMLElement) => {
    const started = performance.now();
    const focusTarget = () => {
      if (getComputedStyle(target).visibility === 'visible') target.focus({ preventScroll: true });
      else if (performance.now() - started < 1500) requestAnimationFrame(focusTarget);
    };
    requestAnimationFrame(focusTarget);
  };
  createEffect(on(() => pointer().discOut, (out) => {
    const target = afterEject;
    if (out || !target) return;
    afterEject = null;
    focusWhenShown(target);
  }, { defer: true }));

  // The same for the booklet: from Booklet (by keyboard) to the next page's arrow once the pages
  // show, and from the page arrows back to Booklet once the booklet is back in its case.
  let pagesAfterOpen = false;
  let bookletAfterClose = false;
  createComputed(on(bookletOpen, (open) => {
    const focused = document.activeElement;
    const byKeyboard = Boolean(focused?.matches(':focus-visible'));
    if (open) pagesAfterOpen = focused === bookletButton && byKeyboard;
    else bookletAfterClose = byKeyboard && (focused === prevArrow || focused === nextArrow);
  }, { defer: true }));
  createEffect(on(pageArrows, (shown) => {
    if (!shown || !pagesAfterOpen) return;
    pagesAfterOpen = false;
    focusWhenShown(nextArrow);
  }, { defer: true }));
  createEffect(on(() => pointer().bookletOut, (out) => {
    if (out || !bookletAfterClose) return;
    bookletAfterClose = false;
    focusWhenShown(bookletButton);
  }, { defer: true }));

  // The corner button says what it does, in the words the bubble uses over the scene: Close on an
  // open case (back to the row), Eject in the player (the disc back to its case). When it changes
  // in view, the old word fades out first.
  const [backLabel, setBackLabel] = createSignal<'关闭' | '退出唱片'>(props.link.mode === 'listen' ? '退出唱片' : '关闭');
  const [backSwitching, setBackSwitching] = createSignal(false);
  let backTimer = 0;
  createEffect(on(listening, (listen) => {
    const label = listen ? '退出唱片' : '关闭';
    clearTimeout(backTimer);
    if (reducedMotion || pointer().opened < 0 || label === backLabel()) {
      setBackLabel(label);
      setBackSwitching(false);
      return;
    }
    setBackSwitching(true);
    backTimer = window.setTimeout(() => {
      setBackLabel(label);
      setBackSwitching(false);
    }, 200);
  }, { defer: true }));
  onCleanup(() => clearTimeout(backTimer));

  // The corner button (Close or Eject): from the player or the booklet to the open case, from the
  // open case back to the row.
  function back() {
    if (busy()) return;
    if (bookletOpen()) scene?.closeBooklet();
    else if (listening()) scene?.eject();
    else scene?.close();
  }

  // The scene owns the motion and reports the case in front back through setActive.
  function onKeyDown(event: KeyboardEvent) {
    // Enter/Space on the ticket's stub belongs to the ticket. It tears synchronously, so by the
    // time this document handler sees the bubbled key the title is already up: without this early
    // return the very same key would immediately dismiss the title as well.
    const onStub = (event.target as Element | null)?.closest?.('.tear-ticket__piece--stub');
    if (onStub && (event.key === ' ' || event.key === 'Enter')) return;
    // The opening ticket can also be dismissed with the downward gesture, without any on-screen hint.
    if (introVisible()) {
      if (['ArrowDown', 'PageDown', ' ', 'Enter'].includes(event.key)) {
        event.preventDefault();
        finishIntro();
      }
      return;
    }
    // After the ticket comes the big ONE OK ROCK title. The same downward gesture opens the catalog.
    if (titleVisible()) {
      if (['ArrowDown', 'PageDown', ' ', 'Enter'].includes(event.key)) {
        event.preventDefault();
        finishTitle();
      }
      return;
    }
    // The booklet: the arrow keys turn its pages, Home and End go to its covers, Escape closes it.
    if (bookletOpen()) {
      if (event.altKey || event.metaKey || event.ctrlKey || !scene) return;
      const turn = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (turn) { event.preventDefault(); scene.turnPage(turn); }
      if (event.key === 'Home') { event.preventDefault(); scene.turnTo(0); }
      if (event.key === 'End') { event.preventDefault(); scene.turnTo(bookletPage().count - 1); }
      if (event.key === 'Escape') { event.preventDefault(); back(); }
      return;
    }
    // On its way back nothing else works yet.
    if (pointer().bookletOut) return;
    if (event.altKey || event.metaKey || event.ctrlKey || !scene) return;
    // An open case keeps the row where it is; Space, Escape and Back close it.
    const browse = pointer().opened < 0;
    if (['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key) && !browse) { event.preventDefault(); return; }
    if (event.key === 'ArrowRight') { event.preventDefault(); scene.step(1); }
    if (event.key === 'ArrowLeft') { event.preventDefault(); scene.step(-1); }
    if (event.key === 'Home') { event.preventDefault(); scene.goTo(0, 'key'); }
    if (event.key === 'End') { event.preventDefault(); scene.goTo(albums.length - 1, 'key'); }
    // Space toggles the front case and Enter opens it, unless a control has focus: then the key is
    // that control's (Enter on an arrow steps, on the caption opens).
    const onControl = Boolean((event.target as Element | null)?.closest?.('button, a, input, textarea, select'));
    // In the player view Space plays and pauses; Enter on an open case puts its disc in the player.
    if (event.key === ' ' && !onControl) {
      event.preventDefault();
      if (listening()) { if (seated()) previews.toggle(); }
      else if (!busy()) scene.toggle();
    }
    if (event.key === 'Enter' && !onControl && !listening()) {
      event.preventDefault();
      if (busy()) return;
      if (browse) scene.open();
      else scene.insert();
    }
    if (event.key === 'Escape') back();
  }

  // The loading screen fades out first. First-time visitors then see the tear-off ticket; the
  // gallery starts only once its stub is torn away.
  function reveal() {
    if (revealed()) return;
    setRevealed(true);
    if (!introVisible() && !titleVisible()) scene?.reveal();
  }

  // Tearing the stub reveals the big ONE OK ROCK title, not the catalog. The catalog opens only
  // after the title is dismissed, so the wordmark is truly the start of the experience.
  function finishIntro() {
    if (!introVisible()) return;
    setIntroVisible(false);
    setTitleVisible(true);
  }

  // A downward wheel, drag or key on the title reveals the gallery. There is no visible hint.
  function finishTitle() {
    if (!titleVisible()) return;
    setTitleVisible(false);
    scene?.reveal();
  }

  // A downward wheel or drag on the opening ticket advances to the title. There is no visible hint:
  // tearing the stub remains the primary gesture, this is the quiet alternative.
  function introWheel(event: WheelEvent) {
    event.preventDefault();
    if (event.deltaY > 12) finishIntro();
  }
  function introPointerDown(event: PointerEvent) {
    if (introPointer !== null) return;
    // A press that begins on the ticket belongs to the tear gesture; only the surrounding
    // background starts the quiet downward swipe.
    if ((event.target as Element | null)?.closest?.('.tear-ticket')) return;
    introPointer = event.pointerId;
    introStartY = event.clientY;
    try { (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId); } catch { /* no capture */ }
  }
  function introPointerMove(event: PointerEvent) {
    if (event.pointerId !== introPointer) return;
    if (event.clientY - introStartY > 52) finishIntro();
  }
  function introPointerUp(event: PointerEvent) {
    if (event.pointerId !== introPointer) return;
    introPointer = null;
  }

  function titleWheel(event: WheelEvent) {
    event.preventDefault();
    if (event.deltaY > 12) finishTitle();
  }
  function titlePointerDown(event: PointerEvent) {
    if (titlePointer !== null) return;
    titlePointer = event.pointerId;
    titleStartY = event.clientY;
    try { (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId); } catch { /* no capture */ }
  }
  function titlePointerMove(event: PointerEvent) {
    if (event.pointerId !== titlePointer) return;
    if (event.clientY - titleStartY > 52) finishTitle();
  }
  function titlePointerUp(event: PointerEvent) {
    if (event.pointerId !== titlePointer) return;
    titlePointer = null;
  }

  function onPreloaderFaded(event: TransitionEvent) {
    if (event.target === event.currentTarget && event.propertyName === 'opacity') reveal();
  }

  onMount(() => {
    diag.spinOf = () => (scene as unknown as { spinRate?: number })?.spinRate ?? 0;
    if (DIAG) window.setInterval(() => {
      const spin = +((scene as unknown as { spinRate?: number })?.spinRate ?? 0).toFixed(1);
      (window as unknown as { __diag: { spin: number } }).__diag.spin = spin;
      diag.live(`spin ${spin} rad/s  playing ${String((scene as unknown as { playing?: boolean })?.playing)}`);
    }, 100);
    // Built after the loading screen's first paint: a frame's callbacks run before that paint, so
    // the timer after one. Building the scene (the cases, their booklets, the procedural textures)
    // holds the main thread for a moment that would otherwise come before anything shows.
    sceneRaf = requestAnimationFrame(() => {
      sceneRaf = 0;
      sceneTimer = window.setTimeout(buildScene);
    });
    window.addEventListener('keydown', onKeyDown);
  });
  function buildScene() {
    sceneTimer = 0;
    scene = new GalleryScene(stage, albums, (index) => setActive(index), {
      fogColor: theme.background,
      startIndex,
      openOnReveal: linked.mode !== null && albums[startIndex]?.id === linked.album,
      // A link straight into /listen reveals the disc already on the turntable, through the same
      // insertion the disc gets when it is clicked in the open case.
      listenOnReveal: linked.mode === 'listen',
      readOnReveal: linked.mode === 'booklet',
      bookletPages: (index) => bookletPages(albums[index]),
      onPage: (first, last, count, loops) => setBookletPage({ first, last, count, loops }),
      onProgress: (loaded, total) => setLoading({ loaded, total }),
      onPointer: setPointer,
      onPlayerButton: (button) => {
        pressTwin(button);
        previews.button(button);
      },
      onReady: () => {
        setReady(true);
        // Without the fade there is no transitionend to wait for.
        if (reducedMotion) reveal();
      },
    });
    // The dev server hands the scene to scripted checks (the scripts in scripts/, see the README), and
    // shows a slow motion control for its animations.
    if (import.meta.env.DEV) {
      Object.assign(window, { scene });
      const shown = scene;
      import('./devSpeed').then(({ mountDevSpeed }) => {
        if (scene === shown) removeDevSpeed = mountDevSpeed(shown);
      });
    }
  }
  onCleanup(() => {
    cancelAnimationFrame(sceneRaf);
    clearTimeout(sceneTimer);
    removeDevSpeed?.();
    clearTimeout(captionTimer);
    cancelAnimationFrame(percentRaf);
    window.removeEventListener('keydown', onKeyDown);
    scene?.destroy();
  });

  return (
    <main class="app-shell">
      {/* One persistent ASCII gradient behind every view. The big OOR wordmark belongs only to the
          title stage between the ticket and the catalog, never behind the gallery or the player. */}
      <div class="site-background" aria-hidden="true">
        <div class="site-ascii" ref={asciiHost} />
      </div>
      <Show when={introVisible() && loaded()}>
        <section class="intro" aria-label="ONE OK ROCK 撕票开场"
          onWheel={introWheel} onPointerDown={introPointerDown} onPointerMove={introPointerMove}
          onPointerUp={introPointerUp} onPointerCancel={introPointerUp}>
          <TearTicket
            image={assetUrl('albums/detox/cover.avif')}
            imageAlt="ONE OK ROCK DETOX 专辑封面"
            stub={<div class="ticket-stub"><strong>撕开票根</strong><span>进入唱片目录</span><small>No. 284619</small></div>}
            orientation="horizontal"
            scrim
            imageRadius={8}
            onTear={finishIntro}
            width={460}
            height={250}
            stubSize={150}
            radius={16}
            holes={12}
            holeSize={6}
            notch={3}
            roughness={0}
            tearAngle={30}
            stretch={30}
            resistance={0.45}
            rotate={-3}
            tilt
            tiltMax={9}
            tiltReach={260}
            parallax={6}
            perspective={1000}
            background="#0b1024"
            color="#f8f3e6"
            border
            borderWidth={1}
            recenter
            ariaLabel="撕开票根进入唱片目录"
          >
            <div class="ticket-copy">
              <img src={assetUrl('oor-logo.png')} alt="ONE OK ROCK" draggable="false" />
              <span>撕开票根，进入唱片目录</span>
            </div>
          </TearTicket>
        </section>
      </Show>
      {/* The big ONE OK ROCK title: shown after the ticket is torn, removed by a downward gesture. */}
      <Show when={titleVisible() && loaded()}>
        <section class="title-stage" aria-label="ONE OK ROCK"
          onWheel={titleWheel} onPointerDown={titlePointerDown} onPointerMove={titlePointerMove}
          onPointerUp={titlePointerUp} onPointerCancel={titlePointerUp}>
          <div class="title-mark"><img src={assetUrl('oor-logo.png')} alt="ONE OK ROCK" draggable="false" /></div>
        </section>
      </Show>
      <div class="stage" classList={{ 'is-hidden': !revealed() || aboutOpen(), 'has-bubble': canBubble }} ref={stage} role="region" aria-label="交互式专辑画廊" {...cursor.surface} />
      <header class="masthead" classList={{ 'is-hidden': !revealed() }}>
        {/* From the player or the booklet, back to the gallery's start (a jump, see Gallery). An open
            case only closes, as with Close. Neither resets the gallery. On the row a click would do
            nothing, so there it is plain text: no link, no bubble, and the pointer reaches the row. */}
        <Show when={pointer().opened >= 0 || bookletOpen()} fallback={<span class="wordmark">唱片目录</span>}>
          <A class="wordmark" classList={{ 'has-bubble': canBubble }} href="/" {...cursor.button}
            onClick={(event) => {
              if (busy()) return event.preventDefault();
              if (listening() || bookletOpen()) return;
              event.preventDefault();
              scene?.close();
            }}>唱片目录</A>
        </Show>
      </header>
      <button class="corner-button back-button" classList={{ 'is-shown': pointer().opened >= 0 && !leaving(), 'has-bubble': canBubble }} type="button" ref={backButton} onClick={back}
        tabIndex={pointer().opened >= 0 ? 0 : -1} aria-hidden={pointer().opened < 0} {...cursor.button}>
        <span class="back-label" classList={{ 'is-switching': backSwitching() }}>{backLabel()}</span>
      </button>
      {cursor.view()}
      {/* A hairline ring that fills clockwise from the top, with the count inside: no word. The count
          is hidden from screen readers, which would announce every step; they get the progress
          bar's value instead. pathLength 100 makes the dash offset the percentage left, whatever
          the radius. */}
      <div class="preloader" classList={{ 'is-done': loaded() }} aria-hidden={loaded()} onTransitionEnd={onPreloaderFaded}>
        <div class="preloader-ring" role="progressbar" aria-label="正在加载专辑" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress())}>
          <svg class="preloader-dial" viewBox="0 0 100 100" aria-hidden="true">
            <circle class="preloader-rail" cx="50" cy="50" r="49" />
            <circle class="preloader-arc" cx="50" cy="50" r="49" pathLength="100" style={{ 'stroke-dashoffset': 100 - percent() }} />
          </svg>
          <span class="preloader-count" aria-hidden="true">{Math.round(percent())}</span>
        </div>
      </div>
      {/* Under the player: its four buttons again, with the same symbols, once the disc has landed.
          They press the player's own buttons (so those move too), and keyboard focus on one lights
          its symbol on the player. */}
      <div class="transport" classList={{ 'is-shown': seated(), 'has-bubble': canBubble }} style={{ top: transportTop() === null ? undefined : `${transportTop()}px` }}
        role="group" aria-label="播放器" inert={seated() ? undefined : true} {...cursor.surface}>
        <div class="transport-buttons" data-bubble-group>
          <For each={PLAYER_BUTTONS}>{(kind) => (
            <button class="transport-button" classList={{ 'is-pressed': pressed() === kind, 'has-bubble': canBubble }} type="button" ref={(element) => { if (kind === 'play') playButton = element; }}
              aria-label={BUTTON_NAMES[kind]} disabled={!previews.playable()} onClick={() => scene?.pressButton(kind)} {...lightOnFocus(kind)} {...cursor.button}>
              <svg viewBox="-1.5 -1.5 3 3" aria-hidden="true">{playerIcon(kind)}</svg>
            </button>
          )}</For>
        </div>
        {/* Phones only (CSS): the current track under the buttons, since the player's screen is too
            small to read there. Its line stays while stopped, so nothing moves when a track starts. */}
        <p class="transport-track" classList={{ 'is-switching': trackSwitching() }} aria-hidden="true">
          <Show when={trackShown() >= 0}>
            <span class="transport-track-number">{String(trackShown() + 1).padStart(2, '0')}</span>
            <span class="transport-track-title">{selected().tracks?.[trackShown()]?.title}</span>
          </Show>
        </p>
        <Show when={previews.failed()}><p class="transport-note" role="status">歌曲试听加载失败，请稍后重试。</p></Show>
      </div>
      {/* The caption, with controls level with it either side. On the row it opens the album in front
          (Tab reaches it between the arrows); in the other views it only names it, Booklet and Listen
          doing the rest. Either side: the arrows while the row is browsed (and to turn the booklet's
          pages while it is out), Booklet and Listen while a case is open, Apple and Spotify (left) and
          Buy the CD (right) once the disc has landed in the player (with the transport row). Each
          pair fades out before the next fades in. */}
      <footer class="bottom-bar" classList={{ 'is-hidden': !revealed(), 'is-leaving': leaving() || aboutOpen() }}>
        <button class="case-action is-left" classList={{ 'is-shown': caseActions(), 'has-bubble': canBubble }} type="button" ref={bookletButton}
          inert={caseActions() ? undefined : true} onClick={() => { if (!busy()) scene?.openBooklet(); }} {...cursor.button}>内页</button>
        {/* Apple first: the previews are theirs. */}
        <span class="store-links is-left">
          <Show when={selected().appleMusic}>
            <a class="case-action store-link" classList={{ 'is-shown': seated(), 'has-bubble': canBubble }} href={appleLink()} target="_blank" rel="noopener"
              inert={seated() ? undefined : true} {...cursor.button}>Apple</a>
          </Show>
          <Show when={selected().spotify}>
            <a class="case-action store-link" classList={{ 'is-shown': seated(), 'has-bubble': canBubble }} href={spotifyLink()} target="_blank" rel="noopener"
              inert={seated() ? undefined : true} {...cursor.button}>Spotify</a>
          </Show>
        </span>
        <button class="album-arrow is-prev" ref={prevArrow} classList={{ 'is-shown': browsing() || pageArrows(), 'has-bubble': canBubble }} type="button"
          aria-label={bookletOpen() ? '上一页' : '上一张专辑'} disabled={bookletOpen() ? bookletPage().first <= 0 : active() === 0}
          inert={browsing() || pageArrows() ? undefined : true} onClick={() => (bookletOpen() ? scene?.turnPage(-1) : scene?.step(-1))} {...cursor.button}>←</button>
        <div class="album-caption" classList={{ 'is-switching': captionHidden() }} aria-live="polite">
          <button class="album-name" classList={{ 'has-bubble': canBubble }} type="button" ref={captionButton} disabled={pointer().opened >= 0}
            aria-label={pointer().opened < 0 ? `打开 ${selected().artist} 的《${selected().title}》（${selected().year}）` : undefined}
            onClick={() => { if (!busy()) scene?.open(); }} {...cursor.button}>
            <span class="eyebrow">{selected().artist}<span class="eyebrow-separator">/</span>{selected().year}</span>
            <span class="album-title">{selected().title}</span>
          </button>
        </div>
        <button class="album-arrow is-next" ref={nextArrow} classList={{ 'is-shown': browsing() || pageArrows(), 'has-bubble': canBubble }} type="button"
          aria-label={bookletOpen() ? '下一页' : '下一张专辑'} disabled={bookletOpen() ? !pagesAhead() : active() === albums.length - 1}
          inert={browsing() || pageArrows() ? undefined : true} onClick={() => (bookletOpen() ? scene?.turnPage(1) : scene?.step(1))} {...cursor.button}>→</button>
        <a class="case-action store-link is-right" classList={{ 'is-shown': seated(), 'has-bubble': canBubble }} href={buyLink()} target="_blank" rel="noopener"
          inert={seated() ? undefined : true} {...cursor.button}>购买 CD</a>
      </footer>
      {/* With the booklet out on the left, the album's introduction takes the right half. */}
      <Show when={bookletOpen()}>
        <aside class="booklet-info" classList={{ 'is-hidden': bookletPage().first > 0 }} aria-label="专辑介绍">
          <span class="booklet-info-kicker">专辑介绍</span>
          <span class="booklet-info-year">{selected().year}</span>
          <h2 class="booklet-info-title">{selected().title}</h2>
          <span class="booklet-info-rule" />
          <div class="booklet-info-meta">
            <span>{kindLabel(selected().kind)}</span>
            <span>{selected().tracks?.length ?? 0} 首曲目</span>
            <span>{albumDuration(selected())}</span>
          </div>
          <p class="booklet-info-desc">{albumNotes[selected().id] ?? `${selected().title} 是 ${selected().artist} 于 ${selected().year} 年发行的${kindLabel(selected().kind)}。`}</p>
          <div class="booklet-info-tracks">
            <span class="booklet-info-label">代表曲目</span>
            <ol>
              {(selected().tracks ?? []).slice(0, 3).map((track, index) => (
                <li><span>{String(index + 1).padStart(2, '0')}</span>{track.title}</li>
              ))}
            </ol>
          </div>
          <div class="booklet-info-foot">其中 {selected().tracks?.filter((track) => track.apple).length ?? 0} 首可试听 · 内页收录完整曲目与图片</div>
        </aside>
      </Show>
      {/* LeafThrough has no DOM of its own in the scene, so the pages shown are announced here. */}
      <p class="sr-only" aria-live="polite">{pageArrows() ? `内页第 ${pageRange()} 页，共 ${bookletPage().count} 页` : ''}</p>
      {/* Like / collect the album while it plays. The pill floats above the in-scene turntable,
          out of the way of the page's own controls; its state is remembered between visits. */}
      <div class="vinyl-like" classList={{ 'is-shown': seated() }} aria-hidden={!seated()}>
        <PulseHeart
          count={likeCount()}
          liked={liked()}
          onChange={onLikeChange}
          icon="heart"
          idleOutline
          size={40}
          corner={32}
          likedColor="#ff4d6d"
          idleColor="#8b8b93"
          pillColor="rgba(12,16,36,.82)"
          textColor="#f5f5f5"
          duration={560}
          dotSize={0.3}
          overshoot={1.7}
          beat={3}
          rollDuration={350}
          label="喜欢 ONE OK ROCK"
        />
      </div>
    </main>
  );
}

// The gallery's route: #/, #/<album>, or #/<album>/open, /listen or /booklet, and #/about (the same
// route, so the gallery stays as it is under the about page). The gallery writes it
// as it changes. Browsing the row replaces the history entry, so it doesn't fill the browser's
// history; each view (the open case, then the player or the booklet) adds one, and leaving a view
// in the page (Back, Escape, Close) goes back to the entry it came from. Every other change of the
// hash (the wordmark, the browser's Back and Forward, a link pasted into the tab) is a jump, which
// App plays as one move rather than as the steps in between.
function Gallery(props: { collection: Collection }) {
  const location = useLocation();
  const navigate = useNavigate();
  const params = useParams<{ album?: string; mode?: string }>();
  const link = untrack(() => galleryLink(params, location.pathname));
  // The route the gallery shows. While `returning`, it is going back to it through the history, and
  // a change written meanwhile waits in `queued`.
  let known = location.pathname;
  let returning = false;
  let queued: string | null = null;
  // The tab's history index this page started at (the router stamps each entry's index on its
  // state as `_depth`). Entries beyond it were pushed by this page, so Close can step back over
  // them; on the start entry (a link straight into a view, or a reload there) it replaces instead.
  // Before, the reveal's two writes in one tick were merged by the router into a replace of the
  // start entry carrying a parent, and stepping back from it left the site.
  const entryDepth = () => (window.history.state?._depth as number | undefined) ?? window.history.length - 1;
  const startDepth = entryDepth();
  // How deep a view is: 0 for the row, 1 for the open case or the about page, 2 for the player or
  // the booklet.
  const depth = (path: string) => {
    if (path === aboutPath) return 1;
    const mode = path.split('/')[2];
    return !mode ? 0 : mode === 'open' ? 1 : 2;
  };
  const [jump, setJump] = createSignal<GalleryLink | null>(null, { equals: false });

  // The tab names the album while the route is one of its views (open case, player, booklet); on
  // the row and the about page it is the page's own name. From the route, which the browser's Back
  // changes before the scene follows, so the tab never lags a view it has left.
  createEffect(() => {
    const [, id, mode] = location.pathname.split('/');
    const album = mode ? props.collection.albums.find((item) => item.id === id) : undefined;
    document.title = album ? `${album.title} · ONE OK ROCK · 唱片目录` : 'ONE OK ROCK · 唱片目录';
  });

  function write(path: string) {
    if (returning) {
      queued = path;
      return;
    }
    if (path === known) return;
    const from = known;
    known = path;
    if (depth(path) < depth(from) && entryDepth() > startDepth && window.history.state?.parent === path) {
      returning = true;
      navigate(-1);
    } else if (depth(path) > depth(from)) {
      navigate(path, { scroll: false, state: { parent: from } });
    } else {
      navigate(path, { replace: true, scroll: false, state: { parent: window.history.state?.parent } });
    }
  }

  createEffect(on(() => location.pathname, (path) => {
    if (path !== known) {
      known = path;
      returning = false;
      queued = null;
      setJump(galleryLink(params, path));
    } else if (returning) {
      returning = false;
      const next = queued;
      queued = null;
      if (next) write(next);
    }
  }, { defer: true }));

  return <App collection={props.collection} link={link} jump={jump} onPath={write} />;
}

// The page is the collection's gallery, or why it couldn't load. An unknown album, or any other
// hash, goes to the gallery's start.
function Root() {
  const [view, setView] = createSignal<{ collection?: Collection; error?: string } | null>(null);
  moveQueryToHash();
  loadCollection().then(
    (collection) => {
      applyTheme(collection.theme, 'ONE OK ROCK · 唱片目录');
      setView({ collection });
    },
    (error: Error) => setView({ error: error.message }),
  );
  return (
    <Switch>
      <Match when={view()?.collection} keyed>{(collection) => (
        <HashRouter>
          <Route path={[aboutPath, '/:album?/:mode?']} matchFilters={{ album: collection.albums.map((album) => album.id), mode: galleryModes }} component={() => <Gallery collection={collection} />} />
          <Route path="*" component={() => <Navigate href="/" />} />
        </HashRouter>
      )}</Match>
      <Match when={view()?.error} keyed>{(error) => <p class="load-error">{error}</p>}</Match>
    </Switch>
  );
}

const dispose = render(() => <Root />, document.getElementById('root')!);
if (import.meta.hot) import.meta.hot.dispose(dispose);
