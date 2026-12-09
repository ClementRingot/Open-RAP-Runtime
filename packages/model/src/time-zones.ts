/**
 * The time zones of Open RAP Runtime (D131): the SAP keys (`TZONE`, at most 6 characters: the
 * values of `sy-zonlo`, `$session.user_timezone`, I_TimeZone) with the IANA time zone whose rules
 * they follow. The compiler fills I_TimeZone with them; the runtime turns the time zone of a user
 * (the `zoneinfo` claim of the identity provider, an IANA name, or a SAP key) into its SAP key, and
 * a SAP key into the IANA time zone of the conversions (CONVERT TIME STAMP, `user_date`, the UI).
 */

export interface TimeZone {
  /** The SAP key (`CET`, `EST`…). */
  id: string;
  /** The UTC difference of the standard time (`+0100`). */
  utcDifference: string;
  /** The IANA time zone whose rules the SAP time zone follows. */
  iana: string;
  name: string;
}

const zone = (id: string, utcDifference: string, iana: string, name: string): TimeZone => ({ id, utcDifference, iana, name });

export const TIME_ZONES: readonly TimeZone[] = [
  zone("UTC", "+0000", "Etc/UTC", "Coordinated Universal Time"),
  zone("GMTUK", "+0000", "Europe/London", "United Kingdom"),
  zone("CET", "+0100", "Europe/Paris", "Central Europe"),
  zone("EET", "+0200", "Europe/Athens", "Eastern Europe"),
  zone("RUS03", "+0300", "Europe/Moscow", "Moscow"),
  zone("UAE", "+0400", "Asia/Dubai", "United Arab Emirates"),
  zone("INDIA", "+0530", "Asia/Kolkata", "India"),
  zone("CHINA", "+0800", "Asia/Shanghai", "China"),
  zone("SINGAP", "+0800", "Asia/Singapore", "Singapore"),
  zone("JAPAN", "+0900", "Asia/Tokyo", "Japan"),
  zone("AUSNSW", "+1000", "Australia/Sydney", "Australia (New South Wales)"),
  zone("NZTA", "+1200", "Pacific/Auckland", "New Zealand"),
  zone("BRAZIL", "-0300", "America/Sao_Paulo", "Brazil (Sao Paulo)"),
  zone("EST", "-0500", "America/New_York", "Eastern Time (US)"),
  zone("CST", "-0600", "America/Chicago", "Central Time (US)"),
  zone("MST", "-0700", "America/Denver", "Mountain Time (US)"),
  zone("PST", "-0800", "America/Los_Angeles", "Pacific Time (US)"),
  zone("ALAW", "-0900", "America/Anchorage", "Alaska"),
  zone("HAW", "-1000", "Pacific/Honolulu", "Hawaii"),
];

/** The time zone of a SAP key (case ignored). */
export function timeZoneById(id: string): TimeZone | undefined {
  const key = id.trim().toUpperCase();
  return TIME_ZONES.find((z) => z.id === key);
}

/** The offset of an IANA time zone at a moment, in minutes; undefined for an unknown name. */
function offsetAt(iana: string, at: Date): number | undefined {
  try {
    const part = new Intl.DateTimeFormat("en-US", { timeZone: iana, timeZoneName: "longOffset" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "";
    const match = /GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?$/.exec(part);
    if (match === null) {
      return undefined;
    }
    const minutes = Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0);
    return match[1] === "-" ? -minutes : minutes;
  } catch {
    return undefined;
  }
}

/**
 * The SAP key of a time zone given as a SAP key (`CET`) or an IANA name (`Europe/Paris`, the
 * `zoneinfo` claim of OpenID Connect). An IANA time zone of the table gives its key; another one
 * the first time zone of the table with the same offsets in January and in July of the year of
 * `at` (`Europe/Berlin` → `CET`). Undefined when nothing matches.
 */
export function sapTimeZone(value: string, at: Date = new Date()): string | undefined {
  const text = value.trim();
  if (text === "") {
    return undefined;
  }
  const byId = timeZoneById(text);
  if (byId !== undefined) {
    return byId.id;
  }
  if (/^(etc\/)?(utc|gmt|uct|zulu|universal)$/i.test(text)) {
    return "UTC";
  }
  const byIana = TIME_ZONES.find((z) => z.iana.toLowerCase() === text.toLowerCase());
  if (byIana !== undefined) {
    return byIana.id;
  }
  const year = at.getUTCFullYear();
  const january = new Date(Date.UTC(year, 0, 15, 12));
  const july = new Date(Date.UTC(year, 6, 15, 12));
  const winter = offsetAt(text, january);
  const summer = offsetAt(text, july);
  if (winter === undefined || summer === undefined) {
    return undefined;
  }
  return TIME_ZONES.find((z) => offsetAt(z.iana, january) === winter && offsetAt(z.iana, july) === summer)?.id;
}

/** The IANA time zone of a SAP key of the table; undefined for another key. */
export function ianaTimeZone(id: string): string | undefined {
  return timeZoneById(id)?.iana;
}
