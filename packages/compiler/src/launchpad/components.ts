/**
 * The software components of the applications of a launchpad (decision D157, step 3): which
 * application reads the released views of which other one. Those applications share one
 * database, one schema each, and a component starts before the applications that read it, in the
 * generated `docker-compose.yml` as in `rapt launchpad dev`.
 */

import { realpathSync } from "node:fs";
import path from "node:path";
import type { Diagnostics } from "../diagnostics.js";
import { declaredComponents } from "../input/components.js";
import type { ProjectIssue } from "../input/project.js";

/** A component an application reads: the name it declares it with, the application it is. */
export interface ComponentRead {
  name: string;
  app: string;
}

export interface LaunchpadComponents {
  /** The schema of each application linked by components to another one, by id. */
  schemas: Map<string, string>;
  /** The components each application reads, by id. */
  reads: Map<string, ComponentRead[]>;
  /** The linked applications, each after the components it reads. */
  order: string[];
}

/** The schema of an application on the shared database: its id, `-` as `_`. */
export function launchpadSchema(id: string): string {
  return id.replace(/-/g, "_");
}

function real(dir: string): string {
  try {
    return realpathSync(dir);
  } catch {
    return path.resolve(dir);
  }
}

/**
 * The components of the applications with sources (`source`), matched with the applications of
 * the launchpad by their folder. A component that is no application of the launchpad, and a
 * cycle, are LPD016.
 */
export function launchpadComponents(apps: Array<{ id: string; source?: string }>, diagnostics: Diagnostics, file: string): LaunchpadComponents {
  const byFolder = new Map(apps.filter((a) => a.source !== undefined).map((a) => [real(a.source as string), a.id]));
  const reads = new Map<string, ComponentRead[]>();
  for (const app of apps) {
    if (app.source === undefined) continue;
    // a malformed declaration is CMP002 of the build of the application
    const issues: ProjectIssue[] = [];
    for (const component of declaredComponents(app.source, issues)) {
      const id = byFolder.get(real(component.root));
      if (id === undefined) {
        diagnostics.error("LPD016", `the application ${app.id} reads the component ${component.name} (${path.relative(path.dirname(file), component.root) || "."}), which is no application of the launchpad with sources: add it`, { file });
        continue;
      }
      reads.set(app.id, [...(reads.get(app.id) ?? []), { name: component.name, app: id }]);
    }
  }
  const linked = new Set<string>();
  for (const [id, list] of reads) {
    linked.add(id);
    for (const read of list) linked.add(read.app);
  }
  // each application after its components; a cycle cannot start
  const order: string[] = [];
  const state = new Map<string, "visiting" | "done">();
  const visit = (id: string, chain: string[]): boolean => {
    if (state.get(id) === "done") return true;
    if (state.get(id) === "visiting") {
      const cycle = [...chain.slice(chain.indexOf(id)), id];
      diagnostics.error("LPD016", `the components of the applications form a cycle (${cycle.join(" → ")}): a component starts before the applications that read it`, { file });
      return false;
    }
    state.set(id, "visiting");
    for (const read of reads.get(id) ?? []) {
      if (!visit(read.app, [...chain, id])) return false;
    }
    state.set(id, "done");
    order.push(id);
    return true;
  };
  for (const id of apps.map((a) => a.id).filter((a) => linked.has(a))) {
    if (!visit(id, [])) break;
  }
  return { schemas: new Map([...linked].map((id) => [id, launchpadSchema(id)])), reads, order };
}
