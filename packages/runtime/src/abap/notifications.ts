/**
 * Launchpad notifications (decision D137): the notification service of SAP Build Work Zone, the
 * standard way of SAP BTP, served by the application. The ABAP code publishes the notification
 * types and the notifications as on SAP BTP, with the HTTP client (D31) through the destination
 * `SAP_Notifications`: `POST /NotificationType.svc/NotificationTypes`, then
 * `POST /Notification.svc/Notifications`. Without `DESTINATION_SAP_NOTIFICATIONS_URL`, that
 * destination is the service of this module, in the process (written with the LUW); with it, the
 * requests go to that service (SAP Build Work Zone itself). The bell of the shell bar reads the
 * notifications of its user through `<service path>$notifications`: the texts of the type in the
 * language of the reader, the properties of the notification in their place (`{name}`, or
 * `{{name}}` for a Mustache template). An action is posted, as Work Zone does, to
 * `<URL of the destination of the OriginId>/<NOTIF_SERVICEPATH>/ExecuteAction`.
 */

import { randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import { destinationKeys } from "@open-rap/model";
import type { User } from "../auth/user.js";
import type { RapRuntime } from "../rap/runtime.js";
import { exchangeWith, requestUrl, resolveDestination, type LocalAnswer, type LocalService, type LocalServices } from "./http.js";
import type { AbapData } from "./convert.js";

/** The name of the destination of the notification service of SAP Build Work Zone. */
export const NOTIFICATION_DESTINATION = "SAP_Notifications";

interface Template {
  Language: string;
  TemplatePublic: string;
  TemplateSensitive: string;
  TemplateGrouped: string;
  TemplateLanguage?: string;
  Subtitle: string;
  Description?: string;
  EmailSubject?: string;
  EmailText?: string;
  EmailHtml?: string;
}

interface Action {
  ActionId: string;
  Language?: string;
  ActionText: string;
  GroupActionText: string;
  Nature?: string;
}

interface Property {
  Key: string;
  Language?: string;
  Value: string;
  Type: string;
  IsSensitive?: boolean;
}

interface TypeRow {
  id: string;
  type_key: string;
  type_version: string;
  templates: Template[];
  actions: Action[];
  delivery_channels: Array<{ Type: string; Enabled?: boolean }>;
}

interface NotificationRow {
  id: string;
  notification_id: string;
  origin_id: string;
  type_key: string;
  type_version: string;
  priority: string;
  recipient: string;
  actor_id: string;
  actor_type: string;
  actor_display_text: string;
  actor_image_url: string;
  properties: Property[];
  navigation_target_object: string;
  navigation_target_action: string;
  target_parameters: Array<{ Key: string; Value: string }>;
  is_read: boolean;
  created_at: Date | string;
}

/** A notification as the bell of the shell bar shows it. */
export interface NotificationView {
  id: string;
  title: string;
  description: string;
  subtitle: string;
  priority: string;
  createdAt: string;
  isRead: boolean;
  actor?: { id: string; name: string; imageUrl: string };
  navigation?: { semanticObject: string; action: string; parameters: Record<string, string> };
  actions: Array<{ key: string; nature: string; text: string }>;
}

const PRIORITIES = ["High", "Medium", "Neutral", "Low"];

class BadRequest extends Error {
  constructor(
    message: string,
    public readonly status = 400,
  ) {
    super(message);
  }
}

// ------------------------------------------------------------------------------------- texts

/** The template with the values of the properties: `{name}`, or `{{name}}` in Mustache; an unknown name stays as written. */
export function fillTemplate(template: string, properties: readonly Property[], mustache = false): string {
  const pattern = mustache ? /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g : /\{([A-Za-z0-9_.-]+)\}/g;
  return template.replace(pattern, (whole, name: string) => properties.find((p) => p.Key === name)?.Value ?? whole);
}

const languageOf = (value: string | undefined): string => (value ?? "").trim().toLowerCase().split(/[-_]/)[0] ?? "";

/** The entry of a language: that language, else English (the default of the service), else the first. */
function inLanguage<T extends { Language?: string }>(entries: readonly T[], language: string): T | undefined {
  return entries.find((e) => languageOf(e.Language) === language) ?? entries.find((e) => languageOf(e.Language || "en") === "en") ?? entries[0];
}

/** The properties of a language: those of that language, completed by the English ones (no language: English). */
export function propertiesOf(properties: readonly Property[], language: string): Property[] {
  const result = new Map<string, Property>();
  for (const wanted of [language, "en"]) {
    for (const p of properties) {
      if (languageOf(p.Language || "en") === wanted && !result.has(p.Key)) {
        result.set(p.Key, p);
      }
    }
  }
  for (const p of properties) {
    if (!result.has(p.Key)) {
      result.set(p.Key, p);
    }
  }
  return [...result.values()];
}

// ---------------------------------------------------------------------------- service (OData V2)

const text = (value: unknown): string => (typeof value === "string" ? value : typeof value === "number" || typeof value === "boolean" ? String(value) : "");

/** A collection of a request body: an array, or `{ results: [...] }` (OData V2). */
function collection(value: unknown): Array<Record<string, unknown>> {
  const list = Array.isArray(value) ? value : Array.isArray((value as { results?: unknown })?.results) ? (value as { results: unknown[] }).results : [];
  return list.filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null);
}

