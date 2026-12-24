/**
 * HTTP services (decision D212): the object HTTP of ABAP Cloud (`<name>.http.xml` of abapGit)
 * names the handler class that answers the requests to `/sap/bc/http/sap/<name>`, a class with the
 * interface IF_HTTP_SERVICE_EXTENSION.
 *
 * The element that holds the class in the abapGit file is not documented: the handler is the class
 * of the sources that an element of the file names, whatever the element is called.
 */

import * as abaplint from "@abaplint/core";
import { httpServicePath, type HttpServiceModel } from "@open-rap/model";
import type { Diagnostics } from "../diagnostics.js";
import type { Project } from "../input/project.js";
import { CONFIG_FILE, type ProjectConfig } from "./config.js";

const HANDLER = "IF_HTTP_SERVICE_EXTENSION";
const CLASS_NAME = /^(\/[A-Z0-9_]+\/)?[A-Z][A-Z0-9_]{0,29}$/i;

interface Leaf {
  tag: string;
  value: string;
  line: number;
}

const unescapeXml = (text: string): string => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** The elements of an XML file that hold a text. */
function leavesOf(xml: string): Leaf[] {
  return [...xml.matchAll(/<([A-Za-z_][\w.:-]*)[^<>]*>([^<]+)<\/\1>/g)].map((m) => ({
    tag: (m[1] ?? "").toUpperCase(),
    value: unescapeXml(m[2] ?? "").trim(),
    line: xml.slice(0, m.index).split("\n").length,
  }));
}

function definitionOf(registry: abaplint.Registry, className: string): ReturnType<abaplint.Objects.Class["getClassDefinition"]> {
  const clas = registry.getObject("CLAS", className);
  return clas instanceof abaplint.Objects.Class ? clas.getClassDefinition() : undefined;
}

/** A class and its superclasses, in upper case. */
export function classHierarchy(registry: abaplint.Registry, className: string): string[] {
  const names: string[] = [];
  for (let name: string | undefined = className.toUpperCase(); name !== undefined && !names.includes(name); name = definitionOf(registry, name)?.superClassName?.toUpperCase()) {
    names.push(name);
  }
  return names;
}

/** Whether a class of the sources, or one of its superclasses, has the interface of the handlers. */
function isHandler(registry: abaplint.Registry, className: string): boolean {
  return classHierarchy(registry, className).some((name) => definitionOf(registry, name)?.interfaces.some((i) => i.name.toUpperCase() === HANDLER) === true);
}

/** The HTTP services of the project, with their access without sign-in (rapt/config.json, enhanced mode). */
export function loadHttpServices(project: Project, registry: abaplint.Registry, config: ProjectConfig, roles: string[], diagnostics: Diagnostics): HttpServiceModel[] {
  const services: HttpServiceModel[] = [];
  const known = new Set<string>();
  for (const file of project.files.filter((f) => f.type === "HTTP" && f.extension === "xml" && f.component === undefined)) {
    const name = file.name.toUpperCase();
    known.add(name);
    if (!/<\/abapGit>\s*$/.test(file.content)) {
      diagnostics.error("HTTP001", `${file.name}: not the abapGit file of an HTTP service`, { file: file.path, line: 1 });
      continue;
    }
    const leaves = leavesOf(file.content);
    // the name of the service itself is not its handler, even when a class has the same name
    const classes = leaves.filter((l) => CLASS_NAME.test(l.value) && registry.getObject("CLAS", l.value.toUpperCase()) !== undefined);
    const handlers = classes.filter((l) => isHandler(registry, l.value));
    const [handler] = handlers;
    if (handler === undefined) {
      const named = classes[0] ?? leaves.find((l) => /CLASS|HANDLER/.test(l.tag) && CLASS_NAME.test(l.value));
      if (named === undefined) {
        diagnostics.error("HTTP001", `${file.name}: the HTTP service names no class of the sources`, { file: file.path, line: 1 });
      } else {
        const reason = classes[0] === undefined ? "is not in the sources" : `does not implement ${HANDLER}`;
        diagnostics.error("HTTP002", `${file.name}: the handler class ${named.value.toUpperCase()} ${reason}`, { file: file.path, line: named.line, column: 1 });
      }
      continue;
    }
    if (new Set(handlers.map((h) => h.value.toUpperCase())).size > 1) {
      diagnostics.warning("HTTP002", `${file.name}: several handler classes, only ${handler.value.toUpperCase()} answers the requests`, { file: file.path, line: handler.line, column: 1 });
    }
    const text = leaves.find((l) => /TEXT|DESCR/.test(l.tag) && !/LIMIT|LANG/.test(l.tag))?.value;
    const access = config.http?.[name];
    services.push({
      name,
      ...(text === undefined || text === "" ? {} : { text }),
      className: handler.value.toUpperCase(),
      path: httpServicePath(name),
      ...(access === undefined ? {} : { public: access }),
      src: { file: file.path, line: handler.line, column: 1 },
    });
  }
  const at = { file: CONFIG_FILE, line: 1 };
  for (const [name, access] of Object.entries(config.http ?? {})) {
    if (!known.has(name)) {
      diagnostics.error("HTTP003", `${CONFIG_FILE}: http.services.${name}: the sources have no HTTP service of that name (${name.toLowerCase()}.http.xml)`, at);
      continue;
    }
    if (config.mode !== "enhanced") {
      diagnostics.error("HTTP004", `${CONFIG_FILE}: http.services.${name}.public: SAP has no access without sign-in to an HTTP service; it needs "mode": "enhanced"`, at);
    }
    for (const role of access.roles.filter((r) => !roles.some((own) => own.toLowerCase() === r.toLowerCase()))) {
      diagnostics.warning("HTTP003", `${CONFIG_FILE}: http.services.${name}.public.roles: ${role} is not a role of rapt/authorizations.json`, at);
    }
  }
  return services;
}
