/**
 * Draft (decision D54): the drafts of a draft BO (`with draft`) are kept in the draft tables, one
 * per entity, with the administrative data of each draft (`rapt_draft_admin`). The OData service
 * reads the active instances and the drafts together (key IsActiveEntity); this module runs the
 * writes on drafts and the actions of the draft:
 *
 * - POST on the root collection creates a draft; POST through a composition of a draft creates a
 *   draft child; PATCH and DELETE change or remove drafts. The logic of the BO runs on the draft
 *   (D81): the determinations on modify after each change, the actions of the application, and
 *   Prepare (the determinations and validations it names), in a transaction whose buffer holds
 *   the draft;
 * - Edit copies an active instance and its compositions into a draft (exclusive: one draft per
 *   instance, in process by one user; a draft unchanged for 15 minutes may be taken over);
 * - Activate applies the draft to the active instances through the managed runtime in the LUW of
 *   the request (creations, changes and deletions of the composition tree; determinations,
 *   validations and the saver run), then removes the draft;
 * - Discard removes the draft, Resume takes it over again.
 *
 * Active instances that have a draft cannot be changed directly (409).
 */

import { randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import { DRAFT_LOCK_MINUTES, same, storedInDraft, type FieldModel } from "@open-rap/model";
import { SimulatedDraws } from "../abap/number-ranges.js";
import { keyOf, keyString, type BoAssociation, type BoEntity } from "../rap/bo.js";
import { draftPreliminaryKeys, lateColumns, lateValues, NO_DRAFT, operationId, uuidOfPid, type ActionResult, type CreateRequest, type DraftIdentity, type Transaction } from "../rap/transaction.js";
import { ODATA_MODE, Responses, type AccessMode, type FailedOperation, type Row } from "../rap/types.js";
import { fromSql, initialValue, isInitial, toSql, type CanonicalValue } from "../values.js";
import { badRequest, methodNotAllowed, notFound, notImplemented, NUMERIC_SEVERITY, ODataError } from "./errors.js";
import type { HandlerContext, ODataRequest, Target } from "./handler.js";
import { etagValue } from "./json.js";
import type { Key } from "./service.js";
import type { Outcome, RapWriteHandler, SetInfo } from "./write.js";

const ACTIVATION: AccessMode = { local: false, privileged: false, external: false, keepKeys: true, activation: true };
const DRAFT_ACTIONS = new Set(["Edit", "Activate", "Prepare", "Resume", "Discard", "Share"]);

/** The identities of drafts kept in memory (D240). */
const MAX_IDENTITIES = 10_000;

interface Admin {
  DraftUUID: string;
  InProcessByUser: string;
  /** D188: the draft was not changed for 15 minutes: it no longer locks the active instance. */
  Expired: boolean;
  /** D188: the total ETag of the active instance when the draft was made; null: none, or a new draft. */
  TotalETag: string | null;
}

export class DraftRuntime {
  public constructor(private readonly writes: RapWriteHandler) {}

  private table(bo: BoEntity): string {
    const table = bo.behavior.draftTable;
    if (table === undefined) {
      throw new ODataError(500, "INTERNAL_ERROR", `${bo.entity.name} has no draft table`);
    }
    return table;
  }

  private isDraftSet(set: SetInfo): boolean {
    return set.info.set.draft !== undefined;
  }

  // -------------------------------------------------------------------------------------------
  // late numbering (D240)

  /**
   * D240: a draft instance with late numbering has a preliminary key in its draft table (as in the
   * buffer, D109), which no other instance has: the logic of the BO, the compositions and the
   * messages go by it. The service shows its DraftUUID instead, and the key fields initial. This
   * keeps, for the instances read or written, both sides; every request reads the ones it needs.
   */
  private readonly identities = new Map<string, DraftIdentity>();

  public identity(bo: BoEntity, key: Row): DraftIdentity | undefined {
    return this.identities.get(`${bo.entity.name}|${keyString(bo, key)}`);
  }

  private remember(bo: BoEntity, key: Row, identity: DraftIdentity): DraftIdentity {
    const id = `${bo.entity.name}|${keyString(bo, key)}`;
    this.identities.delete(id);
    this.identities.set(id, identity);
    if (this.identities.size > MAX_IDENTITIES) {
      this.identities.delete(this.identities.keys().next().value as string);
    }
    return identity;
  }

  /** The identity of an instance about to be stored: its own preliminary fields and those of its parent in its foreign key. */
  private newIdentity(bo: BoEntity, row: Row, own: readonly string[] = [], uuid: string = randomUUID()): DraftIdentity {
    const parent = bo.parent;
    const above = parent === undefined ? undefined : this.identity(parent.target, Object.fromEntries(parent.on.map((p) => [p.target, row[p.source] ?? null])) as Row);
    const inherited = parent?.on.filter((p) => above?.preliminary.includes(p.target) === true).map((p) => p.source) ?? [];
    return this.remember(bo, row, { uuid, preliminary: [...new Set([...own, ...inherited])], ...(above === undefined ? {} : { parent: above.uuid }) });
  }

  /** The preliminary key of a new draft instance, in its initial key fields. */
  private async preliminaryKey(db: Kysely<unknown>, bo: BoEntity, row: Row): Promise<void> {
    if (bo.behavior.lateNumbering === undefined) return;
    const names = await draftPreliminaryKeys(bo, row, async () => (await this.draft(db, bo, row)) === undefined);
    this.newIdentity(bo, row, names);
  }

  /** The keys in the draft tables of the drafts read from the service. */
  public async keysOf(db: Kysely<unknown>, set: SetInfo, rows: Array<Record<string, unknown>>): Promise<Map<Record<string, unknown>, Row>> {
    const result = new Map<Record<string, unknown>, Row>();
    if (rows.length === 0 || !set.info.type.keys.includes("DraftUUID")) return result;
    const uuids = rows.map((r) => String(r["DraftUUID"]));
    const { rows: found } = await sql<Record<string, unknown>>`SELECT * FROM ${sql.table(this.table(set.bo))} WHERE "DraftInstanceUUID" IN (${sql.join(uuids.map((u) => sql`${u}::uuid`))})`.execute(db);
    const byUuid = new Map(found.map((raw) => [String(raw["DraftInstanceUUID"]), keyOf(set.bo, this.rowOf(set.bo, raw))]));
    rows.forEach((row, i) => {
      const key = byUuid.get(uuids[i] as string);
      if (key !== undefined) result.set(row, key);
    });
    return result;
  }

  // -------------------------------------------------------------------------------------------
  // SQL of the drafts

  private where(bo: BoEntity, key: Row): ReturnType<typeof sql> {
    return sql.join(
      bo.keys.map((k) => sql`${sql.id(k.name)} = ${toSql(k.type, (key[k.name] ?? null) as CanonicalValue)}`),
      sql` AND `,
    ) as unknown as ReturnType<typeof sql>;
  }

  private rowOf(bo: BoEntity, raw: Record<string, unknown>): Row & { DraftUUID: string; HasActiveEntity: boolean } {
    const row: Row = {};
    for (const field of bo.fields) {
      // a calculated element (D67) has no column in the draft table: the draft view computes it
      row[field.name] = !storedInDraft(field) ? initialValue(field.type) : fromSql(field.type, raw[field.name]);
    }
    if (bo.behavior.lateNumbering !== undefined) {
      const parent = raw["DraftParentUUID"];
      this.remember(bo, row, { uuid: String(raw["DraftInstanceUUID"]), preliminary: String(raw["PreliminaryKey"]).split(",").filter((n) => n !== ""), ...(typeof parent === "string" ? { parent } : {}) });
    }
    return { ...row, DraftUUID: String(raw["DraftUUID"]), HasActiveEntity: raw["HasActiveEntity"] === true };
  }

  private async draft(db: Kysely<unknown>, bo: BoEntity, key: Row): Promise<(Row & { DraftUUID: string; HasActiveEntity: boolean }) | undefined> {
    const { rows } = await sql<Record<string, unknown>>`SELECT * FROM ${sql.table(this.table(bo))} WHERE ${this.where(bo, key)}`.execute(db);
    return rows[0] === undefined ? undefined : this.rowOf(bo, rows[0]);
  }

  private async children(db: Kysely<unknown>, association: BoAssociation, parent: Row & { DraftUUID: string }): Promise<Array<Row & { DraftUUID: string; HasActiveEntity: boolean }>> {
    const child = association.target;
    const conditions = association.on.map((p) => {
      const field = child.fields.find((f) => f.name === p.target) as FieldModel;
      return sql`${sql.id(p.target)} = ${toSql(field.type, (parent[p.source] ?? null) as CanonicalValue)}`;
    });
    const { rows } = await sql<Record<string, unknown>>`SELECT * FROM ${sql.table(this.table(child))} WHERE "DraftUUID" = ${parent.DraftUUID} AND ${sql.join(conditions, sql` AND `)}`.execute(db);
    return rows.map((r) => this.rowOf(child, r));
  }

  private async insert(db: Kysely<unknown>, bo: BoEntity, row: Row, draftUuid: string, hasActive: boolean): Promise<void> {
    const stored = bo.fields.filter(storedInDraft);
    const columns = [...stored.map((f) => sql.id(f.name)), sql.id("DraftUUID"), sql.id("HasActiveEntity")];
    const values = [...stored.map((f) => sql`${toSql(f.type, (row[f.name] ?? initialValue(f.type)) as CanonicalValue)}`), sql`${draftUuid}`, sql`${hasActive}`];
    if (bo.behavior.lateNumbering !== undefined) {
      const identity = (hasActive ? undefined : this.identity(bo, row)) ?? this.newIdentity(bo, row);
      columns.push(...lateColumns.map((c) => sql.id(c)));
      values.push(...lateValues(identity));
    }
    await sql`INSERT INTO ${sql.table(this.table(bo))} (${sql.join(columns)}) VALUES (${sql.join(values)})`.execute(db);
    await this.touch(db, bo, row);
  }

  /** The change time of the draft, and its ETag field (the ETag of a draft changes with it). */
  private async touch(db: Kysely<unknown>, bo: BoEntity, key: Row): Promise<void> {
    const etag = bo.etagField === undefined ? sql`` : sql`, ${sql.id(bo.etagField)} = now()`;
    await sql`UPDATE ${sql.table(this.table(bo))} SET "DraftEntityLastChangeDateTime" = now()${etag} WHERE ${this.where(bo, key)}`.execute(db);
  }

  private async admin(db: Kysely<unknown>, draftUuid: string): Promise<Admin | undefined> {
    const { rows } = await sql<Admin>`SELECT "DraftUUID", "InProcessByUser", "LastChangeDateTime" <= now() - ${DRAFT_LOCK_MINUTES} * interval '1 minute' AS "Expired", "TotalETag" FROM "rapt_draft_admin" WHERE "DraftUUID" = ${draftUuid}`.execute(db);
    return rows[0];
  }

  private async touchAdmin(db: Kysely<unknown>, draftUuid: string, user: string): Promise<void> {
    await sql`UPDATE "rapt_draft_admin" SET "LastChangeDateTime" = now(), "LastChangedByUser" = ${user} WHERE "DraftUUID" = ${draftUuid}`.execute(db);
  }

  /** Removes a draft instance and the drafts of its compositions. */
  private async remove(db: Kysely<unknown>, bo: BoEntity, row: Row & { DraftUUID: string }): Promise<void> {
    for (const composition of bo.compositions) {
      for (const child of await this.children(db, composition, row)) {
        await this.remove(db, composition.target, child);
      }
    }
    await sql`DELETE FROM ${sql.table(this.table(bo))} WHERE ${this.where(bo, row)}`.execute(db);
    await sql`DELETE FROM "rapt_draft_message" WHERE "DraftUUID" = ${row.DraftUUID} AND "Entity" = ${bo.entity.name} AND "Instance" = ${keyString(bo, keyOf(bo, row))}`.execute(db);
  }

  private async removeDraft(db: Kysely<unknown>, root: BoEntity, row: Row & { DraftUUID: string }): Promise<void> {
    await this.remove(db, root, row);
    await sql`DELETE FROM "rapt_draft_admin" WHERE "DraftUUID" = ${row.DraftUUID}`.execute(db);
    await sql`DELETE FROM "rapt_draft_user" WHERE "DraftUUID" = ${row.DraftUUID}`.execute(db);
  }

  /** A BO `with collaborative draft` (D59). */
  private collaborative(bo: BoEntity): boolean {
    return bo.bdef.collaborativeDraft === true;
  }

  /** Adds a user to the users of a collaborative draft (O: owner, E: editor). */
  private async addUser(db: Kysely<unknown>, draftUuid: string, user: string, role: "O" | "E"): Promise<void> {
    await sql`INSERT INTO "rapt_draft_user" ("DraftUUID", "UserID", "UserDescription", "UserAccessRole") VALUES (${draftUuid}, ${user}, ${user}, ${role}) ON CONFLICT ("DraftUUID", "UserID") DO NOTHING`.execute(db);
  }

  private async isUser(db: Kysely<unknown>, draftUuid: string, user: string): Promise<boolean> {
    const { rows } = await sql<{ n: number }>`SELECT 1 AS n FROM "rapt_draft_user" WHERE "DraftUUID" = ${draftUuid} AND "UserID" = ${user}`.execute(db);
    return rows.length > 0;
  }

  /** A new draft: its administrative data, and its owner for a collaborative draft. */
  private async newDraft(db: Kysely<unknown>, bo: BoEntity, draftUuid: string, user: string, totalEtag?: string): Promise<void> {
    await sql`INSERT INTO "rapt_draft_admin" ("DraftUUID", "CreatedByUser", "LastChangedByUser", "InProcessByUser", "RootEntity", "TotalETag") VALUES (${draftUuid}, ${user}, ${user}, ${user}, ${bo.entity.name}, ${totalEtag ?? null})`.execute(db);
    if (this.collaborative(bo)) {
      await this.addUser(db, draftUuid, user, "O");
    }
  }

  /** D188: the active instance of an edit draft was changed or deleted since the draft was made. */
  private async outdated(tx: Transaction, root: { bo: BoEntity; row: Row & { HasActiveEntity: boolean } }, admin: Admin): Promise<boolean> {
    if (!root.row.HasActiveEntity || admin.TotalETag === null) {
      return false; // a new draft, or a draft without total ETag
    }
    return (await tx.totalEtag(root.bo, keyOf(root.bo, root.row))) !== admin.TotalETag;
  }

  /**
   * D188: resumes a draft whose lock has expired: the active instance is locked again, unless it
   * changed in the meantime (its total ETag), in which case the draft can only be discarded.
   */
  private async resume(tx: Transaction, set: SetInfo, row: Row & { DraftUUID: string }, admin: Admin): Promise<void> {
    const root = await this.rootOf(tx.db, set.bo, row.DraftUUID);
    if (root.row.HasActiveEntity) {
      await this.lockActive(tx, set, root.bo, root.row);
    }
    if (await this.outdated(tx, root, admin)) {
      throw new ODataError(409, "DRAFT_OUTDATED", "The object was changed by another user since this draft was made: discard the draft and edit the object again");
    }
    await sql`UPDATE "rapt_draft_admin" SET "LastChangeDateTime" = now() WHERE "DraftUUID" = ${row.DraftUUID}`.execute(tx.db);
  }

  private async lockActive(tx: Transaction, set: SetInfo, root: BoEntity, key: Row): Promise<void> {
    if (!(await tx.lockForDraft(root, keyOf(root, key)))) {
      throw new ODataError(409, "LOCKED", `${set.info.set.name} is being changed by another user: try again`);
    }
  }

  /** The draft must be in process by the user; a draft whose lock has expired is resumed first (D188), except to discard it. */
  private async owned(tx: Transaction, set: SetInfo, row: Row & { DraftUUID: string }, user: string, resume = true): Promise<Admin> {
    const db = tx.db;
    const admin = await this.admin(db, row.DraftUUID);
    if (admin === undefined) {
      throw notFound(`the draft of ${set.info.set.name}`);
    }
    if (admin.InProcessByUser !== user && !(this.collaborative(set.bo) && (await this.isUser(db, row.DraftUUID, user)))) {
      throw new ODataError(409, "DRAFT_LOCKED", `The draft is in process by ${admin.InProcessByUser}`);
    }
    if (admin.Expired && resume) {
      await this.resume(tx, set, row, admin);
    }
    return admin;
  }

  // -------------------------------------------------------------------------------------------
  // routing

  /** The key without IsActiveEntity, and its value (undefined: not given). */
  private async split(db: Kysely<unknown>, set: SetInfo, key: Key): Promise<{ key: Row; active: boolean | undefined }> {
    const given = key["IsActiveEntity"];
    const active = given === undefined || given === null ? undefined : given === true || given === "true";
    // D240: the draft of the DraftUUID; an initial one names the draft of an active instance by its key
    if (active === false && key["DraftUUID"] !== undefined && key["DraftUUID"] !== NO_DRAFT) {
      const found = (await this.keysOf(db, set, [key])).get(key);
      if (found === undefined && set.info.type.keys.includes("DraftUUID")) {
        throw notFound(this.writes.path(set, key));
      }
      if (found !== undefined) return { key: found, active };
    }
    return { key: this.writes.baseKey(set, key), active };
  }

  /**
   * The outcome of a request on a draft BO when it concerns drafts or the actions of the draft;
   * undefined when the managed runtime handles it (an active instance), after the lock check.
   */
  public async route(tx: Transaction, request: ODataRequest, target: Target, ctx: HandlerContext, minimal: boolean): Promise<Outcome | undefined> {
    const segments = target.segments;
    const first = segments[0];
    if (first === undefined || first.kind !== "entitySet") {
      return undefined;
    }
    const firstSet = this.writes.sets.get(first.name);
    if (firstSet === undefined || !this.isDraftSet(firstSet)) {
      return undefined;
    }
    const options = target.options;
    const outcome = (status: number): Outcome => ({ status, messages: [], options, minimal });
    const user = ctx.user.abapName;
    const db = tx.db;
    const last = segments[segments.length - 1];

    // the path: entity set (key), then navigations (key)
    let set = firstSet;
    let key = first.key === undefined ? undefined : await this.split(db, set, this.writes.service.key(set.info, first.key));
    let navigation: string | undefined;
    let parent: { set: SetInfo; key: Row } | undefined;
    for (const segment of segments.slice(1)) {
      if (segment.kind === "operation") break;
      if (segment.kind !== "navigation" || key === undefined) {
        throw badRequest(`Writes are not supported on ${segment.kind} segments`);
      }
      const nav = set.info.navigations.get(segment.name);
      const targetSet = nav === undefined ? undefined : this.writes.sets.get(nav.targetSet);
      if (nav === undefined || targetSet === undefined) {
        throw badRequest(`${set.info.type.name} has no navigation property ${segment.name}`);
      }
      if (segment.key !== undefined) {
        const next = await this.split(db, targetSet, this.writes.service.key(targetSet.info, segment.key));
        set = targetSet;
        key = { key: next.key, active: next.active ?? key.active };
        navigation = undefined;
        parent = undefined;
      } else {
        parent = { set, key: key.key };
        navigation = segment.name;
        set = targetSet;
        key = { key: {}, active: key.active };
        if (!nav.collection) {
          throw notImplemented(`${segment.name}: writes through a to-one navigation of a draft`);
        }
      }
    }
    const isDraft = key?.active === false;

    // actions of the draft
    if (last?.kind === "operation" && DRAFT_ACTIONS.has(last.name.replace(/^.*\./, ""))) {
      if (key === undefined || navigation !== undefined) {
        throw badRequest(`${last.name} applies to an instance of ${set.info.set.name}`);
      }
      return this.action(tx, request, set, key.key, isDraft, last.name.replace(/^.*\./, ""), outcome, user);
    }
    // other operations: on active instances only
    if (last?.kind === "operation") {
      if (isDraft && key !== undefined && navigation === undefined) {
        return this.actionOnDraft(tx, request, set, key.key, last.name, outcome, user);
      }
      if (isDraft) {
        throw notImplemented(`${last.name} on a draft: activate the draft first`);
      }
      if (key !== undefined) await this.checkNotLocked(db, set, key.key);
      return undefined;
    }
    if (request.method === "POST") {
      const body = parseObject(request.body);
      if (navigation !== undefined && parent !== undefined) {
        if (key?.active !== false) {
          // creation through a composition of an active instance: the managed runtime, if not locked
          await this.checkNotLocked(db, parent.set, parent.key);
          return undefined;
        }
        const created = await this.createChild(tx, parent.set, parent.key, navigation, body, user);
        return { ...outcome(minimal ? 204 : 201), entity: created, location: this.writes.path(created.set, created.key) };
      }
      if (key === undefined) {
        if (body["IsActiveEntity"] === true) {
          return undefined; // an active instance, created directly
        }
        const created = await this.createRoot(tx, set, body, user);
        return { ...outcome(minimal ? 204 : 201), entity: created, location: this.writes.path(created.set, created.key) };
      }
      throw methodNotAllowed("POST on an entity: use PATCH, or POST on its collection");
    }
    if (key === undefined) {
      throw methodNotAllowed(`${request.method} needs a single entity`);
    }
    if (!isDraft) {
      await this.checkNotLocked(db, set, key.key);
      return undefined;
    }
    const row = await this.draft(db, set.bo, key.key);
    if (row === undefined) {
      throw notFound(this.writes.path(set, this.writes.draftKey(set, key.key)));
    }
    await this.owned(tx, set, row, user, !(request.method === "DELETE" && set.bo.parent === undefined));
    if (request.method === "PATCH" || request.method === "PUT") {
      this.checkEtag(request, set, row);
      const fields = await this.update(tx, set, row, parseObject(request.body), request.method === "PUT", user);
      // the determinations on modify of the changed fields (D81)
      const responses = await this.withLogic(tx, await this.rootOf(db, set.bo, row.DraftUUID), async (shadow) => {
        shadow.recordDraftChange(set.bo, row, "update", fields);
        return new Responses();
      });
      this.writes.failIf(responses, set, this.writes.draftKey(set, key.key));
      return { ...outcome(minimal ? 204 : 200), entity: { set, key: this.writes.draftKey(set, key.key) }, messages: this.writes.messages(responses.reported, { set, key: key.key }) };
    }
    if (request.method === "DELETE") {
      if (set.bo.parent === undefined) {
        await this.removeDraft(db, set.bo, row);
      } else {
        // the deletion runs in the buffer of the draft: its determinations follow (D81)
        const responses = await this.withLogic(tx, await this.rootOf(db, set.bo, row.DraftUUID), (shadow) => shadow.delete(set.bo, [{ key: keyOf(set.bo, row) }], ODATA_MODE));
        this.writes.failIf(responses, set, this.writes.draftKey(set, key.key));
        await this.touchAdmin(db, row.DraftUUID, user);
      }
      return outcome(204);
    }
    throw methodNotAllowed(`${request.method} is not supported`);
  }

  /** An active instance with a draft cannot be changed directly, until the lock of the draft expires (D188). */
  private async checkNotLocked(db: Kysely<unknown>, set: SetInfo, key: Row): Promise<void> {
    if (!this.isDraftSet(set) || set.bo.keys.some((k) => key[k.name] === undefined)) {
      return;
    }
    const row = await this.draft(db, set.bo, key);
    if (row !== undefined) {
      const admin = await this.admin(db, row.DraftUUID);
      if (admin === undefined || admin.Expired) {
        return; // D188: the change outdates the draft
      }
      throw new ODataError(409, "DRAFT_LOCKED", `${this.writes.path(set, this.writes.projectedKey(set, key))} has a draft (in process by ${admin?.InProcessByUser ?? "another user"}): edit or discard the draft`);
    }
  }

  private checkEtag(request: ODataRequest, set: SetInfo, row: Row): void {
    const header = request.headers["if-match"]?.trim();
    const property = set.info.type.etag;
    if (header === undefined || header === "" || header === "*" || property === undefined) {
      return;
    }
    const field = set.toBase.get(property) ?? property;
    if (!header.split(",").map((t) => t.trim()).includes(etagValue(row[field]))) {
      throw new ODataError(412, "PRECONDITION_FAILED", "The draft was changed in the meantime: reload it");
    }
  }

  // -------------------------------------------------------------------------------------------
  // creation and change of drafts

  /** Values of a body for a draft: the fields a consumer may write (keys of a creation included). */
  private draftValues(set: SetInfo, body: Record<string, unknown>, replace: boolean, create: boolean, hasActive: boolean): { values: Row; fields: Set<string> } {
    const { values, fields } = this.writes.values(set, body, replace);
    for (const field of [...fields]) {
      const characteristics = this.writes.characteristics(set, field);
      const isKey = set.bo.keys.some((k) => k.name === field);
      const readonly = characteristics.includes("readonly") || characteristics.includes("numberingManaged") || (!create && isKey) || (hasActive && characteristics.includes("readonlyUpdate")) || (!hasActive && characteristics.includes("readonlyCreate"));
      if (readonly) {
        if (replace) {
          fields.delete(field);
          continue;
        }
        throw badRequest(`${set.toProperty.get(field) ?? field} is read-only`, set.toProperty.get(field));
      }
    }
    return { values, fields };
  }

  /**
   * D206: the keys the early numbering handler (`FOR NUMBERING`) gives to instances about to be
   * created in a draft, of the root or, with `parent`, by association: one call for all of them.
   * The handler runs on the draft tree of the parent; no savepoint: the numbers it draws stay drawn.
   */
  private async earlyKeys(tx: Transaction, set: SetInfo, created: Array<{ values: Row; fields: Set<string> }>, parent?: { set: SetInfo; association: BoAssociation; row: Row; draftUuid: string }): Promise<Array<Row | undefined>> {
    const handler = parent === undefined ? set.bo.behavior.earlyNumberingHandler : parent.association.behavior?.earlyNumberingHandler;
    if (handler === undefined || created.length === 0) {
      return created.map(() => undefined);
    }
    const responses = new Responses();
    const requests = created.map((c, i) => ({ cid: `%ODATA-DRAFT-${i}`, ...c }));
    let keys: Map<string, Row> | undefined;
    await this.writes.rap.shadow(tx.db, tx.user, async (shadow) => {
      if (parent !== undefined) {
        const root = await this.rootOf(tx.db, parent.set.bo, parent.draftUuid);
        await this.materialize(shadow, root.bo, root.row, new Map<string, BoEntity>());
      }
      keys = await shadow.numberDrafts(set.bo, requests, responses, parent === undefined ? undefined : { bo: parent.set.bo, association: parent.association, key: keyOf(parent.set.bo, parent.row) });
    });
    this.writes.failIf(responses, set, undefined);
    return requests.map((r) => keys?.get(r.cid));
  }

  private newRow(set: SetInfo, values: Row, fields: Set<string>, early?: Row): Row {
    const row: Row = {};
    for (const field of set.bo.fields) {
      row[field.name] = fields.has(field.name) ? (values[field.name] ?? initialValue(field.type)) : initialValue(field.type);
      // D168: an element of a literal value (`1 as SingletonID`) has it in the draft as in the view
      if (field.expression?.kind === "literal" && field.expression.value !== null) row[field.name] = field.expression.value;
    }
    for (const key of set.bo.keys) {
      if (early?.[key.name] !== undefined) row[key.name] = early[key.name] ?? null;
      const characteristics = this.writes.rap.bo.characteristics(set.bo, key.name);
      if (characteristics.includes("numberingManaged")) {
        row[key.name] = randomUUID();
      } else if (isInitial(key.type, row[key.name] ?? null) && set.bo.behavior.lateNumbering === undefined) {
        throw badRequest(`${set.toProperty.get(key.name) ?? key.name}: the key is required`, set.toProperty.get(key.name));
      }
    }
    return row;
  }

  private async createRoot(tx: Transaction, set: SetInfo, body: Record<string, unknown>, user: string): Promise<{ set: SetInfo; key: Key }> {
    if (!set.info.set.insertable) {
      throw methodNotAllowed(`${set.info.set.name} does not allow creation`);
    }
    // the global authorization and features of the creation
    if (!(await tx.allowed(set.bo, [{ kind: "create" }])).has("create")) {
      throw new ODataError(403, "FORBIDDEN", `You are not authorized to create ${set.info.set.name}`);
    }
    const { values, fields } = this.draftValues(set, body, false, true, false);
    const [early] = await this.earlyKeys(tx, set, [{ values, fields }]);
    const row = this.newRow(set, values, fields, early);
    await this.preliminaryKey(tx.db, set.bo, row);
    if (await this.draft(tx.db, set.bo, row)) {
      throw new ODataError(409, "CONFLICT", `${this.writes.path(set, this.writes.projectedKey(set, row))} already has a draft`);
    }
    const draftUuid = randomUUID();
    await this.newDraft(tx.db, set.bo, draftUuid, user);
    await this.insert(tx.db, set.bo, row, draftUuid, false);
    const created = [{ bo: set.bo, row }, ...(await this.createInline(tx, set, row, draftUuid, body))];
    await this.determineCreated(tx, set, set.bo, draftUuid, created);
    return { set, key: this.writes.draftKey(set, row) };
  }

  /** The determinations on modify of instances created in a draft (D81). */
  private async determineCreated(tx: Transaction, set: SetInfo, bo: BoEntity, draftUuid: string, created: Array<{ bo: BoEntity; row: Row }>): Promise<void> {
    const responses = await this.withLogic(tx, await this.rootOf(tx.db, bo, draftUuid), async (shadow) => {
      for (const instance of created) {
        shadow.recordDraftChange(instance.bo, instance.row, "create", new Set(instance.bo.fields.map((f) => f.name)));
      }
      return new Responses();
    });
    this.writes.failIf(responses, set, undefined);
  }

  /** Deep insert in a draft: the children given inline. */
  private async createInline(tx: Transaction, set: SetInfo, parentRow: Row, draftUuid: string, body: Record<string, unknown>): Promise<Array<{ bo: BoEntity; row: Row }>> {
    const db = tx.db;
    const created: Array<{ bo: BoEntity; row: Row }> = [];
    for (const [name, value] of Object.entries(body)) {
      const nav = set.info.navigations.get(name);
      if (nav === undefined || nav.kind !== "composition") {
        continue;
      }
      const childSet = this.writes.sets.get(nav.targetSet) as SetInfo;
      const association = this.writes.associationOf(set, name);
      await this.checkCreation(tx, set, association, parentRow);
      const bodies = (Array.isArray(value) ? value : [value]) as Array<Record<string, unknown>>;
      const children = bodies.map((childBody) => this.draftValues(childSet, childBody, false, true, false));
      const early = await this.earlyKeys(tx, childSet, children, { set, association, row: parentRow, draftUuid });
      for (const [i, { values, fields }] of children.entries()) {
        const childBody = bodies[i] as Record<string, unknown>;
        const row = this.newRow(childSet, { ...values, ...this.foreignKey(association, parentRow) }, new Set([...fields, ...association.on.map((p) => p.target)]), early[i]);
        await this.preliminaryKey(db, childSet.bo, row);
        await this.insert(db, childSet.bo, row, draftUuid, false);
        created.push({ bo: childSet.bo, row }, ...(await this.createInline(tx, childSet, row, draftUuid, childBody)));
      }
    }
    return created;
  }

  private foreignKey(association: BoAssociation, parent: Row): Row {
    return Object.fromEntries(association.on.map((p) => [p.target, parent[p.source] ?? null]));
  }

  /** D202: a creation by association disabled by the instance feature control, computed on the draft, is refused in it. */
  private async checkCreation(tx: Transaction, set: SetInfo, association: BoAssociation, parent: Row): Promise<void> {
    if (association.behavior?.createFeatures !== "instance") {
      return;
    }
    const operation: FailedOperation = { kind: "association", name: association.name };
    const key = keyOf(set.bo, parent);
    const { disabled, global } = await this.features(tx, set.bo, [key], [operation], []);
    const id = operationId(operation);
    if (global.has(id) || disabled.has(`${keyString(set.bo, key)}|${id}`)) {
      const responses = new Responses();
      // the message names the draft (IsActiveEntity=false)
      responses.failed.push({ entity: set.bo.entity.name, cause: "disabled", key: { ...key, IsActiveEntity: false }, operation });
      this.writes.failIf(responses, set, this.writes.draftKey(set, key));
    }
  }

  private async createChild(tx: Transaction, parentSet: SetInfo, parentKey: Row, navigation: string, body: Record<string, unknown>, user: string): Promise<{ set: SetInfo; key: Key }> {
    const db = tx.db;
    const nav = parentSet.info.navigations.get(navigation);
    if (nav === undefined || nav.kind !== "composition" || !nav.insertable) {
      throw methodNotAllowed(`${parentSet.info.set.name}/${navigation}: creation through this navigation is not allowed`);
    }
    const parent = await this.draft(db, parentSet.bo, parentKey);
    if (parent === undefined) {
      throw notFound(`the draft of ${this.writes.path(parentSet, this.writes.projectedKey(parentSet, parentKey))}`);
    }
    await this.owned(tx, parentSet, parent, user);
    const childSet = this.writes.sets.get(nav.targetSet) as SetInfo;
    const association = this.writes.associationOf(parentSet, navigation);
    await this.checkCreation(tx, parentSet, association, parent);
    const { values, fields } = this.draftValues(childSet, body, false, true, false);
    const [early] = await this.earlyKeys(tx, childSet, [{ values, fields }], { set: parentSet, association, row: parent, draftUuid: parent.DraftUUID });
    const row = this.newRow(childSet, { ...values, ...this.foreignKey(association, parent) }, new Set([...fields, ...association.on.map((p) => p.target)]), early);
    await this.preliminaryKey(db, childSet.bo, row);
    // D168: a key given by the user (the code of a business configuration) that the draft has already
    if ((await this.draft(db, childSet.bo, row)) !== undefined) {
      throw new ODataError(409, "CONFLICT", `${this.writes.path(childSet, this.writes.draftKey(childSet, row))} already exists`);
    }
    await this.insert(db, childSet.bo, row, parent.DraftUUID, false);
    const created = [{ bo: childSet.bo, row }, ...(await this.createInline(tx, childSet, row, parent.DraftUUID, body))];
    await this.determineCreated(tx, childSet, childSet.bo, parent.DraftUUID, created);
    await this.touchAdmin(db, parent.DraftUUID, user);
    return { set: childSet, key: this.writes.draftKey(childSet, row) };
  }

  private async update(tx: Transaction, set: SetInfo, row: Row & { DraftUUID: string; HasActiveEntity: boolean }, body: Record<string, unknown>, replace: boolean, user: string): Promise<Set<string>> {
    const db = tx.db;
    const { values, fields } = this.draftValues(set, body, replace, false, row.HasActiveEntity);
    for (const key of set.bo.keys) {
      fields.delete(key.name);
    }
    // D173: a field read-only by instance feature control cannot be changed in the draft either
    const dynamic = [...fields].filter((f) => this.writes.rap.bo.characteristics(set.bo, f).includes("featuresInstance"));
    if (dynamic.length > 0) {
      const readonly = (await this.features(tx, set.bo, [keyOf(set.bo, row)], [], dynamic)).readonly.get(keyString(set.bo, keyOf(set.bo, row)));
      const blocked = dynamic.find((f) => readonly?.has(f) === true);
      if (blocked !== undefined) {
        if (!replace) throw badRequest(`${set.toProperty.get(blocked) ?? blocked} is read-only`, set.toProperty.get(blocked));
        for (const f of dynamic) if (readonly?.has(f) === true) fields.delete(f);
      }
    }
    if (fields.size > 0) {
      const assignments = [...fields].map((name) => {
        const field = set.bo.fields.find((f) => f.name === name) as FieldModel;
        return sql`${sql.id(name)} = ${toSql(field.type, (values[name] ?? null) as CanonicalValue)}`;
      });
      await sql`UPDATE ${sql.table(this.table(set.bo))} SET ${sql.join(assignments)} WHERE ${this.where(set.bo, row)}`.execute(db);
    }
    await this.touch(db, set.bo, row);
    await this.touchAdmin(db, row.DraftUUID, user);
    return fields;
  }

  // -------------------------------------------------------------------------------------------
  // the logic of the BO on a draft (D81)

  /**
   * D173, D187, D202: the feature control of drafts, of their fields (`field ( features : instance )`),
   * of the actions and of the creations by association, computed on the draft as RAP does: the
   * handler reads the draft (its buffer holds the draft tree, D81), not the active instance. As
   * Transaction.features, by instance (keyString of the key).
   */
  public async features(tx: Transaction, bo: BoEntity, keys: Row[], operations: FailedOperation[], fields: string[]): Promise<Awaited<ReturnType<Transaction["features"]>>> {
    const result: Awaited<ReturnType<Transaction["features"]>> = { disabled: new Set(), readonly: new Map(), global: new Set() };
    if ((fields.length === 0 && operations.length === 0) || keys.length === 0) {
      return result;
    }
    // the instances of one draft tree are asked together
    const byDraft = new Map<string, Row[]>();
    for (const key of keys) {
      const row = await this.draft(tx.db, bo, key);
      if (row === undefined) continue;
      byDraft.set(row.DraftUUID, [...(byDraft.get(row.DraftUUID) ?? []), keyOf(bo, row)]);
    }
    for (const [draftUuid, draftKeys] of byDraft) {
      const root = await this.rootOf(tx.db, bo, draftUuid);
      await sql`SAVEPOINT rapt_draft_features`.execute(tx.db);
      try {
        await this.writes.rap.shadow(tx.db, tx.user, async (shadow) => {
          await this.materialize(shadow, root.bo, root.row, new Map<string, BoEntity>());
          const features = await shadow.features(bo, draftKeys, operations, fields);
          for (const [key, set] of features.readonly) result.readonly.set(key, set);
          for (const id of features.disabled) result.disabled.add(id);
          for (const id of features.global) result.global.add(id);
        });
      } finally {
        await sql`ROLLBACK TO SAVEPOINT rapt_draft_features`.execute(tx.db);
        await sql`RELEASE SAVEPOINT rapt_draft_features`.execute(tx.db);
      }
    }
    return result;
  }

  /** The root of the draft an instance belongs to. */
  private async rootOf(db: Kysely<unknown>, bo: BoEntity, draftUuid: string): Promise<{ bo: BoEntity; row: Row & { DraftUUID: string; HasActiveEntity: boolean } }> {
    let root = bo;
    while (root.parent !== undefined) {
      root = root.parent.target;
    }
    const { rows } = await sql<Record<string, unknown>>`SELECT * FROM ${sql.table(this.table(root))} WHERE "DraftUUID" = ${draftUuid}`.execute(db);
    if (rows[0] === undefined) {
      throw notFound(`the draft ${draftUuid}`);
    }
    return { bo: root, row: this.rowOf(root, rows[0]) };
  }

  /** Puts a draft tree in the buffer of a transaction; returns the instances it holds. */
  private async materialize(shadow: Transaction, bo: BoEntity, row: Row & { DraftUUID: string; HasActiveEntity: boolean }, seeded: Map<string, BoEntity>): Promise<void> {
    await shadow.seedDraft(bo, row, row.HasActiveEntity, this.identity(bo, row)?.uuid);
    seeded.set(`${bo.entity.name}|${keyString(bo, row)}`, bo);
    for (const composition of bo.compositions) {
      const child = composition.target;
      const drafts = await this.children(shadow.db, composition, row);
      for (const draft of drafts) {
        await this.materialize(shadow, child, draft, seeded);
      }
      if (row.HasActiveEntity) {
        // the active children the draft removed
        const actives = (await shadow.readByAssociation(bo, composition, [keyOf(bo, row)])).results.map((r) => r.target);
        for (const active of actives.filter((a) => !drafts.some((d) => keyString(child, d) === keyString(child, a)))) {
          await shadow.seedDraftDeletion(child, active);
          seeded.set(`${child.entity.name}|${keyString(child, active)}`, child);
        }
      }
    }
  }

  /**
   * Runs the logic of the BO on a draft (D81): a transaction of its own holds the draft tree in its
   * buffer (the changes of the active instances, the creations, the deletions); `run` makes its
   * change there, the determinations on modify follow, and the buffer is written back to the draft
   * tables. What the handlers did in the database is rolled back: only the draft tables change,
   * and the number ranges, since the draft has the numbers drawn (D208).
   */
  private async withLogic(tx: Transaction, root: { bo: BoEntity; row: Row & { DraftUUID: string; HasActiveEntity: boolean } }, run: (shadow: Transaction) => Promise<Responses>, options: { writeOnFailure?: boolean; user?: string } = {}): Promise<Responses> {
    const db = tx.db;
    const seeded = new Map<string, BoEntity>();
    let image: ReturnType<Transaction["draftInstances"]> = [];
    let responses = new Responses();
    const draws = new SimulatedDraws();
    await sql`SAVEPOINT rapt_draft_logic`.execute(db);
    try {
      await this.writes.rap.shadow(db, tx.user, async (shadow) => {
        await this.materialize(shadow, root.bo, root.row, seeded);
        responses = await run(shadow);
        if (!responses.hasFailed) {
          responses.add(await shadow.determineOnModify());
        }
        image = shadow.draftInstances();
      }, draws);
    } finally {
      await sql`ROLLBACK TO SAVEPOINT rapt_draft_logic`.execute(db);
      await sql`RELEASE SAVEPOINT rapt_draft_logic`.execute(db);
      await draws.keep(db);
    }
    if (!responses.hasFailed || options.writeOnFailure === true) {
      await this.writeBack(db, image, seeded, root.row.DraftUUID, options.user ?? tx.user.abapName);
    }
    return responses;
  }

  /** Writes the buffer of a draft transaction to the draft tables. */
  private async writeBack(db: Kysely<unknown>, image: ReturnType<Transaction["draftInstances"]>, seeded: Map<string, BoEntity>, draftUuid: string, user: string): Promise<void> {
    const present = new Set<string>();
    // D110: a root instance created by the logic (a factory action on the draft) is a draft of its
    // own; the instances created under it belong to it
    const uuids = new Map<unknown, string>();
    const uuidOf = (instance: (typeof image)[number]): string => {
      const known = uuids.get(instance);
      if (known !== undefined) return known;
      const parent = instance.bo.parent;
      const owner = parent === undefined ? undefined : image.find((o) => o.bo === parent.target && o.created && parent.on.every((p) => JSON.stringify(o.row[p.target] ?? null) === JSON.stringify(instance.row[p.source] ?? null)));
      const uuid = owner === undefined ? draftUuid : uuidOf(owner);
      uuids.set(instance, uuid);
      return uuid;
    };
    for (const instance of image) {
      if (instance.created && !instance.deleted && instance.bo.parent === undefined && !seeded.has(`${instance.bo.entity.name}|${keyString(instance.bo, instance.row)}`)) {
        const uuid = randomUUID();
        uuids.set(instance, uuid);
        await this.newDraft(db, instance.bo, uuid, user);
      }
    }
    // D240: the instances the logic created with late numbering, the parents first
    const depth = (bo: BoEntity): number => (bo.parent === undefined ? 0 : 1 + depth(bo.parent.target));
    for (const { bo, row, pid, preliminary } of [...image].sort((a, b) => depth(a.bo) - depth(b.bo))) {
      if (pid !== undefined && this.identity(bo, row) === undefined) this.newIdentity(bo, row, preliminary, uuidOfPid(pid));
    }
    for (const instance of image) {
      const bo = instance.bo;
      const id = `${bo.entity.name}|${keyString(bo, instance.row)}`;
      if (bo.behavior.draftTable === undefined || (!seeded.has(id) && !instance.created)) {
        continue; // not an instance of this draft (read by a handler)
      }
      present.add(id);
      const existing = await this.draft(db, bo, instance.row);
      if (instance.deleted) {
        if (existing !== undefined) {
          await this.remove(db, bo, existing);
        }
        continue;
      }
      if (existing === undefined) {
        await this.insert(db, bo, instance.row, instance.created ? uuidOf(instance) : draftUuid, !instance.created);
        continue;
      }
      const stored = bo.fields.filter((f) => storedInDraft(f) && !bo.keys.some((k) => k.name === f.name));
      const changed = stored.filter((f) => JSON.stringify(existing[f.name] ?? null) !== JSON.stringify(instance.row[f.name] ?? null));
      if (changed.length > 0) {
        await sql`UPDATE ${sql.table(this.table(bo))} SET ${sql.join(changed.map((f) => sql`${sql.id(f.name)} = ${toSql(f.type, (instance.row[f.name] ?? null) as CanonicalValue)}`))} WHERE ${this.where(bo, instance.row)}`.execute(db);
        await this.touch(db, bo, instance.row);
      }
    }
    // instances created in the draft and removed by the logic leave the buffer
    for (const [id, bo] of seeded) {
      if (!present.has(id) && bo.behavior.draftTable !== undefined) {
        const key = JSON.parse(id.slice(id.indexOf("|") + 1)) as unknown[];
        const row = Object.fromEntries(bo.keys.map((k, i) => [k.name, key[i] ?? null])) as Row;
        const existing = await this.draft(db, bo, row);
        if (existing !== undefined) {
          await this.remove(db, bo, existing);
        }
      }
    }
  }

  /** An action of the application on a draft instance (D81). */
  private async actionOnDraft(tx: Transaction, request: ODataRequest, set: SetInfo, key: Row, qualifiedName: string, outcome: (status: number) => Outcome, user: string): Promise<Outcome> {
    const name = qualifiedName.replace(/^.*\./, "");
    const operation = this.writes.service.operation(set.info, name, false);
    const action = set.bo.behavior.actions.find((a) => same(a.name, operation.action));
    if (action === undefined || operation.kind !== "action" || action.static) {
      throw notImplemented(`${name} on a draft: activate the draft first`);
    }
    if (request.method !== "POST") {
      throw methodNotAllowed(`The action ${name} is called with POST`);
    }
    const param = this.writes.actionParameters(operation, action, request);
    const row = await this.draft(tx.db, set.bo, key);
    if (row === undefined) {
      throw notFound(this.writes.path(set, this.writes.draftKey(set, key)));
    }
    await this.owned(tx, set, row, user);
    let results: ActionResult[] = [];
    // D110: a factory action on a draft creates a draft, with the %cid of the call
    const cid = "%ODATA-ACTION";
    const responses = await this.withLogic(
      tx,
      await this.rootOf(tx.db, set.bo, row.DraftUUID),
      async (shadow) => {
        const executed = await shadow.execute(set.bo, action, [{ key: keyOf(set.bo, row), param, ...(action.factory ? { cid } : {}) }], ODATA_MODE);
        results = executed.results;
        return executed.responses;
      },
      { user },
    );
    if (responses.hasFailed) {
      throw this.writes.error(responses, { set, key });
    }
    await this.touchAdmin(tx.db, row.DraftUUID, user);
    const base: Outcome = { ...outcome(200), messages: this.writes.messages(responses.reported, { set, key }) };
    if (operation.returnType === undefined) {
      return { ...base, status: 204 };
    }
    if (action.factory) {
      const created = responses.mapped.find((m) => m.cid === cid);
      if (created === undefined) {
        throw new ODataError(500, "INTERNAL_ERROR", `the factory action ${name} did not map its %cid`);
      }
      return { ...base, entity: { set, key: this.writes.draftKey(set, created.key) } };
    }
    // the result of the draft instance is the draft
    return this.writes.actionResult(base, set, action.result?.entity ?? "$self", operation, results, (target, k) => (target === set ? this.writes.draftKey(set, k) : this.writes.projectedKey(target, k)));
  }

  /** Prepare (D81): the determinations and validations of `draft determine action Prepare`, their messages as state messages. */
  private async prepare(tx: Transaction, set: SetInfo, row: Row & { DraftUUID: string; HasActiveEntity: boolean }): Promise<Responses> {
    const root = await this.rootOf(tx.db, set.bo, row.DraftUUID);
    const items: Array<{ bo: BoEntity; kind: "validation" | "determination"; name: string }> = [];
    const entities = this.writes.rap.bo.entities.filter((e) => e.bdef === root.bo.bdef);
    for (const [kind, names] of [["validation", root.bo.behavior.draftPrepare?.validations ?? []], ["determination", root.bo.behavior.draftPrepare?.determinations ?? []]] as const) {
      for (const qualified of names) {
        const [alias, name] = qualified.includes("~") ? (qualified.split("~") as [string, string]) : [undefined, qualified];
        const bo = alias === undefined ? root.bo : entities.find((e) => same(e.behavior.alias ?? e.entity.name, alias) || same(e.entity.name, alias));
        if (bo !== undefined) {
          items.push({ bo, kind, name });
        }
      }
    }
    const ran: Array<{ bo: BoEntity; validation: string; keys: Row[] }> = [];
    const responses = await this.withLogic(tx, root, (shadow) => shadow.prepare(items, ran), { writeOnFailure: true });
    await this.storeStateMessages(tx.db, row.DraftUUID, ran, responses);
    return responses;
  }

  /**
   * The state messages of a draft (D81): the messages of the validations that ran replace their
   * previous messages on the same instances; a state area without message removes its messages.
   */
  private async storeStateMessages(db: Kysely<unknown>, draftUuid: string, ran: Array<{ bo: BoEntity; validation: string; keys: Row[] }>, responses: Responses): Promise<void> {
    const instance = (bo: BoEntity, key: Row): string => keyString(bo, keyOf(bo, key));
    for (const run of ran) {
      for (const key of run.keys) {
        await sql`DELETE FROM "rapt_draft_message" WHERE "DraftUUID" = ${draftUuid} AND "Entity" = ${run.bo.entity.name} AND "Instance" = ${instance(run.bo, key)} AND "Validation" = ${run.validation}`.execute(db);
      }
    }
    for (const invalid of responses.invalidated) {
      const bo = this.writes.rap.bo.find(invalid.entity);
      if (bo !== undefined) {
        await sql`DELETE FROM "rapt_draft_message" WHERE "DraftUUID" = ${draftUuid} AND "Entity" = ${bo.entity.name} AND "Instance" = ${instance(bo, invalid.key)} AND "StateArea" = ${invalid.stateArea}`.execute(db);
      }
    }
    let position = 0;
    for (const entry of responses.reported) {
      const bo = entry.entity === undefined ? undefined : this.writes.rap.bo.find(entry.entity);
      const set = entry.entity === undefined ? undefined : this.writes.setOfBase(entry.entity);
      if (entry.source === undefined || entry.key === undefined || bo === undefined || set === undefined) {
        continue;
      }
      const [message] = this.writes.messages([entry], { set, key: entry.key }, new Set(["S", "I", "W", "E", " "]));
      if (message === undefined) {
        continue;
      }
      const value = { code: message.code, message: message.message, target: message.target ?? "", additionalTargets: [], transition: false, numericSeverity: NUMERIC_SEVERITY[message.severity], longtextUrl: null };
      await sql`INSERT INTO "rapt_draft_message" ("DraftUUID", "Entity", "Instance", "Validation", "StateArea", "Position", "Message") VALUES (${draftUuid}, ${bo.entity.name}, ${instance(bo, entry.key)}, ${entry.source}, ${entry.stateArea ?? ""}, ${position++}, ${JSON.stringify(value)}::jsonb)`.execute(db);
    }
  }

  /** The state messages of draft instances (D81), by instance (keyString of the base key). */
  public async stateMessages(db: Kysely<unknown>, bo: BoEntity, keys: Row[]): Promise<Map<string, unknown[]>> {
    const result = new Map<string, unknown[]>();
    if (keys.length === 0) {
      return result;
    }
    const instances = keys.map((k) => keyString(bo, keyOf(bo, k)));
    const { rows } = await sql<{ Instance: string; Message: unknown }>`SELECT "Instance", "Message" FROM "rapt_draft_message" WHERE "Entity" = ${bo.entity.name} AND "Instance" IN (${sql.join(instances)}) ORDER BY "Position"`.execute(db);
    for (const row of rows) {
      const list = result.get(row.Instance) ?? [];
      list.push(typeof row.Message === "string" ? (JSON.parse(row.Message) as unknown) : row.Message);
      result.set(row.Instance, list);
    }
    return result;
  }

  // -------------------------------------------------------------------------------------------
  // actions of the draft

  private async action(tx: Transaction, request: ODataRequest, set: SetInfo, key: Row, isDraft: boolean, name: string, outcome: (status: number) => Outcome, user: string): Promise<Outcome> {
    if (request.method !== "POST") {
      throw methodNotAllowed(`${name} is an action: POST`);
    }
    if (set.bo.parent !== undefined) {
      throw badRequest(`${name} applies to the root of the draft`);
    }
    const db = tx.db;
    const draftKey = (k: Row): Key => this.writes.draftKey(set, k);
    if (name === "Edit") {
      if (isDraft) {
        throw badRequest("Edit applies to an active instance");
      }
      const body = parseObject(request.body);
      // D88: as on SAP, 201 Created and the Location of the draft
      const edited = (): Outcome => ({ ...outcome(201), entity: { set, key: draftKey(key) }, location: this.writes.path(set, draftKey(key)) });
      const existing = await this.draft(db, set.bo, key);
      if (existing !== undefined) {
        const admin = await this.admin(db, existing.DraftUUID);
        const outdated = admin?.Expired === true && (await this.outdated(tx, { bo: set.bo, row: existing }, admin));
        if (admin?.InProcessByUser === user && body["PreserveChanges"] !== true && !outdated) {
          if (admin.Expired) await this.resume(tx, set, existing, admin);
          return edited();
        }
        if (admin !== undefined && admin.InProcessByUser !== user && this.collaborative(set.bo) && !outdated) {
          // collaborative draft (D59): the user joins the draft of the instance
          if (admin.Expired) await this.resume(tx, set, existing, admin);
          await this.addUser(db, existing.DraftUUID, user, "E");
          await this.touchAdmin(db, existing.DraftUUID, user);
          return edited();
        }
        if (admin !== undefined && admin.InProcessByUser !== user && !admin.Expired) {
          throw new ODataError(409, "DRAFT_LOCKED", `${this.writes.path(set, this.writes.projectedKey(set, key))} is being edited by ${admin.InProcessByUser}`);
        }
        if (admin?.InProcessByUser === user && body["PreserveChanges"] === true) {
          throw new ODataError(409, "DRAFT_EXISTS", "You already have a draft of this instance: resume or discard it");
        }
        await this.removeDraft(db, set.bo, existing); // the lock of the other user has expired, or the own draft is outdated (D188)
      }
      // the user must be allowed to change the instance (authorization, feature control)
      // D168: and the authorization and feature control of Edit itself (%action-Edit)
      const operations = [{ kind: "update" as const }, ...(set.bo.behavior.draftEdit !== undefined ? [{ kind: "action" as const, name: "Edit" }] : [])];
      const features = await tx.features(set.bo, [key], operations, []);
      const k = JSON.stringify(set.bo.keys.map((f) => key[f.name] ?? null));
      if (operations.some((op) => features.global.has(operationId(op)) || features.disabled.has(`${k}|${operationId(op)}`))) {
        throw new ODataError(403, "FORBIDDEN", `${this.writes.path(set, this.writes.projectedKey(set, key))} cannot be edited`);
      }
      await this.lockActive(tx, set, set.bo, key);
      const { rows } = await tx.read(set.bo, [{ key }]);
      const active = rows[0];
      if (active === undefined) {
        throw notFound(this.writes.path(set, this.writes.projectedKey(set, key)));
      }
      const draftUuid = randomUUID();
      await this.newDraft(db, set.bo, draftUuid, user, await tx.totalEtag(set.bo, key));
      await this.copy(tx, set.bo, active, draftUuid);
      return edited();
    }
    if (!isDraft) {
      throw badRequest(`${name} applies to a draft (IsActiveEntity=false)`);
    }
    const row = await this.draft(db, set.bo, key);
    if (row === undefined) {
      throw notFound(this.writes.path(set, draftKey(key)));
    }
    const admin = await this.admin(db, row.DraftUUID);
    if (name === "Resume") {
      if (admin !== undefined && admin.InProcessByUser !== user && !admin.Expired && !(this.collaborative(set.bo) && (await this.isUser(db, row.DraftUUID, user)))) {
        throw new ODataError(409, "DRAFT_LOCKED", `The draft is in process by ${admin.InProcessByUser}`);
      }
      if (admin?.Expired === true) await this.resume(tx, set, row, admin);
      await sql`UPDATE "rapt_draft_admin" SET "InProcessByUser" = ${user}, "LastChangeDateTime" = now() WHERE "DraftUUID" = ${row.DraftUUID}`.execute(db);
      // D92: Resume returns nothing, as on SAP BTP
      return outcome(204);
    }
    await this.owned(tx, set, row, user, name !== "Discard");
    if (name === "Share") {
      // collaborative draft (D59): the users invited to edit the draft
      if (!this.collaborative(set.bo)) {
        throw badRequest(`${set.info.set.name} has no collaborative draft`);
      }
      const body = parseObject(request.body);
      const users = Array.isArray(body["Users"]) ? (body["Users"] as unknown[]) : [];
      for (const entry of users) {
        const id = typeof entry === "object" && entry !== null ? (entry as Record<string, unknown>)["UserID"] : undefined;
        if (typeof id !== "string" || id.trim() === "" || id.length > 12) {
          throw badRequest("Share: Users is a list of { UserID, UserAccessRole }, UserID of at most 12 characters", "Users");
        }
        await this.addUser(db, row.DraftUUID, id.trim().toUpperCase(), "E");
      }
      await this.touchAdmin(db, row.DraftUUID, user);
      return outcome(204);
    }
    if (name === "Discard") {
      await this.removeDraft(db, set.bo, row);
      return outcome(204);
    }
    if (name === "Prepare") {
      // D81: the determinations and validations it names; their messages, failed or not, are returned
      const responses = await this.prepare(tx, set, row);
      // D88: as on SAP, 204 without the draft (the messages in sap-messages)
      return { ...outcome(204), messages: this.writes.messages(responses.reported, { set, key }, new Set(["S", "I", "W", "E", " "])) };
    }
    // Activate
    const responses = new Responses();
    const activeKey = await this.activate(tx, set, row, responses);
    await this.writes.determine(tx, responses);
    await this.removeDraft(db, set.bo, row);
    // D88: as on SAP, 201 Created and the Location of the active instance
    const active = { ...this.writes.projectedKey(set, activeKey), IsActiveEntity: true };
    return { ...outcome(201), entity: { set, key: active }, location: this.writes.path(set, active), messages: this.writes.messages(responses.reported, { set, key: activeKey }) };
  }

  /** Copies an active instance and its compositions into the draft tables. */
  private async copy(tx: Transaction, bo: BoEntity, active: Row, draftUuid: string): Promise<void> {
    await this.insert(tx.db, bo, active, draftUuid, true);
    for (const composition of bo.compositions) {
      const { results } = await tx.readByAssociation(bo, composition, [active]);
      for (const { target } of results) {
        await this.copy(tx, composition.target, target, draftUuid);
      }
    }
  }

  /**
   * The fields of a draft the activation writes: all but the calculated ones and those the runtime
   * sets (the administrative fields). D187: the read-only ones too, a consumer cannot change them
   * in the draft (`draftValues`), so their value comes from an action or a determination of the BO.
   */
  private activatedFields(bo: BoEntity, create: boolean): string[] {
    return bo.fields
      .filter((f) => (bo.keys.some((k) => k.name === f.name) ? create : f.expression === undefined && f.semantics === undefined && storedInDraft(f)))
      .map((f) => f.name);
  }

  /** The values of a creation at the activation; D240: the preliminary keys apart, to be replaced by the final ones. */
  private activated(bo: BoEntity, draft: Row): Pick<CreateRequest, "values" | "fields" | "preliminary"> {
    const identity = this.identity(bo, draft);
    const preliminary = identity?.preliminary ?? [];
    const fields = new Set(this.activatedFields(bo, true).filter((f) => !preliminary.includes(f)));
    if (identity === undefined || preliminary.length === 0) return { values: draft, fields };
    return { values: Object.fromEntries(Object.entries(draft).filter(([f]) => !preliminary.includes(f))) as Row, fields, preliminary: { uuid: identity.uuid, key: keyOf(bo, draft) } };
  }

  private changed(bo: BoEntity, draft: Row, active: Row): Set<string> {
    return new Set(this.activatedFields(bo, false).filter((f) => JSON.stringify(draft[f] ?? null) !== JSON.stringify(active[f] ?? null)));
  }

  /** Applies a draft to the active instances; returns the key of the active root. */
  private async activate(tx: Transaction, set: SetInfo, draft: Row & { DraftUUID: string; HasActiveEntity: boolean }, responses: Responses): Promise<Row> {
    const bo = set.bo;
    const fail = (r: Responses): void => {
      responses.add(r);
      if (r.hasFailed) {
        throw this.writes.error(r, { set, key: draft });
      }
    };
    let rootCid: string | undefined;
    let active: Row | undefined;
    if (draft.HasActiveEntity) {
      active = (await tx.read(bo, [{ key: draft }])).rows[0];
    }
    if (active !== undefined) {
      const fields = this.changed(bo, draft, active);
      if (fields.size > 0) {
        fail(await tx.update(bo, [{ key: draft, values: draft, fields }], ACTIVATION));
      }
    } else {
      rootCid = "%DRAFT-ROOT";
      fail(this.mandatoryOnActivation(bo, draft, set));
      fail(await tx.create(bo, [{ cid: rootCid, ...this.activated(bo, draft) }], ACTIVATION));
    }
    await this.activateChildren(tx, bo, draft, active !== undefined ? draft : undefined, rootCid, fail);
    const created = rootCid === undefined ? undefined : tx.createdByCid(rootCid);
    return created?.key ?? draft;
  }

  /** D207: `mandatory : create` of the projection BDEF, checked as the one of the base: when the draft becomes an active instance. */
  private mandatoryOnActivation(bo: BoEntity, draft: Row, set = this.writes.setOfBase(bo.entity.name)): Responses {
    return set === undefined ? new Responses() : this.writes.mandatoryOnCreate(set, draft, new Set(bo.fields.map((f) => f.name)), draft);
  }

  private async activateChildren(tx: Transaction, bo: BoEntity, draftParent: Row & { DraftUUID: string }, activeParentKey: Row | undefined, parentCid: string | undefined, fail: (r: Responses) => void): Promise<void> {
    let n = 0;
    for (const composition of bo.compositions) {
      const child = composition.target;
      const drafts = await this.children(tx.db, composition, draftParent);
      const actives = activeParentKey === undefined ? [] : (await tx.readByAssociation(bo, composition, [activeParentKey])).results.map((r) => r.target);
      const same = (a: Row, b: Row): boolean => child.keys.every((k) => JSON.stringify(a[k.name] ?? null) === JSON.stringify(b[k.name] ?? null));
      for (const removed of actives.filter((a) => !drafts.some((d) => same(a, d)))) {
        fail(await tx.delete(child, [{ key: removed }], ACTIVATION));
      }
      for (const draft of drafts) {
        const active = actives.find((a) => same(a, draft));
        let cid: string | undefined;
        if (active !== undefined) {
          const fields = this.changed(child, draft, active);
          if (fields.size > 0) {
            fail(await tx.update(child, [{ key: draft, values: draft, fields }], ACTIVATION));
          }
        } else {
          cid = `%DRAFT-${child.entity.name}-${n++}`;
          fail(this.mandatoryOnActivation(child, draft));
          const target = { cid, ...this.activated(child, draft) };
          const request = parentCid !== undefined && activeParentKey === undefined ? { key: {}, cidRef: parentCid, targets: [target] } : { key: activeParentKey ?? draftParent, targets: [target] };
          fail(await tx.createByAssociation(bo, composition, [request], ACTIVATION));
        }
        await this.activateChildren(tx, child, draft, active !== undefined ? draft : undefined, cid, fail);
      }
    }
  }
}

function parseObject(body: string | undefined): Record<string, unknown> {
  if (body === undefined || body.trim() === "") {
    return {};
  }
  try {
    const value = JSON.parse(body) as unknown;
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new Error("not an object");
    }
    return value as Record<string, unknown>;
  } catch {
    throw badRequest("The request body must be a JSON object");
  }
}
