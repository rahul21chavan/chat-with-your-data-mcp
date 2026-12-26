import { Worker } from 'node:worker_threads';
import workerCode from '../../build/gen/worker.txt';
import { checkReadOnly, normalizeSql } from '../lib/sql';
import type { QueryResult, TableInfo } from '../lib/types';
import type { Reply, Request, Source } from '../worker/protocol';

/** A problem with a query that the assistant can read and fix. */
export class QueryError extends Error {}

type Work = Request extends infer R ? (R extends unknown ? Omit<R, 'id'> : never) : never;

/**
 * Owns the SQLite worker thread. One request runs at a time. When one takes too
 * long the thread is stopped, and the next request starts a fresh one.
 */
export class Engine {
  private worker: Worker | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private nextId = 1;
  private tables: Promise<TableInfo[]> | null = null;

  constructor(
    private readonly source: Source,
    private readonly timeoutMs = 5000,
  ) {}

  async query(sql: string, maxRows: number): Promise<QueryResult> {
    const refusal = checkReadOnly(sql);
    if (refusal) throw new QueryError(refusal);
    try {
      return (await this.enqueue({ op: 'query', sql: normalizeSql(sql), maxRows })) as QueryResult;
    } catch (err) {
      throw await this.withHint(err);
    }
  }

  /** The schema never changes, so it is read once. */
  schema(): Promise<TableInfo[]> {
    this.tables ??= (this.enqueue({ op: 'schema' }) as Promise<TableInfo[]>).catch((err) => {
      this.tables = null;
      throw err;
    });
    return this.tables;
  }

  async close(): Promise<void> {
    await this.worker?.terminate();
    this.worker = null;
  }

  /** Adds the real names to a "no such column" error, so one retry is enough. */
  private async withHint(err: unknown): Promise<unknown> {
    if (!(err instanceof QueryError) || !/no such (table|column)/i.test(err.message)) return err;
    const tables = await this.schema().catch(() => []);
    const names = tables.map((t) => `${t.name}(${t.columns.map((c) => c.name).join(', ')})`);
    return new QueryError(`${err.message}. Available tables: ${names.join('; ')}`);
  }

  private enqueue(work: Work): Promise<unknown> {
    const run = this.queue.then(() => this.run(work));
    this.queue = run.catch(() => {});
    return run;
  }

  private run(work: Work): Promise<unknown> {
    const id = this.nextId++;
    const worker = (this.worker ??= this.start());
    return new Promise((resolve, reject) => {
      const finish = (settle: () => void) => {
        clearTimeout(timer);
        worker.off('message', onMessage).off('error', onError).off('exit', onExit);
        settle();
      };
      const discard = () => {
        if (this.worker === worker) this.worker = null;
        void worker.terminate();
      };
      const onMessage = (reply: Reply) => {
        if (reply.id !== id) return;
        finish(() => (reply.ok ? resolve(reply.result) : reject(new QueryError(reply.message))));
      };
      const onError = (err: Error) => {
        discard();
        finish(() => reject(new QueryError(`The database stopped unexpectedly: ${err.message}`)));
      };
      const onExit = () => {
        discard();
        finish(() => reject(new QueryError('The database stopped unexpectedly. Try again.')));
      };
      const timer = setTimeout(() => {
        discard();
        finish(() =>
          reject(new QueryError(`The query was stopped after ${this.timeoutMs / 1000} seconds. Add filters, or check for a join without a condition.`)),
        );
      }, this.timeoutMs);
      worker.on('message', onMessage).on('error', onError).on('exit', onExit);
      worker.postMessage({ ...work, id } satisfies Request);
    });
  }

  private start(): Worker {
    const worker = new Worker(workerCode, { eval: true, workerData: this.source });
    // An idle database must not keep the process alive.
    worker.unref();
    // Without a listener, an error between requests would crash the process.
    worker.on('error', () => {
      if (this.worker === worker) this.worker = null;
    });
    return worker;
  }
}
