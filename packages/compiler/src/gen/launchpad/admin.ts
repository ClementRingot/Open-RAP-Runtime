/**
 * The administration apps of the launchpad (decision D138), plain OpenUI5 (sap.m, sap.f): at
 * `<ui>/admin/index.html#<area>`, one tab per area of the applications of the launchpad, as the
 * apps of SAP: *Application Jobs* (schedule from a template, cancel, restart), *Display
 * Application Logs*, the sent e-mails (show, send again), the launchpad notifications (types and
 * notifications of every user) and the RAP business events. It reads `/launchpad/config` (the
 * applications of an administrator) and `<service path>$admin/<area>` of each application.
 */

import { SHELL_BRAND_STYLE } from "../ui/static.js";
import type { UiText } from "../ui/texts.js";

/** The texts of the administration apps (D127), in the languages of the generated UI. */
/** The tiles of the administration apps in the launchpad. */
export const ADMIN_TILE_TEXTS: Record<string, UiText> = {
  administration: { en: "Administration", fr: "Administration" },
  adminJobs: { en: "Application Jobs", fr: "Jobs d'application" },
  adminJobsSubtitle: { en: "Schedule and monitor", fr: "Planifier et surveiller" },
  adminLogs: { en: "Application Logs", fr: "Journaux d'application" },
  adminLogsSubtitle: { en: "Display the messages", fr: "Afficher les messages" },
  adminMails: { en: "Sent E-Mails", fr: "E-mails envoyés" },
  adminMailsSubtitle: { en: "Show and send again", fr: "Afficher et renvoyer" },
  adminNotifications: { en: "Notifications", fr: "Notifications" },
  adminNotificationsSubtitle: { en: "Types and notifications", fr: "Types et notifications" },
  adminEvents: { en: "Business Events", fr: "Événements métier" },
  adminEventsSubtitle: { en: "Raised by the applications", fr: "Déclenchés par les applications" },
};

export const ADMIN_TEXTS: Record<string, UiText> = {
  ...ADMIN_TILE_TEXTS,
  home: { en: "Home", fr: "Accueil" },
  application: { en: "Application", fr: "Application" },
  refresh: { en: "Refresh", fr: "Actualiser" },
  schedule: { en: "Schedule", fr: "Planifier" },
  scheduleJob: { en: "Schedule a Job", fr: "Planifier un job" },
  cancelJob: { en: "Cancel", fr: "Annuler" },
  restart: { en: "Restart", fr: "Relancer" },
  template: { en: "Template", fr: "Modèle" },
  description: { en: "Description", fr: "Description" },
  status: { en: "Status", fr: "Statut" },
  start: { en: "Start", fr: "Début" },
  startNow: { en: "Empty: now", fr: "Vide : maintenant" },
  recurrence: { en: "Recurrence", fr: "Récurrence" },
  once: { en: "Once", fr: "Une fois" },
  every: { en: "Every", fr: "Tous les" },
  minutes: { en: "Minutes", fr: "Minutes" },
  hours: { en: "Hours", fr: "Heures" },
  days: { en: "Days", fr: "Jours" },
  weeks: { en: "Weeks", fr: "Semaines" },
  months: { en: "Months", fr: "Mois" },
  user: { en: "User", fr: "Utilisateur" },
  error: { en: "Error", fr: "Erreur" },
  object: { en: "Object", fr: "Objet" },
  externalId: { en: "External ID", fr: "ID externe" },
  created: { en: "Created", fr: "Créé le" },
  expiry: { en: "Expiry", fr: "Expiration" },
  messages: { en: "Messages", fr: "Messages" },
  severity: { en: "Severity", fr: "Gravité" },
  message: { en: "Message", fr: "Message" },
  text: { en: "Text", fr: "Texte" },
  sender: { en: "Sender", fr: "Expéditeur" },
  recipients: { en: "Recipients", fr: "Destinataires" },
  subject: { en: "Subject", fr: "Objet" },
  state: { en: "State", fr: "État" },
  sent: { en: "Sent", fr: "Envoyé le" },
  show: { en: "Show", fr: "Afficher" },
  sendAgain: { en: "Send Again", fr: "Renvoyer" },
  notificationTypes: { en: "Notification Types", fr: "Types de notification" },
  type: { en: "Type", fr: "Type" },
  version: { en: "Version", fr: "Version" },
  languages: { en: "Languages", fr: "Langues" },
  actions: { en: "Actions", fr: "Actions" },
  recipient: { en: "Recipient", fr: "Destinataire" },
  priority: { en: "Priority", fr: "Priorité" },
  read: { en: "Read", fr: "Lu" },
  yes: { en: "Yes", fr: "Oui" },
  no: { en: "No", fr: "Non" },
  delete: { en: "Delete", fr: "Supprimer" },
  entity: { en: "Entity", fr: "Entité" },
  event: { en: "Event", fr: "Événement" },
  key: { en: "Key", fr: "Clé" },
  parameters: { en: "Parameters", fr: "Paramètres" },
  delivery: { en: "Delivery", fr: "Distribution" },
  processed: { en: "Processed", fr: "Traité le" },
  close: { en: "Close", fr: "Fermer" },
  noEntries: { en: "No entries", fr: "Aucune entrée" },
  done: { en: "Done", fr: "Effectué" },
  jobScheduled: { en: "Job {0} scheduled", fr: "Job {0} planifié" },
  notAdministrator: { en: "Your roles do not include the administration of the applications.", fr: "Vos rôles n'incluent pas l'administration des applications." },
  noAdministration: { en: "No application of the launchpad has anything to administer.", fr: "Aucune application du launchpad n'a d'élément à administrer." },
};

