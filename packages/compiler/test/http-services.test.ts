/**
 * HTTP services (D212): the object and its handler class (HTTP001, HTTP002), the access without
 * sign-in of rapt/config.json (HTTP003, HTTP004: enhanced mode only), the classes given to the
 * transpiler, and `rapt generate http`.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { httpServicePath, type Model } from "@open-rap/model";
import { generateObject } from "../src/authoring/generate.js";
import { Diagnostics } from "../src/diagnostics.js";
import { abapSources } from "../src/gen/abap/generate.js";
import { loadProject } from "../src/input/project.js";
import { buildModel } from "../src/ir/builder.js";
import { fixtureVariant } from "./helpers.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const HANDLER = `CLASS zcl_rt_hook DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    INTERFACES if_http_service_extension.
ENDCLASS.

CLASS zcl_rt_hook IMPLEMENTATION.
  METHOD if_http_service_extension~handle_request.
    response->set_text( request->get_text( ) ).
  ENDMETHOD.
ENDCLASS.
`;
const OTHER = `CLASS zcl_rt_other DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
ENDCLASS.

CLASS zcl_rt_other IMPLEMENTATION.
ENDCLASS.
`;
/** An abapGit file whose elements are not those `rapt generate` writes. */
const service = (handler: string): string => `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0" serializer="LCL_OBJECT_HTTP" serializer_version="v1.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
   <SOMETHING>
    <DESCRIPTION>Orders &amp; more</DESCRIPTION>
    <HANDLER>${handler}</HANDLER>
   </SOMETHING>
  </asx:values>
 </asx:abap>
</abapGit>
`;

function build(files: Record<string, string>): { model: Model | undefined; found: string[]; dir: string } {
  const { dir, cleanup } = fixtureVariant({ "zcl_rt_hook.clas.abap": HANDLER, ...files });
  cleanups.push(cleanup);
  const { model, diagnostics } = buildModel(loadProject(dir));
  return { model, found: diagnostics.sorted().filter((d) => d.severity !== "info").map((d) => `${d.severity} ${d.code} ${d.file}:${d.line} ${d.message}`), dir };
}

const config = (http: unknown, mode = "enhanced"): string => JSON.stringify({ mode, http });

describe("the HTTP services of the project (D212)", () => {
  it("have a path, a text and the handler class the file names", () => {
    const { model, found, dir } = build({ "zrt_hook.http.xml": service("ZCL_RT_HOOK") });
    expect(found).toEqual([]);
    expect(model?.httpServices).toEqual([
      { name: "ZRT_HOOK", text: "Orders & more", className: "ZCL_RT_HOOK", path: "/sap/bc/http/sap/zrt_hook", src: { file: "src/zrt_hook.http.xml", line: 7, column: 1 } },
    ]);
    const names = abapSources(loadProject(dir), model as Model, new Diagnostics()).map((s) => s.fileName);
    expect(names).toEqual(expect.arrayContaining(["zcl_rt_hook.clas.abap", "if_http_service_extension.intf.abap", "zrap_cl_http_service.clas.abap"]));
    expect(build({}).model).not.toHaveProperty("httpServices");
    expect(httpServicePath("/ACME/HOOK")).toBe("/sap/bc/http/acme/hook");
  });

  it("without a handler class are an error", () => {
    expect(build({ "zrt_hook.http.xml": "nothing" }).found).toEqual(["error HTTP001 src/zrt_hook.http.xml:1 ZRT_HOOK: not the abapGit file of an HTTP service"]);
    expect(build({ "zrt_hook.http.xml": service("") }).found[0]).toContain("HTTP001 src/zrt_hook.http.xml:1 ZRT_HOOK: the HTTP service names no class of the sources");
    expect(build({ "zrt_hook.http.xml": service("ZCL_RT_NONE") }).found[0]).toContain("HTTP002 src/zrt_hook.http.xml:7 ZRT_HOOK: the handler class ZCL_RT_NONE is not in the sources");
    expect(build({ "zrt_hook.http.xml": service("ZCL_RT_OTHER"), "zcl_rt_other.clas.abap": OTHER }).found[0]).toContain("HTTP002 src/zrt_hook.http.xml:7 ZRT_HOOK: the handler class ZCL_RT_OTHER does not implement IF_HTTP_SERVICE_EXTENSION");
  });
});