function required(entity: Record<string, unknown>, name: string, where: string, max?: number): string {
  const value = text(entity[name]);
  if (value.trim() === "") {
    throw new BadRequest(`${where}: ${name} is mandatory`);
  }
  if (max !== undefined && value.length > max) {
    throw new BadRequest(`${where}: ${name} has more than ${max} characters`);
  }
  return value;
}

function optional(entity: Record<string, unknown>, name: string, where: string, max: number): string {
  const value = text(entity[name]);
  if (value.length > max) {
    throw new BadRequest(`${where}: ${name} has more than ${max} characters`);
  }
  return value;
}

function typeOfBody(body: Record<string, unknown>): Omit<TypeRow, "id"> {
  const key = required(body, "NotificationTypeKey", "NotificationType", 128);
  const version = required(body, "NotificationTypeVersion", "NotificationType", 20);
  const templates = collection(body["Templates"]).map((t, i): Template => {
    const where = `Templates[${i}]`;
    const template: Template = {
      Language: required(t, "Language", where),
      TemplatePublic: required(t, "TemplatePublic", where, 250),
      TemplateSensitive: required(t, "TemplateSensitive", where, 250),
      TemplateGrouped: required(t, "TemplateGrouped", where, 500),
      Subtitle: required(t, "Subtitle", where, 5000),
    };
    for (const [name, max] of [["TemplateLanguage", 20], ["Description", 250], ["EmailSubject", 255], ["EmailText", 20000], ["EmailHtml", 20000]] as const) {
      const value = optional(t, name, where, max);
      if (value !== "") {
        template[name] = value;
      }
    }
    return template;
  });
  if (templates.length === 0) {
    throw new BadRequest("NotificationType: Templates is mandatory");
  }
  const actions = collection(body["Actions"]).map((a, i): Action => {
    const where = `Actions[${i}]`;
    const nature = text(a["Nature"]).toUpperCase();
    return {
      ActionId: required(a, "ActionId", where, 32),
      ActionText: required(a, "ActionText", where, 40),
      GroupActionText: required(a, "GroupActionText", where, 40),
      ...(text(a["Language"]) === "" ? {} : { Language: text(a["Language"]) }),
      ...(nature === "" ? {} : { Nature: nature }),
    };
  });
  const channels = collection(body["DeliveryChannels"]).map((c, i) => ({ Type: required(c, "Type", `DeliveryChannels[${i}]`), ...(c["Enabled"] === undefined ? {} : { Enabled: c["Enabled"] === true || c["Enabled"] === "true" }) }));
  return { type_key: key, type_version: version, templates, actions, delivery_channels: channels };
}

function typeEntity(row: TypeRow): Record<string, unknown> {
  return {
    NotificationTypeId: row.id,
    NotificationTypeKey: row.type_key,
    NotificationTypeVersion: row.type_version,
    Templates: { results: row.templates },
    Actions: { results: row.actions },
    DeliveryChannels: { results: row.delivery_channels },
  };
}

