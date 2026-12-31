/**
 * Transport-independent OData request handling, shared by the HTTP routes and the parts of a
 * $batch. Reads are served here; writes and operations are delegated to a write handler
 * (the managed RAP runtime).
 */

import { abapLanguage } from "../abap/bridge.js";
import type { User } from "../auth/user.js";
import { withParameters } from "./access.js";
import { isJsonBatch, parseBatch, parseJsonBatch, serializeBatch, serializeJsonBatch, type BatchItem, type BatchRequestPart, type BatchResponseItem, type BatchResponsePart } from "./batch.js";
import { badRequest, methodNotAllowed, notFound, notImplemented, ODataError, type ODataMessage } from "./errors.js";
import { etagOf, JsonWriter, stringify } from "./json.js";
import type { ReadEngine } from "./read.js";
import type { Key, ServiceRuntime, TypeInfo } from "./service.js";
import type { QueryOptions, Segment } from "./uri/ast.js";
import { toJson, type CanonicalValue } from "../values.js";
import { acceptsMimeType, type ODataProperty } from "@open-rap/model";
import { isHierarchical, parseQueryOptions, parseQueryString, parseResourcePath } from "./uri/parser.js";

/** A MIME type as a header can carry it: `type/subtype`, with parameters. */
const MIME_TYPE = /^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+(\s*;[\x20-\x7e]*)?$/;
/** The types a browser shows without running anything: kept inline; the others are downloaded, sandboxed (D133). */
const PASSIVE_TYPES = /^(image\/(png|jpeg|gif|webp|bmp|avif|x-icon|vnd\.microsoft\.icon)|application\/pdf|text\/plain|text\/csv|audio\/[a-z0-9.+-]+|video\/[a-z0-9.+-]+)$/;

export interface ODataRequest {
  method: string;
  /** Path relative to the service root, without query. */
  path: string;
  query: string;
  headers: Record<string, string | undefined>;
  body?: string;
  /** D133: the bytes of a PUT on a stream property (any media type but JSON). */
  data?: Buffer;
  contentId?: string;
}

export interface ODataResponse {
  status: number;
  headers: Record<string, string>;
  /** Text, or (D133) the bytes of a stream. */
  body?: string | Buffer;
  /** Requests of a change set: the response is rendered once the change set is saved. */
  deferred?: () => Promise<ODataResponse>;
}

export interface HandlerContext {
  user: User;
  ieee754: boolean;
  language: string;
  /** Change set of a $batch: shared by its requests, saved at its end (managed runtime). */
  changeset?: unknown;
  /** Entities created in the change set, by Content-ID: their canonical URL. */
  contentIds?: Map<string, string>;
}

/** The parsed target of a request. */
export interface Target {
  segments: Segment[];
  options: QueryOptions;
}

export interface WriteHandler {
  /** Handles POST, PATCH, PUT, DELETE and operation calls. */
  handle(request: ODataRequest, target: Target, ctx: HandlerContext): Promise<ODataResponse>;
  /**
   * Runs the requests of a change set in one LUW: all succeed or all fail. `run` throws a
   * ChangesetFailure when a request fails; the responses it returns may be deferred.
   */
  changeset(run: (ctx: HandlerContext) => Promise<Array<{ response: ODataResponse; contentId?: string }>>, ctx: HandlerContext): Promise<BatchResponsePart[] | ODataResponse>;
  /** Service root, for the Location headers. */
  setServicePath?(path: string): void;
  /** Instance feature control and other computed values for rows about to be returned. */
  enrich?(info: TypeInfo, rows: Array<Record<string, unknown>>, options: QueryOptions, ctx: HandlerContext): Promise<void>;
}

export const JSON_TYPE = (ieee754: boolean): string => `application/json;odata.metadata=minimal;IEEE754Compatible=${ieee754 ? "true" : "false"}`;

export function isIeee754(headers: Record<string, string | undefined>): boolean {
  return /IEEE754Compatible=true/i.test(`${headers["accept"] ?? ""} ${headers["content-type"] ?? ""}`);
}

export function jsonResponse(status: number, body: unknown, ieee754: boolean, extra: Record<string, string> = {}): ODataResponse {
  return {
    status,
    headers: { "Content-Type": JSON_TYPE(ieee754), "OData-Version": "4.0", ...extra },
    body: typeof body === "string" ? body : stringify(body as Parameters<typeof stringify>[0]),
  };
}

