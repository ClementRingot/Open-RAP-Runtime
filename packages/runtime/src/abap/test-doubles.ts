/**
 * The test doubles of the database (decision D186): the kernel of cl_osql_test_environment and
 * cl_cds_test_environment, in the ABAP Unit tests of `rapt test` (D185).
 *
 * A double is an empty table with the columns of a table or CDS entity, in a PostgreSQL schema of
 * its environment. The data of the application stay in place: only the accesses SAP redirects read
 * the double.
 *
 * - ABAP SQL Test Double Framework: the ABAP SQL on the names of the dependency list. The CDS
 *   entities that read a doubled table keep reading the table.
 * - CDS Test Double Framework: the entity under test is a copy of its view that reads the doubles
 *   of its dependencies. ABAP SQL on a dependency itself reads its double with
 *   enable_double_redirection only.
 *
 * The managed business objects read their CDS entity and write their table with ABAP SQL on SAP:
 * EML follows the same rules (`source`).
 *
 * The test data stay when a LUW is rolled back: the DDL and the data are written in the
 * transaction of the test class, so `rolledBack` does again what the rollback to a savepoint undid.
 */

import type { AbapType, Model } from "@open-rap/model";
import { sql, type Kysely } from "kysely";
import { abapSqlSchema } from "../db/abap-schema.js";
import { withSavepoint } from "../db/database.js";
import { RapRuntimeError } from "../rap/types.js";
import { toSql } from "../values.js";
import { component, getAbapValue, rowsOf, type AbapData } from "./convert.js";

/** An entity under test of cl_cds_test_environment. */
export interface EntityUnderTest {
  entity: string;
  /** Hierarchy test: the dependencies to double; the views between them and the entity stay. */
  dependencies: string[];
  /** Also double the base tables the dependency list does not cover. */
  baseDependencies: boolean;
  /** Also double the targets of the associations. */
  associations: boolean;
}

/** The savepoints a test goes back to. */
export type TestSavepoint = "fixture" | "luw";

/** Something an environment did in the database. */
interface Operation {
  environment: number;
  kind: "create" | "insert" | "clear" | "destroy";
  run(): Promise<void>;
}

interface Environment {
  id: number;
  schema: string;
  /** Names (lower case) of the doubled tables and CDS entities. */
  doubles: Set<string>;
  /** The schema of the copy of each entity under test. */
  underTest: Map<string, string>;
  /** ABAP SQL on the doubled names reads the doubles. */
  redirection: boolean;
}

/** A relation of the schema of the application, with the relations its view reads. */
interface Relation {
  view: boolean;
  sources: string[];
  /** Its view reads something outside the application: a component, a table of the runtime. */
  outside: boolean;
}

interface Column {
  name: string;
  component: string;
  type: AbapType;
}

const abapSchemaOf = (schema: string): string => `${schema}_abap`;

export class TestEnvironments {
  private readonly environments: Environment[] = [];
  private readonly undone: Record<TestSavepoint, Operation[]> = { fixture: [], luw: [] };
  private readonly testData: AbapData[] = [];
  private relations: Map<string, Relation> | undefined;
  private lastId = 0;

  public constructor(
    private readonly model: Model,
    private readonly db: () => Kysely<unknown>,
  ) {}

  /**
   * The schema of the relation that ABAP SQL on `name` reads instead of the application's:
   * undefined without a double. The newest environment wins.
   */
  public source(name: string): string | undefined {
    const key = name.toLowerCase();
    for (let i = this.environments.length - 1; i >= 0; i--) {
      const environment = this.environments[i] as Environment;
      const schema = environment.underTest.get(key) ?? (environment.redirection && environment.doubles.has(key) ? environment.schema : undefined);
      if (schema !== undefined) {
        return schema;
      }
    }
    return undefined;
  }

  /** The same for a view of the ABAP SQL schema (the values in their ABAP form). */
  public abapSource(name: string): string | undefined {
    const schema = this.source(name);
    return schema === undefined ? undefined : abapSchemaOf(schema);
  }

  /** cl_osql_test_environment=>create( ) */
  public async createSql(dependencies: readonly string[]): Promise<number> {
    const names = [...new Set(dependencies.map(nameOf))];
    if (names.length === 0) {
      throw new RapRuntimeError("cl_osql_test_environment=>create: i_dependency_list is empty");
    }
    const relations = await this.load();
    for (const name of names) {
      this.known(relations, name);
    }
    const environment = this.environment(true);
    names.forEach((name) => environment.doubles.add(name));
    await this.perform(environment, "create", () => this.createDoubles(environment));
    return environment.id;
  }

