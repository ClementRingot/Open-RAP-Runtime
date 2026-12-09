/**
 * The HTML templates of the print forms of the enhanced mode (decision D145): HTML with
 * placeholders, filled with the XML data of the form (the data of a form data provider,
 * cl_fp_fdp_services), then laid out on pages by the application.
 *
 * - `{{Name}}`: the text of the child element `Name` of the current node, else of its ancestors
 *   (HTML-escaped); `{{_Assoc.Name}}` goes down a path; `{{page}}` and `{{pages}}` in a header
 *   or footer are the number of the page and the count of pages;
 * - `{{#each _Assoc}}…{{/each}}`: once for each child element `_Assoc`, which becomes the
 *   current node;
 * - `{{#if Name}}…{{else}}…{{/if}}`: when the text of `Name` is not empty (nor `0`, nor
 *   `false`), or when it has child elements.
 */

/** A node of the XML data: an element, its text, its child elements. */
export interface FormDataNode {
  name: string;
  text: string;
  children: FormDataNode[];
}

/** A tag of a template: `{{…}}`. */
const TAG = /\{\{\s*([#/]?)\s*([A-Za-z_][A-Za-z0-9_.]*)?\s*([A-Za-z_][A-Za-z0-9_.]*)?\s*\}\}/g;

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** The placeholders of the page, filled when the pages are known. */
export const PAGE_PLACEHOLDERS = ["page", "pages"];

interface Block {
  kind: "each" | "if";
  path: string;
  /** The parts of the block, and of its `{{else}}` part. */
  body: Part[];
  otherwise: Part[];
}

type Part = string | { path: string } | Block;

/** The template as parts, or the first error, with the offset of the tag. */
function parse(template: string): { parts: Part[] } | { error: string; offset: number } {
  const root: Part[] = [];
  const stack: Array<{ block: Block; offset: number; inElse: boolean }> = [];
  const target = (): Part[] => {
    const top = stack[stack.length - 1];
    return top === undefined ? root : top.inElse ? top.block.otherwise : top.block.body;
  };
  let last = 0;
  for (const match of template.matchAll(TAG)) {
    const offset = match.index ?? 0;
    if (offset > last) {
      target().push(template.slice(last, offset));
    }
    last = offset + match[0].length;
    const [, sign = "", first = "", second = ""] = match;
    if (sign === "#") {
      if (first !== "each" && first !== "if") {
        return { error: `{{#${first}}}: a block is {{#each …}} or {{#if …}}`, offset };
      }
      if (second === "") {
        return { error: `{{#${first}}} needs the name of an element`, offset };
      }
      const block: Block = { kind: first, path: second, body: [], otherwise: [] };
      target().push(block);
      stack.push({ block, offset, inElse: false });
    } else if (sign === "/") {
      const top = stack.pop();
      if (top === undefined || top.block.kind !== first) {
        return { error: `{{/${first}}} closes no {{#${first}}}`, offset };
      }
    } else if (first === "else" && second === "") {
      const top = stack[stack.length - 1];
      if (top === undefined || top.block.kind !== "if" || top.inElse) {
        return { error: "{{else}} outside of an {{#if …}}", offset };
      }
      top.inElse = true;
    } else if (first !== "" && second === "") {
      target().push({ path: first });
    } else {
      return { error: `${match[0]}: a placeholder is {{Element}} or {{_Association.Element}}`, offset };
    }
  }
  const open = stack.pop();
  if (open !== undefined) {
    return { error: `{{#${open.block.kind} ${open.block.path}}} is not closed by {{/${open.block.kind}}}`, offset: open.offset };
  }
  if (last < template.length) {
    root.push(template.slice(last));
  }
  return { parts: root };
}

/** The errors of a template: unbalanced or unknown blocks. */
export function checkFormTemplate(template: string): Array<{ message: string; offset: number }> {
  const parsed = parse(template);
  return "error" in parsed ? [{ message: parsed.error, offset: parsed.offset }] : [];
}

/** The nodes of a path from a node: `_Booking.Price`. */
function resolve(scopes: readonly FormDataNode[], path: string): FormDataNode[] {
  const names = path.split(".");
  for (let i = scopes.length - 1; i >= 0; i--) {
    let nodes: FormDataNode[] = [scopes[i] as FormDataNode];
    for (const name of names) {
      nodes = nodes.flatMap((n) => n.children.filter((c) => c.name === name));
    }
    if (nodes.length > 0) {
      return nodes;
    }
  }
  return [];
}

function truthy(nodes: readonly FormDataNode[]): boolean {
  const node = nodes[0];
  if (node === undefined) return false;
  if (node.children.length > 0) return true;
  const text = node.text.trim();
  return text !== "" && text !== "0" && text.toLowerCase() !== "false" && !/^0+(\.0+)?$/.test(text);
}

function expand(parts: readonly Part[], scopes: readonly FormDataNode[], out: string[]): void {
  for (const part of parts) {
    if (typeof part === "string") {
      out.push(part);
    } else if (!("kind" in part)) {
      if (PAGE_PLACEHOLDERS.includes(part.path) && resolve(scopes, part.path).length === 0) {
        out.push(`{{${part.path}}}`);
        continue;
      }
      const text = resolve(scopes, part.path)[0]?.text ?? "";
      out.push(text.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c));
    } else if (part.kind === "each") {
      for (const node of resolve(scopes, part.path)) {
        expand(part.body, [...scopes, node], out);
      }
    } else {
      expand(truthy(resolve(scopes, part.path)) ? part.body : part.otherwise, scopes, out);
    }
  }
}

/** The HTML of a template filled with a node; an Error for a wrong template. */
export function expandFormTemplate(template: string, node: FormDataNode): string {
  const parsed = parse(template);
  if ("error" in parsed) {
    throw new Error(parsed.error);
  }
  const out: string[] = [];
  expand(parsed.parts, [node], out);
  return out.join("");
}