describe("the access without sign-in (D212)", () => {
  const files = (http: unknown, mode?: string): Record<string, string> => ({ "zrt_hook.http.xml": service("ZCL_RT_HOOK"), "../rapt/config.json": config(http, mode) });

  it("is a setting of the enhanced mode", () => {
    const access = { services: { zrt_hook: { public: true } } };
    expect(build(files(access)).model?.httpServices?.[0]?.public).toEqual({ user: "ZRT_HOOK", roles: [], requestsPerMinute: 120, maxBodyKB: 1024 });
    expect(build(files({ services: { ZRT_HOOK: { public: false } } }, "standard")).found).toEqual([]);
    const [standard] = build(files(access, "standard")).found;
    expect(standard).toContain("error HTTP004 rapt/config.json");
    expect(standard).toContain('"mode": "enhanced"');
  });

  it("names its user, its roles and its limits", () => {
    const own = build(files({ services: { ZRT_HOOK: { public: { user: "square", roles: ["travel_manager", "nobody"], requestsPerMinute: 30, maxBodyKB: 64 } } } }));
    expect(own.model?.httpServices?.[0]?.public).toEqual({ user: "SQUARE", roles: ["travel_manager", "nobody"], requestsPerMinute: 30, maxBodyKB: 64 });
    expect(own.found).toEqual(["warning HTTP003 rapt/config.json:1 rapt/config.json: http.services.ZRT_HOOK.public.roles: nobody is not a role of rapt/authorizations.json"]);
  });

  it.each([
    [[], "http must be"],
    [{ services: { ZRT_HOOK: true } }, "http.services.ZRT_HOOK must be"],
    [{ services: { ZRT_HOOK: { public: "yes" } } }, "http.services.ZRT_HOOK.public must be"],
    [{ services: { ZRT_HOOK: { public: { user: "too long a name" } } } }, "public.user"],
    [{ services: { ZRT_HOOK: { public: { roles: ["*"] } } } }, "public.roles"],
    [{ services: { ZRT_HOOK: { public: { requestsPerMinute: 0 } } } }, "public.requestsPerMinute"],
    [{ services: { ZRT_HOOK: { public: { maxBodyKB: 1.5 } } } }, "public.maxBodyKB"],
    [{ services: { ZRT_HOOK: { public: { password: "x" } } } }, "public.password is unknown"],
    [{ services: { ZRT_NONE: { public: true } } }, "no HTTP service of that name"],
  ])("refuses %j", (http, message) => {
    expect(build(files(http)).found.filter((f) => f.startsWith("error HTTP003")).join("\n")).toContain(message);
  });
});

describe("rapt generate http (D212)", () => {
  it("writes the service and its handler class, or names a class that exists", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rapt-http-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(path.join(dir, "src"));
    writeFileSync(path.join(dir, "src", "zcl_mine.clas.abap"), HANDLER.replaceAll("zcl_rt_hook", "zcl_mine"));
    const first = generateObject(dir, "http", "ZXX_HOOK", { description: "Payments" });
    expect(first.error).toBeUndefined();
    expect(first.written).toEqual(expect.arrayContaining(["src/zxx_hook.http.xml", "src/zcl_xx_hook.clas.abap", "src/zcl_xx_hook.clas.xml"]));
    expect(readFileSync(path.join(dir, "src", "zxx_hook.http.xml"), "utf8")).toContain("<HANDLER_CLASS>ZCL_XX_HOOK</HANDLER_CLASS>");
    const second = generateObject(dir, "http", "ZXX_MINE", { for: "zcl_mine" });
    expect(second.written.filter((f) => f.endsWith(".clas.abap"))).toEqual([]);
    expect(second.written).toContain("src/zxx_mine.http.xml");
  });
});
