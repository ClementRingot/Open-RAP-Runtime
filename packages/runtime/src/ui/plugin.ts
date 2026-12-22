/**
 * Serves the generated UI: the application (`ui/` of the generated folder) at `/ui/`, and the
 * OpenUI5 resources at `/resources/` (npm packages of OpenUI5, see resources.ts). The preload
 * bundles (D129): `Component-preload.js` of each application, computed from its folder unless
 * the folder holds one; the text resources compressed with gzip when the browser accepts it.
 * With an OpenUI5 CDN (`UI5_CDN`, by default, D166), the pages bootstrap from the CDN instead:
 * the server neither compiles a theme nor computes a bundle of OpenUI5.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { Ui5Resources } from "./resources.js";

export interface UiOptions {
  /** The `ui/` folder of the generated application. */
  dir: string;
  /** A folder whose node_modules hold the OpenUI5 packages (default: the parent of `dir`). */
  resourcesFrom?: string;
  /** Where `/` leads (default: the application, `/ui/index.html`). */
  home?: string;
  /** Serve the preload bundles of a UI5 build (default true, D129). */
  bundle?: boolean;
  /**
   * OpenUI5 from a CDN (D166, `UI5_CDN`): `openui5` for `https://sdk.openui5.org/<version>/`, the
   * version of the packages, or the URL of a folder holding `resources/` of that version.
   */
  cdn?: string;
}

/**
 * The CDN of the UI from the environment (D166): `UI5_CDN`, `openui5` when it is not set, none
 * (OpenUI5 from the packages, prepared at build time) with `UI5_CDN=off`.
 */
export function cdnFromEnvironment(env: Record<string, string | undefined>): string | undefined {
  const value = env["UI5_CDN"];
  return value === "off" ? undefined : value === undefined || value === "" ? "openui5" : value;
}

/** The CDN of OpenUI5 with the version of the packages (D166). */
export const OPENUI5_CDN = "https://sdk.openui5.org/";

/**
 * The URL of the folder holding `resources/` on the CDN of `UI5_CDN` (with a `/` at its end):
 * `openui5` gives the OpenUI5 CDN at the version of the packages; else an http(s) URL.
 */
export function cdnBase(value: string, version: string): string {
  if (value === "openui5") {
    return `${OPENUI5_CDN}${version}/`;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`UI5_CDN: "${value}" is neither openui5 nor an http(s) URL`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`UI5_CDN: "${value}" is neither openui5 nor an http(s) URL`);
  }
  const base = url.href.replace(/\/resources\/?$/, "/");
  return base.endsWith("/") ? base : `${base}/`;
}

/**
 * The page with its UI5 bootstrap from the CDN (D166): the `src` of `<script
 * id="sap-ui-bootstrap">` when it is relative and ends with `resources/sap-ui-….js` (as the
 * generated pages and the index.html of the SAP Fiori tools write it). A bootstrap from another
 * address is left as it is.
 */