/** The areas, in the order of the tabs and tiles, with their icons. */
export const ADMIN_AREAS: Array<{ area: string; icon: string }> = [
  { area: "jobs", icon: "sap-icon://history" },
  { area: "logs", icon: "sap-icon://list" },
  { area: "mails", icon: "sap-icon://email" },
  { area: "notifications", icon: "sap-icon://bell" },
  { area: "events", icon: "sap-icon://activity-2" },
];

export const ADMIN_CSS = `.raptAdminRaw textarea { font-family: monospace; font-size: 0.8125rem; }
`;

export const ADMIN_INDEX_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Administration</title>
  <link rel="icon" href="../logo.svg" type="image/svg+xml">
  <script id="sap-ui-bootstrap" src="../../resources/sap-ui-core.js"
    data-sap-ui-theme="sap_horizon"
    data-sap-ui-async="true"
    data-sap-ui-compat-version="edge"
    data-sap-ui-resource-roots='{"rapt.admin": "./"}'
    data-sap-ui-on-init="module:sap/ui/core/ComponentSupport"></script>
  <style>html, body { height: 100%; margin: 0; }
${SHELL_BRAND_STYLE}</style>
</head>
<body class="sapUiBody" id="content">
  <div data-sap-ui-component data-name="rapt.admin" data-id="container" data-height="100%" data-settings='{"id": "admin"}' style="height: 100%"></div>
</body>
</html>
`;

export const ADMIN_MANIFEST = `${JSON.stringify(
  {
    "_version": "2.0.0",
    "sap.app": { id: "rapt.admin", type: "application", title: "Administration", applicationVersion: { version: "1.0.0" } },
    "sap.ui": { technology: "UI5", deviceTypes: { desktop: true, tablet: true, phone: true } },
    "sap.ui5": {
      rootView: { viewName: "rapt.admin.view.Admin", type: "XML", id: "main" },
      dependencies: { minUI5Version: "1.136.0", libs: { "sap.m": {}, "sap.f": {} } },
      contentDensities: { compact: true, cozy: true },
      resources: { css: [{ uri: "css/style.css" }] },
    },
  },
  null,
  2,
)}\n`;

export const ADMIN_COMPONENT = `sap.ui.define([
  "sap/ui/core/UIComponent",
  "sap/ui/model/json/JSONModel",
  "sap/ui/model/resource/ResourceModel",
  "rapt/admin/controller/texts"
], function (UIComponent, JSONModel, ResourceModel, texts) {
  "use strict";

  return UIComponent.extend("rapt.admin.Component", {
    metadata: { manifest: "json", interfaces: ["sap.ui.core.IAsyncContentCreation"] },

    init: function () {
      UIComponent.prototype.init.apply(this, arguments);
      this.setModel(new JSONModel({
        title: "", user: {}, apps: [], areas: [], area: "", multiple: false, busy: false, error: "", info: "",
        jobs: [], templates: [], logs: [], logItems: [], mails: [], mail: "", notifications: [], notificationTypes: [], events: [],
        schedule: { template: "", text: "", startAt: "", periodUnit: "", periodValue: 1 }
      }));
    },

    createContent: function () {
      var that = this;
      var aArguments = arguments;
      return texts.ready.then(function (oBundle) {
        that.setModel(new ResourceModel({ bundle: oBundle, async: true }), "i18n");
        return that.runAsOwner(function () {
          return UIComponent.prototype.createContent.apply(that, aArguments);
        });
      });
    }
  });
});
`;

/** A column of a table: its header and its cell. */
const column = (header: string, cell: string, options: { visible?: string; minScreenWidth?: string } = {}): { header: string; cell: string; visible?: string; minScreenWidth?: string } => ({ header, cell, ...options });

function table(id: string, path: string, title: string, toolbar: string, columns: Array<ReturnType<typeof column>>, item = ""): string {
  const app = column("{i18n>application}", `<Text text="{appTitle}"/>`, { visible: "{/multiple}" });
  const all = [app, ...columns];
  return `<Table id="${id}" items="{path: '${path}', templateShareable: false}" noDataText="{i18n>noEntries}" growing="true" growingThreshold="50" sticky="ColumnHeaders,HeaderToolbar" class="sapUiSmallMarginBottom">
            <headerToolbar>
              <OverflowToolbar>
                <Title text="${title}" level="H2"/>
                <ToolbarSpacer/>
                ${toolbar}
                <Button id="${id}Refresh" icon="sap-icon://refresh" tooltip="{i18n>refresh}" press=".onRefresh"/>
              </OverflowToolbar>
            </headerToolbar>
            <columns>
