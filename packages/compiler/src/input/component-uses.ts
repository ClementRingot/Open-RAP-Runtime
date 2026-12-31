/**
 * The objects of the components of the workspace the sources of a project name (decisions D159,
 * D162): the uses the release check (CMP001, CMP006) and the reads of the application are made of.
 *
 * A use is found in the tokens of a source, its comments left out, by the context of each name:
 *
 * - a name in a member position is not an object: after `-`, `~`, `->`, `=>`, `.`, `\`, `#`, `@`,
 *   `$`, `:`, `!` or `%` (a component of a structure or class, a path, an association, an enum
 *   value, a host variable, a parameter);
 * - a name the source declares is its own, and so are its other occurrences: in ABAP, a name
 *   followed by `TYPE` or `LIKE` (data objects, types, parameters, components), `DATA(x)`,
 *   `FINAL(x)`, `VALUE(x)`, `REFERENCE(x)`, `BEGIN OF x`; in CDS, BDEF and service definitions, an
 *   alias (`as x`, `alias x`) and a parameter or element (`x :`). Where the name is then used as a
 *   type (after `TYPE`, `REF TO`, `OF`, `as` in a `cast`, `:`), or as a class (`x=>`), it is the
 *   global object again;
 * - a string literal names an object when it is the whole name (`'ZCORE_I_STATUSVH'` in a value
 *   help, a message class in `id = 'ZCORE'`);
 * - a message class is used only where ABAP names one (`e001(zcore)`, `MESSAGE ID`, `id =`), and
 *   no other object there: a message class and a table often share a name.
 */

import type { SourceFile } from "./project.js";

/** A use of an object of a component in a source of the project. */
export interface ComponentUse {
  /** The object, upper case. */
  name: string;
  component: string;
  released: boolean;
  /** Released, but deprecated (C1, DEPRECATED). */
  deprecated: boolean;
  file: string;
  line: number;
  column: number;
}

/** The object types of the project whose sources may name an object of a component. */
const USING_TYPES = new Set(["DDLS", "DDLX", "DCLS", "BDEF", "SRVD", "CLAS", "INTF"]);

interface Token {
  kind: "id" | "str" | "sym";
  text: string;
  start: number;
}

const IDENTIFIER = /[A-Za-z_/][A-Za-z0-9_/]*/y;

/** The tokens of a source without its comments: ABAP (`*` lines, `"`, literals `'…'`, `` `…` ``, templates `|…|`) or CDS-like (line and block comments, `'…'`). */
function tokenize(content: string, abap: boolean): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const lineStart = (at: number): boolean => at === 0 || content[at - 1] === "\n";
  const toEndOfLine = (): void => {
    const end = content.indexOf("\n", i);
    i = end < 0 ? content.length : end;
  };
  /** A literal closed by `quote`, the quote doubled inside it (or, for a template, escaped with `\`). */
  const literal = (quote: string, backslash: boolean): void => {
    const start = i;
    let text = "";
    i++;
    while (i < content.length) {
      const c = content[i] as string;
      if (backslash && c === "\\") {
        text += content[i + 1] ?? "";
        i += 2;
        continue;
      }
      if (c === quote) {
        if (!backslash && content[i + 1] === quote) {
          text += quote;
          i += 2;
          continue;
        }
        i++;
        break;
      }
      if (c === "\n" && quote !== "|") {
        break;
      }
      text += c;
      i++;
    }
    tokens.push({ kind: "str", text, start });
  };
  while (i < content.length) {
    const c = content[i] as string;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (abap) {
      if ((c === "*" && lineStart(i)) || c === '"') {
        toEndOfLine();
        continue;
      }
      if (c === "'" || c === "`") {
        literal(c, false);
        continue;
      }
      if (c === "|") {
        literal("|", true);
        continue;
      }
    } else {
      if (c === "/" && content[i + 1] === "/") {
        toEndOfLine();
        continue;
      }
      if (c === "/" && content[i + 1] === "*") {
        const end = content.indexOf("*/", i + 2);
        i = end < 0 ? content.length : end + 2;
        continue;
      }
      if (c === "'") {
        literal("'", false);
        continue;
      }
    }
    IDENTIFIER.lastIndex = i;
    const match = IDENTIFIER.exec(content);
    if (match !== null) {
      tokens.push({ kind: "id", text: match[0], start: i });
      i += match[0].length;
      continue;
    }
    tokens.push({ kind: "sym", text: c, start: i });
    i++;
  }
  return tokens;
}

