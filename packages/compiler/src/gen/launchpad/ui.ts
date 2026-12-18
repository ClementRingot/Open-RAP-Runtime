/**
 * The UI of the launchpad (decision D37), plain OpenUI5 (sap.m, sap.f): the counterpart of the
 * SAP Fiori launchpad, whose shell (sap.ushell) exists in SAPUI5 only. A ShellBar (home, search,
 * user menu with the logout), the groups of tiles of `/launchpad/config` (GenericTile; a
 * NumericContent for the tiles with a count) and the navigation by intent (`#Travel-manage`).
 */

import { ADMIN_AREAS } from "./admin.js";

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function launchpadIndexHtml(title: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(title)}</title>
  <link rel="icon" href="logo.svg" type="image/svg+xml">
  <script id="sap-ui-bootstrap" src="../resources/sap-ui-core.js"
    data-sap-ui-theme="sap_horizon"
    data-sap-ui-async="true"
    data-sap-ui-compat-version="edge"
    data-sap-ui-resource-roots='{"rapt.launchpad": "./"}'
    data-sap-ui-on-init="module:sap/ui/core/ComponentSupport"></script>
  <style>html, body { height: 100%; margin: 0; }</style>
</head>
<body class="sapUiBody" id="content">
  <div data-sap-ui-component data-name="rapt.launchpad" data-id="container" data-height="100%" data-settings='{"id": "launchpad"}' style="height: 100%"></div>
</body>
</html>
`;
}

export function launchpadManifest(title: string): string {
  return `${JSON.stringify(
    {
      "_version": "2.0.0",
      "sap.app": { id: "rapt.launchpad", type: "application", title, applicationVersion: { version: "1.0.0" } },
      "sap.ui": { technology: "UI5", deviceTypes: { desktop: true, tablet: true, phone: true } },
      "sap.ui5": {
        rootView: { viewName: "rapt.launchpad.view.Launchpad", type: "XML", id: "home" },
        dependencies: { minUI5Version: "1.136.0", libs: { "sap.m": {}, "sap.f": {} } },
        contentDensities: { compact: true, cozy: true },
        resources: { css: [{ uri: "css/style.css" }] },
      },
    },
    null,
    2,
  )}\n`;
}

export const LAUNCHPAD_COMPONENT = `sap.ui.define([
  "sap/ui/core/UIComponent",
  "sap/ui/model/json/JSONModel",
  "sap/ui/model/resource/ResourceModel",
  "rapt/launchpad/controller/texts"
], function (UIComponent, JSONModel, ResourceModel, texts) {
  "use strict";

  return UIComponent.extend("rapt.launchpad.Component", {
    metadata: { manifest: "json", interfaces: ["sap.ui.core.IAsyncContentCreation"] },

    init: function () {
      UIComponent.prototype.init.apply(this, arguments);
      this.setModel(new JSONModel({ title: "", help: "", user: {}, logout: "", groups: [], spaces: [], space: "", page: "", pages: [], counts: {}, kpis: {}, loaded: false, error: "", emptyText: "" }));
    },

    /** The view once the texts are loaded in the language of the user (D127): the i18n model. */
    createContent: function () {
      var that = this;
      var aArguments = arguments;
      return texts.ready.then(function (oBundle) {
        that.setModel(new ResourceModel({ bundle: oBundle, async: true }), "i18n");
        // in the scope of the component, as a view created by the component itself
        return that.runAsOwner(function () {
          return UIComponent.prototype.createContent.apply(that, aArguments);
        });
      });
    }
  });
});
`;

export const LAUNCHPAD_VIEW = `<mvc:View controllerName="rapt.launchpad.controller.Launchpad" xmlns:mvc="sap.ui.core.mvc" xmlns="sap.m" xmlns:f="sap.f" xmlns:core="sap.ui.core" displayBlock="true" height="100%">
  <Page id="page" enableScrolling="true" class="raptLaunchpad">
    <customHeader>
      <f:ShellBar id="shellBar" title="{/title}" homeIcon="logo.svg" homeIconTooltip="{i18n>home}" homeIconPressed=".onHome" avatarPressed=".onAvatarPressed">
        <f:searchManager>
          <f:SearchManager id="search" placeholder="{i18n>searchApps}" liveChange=".onSearch" search=".onSearch"/>
        </f:searchManager>
        <f:additionalContent>
          <OverflowToolbarButton id="help" icon="sap-icon://sys-help" text="{i18n>help}" tooltip="{i18n>help}" type="Transparent" press=".onHelp" visible="{= !!\${/help} }"/>
        </f:additionalContent>
        <f:profile>
          <Avatar id="avatar" initials="{/user/initials}" tooltip="{/user/name}"/>
        </f:profile>
      </f:ShellBar>
    </customHeader>
    <content>
      <MessageStrip id="message" visible="{= \${/error} !== '' }" text="{/error}" type="Error" showIcon="true" class="sapUiSmallMargin"/>
      <IconTabHeader id="spaces" visible="{= \${/spaces}.length > 1 }" selectedKey="{/space}" select=".onSpaceSelect" mode="Inline"
        items="{path: '/spaces', templateShareable: false}">
        <items><IconTabFilter key="{id}" text="{title}"/></items>
      </IconTabHeader>
      <HBox id="pageBar" visible="{= \${/pages}.length > 1 }" alignItems="Center" class="raptLaunchpadPages">
        <Label text="{i18n>page}" labelFor="pages" class="sapUiTinyMarginEnd"/>
        <Select id="pages" selectedKey="{/page}" change=".onPageSelect" items="{path: '/pages', templateShareable: false}">
          <items><core:Item key="{id}" text="{title}"/></items>
        </Select>
      </HBox>
      <VBox id="groups" class="raptLaunchpadGroups"/>
      <Text id="empty" visible="{= \${/emptyText} !== '' }" text="{/emptyText}" class="raptLaunchpadEmpty"/>
    </content>
  </Page>
