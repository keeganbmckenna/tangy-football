// @vitest-environment node
import { describe, expect, it, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { QueryRunner } from '@/lib/chat/queryWorker';

const dir = mkdtempSync(path.join(tmpdir(), 'ask-worker-'));
const file = path.join(dir, 'test.db');
const db = new DatabaseSync(file);
db.exec("PRAGMA journal_mode = WAL; CREATE TABLE teams(season TEXT, team_name TEXT, points_for REAL); INSERT INTO teams VALUES ('2025','Hogs',1500.5),('2025','Gibbys',1400.25)");
const runner = new QueryRunner(file, 700);
afterAll(() => {
  runner.close();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('queries in the worker', () => {
  it('answers a query, capped and rounded as in the thread', async () => {
    expect(await runner.run('SELECT team_name, points_for FROM teams ORDER BY points_for DESC')).toEqual({
      ok: true,
      columns: ['team_name', 'points_for'],
      rows: [['Hogs', 1500.5], ['Gibbys', 1400.25]],
      truncated: false,
    });
  });

  it('refuses anything but reading, before it reaches the worker', async () => {
    expect(await runner.run('DELETE FROM teams')).toMatchObject({ ok: false });
    expect(await runner.run("SELECT 1; DROP TABLE teams")).toMatchObject({ ok: false });
  });

  it('stops a query that runs too long, then carries on with a fresh worker', async () => {
    const started = Date.now();
    const runaway = await runner.run('WITH RECURSIVE r(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM r) SELECT COUNT(*) FROM r');
    expect(runaway).toMatchObject({ ok: false });
    expect(runaway.ok ? '' : runaway.error).toMatch(/took longer/);
    expect(Date.now() - started).toBeLessThan(3000);
    // The next query works, and sees rows written since (the worker reads the same file)
    db.exec("INSERT INTO teams VALUES ('2025','Naber',1300)");
    const after = await runner.run('SELECT COUNT(*) AS n FROM teams');
    expect(after).toMatchObject({ ok: true, rows: [[3]] });
  });

  it('reports SQL errors', async () => {
    expect(await runner.run('SELECT nope FROM teams')).toMatchObject({ ok: false });
  });
});
