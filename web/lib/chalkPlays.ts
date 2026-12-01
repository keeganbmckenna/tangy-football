/**
 * The chalkboard's plays (components/ui/Chalkboard.tsx): real football concepts drawn the way coaches
 * draw them. Offense as O's below the line of scrimmage (the center a square), defense as X's above,
 * on a 1000-wide board with the line at y = 120 (about 10 units a yard upfield, 19 across).
 *
 * A play is either offensive (lines from the O's: routes, runs, blocks, motion, fakes, pitches) or
 * defensive (lines from the X's: rushes and blitzes, drops into zones, man coverage). Formations are
 * fixed sets of positions; the defense lines up against the formation it faces (corners just inside the
 * outside receivers, the nickel just inside a slot). Line paths are relative to their player (SVG l and c);
 * resolve() turns them absolute and starts each at its player's edge, as a hand would draw it.
 *
 * Drawing conventions (GoRout and coaching playbooks): solid arrow for a route, a run or a rush;
 * a line ending in a short bar for a block; dashed for motion (no arrow), a fake or a pitch
 * (arrow); a plain line to a dashed zone for a drop; a plain line to the receiver for man coverage.
 *
 * Every play is checked in lib/__tests__/chalkPlays.test.ts: 11 a side, 7 offensive players on the
 * line, no two players on top of each other, no line running through a player.
 */

export type LineKind = 'route' | 'run' | 'block' | 'motion' | 'fake' | 'pitch' | 'qb' | 'rush' | 'drop' | 'man';

export interface PlayLine {
  /** A player's key, or a point (a line that starts where another ended: a jet sweep after motion) */
  from: string | [number, number];
  /** Relative path (l dx dy, c dx1 dy1 dx2 dy2 dx dy), unless `to` */
  d?: string;
  /** Man coverage: the receiver's key */
  to?: string;
  kind: LineKind;
}

export interface Play {
  name: string;
  side: 'offense' | 'defense';
  formation: keyof typeof FORMATIONS;
  front: keyof typeof FRONTS;
  lines: PlayLine[];
  /** Zones: cx, cy, rx, ry */
  zones?: Array<[number, number, number, number]>;
}

export type Point = [number, number];
export const LOS = 120;
const LINE_Y = 128;
const OFF_Y = 134;
export const O_RADIUS = 7;
/** Where a line starts from its player's center: the mark's edge plus a little gap */
export const LINE_START = O_RADIUS + 3;

const OL: Record<string, Point> = { LT: [440, LINE_Y], LG: [470, LINE_Y], C: [500, LINE_Y], RG: [530, LINE_Y], RT: [560, LINE_Y] };
export const LINEMEN = Object.keys(OL);

/** Offensive formations: 11 each, 7 on the line (the five linemen and two ends) */
export const FORMATIONS = {
  // Shotgun, two receivers each side, the back behind the quarterback (pistol)
  pistol2x2: { ...OL, QB: [500, 158], RB: [500, 190], X: [150, LINE_Y], H: [250, OFF_Y], Y: [750, OFF_Y], Z: [850, LINE_Y] },
  // Shotgun, three receivers right, the back beside the quarterback
  gunTrips: { ...OL, QB: [500, 160], RB: [535, 162], X: [150, LINE_Y], H: [700, OFF_Y], Y: [780, OFF_Y], Z: [860, LINE_Y] },
  // Under center: fullback and tailback stacked, a tight end, two receivers
  iForm: { ...OL, QB: [500, 144], FB: [500, 168], RB: [500, 198], TE: [590, LINE_Y], X: [150, LINE_Y], Z: [830, OFF_Y] },
  // Under center, one back, a tight end, three receivers
  singleback: { ...OL, QB: [500, 144], RB: [500, 185], TE: [590, LINE_Y], X: [150, LINE_Y], H: [260, OFF_Y], Z: [830, OFF_Y] },
  // Shotgun, no backs, five receivers
  empty: { ...OL, QB: [500, 160], X: [150, LINE_Y], H: [240, OFF_Y], F: [320, OFF_Y], Y: [760, OFF_Y], Z: [850, LINE_Y] },
  // Shotgun, three receivers bunched right
  bunch: { ...OL, QB: [500, 160], RB: [465, 162], X: [150, LINE_Y], Z: [740, LINE_Y], Y: [765, 144], H: [715, 144] },
  // Pistol with a tight end
  pistolTE: { ...OL, QB: [500, 158], RB: [500, 190], TE: [590, LINE_Y], X: [150, LINE_Y], H: [250, OFF_Y], Z: [830, OFF_Y] },
} satisfies Record<string, Record<string, Point>>;

