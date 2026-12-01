'use client';

import { useEffect, useRef } from 'react';
import { O_RADIUS, PLAYS, resolve, type LineKind, type ResolvedPlay } from '@/lib/chalkPlays';

/**
 * The page background: faint chalkboard plays drawing themselves one at a time, picked at random
 * from lib/chalkPlays.ts (passes, runs, option, screens, play action, trick plays and defenses), each
 * at a new angle and drifting slowly in its own direction. As a coach draws one: the players appear,
 * then pre-snap motion, the blocks, the routes and runs (or the rushes), and the zones last. Purely
 * decorative: it ignores taps, pauses while the tab is hidden, and shows one still play when the
 * device asks for reduced motion. Cards are slightly see-through (globals.css), so it shows faintly
 * behind them.
 *
 * Kept cheap to draw, since it's behind every page: no SVG filters (Safari draws them
 * without the GPU), and the drift and fade move the whole layer, which the browser
 * can slide and fade without redrawing it.
 */

const NS = 'http://www.w3.org/2000/svg';
const CYCLE_MS = 11000;
/** How lines are drawn: their end mark and dash */
const STYLE: Record<LineKind, { end: 'arrow' | 'block' | null; dash?: string }> = {
  route: { end: 'arrow' },
  run: { end: 'arrow' },
  qb: { end: 'arrow' },
  rush: { end: 'arrow' },
  block: { end: 'block' },
  motion: { end: null, dash: '3 7' },
  fake: { end: 'arrow', dash: '5 6' },
  pitch: { end: 'arrow', dash: '5 6' },
  drop: { end: null },
  man: { end: null },
};
/** Drawing order: motion before the snap, then blocks, then the play itself, then coverage */
const ORDER: LineKind[] = ['motion', 'block', 'qb', 'fake', 'run', 'pitch', 'route', 'rush', 'drop', 'man'];
// Line-of-scrimmage angles and pan headings (degrees), cycled separately
const ANGLES = [-24, 14, -8, 26, -16, 6];
const HEADINGS = [200, 25, 290, 115, 340, 160];
const PLAYED = PLAYS.map(resolve);

const markSvg = (play: ResolvedPlay) =>
  Object.entries(play.offense)
    .map(([k, [x, y]]) =>
      // The center as a square, the way plays are drawn
      k === 'C' ? `<rect x="${x - 6}" y="${y - 6}" width="12" height="12"/>` : `<circle cx="${x}" cy="${y}" r="${O_RADIUS}"/>`
    )
    .join('') +
  Object.values(play.defense)
    .map(([x, y]) => `<path d="M${x - 6} ${y - 6} L${x + 6} ${y + 6} M${x + 6} ${y - 6} L${x - 6} ${y + 6}"/>`)
    .join('') +
  '<path d="M-400 120 L1400 120" stroke-dasharray="3 10"/>';