  /** cl_cds_test_environment=>create( ) and =>create_for_multiple_cds( ) */
  public async createCds(entities: readonly EntityUnderTest[], redirection: boolean): Promise<number> {
    if (entities.length === 0) {
      throw new RapRuntimeError("cl_cds_test_environment: no entity under test");
    }
    const relations = await this.load();
    const environment = this.environment(redirection);
    const copies = entities.map((request, i) => {
      const entity = nameOf(request.entity);
      const relation = this.known(relations, entity);
      if (!relation.view) {
        throw new RapRuntimeError(`cl_cds_test_environment: ${entity.toUpperCase()} is a table: only a CDS entity can be under test (cl_osql_test_environment doubles tables)`);
      }
      if (relation.outside) {
        throw new RapRuntimeError(`cl_cds_test_environment: ${entity.toUpperCase()} belongs to a component or to the runtime: it can be a dependency, not the entity under test`);
      }
      const doubles = this.dependencies(relations, entity, request);
      const schema = `${environment.schema}_${i + 1}`;
      doubles.forEach((name) => environment.doubles.add(name));
      environment.underTest.set(entity, schema);
      return { entity, schema, doubles, views: between(relations, entity, doubles) };
    });
    for (const request of entities.filter((e) => e.associations)) {
      const entity = this.model.entities.find((e) => e.name.toLowerCase() === nameOf(request.entity));
      const targets = (entity?.associations ?? []).map((a) => a.target.toLowerCase());
      targets.filter((name) => relations.has(name)).forEach((name) => environment.doubles.add(name));
    }
    await this.perform(environment, "create", async () => {
      await this.createDoubles(environment);
      for (const copy of copies) {
        await this.createCopies(environment, copy.schema, copy.doubles, copy.views);
      }
    });
    return environment.id;
  }

  /** enable_double_redirection( ) and disable_double_redirection( ) */
  public redirect(id: number, enabled: boolean): void {
    this.get(id).redirection = enabled;
  }

  /** insert_test_data( ): into the double of the line type of the table, or into the named one. */
  public async insert(id: number, data: AbapData, name?: string): Promise<void> {
    const environment = this.get(id);
    const target = name === undefined ? this.lineType(environment, data) : nameOf(name);
    if (!environment.doubles.has(target)) {
      const doubles = [...environment.doubles].map((d) => d.toUpperCase()).join(", ");
      throw new RapRuntimeError(
        this.relations?.has(target) === true || name !== undefined
          ? `test data: ${target.toUpperCase()} has no double in this test environment (doubles: ${doubles})`
          : `test data: the line type ${target.toUpperCase()} of the table is not a table or a CDS entity (doubles: ${doubles})`,
      );
    }
    const columns = this.columns(target);
    const rows = rowsOf(data).map((row) =>
      columns.flatMap((column) => {
        const value = component(row, column.component);
        return value === undefined ? [] : [{ column: column.name, value: toSql(column.type, getAbapValue(value, column.type)) }];
      }),
    );
    await this.perform(environment, "insert", async () => {
      for (const row of rows) {
        const names = sql.join(row.map((c) => sql.id(c.column)));
        const values = sql.join(row.map((c) => sql`${c.value}`));
        try {
          await sql`INSERT INTO ${sql.id(environment.schema, target)} (${names}) VALUES (${values})`.execute(this.db());
        } catch (error) {
          if ((error as { code?: string }).code === "23505") {
            throw new RapRuntimeError(`test data: the double of ${target.toUpperCase()} already has a row with the same key`);
          }
          throw error;
        }
      }
    });
  }

  /** clear_doubles( ) */
  public async clear(id: number): Promise<void> {
    const environment = this.get(id);
    this.forget(environment, ["insert", "clear"]);
    await this.perform(environment, "clear", async () => {
      for (const name of environment.doubles) {
        await sql`DELETE FROM ${sql.id(environment.schema, name)}`.execute(this.db());
      }
    });
  }

