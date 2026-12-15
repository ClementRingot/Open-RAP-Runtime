/**
 * The API state of the objects of a component (decision D159, step 4), as abapGit writes it: one
 * object APIS (API Release State) per released object, in a file `<name>.apis.xml`, serialized
 * by abapGit (`ZCL_ABAPGIT_OBJECT_APIS`) from the structure `ARS_S_API_ABAPGIT` of SAP under
 * the element `APIS`: a header naming the object, and `API_STATES`, one row per contract with its
 * `COMPATIBILITY_CONTRACT` (C0, C1, C2…) and its `RELEASE_STATE` (RELEASED, DEPRECATED,
 * NOT_RELEASED…), the columns of the release states of SAP (`ARS_W_API_STATE`).
 *
 * The other fields of the structure and the name abapGit gives the object are not documented by
 * SAP: the object is found from the elements that name it, else from the name of the file, and a
 * file this reading does not understand is a warning (CMP005) rather than a guess. Round 3 of the
 * trial (step 7) confirms the format.
 */

import type { ProjectIssue, SourceFile } from "./project.js";

/** What the API states of a component release for use in other software components (C1). */
export interface ApiStates {
  /** The objects released (C1, RELEASED or DEPRECATED), upper case. */
  released: Set<string>;
  /** The released objects that are deprecated (C1, DEPRECATED), upper case. */
  deprecated: Set<string>;
  /** The objects that have an API state, released or not, upper case. */
  stated: Set<string>;
}

/** The release states under which a released object stays usable. */
const USABLE_STATES = new Set(["RELEASED", "DEPRECATED"]);

/** The elements of the header that may name the object. */
const NAME_ELEMENTS = ["OBJECT_NAME", "OBJECT_KEY", "API_OBJECT_NAME", "TADIR_OBJ_NAME", "OBJ_NAME", "OBJECT_ID"];

/** The text of the first element `name` in `xml`, unescaped. */
function element(xml: string, name: string): string | undefined {
  const match = new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml);
  return match?.[1] === undefined ? undefined : unescape(match[1]).trim();
}

function unescape(text: string): string {
  return text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

/** The rows of `API_STATES`: each child element (`item` in the asXML of abapGit) holding a contract. */
function stateRows(apis: string): Array<{ contract: string; state: string }> {
  const states = /<API_STATES>([\s\S]*?)<\/API_STATES>/.exec(apis)?.[1];
  const blocks = states === undefined ? [apis] : [...states.matchAll(/<([A-Za-z0-9_]+)>([\s\S]*?)<\/\1>/g)].map((m) => m[2] ?? "");
  const rows: Array<{ contract: string; state: string }> = [];
  for (const block of blocks) {
    const contract = element(block, "COMPATIBILITY_CONTRACT");
    const state = element(block, "RELEASE_STATE");
    if (contract !== undefined && state !== undefined) {
      rows.push({ contract: contract.toUpperCase(), state: state.toUpperCase() });
    }
  }
  return rows;
}

/**
 * The object of the component an API state is about: the first name of its header, then the name
 * of its file, that is an object of the component it may release (a leading `R3TR` and object type, as in
 * the key of a transport, are skipped).
 */
function stateObject(file: SourceFile, apis: string, objects: Set<string>): string | undefined {
  const candidates = [...NAME_ELEMENTS.map((name) => element(apis, name)), file.name];
  for (const candidate of candidates) {
    for (const token of (candidate ?? "").toUpperCase().match(/[A-Z0-9_/]+/g) ?? []) {
      for (const name of [token, token.replace(/^(?:R3TR)?(?:DDLS|DRTY|BDEF|SUSO|DTEL|DOMA|TABL|CLAS|INTF|MSAG)/, "")]) {
        if (objects.has(name)) {
          return name;
        }
      }
    }
  }
  return undefined;
}

/**
 * The API states of the files of a component (`.apis.xml`): the objects it releases (C1).
 * `objects` are the names of its objects that may be released (isReleasable, D162).
 */
export function apiStates(files: SourceFile[], objects: Set<string>, issues: ProjectIssue[], folder: string): ApiStates {
  const result: ApiStates = { released: new Set(), deprecated: new Set(), stated: new Set() };
  for (const file of files) {
    if (file.type !== "APIS" || file.extension !== "xml") {
      continue;
    }
    const warn = (message: string): void => {
      issues.push({ severity: "warning", code: "CMP005", message: `${message}: the object is not taken as released`, file: `${folder}/${file.path}`, line: 1, column: 1 });
    };
    const apis = /<APIS>([\s\S]*?)<\/APIS>/.exec(file.content)?.[1];
    if (apis === undefined) {
      warn(`the API state ${file.fileName} has no element APIS`);
      continue;
    }
    const object = stateObject(file, apis, objects);
    if (object === undefined) {
      warn(`the API state ${file.fileName} names no object of the component that can be released`);
      continue;
    }
    const rows = stateRows(apis);
    if (rows.length === 0) {
      warn(`the API state ${file.fileName} of ${object} has no COMPATIBILITY_CONTRACT with a RELEASE_STATE`);
      continue;
    }
    result.stated.add(object);
    const c1 = rows.find((row) => row.contract === "C1");
    if (c1 !== undefined && USABLE_STATES.has(c1.state)) {
      result.released.add(object);
      if (c1.state === "DEPRECATED") {
        result.deprecated.add(object);
      }
    }
  }
  return result;
}