/** The characters right before a name that make it a member (a component, a path, a parameter), not an object. */
const MEMBER_PREFIX = new Set(["-", "~", ">", ".", "\\", "#", "@", "$", ":", "!", "%"]);

const upper = (token: Token | undefined): string => (token?.kind === "id" ? token.text.toUpperCase() : "");
const isSym = (token: Token | undefined, text: string): boolean => token?.kind === "sym" && token.text === text;

/** The context of the names of a source: which ones it declares, which occurrences are types, which are message classes. */
class SourceContext {
  private readonly casts = new Set<number>();
  /** The names the source declares (upper case). */
  public readonly declared = new Set<string>();
  /** The indexes of the tokens that declare a name. */
  private readonly declaring = new Set<number>();

  public constructor(
    private readonly content: string,
    public readonly tokens: Token[],
    private readonly abap: boolean,
  ) {
    // CDS: the `as` of a cast names a type; the parentheses of each cast
    const stack: number[] = [];
    let depth = 0;
    tokens.forEach((token, i) => {
      if (isSym(token, "(")) {
        depth++;
        if (upper(tokens[i - 1]) === "CAST") stack.push(depth);
      } else if (isSym(token, ")")) {
        if (stack[stack.length - 1] === depth) stack.pop();
        depth--;
      } else if (!abap && upper(token) === "AS" && stack.length > 0 && stack[stack.length - 1] === depth) {
        this.casts.add(i + 1);
      }
    });
    tokens.forEach((token, i) => {
      if (token.kind === "id" && this.declares(i)) {
        this.declaring.add(i);
        this.declared.add(token.text.toUpperCase());
      }
    });
  }

  /** Whether the token `i` declares a name of the source. */
  private declares(i: number): boolean {
    const previous = this.tokens[i - 1];
    const next = this.tokens[i + 1];
    if (this.abap) {
      const after = upper(next);
      if (after === "TYPE" || after === "LIKE") return true;
      // DATA(x), FINAL(x), VALUE(x), REFERENCE(x): the keyword right before the parenthesis
      const keyword = this.tokens[i - 2];
      if (isSym(previous, "(") && keyword !== undefined && keyword.start + keyword.text.length === previous?.start && ["DATA", "FINAL", "VALUE", "REFERENCE"].includes(upper(keyword))) return true;
      return upper(previous) === "OF" && ["BEGIN", "END"].includes(upper(this.tokens[i - 2]));
    }
    if (upper(previous) === "ALIAS") return true;
    if (upper(previous) === "AS" && !this.casts.has(i)) return true;
    // a parameter or an element: `name :` (not `::` of a path)
    return isSym(next, ":") && !isSym(this.tokens[i + 2], ":");
  }

  /** Whether the token `i` is in a member position (`a-b`, `a~b`, `a->b`, `_a.b`, `\_a`, `#V`, `@x`, `:p`…). */
  public member(i: number): boolean {
    const token = this.tokens[i] as Token;
    return token.start > 0 && MEMBER_PREFIX.has(this.content[token.start - 1] as string);
  }

  /** Whether the token `i` names a type or a class, even where the source declares the same name. */
  private global(i: number): boolean {
    const previous = this.tokens[i - 1];
    if (this.content.startsWith("=>", (this.tokens[i] as Token).start + (this.tokens[i] as Token).text.length)) return true;
    if (this.abap) return ["TYPE", "TO", "OF"].includes(upper(previous));
    return this.casts.has(i) || isSym(previous, ":");
  }

  /** Whether the token `i` may name an object of a component. */
  public candidate(i: number): boolean {
    if (this.declaring.has(i) || this.member(i)) return false;
    return !this.declared.has(upper(this.tokens[i])) || this.global(i);
  }