</mvc:View>
`;

export const LAUNCHPAD_CONTROLLER = `sap.ui.define([
  "sap/ui/core/mvc/Controller",
  "sap/m/GenericTile",
  "sap/m/TileContent",
  "sap/m/NumericContent",
  "sap/m/ImageContent",
  "sap/m/Title",
  "sap/m/FlexBox",
  "sap/m/VBox",
  "sap/m/Text",
  "sap/m/Button",
  "sap/m/ResponsivePopover",
  "rapt/launchpad/controller/texts",
  "rapt/launchpad/controller/notifications",
  "sap/ui/core/format/NumberFormat"
], function (Controller, GenericTile, TileContent, NumericContent, ImageContent, Title, FlexBox, VBox, Text, Button, ResponsivePopover, texts, notifications, NumberFormat) {
  "use strict";

  var INTENT = /^([A-Za-z][A-Za-z0-9_]*-[A-Za-z][A-Za-z0-9_]*)(\\?.*)?$/;
  var ADMIN_AREAS = ${JSON.stringify(ADMIN_AREAS)};

  /** The menu of the user: its identifier, and the logout of the OIDC sessions. */
  function userMenu(sId, oUser, sLogout) {
    var aItems = [];
    if (oUser.id !== oUser.name) {
      aItems.push(new Text({ text: oUser.id }));
    }
    if (!sLogout) {
      aItems.push(new Text({ text: texts("developmentUser") }));
    }
    var oMenu = new ResponsivePopover(sId, { title: oUser.name, placement: "Bottom", contentMinWidth: "12rem" });
    if (aItems.length > 0) {
      oMenu.addContent(new VBox({ items: aItems }).addStyleClass("sapUiSmallMargin"));
    }
    if (sLogout) {
      oMenu.setBeginButton(new Button(sId + "-logout", {
        text: texts("signOut"),
        icon: "sap-icon://log",
        press: function () {
          window.location.assign(sLogout);
        }
      }));
    }
    return oMenu;
  }

  return Controller.extend("rapt.launchpad.controller.Launchpad", {
    onInit: function () {
      var that = this;
      this._sQuery = "";
      fetch("/launchpad/config", { credentials: "same-origin", headers: { accept: "application/json" } })
        .then(function (oResponse) {
          if (!oResponse.ok) {
            throw new Error("The launchpad answered " + oResponse.status);
          }
          return oResponse.json();
        })
        .then(function (oConfig) {
          var oModel = that._model();
          oModel.setProperty("/title", oConfig.title);
          oModel.setProperty("/user", oConfig.user);
          oModel.setProperty("/logout", oConfig.logout || "");
          oModel.setProperty("/help", oConfig.help || "");
          oModel.setProperty("/groups", oConfig.groups);
          oModel.setProperty("/spaces", oConfig.spaces || [{ id: "home", title: oConfig.title, pages: [{ id: "home", title: oConfig.title, groups: oConfig.groups }] }]);
          // D138: the administration apps, for an administrator: a space of their own (D142: and the users)
          that._addAdministration(oConfig.admin, oConfig.users, oConfig.configurations);
          that._selectSpace(that._rememberedSpace());
          document.title = oConfig.title;
          // #SemanticObject-action: straight to the application of the intent
          if (that._navigateToIntent()) {
            return;
          }
          that._render();
          that._loadCounts();
          // D137: the bell of the notifications of the applications of the user
          notifications.attach(that.byId("shellBar"), oConfig);
          // D98: the counts read again when the launchpad is shown again, and every refresh seconds
          document.addEventListener("visibilitychange", function () {
            if (document.visibilityState === "visible") {
              that._loadCounts();
            }
          });
          that._tiles().filter(function (t) {
            return (!!t.count || !!t.kpi) && t.refresh >= 10;
          }).forEach(function (oTile) {
            setInterval(function () {
              if (document.visibilityState === "visible") {
                that._loadCount(oTile);
              }
            }, oTile.refresh * 1000);
          });
          oModel.setProperty("/loaded", true);
        })
        .catch(function (oError) {
          that._model().setProperty("/error", oError.message);
        });
    },

    _model: function () {
      return this.getOwnerComponent().getModel();
    },

    /**
     * D138: one tile per area the applications have (jobs, logs, mails, notifications, events);
     * D142: Maintain Business Users when the launchpad is the identity provider;
     * D168: Custom Business Configurations when the applications have configurations for the user.
     */
    _addAdministration: function (oAdmin, sUsers, oConfigurations) {
      var aApps = (oAdmin && oAdmin.apps) || [];
      if (aApps.length === 0 && !sUsers && !oConfigurations) {
        return;
      }
      var oModel = this._model();
      var aTiles = ADMIN_AREAS.filter(function (oArea) {
        return aApps.some(function (oApp) { return oApp.areas.indexOf(oArea.area) >= 0; });
      }).map(function (oArea) {
        var sKey = "admin" + oArea.area.charAt(0).toUpperCase() + oArea.area.slice(1);
        return { id: "admin-" + oArea.area, title: texts(sKey), subtitle: texts(sKey + "Subtitle"), icon: oArea.icon, target: oAdmin.ui + "#" + oArea.area, external: false };
      });
      if (sUsers) {
        aTiles.push({ id: "admin-users", title: texts("adminUsers"), subtitle: texts("adminUsersSubtitle"), icon: "sap-icon://group", target: sUsers, external: false });
      }
      if (oConfigurations) {
        aTiles.push({ id: "admin-configurations", title: texts("adminConfigurations"), subtitle: texts("adminConfigurationsSubtitle"), icon: "sap-icon://action-settings", target: oConfigurations.ui, external: false });
      }
      var oGroup = { title: texts("administration"), tiles: aTiles };
      oModel.setProperty("/groups", oModel.getProperty("/groups").concat([oGroup]));
      oModel.setProperty("/spaces", oModel.getProperty("/spaces").concat([{ id: "admin", title: texts("administration"), pages: [{ id: "admin", title: texts("administration"), groups: [oGroup] }] }]));
    },

    _tiles: function () {
      return this._model().getProperty("/groups").reduce(function (aAll, oGroup) {
        return aAll.concat(oGroup.tiles);
      }, []);
    },

    /** The space shown last (local storage), else the first one. */
    _rememberedSpace: function () {
      try {
        return window.localStorage.getItem("rapt.launchpad.space") || "";
      } catch (e) {
        return "";
      }
    },

    _selectSpace: function (sId, sPage) {
      var oModel = this._model();
      var aSpaces = oModel.getProperty("/spaces");
      var oSpace = aSpaces.find(function (s) { return s.id === sId; }) || aSpaces[0];
      if (!oSpace) {
        return;
      }
      oModel.setProperty("/space", oSpace.id);
      oModel.setProperty("/pages", oSpace.pages);
      var oPage = oSpace.pages.find(function (p) { return p.id === sPage; }) || oSpace.pages[0];
      oModel.setProperty("/page", oPage ? oPage.id : "");
      try {
        window.localStorage.setItem("rapt.launchpad.space", oSpace.id);
      } catch (e) {
        // the space is not remembered
      }
    },

    onSpaceSelect: function (oEvent) {
      this._selectSpace(oEvent.getParameter("key"));
      this._render();
    },

    onPageSelect: function (oEvent) {
      this._model().setProperty("/page", oEvent.getParameter("selectedItem").getKey());
      this._render();
    },

    /** The sections shown: those of the current page; while searching, every section of every space. */
    _shownGroups: function () {
      var oModel = this._model();
      if (this._sQuery) {
        return oModel.getProperty("/groups");
      }
      var oPage = (oModel.getProperty("/pages") || []).find(function (p) { return p.id === oModel.getProperty("/page"); });
      return oPage ? oPage.groups : oModel.getProperty("/groups");
    },

    _navigateToIntent: function () {
      var sHash = window.location.hash.replace(/^#/, "");
      try {
        sHash = decodeURIComponent(sHash);
      } catch (e) {
        // kept as written
      }
      var aMatch = INTENT.exec(sHash);
      if (!aMatch || aMatch[1] === "Shell-home") {
        return false;
      }
      var oTile = this._tiles().find(function (t) {
        return t.intent === aMatch[1];
      });
      if (!oTile) {
        this._model().setProperty("/error", texts("noApplicationForIntent", [aMatch[1]]));
        return false;
      }
      var sQuery = aMatch[2] || "";
      // (D167: the parameters before the route of the list report, #Closure)
      var iHash = oTile.target.indexOf("#");
      var sBase = iHash < 0 ? oTile.target : oTile.target.slice(0, iHash);
      window.location.replace(sBase + (sQuery && sBase.indexOf("?") >= 0 ? "&" + sQuery.slice(1) : sQuery) + (iHash < 0 ? "" : oTile.target.slice(iHash)));
      return true;
    },

    _render: function () {
      var that = this;
      var oBox = this.byId("groups");
      var sQuery = this._sQuery.toLowerCase();
      var iVisible = 0;
      oBox.destroyItems();
      this._shownGroups().forEach(function (oGroup) {
        var aTiles = oGroup.tiles.filter(function (t) {
          return !sQuery || [t.title, t.subtitle, t.info].some(function (s) {
            return !!s && s.toLowerCase().indexOf(sQuery) >= 0;
          });
        });
        if (aTiles.length === 0) {
          return;
        }
        iVisible += aTiles.length;
        var oTiles = new FlexBox({ wrap: "Wrap", renderType: "Bare" }).addStyleClass("raptLaunchpadTiles");
        aTiles.forEach(function (oTile) {
          oTiles.addItem(that._tile(oTile));
        });
        oBox.addItem(new VBox({ items: [new Title({ text: oGroup.title, level: "H2", titleStyle: "H4" }).addStyleClass("raptLaunchpadGroupTitle"), oTiles] }).addStyleClass("raptLaunchpadGroup"));
      });
      this._model().setProperty("/emptyText", iVisible > 0 ? "" : texts(sQuery ? "noAppMatches" : "noAppAssigned"));
    },

    _tile: function (oTile) {
      var oContent;
      if (oTile.count) {
        oContent = new NumericContent({ value: "{/counts/" + oTile.id + "}", icon: oTile.icon, withMargin: false, nullifyValue: false, animateTextChange: false });
      } else if (oTile.kpi) {
        // D147: the aggregate of a measure, with its unit and the color of its criticality
        oContent = new NumericContent({
          value: "{/kpis/" + oTile.id + "/value}",
          valueColor: "{= \${/kpis/" + oTile.id + "/state} || 'Neutral' }",
          scale: oTile.kpi.unit || "",
          // the number as formatted (1,520.50; 12.5K), not cut after 4 characters
          truncateValueTo: 12,
          icon: oTile.icon,
          withMargin: false,
          nullifyValue: false,
          animateTextChange: false
        });
      } else if (oTile.icon) {
        oContent = new ImageContent({ src: oTile.icon });
      }
      return new GenericTile(this.createId("tile-" + oTile.id), {
        header: oTile.title,
        subheader: oTile.subtitle,
        press: this._open.bind(this, oTile),
        tileContent: [new TileContent({ footer: oTile.info, content: oContent })]
      }).addStyleClass("raptLaunchpadTile");
    },

    /** The dynamic tiles: the $count of an entity set of an application, with the access controls of the user. */
    _loadCounts: function () {
      var that = this;
      this._tiles().filter(function (t) {
        return !!t.count || !!t.kpi;
      }).forEach(function (oTile) {
        that._loadCount(oTile);
      });
    },

    /** D147: the state of a KPI value, as the criticality calculation of @UI.dataPoint (kpiState of @open-rap/model). */
    _kpiState: function (fValue, oCriticality) {
      var fnLow = function () {
        var fDeviation = oCriticality.deviationRangeLowValue;
        var fTolerance = oCriticality.toleranceRangeLowValue !== undefined ? oCriticality.toleranceRangeLowValue : fDeviation;
        if (fDeviation !== undefined && fValue < fDeviation) {
          return "Error";
        }
        return fTolerance !== undefined && fValue < fTolerance ? "Critical" : "Good";
      };
      var fnHigh = function () {
        var fDeviation = oCriticality.deviationRangeHighValue;
        var fTolerance = oCriticality.toleranceRangeHighValue !== undefined ? oCriticality.toleranceRangeHighValue : fDeviation;
        if (fDeviation !== undefined && fValue > fDeviation) {
          return "Error";
        }
        return fTolerance !== undefined && fValue > fTolerance ? "Critical" : "Good";
      };
      if (oCriticality.improvementDirection === "maximize") {
        return fnLow();
      }
      if (oCriticality.improvementDirection === "minimize") {
        return fnHigh();
      }
      var aStates = [fnLow(), fnHigh()];
      return aStates.indexOf("Error") >= 0 ? "Error" : aStates.indexOf("Critical") >= 0 ? "Critical" : "Good";
    },

    /** D147: a KPI tile: the aggregate (or the count), in the short form of the locale (1.2K). */
    _loadKpi: function (oTile) {
      var oModel = this._model();
      var oKpi = oTile.kpi;
      var bCount = oKpi.aggregation === "count";
      fetch(oKpi.path, { credentials: "same-origin", headers: { accept: bCount ? "text/plain" : "application/json" } })
        .then(function (oResponse) {
          if (!oResponse.ok) {
            return undefined;
          }
          return bCount ? oResponse.text() : oResponse.json().then(function (oData) {
            var oRow = oData && oData.value && oData.value[0];
            return oRow ? oRow.Value : undefined;
          });
        })
        .then(function (vValue) {
          var fValue = vValue === undefined || vValue === null || vValue === "" ? NaN : Number(vValue);
          if (isNaN(fValue)) {
            oModel.setProperty("/kpis/" + oTile.id, { value: "", state: "Neutral" });
            return;
          }
          var iDecimals = oKpi.decimals !== undefined ? oKpi.decimals : (bCount ? 0 : 1);
          var oFormat = NumberFormat.getFloatInstance({ style: Math.abs(fValue) >= 10000 ? "short" : "standard", maxFractionDigits: iDecimals, minFractionDigits: Math.abs(fValue) >= 10000 ? 0 : iDecimals });
          oModel.setProperty("/kpis/" + oTile.id, { value: oFormat.format(fValue), raw: fValue, state: oKpi.criticality ? this._kpiState(fValue, oKpi.criticality) : "Neutral" });
        }.bind(this))
        .catch(function () {
          oModel.setProperty("/kpis/" + oTile.id, { value: "", state: "Neutral" });
        });
    },

    _loadCount: function (oTile) {
      if (oTile.kpi) {
        this._loadKpi(oTile);
        return;
      }
      var oModel = this._model();
      fetch(oTile.count, { credentials: "same-origin", headers: { accept: "text/plain" } })
        .then(function (oResponse) {
          return oResponse.ok ? oResponse.text() : "";
        })
        .then(function (sCount) {
          oModel.setProperty("/counts/" + oTile.id, sCount.trim());
        })
        .catch(function () {
          oModel.setProperty("/counts/" + oTile.id, "");
        });
    },

    _open: function (oTile) {
      if (oTile.external) {
        window.open(oTile.target, "_blank", "noopener");
      } else {
        window.location.assign(oTile.target);
      }
    },

    onHome: function () {
      window.location.assign("/");
    },

    /** D178: the page of help of the launchpad (\`help\` of launchpad.json), in a new tab. */
    onHelp: function () {
      var sHelp = this._model().getProperty("/help");
      if (sHelp) {
        window.open(sHelp, "_blank", "noopener");
      }
    },

    onSearch: function (oEvent) {
      var sValue = oEvent.getParameter("newValue");
      this._sQuery = (sValue === undefined ? oEvent.getParameter("query") : sValue) || "";
      this._render();
    },

    onAvatarPressed: function (oEvent) {
      if (!this._oUserMenu) {
        this._oUserMenu = userMenu(this.createId("userMenu"), this._model().getProperty("/user"), this._model().getProperty("/logout"));
        this.getView().addDependent(this._oUserMenu);
      }
      this._oUserMenu.openBy(oEvent.getParameter("avatar"));
    }
  });
});
`;

export const LAUNCHPAD_CSS = `.raptLaunchpadGroups { padding: 1rem 2rem 0 2rem; }
.raptLaunchpadPages { padding: 0.75rem 2rem 0 2rem; }
.raptLaunchpadGroup { margin-bottom: 1.5rem; }
.raptLaunchpadGroupTitle { margin: 0 0 0.75rem 0; }
.raptLaunchpadTile { margin: 0 1rem 1rem 0; }
.raptLaunchpadEmpty { display: block; margin: 2rem; }
@media (max-width: 599px) {
  .raptLaunchpadGroups { padding: 1rem 1rem 0 1rem; }
  .raptLaunchpadTile { margin: 0 0.5rem 0.5rem 0; }
}
`;

/** The mark of the launchpad: four tiles. */
export const LAUNCHPAD_LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32">
  <rect x="3" y="3" width="11" height="11" rx="2.5" fill="#0070f2"/>
  <rect x="18" y="3" width="11" height="11" rx="2.5" fill="#0070f2" fill-opacity="0.6"/>
  <rect x="3" y="18" width="11" height="11" rx="2.5" fill="#0070f2" fill-opacity="0.6"/>
  <rect x="18" y="18" width="11" height="11" rx="2.5" fill="#0070f2"/>
</svg>
`;