const BACKS = new Set(['QB', 'RB', 'FB']);
/** Receivers: everyone but the linemen and backs */
const receivers = (f: Record<string, Point>) => Object.entries(f).filter(([k]) => !LINEMEN.includes(k) && !BACKS.has(k) && k !== 'TE');

/**
 * The defensive backs against a formation: corners over the outside receivers, safeties deep and
 * (nickel) a fifth back over a slot on the side with more receivers
 */
function secondary(f: Record<string, Point>, nickel: boolean): Record<string, Point> {
  const wr = receivers(f).sort((a, b) => a[1][0] - b[1][0]);
  // Inside leverage: a little inside the receiver, as corners usually line up
  const lev = (x: number) => x + (x < 500 ? 16 : -16);
  const out: Record<string, Point> = {
    CB_L: [lev(wr[0][1][0]), 92],
    CB_R: [lev(wr[wr.length - 1][1][0]), 92],
    S_L: [330, 35],
    S_R: [670, 35],
  };
  if (nickel) {
    const slots = wr.slice(1, -1);
    const left = slots.filter(([, p]) => p[0] < 500);
    const right = slots.filter(([, p]) => p[0] >= 500);
    const side = left.length > right.length ? left[left.length - 1] : right[0];
    out.N = side ? [lev(side[1][0]), 98] : [640, 92];
  }
  return out;
}

/** Defensive fronts: the box (linemen and linebackers) and the secondary for a formation */
export const FRONTS = {
  // Four down linemen, two linebackers, five backs
  nickel: (f: Record<string, Point>) => ({
    DE_L: [420, 104], DT_L: [482, 104], DT_R: [518, 104], DE_R: [580, 104], LB_L: [462, 72], LB_R: [538, 72], ...secondary(f, true),
  }),
  // Four down linemen, three linebackers (the strong side one toward the tight end), four backs
  base43: (f: Record<string, Point>) => ({
    DE_L: [420, 104], DT_L: [482, 104], DT_R: [518, 104], DE_R: [580, 104], WLB: [440, 70], MLB: [500, 64], SLB: [598, 72], ...secondary(f, false),
  }),
  // Three down linemen, four linebackers (two on the edges), four backs
  odd34: (f: Record<string, Point>) => ({
    DE_L: [452, 104], NT: [500, 104], DE_R: [548, 104], OLB_L: [400, 100], OLB_R: [600, 100], ILB_L: [470, 68], ILB_R: [530, 68], ...secondary(f, false),
  }),
  // Nickel with both linebackers walked up in the A gaps, over the center
  mug: (f: Record<string, Point>) => ({
    DE_L: [412, 104], DT_L: [450, 104], DT_R: [550, 104], DE_R: [588, 104], LB_L: [485, 106], LB_R: [515, 106], ...secondary(f, true),
  }),
} satisfies Record<string, (f: Record<string, Point>) => Record<string, Point>>;

const L = (from: PlayLine['from'], d: string, kind: LineKind = 'route'): PlayLine => ({ from, d, kind });
const man = (from: string, to: string): PlayLine => ({ from, to, kind: 'man' });
const each = (keys: string[], d: string, kind: LineKind = 'block') => keys.map((k) => L(k, d, kind));