/** Receives the unexpected errors (not ODataError): the application logs them. */
let internalErrorListener: (error: unknown) => void = (error) => {
  if (process.env["RAPT_DEBUG"] !== undefined) {
    console.error(error);
  }
};

export function onInternalError(listener: (error: unknown) => void): void {
  internalErrorListener = listener;
}

export function errorResponse(error: unknown, ieee754: boolean): ODataResponse {
  if (!(error instanceof ODataError)) {
    internalErrorListener(error);
  }
  const odata = error instanceof ODataError ? error : new ODataError(500, "INTERNAL_ERROR", "Internal server error");
  return jsonResponse(odata.status, odata.toJSON(), ieee754, odata.headers);
}

/** Success, information and warning messages, for the `sap-messages` response header. */
export function sapMessagesHeader(messages: ODataMessage[]): Record<string, string> {
  if (messages.length === 0) {
    return {};
  }
  const numeric = { success: 1, info: 2, warning: 3, error: 4 } as const;
  return {
    "sap-messages": JSON.stringify(
      messages.map((m) => ({ code: m.code, message: m.message, ...(m.target === undefined ? {} : { target: m.target }), numericSeverity: numeric[m.severity], transition: true })),
    ),
  };
}

export class ODataHandler {
  public readonly json: JsonWriter;

  public constructor(
    private readonly service: ServiceRuntime,
    private readonly read: ReadEngine,
    private readonly metadata: string,
    private readonly writes?: WriteHandler,
  ) {
    this.json = new JsonWriter(service, read);
  }

  public parse(request: ODataRequest, ctx: HandlerContext): Target {
    let path = request.path;
    // $<Content-ID> references of a change set, or of a JSON batch (an id of letters and digits, D95)
    const reference = /^\$([A-Za-z0-9_.~-]+)(\/.*)?$/.exec(path);
    if (reference !== null) {
      const url = ctx.contentIds?.get(reference[1] as string);
      if (url === undefined) {
        throw badRequest(`Unknown Content-ID reference $${reference[1] as string}`);
      }
      path = `${url}${reference[2] ?? ""}`;
    }
    const segments = parseResourcePath(path, (name) => this.service.isEntitySet(name), this.service.namespace);
    const options = parseQueryOptions(parseQueryString(request.query));
    return { segments, options };
  }

  public async handle(request: ODataRequest, ctx: HandlerContext): Promise<ODataResponse> {
    try {
      const path = request.path.replace(/^\/+/, "");
      if (path === "" || path === "/") {
        if (request.method !== "GET" && request.method !== "HEAD") {
          throw methodNotAllowed("The service document is read-only");
        }
        return this.serviceDocument(ctx);
      }
      if (path === "$metadata") {
        if (request.method !== "GET" && request.method !== "HEAD") {
          throw methodNotAllowed("$metadata is read-only");
        }
        return { status: 200, headers: { "Content-Type": "application/xml", "OData-Version": "4.0" }, body: this.metadata };
      }
      if (path === "$batch") {
        if (request.method !== "POST") {
          throw methodNotAllowed("$batch requires POST");
        }
        return await this.batch(request, ctx);
      }
      const target = this.parse({ ...request, path }, ctx);
      if (request.method === "GET" || request.method === "HEAD") {
        const last = target.segments[target.segments.length - 1];
        if (last?.kind === "operation") {
          return await this.write(request, target, ctx);
        }
        return await this.get(target, ctx);
      }
      if (request.method === "PUT" || request.method === "DELETE") {
        const stream = await this.streamWrite(request, target, ctx);
        if (stream !== undefined) {
          return stream;
        }
      }
      return await this.write(request, target, ctx);
    } catch (error) {
      return errorResponse(error, ctx.ieee754);
    }
  }

  /** The stream property of a single entity a path ends with (`Travel(…)/Attachment`, D133). */
  private async streamOf(segments: Segment[]): Promise<{ owner: Awaited<ReturnType<ODataHandler["resolve"]>>; name: string; media: NonNullable<ODataProperty["media"]> } | undefined> {
    const last = segments[segments.length - 1];
    if (last?.kind !== "navigation" || last.key !== undefined || segments.length < 2) {
      return undefined;
    }
    const owner = await this.resolve(segments.slice(0, -1));
    const property = owner.info.properties.get(last.name)?.property;
    if (property?.media === undefined || !owner.single || owner.count) {
      return undefined;
    }
    return { owner, name: last.name, media: property.media };
  }