export default function Chalkboard() {
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const pan = svg.parentElement!;
    const layer = pan.parentElement!;
    const board = svg.querySelector<SVGGElement>('.chalk-board')!;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timers: number[] = [];
    let play = 0;
    let last = -1;
    /** A play at random, never the same one twice running */
    const pick = () => {
      let k = Math.floor(Math.random() * PLAYED.length);
      if (k === last) k = (k + 1 + Math.floor(Math.random() * (PLAYED.length - 1))) % PLAYED.length;
      last = k;
      return PLAYED[k];
    };

    const draw = () => {
      // The layer's own size: the screen with the browser's toolbars hidden, so it doesn't
      // stretch (and the plays shift) as a phone's address bar slides away while scrolling
      const w = layer.clientWidth;
      const h = layer.clientHeight;
      // The drift moves the whole layer (so the browser slides it rather than redrawing
      // it every frame); it overhangs the screen by the drift distance on every side
      const dist = Math.hypot(w, h) * 0.05;
      const m = Math.ceil(dist) + 2;
      pan.style.inset = `${-m}px`;
      svg.setAttribute('viewBox', `${-m} ${-m} ${w + 2 * m} ${h + 2 * m}`);
      const n = play++;
      const angle = ANGLES[n % ANGLES.length];
      // Big enough to span the screen; on phones small enough to see the whole formation
      const scale = w < 640 ? w / 640 : Math.max(w, h) / 820;
      const cx = w * (0.42 + (0.16 * ((n * 37) % 10)) / 10);
      const cy = h * (0.38 + (0.24 * ((n * 53) % 10)) / 10);
      board.setAttribute('transform', `translate(${cx} ${cy}) rotate(${angle}) scale(${scale}) translate(-500 -110)`);
      pan.style.transition = 'none';
      pan.style.opacity = '1';

      const chosen = pick();
      const marks = document.createElementNS(NS, 'g');
      marks.innerHTML = markSvg(chosen);
      board.replaceChildren(marks);
      const lines = [...chosen.lines]
        .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))
        .map((ln) => {
          const p = document.createElementNS(NS, 'path');
          p.setAttribute('d', ln.d);
          const { end, dash } = STYLE[ln.kind];
          if (end) p.setAttribute('marker-end', `url(#chalk-${end})`);
          if (dash) p.setAttribute('stroke-dasharray', dash);
          board.appendChild(p);
          return { p, dash };
        });
      const zones = chosen.zones.map(([zx, zy, rx, ry]) => {
        const e = document.createElementNS(NS, 'ellipse');
        Object.entries({ cx: zx, cy: zy, rx, ry }).forEach(([k, v]) => e.setAttribute(k, String(v)));
        e.setAttribute('stroke-dasharray', '4 7');
        board.appendChild(e);
        return e;
      });
      if (still) return;

      // Players appear one by one, then each line draws itself in order (all of them within
      // about six seconds), then the zones
      [...marks.children].forEach((el, k) => {
        const s = (el as SVGElement).style;
        s.opacity = '0';
        s.transition = 'opacity .4s ease';
        timers.push(window.setTimeout(() => (s.opacity = '1'), 55 * k));
      });
      const gap = Math.min(0.7, 5.2 / Math.max(lines.length, 1));
      lines.forEach(({ p, dash }, k) => {
        const delay = 1.4 + k * gap;
        if (dash) {
          // Dashed lines can't draw by their dash offset: they fade in instead
          p.style.opacity = '0';
          p.style.transition = `opacity .8s ease ${delay}s`;
        } else {
          const len = p.getTotalLength();
          p.style.strokeDasharray = `${len}`;
          p.style.strokeDashoffset = `${len}`;
          p.style.transition = `stroke-dashoffset 1.2s ease-in-out ${delay}s`;
        }
      });
      const zonesAt = 1.4 + lines.length * gap;
      zones.forEach((e, k) => {
        e.style.opacity = '0';
        e.style.transition = `opacity .8s ease ${zonesAt + k * 0.12}s`;
      });
      // A slow drift in its own direction, unrelated to the play's angle
      const heading = (HEADINGS[n % HEADINGS.length] * Math.PI) / 180;
      const dx = Math.cos(heading) * dist;
      const dy = Math.sin(heading) * dist;
      pan.style.transition = 'none';
      pan.style.transform = `translate(${-dx}px, ${-dy}px)`;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          pan.style.transition = `transform ${CYCLE_MS}ms linear, opacity 1.6s ease`;
          pan.style.transform = `translate(${dx}px, ${dy}px)`;
          lines.forEach(({ p, dash }) => (dash ? (p.style.opacity = '1') : (p.style.strokeDashoffset = '0')));
          zones.forEach((e) => (e.style.opacity = '1'));
        })
      );
      timers.push(
        window.setTimeout(() => (pan.style.opacity = '0'), CYCLE_MS - 1700),
        window.setTimeout(draw, CYCLE_MS)
      );
    };

    const stop = () => timers.splice(0).forEach((t) => window.clearTimeout(t));
    // Pause while the tab is hidden; start a fresh play when it's back
    const onVisibility = () => {
      stop();
      if (!document.hidden) draw();
    };
    draw();
    if (!still) document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return (
    <div className="chalkboard pointer-events-none fixed inset-x-0 top-0 z-0 h-lvh overflow-hidden" aria-hidden>
      <div className="absolute inset-0 will-change-transform">
        <svg ref={svgRef} className="h-full w-full">
          <defs>
            <marker id="chalk-arrow" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M0 0 L10 5 L0 10" fill="none" stroke="currentColor" strokeWidth={2} />
            </marker>
            {/* A block: a short bar across the line's end */}
            <marker id="chalk-block" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto">
              <path d="M5 0 L5 10" fill="none" stroke="currentColor" strokeWidth={2.5} />
            </marker>
          </defs>
          <g
            className="chalk-board"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    </div>
  );
}
