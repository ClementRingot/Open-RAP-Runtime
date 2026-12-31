/**
 * The managed RAP runtime of a generated application: the transpiled behavior pools, the EML
 * kernel and the LUWs.
 *
 * ABAP runs one LUW at a time (decision D11: the runtime of @abaplint/runtime has a global state,
 * sy-* and static attributes); the calls made by a LUW's own handlers are re-entrant because they
 * run inside it (AsyncLocalStorage carries the LUW).
 */

import { url as inspectorUrl } from "node:inspector";
import { AsyncLocalStorage } from "node:async_hooks";
import { sql, type ControlledTransaction, type Kysely } from "kysely";
import type { Model } from "@open-rap/model";
import type { CanonicalValue } from "../values.js";
import { abapSqlSchema } from "../db/abap-schema.js";
import { AbapBridge, abapLanguage, loadAbap, setSystemFields, timeZoneSettings } from "../abap/bridge.js";
import { abapGlobal } from "../abap/convert.js";
import { installDebugViews } from "../abap/debug-views.js";
import type { SimulatedDraws } from "../abap/number-ranges.js";
import { AbapSqlClient } from "../abap/sql.js";
import type { BoDoubles, BufferDouble, MockCall, MockDouble } from "../abap/bo-doubles.js";
import type { TestEnvironments } from "../abap/test-doubles.js";
import type { UnitTestRecorder } from "../abap/unit.js";
import type { HttpServiceCall } from "../abap/http-services.js";
import { Authorizations } from "../auth/authorizations.js";
import type { User } from "../auth/user.js";
import { BoModel } from "./bo.js";
import { installKernel } from "./kernel.js";
import { Transaction, type TransactionServices } from "./transaction.js";
import { Responses, type AccessMode } from "./types.js";

/** An EML statement being executed (between ZRAP_EML=>begin and =>end). */
export interface Statement {
  bdef: string;
  mode: AccessMode;
  responses: Responses;
  /** The statement changes instances (MODIFY ENTITIES). */
  modifies?: boolean;
  /** D194: the test double of the business object, and the statement as a mock records it. */
  double?: BufferDouble | MockDouble;
  mock?: MockCall;
}

/** Work to do once the LUW is committed (background processes, mails, D41). */
export type AfterCommit = (luw: { db: Kysely<unknown>; user: User; language: string }) => Promise<void>;

/** A LUW of a background process (bgPF, D41): controlled (if_bgmc_op_single) or not. */
export interface BackgroundLuw {
  controlled: boolean;
  /** COMMIT ENTITIES ran (the save sequence). */
  committed: boolean;
  /** ROLLBACK ENTITIES ran: the LUW is rolled back at the end of the operation. */
  rolledBack: boolean;
  /** The responses of the last COMMIT ENTITIES, for RESPONSE OF. */
  responses?: Responses;
  /** D150: between COMMIT ENTITIES BEGIN and COMMIT ENTITIES END (CONVERT KEY is allowed). */
  commitBlock?: boolean;
  /**
   * D185: an ABAP Unit test runs. COMMIT ENTITIES and ROLLBACK ENTITIES end a LUW as often as the
   * test wants, inside the transaction of the test class (savepoint `rapt_luw`).
   */
  unit?: { recorder: UnitTestRecorder; environments: TestEnvironments; boDoubles: BoDoubles };
  /** D212: the code ends its LUWs itself. */
  session?: AbapSession;
}

/**
 * An ABAP session (D212, the handler class of an HTTP service): the code ends its LUWs itself, as
 * often as it wants, each one a database transaction.
 */
export interface AbapSession {
  /** Commits the LUW, starts the work registered in it, and opens the next one. */
  commit(): Promise<void>;
  /** Rolls the LUW back, and opens the next one. */
  rollback(): Promise<void>;
  /** MODIFY ENTITIES ran since the last commit or rollback. */
  modified: boolean;
}

