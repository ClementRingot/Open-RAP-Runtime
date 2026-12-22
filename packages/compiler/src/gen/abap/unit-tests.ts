/**
 * The ABAP Unit test classes of a project (decision D185), read from the checked sources for
 * `rapt test`: the local classes `FOR TESTING` of the test includes (`.clas.testclasses.abap`) and
 * the global test classes, with their test methods (inherited ones included) and their fixture.
 */

import * as abaplint from "@abaplint/core";
import type { UnitTestClass, UnitTestFixture, UnitTestMethod } from "@open-rap/model";

/** What the generation knows of a source given to the transpiler. */
interface Source {
  fileName: string;
  /** Path of the original source in the project; undefined: a generated one. */
  original?: string;
}

/** The test include of a class: compiled by `rapt test` only, as SAP leaves it out of the production code. */
export const TEST_INCLUDE = /\.clas\.testclasses\.abap$/i;

type ClassDefinition = ReturnType<ReturnType<abaplint.ABAPFile["getInfo"]>["listClassDefinitions"]>[number];

interface Definition {
  definition: ClassDefinition;
  file: abaplint.ABAPFile;
}

/** The local classes the test include of a class defines, upper case. */
export function testIncludeClasses(files: readonly abaplint.ABAPFile[]): Set<string> {
  return new Set(files.filter((f) => TEST_INCLUDE.test(f.getFilename())).flatMap((f) => f.getInfo().listClassDefinitions().map((d) => d.name.toUpperCase())));
}

/** Whether a file is test code: a test include, or a global class FOR TESTING. */
export function isTestCode(file: abaplint.ABAPFile): boolean {
  return TEST_INCLUDE.test(file.getFilename()) || file.getInfo().listClassDefinitions().some((d) => d.isGlobal && d.isForTesting);
}

/** Whether an object holds test code. */
export function hasTests(object: abaplint.ABAPObject): boolean {
  return object.getType() === "CLAS" && object.getABAPFiles().some(isTestCode);
}

const FIXTURES: ReadonlyArray<[keyof UnitTestFixture, string]> = [
  ["classSetup", "CLASS_SETUP"],
  ["setup", "SETUP"],
  ["teardown", "TEARDOWN"],
  ["classTeardown", "CLASS_TEARDOWN"],
];

/** The first and last line of the statements of the project written on several lines, by file name. */
export function longStatements(registry: abaplint.Registry, sources: readonly Source[]): Record<string, Array<[number, number]>> {
  const result: Record<string, Array<[number, number]>> = {};
  for (const source of sources) {
    const file = source.original === undefined ? undefined : registry.getFileByName(source.fileName);
    const object = file === undefined ? undefined : registry.findObjectForFile(file);
    const statements = object instanceof abaplint.ABAPObject ? object.getABAPFileByName(source.fileName)?.getStatements() : undefined;
    const lines = (statements ?? []).map((s): [number, number] => [s.getStart().getRow(), s.getEnd().getRow()]).filter(([first, last]) => last > first);
    if (lines.length > 0) {
      result[source.fileName] = lines;
    }
  }
  return result;
}

/** The test classes of the project that have tests to run, by object and in the order of the sources. */
export function unitTestClasses(registry: abaplint.Registry, sources: readonly Source[]): UnitTestClass[] {
  const originals = new Map(sources.filter((s) => s.original !== undefined).map((s) => [s.fileName.toLowerCase(), s.original as string]));
  const result: UnitTestClass[] = [];
  for (const object of registry.getObjects()) {
    if (!(object instanceof abaplint.ABAPObject) || object.getType() !== "CLAS") {
      continue;
    }
    const files = object.getABAPFiles().filter((f) => originals.has(f.getFilename().toLowerCase()));
    for (const file of files) {
      for (const definition of file.getInfo().listClassDefinitions()) {
        // an abstract test class gives its tests to its subclasses
        if (!definition.isForTesting || definition.isAbstract || (!definition.isGlobal && !TEST_INCLUDE.test(file.getFilename()))) {
          continue;
        }
        const chain = ancestors(registry, { definition, file }, files);
        const methods = testMethods(chain, originals);
        if (methods.length === 0) {
          continue; // a test double or a helper class
        }
        const fixture: UnitTestFixture = { classSetup: [], setup: [], teardown: [], classTeardown: [] };
        for (const { definition: owner } of chain) {
          for (const [phase, name] of FIXTURES) {
            if (owner.methods.some((m) => m.name.toUpperCase() === name && !m.isForTesting)) {
              fixture[phase].push(owner.name.toUpperCase());
            }
          }
        }
        // the fixture of the superclass first on the way in, last on the way out
        fixture.teardown.reverse();
        fixture.classTeardown.reverse();
        result.push({
          object: object.getName().toUpperCase(),
          class: definition.name.toUpperCase(),
          module: file.getFilename().toLowerCase().replace(/\.abap$/, ".mjs"),
          file: originals.get(file.getFilename().toLowerCase()) as string,
          line: definition.identifier.getStart().getRow(),
          riskLevel: String(definition.riskLevel ?? "CRITICAL").toUpperCase(),
          duration: String(definition.duration ?? "SHORT").toUpperCase(),
          fixture,
          methods,
        });
      }
    }
  }
  return result;
}

/** The class and its superclasses with sources in the project, the topmost first. */
function ancestors(registry: abaplint.Registry, start: Definition, files: readonly abaplint.ABAPFile[]): Definition[] {
  const chain: Definition[] = [];
  const seen = new Set<string>();
  let current: Definition | undefined = start;
  while (current !== undefined && !seen.has(current.definition.name.toUpperCase())) {
    seen.add(current.definition.name.toUpperCase());
    chain.unshift(current);
    const name: string | undefined = current.definition.superClassName;
    current = name === undefined ? undefined : find(registry, name, files);
  }
  return chain;
}

function find(registry: abaplint.Registry, name: string, files: readonly abaplint.ABAPFile[]): Definition | undefined {
  const global = registry.getObject("CLAS", name.toUpperCase());
  for (const file of [...files, ...(global instanceof abaplint.ABAPObject ? global.getABAPFiles() : [])]) {
    const definition = file.getInfo().listClassDefinitions().find((d) => d.name.toUpperCase() === name.toUpperCase());
    if (definition !== undefined) {
      return { definition, file };
    }
  }
  return undefined;
}

/** The test methods, those of the superclasses first; the position is the one of the implementation. */
function testMethods(chain: readonly Definition[], originals: ReadonlyMap<string, string>): UnitTestMethod[] {
  const methods = new Map<string, UnitTestMethod>();
  for (const { definition, file } of chain) {
    const implementation = file.getInfo().getClassImplementationByName(definition.name);
    for (const method of definition.methods) {
      const name = method.name.toUpperCase();
      if (!method.isForTesting && !methods.has(name)) {
        continue; // neither a test method nor the redefinition of one
      }
      const at = implementation?.methods.find((m) => m.getName().toUpperCase() === name) ?? method.identifier;
      methods.set(name, { name, file: originals.get(file.getFilename().toLowerCase()) ?? file.getFilename(), line: at.getStart().getRow() });
    }
  }
  return [...methods.values()];
}
