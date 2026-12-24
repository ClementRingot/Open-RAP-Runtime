/**
 * The launchpad of applications (decision D37): the configuration `rapt launchpad` resolves from
 * a `launchpad.json` and the generated applications, read by the launchpad server of the runtime.
 * As the SAP Fiori launchpad: tiles in groups, shown to the users whose roles are assigned to
 * them (the business catalogs), navigation by intent (semantic object and action), dynamic tiles
 * whose number is an OData `$count`, KPI tiles whose number is an aggregate of a measure (D147).
 */

/** An application behind the launchpad: its UI at `/apps/<id>/`, its services at their paths. */
export interface LaunchpadApp {
  id: string;
  title: string;
  /** Where the launchpad server reaches the application (internal URL); `APP_<ID>_URL` overrides it. */
  url: string;
  /** The service roots of the application (`/sap/opu/odata4/…/`), forwarded to it unchanged. */
  servicePaths: string[];
  /**
   * D212: the HTTP services of the application, forwarded to it unchanged. The application signs
   * their callers in (a technical user, a public service); `maxBodyKB`: of a public one.
   */
  httpServices?: Array<{ path: string; maxBodyKB?: number }>;
  /** D137: the application has launchpad notifications (`<service path>$notifications`). */
  notifications?: boolean;
  /** D138: what the administration apps of the launchpad manage in the application (`<service path>$admin/<area>`). */
  admin?: AdminArea[];
  /** D139: the business catalogs of the roles of the application (role → catalogs), for the tiles and the administration. */
  catalogs?: Record<string, string[]>;
  /** D168: the business configurations of the application, listed by *Custom Business Configurations*. */
  configurations?: LaunchpadConfiguration[];
}

/** D168: a business configuration maintenance object (SMBC) of an application, in the launchpad. */
export interface LaunchpadConfiguration {
  name: string;
  title: string;
  description?: string;
  group?: string;
  /** The route of the generated UI of the application that opens it: `StatusAll`, `StatusAll(SingletonID=1,IsActiveEntity=true)`. */
  route: string;
  /** The catalogs giving access to its service (D139); absent: every user. */
  catalogs?: string[];
}

/**
 * D138: an area of the administration apps of the launchpad, as the apps of SAP: *Application
 * Jobs*, *Display Application Logs*, the sent e-mails, the launchpad notifications and the business
 * events of the applications.
 */
export type AdminArea = "jobs" | "logs" | "mails" | "notifications" | "events";

/** D138: the role of the administrators of the launchpad and of the applications (`ADMIN_ROLE`). */
export const DEFAULT_ADMIN_ROLE = "rapt_admin";

/** D138: the areas of an application, by the services of the framework its code uses. */
export function adminAreas(services: { jobs?: boolean; applicationLog?: boolean; mail?: boolean; notifications?: boolean; events?: boolean } | undefined): AdminArea[] {
  const areas: AdminArea[] = [];
  if (services?.jobs === true) areas.push("jobs");
  if (services?.applicationLog === true) areas.push("logs");
  if (services?.mail === true) areas.push("mails");
  if (services?.notifications === true) areas.push("notifications");
  if (services?.events === true) areas.push("events");
  return areas;
}

/** D138: whether roles make an administrator (`*`: the development user with every role). */
export function isAdministrator(roles: readonly string[], adminRole: string = DEFAULT_ADMIN_ROLE): boolean {
  return roles.includes("*") || roles.includes(adminRole);
}

export interface LaunchpadTile {
  id: string;
  title: string;
  subtitle?: string;
  /** Footer of the tile. */
  info?: string;
  /** An icon of the OpenUI5 icon font (`sap-icon://flight`) or an image URL. */
  icon?: string;
  /** Semantic object and action (`Travel-manage`): `/#Travel-manage`, `/go/Travel-manage`. */
  intent?: string;
  /** The application of the tile, when it is one behind the launchpad. */
  app?: string;
  /** Where the tile navigates: a path of the launchpad (`/apps/travel/ui/index.html`) or an external URL. */
  target: string;
  /** An external URL, opened in a new window. */
  external: boolean;
  /** Path of the launchpad answering the number of the tile (the `$count` of an entity set of an application). */
  count?: string;
  /** D147: a KPI tile: the number is an aggregate of a measure, with its unit and criticality. */
  kpi?: LaunchpadKpi;
  /** D98: seconds between two reads of the count or the KPI (at least 10); none: on load and when the launchpad is shown again. */
  refresh?: number;
  /** Roles of the identity provider the tile is assigned to; none (and no catalog): every user. */
  roles: string[];
  /** D139: business catalogs the tile is assigned to, as in the SAP Fiori launchpad: a user with one of them sees it. */
  catalogs?: string[];
}

