/**
 * `rapt freestyle <src> <name> --set <EntitySet> [--template list|calendar]` (decision D125): the
 * starting point of a freestyle OpenUI5 application written by hand, in `webapps/<name>/` of the
 * project. Written once, then the user's own code: rapt never writes it again (an existing folder
 * is refused). The application reads and changes the business object through its OData V4
 * service only, so its rules (validations, authorizations, locks) stay in the RAP layer; the same
 * folder runs on SAPUI5 next to the service on SAP.
 */

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { buildODataService, type Model, type ODataEntityType, type ODataProperty } from "@open-rap/model";
import { loadProject } from "../input/project.js";
import { buildModel } from "../ir/builder.js";
import { WEBAPPS_FOLDER } from "../ir/webapps.js";

export const FREESTYLE_TEMPLATES = [
  { template: "list", label: "List", description: "a table of the entity set: the simplest start" },
  { template: "calendar", label: "Calendar", description: "the instances on a planning calendar (sap.m.SinglePlanningCalendar), moved by drag and drop" },
] as const;

export type FreestyleTemplate = (typeof FREESTYLE_TEMPLATES)[number]["template"];

export interface FreestyleOptions {
  /** The entity set the application shows (default: the first root entity set). */
  set?: string;
  template?: string;
  /** Title of the application (default: from the name). */
  title?: string;
  /** Calendar: the properties of the start, the end and the title of an appointment. */
  start?: string;
  end?: string;
  text?: string;
  /** The service definition (projects with several). */
  service?: string;
}

export type FreestyleResult =
  | { ok: true; root: string; name: string; dir: string; files: string[]; template: FreestyleTemplate; set: string; title: string; id: string }
  | { ok: false; root: string; error: string };

const NAME = /^[a-z][a-z0-9-]*$/;

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const titleOf = (name: string): string => name.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");

/** The properties a user reads: not the draft, control or message properties. */
function visible(type: ODataEntityType): ODataProperty[] {
  const hidden = new Set(["IsActiveEntity", "HasActiveEntity", "HasDraftEntity", "DraftUUID", "SAP__Messages"]);
  return type.properties.filter((p) => !hidden.has(p.name) && !p.name.startsWith("__") && p.edm.type !== "Edm.Binary");
}

const temporal = (p: ODataProperty): boolean => p.edm.type === "Edm.DateTimeOffset" || p.edm.type === "Edm.Date";

