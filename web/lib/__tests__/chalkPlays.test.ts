import { describe, expect, it } from 'vitest';
import { LINEMEN, PLAYS, resolve, type Point } from '../chalkPlays';

/** How close a line may come to a player that isn't its own start or target (a mark is about 7 across) */
const CLEAR = 9;
/** A line's last stretch may end at a player (a block on a defender, man coverage, a carry into the line) */
const END_FREE = 14;

const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

describe('chalkboard plays', () => {
  it('has a wide variety', () => {
    expect(PLAYS.filter((p) => p.side === 'offense').length).toBeGreaterThanOrEqual(20);
    expect(PLAYS.filter((p) => p.side === 'defense').length).toBeGreaterThanOrEqual(8);
    expect(new Set(PLAYS.map((p) => p.formation)).size).toBeGreaterThanOrEqual(6);
    expect(new Set(PLAYS.map((p) => p.name)).size).toBe(PLAYS.length);
  });

  for (const play of PLAYS) {
    describe(play.name, () => {
      const r = resolve(play);
      const marks = [...Object.entries(r.offense), ...Object.entries(r.defense)];

      it('has 11 a side and 7 offensive players on the line', () => {
        expect(Object.keys(r.offense)).toHaveLength(11);
        expect(Object.keys(r.defense)).toHaveLength(11);
        expect(Object.values(r.offense).filter(([, y]) => y === 128)).toHaveLength(7);
        for (const k of LINEMEN) expect(r.offense[k][1]).toBe(128);
      });

      it('has no two players on top of each other', () => {
        for (let i = 0; i < marks.length; i++)
          for (let j = i + 1; j < marks.length; j++)
            expect(dist(marks[i][1], marks[j][1]), `${marks[i][0]} and ${marks[j][0]}`).toBeGreaterThanOrEqual(16);
      });

      it('draws every line from its own side, through no other player', () => {
        for (const ln of r.lines) {
          if (ln.fromKey) expect(play.side === 'offense' ? r.offense : r.defense, `${ln.fromKey} draws for ${play.side}`).toHaveProperty(ln.fromKey);
          // Lines' own lengths, to leave the last stretch free
          let run = 0;
          const total = ln.points.reduce((s, p, i) => (i ? s + dist(p, ln.points[i - 1]) : 0), 0);
          ln.points.forEach((p, i) => {
            if (i) run += dist(p, ln.points[i - 1]);
            if (total - run < END_FREE) return;
            for (const [k, m] of marks) {
              if (k === ln.fromKey || k === ln.toKey) continue;
              expect(dist(p, m), `${ln.kind} from ${ln.fromKey ?? 'a point'} passes ${k}`).toBeGreaterThan(CLEAR);
            }
          });
        }
      });
    });
  }
});
