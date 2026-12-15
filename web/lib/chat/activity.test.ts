import { describe, expect, it } from 'vitest';
import { activityFor } from './activity';

describe('activityFor', () => {
  it('says what the latest search is about', () => {
    expect(activityFor(undefined)).toBe('Thinking');
    expect(activityFor('SELECT * FROM trade_sides ORDER BY net_hindsight DESC')).toBe('Going over the trades');
    expect(activityFor('SELECT * FROM waiver_pickups JOIN players USING (player_id)')).toBe('Checking the waiver wire');
    expect(activityFor('SELECT team, odds FROM odds_now')).toBe('Running the playoff math');
    expect(activityFor('SELECT * FROM games WHERE season = 2024')).toBe('Digging through the scores');
    expect(activityFor('Team outlook: roster 3')).toBe("Working out the team's outlook");
    expect(activityFor('Why the odds: roster 3')).toBe('Breaking down the odds');
    expect(activityFor('Trade check: roster 3 with roster 5')).toBe('Running the trade through the model');
    expect(activityFor('Lineups: roster 3, week 14')).toBe('Pulling up the lineups');
    expect(activityFor('SELECT 1')).toBe('Looking through the records');
  });
});
