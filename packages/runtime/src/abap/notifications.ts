/**
 * Launchpad notifications (decision D137): /iwngw/cl_notification_api writes the notifications
 * of a provider in `rapt_notification` with the LUW (one row per recipient); the bell of the shell
 * bar reads those of its user through `<service path>$notifications`. Their texts and actions come
 * from the provider class (/iwngw/if_notif_provider), called back in the language of the reader,
 * as the notification channel of SAP Gateway does: the placeholders `{name}` of the templates get
 * the values of the parameters of the notification (the bundle of that language, else the one
 * without language, else the first one; none: get_notification_parameters).
 */

import { randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import type { NotificationProviderModel } from "@open-rap/model";
import type { User } from "../auth/user.js";
import type { RapRuntime } from "../rap/runtime.js";
import { abapLanguage } from "./bridge.js";
import { abapGlobal, abapString, component, isFlagOn, rowsOf, type AbapData } from "./convert.js";

type Input = Record<string, AbapData> | undefined;

interface Parameter {
  name: string;
  value: string;
  type: string;
  sensitive: boolean;
}

interface Bundle {
  language: string;
  parameters: Parameter[];
}

interface NotificationRow {
  id: string;
  provider_id: string;
  notification_id: string;
  type_key: string;
  type_version: string;
  priority: string;
  actor_id: string;
  actor_display_text: string;
  actor_image_url: string;
  parameters: Bundle[];
  navigation_target_object: string;
  navigation_target_action: string;
  navigation_parameters: Array<{ name: string; value: string }>;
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

const PRIORITIES = new Set(["HIGH", "MEDIUM", "LOW", "NEUTRAL"]);

/** The template with the values of the parameters: `{name}`; an unknown name stays as written. */
export function fillTemplate(template: string, parameters: readonly Parameter[]): string {
  return template.replace(/\{([A-Za-z0-9_.-]+)\}/g, (whole, name: string) => parameters.find((p) => p.name === name)?.value ?? whole);
}

/** The parameters of a notification in a language: that bundle, else the one without language, else the first. */
export function bundleOf(bundles: readonly Bundle[], language: string): Parameter[] | undefined {
  return (bundles.find((b) => b.language === language) ?? bundles.find((b) => b.language === "") ?? bundles[0])?.parameters;
}

function providerOf(runtime: RapRuntime, id: string): NotificationProviderModel | undefined {
  const wanted = id.trim().toUpperCase();
  return (runtime.model.notifications?.providers ?? []).find((p) => p.id === wanted);
}

function parametersOf(table: AbapData | undefined): Parameter[] {
  return rowsOf(table).map((p) => ({
    name: abapString(component(p, "name")),
    value: abapString(component(p, "value")),
    type: abapString(component(p, "type")),
    sensitive: isFlagOn(component(p, "is_sensitive")),
  }));
}

const string = (value: string): AbapData => new (abapGlobal().types.String)().set(value);

export function installNotifications(kernel: AbapData, runtime: RapRuntime): void {
  kernel.ntf_create = async (input: Input): Promise<void> => {
    const fail = (text: string): void => {
      input?.["error"]?.set(text);
    };
    const providerId = abapString(input?.["provider"]).trim();
    const provider = providerOf(runtime, providerId);
    if (provider === undefined) {
      fail(`the notification provider ${providerId} is not registered (rapt/notification-providers.json)`);
      return;
    }
    const rows: Array<Record<string, unknown>> = [];
    for (const notification of rowsOf(input?.["notifications"])) {
      const id = abapString(component(notification, "id"));
      const typeKey = abapString(component(notification, "type_key"));
      if (/^0*$/.test(id)) {
        fail("a notification has no ID");
        return;
      }
      if (typeKey === "") {
        fail(`the notification ${id} has no type (TYPE_KEY)`);
        return;
      }
      const recipients = [...new Set(rowsOf(component(notification, "recipients")).map((r) => abapString(component(r, "id")).toUpperCase()).filter((r) => r !== ""))];
      if (recipients.length === 0) {
        fail(`the notification ${id} has no recipient`);
        return;
      }
      const priority = abapString(component(notification, "priority")).toUpperCase();
      const bundles: Bundle[] = rowsOf(component(notification, "parameters")).map((b) => ({ language: abapString(component(b, "language")), parameters: parametersOf(component(b, "parameters")) }));
      const navigation = rowsOf(component(notification, "navigation_parameters")).map((p) => ({ name: abapString(component(p, "name")), value: abapString(component(p, "value")) }));
      for (const recipient of recipients) {
        rows.push({
          id: randomUUID(),
          provider_id: provider.id,
          notification_id: id,
          type_key: typeKey,
          type_version: abapString(component(notification, "type_version")),
          priority: PRIORITIES.has(priority) ? priority : "NEUTRAL",
          recipient,
          actor_id: abapString(component(notification, "actor_id")),
          actor_type: abapString(component(notification, "actor_type")),
          actor_display_text: abapString(component(notification, "actor_display_text")),
          actor_image_url: abapString(component(notification, "actor_image_url")),
          parameters: JSON.stringify(bundles),
          navigation_target_object: abapString(component(notification, "navigation_target_object")),
          navigation_target_action: abapString(component(notification, "navigation_target_action")),
          navigation_parameters: JSON.stringify(navigation),
        });
      }
    }
    const db = runtime.context().tx.db;
    for (const row of rows) {
      const columns = Object.keys(row);
      await sql`INSERT INTO rapt_notification (${sql.join(columns.map((c) => sql.id(c)))}) VALUES (${sql.join(columns.map((c) => sql`${row[c]}`))})`.execute(db);
    }
  };

  kernel.ntf_delete = async (input: Input): Promise<void> => {
    const providerId = abapString(input?.["provider"]).trim();
    const provider = providerOf(runtime, providerId);
    if (provider === undefined) {
      input?.["error"]?.set(`the notification provider ${providerId} is not registered (rapt/notification-providers.json)`);
      return;
    }
    const db = runtime.context().tx.db;
    for (const row of rowsOf(input?.["ids"])) {
      const id = abapString(component(row, "id"));
      const typeKey = abapString(component(row, "type_key"));
      const version = abapString(component(row, "type_version"));
      await sql`DELETE FROM rapt_notification WHERE provider_id = ${provider.id} AND notification_id = ${id}
        ${typeKey === "" ? sql`` : sql`AND type_key = ${typeKey}`} ${version === "" ? sql`` : sql`AND type_version = ${version}`}`.execute(db);
    }
  };
}

/** The error of an ABAP exception or of JavaScript, as text. */
function errorText(runtime: RapRuntime, error: unknown): string {
  const name = (error as { constructor?: { INTERNAL_NAME?: string } })?.constructor?.INTERNAL_NAME;
  return name !== undefined ? `${name}: ${runtime.bridge.exceptionText(error as AbapData)}` : error instanceof Error ? error.message : String(error);
}

/**
 * The notifications of the users of an application (`<service path>$notifications`): read in the
 * language of the reader, marked as read, dismissed, and their actions.
 */
export class Notifications {
  constructor(
    private readonly runtime: RapRuntime,
    private readonly db: Kysely<unknown>,
  ) {}

  /** The latest notifications of a user (100), the most recent first, and the number not read. */
  public async list(user: User, language: string): Promise<{ value: NotificationView[]; unread: number }> {
    const { rows } = await sql<NotificationRow>`SELECT * FROM rapt_notification WHERE recipient = ${user.abapName} ORDER BY created_at DESC, id LIMIT 100`.execute(this.db);
    const { rows: counts } = await sql<{ unread: number | string }>`SELECT count(*) AS unread FROM rapt_notification WHERE recipient = ${user.abapName} AND NOT is_read`.execute(this.db);
    if (rows.length === 0) {
      return { value: [], unread: Number(counts[0]?.unread ?? 0) };
    }
    const abapLang = abapLanguage(language);
    const value: NotificationView[] = [];
    await this.runtime.transaction(this.db, user, language, async () => {
      const described = new Map<string, Record<string, AbapData> | string>();
      for (const row of rows) {
        const provider = (this.runtime.model.notifications?.providers ?? []).find((p) => p.id === row.provider_id);
        const typeId = `${row.provider_id}\u0000${row.type_key}\u0000${row.type_version}`;
        let description = described.get(typeId);
        if (description === undefined) {
          try {
            if (provider === undefined) {
              throw new Error(`the notification provider ${row.provider_id} is not registered`);
            }
            description = (await abapGlobal().Classes["ZRAP_CL_NTF_PROVIDER"].zrap_describe({
              class_name: string(provider.className),
              type_key: string(row.type_key),
              type_version: string(row.type_version),
              language: string(abapLang),
            })) as Record<string, AbapData>;
          } catch (error) {
            description = errorText(this.runtime, error);
          }
          described.set(typeId, description);
        }
        let parameters = bundleOf(row.parameters, abapLang);
        if (parameters === undefined && provider !== undefined && typeof description !== "string") {
          try {
            parameters = parametersOf(
              await abapGlobal().Classes["ZRAP_CL_NTF_PROVIDER"].zrap_parameters({
                class_name: string(provider.className),
                id: string(row.notification_id),
                type_key: string(row.type_key),
                type_version: string(row.type_version),
                language: string(abapLang),
              }),
            );
          } catch {
            parameters = [];
          }
        }
        value.push(this.view(row, description, parameters ?? []));
      }
    });
    return { value, unread: Number(counts[0]?.unread ?? 0) };
  }

  private view(row: NotificationRow, description: Record<string, AbapData> | string, parameters: Parameter[]): NotificationView {
    const text = typeof description === "string" ? undefined : component(description as AbapData, "text");
    const field = (name: string): string => fillTemplate(text === undefined ? "" : abapString(component(text, name)), parameters);
    const view: NotificationView = {
      id: row.id,
      // within the application, the sensitive text (SAP: the public one goes to the internet)
      title: typeof description === "string" ? `${row.type_key}: ${description}` : field("template_sensitive") || field("template_public") || row.type_key,
      description: field("description"),
      subtitle: field("subtitle"),
      priority: row.priority,
      createdAt: new Date(row.created_at).toISOString(),
      isRead: row.is_read,
      actions:
        typeof description === "string"
          ? []
          : rowsOf(component(description as AbapData, "actions")).map((a) => ({
              key: abapString(component(a, "action_key")),
              nature: abapString(component(a, "nature")).toUpperCase(),
              text: abapString(component(a, "display_text")) || abapString(component(a, "action_key")),
            })),
    };
    if (row.actor_id !== "" || row.actor_display_text !== "") {
      view.actor = { id: row.actor_id, name: row.actor_display_text || row.actor_id, imageUrl: row.actor_image_url };
    }
    if (row.navigation_target_object !== "") {
      view.navigation = {
        semanticObject: row.navigation_target_object,
        action: row.navigation_target_action,
        parameters: Object.fromEntries(row.navigation_parameters.map((p) => [p.name, p.value])),
      };
    }
    return view;
  }

  public async markRead(user: User, id: string | undefined): Promise<void> {
    await sql`UPDATE rapt_notification SET is_read = true WHERE recipient = ${user.abapName} ${id === undefined ? sql`` : sql`AND id::text = ${id}`}`.execute(this.db);
  }

  /** Whether the notification of the user was there. */
  public async dismiss(user: User, id: string): Promise<boolean> {
    const { rows } = await sql`DELETE FROM rapt_notification WHERE recipient = ${user.abapName} AND id::text = ${id} RETURNING id`.execute(this.db);
    return rows.length > 0;
  }

  /**
   * An action of a notification of the user: handle_action of its provider, in a LUW of the user
   * whose changes are saved at its end (as an application job, D135), unless the provider commits
   * or rolls back itself. The notification is deleted when the provider asks for it.
   */
  public async action(user: User, language: string, id: string, actionKey: string): Promise<{ status: number; success: boolean; message: string }> {
    const { rows } = await sql<NotificationRow>`SELECT * FROM rapt_notification WHERE recipient = ${user.abapName} AND id::text = ${id}`.execute(this.db);
    const row = rows[0];
    if (row === undefined) {
      return { status: 404, success: false, message: `no notification ${id}` };
    }
    const provider = (this.runtime.model.notifications?.providers ?? []).find((p) => p.id === row.provider_id);
    if (provider === undefined) {
      return { status: 409, success: false, message: `the notification provider ${row.provider_id} is not registered` };
    }
    const background = { controlled: false, committed: false, rolledBack: false };
    let success = false;
    let message = "";
    let remove = false;
    try {
      await this.runtime.transaction(
        this.db,
        user,
        language,
        async (tx) => {
          const result = (await abapGlobal().Classes["ZRAP_CL_NTF_PROVIDER"].zrap_action({
            class_name: string(provider.className),
            id: string(row.notification_id),
            type_key: string(row.type_key),
            type_version: string(row.type_version),
            action_key: string(actionKey),
          })) as AbapData;
          success = isFlagOn(component(result, "success"));
          message = abapString(component(result, "action_msg_txt"));
          remove = isFlagOn(component(result, "delete_on_return"));
          if (success && !background.committed && !background.rolledBack) {
            const responses = await tx.save();
            if (responses.hasFailed) {
              throw new Error(responses.reported.map((r) => r.message.text).join("; ") || "the save sequence failed");
            }
          }
          if (!success) {
            // the changes of a failed action are not kept
            throw new ActionFailed();
          }
        },
        { background },
      );
    } catch (error) {
      if (!(error instanceof ActionFailed)) {
        return { status: 500, success: false, message: errorText(this.runtime, error) };
      }
    }
    if (success) {
      await sql`UPDATE rapt_notification SET is_read = true WHERE id = ${row.id}::uuid`.execute(this.db);
      if (remove) {
        await sql`DELETE FROM rapt_notification WHERE id = ${row.id}::uuid`.execute(this.db);
      }
    }
    return { status: 200, success, message };
  }
}

class ActionFailed extends Error {}