  /** Whether the token `i` names a message class: `e001(zcore)`, `MESSAGE ID zcore`, `ID 'zcore'`, `id = 'zcore'`, `msgid = 'zcore'`. */
  public messageClass(i: number): boolean {
    if (!this.abap) return false;
    const previous = this.tokens[i - 1];
    if (upper(previous) === "ID") return true;
    if (isSym(previous, "=") && ["ID", "MSGID"].includes(upper(this.tokens[i - 2]))) return true;
    return isSym(previous, "(") && /^[AEISWX]\d{3}$/.test(upper(this.tokens[i - 2])) && isSym(this.tokens[i + 1], ")");
  }
}

/**
 * The objects of the components the sources of the project name, with their position. A name
 * several objects of components share is released when one of those that fit its context is.
 */
export function componentUses(files: SourceFile[]): ComponentUse[] {
  const objects = new Map<string, SourceFile[]>();
  for (const file of files) {
    if (file.component !== undefined) {
      objects.set(file.name, [...(objects.get(file.name) ?? []), file]);
    }
  }
  if (objects.size === 0) {
    return [];
  }
  const uses: ComponentUse[] = [];
  for (const file of files) {
    if (file.component !== undefined || file.standard === true || !USING_TYPES.has(file.type) || file.extension === "xml") {
      continue;
    }
    scan(file, objects, uses);
  }
  return uses;
}

/** The names of `objects` a source uses, added to `uses`. */
function scan(file: SourceFile, objects: Map<string, SourceFile[]>, uses: ComponentUse[]): void {
  const abap = file.type === "CLAS" || file.type === "INTF";
  const context = new SourceContext(file.content, tokenize(file.content, abap), abap);
  const starts = [0];
  for (let i = 0; i < file.content.length; i++) {
    if (file.content[i] === "\n") starts.push(i + 1);
  }
  context.tokens.forEach((token, i) => {
    if (token.kind === "sym") return;
    const name = token.kind === "str" ? token.text.trim().toUpperCase() : token.text.toUpperCase();
    const named = objects.get(name);
    if (named === undefined || (token.kind === "id" && !context.candidate(i))) return;
    const message = context.messageClass(i);
    const fitting = named.filter((f) => (f.type === "MSAG") === message);
    if (fitting.length === 0) return;
    const object = fitting.find((f) => f.released === true) ?? (fitting[0] as SourceFile);
    // the position of the name: inside the quotes of a literal
    const offset = token.kind === "str" ? token.start + 1 + (token.text.length - token.text.trimStart().length) : token.start;
    let line = 0;
    while (line + 1 < starts.length && (starts[line + 1] as number) <= offset) line++;
    uses.push({ name: object.name, component: object.component as string, released: object.released === true, deprecated: object.deprecated === true, file: file.path, line: line + 1, column: offset - (starts[line] as number) + 1 });
  });
}

/**
 * D225: the CDS entities of the project, and the standard views, that its classes name: ABAP SQL
 * reads them, and the types are theirs, whether the service exposes them or not.
 */
export function entitiesReadByAbap(files: SourceFile[]): string[] {
  const own = files.filter((f) => f.component === undefined);
  const objects = new Map(own.filter((f) => f.type === "DDLS").map((f) => [f.name, [f]]));
  const uses: ComponentUse[] = [];
  for (const file of own.filter((f) => (f.type === "CLAS" || f.type === "INTF") && f.extension !== "xml" && f.standard !== true)) {
    scan(file, objects, uses);
  }
  return [...new Set(uses.map((u) => u.name))];
}

/**
 * D160: the CDS entities of a component that its own classes name (the behavior pools of the
 * business objects the application runs, and the classes they use): the ABAP SQL of the component
 * reads its own views, released or not, as on SAP, where it runs in the component.
 */
export function componentInternalReads(files: SourceFile[], components: ReadonlySet<string>): ComponentUse[] {
  const uses: ComponentUse[] = [];
  for (const component of components) {
    const own = files.filter((f) => f.component === component);
    const objects = new Map<string, SourceFile[]>();
    for (const file of own.filter((f) => f.type === "DDLS")) {
      objects.set(file.name, [...(objects.get(file.name) ?? []), file]);
    }
    for (const file of own.filter((f) => (f.type === "CLAS" || f.type === "INTF") && f.extension !== "xml")) {
      scan(file, objects, uses);
    }
  }
  return uses;
}
