'use client';

import { useEffect, useRef } from 'react';

/**
 * The page background: faint chalkboard plays drawing themselves one at a time, picked at random:
 * offensive plays (routes from the O's) and defensive ones (rushes, blitzes, zone drops and man
 * coverage from the X's), every line starting at its player's edge as a coach draws it, each at a new angle and drifting slowly in its own
 * direction. Purely decorative: it ignores taps, pauses while the tab is
 * hidden, and shows one still play when the device asks for reduced motion.
 * Cards are slightly see-through (globals.css), so it shows faintly behind them.
 *
 * Kept cheap to draw, since it's behind every page: no SVG filters (Safari draws them
 * without the GPU), and the drift and fade move the whole layer, which the browser
 * can slide and fade without redrawing it.
 */

const NS = 'http://www.w3.org/2000/svg';
const CYCLE_MS = 11000;

// One formation on a 1000-wide board, line of scrimmage at y=120
const OFFENSE = [...[440, 470, 500, 530, 560].map((x) => [x, 128]), [500, 158], [500, 190], [150, 128], [850, 128], [250, 134], [720, 134]];
const DEFENSE = [[440, 104], [500, 104], [560, 104], [380, 80], [620, 80], [500, 70], [160, 92], [840, 92], [300, 40], [700, 40], [500, 22]];
/**
 * A play: arrows (routes, rushes, blitzes), plain lines (a drop to a zone, man coverage to a
 * receiver) and zones (dashed ellipses: cx, cy, rx, ry), each line starting at its player's center
 */
interface Play {
  arrows: string[];
  lines?: string[];
  zones?: Array<[number, number, number, number]>;
}
const OFFENSE_PLAYS: string[][] = [
  // Four verticals
  ['M150 128 L150 20', 'M850 128 L850 20', 'M250 134 L270 70 L270 18', 'M720 134 L700 70 L700 18', 'M500 190 C560 190 600 175 640 150'],
  // Slant-flat
  ['M150 128 L150 98 L240 40', 'M850 128 L850 98 L760 40', 'M250 134 L210 150 L120 150', 'M720 134 L760 150 L880 150', 'M500 190 L500 170 L540 110 L560 60'],
  // Mesh
  ['M150 128 L180 92 L620 92', 'M850 128 L820 100 L380 100', 'M250 134 L250 40 L170 20', 'M720 134 L720 40 L820 20', 'M500 190 C460 190 420 180 380 160'],
  // Post-wheel
  ['M150 128 L150 70 L330 14', 'M850 128 L850 70 L670 14', 'M250 134 L320 140 L340 60 L320 16', 'M720 134 L690 90 L760 60', 'M500 190 L620 190 C680 190 700 150 700 100'],
];
// The front three rush through the gaps between the linemen
const RUSH = ['M440 104 L462 150', 'M500 104 L485 150', 'M560 104 L538 150'];
const DEFENSE_PLAYS: Play[] = [
  // Cover 3: corners and the free safety take deep thirds, the rest drop underneath
  {
    arrows: RUSH,
    lines: ['M160 92 L150 2', 'M840 92 L850 2', 'M500 22 L500 2', 'M300 40 L250 66', 'M700 40 L750 66', 'M380 80 L388 60', 'M620 80 L612 60', 'M500 70 L500 56'],
    zones: [[165, -12, 95, 18], [835, -12, 95, 18], [500, -12, 110, 18], [240, 74, 40, 13], [760, 74, 40, 13], [390, 50, 38, 12], [610, 50, 38, 12], [500, 46, 30, 11]],
  },
  // Cover 1 with a blitz: man on every receiver, the free safety deep, two linebackers come
  {
    arrows: [...RUSH, 'M380 80 L455 160', 'M500 70 L515 150'],
    lines: ['M160 92 L152 116', 'M840 92 L848 116', 'M300 40 L256 122', 'M700 40 L716 122', 'M620 80 C600 150 560 190 512 190', 'M500 22 L500 2'],
    zones: [[500, -12, 120, 18]],
  },
  // Zone blitz: both outside linebackers rush, a lineman drops, three deep and three under
  {
    arrows: ['M380 80 L430 165', 'M620 80 L570 165', 'M500 104 L485 150', 'M560 104 L538 150'],
    lines: ['M440 104 L400 72', 'M500 70 L540 52', 'M160 92 L150 2', 'M840 92 L850 2', 'M500 22 L500 2', 'M300 40 L232 76', 'M700 40 L768 76'],
    zones: [[395, 64, 40, 13], [548, 45, 38, 12], [165, -12, 95, 18], [835, -12, 95, 18], [500, -12, 110, 18], [222, 82, 40, 13], [778, 82, 40, 13]],
  },
];
const PLAYS: Play[] = [...OFFENSE_PLAYS.map((arrows) => ({ arrows })), ...DEFENSE_PLAYS];
// Line-of-scrimmage angles and pan headings (degrees), cycled separately
const ANGLES = [-24, 14, -8, 26, -16, 6];
const HEADINGS = [200, 25, 290, 115, 340, 160];

