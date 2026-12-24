/** The authenticated user of a request. */

export interface User {
  /** Identifier from the identity provider (or the development user). */
  id: string;
  /**
   * User name in ABAP form, at most 12 characters (sy-uname, CreatedBy…): unique per identifier
   * once the service has resolved it (auth/abap-users.ts, D114).
   */
  abapName: string;
  name?: string;
  email?: string;
  roles: string[];
  /** Claims of the token the authorizations read (`{claim:agency}` in a role): claim → values. */
  attributes?: Record<string, string[]>;
  /** `communication`: a technical user of an HTTP service (D212). */
  authenticatedBy: "development" | "bearer" | "session" | "communication";
  /** Browser sessions: the session identifier (the CSRF token is bound to it). */
  session?: string;
  /**
   * The time zone of the user, a SAP key (`CET`, D131): the `zoneinfo` claim of the identity
   * provider, else `USER_TIME_ZONE`. Undefined: UTC, the time zone of the system.
   */
  timeZone?: string;
}

/** The time zone of a user (D131): `sy-zonlo`, `$session.user_timezone`; UTC by default. */
export function userTimeZone(user: User | undefined): string {
  return user?.timeZone ?? "UTC";
}

/** The preliminary ABAP name of an identifier, before the service gives it its unique name (D114). */
export function abapUserName(id: string): string {
  return id.toUpperCase().slice(0, 12);
}

/**
 * A technical user of the HTTP services (D212): a communication user, or the user of a public
 * service. Its identifier is never the one of a user of the identity provider, so that nobody
 * gets its ABAP name by choosing the same.
 */
export function technicalUser(name: string, roles: string[]): User {
  return { id: `communication:${name}`, abapName: abapUserName(name), name, roles, authenticatedBy: "communication" };
}

/** The initials of a user for an avatar: first and last words of the name, or its first two letters. */
export function initials(name: string): string {
  const words = name.split(/[\s._@-]+/).filter((w) => w !== "");
  const letters = words.length >= 2 ? `${words[0]?.[0] ?? ""}${words[words.length - 1]?.[0] ?? ""}` : name.slice(0, 2);
  return letters.toUpperCase();
}

/**
 * The user of the development mode (AUTH_MODE=none). Without given roles (`*`) it has every
 * authorization, as a developer has SAP_ALL in a development system.
 */
export function developmentUser(id = "DEVELOPER", roles?: string[], attributes?: Record<string, string[]>, timeZone?: string): User {
  return { id, abapName: abapUserName(id), roles: roles ?? ["*"], authenticatedBy: "development", ...(attributes === undefined ? {} : { attributes }), ...(timeZone === undefined ? {} : { timeZone }) };
}
