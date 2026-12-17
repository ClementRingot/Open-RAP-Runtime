/**
 * *Custom Business Configurations* (decision D168), plain OpenUI5 (sap.m, sap.f): the entry point
 * to the business configuration maintenance objects (SMBC) of the applications of the launchpad,
 * at `<ui>/configurations/index.html` (a tile of its Administration space), as the app of the SAP
 * BTP ABAP environment. It lists the configurations the user may maintain (`configurations` of
 * `/launchpad/config`) and opens the generated UI of the application on the root entity set of one
 * (or the object page of its one instance, `skipRootEntity`).
 */

import { SHELL_BRAND_STYLE } from "../ui/static.js";
import type { UiText } from "../ui/texts.js";

/** The tile of the app in the Administration space of the launchpad. */
export const CONFIGURATIONS_TILE_TEXTS: Record<string, UiText> = {
  adminConfigurations: { en: "Custom Business Configurations", fr: "Configurations métier personnalisées" },
  adminConfigurationsSubtitle: { en: "Maintain the configurations of the applications", fr: "Gérer les configurations des applications" },
};

export const CONFIGURATIONS_TEXTS: Record<string, UiText> = {
  ...CONFIGURATIONS_TILE_TEXTS,
  home: { en: "Home", fr: "Accueil" },
  configurations: { en: "Business Configurations", fr: "Configurations métier" },
  name: { en: "Name", fr: "Nom" },
  description: { en: "Description", fr: "Description" },
  application: { en: "Application", fr: "Application" },
  notAssigned: { en: "Not assigned", fr: "Non affecté" },
  search: { en: "Search", fr: "Rechercher" },
  noConfigurations: { en: "No business configurations", fr: "Aucune configuration métier" },
};

export const CONFIGURATIONS_INDEX_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Custom Business Configurations</title>
  <script id="sap-ui-bootstrap" src="../../resources/sap-ui-core.js"
    data-sap-ui-theme="sap_horizon"
    data-sap-ui-async="true"
    data-sap-ui-compat-version="edge"
    data-sap-ui-resource-roots='{"rapt.configurations": "./"}'
    data-sap-ui-on-init="module:sap/ui/core/ComponentSupport"></script>
  <style>html, body { height: 100%; margin: 0; }
${SHELL_BRAND_STYLE}</style>
</head>
<body class="sapUiBody" id="content">
  <div data-sap-ui-component data-name="rapt.configurations" data-id="container" data-height="100%" data-settings='{"id": "configurations"}' style="height: 100%"></div>
