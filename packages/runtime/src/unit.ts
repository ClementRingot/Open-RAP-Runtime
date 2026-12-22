/**
 * The runner of ABAP Unit (decision D185), used by `rapt test`: the tests of `abap/tests.json` on a
 * fresh database in memory (never the one of DATABASE_URL), with the schema and the seed data of
 * the application.
 *
 * Each test class runs in one database transaction, always rolled back: the changes of its
 * class_setup stay for its test methods, those of a method (saved by COMMIT ENTITIES or not) are
 * undone after it.
 */

import { existsSync, readFileSync } from "node:fs";
import { SourceMap } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { sql, type Kysely } from "kysely";
import type { Model, UnitTestAlert, UnitTestClass, UnitTestMethod, UnitTestPlan, UnitTestReport, UnitTestResult, UnitTestStatus } from "@open-rap/model";
import { setSystemFields } from "./abap/bridge.js";
import { abapGlobal, type AbapData } from "./abap/convert.js";
import { BoDoubles } from "./abap/bo-doubles.js";
import { TestEnvironments, type TestSavepoint } from "./abap/test-doubles.js";
import { UnitStop, type UnitQuit, type UnitTestRecorder } from "./abap/unit.js";
import { Authorizations } from "./auth/authorizations.js";
import { authFromEnvironment } from "./auth/environment.js";
import { developmentUser, type User } from "./auth/user.js";
import { applySchema, embeddedDatabase, type Database } from "./db/database.js";
import { applySeed } from "./db/seed.js";
import { RapRuntime, type BackgroundLuw } from "./rap/runtime.js";

export interface UnitTestOptions {
  /** The generated application, built with its tests. */
  dir: string;
  /** Only the tests whose `CLASS_POOL=>TEST_CLASS->METHOD` contains one of the texts (upper or lower case); none: all of them. */
  filter?: string | readonly string[];
  /** Default: process.env (DEV_USER, DEV_ROLES, DEV_ATTRIBUTES, USER_TIME_ZONE). */
  env?: Record<string, string | undefined>;
}

/** Undoes the changes of a test class. */
class ClassDone extends Error {}

/** Deep enough for an exception raised far below the test. */
const STACK_FRAMES = 200;

export async function runUnitTests(options: UnitTestOptions): Promise<UnitTestReport> {
  const dir = path.resolve(options.dir);
  const env = options.env ?? process.env;
  const plan = JSON.parse(readFileSync(path.join(dir, "abap", "tests.json"), "utf8")) as UnitTestPlan;
  const filter = (typeof options.filter === "string" ? [options.filter] : (options.filter ?? [])).map((f) => f.toUpperCase());
  const classes = plan.classes.map((c) => ({ ...c, methods: c.methods.filter((m) => filter.length === 0 || filter.some((f) => `${c.object}=>${c.class}->${m.name}`.includes(f))) })).filter((c) => c.methods.length > 0);
  if (classes.length === 0) {
    return { tests: [] };
  }
  const model = JSON.parse(readFileSync(path.join(dir, "model", "model.json"), "utf8")) as Model;
  const authorizations = new Authorizations(model.authorizations);
  const auth = authFromEnvironment({ ...env, AUTH_MODE: "none" }, "http://localhost/", authorizations.claims());
  const user = auth.mode === "none" ? developmentUser(auth.user, auth.roles, auth.attributes, auth.timeZone) : developmentUser();
  const db = await embeddedDatabase();
  const stackTraceLimit = Error.stackTraceLimit;
  try {
    await createComponents(db, path.join(dir, "components"));
    await applySchema(db, readFileSync(path.join(dir, "db", "schema.sql"), "utf8"));
    await applySeed(db, model, dir);
    const rap = await RapRuntime.load(model, path.join(dir, "abap"));
    rap.authorizations = authorizations;
    Error.stackTraceLimit = Math.max(stackTraceLimit, STACK_FRAMES);
    const runner = new UnitTestRunner(rap, db, user, path.join(dir, "abap"), plan);
    return { tests: await runner.run(classes) };
  } finally {
    Error.stackTraceLimit = stackTraceLimit;
    await db.destroy();
  }
}