${all.map((c) => `              <Column${c.visible === undefined ? "" : ` visible="${c.visible}"`}${c.minScreenWidth === undefined ? "" : ` minScreenWidth="${c.minScreenWidth}" demandPopin="true"`}><Text text="${c.header}"/></Column>`).join("\n")}
            </columns>
            <items>
              <ColumnListItem${item}>
                <cells>
${all.map((c) => `                  ${c.cell}`).join("\n")}
                </cells>
              </ColumnListItem>
            </items>
          </Table>`;
}

const date = (property: string): string => `<Text text="{path: '${property}', formatter: '.formatDate'}"/>`;

const JOBS = table(
  "jobsTable",
  "/jobs",
  "{i18n>adminJobs}",
  `<Button id="scheduleButton" text="{i18n>schedule}" type="Emphasized" icon="sap-icon://add" press=".onSchedule" enabled="{= \${/templates}.length > 0 }"/>`,
  [
    column("{i18n>description}", `<ObjectIdentifier title="{text}" text="{jobName} {jobCount}"/>`),
    column("{i18n>template}", `<Text text="{template}"/>`, { minScreenWidth: "Tablet" }),
    column("{i18n>status}", `<ObjectStatus text="{statusText}" state="{path: 'status', formatter: '.jobState'}"/>`),
    column("{i18n>start}", date("startAt"), { minScreenWidth: "Tablet" }),
    column("{i18n>recurrence}", `<Text text="{period}"/>`, { minScreenWidth: "Desktop" }),
    column("{i18n>user}", `<Text text="{user}"/>`, { minScreenWidth: "Desktop" }),
    column("{i18n>error}", `<Text text="{error}" maxLines="2"/>`, { minScreenWidth: "Desktop" }),
    column(
      "",
      `<HBox justifyContent="End"><Button text="{i18n>cancelJob}" visible="{= \${status} === 'S' || \${status} === 'R' }" press=".onCancelJob" type="Transparent"/><Button text="{i18n>restart}" visible="{= \${status} !== 'S' &amp;&amp; \${status} !== 'R' }" press=".onRestartJob" type="Transparent"/></HBox>`,
    ),
  ],
);

const LOGS = table("logsTable", "/logs", "{i18n>adminLogs}", "", [
  column("{i18n>object}", `<ObjectIdentifier title="{object}" text="{subobject}"/>`),
  column("{i18n>externalId}", `<Text text="{externalId}"/>`, { minScreenWidth: "Tablet" }),
  column("{i18n>severity}", `<ObjectStatus text="{severity}" state="{path: 'severity', formatter: '.severityState'}" icon="{path: 'severity', formatter: '.severityIcon'}"/>`),
  column("{i18n>messages}", `<Text text="{items}"/>`),
  column("{i18n>user}", `<Text text="{user}"/>`, { minScreenWidth: "Tablet" }),
  column("{i18n>created}", date("createdAt"), { minScreenWidth: "Tablet" }),
  column("{i18n>expiry}", `<Text text="{expiry}"/>`, { minScreenWidth: "Desktop" }),
], ` type="Navigation" press=".onShowLog"`);

const MAILS = table("mailsTable", "/mails", "{i18n>adminMails}", "", [
  column("{i18n>subject}", `<ObjectIdentifier title="{subject}" text="{sender}"/>`),
  column("{i18n>recipients}", `<Text text="{recipients}" maxLines="2"/>`, { minScreenWidth: "Tablet" }),
  column("{i18n>state}", `<ObjectStatus text="{state}" state="{path: 'state', formatter: '.mailState'}"/>`),
  column("{i18n>created}", date("createdAt"), { minScreenWidth: "Tablet" }),
  column("{i18n>sent}", date("sentAt"), { minScreenWidth: "Desktop" }),
  column("{i18n>error}", `<Text text="{error}" maxLines="2"/>`, { minScreenWidth: "Desktop" }),
  column("", `<HBox justifyContent="End"><Button text="{i18n>show}" press=".onShowMail" type="Transparent"/><Button text="{i18n>sendAgain}" visible="{= \${state} !== 'SENT' }" press=".onResendMail" type="Transparent"/></HBox>`),
]);

const NOTIFICATION_TYPES = table("notificationTypesTable", "/notificationTypes", "{i18n>notificationTypes}", "", [
  column("{i18n>type}", `<Text text="{key}"/>`),
  column("{i18n>version}", `<Text text="{version}"/>`),
  column("{i18n>languages}", `<Text text="{languages}"/>`, { minScreenWidth: "Tablet" }),
  column("{i18n>actions}", `<Text text="{actions}"/>`, { minScreenWidth: "Tablet" }),
  column("", `<HBox justifyContent="End"><Button icon="sap-icon://delete" tooltip="{i18n>delete}" press=".onDeleteNotificationType" type="Transparent"/></HBox>`),
]);

const NOTIFICATIONS = table("notificationsTable", "/notifications", "{i18n>adminNotifications}", "", [
  column("{i18n>type}", `<ObjectIdentifier title="{type}" text="{origin}"/>`),
  column("{i18n>recipient}", `<Text text="{recipient}"/>`),
  column("{i18n>priority}", `<Text text="{priority}"/>`, { minScreenWidth: "Tablet" }),
  column("{i18n>read}", `<Text text="{= \${isRead} ? \${i18n>yes} : \${i18n>no} }"/>`, { minScreenWidth: "Tablet" }),
  column("{i18n>created}", date("createdAt"), { minScreenWidth: "Tablet" }),
  column("", `<HBox justifyContent="End"><Button icon="sap-icon://delete" tooltip="{i18n>delete}" press=".onDeleteNotification" type="Transparent"/></HBox>`),
]);

const EVENTS = table("eventsTable", "/events", "{i18n>adminEvents}", "", [
  column("{i18n>event}", `<ObjectIdentifier title="{event}" text="{entity}"/>`),
  column("{i18n>key}", `<Text text="{path: 'key', formatter: '.formatJson'}" maxLines="2"/>`, { minScreenWidth: "Tablet" }),
  column("{i18n>parameters}", `<Text text="{path: 'payload', formatter: '.formatJson'}" maxLines="2"/>`, { minScreenWidth: "Desktop" }),
  column("{i18n>state}", `<ObjectStatus text="{state}" state="{path: 'state', formatter: '.eventState'}"/>`),
  column("{i18n>delivery}", `<Text text="{delivery}"/>`, { minScreenWidth: "Desktop" }),
  column("{i18n>user}", `<Text text="{user}"/>`, { minScreenWidth: "Desktop" }),
  column("{i18n>created}", date("createdAt"), { minScreenWidth: "Tablet" }),
  column("{i18n>error}", `<Text text="{error}" maxLines="2"/>`, { minScreenWidth: "Desktop" }),
]);

const tab = (area: string, title: string, icon: string, content: string): string => `<IconTabFilter id="tab-${area}" key="${area}" text="${title}" icon="${icon}" visible="{= \${/areas}.indexOf('${area}') >= 0 }">
          ${content}
        </IconTabFilter>`;

export const ADMIN_VIEW = `<mvc:View controllerName="rapt.admin.controller.Admin" xmlns:mvc="sap.ui.core.mvc" xmlns="sap.m" xmlns:f="sap.f" xmlns:core="sap.ui.core" displayBlock="true" height="100%">
  <Page id="page" enableScrolling="true" busy="{/busy}" busyIndicatorDelay="300">
    <customHeader>
      <f:ShellBar id="shellBar" title="{i18n>administration}" secondTitle="{/title}" homeIcon="../logo.svg" homeIconTooltip="{i18n>home}" homeIconPressed=".onHome" showNavButton="true" navButtonPressed=".onHome">
        <f:profile>
          <Avatar id="avatar" initials="{/user/initials}" tooltip="{/user/name}"/>
        </f:profile>
      </f:ShellBar>
    </customHeader>
    <content>
      <MessageStrip id="message" visible="{= \${/error} !== '' }" text="{/error}" type="Error" showIcon="true" showCloseButton="true" close=".onCloseMessage" class="sapUiSmallMargin"/>
      <IconTabBar id="areas" selectedKey="{/area}" select=".onAreaSelect" expandable="false" headerMode="Inline" visible="{= \${/areas}.length > 0 }" stretchContentHeight="false" applyContentPadding="true">
        <items>
        ${tab("jobs", "{i18n>adminJobs}", "sap-icon://history", JOBS)}
        ${tab("logs", "{i18n>adminLogs}", "sap-icon://list", LOGS)}
        ${tab("mails", "{i18n>adminMails}", "sap-icon://email", MAILS)}
        ${tab("notifications", "{i18n>adminNotifications}", "sap-icon://bell", `${NOTIFICATION_TYPES}\n          ${NOTIFICATIONS}`)}
        ${tab("events", "{i18n>adminEvents}", "sap-icon://activity-2", EVENTS)}
        </items>
      </IconTabBar>
    </content>
    <dependents>
      <Dialog id="scheduleDialog" title="{i18n>scheduleJob}" contentWidth="28rem">
        <content>
          <VBox class="sapUiSmallMargin">
            <Label text="{i18n>template}" labelFor="scheduleTemplate" required="true"/>
            <Select id="scheduleTemplate" selectedKey="{/schedule/template}" width="100%" items="{path: '/templates', templateShareable: false}">
              <items><core:ListItem key="{key}" text="{text}" additionalText="{appTitle}"/></items>
            </Select>
            <Label text="{i18n>description}" labelFor="scheduleText"/>
            <Input id="scheduleText" value="{/schedule/text}"/>
            <Label text="{i18n>start}" labelFor="scheduleStart"/>
            <DateTimePicker id="scheduleStart" value="{/schedule/startAt}" valueFormat="yyyy-MM-dd'T'HH:mm:ss" placeholder="{i18n>startNow}"/>
            <Label text="{i18n>recurrence}" labelFor="schedulePeriod"/>
            <HBox alignItems="Center">
              <Select id="schedulePeriod" selectedKey="{/schedule/periodUnit}">
                <items>
                  <core:Item key="" text="{i18n>once}"/>
                  <core:Item key="MI" text="{i18n>minutes}"/>
                  <core:Item key="H" text="{i18n>hours}"/>
                  <core:Item key="D" text="{i18n>days}"/>
                  <core:Item key="W" text="{i18n>weeks}"/>
                  <core:Item key="M" text="{i18n>months}"/>
                </items>
              </Select>
              <StepInput id="scheduleEvery" value="{/schedule/periodValue}" min="1" width="8rem" visible="{= \${/schedule/periodUnit} !== '' }" class="sapUiTinyMarginBegin"/>
            </HBox>
          </VBox>
        </content>
        <beginButton><Button id="scheduleConfirm" text="{i18n>schedule}" type="Emphasized" press=".onScheduleConfirm"/></beginButton>
        <endButton><Button text="{i18n>close}" press=".onCloseDialog"/></endButton>
      </Dialog>
      <Dialog id="logDialog" title="{i18n>messages}" contentWidth="40rem" resizable="true">
        <content>
          <Table id="logItems" items="{path: '/logItems', templateShareable: false}" noDataText="{i18n>noEntries}">
            <columns>
              <Column width="7rem"><Text text="{i18n>severity}"/></Column>
              <Column><Text text="{i18n>text}"/></Column>
              <Column width="8rem" minScreenWidth="Tablet" demandPopin="true"><Text text="{i18n>message}"/></Column>
            </columns>
            <items>
              <ColumnListItem>
                <cells>
                  <ObjectStatus text="{severity}" state="{path: 'severity', formatter: '.severityState'}" icon="{path: 'severity', formatter: '.severityIcon'}"/>
                  <Text text="{text}"/>
                  <Text text="{message}"/>
                </cells>
              </ColumnListItem>
            </items>
          </Table>
        </content>
        <endButton><Button text="{i18n>close}" press=".onCloseDialog"/></endButton>
      </Dialog>
      <Dialog id="mailDialog" title="{i18n>adminMails}" contentWidth="44rem" contentHeight="70%" resizable="true">
        <content>
          <TextArea id="mailRaw" value="{/mail}" editable="false" width="100%" rows="30" class="raptAdminRaw"/>
        </content>
        <endButton><Button text="{i18n>close}" press=".onCloseDialog"/></endButton>
      </Dialog>
    </dependents>
  </Page>
