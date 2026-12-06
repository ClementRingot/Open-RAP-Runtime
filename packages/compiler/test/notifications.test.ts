/**
 * Launchpad notifications (D137): the notification providers (classes implementing
 * /IWNGW/IF_NOTIF_PROVIDER, registered in rapt/notification-providers.json or under their own
 * name), their diagnostics (NTF001, NTF002), the table of the notifications and the clean-room
 * /iwngw/ objects in the transpiled sources.
 */

import { afterEach, describe, expect, it } from "vitest";
import { Diagnostics } from "../src/diagnostics.js";
import { abapSources } from "../src/gen/abap/generate.js";
import { generateSql } from "../src/gen/sql.js";
import { generateUi } from "../src/gen/ui/index.js";
import { loadProject } from "../src/input/project.js";
import { buildModel } from "../src/ir/builder.js";
import { fixtureVariant } from "./helpers.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const provider = (name: string): string => `CLASS ${name} DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    INTERFACES /iwngw/if_notif_provider.
ENDCLASS.

CLASS ${name} IMPLEMENTATION.
  METHOD /iwngw/if_notif_provider~get_notification_type.
    CLEAR et_notification_action.
  ENDMETHOD.
  METHOD /iwngw/if_notif_provider~get_notification_type_text.
    es_type_text-template_sensitive = |Travel \\{travel_id\\} ({ iv_language })|.
  ENDMETHOD.
  METHOD /iwngw/if_notif_provider~get_notification_parameters.
    CLEAR et_parameter.
  ENDMETHOD.
  METHOD /iwngw/if_notif_provider~handle_action.
    es_result-success = abap_true.
  ENDMETHOD.
ENDCLASS.
`;

const OTHER = `CLASS zcl_rt_other DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
ENDCLASS.

CLASS zcl_rt_other IMPLEMENTATION.
ENDCLASS.
`;

function project(changes: Parameters<typeof fixtureVariant>[0]) {
  const variant = fixtureVariant(changes);
  cleanups.push(variant.cleanup);
  const loaded = loadProject(variant.dir);
  return { loaded, ...buildModel(loaded) };
}

const codes = (diagnostics: Diagnostics): string[] => diagnostics.items.filter((i) => i.code.startsWith("NTF")).map((i) => `${i.code} ${i.message}`);

describe("launchpad notifications (D137)", () => {
  it("are created for the providers registered, or under the name of their class", () => {
    const { loaded, model, diagnostics } = project({
      "zcl_rt_notif.clas.abap": provider("zcl_rt_notif"),
      "zcl_rt_notif_two.clas.abap": provider("zcl_rt_notif_two"),
      "../rapt/notification-providers.json": JSON.stringify({ zrt_travel: "zcl_rt_notif" }),
    });
    expect(diagnostics.items.filter((i) => i.severity === "error")).toEqual([]);
    expect(model?.services?.notifications).toBe(true);
    expect(model?.notifications?.providers.map((p) => [p.id, p.className])).toEqual([
      ["ZRT_TRAVEL", "ZCL_RT_NOTIF"],
      ["ZCL_RT_NOTIF_TWO", "ZCL_RT_NOTIF_TWO"],
    ]);
    expect(generateSql(model!).schema).toContain(`CREATE TABLE IF NOT EXISTS "rapt_notification"`);
    // the providers and the clean-room API, with the caller of the providers, in the transpiled sources
    const check = new Diagnostics();
    const sources = abapSources(loaded, model!, check);
    expect(check.items.filter((i) => i.severity === "error")).toEqual([]);
    const files = sources.map((s) => s.fileName);
    expect(files).toEqual(expect.arrayContaining(["zcl_rt_notif.clas.abap", "zcl_rt_notif_two.clas.abap", "#iwngw#if_notif_provider.intf.abap", "#iwngw#cl_notification_api.clas.abap", "#iwngw#cx_notif_provider.clas.abap", "zrap_cl_ntf_provider.clas.abap"]));
    // the bell of the shell bar in the generated UI
    const ui = generateUi(model!);
    expect(ui.find((f) => f.path === "controller/notifications.js")?.content).toMatch(/NotificationListItem/);
    expect(ui.find((f) => f.path === "controller/App.controller.js")?.content).toMatch(/notifications\.attach/);
  });

  it("are checked against the registration file and the classes", () => {
    const { diagnostics } = project({
      "zcl_rt_notif.clas.abap": provider("zcl_rt_notif"),
      "zcl_rt_other.clas.abap": OTHER,
      "../rapt/notification-providers.json": JSON.stringify({ ZRT_OTHER: "ZCL_RT_OTHER", ZRT_MISSING: "ZCL_RT_MISSING", ZRT_EMPTY: "", "": "ZCL_RT_NOTIF" }, null, 2),
    });
    expect(codes(diagnostics)).toEqual(
      expect.arrayContaining([
        "NTF002 ZRT_OTHER: the class ZCL_RT_OTHER does not implement /IWNGW/IF_NOTIF_PROVIDER",
        "NTF002 ZRT_MISSING: the class ZCL_RT_MISSING is not in the sources",
        "NTF001 ZRT_EMPTY: a provider ID has 1 to 32 characters and names a class",
      ]),
    );
    const missing = diagnostics.items.find((i) => i.message.includes("ZRT_MISSING"));
    expect(missing?.file).toBe("rapt/notification-providers.json");
    expect(missing?.line).toBe(3);
  });

  it("report a registration file that cannot be read", () => {
    const { diagnostics } = project({
      "zcl_rt_notif.clas.abap": provider("zcl_rt_notif"),
      "../rapt/notification-providers.json": "[",
    });
    expect(codes(diagnostics)).toEqual([expect.stringMatching(/^NTF001 rapt\/notification-providers\.json is not valid JSON/)]);
  });
});