export interface LuwContext {
  tx: Transaction;
  user: User;
  language: string;
  statements: Statement[];
  afterCommit: AfterCommit[];
  /** Work started when the LUW ends, committed or rolled back (a refresh token the provider replaced, D123). */
  afterEnd: AfterCommit[];
  background?: BackgroundLuw;
  /** D212: the request an HTTP service answers. */
  http?: HttpServiceCall;
  /** The application job that runs in the LUW (D135): get_job_runtime_info and its parameter values. */
  job?: JobLuw;
  /** D160, step 4: the components whose release the LUW checked, at its first EML on them. */
  releases?: Set<string>;
  /** D208: in the simulation of the logic on a draft, the numbers drawn, kept after its rollback. */
  simulatedDraws?: SimulatedDraws;
  /** The host variables of the expressions of the next SELECT, as SQL (D217). */
  sqlValues?: Map<string, string>;
  /** The parameters of the view entities of the next SELECT, by the setting the views read (D224). */
  sqlParameters?: Map<string, string>;
  /** The actual parameters given so far, by view entity. */
  sqlViews?: Map<string, Map<string, CanonicalValue>>;
}

/** An application job that runs (D135). */
export interface JobLuw {
  name: string;
  count: string;
  catalog: string;
  template: string;
  values: Array<{ name: string; sign: string; option: string; low: string; high: string }>;
}

export class RapRuntime {
  public readonly bo: BoModel;
  public readonly bridge: AbapBridge;
  /** The authorizations of the users: AUTHORITY-CHECK (D34); the roles of the model by default. */
  public authorizations: Authorizations;
  private readonly storage = new AsyncLocalStorage<LuwContext>();
  private tail: Promise<unknown> = Promise.resolve();
  private lastMicros = 0n;
  /** Reads the instances of custom entities (D43), set by the OData reads of the application. */
  public customRead?: TransactionServices["customRead"];
  /** Work started after commits that has not ended yet (see idle). */
  private readonly pending = new Set<Promise<void>>();

  private constructor(public readonly model: Model) {
    this.bo = new BoModel(model);
    this.bridge = new AbapBridge(this.bo, model.messageClasses);
    // D110: %is_draft of the rows given to the handlers, by the kind of the running transaction
    this.bridge.draftMode = () => this.storage.getStore()?.tx.draft === true;
    this.authorizations = new Authorizations(model.authorizations);
  }

  /**
   * Loads the transpiled behavior pools of the model (`abap/` folder), installs the kernel and the
   * database of the ABAP SQL (decision D26) and the texts of the message classes (MESSAGE … INTO).
   */
  public static async load(model: Model, abapDir: string): Promise<RapRuntime> {
    await loadAbap(abapDir, model.abap?.modules[0] ?? "init.mjs");
    const runtime = new RapRuntime(model);
    installKernel(runtime);
    const abap = abapGlobal();
    // D219: a debugger is open (rapt dev --inspect, node --inspect)
    if (inspectorUrl() !== undefined) {
      installDebugViews();
    }
    abap.dbo.schemaPrefix = abapSqlSchema();
    abap.context.databaseConnections["DEFAULT"] = new AbapSqlClient(() => {
      const context = runtime.storage.getStore();
      if (context === undefined) {
        throw new Error("ABAP SQL outside of a RAP transaction");
      }
      const unit = context.background?.unit;
      const session = context.background?.session;
      return {
        db: context.tx.db,
        writable: context.tx.inSaver,
        ...(context.sqlValues === undefined ? {} : { values: context.sqlValues }),
        ...(context.sqlParameters === undefined ? {} : { parameters: { settings: context.sqlParameters, views: context.sqlViews } }),
        // D212: COMMIT WORK and ROLLBACK WORK of the handler class of an HTTP service
        ...(session === undefined ? {} : { session: { commit: () => runtime.commitSession(), rollback: () => session.rollback() } }),
        // D185: COMMIT WORK and ROLLBACK WORK of a test, inside the transaction of its class
        ...(unit === undefined ? {} : { unit: { commit: () => runtime.commitWork(), rollback: () => runtime.rollbackWork(), source: (name) => unit.environments.abapSource(name) } }),
      };
    });
    abap.MSAG = model.messageClasses;
    return runtime;
  }

  /** Whether the caller runs in a LUW (ABAP code, the RAP runtime). */
  public inLuw(): boolean {
    return this.storage.getStore() !== undefined;
  }

