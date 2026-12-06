/**
 * The time zones of the ABAP statements (D131). The runtime of abaplint converts with the IANA
 * time zone of the same name (`CET`, `EST`…), whose rules can differ from those of SAP: the IANA
 * `EST` is UTC-5 the whole year, the SAP `EST` follows the daylight saving time of New York. The
 * time zones of I_TimeZone are given to it as their IANA time zone (`EST` → `America/New_York`);
 * the other names are left as they are.
 */

import { ianaTimeZone } from "@open-rap/model";
import type { AbapData } from "./convert.js";

const INSTALLED = Symbol.for("rapt.timeZones");

type Convert = (source: Record<string, unknown>, target: Record<string, unknown>) => unknown;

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
  statements[INSTALLED] = true;
}