/** Pass protection from the shotgun: each lineman sets back and out */
const pro = (): PlayLine[] => [L('LT', 'l-10 18', 'block'), L('LG', 'l-5 20', 'block'), L('C', 'l0 18', 'block'), L('RG', 'l5 20', 'block'), L('RT', 'l10 18', 'block')];
/** Pass protection under center (the center sets to the side of the quarterback) */
const proUC = (): PlayLine[] => [L('LT', 'l-10 18', 'block'), L('LG', 'l-8 20', 'block'), L('C', 'l14 14', 'block'), L('RG', 'l8 20', 'block'), L('RT', 'l10 18', 'block')];
/** Zone blocking: every lineman steps the same way */
const zone = (dir: 1 | -1, keys = LINEMEN) => each(keys, `l${16 * dir} -18`);
/** A four-man rush, edge rushers outside the tackles, tackles through the guard-center gaps */
const rush4 = (te = false): PlayLine[] => [
  L('DE_L', 'l-8 30 l40 26', 'rush'), L('DT_L', 'l3 36', 'rush'), L('DT_R', 'l-3 36', 'rush'),
  // Against a tight end the right end loops outside him
  L('DE_R', te ? 'l30 22 l-40 34' : 'l8 30 l-40 26', 'rush'),
];

export const PLAYS: Play[] = [
  // ---------- Passes ----------
  {
    name: 'Four verticals', side: 'offense', formation: 'pistol2x2', front: 'nickel',
    lines: [...pro(), L('X', 'l0 -112'), L('Z', 'l0 -112'), L('H', 'l14 -50 l0 -66'), L('Y', 'l12 -50 l0 -66'), L('RB', 'c40 0 80 -12 110 -40')],
  },
  {
    name: 'Smash', side: 'offense', formation: 'pistol2x2', front: 'nickel',
    lines: [...pro(), L('X', 'l0 -45 l6 8'), L('Z', 'l0 -45 l-6 8'), L('H', 'l0 -55 l-55 -45'), L('Y', 'l0 -55 l55 -45'), L('RB', 'l-20 -2 l-70 -6')],
  },
  {
    name: 'Flood', side: 'offense', formation: 'gunTrips', front: 'nickel',
    lines: [...pro(), L('Z', 'l0 -115'), L('Y', 'l0 -60 l50 -22'), L('H', 'l25 -40 l80 0'), L('X', 'l0 -60 l120 0'), L('RB', 'l60 -10')],
  },
  {
    name: 'Stick', side: 'offense', formation: 'gunTrips', front: 'nickel',
    lines: [...pro(), L('Z', 'l0 -115'), L('Y', 'l0 -45 l-8 6'), L('H', 'l20 -40 l70 0'), L('X', 'l0 -45 l70 -30'), L('RB', 'l-20 18 l-90 0')],
  },
  {
    name: 'Y-cross', side: 'offense', formation: 'singleback', front: 'base43',
    lines: [...proUC(), L('QB', 'l0 30', 'qb'), L('TE', 'l0 -42 l-380 0'), L('X', 'l0 -115'), L('H', 'l0 -60 l40 -40'), L('Z', 'l0 -70 l-60 -40'), L('RB', 'l80 -10')],
  },
  {
    name: 'Mesh', side: 'offense', formation: 'pistol2x2', front: 'nickel',
    lines: [...pro(), L('H', 'l30 -48 l330 0'), L('Y', 'l-38 -42 l-322 0'), L('X', 'l0 -70 l-50 -35'), L('Z', 'l0 -70 l50 -35'), L('RB', 'c-40 0 -80 -10 -120 -35')],
  },
  {
    name: 'Levels', side: 'offense', formation: 'gunTrips', front: 'nickel',
    lines: [...pro(), L('Z', 'l0 -75 l-130 0'), L('Y', 'l0 -50 l-110 0'), L('H', 'l0 -112'), L('X', 'l0 -115'), L('RB', 'l55 -14')],
  },
  {
    name: 'Dagger', side: 'offense', formation: 'pistol2x2', front: 'nickel',
    lines: [...pro(), L('H', 'l0 -110'), L('X', 'l0 -75 l150 0'), L('Y', 'l0 -45 l-6 6'), L('Z', 'l0 -112'), L('RB', 'c30 0 70 -10 100 -40')],
  },
  {
    name: 'Slant-flat', side: 'offense', formation: 'pistol2x2', front: 'nickel',
    lines: [...pro(), L('X', 'l0 -40 l70 -40'), L('Z', 'l0 -40 l-70 -40'), L('H', 'l-22 -26 l-60 0'), L('Y', 'l22 -26 l60 0'), L('RB', 'l-30 -12', 'block')],
  },
  {
    name: 'Curl-flat', side: 'offense', formation: 'singleback', front: 'base43',
    lines: [...proUC(), L('QB', 'l0 30', 'qb'), L('X', 'l0 -70 l-6 10'), L('H', 'l-25 -40 l-55 0'), L('TE', 'l22 -44 l0 -56'), L('Z', 'l0 -70 l6 10'), L('RB', 'c40 0 70 -10 100 -35')],
  },
  {
    name: 'Bunch snag', side: 'offense', formation: 'bunch', front: 'nickel',
    lines: [...pro(), L('Z', 'l0 -40 l-10 6'), L('Y', 'l40 -30 l60 -60'), L('H', 'l10 20 l110 -10'), L('X', 'l0 -112'), L('RB', 'l-50 -14')],
  },
  {
    name: 'Empty choice', side: 'offense', formation: 'empty', front: 'nickel',
    lines: [...pro(), L('X', 'l0 -112'), L('H', 'l0 -60 l60 -30'), L('F', 'l0 -40 l20 -10'), L('Y', 'l0 -60 l-60 -30'), L('Z', 'l0 -40 l-8 6')],
  },
  // ---------- Runs ----------
  {
    name: 'Inside zone', side: 'offense', formation: 'singleback', front: 'base43',
    lines: [...zone(1), L('TE', 'l16 -18', 'block'), L('QB', 'l14 12', 'qb'), L('RB', 'l25 -30 l-8 -40', 'run'), L('X', 'l10 -22', 'block'), L('H', 'l0 -22', 'block'), L('Z', 'l-10 -22', 'block')],
  },
  {
    name: 'Power', side: 'offense', formation: 'iForm', front: 'base43',
    lines: [
      L('LT', 'l-10 -16', 'block'), ...each(['C', 'RG', 'RT', 'TE'], 'l-14 -18'), L('LG', 'l0 28 l105 0 l0 -46', 'block'),
      L('FB', 'l90 -20 l30 -25', 'block'), L('QB', 'l20 12', 'qb'), L('RB', 'l60 -30 l18 -54', 'run'), L('X', 'l10 -22', 'block'), L('Z', 'l-14 -24', 'block'),
    ],
  },
  {
    name: 'Counter', side: 'offense', formation: 'pistolTE', front: 'base43',
    lines: [
      ...each(['LT', 'LG', 'C'], 'l14 -18'), L('RT', 'l-10 -14', 'block'), L('RG', 'l0 40 l-115 0 l-15 -45', 'block'), L('TE', 'l0 44 l-175 0 l-10 -55', 'block'),
      L('QB', 'l-10 14', 'qb'), L('RB', 'l15 -8 l-60 -20 l-60 -50', 'run'), L('X', 'l10 -22', 'block'), L('H', 'l0 -22', 'block'),
    ],
  },
  {
    name: 'Toss', side: 'offense', formation: 'iForm', front: 'base43',
    lines: [
      ...zone(1), L('TE', 'l16 -16', 'block'), L('QB', 'l78 44', 'pitch'), L('RB', 'l90 -5 l60 -60 l10 -60', 'run'),
      L('FB', 'l100 -20 l50 -50', 'block'), L('X', 'l10 -22', 'block'), L('Z', 'l-30 -22', 'block'),
    ],
  },
  {
    name: 'Jet sweep', side: 'offense', formation: 'pistol2x2', front: 'nickel',
    lines: [
      L('Y', 'l-230 34', 'motion'), L([520, 168], 'l-130 0 c-60 0 -90 -30 -110 -80', 'run'), L('RB', 'l70 -30', 'fake'),
      ...zone(-1), L('X', 'l0 -22', 'block'), L('H', 'l-20 -24', 'block'),
    ],
  },
  {
    name: 'Draw', side: 'offense', formation: 'pistol2x2', front: 'nickel',
    lines: [...pro(), L('QB', 'l0 14', 'qb'), L('RB', 'l15 -5 l0 -85', 'run'), L('X', 'l0 -70'), L('Z', 'l0 -70'), L('H', 'l0 -60'), L('Y', 'l0 -60')],
  },
  {
    name: 'QB sneak', side: 'offense', formation: 'iForm', front: 'base43',
    lines: [...each(['LT', 'LG'], 'l6 -18'), L('C', 'l0 -18', 'block'), ...each(['RG', 'RT', 'TE'], 'l-6 -18'), L('QB', 'l14 -3 l0 -42', 'run'), L('FB', 'l14 -14', 'block')],
  },
  // ---------- Option ----------
  {
    name: 'Zone read', side: 'offense', formation: 'pistolTE', front: 'base43',
    lines: [
      ...zone(1, ['LG', 'C', 'RG', 'RT']), L('TE', 'l16 -18', 'block'), L('RB', 'l15 -30 l0 -62', 'run'), L('QB', 'l-80 -10 l-30 -50', 'qb'),
      L('H', 'l-20 14 l-40 -6'), L('X', 'l0 -22', 'block'), L('Z', 'l-10 -22', 'block'),
    ],
  },
  {
    name: 'Speed option', side: 'offense', formation: 'pistol2x2', front: 'nickel',
    lines: [
      ...zone(-1), L('QB', 'l-110 -10 l-50 -50', 'qb'), L('RB', 'l-150 -10 l-40 -40', 'run'), L([390, 148], 'l-32 26', 'pitch'),
      L('X', 'l0 -22', 'block'), L('H', 'l-40 -40', 'block'), L('Y', 'l0 -60'), L('Z', 'l0 -60'),
    ],
  },
  // ---------- Screens ----------
  {
    name: 'RB screen', side: 'offense', formation: 'pistol2x2', front: 'nickel',
    lines: [
      L('LT', 'l-10 18', 'block'), L('LG', 'l-5 20', 'block'), L('RT', 'l10 18', 'block'), L('C', 'l30 30 l80 0 l20 -40', 'block'), L('RG', 'l20 24 l70 0 l20 -45', 'block'),
      L('QB', 'l-15 18', 'qb'), L('RB', 'l40 -8 l40 -4', 'run'), L('X', 'l0 -112'), L('H', 'l0 -100'), L('Y', 'l0 -100'), L('Z', 'l0 -112'),
    ],
  },
  {
    name: 'Bubble screen', side: 'offense', formation: 'gunTrips', front: 'nickel',
    lines: [...zone(1), L('RB', 'l15 -30 l0 -50', 'fake'), L('H', 'c-10 18 30 26 70 20'), L('Y', 'l20 -24', 'block'), L('Z', 'l0 -26', 'block'), L('X', 'l0 -60')],
  },
  {
    name: 'Tunnel screen', side: 'offense', formation: 'pistol2x2', front: 'nickel',
    lines: [
      ...pro().slice(0, 3), L('RG', 'l40 -14', 'block'), L('RT', 'l60 -18', 'block'), L('Z', 'l-14 -12 l-56 22', 'route'),
      L('Y', 'l40 -24', 'block'), L('X', 'l0 -112'), L('H', 'l0 -100'), L('RB', 'l-30 -12', 'block'),
    ],
  },
  // ---------- Play action ----------
  {
    name: 'Play-action boot', side: 'offense', formation: 'singleback', front: 'nickel',
    lines: [
      ...zone(1), L('RB', 'l40 -20 l15 -25', 'fake'), L('QB', 'l20 15 l-140 25 l-30 -30', 'qb'), L('TE', 'l14 -42 l-300 0'),
      L('X', 'l0 -80 l8 12'), L('H', 'l0 -50 l50 -50'), L('Z', 'l0 -60 l-120 -50'),
    ],
  },
  {
    name: 'Play-action shot', side: 'offense', formation: 'iForm', front: 'base43',
    lines: [
      ...proUC(), L('RB', 'l15 -35', 'fake'), L('FB', 'l-40 -12', 'block'), L('QB', 'l-25 22', 'qb'), L('TE', 'l0 -20', 'block'),
      L('X', 'l0 -70 l60 -50'), L('Z', 'l0 -115'),
    ],
  },
  // ---------- Trick plays ----------
  {
    name: 'Flea flicker', side: 'offense', formation: 'pistol2x2', front: 'nickel',
    lines: [
      ...zone(1), L('QB', 'l-10 22', 'qb'), L('RB', 'l30 -20 l10 -10', 'run'), L([538, 158], 'l-36 16', 'pitch'),
      L('X', 'l0 -70 l70 -45'), L('Z', 'l0 -112'), L('H', 'l0 -110'), L('Y', 'l0 -60 l-120 0'),
    ],
  },
  {
    name: 'Reverse', side: 'offense', formation: 'pistol2x2', front: 'nickel',
    lines: [
      ...zone(-1), L('RB', 'l-80 -4', 'run'), L('H', 'l40 36 l220 10 l120 -40 l40 -70', 'run'), L('X', 'l0 -22', 'block'),
      L('Y', 'l20 -24', 'block'), L('Z', 'l0 -24', 'block'),
    ],
  },
  // ---------- Defense ----------
  {
    name: 'Cover 0 blitz', side: 'defense', formation: 'pistol2x2', front: 'nickel',
    lines: [
      ...rush4(), L('LB_L', 'l22 70', 'rush'), L('LB_R', 'l-22 70', 'rush'),
      man('CB_L', 'X'), man('CB_R', 'Z'), man('N', 'Y'), man('S_L', 'H'), L('S_R', 'l-90 60', 'drop'),
    ],
    zones: [[580, 98, 30, 10]],
  },
  {
    name: 'Cover 1 robber', side: 'defense', formation: 'singleback', front: 'base43',
    lines: [
      ...rush4(true), man('CB_L', 'X'), man('CB_R', 'Z'), man('SLB', 'TE'), man('WLB', 'H'), L('MLB', 'l0 -16', 'drop'),
      L('S_L', 'l50 20', 'drop'), L('S_R', 'l-170 -25', 'drop'),
    ],
    zones: [[500, 42, 30, 10], [390, 60, 40, 12], [500, 0, 120, 18]],
  },
  {
    name: 'Cover 2', side: 'defense', formation: 'singleback', front: 'base43',
    lines: [
      ...rush4(true), L('CB_L', 'l20 -30', 'drop'), L('CB_R', 'l-20 -30', 'drop'), L('S_L', 'l-60 -45', 'drop'), L('S_R', 'l60 -45', 'drop'),
      L('WLB', 'l-20 -22', 'drop'), L('MLB', 'l0 -26', 'drop'), L('SLB', 'l20 -22', 'drop'),
    ],
    zones: [[175, 58, 45, 13], [805, 58, 45, 13], [255, -20, 130, 20], [745, -20, 130, 20], [415, 42, 38, 12], [500, 32, 32, 11], [590, 42, 38, 12]],
  },
  {
    name: 'Tampa 2', side: 'defense', formation: 'pistolTE', front: 'base43',
    lines: [
      ...rush4(true), L('CB_L', 'l20 -30', 'drop'), L('CB_R', 'l-20 -30', 'drop'), L('S_L', 'l-60 -45', 'drop'), L('S_R', 'l60 -45', 'drop'),
      L('WLB', 'l-40 -20', 'drop'), L('MLB', 'l0 -62', 'drop'), L('SLB', 'l40 -20', 'drop'),
    ],
    zones: [[175, 58, 45, 13], [805, 58, 45, 13], [255, -20, 130, 20], [745, -20, 130, 20], [395, 44, 38, 12], [500, -6, 55, 14], [610, 44, 38, 12]],
  },
  {
    name: 'Cover 3 sky', side: 'defense', formation: 'gunTrips', front: 'nickel',
    lines: [
      ...rush4(), L('CB_L', 'l-5 -85', 'drop'), L('CB_R', 'l5 -85', 'drop'), L('S_L', 'l170 -20', 'drop'), L('S_R', 'l70 42', 'drop'),
      L('N', 'l30 -30', 'drop'), L('LB_L', 'l-50 -14', 'drop'), L('LB_R', 'l10 -20', 'drop'),
    ],
    zones: [[160, -12, 95, 18], [860, -12, 95, 18], [500, 0, 110, 18], [745, 82, 40, 12], [810, 62, 38, 12], [405, 54, 38, 12], [550, 46, 36, 11]],
  },
  {
    name: 'Cover 4', side: 'defense', formation: 'pistol2x2', front: 'nickel',
    lines: [
      ...rush4(), L('CB_L', 'l0 -80', 'drop'), L('CB_R', 'l0 -80', 'drop'), L('S_L', 'l-20 -45', 'drop'), L('S_R', 'l20 -45', 'drop'),
      L('N', 'l-20 -40', 'drop'), L('LB_L', 'l-40 -20', 'drop'), L('LB_R', 'l30 -20', 'drop'),
    ],
    zones: [[150, 2, 70, 16], [850, 2, 70, 16], [310, -18, 75, 16], [690, -18, 75, 16], [730, 52, 38, 12], [420, 46, 36, 11], [570, 46, 36, 11]],
  },
  {
    name: 'Fire zone', side: 'defense', formation: 'pistolTE', front: 'odd34',
    lines: [
      L('OLB_L', 'l10 34 l40 24', 'rush'), L('ILB_R', 'l-14 72', 'rush'), L('NT', 'l-15 36', 'rush'), L('DE_R', 'l-3 36', 'rush'),
      L('DE_L', 'l-50 -34', 'drop'), L('ILB_L', 'l10 -24', 'drop'), L('OLB_R', 'l60 -36', 'drop'),
      L('CB_L', 'l-5 -85', 'drop'), L('CB_R', 'l5 -85', 'drop'), L('S_L', 'l170 -20', 'drop'), L('S_R', 'l-20 30', 'drop'),
    ],
    zones: [[397, 62, 38, 12], [482, 38, 34, 11], [665, 58, 40, 12], [150, -12, 95, 18], [830, -12, 95, 18], [500, 0, 110, 18], [648, 72, 34, 11]],
  },
  {
    name: 'Double A-gap mug', side: 'defense', formation: 'pistol2x2', front: 'mug',
    lines: [
      L('LB_L', 'l3 40', 'rush'), L('LB_R', 'l10 -40', 'drop'), L('DE_L', 'l-8 30 l40 26', 'rush'), L('DT_L', 'l6 36', 'rush'), L('DT_R', 'l-6 36', 'rush'),
      L('DE_R', 'l8 30 l-40 26', 'rush'), man('CB_L', 'X'), man('CB_R', 'Z'), man('N', 'Y'), man('S_L', 'H'), L('S_R', 'l-170 -25', 'drop'),
    ],
    zones: [[528, 58, 32, 10], [500, 0, 120, 18]],
  },
  {
    name: 'Corner blitz', side: 'defense', formation: 'singleback', front: 'nickel',
    lines: [
      L('CB_L', 'l30 70 l40 20', 'rush'), ...rush4(true).slice(1), L('DE_L', 'l-40 -30', 'drop'), L('S_L', 'l-150 -15', 'drop'), L('S_R', 'l-170 -25', 'drop'),
      L('CB_R', 'l5 -85', 'drop'), L('N', 'l-30 -30', 'drop'), L('LB_L', 'l-10 -20', 'drop'), L('LB_R', 'l30 -22', 'drop'),
    ],
    zones: [[175, 8, 90, 18], [500, 0, 110, 18], [835, -12, 95, 18], [228, 60, 38, 12], [372, 68, 36, 11], [452, 46, 34, 11], [575, 44, 36, 11]],
  },
  {
    name: 'Cover 2 man', side: 'defense', formation: 'empty', front: 'nickel',
    lines: [...rush4(), man('CB_L', 'X'), man('CB_R', 'Z'), man('N', 'H'), man('LB_L', 'F'), man('LB_R', 'Y'), L('S_L', 'l-60 -45', 'drop'), L('S_R', 'l60 -45', 'drop')],
    zones: [[255, -20, 130, 20], [745, -20, 130, 20]],
  },
];