/** D147: the aggregations of a KPI tile, as those of the Overview Page cards (D53). */
export const KPI_AGGREGATIONS = ["sum", "min", "max", "average", "count"] as const;
export type KpiAggregation = (typeof KPI_AGGREGATIONS)[number];

/**
 * D147: the criticality of a KPI, as `criticalityCalculation` of `@UI.dataPoint` in SAP Fiori:
 * `maximize` (the higher, the better: under the deviation range low value negative, under the
 * tolerance range low value critical, else positive), `minimize` (the mirror image with the high
 * values) and `target` (both).
 */
export interface KpiCriticality {
  improvementDirection: "maximize" | "minimize" | "target";
  toleranceRangeLowValue?: number;
  deviationRangeLowValue?: number;
  toleranceRangeHighValue?: number;
  deviationRangeHighValue?: number;
}

/** D147: a KPI tile of the launchpad. */
export interface LaunchpadKpi {
  /**
   * Path of the launchpad answering the value, read with the access controls of the user: the
   * `$count` of the entity set, or `?$apply=aggregate(<measure> with <aggregation> as Value)`.
   */
  path: string;
  aggregation: KpiAggregation;
  /** Shown beside the number (a currency, a unit, `%`). */
  unit?: string;
  /** Fraction digits of the number (default: 0 for a count, else at most 1 in the short form). */
  decimals?: number;
  criticality?: KpiCriticality;
}

/** D147: the state of a KPI value: positive, critical or negative (`Good`, `Critical`, `Error` of OpenUI5). */
export function kpiState(value: number, criticality: KpiCriticality): "Good" | "Critical" | "Error" {
  const low = (): "Good" | "Critical" | "Error" => {
    const deviation = criticality.deviationRangeLowValue;
    const tolerance = criticality.toleranceRangeLowValue ?? deviation;
    if (deviation !== undefined && value < deviation) return "Error";
    if (tolerance !== undefined && value < tolerance) return "Critical";
    return "Good";
  };
  const high = (): "Good" | "Critical" | "Error" => {
    const deviation = criticality.deviationRangeHighValue;
    const tolerance = criticality.toleranceRangeHighValue ?? deviation;
    if (deviation !== undefined && value > deviation) return "Error";
    if (tolerance !== undefined && value > tolerance) return "Critical";
    return "Good";
  };
  if (criticality.improvementDirection === "maximize") return low();
  if (criticality.improvementDirection === "minimize") return high();
  const states = [low(), high()];
  return states.includes("Error") ? "Error" : states.includes("Critical") ? "Critical" : "Good";
}

export interface LaunchpadGroup {
  title: string;
  tiles: LaunchpadTile[];
}

/** A page of a space: sections of tiles (D48). */
export interface LaunchpadPage {
  id: string;
  title: string;
  sections: LaunchpadGroup[];
}

/**
 * A space (D48), as in the SAP Fiori launchpad: a tab of the shell with its pages, assigned to
 * roles (none: every user). A launchpad.json with groups only has one space of one page.
 */
export interface LaunchpadSpace {
  id: string;
  title: string;
  roles: string[];
  pages: LaunchpadPage[];
}

export interface LaunchpadModel {
  title: string;
  /** D178: the page of help of the launchpad (`help` of launchpad.json): the help button of the shell bars. */
  help?: string;
  apps: LaunchpadApp[];
  /** Every section of every page (the groups of a launchpad.json without spaces). */
  groups: LaunchpadGroup[];
  /** The spaces and pages (D48); absent: one space with the groups. */
  spaces?: LaunchpadSpace[];
  /** Claims kept in the sessions: those the authorizations of the applications read (`{claim:x}`). */
  claims: string[];
  /** The roles of the applications (rapt/authorizations.json) and of the tiles. */
  roles: Array<{ name: string; description?: string }>;
}

/**
 * Whether a user with these roles (and business catalogs, D139) sees the tile (`*`: the
 * development user with every role): a tile without roles nor catalogs is for every user.
 */
export function tileVisible(tile: Pick<LaunchpadTile, "roles"> & { catalogs?: string[] }, roles: string[], catalogs: readonly string[] = []): boolean {
  const tileCatalogs = tile.catalogs ?? [];
  return (
    (tile.roles.length === 0 && tileCatalogs.length === 0) ||
    roles.includes("*") ||
    tile.roles.some((r) => roles.includes(r)) ||
    tileCatalogs.some((c) => catalogs.includes(c.toUpperCase()))
  );
}

/** The environment variable giving the internal URL of an application: `APP_<ID>_URL`. */
export function appUrlVariable(id: string): string {
  return `APP_${id.toUpperCase().replace(/[^A-Z0-9]/g, "_")}_URL`;
}

/** Paths of the launchpad itself: a service path of an application may not start with them. */
export const LAUNCHPAD_RESERVED_PATHS = ["/ui", "/resources", "/apps", "/auth", "/launchpad", "/go", "/health"];