/** Writes the folder of a new freestyle application. */
export function newFreestyleApp(source: string, name: string | undefined, options: FreestyleOptions = {}): FreestyleResult {
  const root = path.resolve(source);
  if (name === undefined || !NAME.test(name)) {
    return { ok: false, root, error: `the name of a freestyle application is made of lower-case letters, digits and "-" (found ${JSON.stringify(name ?? "")})` };
  }
  const template = (options.template ?? "list") as FreestyleTemplate;
  if (!FREESTYLE_TEMPLATES.some((t) => t.template === template)) {
    return { ok: false, root, error: `--template is ${FREESTYLE_TEMPLATES.map((t) => t.template).join(" or ")} (found ${options.template ?? ""})` };
  }
  const dir = path.join(root, WEBAPPS_FOLDER, name);
  if (existsSync(dir)) {
    return { ok: false, root, error: `${path.join(WEBAPPS_FOLDER, name)} already exists: a freestyle application is written once, then it is yours` };
  }
  const { model } = buildModel(loadProject(root), options.service === undefined ? {} : { service: options.service });
  if (model === undefined) {
    return { ok: false, root, error: `${root}: no service to build the application on (rapt check ${source})` };
  }
  const odata = buildODataService(model);
  const roots = model.service.entitySets.filter((s) => s.valueHelp !== true && s.draftAdministrativeData !== true && model.entities.find((e) => e.name === s.entity)?.root === true).map((s) => s.name);
  const set = options.set ?? roots[0];
  const entitySet = odata.entitySets.find((s) => s.name === set);
  const type = odata.entityTypes.find((t) => t.name === entitySet?.entityType);
  if (set === undefined || entitySet === undefined || type === undefined) {
    return { ok: false, root, error: `${set ?? "--set"}: not an entity set of the service (${odata.entitySets.map((s) => s.name).join(", ")})` };
  }
  const draft = type.properties.some((p) => p.name === "IsActiveEntity");
  const properties = visible(type);
  const title = options.title ?? titleOf(name);
  const id = `rapt.freestyle.${name.replace(/-/g, "_")}`;
  let view: string;
  let controller: string;
  if (template === "calendar") {
    const find = (option: string | undefined, label: string, fallback: ODataProperty | undefined): ODataProperty | string => {
      if (option === undefined) return fallback ?? `--${label}: no property of type Edm.DateTimeOffset or Edm.Date in ${set}`;
      const found = type.properties.find((p) => p.name === option);
      return found === undefined ? `--${label}: no property ${option} in ${set}` : found;
    };
    const dates = properties.filter(temporal);
    const start = find(options.start, "start", dates[0]);
    if (typeof start === "string") return { ok: false, root, error: start };
    const end = options.end === undefined ? dates.find((p) => p !== start && p.edm.type === start.edm.type) : find(options.end, "end", undefined);
    if (typeof end === "string") return { ok: false, root, error: end };
    for (const p of [start, ...(end === undefined ? [] : [end])]) {
      if (!temporal(p)) return { ok: false, root, error: `${p.name} is ${p.edm.type}: the start and the end of an appointment are Edm.DateTimeOffset or Edm.Date` };
    }
    const strings = properties.filter((p) => p.edm.type === "Edm.String" && !p.key);
    const text = options.text === undefined ? (strings.find((p) => /description|name|title|text/i.test(p.name)) ?? strings[0]) : type.properties.find((p) => p.name === options.text);
    if (text === undefined) {
      return { ok: false, root, error: options.text === undefined ? `--text: no string property in ${set} for the title of an appointment` : `--text: no property ${options.text} in ${set}` };
    }
    view = calendarView(id, set, start, end, text, draft);
    controller = calendarController(id, start, end);
  } else {
    view = listView(id, set, properties.slice(0, 6), draft);
    controller = listController(id);
  }
  const files: Array<[string, string]> = [
    ["manifest.json", manifest(id, model, template)],
    ["Component.js", component(id)],
    ["index.html", indexHtml(id, title)],
    ["view/Main.view.xml", view],
    ["controller/Main.controller.js", controller],
    ["i18n/i18n.properties", i18n(title, set, false)],
    ["i18n/i18n_fr.properties", i18n(title, set, true)],
  ];
  for (const [file, content] of files) {
    const target = path.join(dir, ...file.split("/"));
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return { ok: true, root, name, dir, files: files.map(([f]) => `${WEBAPPS_FOLDER}/${name}/${f}`), template, set, title, id };
}

function manifest(id: string, model: Model, template: FreestyleTemplate): string {
  return `${JSON.stringify(
    {
      _version: "1.65.0",
      "sap.app": {
        id,
        type: "application",
        title: "{{appTitle}}",
        description: "{{appDescription}}",
        i18n: { bundleUrl: "i18n/i18n.properties", supportedLocales: ["", "fr"], fallbackLocale: "" },
        applicationVersion: { version: "1.0.0" },
        dataSources: { mainService: { uri: model.service.path, type: "OData", settings: { odataVersion: "4.0" } } },
      },
      "sap.ui": { technology: "UI5", deviceTypes: { desktop: true, tablet: true, phone: true } },
      "sap.ui5": {
        rootView: { viewName: `${id}.view.Main`, type: "XML", id: "main" },
        dependencies: { minUI5Version: "1.136.0", libs: { "sap.m": {}, ...(template === "calendar" ? { "sap.ui.unified": {} } : {}) } },
        contentDensities: { compact: true, cozy: true },
        models: {
          i18n: { type: "sap.ui.model.resource.ResourceModel", settings: { bundleName: `${id}.i18n.i18n`, supportedLocales: ["", "fr"], fallbackLocale: "" } },
          "": { dataSource: "mainService", preload: true, settings: { autoExpandSelect: true, earlyRequests: true, operationMode: "Server" } },
        },
      },
    },
    null,
    2,
  )}\n`;
}

function component(id: string): string {
  return `sap.ui.define([
  "sap/ui/core/UIComponent",
  "sap/ui/model/json/JSONModel"
], function (UIComponent, JSONModel) {
  "use strict";

  return UIComponent.extend("${id}.Component", {
    metadata: { manifest: "json", interfaces: ["sap.ui.core.IAsyncContentCreation"] },

    init: function () {
      UIComponent.prototype.init.apply(this, arguments);
      var oApp = new JSONModel({ home: "" });
      this.setModel(oApp, "app");
      // behind the launchpad of Open RAP Runtime (or a launchpad of SAP): the way back home
      fetch("/launchpad/config", { credentials: "same-origin", headers: { accept: "application/json" } })
        .then(function (oResponse) { return oResponse.ok ? oResponse.json() : undefined; })
        .then(function (oLaunchpad) { if (oLaunchpad && oLaunchpad.home) { oApp.setProperty("/home", oLaunchpad.home); } })
        .catch(function () { /* standalone */ });
    }
  });
});
`;
}

function indexHtml(id: string, title: string): string {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(title)}</title>
  <!-- served at /ui/webapps/<name>/ of the application: the OpenUI5 resources are at /resources/ -->
  <script id="sap-ui-bootstrap" src="../../../resources/sap-ui-core.js"
    data-sap-ui-theme="sap_horizon"
    data-sap-ui-async="true"
    data-sap-ui-compat-version="edge"
    data-sap-ui-resource-roots='{"${id}": "./"}'
    data-sap-ui-on-init="module:sap/ui/core/ComponentSupport"></script>
  <style>html, body { height: 100%; margin: 0; }</style>
</head>
<body class="sapUiBody" id="content">
  <div data-sap-ui-component data-name="${id}" data-id="container" data-height="100%" data-settings='{"id": "${id.replace(/\./g, "_")}"}' style="height: 100%"></div>
</body>
</html>
`;
}

/** The instances of a draft business object: the active ones and the new drafts of the user. */
const draftFilter = (draft: boolean): string => (draft ? `, $filter: 'IsActiveEntity eq true or HasActiveEntity eq false'` : "");

function listView(id: string, set: string, properties: ODataProperty[], draft: boolean): string {
  const columns = properties.map((p) => `<Column><Text text="${esc(p.name)}"/></Column>`).join("\n          ");
  const cells = properties.map((p) => `<Text text="{${esc(p.name)}}"/>`).join("\n              ");
  return `<mvc:View controllerName="${id}.controller.Main" xmlns:mvc="sap.ui.core.mvc" xmlns="sap.m" displayBlock="true" height="100%">
  <Page id="page" title="{i18n>appTitle}" showNavButton="{= !!\${app>/home} }" navButtonPress=".onHome">
    <headerContent>
      <Button id="refresh" icon="sap-icon://refresh" tooltip="{i18n>refresh}" press=".onRefresh"/>
    </headerContent>
    <content>
      <Table id="table" growing="true" growingThreshold="25" items="{path: '/${esc(set)}', parameters: {$count: true${esc(draftFilter(draft))}}}">
        <headerToolbar><OverflowToolbar><Title id="tableTitle" text="{i18n>items}" level="H2"/></OverflowToolbar></headerToolbar>
        <columns>
          ${columns}
        </columns>
        <items>
          <ColumnListItem>
            <cells>
              ${cells}
            </cells>
          </ColumnListItem>
        </items>
      </Table>
    </content>
  </Page>
</mvc:View>
`;
}

function listController(id: string): string {
  return `sap.ui.define([
  "sap/ui/core/mvc/Controller"
], function (Controller) {
  "use strict";

  return Controller.extend("${id}.controller.Main", {
    onRefresh: function () {
      this.byId("table").getBinding("items").refresh();
    },

    onHome: function () {
      window.location.assign(this.getView().getModel("app").getProperty("/home"));
    }
  });
});
`;
}

function calendarView(id: string, set: string, start: ODataProperty, end: ODataProperty | undefined, text: ODataProperty, draft: boolean): string {
  const date = (p: ODataProperty): string => esc(`{path: '${p.name}', targetType: 'any', formatter: '.toDate'}`);
  return `<mvc:View controllerName="${id}.controller.Main" xmlns:mvc="sap.ui.core.mvc" xmlns="sap.m" xmlns:unified="sap.ui.unified" displayBlock="true" height="100%">
  <Page id="page" title="{i18n>appTitle}" showNavButton="{= !!\${app>/home} }" navButtonPress=".onHome" enableScrolling="false">
    <headerContent>
      <Button id="refresh" icon="sap-icon://refresh" tooltip="{i18n>refresh}" press=".onRefresh"/>
    </headerContent>
    <content>
      <SinglePlanningCalendar id="calendar" title="{i18n>calendarTitle}" startHour="7" endHour="21" fullDay="${start.edm.type === "Edm.Date"}"
        enableAppointmentsDragAndDrop="true" enableAppointmentsResize="${end === undefined ? "false" : "true"}"
        appointmentDrop=".onAppointmentDrop" appointmentResize=".onAppointmentResize" appointmentSelect=".onAppointmentSelect"
        appointments="{path: '/${esc(set)}'${draft ? `, parameters: {${esc(draftFilter(draft).slice(2))}}` : ""}}">
        <views>
          <SinglePlanningCalendarDayView id="dayView" key="Day" title="{i18n>day}"/>
          <SinglePlanningCalendarWorkWeekView id="workWeekView" key="WorkWeek" title="{i18n>workWeek}"/>
          <SinglePlanningCalendarWeekView id="weekView" key="Week" title="{i18n>week}"/>
          <SinglePlanningCalendarMonthView id="monthView" key="Month" title="{i18n>month}"/>
        </views>
        <appointments>
          <unified:CalendarAppointment title="{${esc(text.name)}}" startDate="${date(start)}" endDate="${end === undefined ? date(start) : date(end)}" type="Type01"/>
        </appointments>
      </SinglePlanningCalendar>
    </content>
  </Page>
</mvc:View>
`;
}

function calendarController(id: string, start: ODataProperty, end: ODataProperty | undefined): string {
  const dateOnly = start.edm.type === "Edm.Date";
  return `sap.ui.define([
  "sap/ui/core/mvc/Controller",
  "sap/m/MessageToast",
  "sap/m/MessageBox"
], function (Controller, MessageToast, MessageBox) {
  "use strict";

  /** The properties of the start and the end of an appointment (written by rapt freestyle). */
  var START = "${start.name}";
  var END = ${end === undefined ? "undefined" : `"${end.name}"`};
  /** Edm.Date ("2026-12-05") or Edm.DateTimeOffset ("2026-12-05T09:00:00Z"). */
  var DATE_ONLY = ${dateOnly};

  function pad(n) {
    return (n < 10 ? "0" : "") + n;
  }

  return Controller.extend("${id}.controller.Main", {
    onInit: function () {
      // dates: a month at a glance; date and time: the working week
      var oCalendar = this.byId("calendar");
      oCalendar.setSelectedView(this.byId(DATE_ONLY ? "monthView" : "workWeekView"));
    },

    /** The OData value as a JavaScript date, for the calendar. */
    toDate: function (sValue) {
      if (!sValue) {
        return null;
      }
      if (DATE_ONLY) {
        var a = String(sValue).split("-");
        return new Date(Number(a[0]), Number(a[1]) - 1, Number(a[2]));
      }
      return new Date(sValue);
    },

    /** A JavaScript date as the OData value. */
    toValue: function (oDate) {
      if (DATE_ONLY) {
        return oDate.getFullYear() + "-" + pad(oDate.getMonth() + 1) + "-" + pad(oDate.getDate());
      }
      return oDate.toISOString();
    },

    /**
     * Moves an appointment: the start and the end are changed on the business object (PATCH);
     * its validations decide, and an error puts the appointment back.
     */
    _move: function (oAppointment, oStart, oEnd) {
      var oContext = oAppointment.getBindingContext();
      var aChanges = [oContext.setProperty(START, this.toValue(oStart))];
      if (END) {
        aChanges.push(oContext.setProperty(END, this.toValue(oEnd)));
      }
      var oBundle = this.getView().getModel("i18n").getResourceBundle();
      Promise.all(aChanges).then(function () {
        MessageToast.show(oBundle.getText("moved"));
      }, function (oError) {
        oContext.getModel().resetChanges();
        oContext.refresh();
        MessageBox.error(oError && oError.message ? oError.message : oBundle.getText("notMoved"));
      });
    },

    onAppointmentDrop: function (oEvent) {
      this._move(oEvent.getParameter("appointment"), oEvent.getParameter("startDate"), oEvent.getParameter("endDate"));
    },

    onAppointmentResize: function (oEvent) {
      this._move(oEvent.getParameter("appointment"), oEvent.getParameter("startDate"), oEvent.getParameter("endDate"));
    },

    onAppointmentSelect: function (oEvent) {
      var oAppointment = oEvent.getParameter("appointment");
      if (oAppointment) {
        MessageToast.show(oAppointment.getTitle());
      }
    },

    onRefresh: function () {
      this.byId("calendar").getBinding("appointments").refresh();
    },

    onHome: function () {
      window.location.assign(this.getView().getModel("app").getProperty("/home"));
    }
  });
});
`;
}

function i18n(title: string, set: string, french: boolean): string {
  const texts = french
    ? { appDescription: `Application freestyle sur ${set}`, refresh: "Actualiser", items: set, calendarTitle: set, day: "Jour", workWeek: "Semaine de travail", week: "Semaine", month: "Mois", moved: "Rendez-vous déplacé", notMoved: "Le rendez-vous n'a pas pu être déplacé" }
    : { appDescription: `Freestyle application on ${set}`, refresh: "Refresh", items: set, calendarTitle: set, day: "Day", workWeek: "Work Week", week: "Week", month: "Month", moved: "Appointment moved", notMoved: "The appointment could not be moved" };
  // .properties files are ISO 8859-1 in Java; UI5 reads them as UTF-8 only when they say nothing else: escape
  const escape = (s: string): string => s.replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return `# Texts of the application (${french ? "French" : "default"}), written by rapt freestyle
appTitle=${escape(title)}
${Object.entries(texts)
  .map(([key, value]) => `${key}=${escape(value)}`)
  .join("\n")}
`;
}