// ---------- Geometry ----------

/** A relative path from a start point as absolute M/L/C commands, and its points (polyline samples) */
export function absolute(start: Point, rel: string): { d: string; segs: Array<[Point, ...Point[]]> } {
  const tok = rel.match(/[lc]|-?\d+(?:\.\d+)?/g) ?? [];
  let [x, y] = start;
  let d = `M${x} ${y}`;
  const segs: Array<[Point, ...Point[]]> = [];
  let i = 0;
  let cmd = '';
  while (i < tok.length) {
    if (tok[i] === 'l' || tok[i] === 'c') cmd = tok[i++];
    if (cmd === 'l') {
      const [dx, dy] = [Number(tok[i++]), Number(tok[i++])];
      segs.push([[x, y], [x + dx, y + dy]]);
      x += dx;
      y += dy;
      d += ` L${x} ${y}`;
    } else if (cmd === 'c') {
      const n = tok.slice(i, i + 6).map(Number);
      i += 6;
      const p: Point[] = [[x + n[0], y + n[1]], [x + n[2], y + n[3]], [x + n[4], y + n[5]]];
      segs.push([[x, y], ...p] as [Point, ...Point[]]);
      d += ` C${p.map((q) => q.join(' ')).join(' ')}`;
      [x, y] = p[2];
    } else break;
  }
  return { d, segs };
}

