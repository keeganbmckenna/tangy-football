/**
 * The model's queries, run in a worker thread with a time limit: SQLite runs a query to the end
 * once started (Node's SQLite can't interrupt one), so a runaway join in the request thread would
 * freeze the server. The worker opens the same database file read-only; a query past the limit
 * stops the worker, and the next query starts a fresh one. Checked before it's sent
 * (checkQuery), capped as it's read (MAX_ROWS, MAX_RESULT_CHARS), as runQuery does in-thread.
 */

import { Worker } from 'node:worker_threads';
import { checkQuery, MAX_RESULT_CHARS, MAX_ROWS, type QueryResult } from '@/lib/chat/leagueDb';

/** How long one query may run */
export const QUERY_TIMEOUT_MS = 10_000;

// Plain JavaScript run as the worker (eval: nothing for the bundler to resolve)
const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(workerData.path, { readOnly: true });
// No string or blob over 5 MB, so a query can't build a huge one and run the function out of memory
// (db.limits is in newer Node; checkQuery also refuses the blob builders)
if (db.limits) db.limits.length = 5000000;
const round = (v) => {
  if (typeof v !== 'number' || Number.isInteger(v)) return v;
  return Math.abs(v) < 1 ? Number(v.toPrecision(3)) : Math.round(v * 1000) / 1000;
};
parentPort.on('message', ({ id, sql, maxRows, maxChars }) => {
  try {
    const stmt = db.prepare(sql);
    const rows = [];
    let columns = [];
    let truncated = false;
    let chars = 0;
    for (const row of stmt.iterate()) {
      if (!columns.length) columns = Object.keys(row);
      if (rows.length >= maxRows) { truncated = true; break; }
      const values = columns.map((c) => round(row[c]));
      chars += JSON.stringify(values).length;
      if (chars > maxChars) { truncated = true; break; }
      rows.push(values);
    }
    if (!columns.length) columns = stmt.columns().map((c) => c.name);
    parentPort.postMessage({ id, result: { ok: true, columns, rows, truncated } });
  } catch (e) {
    parentPort.postMessage({ id, result: { ok: false, error: e && e.message ? e.message : String(e) } });
  }
});
`;

export class QueryRunner {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, (r: QueryResult) => void>();

  constructor(private readonly path: string, private readonly timeoutMs = QUERY_TIMEOUT_MS) {}

  private start(): Worker {
    const w = new Worker(WORKER_SOURCE, { eval: true, workerData: { path: this.path } });
    w.on('message', ({ id, result }: { id: number; result: QueryResult }) => {
      this.pending.get(id)?.(result);
      this.pending.delete(id);
    });
    w.on('error', (e) => this.fail(`The query failed: ${e instanceof Error ? e.message : String(e)}`));
    w.on('exit', () => {
      if (this.worker === w) this.worker = null;
    });
    // Don't keep the process alive for it
    w.unref();
    return w;
  }

  /** Answer every waiting query with an error and drop the worker (the next query starts a new one) */
  private fail(error: string) {
    for (const resolve of this.pending.values()) resolve({ ok: false, error });
    this.pending.clear();
    const w = this.worker;
    this.worker = null;
    void w?.terminate();
  }

  /** One query, checked, run in the worker, stopped past the time limit (this runner's, or timeoutMs) */
  run(sql: string, timeoutMs = this.timeoutMs): Promise<QueryResult> {
    const checked = checkQuery(sql);
    if (!checked.ok) return Promise.resolve(checked);
    const w = (this.worker ??= this.start());
    const id = this.nextId++;
    return new Promise<QueryResult>((resolve) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.fail(`The query took longer than ${timeoutMs / 1000} seconds and was stopped. Try a simpler one (fewer joins, a narrower WHERE).`);
      }, timeoutMs);
      this.pending.set(id, (r) => {
        clearTimeout(timer);
        resolve(r);
      });
      w.postMessage({ id, sql: checked.sql, maxRows: MAX_ROWS, maxChars: MAX_RESULT_CHARS });
    });
  }

  close() {
    this.fail('Closed.');
  }
}