  /** destroy( ): the accesses reach the data of the application again. */
  public async destroy(id: number): Promise<void> {
    const at = this.environments.findIndex((e) => e.id === id);
    if (at < 0) {
      return;
    }
    const [environment] = this.environments.splice(at, 1) as [Environment];
    this.forget(environment, ["insert", "clear"]);
    const schemas = [...environment.underTest.values(), environment.schema].flatMap((schema) => [abapSchemaOf(schema), schema]);
    await this.perform(environment, "destroy", async () => {
      await sql`DROP SCHEMA ${sql.join(schemas.map((schema) => sql.id(schema)))} CASCADE`.execute(this.db());
    });
  }

  /** cl_osql_test_data=>create( ) and cl_cds_test_data=>create( ): keeps a copy of the table. */
  public addTestData(data: AbapData): number {
    return this.testData.push(data.clone());
  }

  public testDataOf(id: number): AbapData {
    const data = this.testData[id - 1];
    if (data === undefined) {
      throw new RapRuntimeError("test data: the reference is initial");
    }
    return data;
  }

  /** A savepoint starts: a rollback to it does not undo what the environments did before. */
  public savepoint(savepoint: TestSavepoint): void {
    this.undone[savepoint] = [];
    if (savepoint === "fixture") {
      this.undone.luw = [];
    }
  }

  /** The database went back to a savepoint: the environments find their doubles and data again. */
  public async rolledBack(savepoint: TestSavepoint): Promise<void> {
    for (const operation of this.undone[savepoint]) {
      await operation.run();
    }
  }

  // -------------------------------------------------------------------------------------------

  private environment(redirection: boolean): Environment {
    const id = ++this.lastId;
    return { id, schema: `rapt_double_${id}`, doubles: new Set(), underTest: new Map(), redirection };
  }

  /**
   * The table or CDS entity the lines of an internal table are typed with. A type of the program
   * for it (`TYPES ty TYPE ztable`) has its own name here: found by its components.
   */
  private lineType(environment: Environment, data: AbapData): string {
    const type = data?.getRowType?.();
    const name = String(type?.getQualifiedName?.() ?? "").toLowerCase();
    const structure = type?.get?.();
    if (environment.doubles.has(name) || this.relations?.has(name) === true || structure === null || typeof structure !== "object") {
      return name;
    }
    const components = Object.keys(structure).sort().join();
    const same = [...environment.doubles].filter((double) => this.components(double).sort().join() === components);
    return same.length === 1 ? (same[0] as string) : name;
  }

  /** The components of the ABAP type of a table or CDS entity: without the client (D9). */
  private components(name: string): string[] {
    const table = this.model.tables.find((t) => t.name === name);
    const entity = this.model.entities.find((e) => e.name.toLowerCase() === name);
    return table?.columns.filter((c) => !c.client).map((c) => c.name.toLowerCase()) ?? entity?.fields.filter((f) => f.draft !== true).map((f) => f.name.toLowerCase()) ?? [];
  }

  private get(id: number): Environment {
    const environment = this.environments.find((e) => e.id === id);
    if (environment === undefined) {
      throw new RapRuntimeError("the test environment is destroyed");
    }
    return environment;
  }

  /** Runs an operation, and keeps it for `rolledBack`. */
  private async perform(environment: Environment, kind: Operation["kind"], run: () => Promise<void>): Promise<void> {
    await withSavepoint(this.db(), run);
    if (kind === "create") {
      this.environments.push(environment);
    }
    for (const operations of Object.values(this.undone)) {
      operations.push({ environment: environment.id, kind, run });
    }
  }

  /** Operations a later one makes useless: they need not be done again. */
  private forget(environment: Environment, kinds: Array<Operation["kind"]>): void {
    for (const savepoint of Object.keys(this.undone) as TestSavepoint[]) {
      this.undone[savepoint] = this.undone[savepoint].filter((o) => o.environment !== environment.id || !kinds.includes(o.kind));
    }
  }

  private known(relations: Map<string, Relation>, name: string): Relation {
    const relation = relations.get(name);
    if (relation === undefined) {
      throw new RapRuntimeError(`test environment: ${name.toUpperCase()} is not a table or a CDS entity of the application`);
    }
    return relation;
  }