const JSON_HEADERS = { "content-type": "application/json", "dataserviceversion": "2.0" };

function answer(status: number, body?: unknown): LocalAnswer {
  return { status, headers: body === undefined ? { dataserviceversion: "2.0" } : JSON_HEADERS, body: body === undefined ? "" : JSON.stringify(body) };
}

function errorAnswer(status: number, message: string): LocalAnswer {
  return answer(status, { error: { code: String(status), message: { lang: "en", value: message } } });
}

/** `NotificationTypes(guid'…')` or `NotificationTypes('…')`: the ID. */
function keyOf(segment: string): string | undefined {
  return /^\((?:guid)?'([0-9a-fA-F-]{36})'\)$/.exec(segment)?.[1]?.toLowerCase();
}

/**
 * The notification service of SAP Build Work Zone in the process: the destination
 * `SAP_Notifications` of the HTTP client when no URL is set for it.
 */
export function notificationService(db: () => Kysely<unknown>): LocalService {
  return async (method, path, _query, _headers, body) => {
    try {
      const types = /^\/NotificationType\.svc\/NotificationTypes(\(.*\))?\/?$/.exec(path);
      if (types !== null) {
        return await typesRequest(db(), method, types[1], body);
      }
      if (/^\/Notification\.svc\/Notifications\/?$/.test(path)) {
        if (method !== "POST") {
          return errorAnswer(405, `${method} is not supported on Notifications`);
        }
        return await publish(db(), body);
      }
      if (/^\/(NotificationType|Notification)\.svc\/?$/.test(path) && (method === "GET" || method === "HEAD")) {
        return answer(200, { d: { EntitySets: path.startsWith("/NotificationType") ? ["NotificationTypes"] : ["Notifications"] } });
      }
      return errorAnswer(404, `no resource ${path} in the notification service`);
    } catch (error) {
      if (error instanceof BadRequest) {
        return errorAnswer(error.status, error.message);
      }
      throw error;
    }
  };
}

function parse(body: string | undefined): Record<string, unknown> {
  try {
    const value = JSON.parse(body ?? "") as unknown;
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  } catch {
    // below
  }
  throw new BadRequest("the body is not a JSON object");
}

async function typesRequest(db: Kysely<unknown>, method: string, key: string | undefined, body: string | undefined): Promise<LocalAnswer> {
  if (key === undefined) {
    if (method === "GET") {
      const { rows } = await sql<TypeRow>`SELECT * FROM rapt_notification_type ORDER BY type_key, type_version`.execute(db);
      return answer(200, { d: { results: rows.map(typeEntity) } });
    }
    if (method !== "POST") {
      return errorAnswer(405, `${method} is not supported on NotificationTypes`);
    }
    const type = typeOfBody(parse(body));
    const { rows: existing } = await sql`SELECT 1 FROM rapt_notification_type WHERE type_key = ${type.type_key} AND type_version = ${type.type_version}`.execute(db);
    if (existing.length > 0) {
      return errorAnswer(409, `the notification type ${type.type_key} ${type.type_version} exists already`);
    }
    const row: TypeRow = { id: randomUUID(), ...type };
    await sql`INSERT INTO rapt_notification_type (id, type_key, type_version, templates, actions, delivery_channels)
      VALUES (${row.id}::uuid, ${row.type_key}, ${row.type_version}, ${JSON.stringify(row.templates)}::jsonb, ${JSON.stringify(row.actions)}::jsonb, ${JSON.stringify(row.delivery_channels)}::jsonb)`.execute(db);
    return answer(201, { d: typeEntity(row) });
  }
  const id = keyOf(key);
  if (id === undefined) {
    return errorAnswer(400, `${key}: the key of a notification type is its NotificationTypeId`);
  }
  if (method === "GET") {
    const { rows } = await sql<TypeRow>`SELECT * FROM rapt_notification_type WHERE id = ${id}::uuid`.execute(db);
    return rows[0] === undefined ? errorAnswer(404, `no notification type ${id}`) : answer(200, { d: typeEntity(rows[0]) });
  }
  if (method === "DELETE") {
    const { rows } = await sql`DELETE FROM rapt_notification_type WHERE id = ${id}::uuid RETURNING id`.execute(db);
    return rows.length === 0 ? errorAnswer(404, `no notification type ${id}`) : answer(204);
  }
  return errorAnswer(405, `${method} is not supported on a notification type`);
}

