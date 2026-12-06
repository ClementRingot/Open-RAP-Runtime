/**
 * The development launchpad of `rapt dev` (decision D49): at `/`, a launchpad with the application
 * and the development tools (documentation, $metadata, MCP tools), served by the application
 * itself. Its configuration is `home/launchpad.json` of the development build; `/launchpad/config`
 * gives the application and the documentation app the shell bar of the launchpad.
 */

import path from "node:path";
import type { FastifyInstance } from "fastify";
import type { AdminArea, LaunchpadModel } from "@open-rap/model";
import type { Authenticator } from "../auth/auth.js";
import { registerUiFolder } from "../ui/plugin.js";
import { launchpadView } from "./server.js";

export function registerDevLaunchpad(app: FastifyInstance, options: { dir: string; config: LaunchpadModel; authenticator: Authenticator; notifications?: string; admin?: { title: string; source: string; areas: AdminArea[]; catalogs?: Record<string, string[]> }; adminRole?: string }): void {
  registerUiFolder(app, "home", path.join(options.dir, "home"), options.dir);
  registerUiFolder(app, "docs", path.join(options.dir, "docs"), options.dir);
  app.get("/launchpad/config", async (request, reply) => {
    const user = request.user ?? (await options.authenticator.fromAuthorization(request.headers.authorization).catch(() => undefined));
    if (user === undefined) {
      return reply.status(401).send({ error: "authentication required" });
    }
    // D138: the administration of the application itself
    const config = options.admin === undefined ? options.config : { ...options.config, apps: [{ id: "app", title: options.admin.title, url: "", servicePaths: [options.admin.source.replace(/\$admin$/, "")], admin: options.admin.areas, ...(options.admin.catalogs === undefined ? {} : { catalogs: options.admin.catalogs }) }] };
    const view = launchpadView(config, user, undefined, { adminUi: "/home/admin/index.html", ...(options.adminRole === undefined ? {} : { adminRole: options.adminRole }) });
    // D137: the notifications of the application itself
    return reply.header("Cache-Control", "no-store").send({ ...view, home: "/", logo: "/home/logo.svg", notifications: options.notifications === undefined ? [] : [options.notifications] });
  });
}