/** D159: the components of the workspace the application reads, each in the schema of its name. */
async function createComponents(db: Database, dir: string): Promise<void> {
  const list = path.join(dir, "components.json");
  const names = existsSync(list) ? (JSON.parse(readFileSync(list, "utf8")) as string[]) : [];
  for (const name of names) {
    const component = path.join(dir, name);
    await sql`CREATE SCHEMA ${sql.id(name)}`.execute(db);
    await sql`SET search_path TO ${sql.id(name)}`.execute(db);
    await applySchema(db, readFileSync(path.join(component, "db", "schema.sql"), "utf8"));
    await applySeed(db, JSON.parse(readFileSync(path.join(component, "model", "model.json"), "utf8")) as Model, component);
  }
  if (names.length > 0) {
    await sql`SET search_path TO public`.execute(db);
  }
}

interface MapEntry {
  generatedLine?: number;
  originalSource?: string;
  originalLine?: number;
}

/** The ABAP line of an error, through the source maps of the generated modules. */
export class SourcePositions {
  private readonly maps = new Map<string, SourceMap | undefined>();
  private readonly originals: Map<string, string>;
  private readonly statements: Map<string, Array<[number, number]>>;

  public constructor(
    private readonly abapDir: string,
    plan: Pick<UnitTestPlan, "sources" | "statements">,
  ) {
    this.originals = new Map(Object.entries(plan.sources).map(([name, original]) => [name.toLowerCase(), original]));
    this.statements = new Map(Object.entries(plan.statements).map(([name, lines]) => [name.toLowerCase(), lines]));
  }