  /** The LUW of the running ABAP code. */
  public context(): LuwContext {
    const context = this.storage.getStore();
    if (context === undefined) {
      throw new Error("EML outside of a RAP transaction");
    }
    return context;
  }

  /** Time stamps of the administrative fields: ISO UTC with microseconds, strictly increasing. */
  public now(): string {
    let micros = BigInt(Date.now()) * 1000n;
    if (micros <= this.lastMicros) {
      micros = this.lastMicros + 1n;
    }
    this.lastMicros = micros;
    const iso = new Date(Number(micros / 1000n)).toISOString();
    return `${iso.slice(0, 23)}${String(micros % 1000n).padStart(3, "0")}Z`;
  }

  /**
   * Runs `fn` in a new LUW: one database transaction (committed when `fn` returns, rolled back when
   * it throws), ABAP serialized with the other LUWs. After the commit, the work the LUW registered
   * (background processes, mails) starts, each in its own LUW.
   */
  public async transaction<T>(db: Kysely<unknown>, user: User, language: string, fn: (tx: Transaction) => Promise<T>, options: { background?: BackgroundLuw; job?: JobLuw } = {}): Promise<T> {
    const afterCommit: AfterCommit[] = [];
    const afterEnd: AfterCommit[] = [];
    const run = async (): Promise<T> =>
      db.transaction().execute(async (trx) => {
        // D103, D131: the user, the language and the time zone of the LUW for the views that read $session
        await sql`SELECT set_config('rapt.user', ${user.abapName}, true), set_config('rapt.language', ${abapLanguage(language)}, true), ${sql.join(timeZoneSettings(user))}`.execute(trx);
        const tx = this.newTransaction(trx as unknown as Kysely<unknown>, user);
        if (options.background !== undefined && !options.background.controlled) {
          // a transactionally uncontrolled operation may write the database at any time
          tx.inSaver = true;
        }
        const context: LuwContext = { tx, user, language, statements: [], afterCommit, afterEnd, ...(options.background === undefined ? {} : { background: options.background }), ...(options.job === undefined ? {} : { job: options.job }) };
        return this.storage.run(context, async () => {
          setSystemFields(user, language);
          return fn(tx);
        });
      });
    const result = this.tail.then(run, run);
    this.tail = result.catch(() => undefined);
    let value: T;
    try {
      value = await result;
    } finally {
      for (const work of afterEnd) {
        this.start(() => work({ db, user, language }));
      }
    }
    for (const work of afterCommit) {
      this.start(() => work({ db, user, language }));
    }
    return value;
  }

  /**
   * Runs `fn` in an ABAP session (D212): it ends its LUWs itself. At its end, the database changes
   * it did not commit are committed, as SAP does before an HTTP response; the changes of business
   * objects without COMMIT ENTITIES are lost (`unsaved`), and so is the work that waited for a
   * commit. When `fn` throws, only what it committed stays. ABAP is serialized as in `transaction`.
   */
  public async session(db: Kysely<unknown>, user: User, language: string, http: HttpServiceCall, fn: () => Promise<void>): Promise<{ unsaved: boolean }> {
    const run = async (): Promise<{ unsaved: boolean }> => {
      const open = async (): Promise<ControlledTransaction<unknown>> => {
        const opened = await db.startTransaction().execute();
        try {
          await sql`SELECT set_config('rapt.user', ${user.abapName}, true), set_config('rapt.language', ${abapLanguage(language)}, true), ${sql.join(timeZoneSettings(user))}`.execute(opened);
        } catch (error) {
          await opened.rollback().execute();
          throw error;
        }
        return opened;
      };
      const buffer = (): Transaction => {
        const tx = this.newTransaction(trx as unknown as Kysely<unknown>, user);
        // the class may write its own tables at any time
        tx.inSaver = true;
        return tx;
      };
      const start = (works: AfterCommit[]): void => {
        for (const work of works.splice(0)) {
          this.start(() => work({ db, user, language }));
        }
      };
      let trx = await open();
      const next = async (): Promise<void> => {
        session.modified = false;
        trx = await open();
        context.tx = buffer();
      };
      const session: AbapSession = {
        modified: false,
        commit: async () => {
          await trx.commit().execute();
          start(context.afterCommit);
          start(context.afterEnd);
          await next();
        },
        rollback: async () => {
          await trx.rollback().execute();
          context.afterCommit.length = 0;
          start(context.afterEnd);
          await next();
        },
      };
      const context: LuwContext = { tx: buffer(), user, language, statements: [], afterCommit: [], afterEnd: [], http, background: { controlled: false, committed: false, rolledBack: false, session } };
      try {
        await this.storage.run(context, async () => {
          setSystemFields(user, language);
          await fn();
        });
        await trx.commit().execute();
        return { unsaved: session.modified || context.afterCommit.length > 0 };
      } catch (error) {
        if (!trx.isCommitted && !trx.isRolledBack) {
          await trx.rollback().execute();
        }
        throw error;
      } finally {
        start(context.afterEnd);
      }
    };
    const result = this.tail.then(run, run);
    this.tail = result.catch(() => undefined);
    return result;
  }