  /** The dependencies of an entity under test that get a double. */
  private dependencies(relations: Map<string, Relation>, entity: string, request: EntityUnderTest): Set<string> {
    const listed = new Set(request.dependencies.map(nameOf));
    const reachable = reached(relations, entity, new Set());
    for (const name of listed) {
      if (!reachable.has(name)) {
        throw new RapRuntimeError(`cl_cds_test_environment: ${name.toUpperCase()} is not a dependency of ${entity.toUpperCase()}`);
      }
    }
    if (request.baseDependencies) {
      const rest = [...reached(relations, entity, listed)].filter((name) => !listed.has(name));
      return new Set([...listed, ...rest.filter((name) => isBase(relations.get(name) as Relation))]);
    }
    return listed.size > 0 ? listed : new Set(relations.get(entity)?.sources ?? []);
  }

  private async createDoubles(environment: Environment): Promise<void> {
    const db = this.db();
    await this.createSchema(environment.schema);
    for (const name of environment.doubles) {
      const double = sql.id(environment.schema, name);
      if (this.relations?.get(name)?.view === true) {
        await sql`CREATE TABLE ${double} AS SELECT * FROM ${sql.id(name)} WITH NO DATA`.execute(db);
        const keys = this.model.tables.find((t) => t.name === name)?.columns.filter((c) => c.key && !c.client) ?? [];
        if (keys.length > 0) {
          await sql`ALTER TABLE ${double} ADD PRIMARY KEY (${sql.join(keys.map((k) => sql.id(k.name)))})`.execute(db);
        }
      } else {
        await sql`CREATE TABLE ${double} (LIKE ${sql.id(name)} INCLUDING ALL)`.execute(db);
      }
    }
    await this.createAbapViews(environment.schema, [...environment.doubles]);
  }

  /** The copies of the views from an entity under test to its doubles, in a schema of their own. */
  private async createCopies(environment: Environment, schema: string, doubles: ReadonlySet<string>, views: readonly string[]): Promise<void> {
    await this.createSchema(schema);
    for (const name of doubles) {
      await sql`CREATE VIEW ${sql.id(schema, name)} AS SELECT * FROM ${sql.id(environment.schema, name)}`.execute(this.db());
    }
    for (const name of views) {
      await this.copyView(await this.definition(name), schema, sql.id(schema, name));
    }
    await this.createAbapViews(schema, views);
  }

  private async createSchema(schema: string): Promise<void> {
    await sql`CREATE SCHEMA ${sql.id(schema)}`.execute(this.db());
    await sql`CREATE SCHEMA ${sql.id(abapSchemaOf(schema))}`.execute(this.db());
  }

  /** The views of the ABAP SQL schema on the relations of `schema`; a draft table has none. */
  private async createAbapViews(schema: string, names: readonly string[]): Promise<void> {
    const db = this.db();
    const target = abapSchemaOf(schema);
    for (const name of names) {
      const definition = await this.definition(name, abapSqlSchema());
      if (definition === undefined) {
        continue;
      }
      await this.copyView(definition, schema, sql.id(target, name));
      const trigger = `${name}$write`;
      const { rows } = await sql<{ body: string }>`SELECT prosrc AS body FROM pg_proc WHERE proname = ${trigger} AND pronamespace = ${abapSqlSchema()}::regnamespace`.execute(db);
      const body = rows[0]?.body;
      if (body !== undefined) {
        await this.inSchema(schema, async () => {
          await sql`CREATE FUNCTION ${sql.id(target, trigger)}() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS ${sql.lit(body)}`.execute(db);
          await sql`CREATE TRIGGER ${sql.id(trigger)} INSTEAD OF INSERT OR UPDATE OR DELETE ON ${sql.id(target, name)} FOR EACH ROW EXECUTE FUNCTION ${sql.id(target, trigger)}()`.execute(db);
        });
      }
    }
  }

  /** The query of a view; the relations of the application have no schema in its text. */
  private async definition(name: string, schema?: string): Promise<string | undefined> {
    const qualified = `${schema === undefined ? "" : `${quote(schema)}.`}${quote(name)}`;
    const { rows } = await sql<{ definition: string | null }>`SELECT pg_get_viewdef(to_regclass(${qualified})) AS definition`.execute(this.db());
    return rows[0]?.definition ?? undefined;
  }

  /** Creates a view whose names are looked up in `schema` first. */
  private async copyView(definition: string | undefined, schema: string, view: ReturnType<typeof sql.id>): Promise<void> {
    await this.inSchema(schema, () => sql`CREATE VIEW ${view} AS ${sql.raw(definition ?? "")}`.execute(this.db()));
  }