/** Points along a segment (a line or a cubic) */
function sample(seg: Point[], n = 24): Point[] {
  const out: Point[] = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    if (seg.length === 2) out.push([seg[0][0] + (seg[1][0] - seg[0][0]) * t, seg[0][1] + (seg[1][1] - seg[0][1]) * t]);
    else {
      const u = 1 - t;
      const c = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
      out.push([0, 1].map((j) => seg.reduce((s, p, m) => s + c[m] * p[j], 0)) as Point);
    }
  }
  return out;
}

/** A path's points, in order */
export function pathPoints(segs: Array<[Point, ...Point[]]>): Point[] {
  return segs.flatMap((s, i) => sample(s).slice(i ? 1 : 0));
}

/** Moves a path's start `by` units along its first direction (toward the first point or control point) */
function trimStart(segs: Array<[Point, ...Point[]]>, by: number): Array<[Point, ...Point[]]> {
  const [s0, ...rest] = segs;
  const [a, b] = s0;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len <= by) return segs;
  const start: Point = [a[0] + ((b[0] - a[0]) / len) * by, a[1] + ((b[1] - a[1]) / len) * by];
  return [[start, ...s0.slice(1)] as [Point, ...Point[]], ...rest];
}

const toD = (segs: Array<[Point, ...Point[]]>) =>
  `M${segs[0][0].map((v) => +v.toFixed(1)).join(' ')} ` +
  segs.map((s) => (s.length === 2 ? `L${s[1].join(' ')}` : `C${s.slice(1).map((p) => p.map((v) => +v.toFixed(1)).join(' ')).join(' ')}`)).join(' ');