  /** D212: COMMIT WORK of a session: the save sequence of the business objects, then the commit. */
  private async commitSession(): Promise<void> {
    const context = this.context();
    const responses = await context.tx.save();
    if (responses.hasFailed) {
      throw new Error(`COMMIT WORK: the save sequence failed (${responses.reported.map((r) => r.message.text).join("; ") || "failed instances"}); COMMIT ENTITIES gives its responses`);
    }
    await context.background?.session?.commit();
  }

  private newTransaction(db: Kysely<unknown>, user: User): Transaction {
    const services: TransactionServices = { bo: this.bo, bridge: this.bridge, now: () => this.now() };
    if (this.customRead !== undefined) {
      services.customRead = this.customRead;
    }
    return new Transaction(services, db, user);
  }

  /** D185: an empty transactional buffer for the running ABAP code, on the same database transaction. */
  public renewTransaction(): void {
    const context = this.context();
    const inSaver = context.tx.inSaver;
    context.tx = this.newTransaction(context.tx.db, context.user);
    context.tx.inSaver = inSaver;
    context.tx.doubles = context.background?.unit?.environments;
  }

  /** D185: ends the LUW of a test: what it wrote stays for the rest of the test. */
  public async commitWork(): Promise<void> {
    const context = this.context();
    await sql`SAVEPOINT rapt_luw`.execute(context.tx.db);
    context.background?.unit?.environments.savepoint("luw");
    // the work after the commit (background processes, events, e-mails, jobs) does not start
    context.afterCommit.length = 0;
  }

  /** D185: undoes the LUW of a test since its last commit, the transactional buffer included. */
  public async rollbackWork(): Promise<void> {
    const context = this.context();
    await sql`ROLLBACK TO SAVEPOINT rapt_luw`.execute(context.tx.db);
    await context.background?.unit?.environments.rolledBack("luw");
    context.afterCommit.length = 0;
    this.renewTransaction();
  }

  /**
   * A transaction of its own on the database connection of the running LUW, with an empty buffer
   * (D81): the logic of the BO runs on a draft held in that buffer; it never saves. The handlers
   * it calls see it through the context of the LUW. `simulatedDraws`: what `fn` does in the
   * database is rolled back, except the numbers it draws (D208).
   */
  public async shadow<T>(db: Kysely<unknown>, user: User, fn: (tx: Transaction) => Promise<T>, simulatedDraws?: SimulatedDraws): Promise<T> {
    const current = this.context();
    const tx = this.newTransaction(db, user);
    tx.draft = true;
    tx.doubles = current.tx.doubles;
    return this.storage.run({ ...current, tx, ...(simulatedDraws === undefined ? {} : { simulatedDraws }) }, () => fn(tx));
  }

  /** Starts work after the current request (its failure is the work's own business). */
  private start(work: () => Promise<void>): void {
    const promise: Promise<void> = new Promise<void>((resolve) => setImmediate(resolve))
      .then(work)
      .catch((error: unknown) => {
        process.stderr.write(`open-rap-runtime: background work failed: ${(error as Error).stack ?? String(error)}\n`);
      })
      .finally(() => this.pending.delete(promise));
    this.pending.add(promise);
  }

  /** Resolves when the work started after commits has ended (tests, shutdown). */
  public async idle(): Promise<void> {
    while (this.pending.size > 0) {
      await Promise.all([...this.pending]);
    }
  }
}