  /**
   * D133: PUT on a stream property writes its content, DELETE clears it, as RAP does: an update of
   * the instance (its behavior, its validations and determinations, If-Match), with the MIME type
   * of the request (Content-Type) and its file name (Content-Disposition, Slug) in their elements.
   */
  private async streamWrite(request: ODataRequest, target: Target, ctx: HandlerContext): Promise<ODataResponse | undefined> {
    const stream = await this.streamOf(target.segments);
    if (stream === undefined) {
      return undefined;
    }
    const values: Record<string, string | null> = {};
    if (request.method === "PUT") {
      const data = request.data ?? Buffer.from(request.body ?? "", "utf8");
      const type = (request.headers["content-type"] ?? "application/octet-stream").split(";")[0]?.trim() || "application/octet-stream";
      if (!acceptsMimeType(stream.media, type)) {
        throw new ODataError(415, "UNSUPPORTED_MEDIA_TYPE", `${stream.name}: the media type ${type} is not accepted (${(stream.media.acceptableMimeTypes ?? []).join(", ")})`, stream.name);
      }
      values[stream.name] = data.length === 0 ? null : data.toString("base64url");
      if (stream.media.mimeType !== undefined) values[stream.media.mimeType] = data.length === 0 ? "" : type;
      const fileName = fileNameOf(request.headers);
      if (stream.media.fileName !== undefined && fileName !== undefined) values[stream.media.fileName] = fileName;
    } else {
      values[stream.name] = null;
      if (stream.media.mimeType !== undefined) values[stream.media.mimeType] = "";
      if (stream.media.fileName !== undefined) values[stream.media.fileName] = "";
    }
    const segments = target.segments.slice(0, -1);
    const path = request.path.replace(/\/[^/]*$/, "");
    const update: ODataRequest = {
      method: "PATCH",
      path,
      query: "",
      headers: { ...request.headers, "content-type": "application/json", prefer: "return=minimal" },
      body: JSON.stringify(values),
    };
    const response = await this.write(update, { segments, options: {} }, ctx);
    if (response.status >= 300 || response.deferred !== undefined) {
      return response;
    }
    const headers: Record<string, string> = { "OData-Version": "4.0" };
    if (response.headers["ETag"] !== undefined) headers["ETag"] = response.headers["ETag"];
    return { status: 204, headers, body: "" };
  }

  private async write(request: ODataRequest, target: Target, ctx: HandlerContext): Promise<ODataResponse> {
    if (this.writes === undefined) {
      throw notImplemented(`${request.method} requests`);
    }
    return this.writes.handle(request, target, ctx);
  }

  private serviceDocument(ctx: HandlerContext): ODataResponse {
    return jsonResponse(
      200,
      { "@odata.context": "$metadata", value: this.service.odata.entitySets.map((s) => ({ name: s.name, kind: "EntitySet", url: s.name })) },
      ctx.ieee754,
    );
  }

  /** Resolves the segments of a read to an entity set, an optional key and a navigation scope. */
  private async resolve(segments: Segment[]): Promise<{ info: TypeInfo; key?: Key; scope: import("kysely").RawBuilder<unknown>[]; single: boolean; count: boolean; toOne: boolean }> {
    const [first, ...rest] = segments;
    if (first === undefined || first.kind !== "entitySet") {
      throw badRequest("The resource path must start with an entity set");
    }
    let info = this.service.set(first.name);
    let key: Key | undefined = first.key === undefined ? undefined : this.service.key(info, first.key);
    let scope: import("kysely").RawBuilder<unknown>[] = [];
    let single = key !== undefined;
    let count = false;
    let toOne = false;
    for (const segment of rest) {
      if (segment.kind === "count") {
        if (single) {
          throw badRequest("$count applies to collections");
        }
        count = true;
        continue;
      }
      if (segment.kind !== "navigation") {
        throw notImplemented(`The resource path segment ${segment.kind}`);
      }
      if (!single || key === undefined) {
        throw badRequest(`${segment.name}: navigation needs a single entity`);
      }
      const navigation = await this.read.navigationScope(info, key, segment.name);
      if (navigation === undefined) {
        throw notFound(`${info.set.name}${this.service.keyPredicate(info, key)}`);
      }
      info = navigation.target;
      scope = navigation.scope;
      key = segment.key === undefined ? undefined : this.service.key(info, segment.key);
      single = !navigation.collection || key !== undefined;
      toOne = !navigation.collection && key === undefined;
      if (key !== undefined) {
        // the instance must be reached through the navigation: keep its scope
        scope = [...scope, ...this.read.keyConditions(info, key)];
      }
    }
    const result: { info: TypeInfo; key?: Key; scope: import("kysely").RawBuilder<unknown>[]; single: boolean; count: boolean; toOne: boolean } = { info, scope, single, count, toOne };
    if (key !== undefined) {
      result.key = key;
    }
    return result;
  }