async function publish(db: Kysely<unknown>, body: string | undefined): Promise<LocalAnswer> {
  const n = parse(body);
  const key = required(n, "NotificationTypeKey", "Notification", 32);
  const version = required(n, "NotificationTypeVersion", "Notification", 20);
  const { rows: types } = await sql`SELECT 1 FROM rapt_notification_type WHERE type_key = ${key} AND type_version = ${version}`.execute(db);
  if (types.length === 0) {
    throw new BadRequest(`Notification: no notification type ${key} ${version}`);
  }
  const priority = PRIORITIES.find((p) => p.toLowerCase() === required(n, "Priority", "Notification").toLowerCase());
  if (priority === undefined) {
    throw new BadRequest(`Notification: Priority is one of ${PRIORITIES.join(", ")}`);
  }
  const given = text(n["Id"]);
  if (given !== "" && !/^[0-9a-fA-F]{8}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{12}$/.test(given)) {
    throw new BadRequest("Notification: Id is a UUID");
  }
  const id = given === "" ? randomUUID() : given.replace(/-/g, "").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5").toLowerCase();
  const recipients = [...new Set(collection(n["Recipients"]).map((r, i) => required(r, "RecipientId", `Recipients[${i}]`).trim().toLowerCase()))];
  if (recipients.length === 0) {
    throw new BadRequest("Notification: Recipients is mandatory");
  }
  const properties = collection(n["Properties"]).map((p, i): Property => {
    const where = `Properties[${i}]`;
    return {
      Key: required(p, "Key", where, 128),
      Value: optional(p, "Value", where, 255),
      Type: required(p, "Type", where, 20),
      ...(text(p["Language"]) === "" ? {} : { Language: text(p["Language"]) }),
      IsSensitive: p["IsSensitive"] === true || p["IsSensitive"] === "true",
    };
  });
  const targetParameters = collection(n["TargetParameters"]).map((p, i) => ({ Key: required(p, "Key", `TargetParameters[${i}]`, 250), Value: optional(p, "Value", `TargetParameters[${i}]`, 250) }));
  const columns = {
    notification_id: id,
    origin_id: optional(n, "OriginId", "Notification", 200),
    type_key: key,
    type_version: version,
    priority,
    actor_id: optional(n, "ActorId", "Notification", 20),
    actor_type: optional(n, "ActorType", "Notification", 20),
    actor_display_text: optional(n, "ActorDisplayText", "Notification", 120),
    actor_image_url: text(n["ActorImageURL"]),
    navigation_target_object: optional(n, "NavigationTargetObject", "Notification", 500),
    navigation_target_action: optional(n, "NavigationTargetAction", "Notification", 500),
  };
  for (const recipient of recipients) {
    await sql`INSERT INTO rapt_notification (id, notification_id, origin_id, type_key, type_version, priority, recipient, actor_id, actor_type, actor_display_text, actor_image_url,
        properties, navigation_target_object, navigation_target_action, target_parameters)
      VALUES (${randomUUID()}::uuid, ${columns.notification_id}::uuid, ${columns.origin_id}, ${key}, ${version}, ${priority}, ${recipient}, ${columns.actor_id}, ${columns.actor_type},
        ${columns.actor_display_text}, ${columns.actor_image_url}, ${JSON.stringify(properties)}::jsonb, ${columns.navigation_target_object}, ${columns.navigation_target_action},
        ${JSON.stringify(targetParameters)}::jsonb)`.execute(db);
  }
  return answer(201, {
    d: {
      Id: id,
      OriginId: columns.origin_id,
      NotificationTypeKey: key,
      NotificationTypeVersion: version,
      Priority: priority,
      ActorId: columns.actor_id,
      ActorType: columns.actor_type,
      ActorDisplayText: columns.actor_display_text,
      ActorImageURL: columns.actor_image_url,
      NavigationTargetObject: columns.navigation_target_object,
      NavigationTargetAction: columns.navigation_target_action,
      Properties: { results: properties },
      Recipients: { results: recipients.map((r) => ({ RecipientId: r })) },
      TargetParameters: { results: targetParameters },
    },
  });
}