export function cdnBootstrap(html: string, base: string): string {
  return html.replace(/<script\b[^>]*>/gi, (tag) => {
    if (!/\bid\s*=\s*["']sap-ui-bootstrap["']/i.test(tag)) return tag;
    return tag.replace(/(\ssrc\s*=\s*)(["'])([^"']*)\2/i, (attribute, name: string, quote: string, src: string) => {
      const file = /^(?![a-z][a-z0-9+.-]*:|\/\/)(?:[^?#]*\/)?resources\/(sap-ui-[\w-]+\.js)$/i.exec(src);
      return file === null ? attribute : `${name}${quote}${base}resources/${file[1] as string}${quote}`;
    });
  });
}

const COMPRESSED = /^(application\/(javascript|json|xml)|text\/)/;
/** Below this size, the compression costs more than it saves. */
const MIN_COMPRESSED = 1024;

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".properties": "text/plain; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
};

/** What serves the OpenUI5 resources and the folders of the UIs of a server, with their bundles. */
class UiServer {
  // the compressed OpenUI5 resources, which do not change while the server runs
  private readonly compressed = new Map<string, Buffer>();

  /** `cdn`: the folder holding `resources/` on the CDN of OpenUI5 (D166). */
  public constructor(
    public readonly resources: Ui5Resources,
    public readonly cdn?: string,
  ) {}

  /** Sends a text body, compressed with gzip when the browser accepts it (and `key` caches it). */
  public send(request: FastifyRequest, reply: FastifyReply, type: string, body: Buffer | string, key?: string): FastifyReply {
    reply.type(type);
    const size = typeof body === "string" ? Buffer.byteLength(body) : body.length;
    if (!COMPRESSED.test(type) || size < MIN_COMPRESSED || !/\bgzip\b/.test(String(request.headers["accept-encoding"] ?? ""))) {
      return reply.send(body);
    }
    let zipped = key === undefined ? undefined : this.compressed.get(key);
    if (zipped === undefined) {
      zipped = gzipSync(body);
      if (key !== undefined) this.compressed.set(key, zipped);
    }
    return reply.header("Content-Encoding", "gzip").header("Vary", "Accept-Encoding").send(zipped);
  }

  /** An OpenUI5 resource (below `resources/`). */
  public async sendResource(name: string, request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    if (this.cdn !== undefined) {
      // a page or a module that still asks the server: the same resource on the CDN (D166)
      const clean = path.posix.normalize(name).replace(/^(\.\.(\/|$))+/, "").replace(/^\/+/, "");
      return reply.redirect(`${this.cdn}resources/${clean.split("/").map(encodeURIComponent).join("/")}`);
    }
    const resource = await this.resources.get(name);
    if (resource === undefined) {
      return reply.status(404).type("text/plain").send("Not found");
    }
    reply.header("Cache-Control", "public, max-age=3600");
    return this.send(request, reply, resource.type, resource.body, name);
  }

  /** A file of the UI folder `root`, or the `Component-preload.js` of one of its applications. */
  public async sendFile(root: string, relative: string, request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const file = path.join(root, relative);
    if (file !== root && !file.startsWith(root.endsWith(path.sep) ? root : `${root}${path.sep}`)) {
      return reply.status(404).send("Not found");
    }
    try {
      const body = await readFile(file);
      reply.header("Cache-Control", "no-cache");
      if (this.cdn !== undefined && path.extname(file) === ".html") {
        return this.send(request, reply, TYPES[".html"] as string, cdnBootstrap(body.toString("utf8"), this.cdn));
      }
      return this.send(request, reply, TYPES[path.extname(file)] ?? "application/octet-stream", body);
    } catch {
      // the preload of an application without its own (D129): its files and the modules they need
      if (path.basename(file) === "Component-preload.js") {
        // prepared at build time (D166): it does not change, its compression is kept
        const prepared = this.cdn === undefined ? this.resources.preparedPreload(path.dirname(file)) : undefined;
        if (prepared !== undefined) {
          reply.header("Cache-Control", "no-cache");
          return this.send(request, reply, TYPES[".js"] as string, prepared, `preload:${file}`);
        }
        const preload = this.resources.componentPreload(path.dirname(file), this.cdn !== undefined);
        if (preload !== undefined) {
          reply.header("Cache-Control", "no-cache");
          return this.send(request, reply, TYPES[".js"] as string, preload);
        }
      }
      // the debug sources of a UI5 build (sap-ui-debug=true): the sources themselves
      const debug = /^(.+)-dbg((?:\.controller|\.view|\.fragment)?\.js)$/.exec(relative);
      if (debug !== null) {
        return this.sendFile(root, `${debug[1]}${debug[2]}`, request, reply);
      }
      return reply.status(404).type("text/plain").send("Not found");
    }
  }
}

const servers = new WeakMap<FastifyInstance, UiServer>();

const relativePath = (request: FastifyRequest): string => path.posix.normalize((request.params as { "*": string })["*"] || "index.html").replace(/^(\.\.(\/|$))+/, "");

export async function registerUi(app: FastifyInstance, options: UiOptions): Promise<void> {
  const root = path.resolve(options.dir);
  const resources = new Ui5Resources(options.resourcesFrom ?? path.dirname(root), undefined, { bundle: options.bundle ?? true });
  const server = new UiServer(resources, options.cdn === undefined || options.cdn === "" ? undefined : cdnBase(options.cdn, resources.version));
  servers.set(app, server);

  app.get("/resources/*", async (request, reply) => server.sendResource((request.params as { "*": string })["*"], request, reply));

  app.get("/ui/*", async (request, reply) => {
    const relative = relativePath(request);
    // a freestyle application (D125) bootstraps from resources/ next to its index.html, as the UI5
    // tooling serves it (the index.html of the SAP Fiori tools): the OpenUI5 resources
    const freestyle = /^webapps\/[a-z][a-z0-9-]*\/resources\/(.+)$/.exec(relative);
    if (freestyle !== null) {
      return server.sendResource(freestyle[1] as string, request, reply);
    }
    return server.sendFile(root, relative, request, reply);
  });

  app.get("/ui", async (_request, reply) => reply.redirect("/ui/index.html"));
  app.get("/", async (_request, reply) => reply.redirect(options.home ?? "/ui/index.html"));
}

/**
 * Serves the UI folder `dir` at `/<mount>/` (the development launchpad and documentation of
 * `rapt dev`), as `/ui/`: with the preloads of its applications (D129).
 */
export function registerUiFolder(app: FastifyInstance, mount: string, dir: string, resourcesFrom: string): void {
  const root = path.resolve(dir);
  let server = servers.get(app);
  if (server === undefined) {
    server = new UiServer(new Ui5Resources(resourcesFrom));
    servers.set(app, server);
  }
  const served = server;
  app.get(`/${mount}/*`, async (request, reply) => served.sendFile(root, relativePath(request), request, reply));
  app.get(`/${mount}`, async (_request, reply) => reply.redirect(`/${mount}/index.html`));
}
