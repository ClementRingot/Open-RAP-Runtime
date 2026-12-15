/**
 * The schemas of the components of the workspace an application reads (decision D159, step 2).
 *
 * The generated script reads the released views of a component through views of the application
 * on `"rapt_component_<name>"."<view>"`: a placeholder schema, renamed at the start as the schema
 * of the component in the database. It is `RAPT_COMPONENT_<NAME>_SCHEMA` when set, else the
 * schema named after the component, else `public` (the component alone in its database). The
 * start checks that the database user of the application can read the views of the component and
 * says which grant is missing. D160: an application that runs the business object of a component
 * behind its released BO interface writes its tables, draft tables and runtime tables too (each one
 * named by a line `-- D160 writes "rapt_component_<name>"."<table>"`): the start checks the grants
 * to write them as well. Step 4: and that each component runs the release of its BO interfaces the
 * application is built on (its fingerprint, `-- D160 release …`, in its table rapt_release).
 */

import { componentSchemaPlaceholder } from "@open-rap/model";
import { sql } from "kysely";
import type { Kysely } from "kysely";

const PLACEHOLDER = /"rapt_component_([a-z][a-z0-9_]*)"\."((?:[^"]|"")+)"/g;

/** The environment variable of the schema of a component: `RAPT_COMPONENT_CORE_SCHEMA`. */
export function componentSchemaVariable(component: string): string {
  return `RAPT_COMPONENT_${component.toUpperCase()}_SCHEMA`;
}

const RELEASES = /^-- D160 release "rapt_component_([a-z][a-z0-9_]*)"\."rapt_release" ([0-9a-f]{64})$/gm;

/** D160, step 4: the fingerprint of the release of each component the application is built on, by component. */
export function componentReleases(script: string): Map<string, string> {
  return new Map([...script.matchAll(RELEASES)].map((m) => [m[1] as string, m[2] as string]));
}

/** D160, step 4: the problem of a component that runs another release than the one the application is built on. */
export function releaseMismatch(component: string, expected: string, found: string | undefined): string {
  return found === undefined
    ? `the component ${component} has no release of its BO interfaces (rapt_release): start the component ${component} first, built from the sources the application is built on`
    : `the component ${component} runs another release (${found.slice(0, 12)}) than the one the application is built on (${expected.slice(0, 12)}): build the application again on the sources of the component, or start the component from the sources the application is built on`;
}

const WRITES = /^-- D160 writes "rapt_component_([a-z][a-z0-9_]*)"\."((?:[^"]|"")+)"$/gm;

/** D160: the relations of each component the script writes, by component. */
export function componentWrites(script: string): Map<string, Set<string>> {
  const writes = new Map<string, Set<string>>();
  for (const match of script.matchAll(WRITES)) {
    const relations = writes.get(match[1] as string) ?? new Set<string>();
    relations.add((match[2] as string).replace(/""/g, '"'));
    writes.set(match[1] as string, relations);
  }
  return writes;
}

/** The relations of each component the script reads (its placeholder schema), by component. */
export function componentReads(script: string): Map<string, Set<string>> {
  const reads = new Map<string, Set<string>>();
  for (const match of script.matchAll(PLACEHOLDER)) {
    const component = match[1] as string;
    const relation = (match[2] as string).replace(/""/g, '"');
    const relations = reads.get(component) ?? new Set<string>();
    relations.add(relation);
    reads.set(component, relations);
  }
  return reads;
}

/**
 * The schema of each component the script reads, checked in the database: it exists, it is not
 * the schema of the application nor in its search_path (the start drops the views of the
 * application by name), and the database user can read the relations of the component the script
 * reads. Throws with every problem found, and the grants that are missing.
 */