  /**
   * A property of a single entity (`Travel(…)/Description`), or its raw value (`…/Description/$value`)
   * (D95); undefined when the path is not one.
   */
  private async property(target: Target, ctx: HandlerContext): Promise<ODataResponse | undefined> {
    // D133: the content of a stream property, with its MIME type and its file name
    const stream = await this.streamOf(target.segments);
    if (stream !== undefined) {
      const { owner } = stream;
      const select = [[stream.name], ...[stream.media.mimeType, stream.media.fileName].filter((n): n is string => n !== undefined).map((n) => [n])];
      const options = { select, streamContent: stream.name };
      const row =
        owner.key !== undefined && owner.scope.length === 0
          ? await this.read.readOne(owner.info, owner.key, options)
          : (await this.read.readCollection(owner.info, { ...options, top: 1 }, owner.scope, false)).rows[0];
      if (row === undefined) {
        throw notFound(`${owner.info.set.name}${owner.key === undefined ? "" : this.service.keyPredicate(owner.info, owner.key)}`);
      }
      const content = row[stream.name];
      if (content === null || content === undefined || content === "") {
        return { status: 204, headers: { "OData-Version": "4.0" }, body: "" };
      }
      const stored = stream.media.mimeType === undefined ? "" : String(row[stream.media.mimeType] ?? "").trim();
      const fileName = stream.media.fileName === undefined ? "" : String(row[stream.media.fileName] ?? "");
      // the type comes from the uploader: a malformed one is sent as bytes, and a type a browser
      // runs (HTML, SVG, XML…) is downloaded in a sandbox, never shown on the origin of the app
      const mimeType = MIME_TYPE.test(stored) ? stored : "application/octet-stream";
      const passive = PASSIVE_TYPES.test(mimeType.split(";")[0]?.trim().toLowerCase() ?? "");
      const headers: Record<string, string> = { "Content-Type": mimeType, "OData-Version": "4.0", "X-Content-Type-Options": "nosniff" };
      if (!passive) {
        headers["Content-Security-Policy"] = "default-src 'none'; sandbox";
      }
      const disposition = passive ? stream.media.disposition : "attachment";
      headers["Content-Disposition"] = `${disposition}${fileName === "" ? "" : `; filename="${fileName.replace(/["\\\r\n]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(fileName)}`}`;
      return { status: 200, headers, body: Buffer.from(String(content), "hex") };
    }
    let segments = target.segments;
    const raw = segments[segments.length - 1]?.kind === "value";
    if (raw) segments = segments.slice(0, -1);
    const last = segments[segments.length - 1];
    if (last?.kind !== "navigation" || last.key !== undefined || segments.length < 2) {
      // D150: an entity of a RAP service is not a media entity (HasStream): its streams are stream properties (D133)
      if (raw) throw badRequest("$value applies to a property of an entity: an entity of a RAP service is not a media entity, its streams are stream properties");
      return undefined;
    }
    const owner = await this.resolve(segments.slice(0, -1));
    if (!owner.single || owner.count || !owner.info.properties.has(last.name) || owner.info.navigations.has(last.name)) {
      if (raw) throw badRequest(`$value: ${last.name} is not a property of a single entity`);
      return undefined;
    }
    const options = { select: [[last.name]] };
    const row =
      owner.key !== undefined && owner.scope.length === 0
        ? await this.read.readOne(owner.info, owner.key, options)
        : (await this.read.readCollection(owner.info, { ...options, top: 1 }, owner.scope, false)).rows[0];
    if (row === undefined) {
      throw notFound(`${owner.info.set.name}${owner.key === undefined ? "" : this.service.keyPredicate(owner.info, owner.key)}`);
    }
    const edm = this.service.property(owner.info, last.name).property.edm;
    const canonical = (row[last.name] ?? null) as CanonicalValue;
    const value = toJson(edm, canonical, ctx.ieee754);
    // a null value: 204 No Content, for the property and for its raw value
    if (value === null) {
      return { status: 204, headers: { "OData-Version": "4.0" }, body: "" };
    }
    if (raw) {
      // the raw value: the text of a JSON string, the digits of a number (exact for a decimal)
      const text = typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? String(value) : String(toJson(edm, canonical, true));
      return { status: 200, headers: { "Content-Type": "text/plain;charset=utf-8", "OData-Version": "4.0" }, body: text };
    }
    const context = `$metadata#${owner.info.set.name}${owner.key === undefined ? "" : this.service.keyPredicate(owner.info, owner.key)}/${last.name}`;
    return jsonResponse(200, { "@odata.context": context, value }, ctx.ieee754);
  }

  private async get(target: Target, ctx: HandlerContext): Promise<ODataResponse> {
    // D107: a parameterized view is read as View(p=…)/Set, its parameters set on the transaction
    const first = target.segments[0];
    if (first?.kind === "entitySet" && this.service.isEntitySet(first.name) && this.service.set(first.name).set.parameters !== undefined) {
      const next = target.segments[1];
      if (next?.kind !== "navigation" || next.name !== "Set") {
        throw badRequest(`${first.name} has parameters: read ${first.name}(…)/Set`);
      }
      const settings = this.service.parameterSettings(this.service.set(first.name), first.key, { user: ctx.user.abapName, language: abapLanguage(ctx.language), date: new Date().toISOString().slice(0, 10) });
      const segments: Segment[] = [next.key === undefined ? { kind: "entitySet", name: first.name } : { kind: "entitySet", name: first.name, key: next.key }, ...target.segments.slice(2)];
      return withParameters(settings, () => this.getResults({ ...target, segments }, ctx));
    }
    // D107: a view reading a parameterized view with the values it gives
    if (first?.kind === "entitySet" && this.service.isEntitySet(first.name) && this.service.needsParameters(this.service.set(first.name))) {
      const settings = this.service.parameterSettings(this.service.set(first.name), undefined, { user: ctx.user.abapName, language: abapLanguage(ctx.language), date: new Date().toISOString().slice(0, 10) });
      return withParameters(settings, () => this.getResults(target, ctx));
    }
    return this.getResults(target, ctx);
  }

  private async getResults(target: Target, ctx: HandlerContext): Promise<ODataResponse> {
    const property = await this.property(target, ctx);
    if (property !== undefined) {
      return property;
    }
    const { info, key, scope, single, count, toOne } = await this.resolve(target.segments);
    if (count) {
      const n = await this.read.count(info, target.options, scope);
      return { status: 200, headers: { "Content-Type": "text/plain", "OData-Version": "4.0" }, body: String(n) };
    }
    if (single) {
      const row =
        key !== undefined && scope.length === 0
          ? await this.read.readOne(info, key, target.options)
          : (await this.read.readCollection(info, { ...target.options, top: 1 }, scope, false)).rows[0];
      if (row === undefined && toOne) {
        // a single-valued navigation without target (OData V4: 204 No Content)
        return { status: 204, headers: { "OData-Version": "4.0" }, body: "" };
      }
      if (row === undefined) {
        throw notFound(`${info.set.name}${key === undefined ? "" : this.service.keyPredicate(info, key)}`);
      }
      await this.writes?.enrich?.(info, [row], target.options, ctx);
      const body = { "@odata.context": this.json.contextUrl(info, target.options, true), ...this.json.entity(info, row, target.options, ctx) };
      const etag = etagOf(info, row);
      return jsonResponse(200, body, ctx.ieee754, etag === undefined ? {} : { ETag: etag });
    }
    if (target.options.apply?.some((s) => isHierarchical(s)) === true) {
      // D108: the recursive hierarchy, entities with their hierarchy properties
      const result = await this.read.readHierarchy(info, target.options, scope);
      await this.writes?.enrich?.(info, result.rows, target.options, ctx);
      const body: Record<string, unknown> = { "@odata.context": this.json.contextUrl(info, target.options, false) };
      if (result.count !== undefined) {
        body["@odata.count"] = result.count;
      }
      body["value"] = result.rows.map((row) => this.json.entity(info, row, target.options, ctx));
      return jsonResponse(200, body, ctx.ieee754);
    }
    if (target.options.apply !== undefined) {
      // data aggregation (D52): groups, not entities
      if (single) {
        throw badRequest("$apply applies to collections");
      }
      const aggregated = await this.read.readAggregated(info, target.options, scope);
      const groups = aggregated.rows.map((row) => {
        const item: Record<string, unknown> = {};
        // a sequence of concat has its own properties (D235)
        for (const name of aggregated.properties.filter((n) => Object.hasOwn(row, n))) {
          item[name] = toJson(this.service.property(info, name).property.edm, (row[name] ?? null) as CanonicalValue, ctx.ieee754);
        }
        for (const name of aggregated.aliases.filter((n) => Object.hasOwn(row, n))) {
          item[name] = row[name] ?? 0;
        }
        return item;
      });
      const body: Record<string, unknown> = { "@odata.context": `$metadata#${info.set.name}(${[...aggregated.properties, ...aggregated.aliases].join(",")})` };
      if (aggregated.count !== undefined) {
        body["@odata.count"] = aggregated.count;
      }
      body["value"] = groups;
      return jsonResponse(200, body, ctx.ieee754);
    }
    const result = await this.read.readCollection(info, target.options, scope);
    await this.writes?.enrich?.(info, result.rows, target.options, ctx);
    const body: Record<string, unknown> = { "@odata.context": this.json.contextUrl(info, target.options, false) };
    if (result.count !== undefined) {
      body["@odata.count"] = result.count;
    }
    body["value"] = result.rows.map((row) => this.json.entity(info, row, target.options, ctx));
    return jsonResponse(200, body, ctx.ieee754);
  }

  // -------------------------------------------------------------------------------------------
  // $batch

  public toRequest(part: BatchRequestPart, servicePath: string): ODataRequest {
    let url = part.url;
    if (/^https?:\/\//i.test(url)) {
      const parsed = new URL(url);
      url = `${parsed.pathname}${parsed.search}`;
    }
    if (url.startsWith(servicePath)) {
      url = url.slice(servicePath.length);
    } else if (url.startsWith("/")) {
      const trimmed = servicePath.replace(/\/$/, "");
      url = url.startsWith(trimmed) ? url.slice(trimmed.length) : url;
    }
    const question = url.indexOf("?");
    const request: ODataRequest = {
      method: part.method,
      path: (question < 0 ? url : url.slice(0, question)).replace(/^\/+/, ""),
      query: question < 0 ? "" : url.slice(question + 1),
      headers: part.headers,
      body: part.body,
    };
    if (part.contentId !== undefined) {
      request.contentId = part.contentId;
    }
    return request;
  }

  private servicePath = "/";

  public setServicePath(path: string): void {
    this.servicePath = path;
    this.writes?.setServicePath?.(path);
  }

  private async batch(request: ODataRequest, ctx: HandlerContext): Promise<ODataResponse> {
    let items: BatchItem[];
    const json = isJsonBatch(request.headers["content-type"]);
    try {
      items = json ? parseJsonBatch(request.body ?? "") : parseBatch(request.body ?? "", request.headers["content-type"]);
    } catch (error) {
      return errorResponse(error, ctx.ieee754);
    }
    // D95: the ids of a JSON batch are Content-IDs for every later request, not only in a change set
    if (json) ctx = { ...ctx, contentIds: ctx.contentIds ?? new Map() };
    const responses: BatchResponseItem[] = [];
    // D120: the ids and atomicity groups of the JSON batch that failed (a status other than 2xx)
    const failed = new Set<string>();
    const fail = (item: BatchItem): void => {
      for (const r of item.kind === "request" ? [item.request] : item.requests) if (r.contentId !== undefined) failed.add(r.contentId);
      if (item.kind === "changeset" && item.group !== undefined) failed.add(item.group);
    };
    for (const item of items) {
      const blocked = json ? failedDependency(item, failed) : undefined;
      if (blocked !== undefined) {
        // not executed: 424 for the request, or for each request of the atomicity group
        responses.push({ kind: "response", response: toPart(errorResponse(blocked, ctx.ieee754), item.kind === "request" ? item.request.contentId : undefined) });
        fail(item);
        continue;
      }
      if (item.kind === "request") {
        const part = this.toRequest(item.request, this.servicePath);
        const partCtx: HandlerContext = { ...ctx, ieee754: isIeee754(part.headers) };
        const response = await this.handle(part, partCtx);
        responses.push({ kind: "response", response: toPart(response, item.request.contentId) });
        if (response.status < 200 || response.status >= 300) fail(item);
        continue;
      }
      if (this.writes === undefined) {
        responses.push({ kind: "response", response: toPart(errorResponse(notImplemented("Change sets"), ctx.ieee754), undefined) });
        fail(item);
        continue;
      }
      const result = await this.writes.changeset(async (changesetCtx) => {
        const parts: Array<{ response: ODataResponse; contentId?: string }> = [];
        for (const r of item.requests) {
          const part = this.toRequest(r, this.servicePath);
          if (part.method === "GET") {
            throw new ChangesetFailure(errorResponse(badRequest("A change set cannot contain GET requests"), ctx.ieee754));
          }
          const response = await this.handle(part, { ...changesetCtx, ieee754: isIeee754(part.headers) });
          if (response.status >= 400) {
            throw new ChangesetFailure(response);
          }
          parts.push(r.contentId === undefined ? { response } : { response, contentId: r.contentId });
        }
        return parts;
      }, ctx);
      if (Array.isArray(result)) {
        responses.push({ kind: "changeset", responses: result });
      } else {
        responses.push({ kind: "response", response: toPart(result, undefined) });
        fail(item);
      }
    }
    const { contentType, body } = json ? serializeJsonBatch(items.map((item, i) => ({ item, result: responses[i] as BatchResponseItem }))) : serializeBatch(responses);
    return { status: 200, headers: { "Content-Type": contentType, "OData-Version": json ? "4.01" : "4.0" }, body };
  }
}