  private async inSchema(schema: string, run: () => Promise<unknown>): Promise<void> {
    const db = this.db();
    const { rows } = await sql<{ path: string }>`SELECT current_setting('search_path') AS path`.execute(db);
    const path = rows[0]?.path ?? "public";
    await sql`SELECT set_config('search_path', ${`${quote(schema)}, ${path}`}, true)`.execute(db);
    await run();
    await sql`SELECT set_config('search_path', ${path}, true)`.execute(db);
  }

  /** The tables and views of the application, read once. */
  private async load(): Promise<Map<string, Relation>> {
    if (this.relations !== undefined) {
      return this.relations;
    }
    const db = this.db();
    const relations = new Map<string, Relation>();
    const all = await sql<{ name: string; kind: string }>`
      SELECT relname AS name, relkind AS kind FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relkind IN ('r', 'v')`.execute(db);
    for (const { name, kind } of all.rows) {
      relations.set(name, { view: kind === "v", sources: [], outside: false });
    }
    const runtimeTables = new Set([...relations].filter(([name, r]) => !r.view && !this.isApplicationTable(name)).map(([name]) => name));
    const reads = await sql<{ view: string; own: boolean; source: string }>`
      SELECT DISTINCT v.relname AS view, c.relnamespace = v.relnamespace AS own, c.relname AS source
      FROM pg_rewrite r
      JOIN pg_class v ON v.oid = r.ev_class
      JOIN pg_depend d ON d.classid = 'pg_rewrite'::regclass AND d.objid = r.oid AND d.refclassid = 'pg_class'::regclass
      JOIN pg_class c ON c.oid = d.refobjid
      WHERE v.relnamespace = current_schema()::regnamespace AND c.oid <> v.oid AND c.relkind IN ('r', 'v')
      ORDER BY 1, 3`.execute(db);
    for (const { view, own, source } of reads.rows) {
      const relation = relations.get(view) as Relation;
      if (own && !runtimeTables.has(source)) {
        relation.sources.push(source);
      } else {
        relation.outside = true;
      }
    }
    this.relations = relations;
    return relations;
  }

  /** A table of the project: persistent or draft; not one of the runtime or of a standard entity. */
  private isApplicationTable(name: string): boolean {
    const table = this.model.tables.find((t) => t.name === name);
    return table === undefined ? !name.startsWith("rapt_") : table.standard !== true;
  }

  private columns(name: string): Column[] {
    const table = this.model.tables.find((t) => t.name === name);
    if (table !== undefined) {
      return table.columns.filter((c) => !c.client).map((c) => ({ name: c.name, component: c.name, type: c.type }));
    }
    const entity = this.model.entities.find((e) => e.name.toLowerCase() === name);
    if (entity === undefined) {
      throw new RapRuntimeError(`test data: ${name.toUpperCase()} cannot get test data (a draft table is doubled empty)`);
    }
    return entity.fields.filter((f) => f.draft !== true).map((f) => ({ name: f.name, component: f.name.toLowerCase(), type: f.type }));
  }
}

const nameOf = (name: string): string => name.trim().toLowerCase();

const quote = (name: string): string => `"${name.replace(/"/g, '""')}"`;

/** A relation the CDS entities of the application are built on. */
const isBase = (relation: Relation): boolean => !relation.view || relation.outside || relation.sources.length === 0;

/** The relations an entity reads, directly or not, without going past those of `stop`. */
function reached(relations: Map<string, Relation>, entity: string, stop: ReadonlySet<string>): Set<string> {
  const found = new Set<string>();
  const visit = (name: string): void => {
    for (const source of relations.get(name)?.sources ?? []) {
      if (!found.has(source)) {
        found.add(source);
        if (!stop.has(source)) {
          visit(source);
        }
      }
    }
  };
  visit(entity);
  return found;
}

/** The views to copy, sources first: the entity, and what is between it and the doubles. */
function between(relations: Map<string, Relation>, entity: string, doubles: ReadonlySet<string>): string[] {
  const ordered: string[] = [];
  const reads = new Map<string, boolean>();
  const visit = (name: string): boolean => {
    if (doubles.has(name) && name !== entity) {
      return true;
    }
    const known = reads.get(name);
    if (known !== undefined) {
      return known;
    }
    reads.set(name, false);
    const readsDouble = (relations.get(name)?.sources ?? []).map(visit).some(Boolean);
    reads.set(name, readsDouble);
    if (readsDouble && name !== entity) {
      ordered.push(name);
    }
    return readsDouble;
  };
  visit(entity);
  return [...ordered, entity];
}
