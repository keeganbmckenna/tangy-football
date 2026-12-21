/**
 * Each matchup's live win odds through a finished week, replayed from the play-by-play with
 * the Live tab's model (scripts/build-win-history.ts), pre-built into
 * public/data/win-history/{season}/{week}.json.
 */

export interface WinHistoryMatchup {
  matchupId: number;
  /** Roster IDs; odds are a's */
  a: number;
  b: number;
  /** a's chance of winning at each time */
  odds: number[];
  /** [a's score, b's score] at each time */
  scores: Array<[number, number]>;
  /** [a's projected final, b's] at each time: the score plus what's still expected (null where not saved) */
  projected?: Array<[number, number] | null>;
  /** The spread of the final margin at each time (the live replay only) */
  sd?: number[];
  /** Its biggest plays (biggestPlays, up to BIG_PLAYS_KEPT), in time order */
  events?: PlayEvent[];
}

export interface WinHistory {
  season: string;
  week: number;
  /** Sample times (Unix seconds): every few minutes while any game was on */
  times: number[];
  matchups: WinHistoryMatchup[];
}

/** A play (or, replayed live, what changed between two samples) in one matchup, and what it did */
export interface PlayEvent {
  /** Unix seconds */
  t: number;
  /** The play-by-play description; null for live events, which only see points change */
  desc: string | null;
  /** The starters whose points it changed, by side (a is the matchup's a); id when replayed live */
  players: Array<{ side: 'a' | 'b'; name: string; pts: number; id?: string }>;
  /** a's win odds just before and just after */
  before: number;
  after: number;
  /** Live replay: the teams in the play's game, so only those defenses count toward it */
  teams?: string[];
}

/**
 * A play counts as big if it's worth this many points to one side's starters (a touchdown pass,
 * worth 4-5.5 here, included)...
 */
export const BIG_PLAY_POINTS = 4;
/** ...or moves the win odds this much */
export const BIG_PLAY_ODDS = 0.1;
/** At most this many per matchup on the chart, biggest first... */
export const BIG_PLAYS_SHOWN = 8;
/** ...and kept per matchup, for the full-screen chart */
export const BIG_PLAYS_KEPT = 20;

/** What a play was worth to one side: its starters' points from it, added up */
export const sidePoints = (e: PlayEvent, side: 'a' | 'b') => e.players.filter((p) => p.side === side).reduce((s, p) => s + p.pts, 0);

export const isBigPlay = (e: PlayEvent) =>
  Math.max(Math.abs(sidePoints(e, 'a')), Math.abs(sidePoints(e, 'b'))) >= BIG_PLAY_POINTS || Math.abs(e.after - e.before) >= BIG_PLAY_ODDS;

/**
 * Win odds as saved, to 3 decimals: never rounded to 0 or 1 unless decided, so a game with players
 * still to play never reads 100% (percent shows >99%)
 */
export const roundOdds = (p: number) => (p <= 0 || p >= 1 ? p : Math.min(0.999, Math.max(0.001, Math.round(p * 1000) / 1000)));

/** The biggest plays, by how much they moved the odds (then points), in time order */
export function biggestPlays(events: PlayEvent[], n = BIG_PLAYS_SHOWN): PlayEvent[] {
  const size = (e: PlayEvent) => Math.abs(e.after - e.before) + Math.max(Math.abs(sidePoints(e, 'a')), Math.abs(sidePoints(e, 'b'))) / 1000;
  return events
    .filter(isBigPlay)
    .sort((x, y) => size(y) - size(x))
    .slice(0, n)
    .sort((x, y) => x.t - y.t);
}

/**
 * A play-by-play description, readable: just the play. Drops the game clock, formation notes,
 * players reporting as eligible, jersey numbers and team prefixes, injury notes and updates, QB hits
 * ("[L.Van Ness]"), tacklers ("(T.Bernard)"), a kick's snapper and holder, penalties (a play
 * wiped out by one is never a big play), milestone trivia, and shortens replay reviews to
 * "Upheld on review." or "Reversed on review." (a reversed call followed by the play as ruled:
 * "Reversed on review: " and that play). Drops timeouts, injury statuses ("His return is
 * Questionable.") and stat-keeping notes ("Officially, a sack for 0 yards.", "QB pressure: ...").
 */
