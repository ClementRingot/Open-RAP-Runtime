/**
 * The communication users (decision D212): technical users who call the HTTP services with HTTP
 * basic authentication, as the communication users of a communication arrangement of ABAP Cloud.
 * They come from the environment:
 *
 * - `COMMUNICATION_USER_<NAME>_PASSWORD`: the password of the user, 20 characters or more;
 * - `COMMUNICATION_USER_<NAME>_ROLES`: its business roles, separated by commas (default: none).
 *
 * `<NAME>` is the name of the user in upper case, other characters than letters and digits as `_`.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import { AuthenticationError } from "./auth.js";
import { technicalUser, type User } from "./user.js";

const VARIABLE = /^COMMUNICATION_USER_([A-Z0-9_]+)_PASSWORD$/;
const MIN_PASSWORD = 20;

const digest = (text: string): Buffer => createHash("sha256").update(text, "utf8").digest();

export class CommunicationUsers {
  private readonly users = new Map<string, { password: Buffer; user: User }>();

  public constructor(env: Record<string, string | undefined> = {}) {
    for (const [variable, password] of Object.entries(env)) {
      const name = VARIABLE.exec(variable)?.[1];
      if (name === undefined || password === undefined || password === "") {
        continue;
      }
      if (password.length < MIN_PASSWORD) {
        throw new Error(`${variable}: the password of a communication user has ${MIN_PASSWORD} characters or more (openssl rand -base64 32)`);
      }
      const roles = (env[`COMMUNICATION_USER_${name}_ROLES`] ?? "").split(",").map((r) => r.trim()).filter((r) => r !== "" && r !== "*");
      this.users.set(name, { password: digest(password), user: technicalUser(name, roles) });
    }
  }

  /** Whether the environment defines a communication user. */
  public get defined(): boolean {
    return this.users.size > 0;
  }

  /** The user of a header `Authorization: Basic …`; undefined for another scheme or without header. */
  public authenticate(header: string | undefined): User | undefined {
    const credentials = header === undefined ? null : /^Basic\s+(\S+)$/i.exec(header);
    if (credentials === null || !this.defined) {
      return undefined;
    }
    const text = Buffer.from(credentials[1] as string, "base64").toString("utf8");
    const colon = text.indexOf(":");
    const entry = this.users.get(text.slice(0, Math.max(0, colon)).toUpperCase().replace(/[^A-Z0-9]/g, "_"));
    // the password is compared for an unknown user too: the answer takes the same time
    const valid = timingSafeEqual(digest(text.slice(colon + 1)), entry?.password ?? digest(""));
    if (entry === undefined || !valid) {
      throw new AuthenticationError("wrong user or password");
    }
    return entry.user;
  }
}