/**
 * The service of the destination `SAP_Notifications` for the HTTP client of an application: in the
 * LUW of the ABAP code that calls it.
 */
export function installNotifications(kernel: AbapData, runtime: RapRuntime): void {
  if (runtime.model.services?.notifications !== true) {
    return;
  }
  const services: LocalServices = (kernel.localServices as LocalServices | undefined) ?? new Map();
  services.set(destinationKeys(NOTIFICATION_DESTINATION)[0] ?? "SAP_NOTIFICATIONS", notificationService(() => runtime.context().tx.db as unknown as Kysely<unknown>));
  kernel.localServices = services;
}

// ------------------------------------------------------------------------------------ the bell

/** The recipient IDs of a user: the e-mail address of SAP Build Work Zone, the ABAP name, the identifier. */
function recipientIds(user: User): string[] {
  return [...new Set([user.email ?? "", user.abapName, user.id].map((v) => v.trim().toLowerCase()).filter((v) => v !== ""))];
}

const mine = (user: User) => sql`recipient IN (${sql.join(recipientIds(user).map((r) => sql`${r}`))})`;

/**
 * The notifications of the users of an application (`<service path>$notifications`): read in the
 * language of the reader, marked as read, dismissed, and their actions.
 */
export class Notifications {
  constructor(private readonly db: Kysely<unknown>) {}

  /** The latest notifications of a user (100), the most recent first, and the number not read. */
  public async list(user: User, language: string): Promise<{ value: NotificationView[]; unread: number }> {
    const { rows } = await sql<NotificationRow>`SELECT * FROM rapt_notification WHERE ${mine(user)} ORDER BY created_at DESC, id LIMIT 100`.execute(this.db);
    const { rows: counts } = await sql<{ unread: number | string }>`SELECT count(*) AS unread FROM rapt_notification WHERE ${mine(user)} AND NOT is_read`.execute(this.db);
    const { rows: types } = await sql<TypeRow>`SELECT * FROM rapt_notification_type`.execute(this.db);
    const lang = languageOf(language) || "en";
    const value = rows.map((row) => view(row, types.find((t) => t.type_key === row.type_key && t.type_version === row.type_version), lang));
    return { value, unread: Number(counts[0]?.unread ?? 0) };
  }

  public async markRead(user: User, id: string | undefined): Promise<void> {
    await sql`UPDATE rapt_notification SET is_read = true WHERE ${mine(user)} ${id === undefined ? sql`` : sql`AND id::text = ${id}`}`.execute(this.db);
  }

  /** Whether the notification of the user was there. */
  public async dismiss(user: User, id: string): Promise<boolean> {
    const { rows } = await sql`DELETE FROM rapt_notification WHERE ${mine(user)} AND id::text = ${id} RETURNING id`.execute(this.db);
    return rows.length > 0;
  }

