/**
 * Business catalogs (decision D139), as in the identity and access management of the ABAP
 * environment: an IAM app gives access to services with the authorizations they need, a business
 * catalog bundles IAM apps, a business role (a role of the identity provider) gets business
 * catalogs. A user may call a service an IAM app lists only through a catalog of one of its roles,
 * and sees the tiles of its catalogs; the administration apps (D138) have one catalog each.
 */

import type { AdminArea } from "./launchpad.js";
import type { AuthorizationsModel, BusinessCatalogModel, IamAppModel, RoleAuthorizationModel, RoleModel } from "./model.js";

/** D139: the business catalog of each administration app (D138), given to the business roles. */
export const ADMIN_CATALOGS: Record<AdminArea, { name: string; description: string }> = {
  jobs: { name: "RAPT_BC_APPLICATION_JOBS", description: "Application Jobs: schedule, monitor, cancel and restart jobs" },
  logs: { name: "RAPT_BC_APPLICATION_LOGS", description: "Application Logs: display the logs and their messages" },
  mails: { name: "RAPT_BC_SENT_EMAILS", description: "Sent E-Mails: display and send again" },
  notifications: { name: "RAPT_BC_NOTIFICATIONS", description: "Notifications: notification types and notifications of every user" },
  events: { name: "RAPT_BC_BUSINESS_EVENTS", description: "Business Events: the events raised and their delivery" },
};

/** D142: the catalog of the administration of the users of the built-in identity provider. */
export const BUSINESS_USERS_CATALOG = { name: "RAPT_BC_BUSINESS_USERS", description: "Maintain Business Users: the users of the built-in identity provider, their roles and passwords" };

/** D168: the catalog of the app *Custom Business Configurations*. */
export const BUSINESS_CONFIGURATIONS_CATALOG = { name: "RAPT_BC_BUSINESS_CONFIGURATIONS", description: "Custom Business Configurations: the business configurations of the applications" };

/** The names of the catalogs of the administration apps (D138, D142, D168). */
export const ADMIN_CATALOG_NAMES: readonly string[] = [...Object.values(ADMIN_CATALOGS).map((c) => c.name), BUSINESS_USERS_CATALOG.name, BUSINESS_CONFIGURATIONS_CATALOG.name];

/**
 * The roles with the authorizations of the IAM apps of their catalogs added to their own (an
 * authorization given twice is kept once).
 */
export function withCatalogAuthorizations(roles: RoleModel[], apps: IamAppModel[] = [], catalogs: BusinessCatalogModel[] = []): RoleModel[] {
  const byApp = new Map(apps.map((a) => [a.name.toUpperCase(), a]));
  const byCatalog = new Map(catalogs.map((c) => [c.name.toUpperCase(), c]));
  return roles.map((role) => {
    if (role.catalogs === undefined || role.catalogs.length === 0) {
      return role;
    }
    const authorizations: RoleAuthorizationModel[] = [...role.authorizations];
    const seen = new Set(authorizations.map((a) => JSON.stringify(a)));
    for (const catalog of role.catalogs) {
      for (const app of byCatalog.get(catalog.toUpperCase())?.apps ?? []) {
        for (const authorization of byApp.get(app.toUpperCase())?.authorizations ?? []) {
          const key = JSON.stringify(authorization);
          if (!seen.has(key)) {
            seen.add(key);
            authorizations.push(authorization);
          }
        }
      }
    }
    return { ...role, authorizations };
  });
}

/** Whether the roles of a user grant every catalog: the development user with every role (`*`). */
const everything = (roles: readonly string[]): boolean => roles.includes("*");

const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/**
 * The business catalogs of a user, from the catalogs of its roles (`catalogsByRole`, role name →
 * catalogs); the role of the administrators has every administration catalog.
 */
export function userCatalogs(roles: readonly string[], catalogsByRole: Record<string, string[]> | undefined, adminRole: string): string[] {
  const result = new Set<string>();
  for (const [role, catalogs] of Object.entries(catalogsByRole ?? {})) {
    if (roles.some((r) => sameName(r, role))) {
      catalogs.forEach((c) => result.add(c.toUpperCase()));
    }
  }
  if (roles.some((r) => sameName(r, adminRole))) {
    ADMIN_CATALOG_NAMES.forEach((c) => result.add(c));
  }
  return [...result];
}

/** The catalogs of each role of the authorizations that has catalogs (for the launchpad). */
export function catalogsByRole(authorizations: Pick<AuthorizationsModel, "roles"> | undefined): Record<string, string[]> {
  return Object.fromEntries((authorizations?.roles ?? []).filter((r) => (r.catalogs ?? []).length > 0).map((r) => [r.name, (r.catalogs ?? []).map((c) => c.toUpperCase())]));
}

/** The areas of the administration apps a user administers, among those of an application. */
export function administeredAreas(areas: readonly AdminArea[], roles: readonly string[], catalogsByRoleOfApp: Record<string, string[]> | undefined, adminRole: string): AdminArea[] {
  if (everything(roles)) {
    return [...areas];
  }
  const catalogs = userCatalogs(roles, catalogsByRoleOfApp, adminRole);
  return areas.filter((area) => catalogs.includes(ADMIN_CATALOGS[area].name));
}

/**
 * The catalogs giving access to a service (its binding or definition): those with an IAM app that
 * lists it; undefined when no IAM app lists it (then every user may call it, D34).
 */
export function serviceCatalogs(authorizations: Pick<AuthorizationsModel, "apps" | "catalogs"> | undefined, names: readonly string[]): string[] | undefined {
  const wanted = names.filter((n) => n !== "").map((n) => n.toUpperCase());
  const apps = (authorizations?.apps ?? []).filter((a) => a.services.some((s) => wanted.includes(s.toUpperCase()))).map((a) => a.name.toUpperCase());
  if (apps.length === 0) {
    return undefined;
  }
  return (authorizations?.catalogs ?? []).filter((c) => c.apps.some((a) => apps.includes(a.toUpperCase()))).map((c) => c.name.toUpperCase());
}
