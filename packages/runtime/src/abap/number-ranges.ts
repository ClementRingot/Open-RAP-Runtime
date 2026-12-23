/**
 * The draw of a number of a number range (cl_numberrange_runtime=>number_get), in the database
 * transaction of the LUW. A number is given once, whatever happens to the logic that drew it:
 *
 * - the draws of one interval wait for each other, in all the instances of the server;
 * - the simulation of the BO logic on a draft (D81) is rolled back to a savepoint, the draws are
 *   kept (D208): the draft has the number.
 */

import { sql, type Kysely } from "kysely";

/** An interval, in the table of the application or of a component (D160). */
export interface NumberInterval {
  table: string;
  object: string;
  subobject: string;
  nr: string;
  toyear: string;
}

export interface NumberDraw {
  /** The last number drawn; undefined: no number is left. */
  last?: bigint;
  /** How many numbers were drawn: less than the quantity at the end of the interval. */
  returned: number;
  /** The last number of the interval. */
  to: bigint;
}

const intervalId = (i: NumberInterval): string => JSON.stringify([i.object, i.subobject, i.nr, i.toyear]);
const lockKey = (i: NumberInterval) => sql`hashtextextended(${`rapt_number_range ${intervalId(i)}`}, 0)`;
const where = (i: NumberInterval) => sql`nr_object = ${i.object} AND nr_subobject = ${i.subobject} AND nr_interval = ${i.nr} AND nr_toyear = ${i.toyear}`;

/** An interval that is not configured (rapt/number-ranges.json): created from 1 in enhanced mode (D97). */
async function createInterval(db: Kysely<unknown>, i: NumberInterval): Promise<void> {
  await sql`INSERT INTO ${sql.table(i.table)} (nr_object, nr_subobject, nr_interval, nr_toyear, from_number, to_number)
    VALUES (${i.object}, ${i.subobject}, ${i.nr}, ${i.toyear}, 1, 99999999999999999999)
    ON CONFLICT DO NOTHING`.execute(db);
}

/**
 * The draws of a simulation that will be rolled back. The rollback to the savepoint also releases
 * the row locks: another instance of the server could draw the same number before `keep` writes it
 * again. A session lock, that no rollback releases, holds the interval until then.
 */
export class SimulatedDraws {
  private readonly intervals = new Map<string, { interval: NumberInterval; create: boolean; last?: bigint }>();

  public async lock(db: Kysely<unknown>, interval: NumberInterval, create: boolean): Promise<void> {
    const id = intervalId(interval);
    if (!this.intervals.has(id)) {
      await sql`SELECT pg_advisory_lock(${lockKey(interval)})`.execute(db);
      this.intervals.set(id, { interval, create });
    }
  }

  public drawn(interval: NumberInterval, last: bigint): void {
    (this.intervals.get(intervalId(interval)) as { last?: bigint }).last = last;
  }

  /** After the rollback: writes the numbers drawn again, and releases the intervals. */
  public async keep(db: Kysely<unknown>): Promise<void> {
    const intervals = [...this.intervals.values()];
    this.intervals.clear();
    for (const { interval, create, last } of intervals) {
      if (last !== undefined) {
        if (create) {
          await createInterval(db, interval);
        }
        await sql`UPDATE ${sql.table(interval.table)} SET current_number = ${last.toString()}::numeric WHERE ${where(interval)}`.execute(db);
      }
      await sql`SELECT pg_advisory_unlock(${lockKey(interval)})`.execute(db);
    }
  }
}

/** Draws `quantity` numbers; undefined: the interval does not exist. */
export async function drawNumbers(db: Kysely<unknown>, interval: NumberInterval, quantity: number, options: { create?: boolean; simulated?: SimulatedDraws | undefined } = {}): Promise<NumberDraw | undefined> {
  const create = options.create === true;
  if (options.simulated === undefined) {
    await sql`SELECT pg_advisory_xact_lock(${lockKey(interval)})`.execute(db);
  } else {
    await options.simulated.lock(db, interval, create);
  }
  if (create) {
    await createInterval(db, interval);
  }
  const { rows } = await sql<{ current_number: string | null; from_number: string; to_number: string }>`SELECT current_number::text, from_number::text, to_number::text
    FROM ${sql.table(interval.table)} WHERE ${where(interval)} FOR UPDATE`.execute(db);
  const row = rows[0];
  if (row === undefined) {
    return undefined;
  }
  const to = BigInt(row.to_number);
  const current = row.current_number === null ? BigInt(row.from_number) - 1n : BigInt(row.current_number);
  if (current >= to) {
    return { returned: 0, to };
  }
  const last = current + BigInt(quantity) > to ? to : current + BigInt(quantity);
  await sql`UPDATE ${sql.table(interval.table)} SET current_number = ${last.toString()}::numeric WHERE ${where(interval)}`.execute(db);
  options.simulated?.drawn(interval, last);
  return { last, returned: Number(last - current), to };
}
