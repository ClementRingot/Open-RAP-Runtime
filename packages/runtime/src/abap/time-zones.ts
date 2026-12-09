/**
 * The time zones of the ABAP statements (D131). The runtime of abaplint converts with the IANA
 * time zone of the same name (`CET`, `EST`…), whose rules can differ from those of SAP: the IANA
 * `EST` is UTC-5 the whole year, the SAP `EST` follows the daylight saving time of New York. The
 * time zones of I_TimeZone are given to it as their IANA time zone (`EST` → `America/New_York`);
 * the other names are left as they are.
 *
 * GET TIME and GET TIME STAMP: the runtime of abaplint sets sy-datlo and sy-timlo to the UTC date
 * and time on both. On SAP, GET TIME STAMP changes no system field, and GET TIME sets sy-datlo and
 * sy-timlo to the date and time of the user (sy-zonlo).
 */

import { ianaTimeZone } from "@open-rap/model";
import type { AbapData } from "./convert.js";

const INSTALLED = Symbol.for("rapt.timeZones");

type Convert = (source: Record<string, unknown>, target: Record<string, unknown>) => unknown;

/**
 * The date and time of a moment in a time zone of I_TimeZone (D131): `YYYYMMDD`, `HHMMSS`. A key
 * outside the table is UTC.
 */
export function localDateTime(now: Date, timeZone: string): { date: string; time: string } {
  const iana = ianaTimeZone(timeZone) ?? "Etc/UTC";
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: iana, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts["year"] ?? ""}${parts["month"] ?? ""}${parts["day"] ?? ""}`, time: `${parts["hour"] ?? ""}${parts["minute"] ?? ""}${parts["second"] ?? ""}` };
}

type GetTime = (options?: { sy?: { get: () => Record<string, { get: () => unknown; set: (v: unknown) => void }> }; stamp?: unknown; field?: unknown }) => unknown;

const SYSTEM_FIELDS = ["datum", "uzeit", "datlo", "timlo"] as const;

/** The name of the time zone of a CONVERT (a string or a data object), as abaplint reads it. */
function zoneName(zone: unknown): string {
  if (typeof zone === "string") {
    return zone;
  }
  const value = (zone as { get?: () => unknown } | undefined)?.get?.();
  return value === undefined ? "" : String(value);
}

export function installTimeZones(abap: AbapData): void {
  const statements = abap.statements as Record<string | symbol, unknown>;
  if (statements[INSTALLED] === true) {
    return;
  }
  const original = statements["convert"] as Convert;
  statements["convert"] = (source: Record<string, unknown>, target: Record<string, unknown>): unknown => {
    if (source["zone"] !== undefined) {
      const iana = ianaTimeZone(zoneName(source["zone"]).trimEnd());
      if (iana !== undefined) {
        return original({ ...source, zone: iana }, target);
      }
    }
    return original(source, target);
  };
  const getTime = statements["getTime"] as GetTime;
  statements["getTime"] = (options?: Parameters<GetTime>[0]): unknown => {
    const sy = (options?.sy ?? (abap.builtin as { sy: NonNullable<NonNullable<Parameters<GetTime>[0]>["sy"]> }).sy).get();
    if (options?.stamp !== undefined) {
      const saved = SYSTEM_FIELDS.map((name) => sy[name]?.get());
      const result = getTime(options);
      SYSTEM_FIELDS.forEach((name, i) => sy[name]?.set(saved[i]));
      return result;
    }
    const result = getTime(options);
    const local = localDateTime(new Date(), String(sy["zonlo"]?.get() ?? "").trimEnd());
    sy["datlo"]?.set(local.date);
    sy["timlo"]?.set(local.time);
    return result;
  };
  statements[INSTALLED] = true;
}