export function cleanPlay(desc: string): string {
  let text = desc
    .replace(/^\(\d{0,2}:\d{2}\)\s*/, '')
    .replace(/\((?:No Huddle|Shotgun|Pistol|Under Center)(?:,\s*(?:No Huddle|Shotgun|Pistol|Under Center))*\)\s*/g, '')
    .replace(/\((?:Punt|Kick|Field Goal|Run|Pass) formation\)\s*/gi, '')
    // "68-B.Jones reported in as eligible" (nflverse) or "B.Jones reported in as eligible" (ESPN)
    .replace(/(?:\d{1,2}-)?[A-Z][A-Za-z'.-]*(?: [A-Z][A-Za-z'.-]*)? reported in as (?:in)?eligible\.?\s*/g, '')
    .replace(/(?:^|\s)(?:[A-Z]{2,3}-)?(?:\d{1,2}-)?[A-Z][a-z]{0,2}\.[A-Za-z'.-]+ was injured(?: during the play)?\.?/g, '');
  // Replay reviews: just the outcome (a review cut off before it says is dropped)
  text = text.replace(/\s*The Replay Official reviewed[^.]*?(?:and the play was\s+)?(Upheld|REVERSED|Reversed|confirmed|stands)[^.]*\.?/gi, (_m, outcome: string) =>
    /revers/i.test(outcome) ? ' Reversed on review.' : ' Upheld on review.'
  ).replace(/\s*The Replay Official[\s\S]*$/, '');
  // Coaches' challenges the same way ("Jacksonville challenged the pass completion ruling, and the play was Upheld.")
  text = text
    .replace(/\s*[A-Z][A-Za-z. ]+ challenged the [^.]*? ruling, and the play was (Upheld|REVERSED|Reversed)\.?/g, (_m, outcome: string) =>
      /revers/i.test(outcome) ? ' Reversed on review.' : ' Upheld on review.'
    )
    .replace(/\s*The ruling on the field[^.]*\.?/g, '')
    // ...and that sentence cut off ("The rul")
    .replace(/\s*The rul[\w ]*$/, '');
  // A reversed call followed by the play as ruled: just the play as ruled (when it isn't cut off before
  // it says what happened)
  // (ESPN can leave out the space after the review: "REVERSED.S.Darnold pass ...")
  text = text.replace(/(on review\.)(?=\S)/g, '$1 ');
  const ruled = /Reversed on review\.\s+([A-Z][\s\S]*)$/.exec(text)?.[1];
  if (ruled && /yard|TOUCHDOWN|incomplete|INTERCEPTED|FUMBLES|GOOD|no gain/.test(ruled)) text = `Reversed on review: ${ruled}`;
  return (
    text
      // Penalties, from where they start to the end of the description
      .replace(/\s*(?:PENALTY|Penalty)\b[\s\S]*$/, '')
      // Notes after the play ("** Injury Update: J.Chinn has returned to the game.")
      .replace(/\s*\*\*[\s\S]*$/, '')
      // Timeouts, injury statuses and stat-keeping notes
      .replace(/\s*\(Timeout[^)]*\)?\.?/gi, '')
      .replace(/\s*(?:His return is|He is) (?:Questionable|Probable|Doubtful|Out)\.?/g, '')
      .replace(/\s*Officially, [^.]*\./g, '')
      .replace(/\s*QB pressure: [A-Z][a-z]{0,2}\.[A-Za-z'-]+\.?/g, '')
      .replace(/\s*Pass caught \d+ yds?\.[^.]*\./g, '')
      .replace(/\s*(?:Pass -?\d+, YAC -?\d+|-?\d+ YAC)\.?/g, '')
      .replace(/\s*\(sack split by [^)]*\)/gi, '')
      .replace(/\s*\(\d{1,2}-[A-Z][a-z]{0,2}\.[A-Za-z'.-]+\)/g, '')
      .replace(/\s*Pass deflected by (?:\d{1,2} )?[A-Z][a-z]{0,2}\.[A-Za-z'-]+\.?/g, '')
      // Season and record trivia ("6th defensive TD of season for NE, ties franchise record.")
      .replace(/\s*(?:[A-Z]{2,3} \d{1,2}-[A-Z][A-Za-z'.-]* )?\d+(?:st|nd|rd|th) [^.]*\b(?:season|career|franchise|record)\b[\s\S]*$/i, '')
      // Milestone trivia ("BAL 89-Andrews 31st career rec TD ...")
      .replace(/\s*[A-Z]{2,3} \d{1,2}-[A-Z][A-Za-z'.-]* \d+(?:st|nd|rd|th) career[\s\S]*$/, '')
      // QB hits and tacklers
      .replace(/\s*\[[^\]]*\]/g, '')
      .replace(/\s*\((?:[A-Z][a-z]?\.\s?[A-Za-z'.-]+(?: [A-Z][a-z]+)?(?:[;,]\s*)?)+\)/g, '')
      // A kick's snapper and holder
      .replace(/,?\s*Center-(?:\d{1,2}-)?[A-Z][a-z]?\.[A-Za-z'-]+(?:,\s*Holder-(?:\d{1,2}-)?[A-Z][a-z]?\.[A-Za-z'-]+)?/g, '')
      .replace(/\b\d{1,2}-(?=[A-Z][a-z]?\.)/g, '')
      .replace(/\b[A-Z]{2,3}-(?=[A-Z][a-z]?\.)/g, '')
      .replace(/\s+([.,])/g, '$1')
      .replace(/\.{2,}/g, '.')
      .replace(/\s+/g, ' ')
      .trim()
      // Older descriptions were cut at 180 characters: an unclosed note, or a word or two left
      // over ("... Upheld on review. T")
      .replace(/\s*\([^)]*$/, '')
      .replace(/(\.)\s+\S{1,3}$/, '$1')
      // ...or mid-phrase ("for 2 yards,")
      .replace(/[,;]\s*$/, '…')
  );
}

/** What a live replay sample sees: each starter's points and each matchup's odds at a moment */
export interface LiveState {
  t: number;
  /** Each starter's points as far as big moments have accounted for them (a gain still waiting for its play stays out) */
  pts: Record<string, number>;
  odds: Record<number, number>;
  /** The time of each starter's latest play given to a big moment (live replay) */
  played?: Record<string, number>;
  /** Starters with a gain still waiting for its play: when it was first seen, and the save before */
  pending?: Record<string, { first: number; since: number }>;
}

/** A gain whose play isn't in ESPN's play-by-play yet is looked for again for this long */
export const PENDING_SECONDS = 5 * 60;

/** The plays of a team's game, and its two teams */
export type GamePlays = Record<string, { plays: Array<{ t: number; text: string; scoring: boolean }>; teams: string[] }>;

const isTeam = (id: string) => /^[A-Z]{2,3}$/.test(id);
const lastNameOf = (name: string) => name.split(' ').filter((w) => !/^(jr\.?|sr\.?|ii|iii|iv|v)$/i.test(w)).pop() ?? '';

/**
 * Big moments between two samples of the live replay, one per play: each starter whose points moved is matched to
 * his play in his game's play-by-play (matchPlay), starters named in the same play share it, and a
 * defense joins a play in its game (or its game's latest scoring play). Each moment's odds swing
 * takes away the points of it and of every later moment from the current points
 * (oddsWithout: each matchup's a odds with those points taken away). A gain without its play yet
 * is held back (not counted as seen) and looked for again for PENDING_SECONDS; after that, or for
 * a loss, it gets no moment, except a loss big enough to be a score taken back, which is kept
 * without a play (desc null) so dropRetractions can cancel the score. Returns the moments worth
 * keeping (isBigPlay, or desc null) and the state to measure the next save from.
 */
export function liveMoments(
  prev: LiveState,
  now: { t: number; pts: Record<string, number> },
  matchups: Array<{ matchupId: number; a: string[]; b: string[] }>,
  ctx: {
    nameOf: (id: string) => string;
    teamOf: (id: string) => string | null;
    plays: GamePlays;
    oddsWithout: (points: Record<string, number>) => Record<number, number>;
  }
): { events: Array<{ matchupId: number; event: PlayEvent }>; state: LiveState } {
  const ids = [...new Set(matchups.flatMap((m) => [...m.a, ...m.b]))];
  const pts: Record<string, number> = {};
  const played = { ...prev.played };
  const pending: NonNullable<LiveState['pending']> = {};
  // Points to take away for each play (by key), and those no play accounts for
  const byPlay = new Map<string, { t: number; text: string; teams: string[]; points: Record<string, number> }>();
  const unexplained: Record<string, number> = {};
  const give = (play: { t: number; text: string }, teams: string[], id: string, delta: number) => {
    const key = `${play.t}|${play.text}`;
    const entry = byPlay.get(key) ?? { t: play.t, text: play.text, teams, points: {} };
    entry.points[id] = delta;
    byPlay.set(key, entry);
  };
  const defenses: string[] = [];
  for (const id of ids) {
    const delta = Math.round(((now.pts[id] ?? 0) - (prev.pts[id] ?? 0)) * 10) / 10;
    pts[id] = now.pts[id] ?? 0;
    if (Math.abs(delta) < 0.1) continue;
    if (isTeam(id)) {
      defenses.push(id);
      continue;
    }
    const game = ctx.plays[ctx.teamOf(id) ?? ''];
    const held = prev.pending?.[id];
    const since = Math.max((held?.since ?? prev.t) - PLAY_LOOKBACK_SECONDS, (played[id] ?? -Infinity) + 1);
    const name = ctx.nameOf(id);
    const play = game && matchPlay({ t: now.t, desc: null, players: [{ side: 'a', name, pts: delta }], before: 0, after: 0 }, game.plays, lastNameOf(name), since);
    if (play) {
      give(play, game.teams, id, delta);
      // A loss (a stat fixed) doesn't use up the plays before it
      if (delta > 0) played[id] = play.t;
    } else if (delta > 0 && now.t - (held?.first ?? now.t) < PENDING_SECONDS) {
      // Not in the play-by-play yet: next save looks again, from the same points
      pts[id] = prev.pts[id] ?? 0;
      pending[id] = held ?? { first: now.t, since: prev.t };
    } else {
      unexplained[id] = delta;
    }
  }
  // A defense: with a play in its game this save, or else its game's latest scoring play
  for (const id of defenses) {
    const delta = Math.round(((now.pts[id] ?? 0) - (prev.pts[id] ?? 0)) * 10) / 10;
    const inGame = [...byPlay.values()].filter((p) => p.teams.includes(id)).sort((x, y) => y.t - x.t)[0];
    const game = ctx.plays[id];
    const scored = game?.plays.filter((p) => p.scoring && p.t > prev.t - PLAY_LOOKBACK_SECONDS && p.t <= now.t && !/no play/i.test(p.text)).pop();
    if (inGame) inGame.points[id] = delta;
    else if (scored && game) give(scored, game.teams, id, delta);
    else unexplained[id] = delta;
  }

  const plays = [...byPlay.values()].sort((x, y) => x.t - y.t);
  // Points still to take away from now: what no play accounts for, and gains held for their play
  const base: Record<string, number> = { ...unexplained };
  for (const id of Object.keys(pending)) base[id] = (now.pts[id] ?? 0) - (prev.pts[id] ?? 0);
  const without = (from: number) => {
    const points = { ...base };
    for (const p of plays.slice(from)) for (const [id, d] of Object.entries(p.points)) points[id] = (points[id] ?? 0) + d;
    return ctx.oddsWithout(points);
  };
  const odds = plays.map((_, k) => without(k));
  const after = [...odds.slice(1), without(plays.length)];
  const current = ctx.oddsWithout({});

  const events: Array<{ matchupId: number; event: PlayEvent }> = [];
  for (const m of matchups) {
    const side = (id: string) => (m.a.includes(id) ? 'a' : m.b.includes(id) ? 'b' : null);
    plays.forEach((p, k) => {
      const players: PlayEvent['players'] = [];
      for (const [id, d] of Object.entries(p.points)) {
        const s = side(id);
        if (s) players.push({ side: s, name: ctx.nameOf(id), pts: d, id });
      }
      if (!players.length || odds[k][m.matchupId] === undefined) return;
      const event: PlayEvent = { t: p.t, desc: cleanPlay(p.text), players, before: roundOdds(odds[k][m.matchupId]), after: roundOdds(after[k][m.matchupId]), teams: p.teams };
      if (isBigPlay(event)) events.push({ matchupId: m.matchupId, event });
    });
    // A loss that may be a score taken back: kept without a play, only to cancel the score
    const lost: PlayEvent['players'] = Object.entries(unexplained)
      .filter(([id, d]) => d <= -RETRACTED_POINTS && side(id))
      .map(([id, d]) => ({ side: side(id)!, name: ctx.nameOf(id), pts: d, id }));
    const o = current[m.matchupId];
    if (lost.length && o !== undefined) events.push({ matchupId: m.matchupId, event: { t: now.t, desc: null, players: lost, before: o, after: o } });
  }
  return { events, state: { t: now.t, pts, odds: current, played, pending } };
}

/** A loss this big can be a score taken back */
const RETRACTED_POINTS = 3;

/**
 * A play's text without the players it names who don't take part in it: who took the snap when
 * the play then goes through someone else ("Direct snap to J.Coker. B.Young pass deep left to
 * M.Evans...": Coker gets nothing from it; one who does act is named again). Matching a player's
 * points to a play goes by this.
 */
export function involvedText(text: string): string {
  return text.replace(/Direct snap to (?:\d{1,2}-)?[A-Z][a-z]{0,2}\.[A-Za-z'-]+(?: (?:Jr|Sr|II|III|IV|V))?\.\s*/g, '');
}

/**
 * The fewest points a touchdown play gives the player matched to it: a passer 4 (a touchdown pass),
 * anyone else 6 (the touchdown itself). A smaller gain came from another play (Jalen Coker's
 * 35-yard catch, 4.0, the play before a touchdown that only named him as taking the snap).
 */
const touchdownShare = (text: string, lastName: string) =>
  /touchdown/i.test(text) ? (involvedText(text).toLowerCase().includes(`${lastName} pass`) ? 4 : 6) : 0;

/** How far back before the previous save a live event's play can be (Sleeper's stats trail the plays) */
export const PLAY_LOOKBACK_SECONDS = 10 * 60;

/**
 * The play behind a live event, from its game's play-by-play: plays naming the player whose points
 * moved most, from PLAY_LOOKBACK_SECONDS before the previous save to now, leaving out plays a
 * penalty wiped out. A move worth a touchdown (4+ points) takes the latest scoring play; a smaller
 * one the longest play that didn't score (so a catch before a touchdown isn't credited with it, and
 * a short run after a long one isn't either).
 */
export function matchPlay(
  event: PlayEvent,
  plays: Array<{ t: number; text: string; scoring: boolean }>,
  lastName: string,
  since: number
): { t: number; text: string } | null {
  const top = [...event.players].sort((a, b) => Math.abs(b.pts) - Math.abs(a.pts))[0];
  if (!top || !lastName) return null;
  const name = lastName.toLowerCase();
  // A gain isn't an incomplete pass
  const found = plays.filter(
    (p) => p.t >= since && p.t <= event.t && involvedText(p.text).toLowerCase().includes(name) && !/no play/i.test(p.text) && !(top.pts > 0 && /incomplete/i.test(p.text))
  );
  const wantScore = Math.abs(top.pts) >= 4;
  // A touchdown's worth: the latest scoring play. Less: the longest play that didn't score (the
  // points are mostly its yards), the latest of equals
  const yards = (text: string) => (/no gain/i.test(text) ? 0 : Number(/for (-?\d+) yards?/i.exec(text)?.[1] ?? 0));
  // A touchdown only explains a gain at least the size of the player's part in it
  // (or a loss: a stat fix of half a point isn't the touchdown taken back. 2026-12-20: Konata
  // Mumpfield's 4-yard run, logged first as a catch, came back as -0.5 a save before his touchdown's
  // points and took it, leaving the touchdown without a play)
  const scoring = found.filter((p) => p.scoring && !(Math.abs(top.pts) < touchdownShare(p.text, name) - 0.05));
  const other = found.filter((p) => !p.scoring);
  const longest = other.reduce<(typeof found)[number] | undefined>((best, p) => (!best || yards(p.text) >= yards(best.text) ? p : best), undefined);
  // Never a touchdown too big for the gain: taking it would leave the touchdown's own points, when
  // they come, without a play (2026-12-20: Jonah Coleman's 23-yard run, 2.6 points that came late,
  // took his touchdown 22 seconds after it, and the 6.2 a minute later found nothing)
  const pick = (wantScore ? scoring[scoring.length - 1] : undefined) ?? longest ?? scoring[scoring.length - 1];
  return pick ? { t: pick.t, text: pick.text } : null;
}

/** A starter's short name ("M. Lemon", "L. Burden III") as play-by-play writes it ("m.lemon") */
const playName = (name: string) =>
  name.split(' ').filter((w) => !/^(jr\.?|sr\.?|ii|iii|iv|v)$/i.test(w)).join(' ').replace(/^(\S+\.) /, '$1').toLowerCase();

/** A defense's entry: its ID is its team code; older saves without IDs, a name that isn't a player's */
const isDefense = (p: PlayEvent['players'][number]) => (p.id ? /^[A-Z]{2,3}$/.test(p.id) : !/^[A-Z][a-z]?\. /.test(p.name));

/**
 * A live event given its play: just the starters the play names, and the defenses in its game
 * (points allowed move with the other team's scores). A live replay sample sees everything that changed
 * since the last one, so points from other plays in those minutes would otherwise ride along.
 * A defense is kept when its game isn't known; with no player named, the event is left as it was.
 */
export function playersInPlay(event: PlayEvent): PlayEvent {
  if (!event.desc) return event;
  const text = involvedText(event.desc).toLowerCase();
  const kept = event.players.filter((p) =>
    isDefense(p) ? !event.teams || !p.id || event.teams.includes(p.id) : text.includes(playName(p.name))
  );
  return kept.some((p) => !isDefense(p)) ? { ...event, players: kept } : event;
}

/** How long after a score a correction can still take it back (a flag, a review, a stat fix) */
const RETRACTION_SECONDS = 20 * 60;

/**
 * Drop scores that were taken back: a live event where a player gained points, and a later one
 * (within RETRACTION_SECONDS) where he lost about as many, cancel out. Replays never need this:
 * the play-by-play records a wiped-out play as no play.
 */
export function dropRetractions(events: PlayEvent[]): PlayEvent[] {
  const sorted = [...events].sort((x, y) => x.t - y.t);
  const dropped = new Set<PlayEvent>();
  for (const later of sorted) {
    for (const lost of later.players.filter((p) => p.pts <= -RETRACTED_POINTS)) {
      const earlier = sorted.find(
        (e) =>
          !dropped.has(e) &&
          e !== later &&
          e.t < later.t &&
          later.t - e.t <= RETRACTION_SECONDS &&
          e.players.some((p) => p.name === lost.name && p.side === lost.side && Math.abs(p.pts + lost.pts) <= Math.max(1, Math.abs(p.pts) * 0.2))
      );
      if (earlier) {
        dropped.add(earlier);
        dropped.add(later);
      }
    }
  }
  return sorted.filter((e) => !dropped.has(e));
}