export interface ResolvedLine {
  d: string;
  kind: LineKind;
  /** Its points, start to end, and the players it starts and ends at (for the checks) */
  points: Point[];
  fromKey: string | null;
  toKey: string | null;
}

export interface ResolvedPlay {
  name: string;
  side: Play['side'];
  offense: Record<string, Point>;
  defense: Record<string, Point>;
  lines: ResolvedLine[];
  zones: Array<[number, number, number, number]>;
}

/** A play with its players placed and every line absolute, starting at its player's edge */
export function resolve(play: Play): ResolvedPlay {
  const offense = FORMATIONS[play.formation] as Record<string, Point>;
  const defense = FRONTS[play.front](offense) as Record<string, Point>;
  const at = (k: string) => offense[k] ?? defense[k];
  const lines = play.lines.map((ln): ResolvedLine => {
    const fromKey = typeof ln.from === 'string' ? ln.from : null;
    const start = fromKey ? at(fromKey) : (ln.from as Point);
    if (!start) throw new Error(`${play.name}: no player ${String(ln.from)}`);
    let segs: Array<[Point, ...Point[]]>;
    if (ln.to) {
      // Man coverage: from the defender's edge to the receiver's
      const end = at(ln.to);
      if (!end) throw new Error(`${play.name}: no player ${ln.to}`);
      const len = Math.hypot(end[0] - start[0], end[1] - start[1]);
      const stop: Point = [end[0] - ((end[0] - start[0]) / len) * LINE_START, end[1] - ((end[1] - start[1]) / len) * LINE_START];
      segs = [[start, stop]];
    } else {
      segs = absolute(start, ln.d ?? '').segs;
    }
    if (fromKey) segs = trimStart(segs, LINE_START);
    return { d: toD(segs), kind: ln.kind, points: pathPoints(segs), fromKey, toKey: ln.to ?? null };
  });
  return { name: play.name, side: play.side, offense, defense, lines, zones: play.zones ?? [] };
}
