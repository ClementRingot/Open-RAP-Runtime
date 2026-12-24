/**
 * The communication arrangements (decision D213): the additional properties that the ABAP code reads
 * with cl_com_arrangement_factory. They come from the environment of the application, one variable
 * per arrangement:
 *
 * - `COMMUNICATION_ARRANGEMENT_<SCENARIO>`: a JSON object, the value (or the list of values) of each
 *   property, for example `{"SIGNATURE_KEY":"…"}`.
 *
 * `<SCENARIO>` is the communication scenario in upper case, other characters than letters and digits
 * as `_`. The values can be secrets: no message repeats them.
 */

import { abapGlobal, appendRow, component, type AbapData } from "./convert.js";

type Input = Record<string, AbapData> | undefined;

const VARIABLE = /^COMMUNICATION_ARRANGEMENT_([A-Z0-9_]+)$/;

export interface CommunicationArrangement {
  scenario: string;
  properties: Array<{ name: string; values: string[] }>;
}

/** The communication arrangements of the environment, by scenario; an error names the variable, never its value. */
export function communicationArrangements(env: Record<string, string | undefined> = process.env): CommunicationArrangement[] {
  const arrangements: CommunicationArrangement[] = [];
  for (const [variable, text] of Object.entries(env)) {
    const scenario = VARIABLE.exec(variable)?.[1];
    if (scenario === undefined || text === undefined || text === "") {
      continue;
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      // the message of JSON.parse quotes the text
      json = undefined;
    }
    if (typeof json !== "object" || json === null || Array.isArray(json)) {
      throw new Error(`${variable}: a JSON object with the value of each property is expected, for example {"SIGNATURE_KEY":"…"}`);
    }
    const properties = Object.entries(json).map(([name, value]: [string, unknown]) => {
      const values: unknown[] = Array.isArray(value) ? value : [value];
      if (!values.every((v) => typeof v === "string")) {
        throw new Error(`${variable}: the property ${name} is not a text, nor a list of texts`);
      }
      return { name: name.toUpperCase(), values };
    });
    if (properties.some((p) => p.name === "")) {
      throw new Error(`${variable}: a property has no name`);
    }
    const twice = properties.find((p, i) => properties.findIndex((other) => other.name === p.name) !== i);
    if (twice !== undefined) {
      throw new Error(`${variable}: the property ${twice.name} is there twice`);
    }
    arrangements.push({ scenario, properties });
  }
  return arrangements.sort((a, b) => (a.scenario < b.scenario ? -1 : 1));
}

export function installCommunicationArrangements(kernel: AbapData): void {
  const abap = abapGlobal();

  // one row for each value, and one without property for the arrangement itself
  kernel.com_arrangements = async (input: Input): Promise<void> => {
    const rows = input?.["rows"];
    rows?.clear();
    const add = (scenario: string, property: string, value: string): void =>
      appendRow(rows, (row) => {
        component(row, "scenario")?.set(new abap.types.String().set(scenario));
        component(row, "property")?.set(new abap.types.String().set(property));
        component(row, "value")?.set(new abap.types.String().set(value));
      });
    for (const { scenario, properties } of communicationArrangements()) {
      add(scenario, "", "");
      for (const { name, values } of properties) {
        for (const value of values) {
          add(scenario, name, value);
        }
      }
    }
  };
}