  /** The topmost line of the stack that is in a source of the project. */
  public of(error: { stack?: unknown }): { file: string; line: number } | undefined {
    for (const frame of String(error.stack ?? "").split("\n")) {
      const match = /((?:file:\/\/|[A-Za-z]:[\\/]|\/)[^()]*?):(\d+):(\d+)\)?$/.exec(frame.trim());
      if (match === null) {
        continue;
      }
      const position = this.original(match[1] as string, Number(match[2]), Number(match[3]));
      if (position !== undefined) {
        return position;
      }
    }
    return undefined;
  }

  private original(location: string, line: number, column: number): { file: string; line: number } | undefined {
    const file = (location.startsWith("file://") ? fileURLToPath(location.replace(/[?#].*$/, "")) : location).replace(/[?].*$/, "");
    const name = path.basename(file);
    if (name.endsWith(".abap")) {
      // Node.js already applied the source maps (--enable-source-maps)
      return this.position(name, line);
    }
    if (!name.endsWith(".mjs") || path.resolve(path.dirname(file)) !== path.resolve(this.abapDir)) {
      return undefined;
    }
    const map = this.map(name);
    let entry = map?.findEntry(line - 1, column - 1) as MapEntry | undefined;
    if (entry?.generatedLine !== line - 1) {
      // the call starts before the first position the transpiler gives on this line
      entry = map?.findEntry(line - 1, Number.MAX_SAFE_INTEGER) as MapEntry | undefined;
    }
    if (entry?.originalSource === undefined || entry.originalLine === undefined) {
      return undefined;
    }
    return this.position(decodeURIComponent(path.posix.basename(entry.originalSource)), entry.originalLine + 1);
  }

  /** The statement of a line of a compiled source, at its first line, in the source of the project. */
  private position(source: string, line: number): { file: string; line: number } | undefined {
    const file = this.originals.get(source.toLowerCase());
    const statement = this.statements.get(source.toLowerCase())?.find(([first, last]) => first <= line && line <= last);
    return file === undefined ? undefined : { file, line: statement?.[0] ?? line };
  }

  private map(module: string): SourceMap | undefined {
    if (!this.maps.has(module)) {
      const file = path.join(this.abapDir, `${module}.map`);
      this.maps.set(module, existsSync(file) ? new SourceMap(JSON.parse(readFileSync(file, "utf8")) as ConstructorParameters<typeof SourceMap>[0]) : undefined);
    }
    return this.maps.get(module);
  }
}

/** How a part of a test (its fixture, its method) ended. */
interface Outcome {
  status: UnitTestStatus;
  alerts: UnitTestAlert[];
  quit?: UnitQuit;
}

const PASSED: Outcome = { status: "passed", alerts: [] };

/** The more serious of two outcomes, with the alerts of both. */
function merge(first: Outcome, second: Outcome): Outcome {
  const order: UnitTestStatus[] = ["passed", "skipped", "failed", "error"];
  const quits: Array<UnitQuit | undefined> = [undefined, "test", "class", "program"];
  const quit = quits.indexOf(first.quit) >= quits.indexOf(second.quit) ? first.quit : second.quit;
  return {
    status: order.indexOf(first.status) >= order.indexOf(second.status) ? first.status : second.status,
    alerts: [...first.alerts, ...second.alerts],
    ...(quit === undefined ? {} : { quit }),
  };
}

class UnitTestRunner {
  private readonly positions: SourcePositions;

  public constructor(
    private readonly rap: RapRuntime,
    private readonly db: Database,
    private readonly user: User,
    private readonly abapDir: string,
    plan: UnitTestPlan,
  ) {
    this.positions = new SourcePositions(abapDir, plan);
  }

  public async run(classes: readonly UnitTestClass[]): Promise<UnitTestResult[]> {
    const results: UnitTestResult[] = [];
    /** The class pools a test ended with quit = program. */
    const ended = new Set<string>();
    for (const test of classes) {
      if (ended.has(test.object)) {
        results.push(...test.methods.map((m) => result(test, m, { status: "skipped", alerts: [{ message: "a test ended the tests of the program" }] })));
        continue;
      }
      if (await this.runClass(test, results)) {
        ended.add(test.object);
      }
    }
    return results;
  }

  /** Runs a test class in a transaction of its own; returns whether it ended the program. */
  private async runClass(test: UnitTestClass, results: UnitTestResult[]): Promise<boolean> {
    const recorder: UnitTestRecorder = { alerts: [], position: (error) => this.positions.of(error) };
    const background: BackgroundLuw = { controlled: false, committed: false, rolledBack: false, unit: { recorder, environments: new TestEnvironments(this.rap.model, () => this.rap.context().tx.db), boDoubles: new BoDoubles(this.rap) } };
    let quit: UnitQuit | undefined;
    try {
      await this.rap.transaction(
        this.db as unknown as Kysely<unknown>,
        this.user,
        "en",
        async () => {
          quit = await this.runMethods(test, recorder, results);
          throw new ClassDone();
        },
        { background },
      );
    } catch (error) {
      if (!(error instanceof ClassDone)) {
        // not an error of the tests: the database or the runtime
        const done = new Set(results.filter((r) => r.object === test.object && r.class === test.class).map((r) => r.method));
        results.push(...test.methods.filter((m) => !done.has(m.name)).map((m) => result(test, m, { status: "error", alerts: [this.alert(error)] })));
      }
    }
    return quit === "program";
  }

  private async runMethods(test: UnitTestClass, recorder: UnitTestRecorder, results: UnitTestResult[]): Promise<UnitQuit | undefined> {
    const abap = abapGlobal();
    let testClass: AbapData;
    const setup = await this.outcome(recorder, async () => {
      await import(pathToFileURL(path.join(this.abapDir, test.module)).href);
      testClass = abap.Classes[`CLAS-${test.object}-${test.class}`] ?? abap.Classes[test.class];
      await this.luw(async () => {
        for (const owner of test.fixture.classSetup) {
          await ancestor(testClass, owner).class_setup();
        }
      });
    });
    let quit: UnitQuit | undefined = setup.quit;
    if (setup.status !== "passed") {
      results.push(...test.methods.map((m) => result(test, m, setup)));
    } else {
      await this.savepoint("fixture");
      let stopped = false;
      for (const method of test.methods) {
        if (stopped) {
          results.push(result(test, method, { status: "skipped", alerts: [{ message: "a test ended the tests of the class" }] }));
          continue;
        }
        const started = performance.now();
        const outcome = await this.runMethod(test, testClass, method, recorder);
        results.push(result(test, method, outcome, performance.now() - started));
        await sql`ROLLBACK TO SAVEPOINT rapt_fixture`.execute(this.rap.context().tx.db);
        await this.rap.context().background?.unit?.environments.rolledBack("fixture");
        stopped = outcome.quit === "class" || outcome.quit === "program";
        quit = stopped ? outcome.quit : quit;
      }
    }
    const teardown = await this.outcome(recorder, () =>
      this.luw(async () => {
        for (const owner of test.fixture.classTeardown) {
          await ancestor(testClass, owner).class_teardown();
        }
      }),
    );
    if (teardown.status !== "passed") {
      results.push(result(test, { name: "CLASS_TEARDOWN", file: test.file, line: test.line }, teardown));
    }
    return quit;
  }

  /** A test method on an instance of its own: setup, the method, teardown (in any case). */
  private async runMethod(test: UnitTestClass, testClass: AbapData, method: UnitTestMethod, recorder: UnitTestRecorder): Promise<Outcome> {
    let instance: AbapData;
    const body = await this.outcome(recorder, () =>
      this.luw(async () => {
        instance = await new testClass().constructor_();
        for (const owner of test.fixture.setup) {
          await methodOf(instance, owner, "setup")();
        }
        await methodOf(instance, test.class, method.name)();
      }),
    );
    if (instance === undefined) {
      return body;
    }
    let outcome = body;
    for (const owner of test.fixture.teardown) {
      outcome = merge(outcome, await this.outcome(recorder, () => methodOf(instance, owner, "teardown")()));
    }
    return outcome;
  }

  /** Starts a LUW: an empty transactional buffer, the system fields, the savepoint of ROLLBACK ENTITIES. */
  private async luw(run: () => Promise<void>): Promise<void> {
    const context = this.rap.context();
    this.rap.renewTransaction();
    context.statements.length = 0;
    context.afterCommit.length = 0;
    if (context.background !== undefined) {
      context.background.commitBlock = false;
      delete context.background.responses;
    }
    setSystemFields(this.user, context.language);
    await this.savepoint("luw");
    await run();
  }

  private async savepoint(name: TestSavepoint): Promise<void> {
    const context = this.rap.context();
    await sql`SAVEPOINT ${sql.raw(`rapt_${name}`)}`.execute(context.tx.db);
    context.background?.unit?.environments.savepoint(name);
  }

  private async outcome(recorder: UnitTestRecorder, run: () => Promise<void>): Promise<Outcome> {
    recorder.alerts = [];
    let end: Outcome = PASSED;
    try {
      await run();
    } catch (error) {
      if (!(error instanceof UnitStop)) {
        end = { status: "error", alerts: [this.alert(error)] };
      } else if (error.skipped === undefined) {
        end = { status: "failed", alerts: [], quit: error.quit };
      } else {
        end = { status: "skipped", alerts: error.skipped === "" ? [] : [{ message: error.skipped, ...this.positions.of(error) }], quit: error.quit };
      }
    }
    return recorder.alerts.length === 0 ? end : merge({ status: "failed", alerts: recorder.alerts }, end);
  }

  /** An exception the test does not catch, or an error of the runtime. */
  private alert(error: unknown): UnitTestAlert {
    const name = (error as { constructor?: { INTERNAL_NAME?: string } })?.constructor?.INTERNAL_NAME;
    const message = name !== undefined ? `${name.split("-").pop()}: ${this.rap.bridge.exceptionText(error)}` : error instanceof Error ? error.message : String(error);
    return { message, ...this.positions.of((error ?? {}) as { stack?: unknown }) };
  }
}

function result(test: UnitTestClass, method: UnitTestMethod, outcome: Outcome, duration = 0): UnitTestResult {
  return { object: test.object, class: test.class, method: method.name, file: method.file, line: method.line, status: outcome.status, duration: Math.round(duration), alerts: outcome.alerts };
}

const localName = (testClass: AbapData): string => String(testClass.INTERNAL_NAME).split("-").pop() as string;

/** The class of that name among a test class and its superclasses. */
function ancestor(testClass: AbapData, name: string): AbapData {
  let current = testClass;
  while (current !== undefined && localName(current) !== name) {
    current = current.STATIC_SUPER;
  }
  return current ?? testClass;
}

/**
 * A method as its class `owner` sees it: private methods are not visible from outside. The access
 * objects of the superclasses are the prototypes of the one of the class (their `SUPER` is the
 * object itself in the transpiled code).
 */
function methodOf(instance: AbapData, owner: string, name: string): () => Promise<void> {
  let current = instance.constructor;
  let access = instance.FRIENDS_ACCESS_INSTANCE;
  while (current?.STATIC_SUPER !== undefined && localName(current) !== owner) {
    current = current.STATIC_SUPER;
    access = access == null ? undefined : Object.getPrototypeOf(access);
  }
  const method = name.toLowerCase();
  return access?.[method] ?? instance[method].bind(instance);
}