const O_RADIUS = 7;
/** How far a route starts from its player's center: the O's edge plus a little gap, as drawn by hand */
const ROUTE_START = O_RADIUS + 3;

/**
 * A route that starts at the edge of its O rather than its center: the first point moved toward
 * where the route heads (the next point, or a curve's first control point)
 */
function fromEdge(d: string): string {
  const m = d.match(/^M\s*(-?[\d.]+)\s+(-?[\d.]+)\s*([LC])\s*(-?[\d.]+)\s+(-?[\d.]+)/);
  if (!m) return d;
  const [x, y, tx, ty] = [m[1], m[2], m[4], m[5]].map(Number);
  const len = Math.hypot(tx - x, ty - y);
  if (len <= ROUTE_START) return d;
  const sx = x + ((tx - x) / len) * ROUTE_START;
  const sy = y + ((ty - y) / len) * ROUTE_START;
  return `M${sx.toFixed(1)} ${sy.toFixed(1)} ${m[3]}${d.slice(d.indexOf(m[3]) + 1)}`;
}

const mark = {
  o: (x: number, y: number) => `<circle cx="${x}" cy="${y}" r="${O_RADIUS}"/>`,
  x: (x: number, y: number) => `<path d="M${x - 6} ${y - 6} L${x + 6} ${y + 6} M${x + 6} ${y - 6} L${x - 6} ${y + 6}"/>`,
};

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
      let k = Math.floor(Math.random() * PLAYS.length);
      if (k === last) k = (k + 1 + Math.floor(Math.random() * (PLAYS.length - 1))) % PLAYS.length;
      last = k;
      return PLAYS[k];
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

      const marks = document.createElementNS(NS, 'g');
      marks.innerHTML =
        OFFENSE.map(([x, y]) => mark.o(x, y)).join('') +
        DEFENSE.map(([x, y]) => mark.x(x, y)).join('') +
        '<path d="M-400 120 L1400 120" stroke-dasharray="3 10"/>';
      board.replaceChildren(marks);
      const chosen = pick();
      const line = (d: string, arrow: boolean) => {
        const p = document.createElementNS(NS, 'path');
        p.setAttribute('d', fromEdge(d));
        if (arrow) p.setAttribute('marker-end', 'url(#chalk-arrow)');
        board.appendChild(p);
        return p;
      };
      const routes = [...chosen.arrows.map((d) => line(d, true)), ...(chosen.lines ?? []).map((d) => line(d, false))];
      const zones = (chosen.zones ?? []).map(([cx, cy, rx, ry]) => {
        const e = document.createElementNS(NS, 'ellipse');
        Object.entries({ cx, cy, rx, ry }).forEach(([k, v]) => e.setAttribute(k, String(v)));
        e.setAttribute('stroke-dasharray', '4 7');
        board.appendChild(e);
        return e;
      });
      if (still) return;

      // Marks fade in one by one, then each route draws itself
      [...marks.children].forEach((el, k) => {
        const s = (el as SVGElement).style;
        s.opacity = '0';
        s.transition = 'opacity .4s ease';
        timers.push(window.setTimeout(() => (s.opacity = '1'), 70 * k));
      });
      routes.forEach((p, k) => {
        const len = p.getTotalLength();
        p.style.strokeDasharray = `${len}`;
        p.style.strokeDashoffset = `${len}`;
        p.style.transition = `stroke-dashoffset 1.4s ease-in-out ${1.6 + k * (routes.length > 8 ? 0.35 : 0.7)}s`;
      });
      // Zones appear once their drops are drawn
      const zonesAt = 1.6 + routes.length * (routes.length > 8 ? 0.35 : 0.7);
      zones.forEach((e, k) => {
        e.style.opacity = '0';
        e.style.transition = `opacity .8s ease ${zonesAt + k * 0.15}s`;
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
          routes.forEach((p) => (p.style.strokeDashoffset = '0'));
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