</mvc:View>
`;

export const ADMIN_CONTROLLER = `sap.ui.define([
  "sap/ui/core/mvc/Controller",
  "sap/ui/core/format/DateFormat",
  "sap/m/MessageToast",
  "rapt/admin/controller/texts"
], function (Controller, DateFormat, MessageToast, texts) {
  "use strict";

  var AREAS = ["jobs", "logs", "mails", "notifications", "events"];
  var oDateFormat = DateFormat.getDateTimeInstance({ style: "medium" });

  return Controller.extend("rapt.admin.controller.Admin", {
    onInit: function () {
      var that = this;
      this._mTokens = {};
      fetch("/launchpad/config", { credentials: "same-origin", headers: { accept: "application/json" } })
        .then(function (oResponse) {
          if (!oResponse.ok) {
            throw new Error("The launchpad answered " + oResponse.status);
          }
          return oResponse.json();
        })
        .then(function (oConfig) {
          var oModel = that._model();
          var aApps = (oConfig.admin && oConfig.admin.apps) || [];
          oModel.setProperty("/title", oConfig.title);
          oModel.setProperty("/user", oConfig.user);
          oModel.setProperty("/apps", aApps);
          oModel.setProperty("/multiple", aApps.length > 1);
          var aAreas = AREAS.filter(function (sArea) {
            return aApps.some(function (oApp) { return oApp.areas.indexOf(sArea) >= 0; });
          });
          oModel.setProperty("/areas", aAreas);
          if (!oConfig.admin) {
            oModel.setProperty("/error", texts("notAdministrator"));
            return;
          }
          if (aAreas.length === 0) {
            oModel.setProperty("/error", texts("noAdministration"));
            return;
          }
          var sHash = window.location.hash.replace(/^#\\/?/, "");
          that._select(aAreas.indexOf(sHash) >= 0 ? sHash : aAreas[0]);
          window.addEventListener("hashchange", function () {
            var sArea = window.location.hash.replace(/^#\\/?/, "");
            if (aAreas.indexOf(sArea) >= 0 && sArea !== oModel.getProperty("/area")) {
              that._select(sArea);
            }
          });
        })
        .catch(function (oError) {
          that._model().setProperty("/error", oError.message);
        });
    },

    _model: function () {
      return this.getOwnerComponent().getModel();
    },

    _select: function (sArea) {
      this._model().setProperty("/area", sArea);
      if (window.location.hash.replace(/^#\\/?/, "") !== sArea) {
        window.history.replaceState(null, "", "#" + sArea);
      }
      this._load(sArea);
    },

    onAreaSelect: function (oEvent) {
      this._select(oEvent.getParameter("key"));
    },

    onRefresh: function () {
      this._load(this._model().getProperty("/area"));
    },

    onHome: function () {
      window.location.assign("/");
    },

    onCloseMessage: function () {
      this._model().setProperty("/error", "");
    },

    /** A JSON request of the administration of an application (POST: with its CSRF token). */
    _request: function (oApp, sPath, oBody, bRetry) {
      var that = this;
      var sUrl = oApp.source + "/" + sPath;
      if (!oBody) {
        return fetch(sUrl, { credentials: "same-origin", headers: { accept: "application/json" } }).then(this._json);
      }
      var pToken = this._mTokens[oApp.id] !== undefined ? Promise.resolve(this._mTokens[oApp.id]) : fetch(oApp.source, { method: "HEAD", credentials: "same-origin", headers: { "x-csrf-token": "Fetch" } })
        .then(function (oResponse) {
          that._mTokens[oApp.id] = oResponse.headers.get("x-csrf-token") || "";
          return that._mTokens[oApp.id];
        });
      return pToken.then(function (sToken) {
        return fetch(sUrl, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json", accept: "application/json", "x-csrf-token": sToken },
          body: JSON.stringify(oBody)
        });
      }).then(function (oResponse) {
        if (oResponse.status === 403 && !bRetry && oResponse.headers.get("x-csrf-token") === "Required") {
          delete that._mTokens[oApp.id];
          return that._request(oApp, sPath, oBody, true);
        }
        return that._json(oResponse);
      });
    },

    _json: function (oResponse) {
      return oResponse.json().catch(function () {
        return {};
      }).then(function (oBody) {
        if (!oResponse.ok) {
          throw new Error((oBody && oBody.error && (oBody.error.message || oBody.error)) || ("HTTP " + oResponse.status));
        }
        return oBody;
      });
    },

    /** The rows of an area, of every application having it, with the title of their application. */
    _load: function (sArea) {
      var that = this;
      var oModel = this._model();
      var aApps = oModel.getProperty("/apps").filter(function (a) { return a.areas.indexOf(sArea) >= 0; });
      oModel.setProperty("/busy", true);
      return Promise.all(aApps.map(function (oApp) {
        return that._request(oApp, sArea).then(function (oBody) {
          var mark = function (oRow) {
            oRow.appId = oApp.id;
            oRow.appTitle = oApp.title;
            return oRow;
          };
          return {
            value: (oBody.value || []).map(mark),
            templates: (oBody.templates || []).map(function (t) { return mark({ key: oApp.id + "|" + t.name, name: t.name, text: t.text }); }),
            types: (oBody.types || []).map(mark)
          };
        });
      })).then(function (aResults) {
        var concat = function (sName) {
          return aResults.reduce(function (aAll, oResult) { return aAll.concat(oResult[sName]); }, []);
        };
        var aRows = concat("value").sort(function (a, b) {
          return String(b.startAt || b.createdAt || "").localeCompare(String(a.startAt || a.createdAt || ""));
        });
        oModel.setProperty("/" + sArea, aRows);
        if (sArea === "jobs") {
          oModel.setProperty("/templates", concat("templates"));
        }
        if (sArea === "notifications") {
          oModel.setProperty("/notificationTypes", concat("types"));
        }
      }).catch(function (oError) {
        oModel.setProperty("/error", oError.message);
      }).then(function () {
        oModel.setProperty("/busy", false);
      });
    },

    _app: function (sId) {
      return this._model().getProperty("/apps").find(function (a) { return a.id === sId; });
    },

    _row: function (oEvent) {
      return oEvent.getSource().getBindingContext().getObject();
    },

    /** An operation of the administration, then the area read again. */
    _operation: function (sAppId, sArea, oBody, sDone) {
      var that = this;
      var oModel = this._model();
      oModel.setProperty("/busy", true);
      return this._request(this._app(sAppId), sArea, oBody).then(function (oResult) {
        MessageToast.show(typeof sDone === "function" ? sDone(oResult) : (sDone || texts("done")));
        return that._load(sArea);
      }).catch(function (oError) {
        oModel.setProperty("/error", oError.message);
        oModel.setProperty("/busy", false);
      });
    },

    // ---------------------------------------------------------------------------------- jobs

    onSchedule: function () {
      var oModel = this._model();
      var aTemplates = oModel.getProperty("/templates");
      oModel.setProperty("/schedule", { template: aTemplates[0] ? aTemplates[0].key : "", text: "", startAt: "", periodUnit: "", periodValue: 1 });
      this.byId("scheduleDialog").open();
    },

    onScheduleConfirm: function () {
      var oSchedule = this._model().getProperty("/schedule");
      var aKey = oSchedule.template.split("|");
      var sStart = oSchedule.startAt ? new Date(oSchedule.startAt).toISOString() : "";
      this.byId("scheduleDialog").close();
      this._operation(aKey[0], "jobs", {
        operation: "schedule",
        template: aKey[1],
        text: oSchedule.text,
        startAt: sStart,
        periodUnit: oSchedule.periodUnit,
        periodValue: Number(oSchedule.periodValue) || 0
      }, function (oResult) {
        return texts("jobScheduled", [oResult.jobName + " " + oResult.jobCount]);
      });
    },

    onCancelJob: function (oEvent) {
      var oJob = this._row(oEvent);
      this._operation(oJob.appId, "jobs", { operation: "cancel", jobName: oJob.jobName, jobCount: oJob.jobCount });
    },

    onRestartJob: function (oEvent) {
      var oJob = this._row(oEvent);
      this._operation(oJob.appId, "jobs", { operation: "restart", jobName: oJob.jobName, jobCount: oJob.jobCount }, function (oResult) {
        return texts("jobScheduled", [oResult.jobName + " " + oResult.jobCount]);
      });
    },

    // ----------------------------------------------------------------------- application logs

    onShowLog: function (oEvent) {
      var that = this;
      var oLog = this._row(oEvent);
      var oModel = this._model();
      oModel.setProperty("/logItems", []);
      this.byId("logDialog").setTitle(oLog.object + (oLog.subobject ? " / " + oLog.subobject : "") + (oLog.externalId ? " – " + oLog.externalId : ""));
      this.byId("logDialog").open();
      this._request(this._app(oLog.appId), "logs/" + encodeURIComponent(oLog.handle)).then(function (oBody) {
        oModel.setProperty("/logItems", oBody.value || []);
      }).catch(function (oError) {
        that.byId("logDialog").close();
        oModel.setProperty("/error", oError.message);
      });
    },

    // ---------------------------------------------------------------------------------- mails

    onShowMail: function (oEvent) {
      var that = this;
      var oMail = this._row(oEvent);
      var oModel = this._model();
      oModel.setProperty("/mail", "");
      this.byId("mailDialog").setTitle(oMail.subject);
      this.byId("mailDialog").open();
      this._request(this._app(oMail.appId), "mails/" + encodeURIComponent(oMail.id)).then(function (oBody) {
        oModel.setProperty("/mail", oBody.raw || "");
      }).catch(function (oError) {
        that.byId("mailDialog").close();
        oModel.setProperty("/error", oError.message);
      });
    },

    onResendMail: function (oEvent) {
      var that = this;
      var oMail = this._row(oEvent);
      this._operation(oMail.appId, "mails", { operation: "resend", id: oMail.id }, function (oResult) {
        if (oResult.error) {
          that._model().setProperty("/error", oResult.error);
        }
        return oResult.state;
      });
    },

    // -------------------------------------------------------------------------- notifications

    onDeleteNotification: function (oEvent) {
      var oNotification = this._row(oEvent);
      this._operation(oNotification.appId, "notifications", { operation: "delete", id: String(oNotification.id) });
    },

    onDeleteNotificationType: function (oEvent) {
      var oType = this._row(oEvent);
      this._operation(oType.appId, "notifications", { operation: "deleteType", id: String(oType.id) });
    },

    onCloseDialog: function (oEvent) {
      oEvent.getSource().getParent().close();
    },

    // ----------------------------------------------------------------------------- formatters

    formatDate: function (sValue) {
      return sValue ? oDateFormat.format(new Date(sValue)) : "";
    },

    formatJson: function (vValue) {
      if (vValue === null || vValue === undefined) {
        return "";
      }
      return typeof vValue === "string" ? vValue : JSON.stringify(vValue);
    },

    jobState: function (sStatus) {
      return { S: "Information", R: "Warning", F: "Success", A: "Error" }[sStatus] || "None";
    },

    severityState: function (sSeverity) {
      return { S: "Success", I: "Information", W: "Warning", E: "Error", A: "Error", X: "Error" }[sSeverity] || "None";
    },

    severityIcon: function (sSeverity) {
      return { S: "sap-icon://message-success", I: "sap-icon://message-information", W: "sap-icon://message-warning", E: "sap-icon://message-error", A: "sap-icon://message-error", X: "sap-icon://message-error" }[sSeverity] || "";
    },

    mailState: function (sState) {
      return { SENT: "Success", ERROR: "Error", WAITING: "Warning", STORED: "Information" }[sState] || "None";
    },

    eventState: function (sState) {
      return { PROCESSED: "Success", ERROR: "Error", NEW: "Warning" }[sState] || "None";
    }
  });
});
`;
