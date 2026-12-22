/**
 * The drafts nobody resumes (D200): a draft not changed for 28 days is discarded, with the drafts
 * of its compositions, its messages and its users. At the start of the application, then once a
 * day. The active instances are never touched.
 */

import { DRAFT_LIFETIME_DAYS, type Model } from "@open-rap/model";
import { sql, type Kysely } from "kysely";

const DAY = 24 * 60 * 60 * 1000;

/** The draft tables of the business objects of the application, per root entity. */
function draftTables(model: Model): Map<string, string[]> {
  const tables = new Map<string, string[]>();
  for (const behavior of model.behaviors) {
    // D160: the drafts of a component are in its schema: its own application discards them
    if (behavior.component !== undefined) continue;
    const drafts = behavior.entities.flatMap((e) => (e.draftTable === undefined ? [] : [e.draftTable]));
    const root = behavior.entities.find((e) => e.root);
    if (root !== undefined && drafts.length > 0) {
      tables.set(root.entity, drafts);
    }
  }
  return tables;
}

/** Discards the drafts not changed for 28 days; the number discarded. */
export async function discardOldDrafts(model: Model, db: Kysely<unknown>): Promise<number> {
  let discarded = 0;
  for (const [root, tables] of draftTables(model)) {
    discarded += await db.transaction().execute(async (tx) => {
      // a draft being resumed, or discarded by another instance of the application, is left alone
      const { rows } = await sql<{ DraftUUID: string }>`SELECT "DraftUUID" FROM "rapt_draft_admin"
        WHERE "RootEntity" = ${root} AND "LastChangeDateTime" <= now() - make_interval(days => ${DRAFT_LIFETIME_DAYS})
        FOR UPDATE SKIP LOCKED`.execute(tx);
      if (rows.length === 0) return 0;
      const drafts = sql.join(rows.map((r) => sql`${r.DraftUUID}::uuid`));
      for (const table of [...tables, "rapt_draft_message", "rapt_draft_user", "rapt_draft_admin"]) {
        await sql`DELETE FROM ${sql.table(table)} WHERE "DraftUUID" IN (${drafts})`.execute(tx);
      }
      return rows.length;
    });
  }
  return discarded;
}

/** Discards the old drafts now, then every day; the function that stops it. */
export function startDraftCleanup(model: Model, db: Kysely<unknown>): () => Promise<void> {
  if (draftTables(model).size === 0) {
    return async () => undefined;
  }
  let running = Promise.resolve();
  const run = (): void => {
    running = running.then(async () => {
      try {
        const n = await discardOldDrafts(model, db);
        if (n > 0) {
          process.stderr.write(`open-rap-runtime: ${n} ${n === 1 ? "draft" : "drafts"} not changed for ${DRAFT_LIFETIME_DAYS} days discarded\n`);
        }
      } catch (error) {
        process.stderr.write(`open-rap-runtime: the old drafts could not be discarded: ${(error as Error).message}\n`);
      }
    });
  };
  const timer = setInterval(run, DAY);
  timer.unref();
  run();
  return () => {
    clearInterval(timer);
    return running;
  };
}