export async function resolveComponentSchemas<DB>(db: Kysely<DB>, script: string, env: NodeJS.ProcessEnv = process.env): Promise<Map<string, string>> {
  const schemas = new Map<string, string>();
  const reads = componentReads(script);
  const writes = componentWrites(script);
  let writing = false;
  if (reads.size === 0) {
    return schemas;
  }
  const session = (await sql<{ schema: string | null; path: string[]; user: string }>`SELECT current_schema() AS schema, current_schemas(false) AS path, current_user AS "user"`.execute(db)).rows[0];
  const current = session?.schema ?? "";
  const path = session?.path ?? [];
  const user = session?.user ?? "";
  const exists = async (schema: string): Promise<boolean> => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_namespace WHERE nspname = ${schema}`.execute(db)).rows[0]?.n === 1;
  const problems: string[] = [];
  const grants: string[] = [];
  for (const [component, relations] of reads) {
    const variable = componentSchemaVariable(component);
    const configured = env[variable];
    const isConfigured = configured !== undefined && configured !== "";
    const named = !isConfigured && (await exists(component));
    const schema = isConfigured ? configured : named ? component : "public";
    schemas.set(component, schema);
    if (isConfigured && !(await exists(schema))) {
      problems.push(`the schema ${schema} of the component ${component} (${variable}) does not exist`);
      continue;
    }
    if (schema === current && !isConfigured && !named) {
      problems.push(`the database has no schema ${component}: start the component ${component} first, in its schema ${component} of this database, or set ${variable}`);
      continue;
    }
    if (schema === current) {
      problems.push(`the component ${component} is in the schema of the application (${schema}): give each application a schema of its own (D157), or set ${variable}`);
      continue;
    }
    if (path.includes(schema)) {
      problems.push(`the schema ${schema} of the component ${component} is in the search_path of the application (${path.join(", ")}): keep it out, the application drops and creates its views by name`);
      continue;
    }
    const usage = (await sql<{ ok: boolean }>`SELECT has_schema_privilege(${schema}, 'USAGE') AS ok`.execute(db)).rows[0]?.ok === true;
    if (!usage) {
      grants.push(`GRANT USAGE ON SCHEMA ${quote(schema)} TO ${quote(user)};`);
    }
    for (const relation of [...relations].sort()) {
      // from the catalog: to_regclass needs the USAGE of the schema
      const row = (await sql<{ oid: number; kind: string }>`SELECT c.oid::int AS oid, c.relkind::text AS kind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = ${schema} AND c.relname = ${relation}`.execute(db)).rows[0];
      const found = row?.oid;
      if (found === undefined && !named && !isConfigured) {
        problems.push(`the database has no schema ${component} (nor the view ${relation} in public): start the component ${component} first, in its schema ${component} of this database, or set ${variable}`);
        break;
      }
      const written = writes.get(component)?.has(relation) === true;
      if (found === undefined) {
        problems.push(`the ${relation.endsWith("_seq") ? "sequence" : written ? "table" : "view"} ${schema}.${relation} of the component ${component} does not exist: start the component ${component} first, on this database (${variable})`);
        continue;
      }
      // D160, step 4: a sequence of the component (its change numbers), used
      if (row?.kind === "S") {
        if ((await sql<{ ok: boolean }>`SELECT has_sequence_privilege(${found}::oid, 'USAGE') AS ok`.execute(db)).rows[0]?.ok !== true) {
          writing ||= written;
          grants.push(`GRANT USAGE ON SEQUENCE ${quote(schema)}.${quote(relation)} TO ${quote(user)};`);
        }
        continue;
      }
      // D160: the tables of a business object of the component the application runs, written too
      const privileges = written ? ["SELECT", "INSERT", "UPDATE", "DELETE"] : ["SELECT"];
      const missing: string[] = [];
      for (const privilege of privileges) {
        if ((await sql<{ ok: boolean }>`SELECT has_table_privilege(${found}::oid, ${privilege}) AS ok`.execute(db)).rows[0]?.ok !== true) {
          missing.push(privilege);
        }
      }
      if (missing.length > 0) {
        writing ||= written;
        grants.push(`GRANT ${privileges.join(", ")} ON ${quote(schema)}.${quote(relation)} TO ${quote(user)};`);
      }
    }
  }
  if (grants.length > 0) {
    problems.push(`the database user ${user} cannot ${writing ? "read and write" : "read"} the components: run as their owner\n  ${grants.join("\n  ")}`);
  }
  // D160, step 4: the components run the release of their BO interfaces the application is built on
  if (problems.length === 0) {
    for (const [component, expected] of componentReleases(script)) {
      const schema = schemas.get(component) ?? component;
      const found = (await sql<{ fingerprint: string }>`SELECT fingerprint FROM ${sql.id(schema, "rapt_release")} WHERE release_key = 'BO_INTERFACES'`.execute(db)).rows[0]?.fingerprint;
      if (found !== expected) {
        problems.push(releaseMismatch(component, expected, found));
      }
    }
  }
  if (problems.length > 0) {
    throw new Error(`components of the workspace (D159): ${problems.join("; ")}`);
  }
  return schemas;
}

/** The generated script with the placeholder schema of each component renamed as its schema. */
export function withComponentSchemas(script: string, schemas: Map<string, string>): string {
  let result = script;
  for (const [component, schema] of schemas) {
    result = result.split(quote(componentSchemaPlaceholder(component))).join(quote(schema));
  }
  return result;
}

function quote(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** Whether a database error is "relation does not exist" (`42P01`). */
export function isMissingRelation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "42P01";
}

/**
 * D159, step 3: the views of the application recreated after a start of one of its components,
 * whose own views are dropped with theirs (`CASCADE`): the script applied again, once at a time
 * however many reads failed together.
 */
export function viewRecovery(apply: () => Promise<unknown>, log: (line: string) => void = () => undefined): () => Promise<void> {
  let running: Promise<void> | undefined;
  return () => {
    running ??= (async () => {
      try {
        log("schema: the views on the components are missing (a component started again): created again");
        await apply();
      } catch (error) {
        log(`schema: the views on the components cannot be created again: ${(error as Error).message}`);
        throw error;
      } finally {
        running = undefined;
      }
    })();
    return running;
  };
}