  /**
   * An action of a notification of the user, as SAP Build Work Zone runs it: `POST` of
   * `{ NotificationId, ActionId }` to `<URL of the destination of its OriginId>/<NOTIF_SERVICEPATH>/ExecuteAction`
   * (`DESTINATION_<ORIGIN>_URL`, `DESTINATION_<ORIGIN>_NOTIF_SERVICEPATH`), whose answer
   * `{ Success, MessageText, DeleteOnReturn }` marks the notification as read and deletes it.
   */
  public async action(user: User, id: string, actionId: string, env: NodeJS.ProcessEnv = process.env): Promise<{ status: number; success: boolean; message: string }> {
    const { rows } = await sql<NotificationRow>`SELECT * FROM rapt_notification WHERE ${mine(user)} AND id::text = ${id}`.execute(this.db);
    const row = rows[0];
    if (row === undefined) {
      return { status: 404, success: false, message: `no notification ${id}` };
    }
    if (row.origin_id === "") {
      return { status: 409, success: false, message: "the notification has no OriginId: no destination runs its actions" };
    }
    const key = destinationKeys(row.origin_id).find((k) => (env[`DESTINATION_${k}_URL`] ?? "") !== "");
    let destination;
    try {
      destination = resolveDestination(row.origin_id, env);
    } catch (error) {
      return { status: 409, success: false, message: `the destination ${row.origin_id} is not configured correctly: ${(error as Error).message}` };
    }
    if (destination === undefined || key === undefined) {
      return { status: 409, success: false, message: `the destination ${row.origin_id} of the actions is not configured: set DESTINATION_${destinationKeys(row.origin_id)[0]}_URL` };
    }
    const servicePath = (env[`DESTINATION_${key}_NOTIF_SERVICEPATH`] ?? "").replace(/\/+$/, "");
    const url = requestUrl(destination.url, `${servicePath}/ExecuteAction`, "");
    let result: Record<string, unknown>;
    try {
      const response = await exchangeWith(destination, "POST", url, { "content-type": "application/json", accept: "application/json" }, JSON.stringify({ NotificationId: row.notification_id, ActionId: actionId }));
      if (response.status >= 400) {
        return { status: 502, success: false, message: `${url}: ${response.status} ${response.reason}` };
      }
      const parsed = JSON.parse(response.body.toString("utf8") || "{}") as Record<string, unknown>;
      result = (typeof parsed["d"] === "object" && parsed["d"] !== null ? parsed["d"] : parsed) as Record<string, unknown>;
    } catch (error) {
      const cause = (error as { cause?: { message?: string } }).cause?.message;
      return { status: 502, success: false, message: `${url}: ${cause ?? (error as Error).message}` };
    }
    const flag = (value: unknown): boolean => value === true || String(value).toLowerCase() === "true";
    const success = flag(result["Success"]);
    if (success) {
      await sql`UPDATE rapt_notification SET is_read = true WHERE id = ${row.id}::uuid`.execute(this.db);
      if (flag(result["DeleteOnReturn"])) {
        await sql`DELETE FROM rapt_notification WHERE notification_id = ${row.notification_id}::uuid`.execute(this.db);
      }
    }
    return { status: 200, success, message: text(result["MessageText"]) };
  }
}

function view(row: NotificationRow, type: TypeRow | undefined, language: string): NotificationView {
  const template = type === undefined ? undefined : inLanguage(type.templates, language);
  const properties = propertiesOf(row.properties, language);
  const mustache = (template?.TemplateLanguage ?? "").toLowerCase() === "mustache";
  const fill = (value: string | undefined): string => fillTemplate(value ?? "", properties, mustache);
  const actions = new Map<string, Action>();
  for (const action of type?.actions ?? []) {
    if (!actions.has(action.ActionId)) {
      actions.set(action.ActionId, inLanguage((type?.actions ?? []).filter((a) => a.ActionId === action.ActionId), language) ?? action);
    }
  }
  const result: NotificationView = {
    id: row.id,
    // within the application, the sensitive text (the public one is for the push notifications)
    title: template === undefined ? `${row.type_key} ${row.type_version}` : fill(template.TemplateSensitive) || fill(template.TemplatePublic),
    description: "",
    subtitle: fill(template?.Subtitle),
    priority: row.priority.toUpperCase(),
    createdAt: new Date(row.created_at).toISOString(),
    isRead: row.is_read,
    actions: [...actions.values()].map((a) => ({ key: a.ActionId, nature: (a.Nature ?? "").toUpperCase(), text: a.ActionText })),
  };
  if (row.actor_id !== "" || row.actor_display_text !== "") {
    result.actor = { id: row.actor_id, name: row.actor_display_text || row.actor_id, imageUrl: row.actor_image_url };
  }
  if (row.navigation_target_object !== "") {
    result.navigation = {
      semanticObject: row.navigation_target_object,
      action: row.navigation_target_action,
      parameters: Object.fromEntries(row.target_parameters.map((p) => [p.Key, p.Value])),
    };
  }
  return result;
}
