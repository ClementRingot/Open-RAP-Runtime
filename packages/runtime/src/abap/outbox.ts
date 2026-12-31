/**
 * The work after a commit that is still to do (D230): the background processes, the RAP events and
 * the e-mails are rows written in the LUW that asked for them. The application does the work right
 * after the commit; this loop does what is left, when the application stopped before, or when a
 * retry is due. Several instances may run it: each row is taken by one of them.
 *
 * It looks at the start of the application, every OUTBOX_POLL_SECONDS seconds (30 by default;
 * OUTBOX=off: never in this instance), and when a retry it knows is due.
 */

import type { Kysely } from "kysely";
import type { RapRuntime } from "../rap/runtime.js";

/** Seconds the application that wrote a row has to begin its work before another may take it. */
export const HANDOVER_SECONDS = 60;

type Resume = (runtime: RapRuntime, db: Kysely<unknown>) => Promise<void>;

const resumers: Array<{ needed: (runtime: RapRuntime) => boolean; resume: Resume }> = [];
const timers = new WeakMap<RapRuntime, Set<NodeJS.Timeout>>();
const running = new WeakMap<RapRuntime, Promise<void>>();

/** Declares how one kind of work goes on. */
export function registerOutbox(needed: (runtime: RapRuntime) => boolean, resume: Resume): void {
  resumers.push({ needed, resume });
}

/** Does the work that is due, one kind after the other. */
export function runOutbox(runtime: RapRuntime, db: Kysely<unknown>): Promise<void> {
  const current = (running.get(runtime) ?? Promise.resolve()).then(async () => {
    for (const { needed, resume } of resumers) {
      if (!needed(runtime)) continue;
      try {
        await resume(runtime, db);
      } catch (error) {
        process.stderr.write(`open-rap-runtime: the work left after a commit could not go on: ${error instanceof Error ? error.message : String(error)}\n`);
      }
    }
  });
  running.set(runtime, current);
  return current;
}

/** A retry is due in some seconds: look then, without waiting for the next round. */
export function wakeOutbox(runtime: RapRuntime, db: Kysely<unknown>, seconds: number): void {
  const set = timers.get(runtime);
  // the loop does not run in this instance: another one, or the next start, takes the row
  if (set === undefined) return;
  const timer = setTimeout(() => {
    set.delete(timer);
    void runOutbox(runtime, db);
  }, Math.min(seconds, 86_400) * 1000 + 50);
  timer.unref();
  set.add(timer);
}

export function startOutbox(runtime: RapRuntime, db: Kysely<unknown>, env: NodeJS.ProcessEnv = process.env): () => Promise<void> {
  if (env["OUTBOX"] === "off" || !resumers.some((r) => r.needed(runtime))) {
    return async () => undefined;
  }
  const seconds = Number(env["OUTBOX_POLL_SECONDS"] ?? "30");
  const set = new Set<NodeJS.Timeout>();
  timers.set(runtime, set);
  const interval = setInterval(() => void runOutbox(runtime, db), (Number.isFinite(seconds) && seconds > 0 ? seconds : 30) * 1000);
  interval.unref();
  void runOutbox(runtime, db);
  return async () => {
    clearInterval(interval);
    for (const timer of set) clearTimeout(timer);
    timers.delete(runtime);
    await running.get(runtime);
  };
}

/** The seconds before the next attempt of a delivery to another system: 1, 5, 15 minutes, then 1 hour. */
const DELAYS = [60, 300, 900, 3600];
/** The attempts of a delivery: the first one, and one after each delay. */
export const DELIVERY_ATTEMPTS = DELAYS.length + 1;
export const retryDelay = (attempts: number): number => DELAYS[Math.min(attempts, DELAYS.length) - 1] ?? 60;
