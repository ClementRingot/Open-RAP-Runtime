/**
 * An ABAP object as JSON and back (D230): the operation of a background process is kept in the
 * database, so that it runs after a stop of the application, and starts again from the same state
 * at each retry. As the serialization of SAP (if_serializable_object), it takes the instance
 * attributes of the object and of the objects it refers to, without calling the constructor when
 * it is read back; static attributes are not part of it.
 */

import { abapGlobal, type AbapData } from "./convert.js";

/** What cannot be kept: a reference to a data object. */
export class NotSerializable extends Error {}

interface SerializedObject {
  class: string;
  /** The attributes of each class of the hierarchy, from the class of the object to its root. */
  levels: Array<Record<string, unknown>>;
}

/** The objects of the graph; the first is the root. */
type Graph = SerializedObject[];

type AbapClass = { INTERNAL_NAME?: string; ATTRIBUTES?: Record<string, { is_class: string; is_constant: string }>; STATIC_SUPER?: AbapClass };

/** The instance attributes declared in a class: the names in lower case, as in the generated code. */
function attributes(type: AbapClass): string[] {
  return Object.entries(type.ATTRIBUTES ?? {})
    .filter(([, a]) => a.is_class.trim() === "" && a.is_constant.trim() === "")
    .map(([name]) => name.toLowerCase().replace(/~/g, "$"));
}

/** The attributes of each class of the hierarchy of an object: the private ones through the friends access. */
function levels(object: AbapData): Array<Record<string, AbapData>> {
  const found: Array<Record<string, AbapData>> = [];
  let friends = object.FRIENDS_ACCESS_INSTANCE as Record<string, AbapData> | undefined;
  for (let type: AbapClass | undefined = object.constructor; type !== undefined; type = type.STATIC_SUPER) {
    const level: Record<string, AbapData> = {};
    for (const name of attributes(type)) {
      const data = friends !== undefined && Object.hasOwn(friends, name) ? friends[name] : object[name];
      if (data !== undefined) level[name] = data;
    }
    found.push(level);
    friends = friends?.["SUPER"];
  }
  return found;
}

export function serializeObject(root: AbapData): string {
  const { types } = abapGlobal();
  const graph: Graph = [];
  const ids = new Map<unknown, number>();
  const object = (instance: AbapData): number => {
    const known = ids.get(instance);
    if (known !== undefined) return known;
    const id = graph.length;
    ids.set(instance, id);
    const entry: SerializedObject = { class: String(instance.constructor.INTERNAL_NAME), levels: [] };
    graph.push(entry);
    entry.levels = levels(instance).map((level) => Object.fromEntries(Object.entries(level).map(([name, data]) => [name, value(data)])));
    return id;
  };
  const value = (data: AbapData): unknown => {
    if (data instanceof types.Structure) {
      return Object.fromEntries(Object.entries(data.get() as Record<string, AbapData>).map(([name, component]) => [name, value(component)]));
    }
    if (data instanceof types.Table || data instanceof types.HashedTable) {
      return (data.array() as AbapData[]).map(value);
    }
    if (data instanceof types.ABAPObject) {
      const instance = data.get();
      return instance === undefined || instance === null ? null : { object: object(instance) };
    }
    if (data instanceof types.DataReference || data instanceof types.FieldSymbol) {
      if (data.getPointer() === undefined) return null;
      throw new NotSerializable("a reference to a data object");
    }
    if (typeof data.toFixed === "function") return data.toFixed(data.getDecimals());
    if (typeof data.toText === "function") return data.toText();
    const plain = data.get() as unknown;
    return typeof plain === "bigint" ? String(plain) : plain;
  };
  object(root);
  return JSON.stringify(graph);
}

export function deserializeObject(text: string): AbapData {
  const abap = abapGlobal();
  const { types } = abap;
  const graph = JSON.parse(text) as Graph;
  const instances = graph.map((entry) => {
    const type = abap.Classes[entry.class];
    if (type === undefined) throw new NotSerializable(`the class ${entry.class}, which the application no longer has`);
    return new type();
  });
  const set = (data: AbapData, value: unknown): void => {
    if (value === null) {
      data.clear();
    } else if (data instanceof types.Structure) {
      const components = data.get() as Record<string, AbapData>;
      for (const [name, component] of Object.entries(value as Record<string, unknown>)) {
        // a component the new version of the application no longer has is left out
        if (components[name] !== undefined) set(components[name], component);
      }
    } else if (data instanceof types.Table || data instanceof types.HashedTable) {
      data.clear();
      for (const row of value as unknown[]) {
        const line = data.getRowType().clone();
        set(line, row);
        abap.statements.insertInternal({ table: data, data: line, noClone: true });
      }
    } else if (data instanceof types.ABAPObject) {
      data.set(instances[(value as { object: number }).object]);
    } else {
      data.set(data instanceof types.Integer8 ? BigInt(value as string) : value);
    }
  };
  graph.forEach((entry, i) => {
    const found = levels(instances[i]);
    entry.levels.forEach((level, n) => {
      for (const [name, value] of Object.entries(level)) {
        const data = found[n]?.[name];
        if (data !== undefined) set(data, value);
      }
    });
  });
  return instances[0];
}