</body>
</html>
`;

export const CONFIGURATIONS_MANIFEST = `${JSON.stringify(
  {
    "_version": "2.0.0",
    "sap.app": { id: "rapt.configurations", type: "application", title: "Custom Business Configurations", applicationVersion: { version: "1.0.0" } },
    "sap.ui": { technology: "UI5", deviceTypes: { desktop: true, tablet: true, phone: true } },
    "sap.ui5": {
      rootView: { viewName: "rapt.configurations.view.Configurations", type: "XML", id: "main" },
      dependencies: { minUI5Version: "1.136.0", libs: { "sap.m": {}, "sap.f": {} } },
      contentDensities: { compact: true, cozy: true },
    },
  },
  null,
  2,
)}\n`;

export const CONFIGURATIONS_COMPONENT = `sap.ui.define([
  "sap/ui/core/UIComponent",
  "sap/ui/model/json/JSONModel",
  "sap/ui/model/resource/ResourceModel",
  "rapt/configurations/controller/texts"
], function (UIComponent, JSONModel, ResourceModel, texts) {
  "use strict";

  return UIComponent.extend("rapt.configurations.Component", {
    metadata: { manifest: "json", interfaces: ["sap.ui.core.IAsyncContentCreation"] },

    init: function () {
      UIComponent.prototype.init.apply(this, arguments);
      this.setModel(new JSONModel({ items: [], user: "", launchpad: "", busy: true, error: "", described: false, grouped: false }));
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

export const CONFIGURATIONS_VIEW = `<mvc:View controllerName="rapt.configurations.controller.Configurations" xmlns:mvc="sap.ui.core.mvc" xmlns="sap.m" xmlns:f="sap.f" displayBlock="true" height="100%">
  <Page id="page" enableScrolling="true" busy="{/busy}" busyIndicatorDelay="300">
    <customHeader>
      <f:ShellBar id="shellBar" title="{i18n>adminConfigurations}" secondTitle="{/launchpad}" homeIcon="../logo.svg" homeIconTooltip="{i18n>home}" homeIconPressed=".onHome" showNavButton="true" navButtonPressed=".onHome">
        <f:profile>
          <Avatar id="avatar" initials="{= \${/user}.slice(0, 2).toUpperCase() }" tooltip="{/user}"/>
        </f:profile>
      </f:ShellBar>
    </customHeader>
    <content>
      <MessageStrip id="message" visible="{= \${/error} !== '' }" text="{/error}" type="Error" showIcon="true" class="sapUiSmallMargin"/>
      <Table id="configurationsTable" items="{path: '/items', sorter: {path: 'title'}}" noDataText="{i18n>noConfigurations}" growing="true" growingThreshold="50" class="sapUiResponsiveContentPadding">
        <headerToolbar>
          <OverflowToolbar>
            <Title text="{i18n>configurations}" level="H2"/>
            <ToolbarSpacer/>
            <SearchField id="search" width="16rem" placeholder="{i18n>search}" liveChange=".onSearch" search=".onSearch"/>
          </OverflowToolbar>
        </headerToolbar>
        <columns>
          <Column><Text text="{i18n>name}"/></Column>
          <Column minScreenWidth="Tablet" demandPopin="true" visible="{/described}"><Text text="{i18n>description}"/></Column>
          <Column minScreenWidth="Tablet" demandPopin="true"><Text text="{i18n>application}"/></Column>
        </columns>
        <items>
          <ColumnListItem type="Navigation" press=".onOpen" tooltip="{name}">
            <cells>
              <Text text="{title}"/>
              <Text text="{= \${description} === \${title} ? '' : \${description} }"/>
              <Text text="{appTitle}"/>
            </cells>
          </ColumnListItem>
        </items>
      </Table>
    </content>
  </Page>
</mvc:View>
`;

export const CONFIGURATIONS_CONTROLLER = `sap.ui.define([
  "sap/ui/core/mvc/Controller",
  "sap/ui/model/Filter",
  "sap/ui/model/FilterOperator",
  "sap/ui/model/Sorter"
], function (Controller, Filter, FilterOperator, Sorter) {
  "use strict";

  return Controller.extend("rapt.configurations.controller.Configurations", {
    onInit: function () {
      var that = this;
      var oModel = this.getOwnerComponent().getModel();
      fetch("/launchpad/config", { credentials: "same-origin", headers: { accept: "application/json" } })
        .then(function (oResponse) {
          if (!oResponse.ok) {
            throw new Error("HTTP " + oResponse.status);
          }
          return oResponse.json();
        })
        .then(function (oConfig) {
          var aItems = (oConfig.configurations && oConfig.configurations.items) || [];
          oModel.setProperty("/user", (oConfig.user && oConfig.user.name) || "");
          oModel.setProperty("/launchpad", oConfig.title || "");
          // D170: the description only when it says more than the name; the configuration
          // groups as groups of the list (the grouping of the SAP app), when there are some
          oModel.setProperty("/described", aItems.some(function (it) { return !!it.description && it.description !== it.title; }));
          oModel.setProperty("/grouped", aItems.some(function (it) { return !!it.group; }));
          oModel.setProperty("/items", aItems);
          that._group();
        })
        .catch(function (oError) {
          oModel.setProperty("/error", oError.message);
        })
        .finally(function () {
          oModel.setProperty("/busy", false);
        });
    },

    onHome: function () {
      window.location.href = "/";
    },

    /** The configuration groups, groups of the list; the configurations without one last. */
    _group: function () {
      if (!this.getOwnerComponent().getModel().getProperty("/grouped")) {
        return;
      }
      var sNotAssigned = this.getView().getModel("i18n").getProperty("notAssigned");
      this.byId("configurationsTable").getBinding("items").sort([
        new Sorter({
          path: "group",
          group: function (oContext) {
            var sGroup = oContext.getProperty("group") || "";
            return { key: sGroup, text: sGroup || sNotAssigned };
          },
          comparator: function (a, b) {
            return !a === !b ? (a || "").localeCompare(b || "") : a ? -1 : 1;
          }
        }),
        new Sorter("title")
      ]);
    },

    onSearch: function (oEvent) {
      var sQuery = (oEvent.getParameter("newValue") !== undefined ? oEvent.getParameter("newValue") : oEvent.getParameter("query")) || "";
      var aFilters = sQuery === "" ? [] : [new Filter({
        filters: ["title", "description", "appTitle", "group", "name"].map(function (sPath) {
          return new Filter({ path: sPath, operator: FilterOperator.Contains, value1: sQuery, caseSensitive: false });
        }),
        and: false
      })];
      this.byId("configurationsTable").getBinding("items").filter(aFilters);
    },

    /** Opens the configuration in its application, as the SAP app opens its service. */
    onOpen: function (oEvent) {
      window.location.assign(oEvent.getSource().getBindingContext().getProperty("target"));
    }
  });
});
`;

export function configurationsAppFiles(textsModule: (namespace: string) => string, i18nFiles: (texts: Record<string, UiText>) => Array<{ path: string; content: string }>): Array<{ path: string; content: string }> {
  return [
    { path: "configurations/index.html", content: CONFIGURATIONS_INDEX_HTML },
    { path: "configurations/manifest.json", content: CONFIGURATIONS_MANIFEST },
    { path: "configurations/Component.js", content: CONFIGURATIONS_COMPONENT },
    { path: "configurations/view/Configurations.view.xml", content: CONFIGURATIONS_VIEW },
    { path: "configurations/controller/Configurations.controller.js", content: CONFIGURATIONS_CONTROLLER },
    { path: "configurations/controller/texts.js", content: textsModule("rapt.configurations") },
    ...i18nFiles(CONFIGURATIONS_TEXTS).map((f) => ({ path: `configurations/${f.path}`, content: f.content })),
  ];
}