/**
 * Why a request or an atomicity group of a JSON batch is not executed (D120): a request it
 * depends on failed, or it has an `if` condition, which is not supported (OData 4.01: 424 Failed
 * Dependency). A dependency inside the atomicity group is left to the group, which fails as one.
 */
function failedDependency(item: BatchItem, failed: Set<string>): ODataError | undefined {
  const requests = item.kind === "request" ? [item.request] : item.requests;
  const inside = new Set(requests.map((r) => r.contentId));
  for (const r of requests) {
    if (r.condition !== undefined) {
      return new ODataError(424, "FAILED_DEPENDENCY", `The request ${r.contentId ?? ""} has an if condition: request dependency conditions are not supported`);
    }
    const dependency = r.dependsOn?.find((name) => !(item.kind === "changeset" && inside.has(name)) && failed.has(name));
    if (dependency !== undefined) {
      return new ODataError(424, "FAILED_DEPENDENCY", `The request ${r.contentId ?? ""} depends on ${dependency}, which failed`);
    }
  }
  return undefined;
}

/** A request of a change set failed: the whole change set is answered by its error. */
export class ChangesetFailure extends Error {
  public constructor(public readonly response: ODataResponse) {
    super("change set failed");
  }
}

export function toPart(response: ODataResponse, contentId: string | undefined): BatchResponsePart {
  // D133: the content of a stream is read at its own URL, not in a $batch
  if (Buffer.isBuffer(response.body)) {
    return toPart(errorResponse(badRequest("The content of a stream property is read at its own URL, not in a $batch"), false), contentId);
  }
  const part: BatchResponsePart = { status: response.status, headers: response.headers };
  if (response.body !== undefined) {
    part.body = response.body;
  }
  if (contentId !== undefined) {
    part.contentId = contentId;
  }
  return part;
}

/** The file name of an upload (D133): `Content-Disposition: …; filename=…` (or `filename*`), else `Slug`. */
export function fileNameOf(headers: Record<string, string | undefined>): string | undefined {
  const disposition = headers["content-disposition"] ?? "";
  const extended = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(disposition)?.[1];
  if (extended !== undefined) {
    try {
      return decodeURIComponent(extended.trim());
    } catch {
      // the plain filename
    }
  }
  const plain = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/.exec(disposition);
  const name = plain?.[1] ?? plain?.[2]?.trim() ?? headers["slug"];
  if (name === undefined || name.trim() === "") {
    return undefined;
  }
  try {
    return decodeURIComponent(name.trim());
  } catch {
    return name.trim();
  }
}
