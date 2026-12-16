/**
 * *Maintain Business Users* (decision D142), plain OpenUI5 (sap.m, sap.f): the users of the
 * built-in identity provider, at `<ui>/users/index.html` of the launchpad (a tile of its
 * Administration space) or of an application started with `IDENTITY=on`. It reads and changes
 * `/identity/admin/users`: create a user (a temporary password shown once), change its name,
 * e-mail, time zone, business roles and claims, lock and unlock it, reset its password, delete it.
 */

import type { UiText } from "../ui/texts.js";

/** The tile of the app in the Administration space of the launchpad. */
export const USERS_TILE_TEXTS: Record<string, UiText> = {
  adminUsers: { en: "Maintain Business Users", fr: "Gérer les utilisateurs métier" },
  adminUsersSubtitle: { en: "Users, roles and passwords", fr: "Utilisateurs, rôles et mots de passe" },
};

export const USERS_TEXTS: Record<string, UiText> = {
  ...USERS_TILE_TEXTS,
  home: { en: "Home", fr: "Accueil" },
  users: { en: "Users", fr: "Utilisateurs" },
  user: { en: "User", fr: "Utilisateur" },
  name: { en: "Name", fr: "Nom" },
  email: { en: "E-Mail", fr: "E-mail" },
  timeZone: { en: "Time Zone", fr: "Fuseau horaire" },
  timeZonePlaceholder: { en: "Europe/Paris", fr: "Europe/Paris" },
  roles: { en: "Business Roles", fr: "Rôles métier" },
  claims: { en: "Claims", fr: "Attributs" },
  claimsHelp: { en: "One claim per line: agency: 070001, 070002", fr: "Un attribut par ligne : agency: 070001, 070002" },
  status: { en: "Status", fr: "Statut" },
  active: { en: "Active", fr: "Actif" },
  locked: { en: "Locked", fr: "Verrouillé" },
  newPassword: { en: "Temporary password", fr: "Mot de passe temporaire" },
  lastLogin: { en: "Last Login", fr: "Dernière connexion" },
  never: { en: "Never", fr: "Jamais" },
  create: { en: "Create", fr: "Créer" },
  edit: { en: "Edit", fr: "Modifier" },
  save: { en: "Save", fr: "Enregistrer" },
  cancel: { en: "Cancel", fr: "Annuler" },
  close: { en: "Close", fr: "Fermer" },
  delete: { en: "Delete", fr: "Supprimer" },
  lock: { en: "Lock", fr: "Verrouiller" },
  unlock: { en: "Unlock", fr: "Déverrouiller" },
  resetPassword: { en: "Reset Password", fr: "Réinitialiser le mot de passe" },
  search: { en: "Search", fr: "Rechercher" },
  noUsers: { en: "No users", fr: "Aucun utilisateur" },
  createUser: { en: "Create User", fr: "Créer un utilisateur" },
  editUser: { en: "Edit User {0}", fr: "Modifier l'utilisateur {0}" },
  passwordOf: { en: "Temporary password of {0}", fr: "Mot de passe temporaire de {0}" },
  passwordInfo: {
    en: "Give it to the user: it is shown only now, and a new password is asked at the first login.",
    fr: "Transmettez-le à l'utilisateur : il n'est affiché qu'une fois, et un nouveau mot de passe est demandé à la première connexion.",
  },
  confirmDelete: { en: "Delete the user {0}?", fr: "Supprimer l'utilisateur {0} ?" },
  confirmReset: { en: "Give {0} a new temporary password?", fr: "Donner un nouveau mot de passe temporaire à {0} ?" },
  saved: { en: "Saved", fr: "Enregistré" },
  deleted: { en: "Deleted", fr: "Supprimé" },
  claimsInvalid: { en: "Claims: one line per claim, as name: value, value", fr: "Attributs : une ligne par attribut, sous la forme nom: valeur, valeur" },
};

export const USERS_INDEX_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Maintain Business Users</title>
  <script id="sap-ui-bootstrap" src="../../resources/sap-ui-core.js"
    data-sap-ui-theme="sap_horizon"
    data-sap-ui-async="true"
    data-sap-ui-compat-version="edge"
    data-sap-ui-resource-roots='{"rapt.users": "./"}'
    data-sap-ui-on-init="module:sap/ui/core/ComponentSupport"></script>
  <style>html, body { height: 100%; margin: 0; }</style>
</head>
<body class="sapUiBody" id="content">
  <div data-sap-ui-component data-name="rapt.users" data-id="container" data-height="100%" data-settings='{"id": "users"}' style="height: 100%"></div>
</body>
</html>
`;

export const USERS_MANIFEST = `${JSON.stringify(
  {
    "_version": "2.0.0",
    "sap.app": { id: "rapt.users", type: "application", title: "Maintain Business Users", applicationVersion: { version: "1.0.0" } },
    "sap.ui": { technology: "UI5", deviceTypes: { desktop: true, tablet: true, phone: true } },
    "sap.ui5": {
      rootView: { viewName: "rapt.users.view.Users", type: "XML", id: "main" },
      dependencies: { minUI5Version: "1.136.0", libs: { "sap.m": {}, "sap.f": {} } },
      contentDensities: { compact: true, cozy: true },
    },
  },
  null,
  2,
)}\n`;

export const USERS_COMPONENT = `sap.ui.define([
  "sap/ui/core/UIComponent",
  "sap/ui/model/json/JSONModel",
  "sap/ui/model/resource/ResourceModel",
  "rapt/users/controller/texts"
], function (UIComponent, JSONModel, ResourceModel, texts) {
  "use strict";

  return UIComponent.extend("rapt.users.Component", {
    metadata: { manifest: "json", interfaces: ["sap.ui.core.IAsyncContentCreation"] },

    init: function () {
      UIComponent.prototype.init.apply(this, arguments);
      this.setModel(new JSONModel({
        users: [], roles: [], me: "", busy: false, error: "", query: "",
        edit: { create: true, id: "", name: "", email: "", timeZone: "", roles: [], claims: "" },
        password: { user: "", value: "" }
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

export const USERS_VIEW = `<mvc:View controllerName="rapt.users.controller.Users" xmlns:mvc="sap.ui.core.mvc" xmlns="sap.m" xmlns:f="sap.f" xmlns:core="sap.ui.core" displayBlock="true" height="100%">
  <Page id="page" enableScrolling="true" busy="{/busy}" busyIndicatorDelay="300">
    <customHeader>
      <f:ShellBar id="shellBar" title="{i18n>adminUsers}" homeIcon="../logo.svg" homeIconTooltip="{i18n>home}" homeIconPressed=".onHome" showNavButton="true" navButtonPressed=".onHome">
        <f:profile>
          <Avatar id="avatar" initials="{= \${/me}.slice(0, 2).toUpperCase() }" tooltip="{/me}"/>
        </f:profile>
      </f:ShellBar>
    </customHeader>
    <content>
      <MessageStrip id="message" visible="{= \${/error} !== '' }" text="{/error}" type="Error" showIcon="true" showCloseButton="true" close=".onCloseMessage" class="sapUiSmallMargin"/>
      <Table id="usersTable" items="{path: '/users', sorter: {path: 'id'}}" noDataText="{i18n>noUsers}" growing="true" growingThreshold="50" class="sapUiResponsiveContentPadding">
        <headerToolbar>
          <OverflowToolbar>
            <Title text="{i18n>users}" level="H2"/>
            <ToolbarSpacer/>
            <SearchField id="search" width="16rem" placeholder="{i18n>search}" liveChange=".onSearch" search=".onSearch"/>
            <Button id="createButton" text="{i18n>create}" type="Emphasized" press=".onCreate"/>
          </OverflowToolbar>
        </headerToolbar>
        <columns>
          <Column><Text text="{i18n>user}"/></Column>
          <Column minScreenWidth="Tablet" demandPopin="true"><Text text="{i18n>email}"/></Column>
          <Column minScreenWidth="Tablet" demandPopin="true"><Text text="{i18n>roles}"/></Column>
          <Column width="10rem" minScreenWidth="Tablet" demandPopin="true"><Text text="{i18n>status}"/></Column>
          <Column width="11rem" minScreenWidth="Desktop" demandPopin="true"><Text text="{i18n>lastLogin}"/></Column>
          <Column width="10rem" hAlign="End"><Text text=""/></Column>
        </columns>
        <items>
          <ColumnListItem>
            <cells>
              <ObjectIdentifier title="{id}" text="{name}"/>
              <Text text="{email}"/>
              <Text text="{path: 'roles', formatter: '.joinRoles'}"/>
              <ObjectStatus text="{parts: ['locked', 'mustChangePassword'], formatter: '.statusText'}" state="{parts: ['locked', 'mustChangePassword'], formatter: '.statusState'}"/>
              <Text text="{path: 'lastLogin', formatter: '.formatDate'}"/>
              <HBox justifyContent="End">
                <Button icon="sap-icon://edit" tooltip="{i18n>edit}" type="Transparent" press=".onEdit"/>
                <Button icon="sap-icon://key" tooltip="{i18n>resetPassword}" type="Transparent" press=".onReset"/>
                <Button icon="{= \${locked} ? 'sap-icon://unlocked' : 'sap-icon://locked' }" tooltip="{= \${locked} ? \${i18n>unlock} : \${i18n>lock} }" type="Transparent" press=".onToggleLock" enabled="{= \${id} !== \${/me} }"/>
                <Button icon="sap-icon://delete" tooltip="{i18n>delete}" type="Transparent" press=".onDelete" enabled="{= \${id} !== \${/me} }"/>
              </HBox>
            </cells>
          </ColumnListItem>
        </items>
      </Table>
    </content>
    <dependents>
      <Dialog id="userDialog" title="{= \${/edit/create} ? \${i18n>createUser} : \${/edit/title} }" contentWidth="30rem">
        <content>
          <VBox class="sapUiSmallMargin">
            <Label text="{i18n>user}" labelFor="userId" required="true" visible="{/edit/create}"/>
            <Input id="userId" value="{/edit/id}" visible="{/edit/create}" maxLength="64"/>
            <Label text="{i18n>name}" labelFor="userName"/>
            <Input id="userName" value="{/edit/name}"/>
            <Label text="{i18n>email}" labelFor="userEmail"/>
            <Input id="userEmail" value="{/edit/email}" type="Email"/>
            <Label text="{i18n>timeZone}" labelFor="userTimeZone"/>
            <Input id="userTimeZone" value="{/edit/timeZone}" placeholder="{i18n>timeZonePlaceholder}"/>
            <Label text="{i18n>roles}" labelFor="userRoles"/>
            <MultiComboBox id="userRoles" selectedKeys="{/edit/roles}" width="100%" items="{path: '/roles', templateShareable: false}">
              <core:Item key="{}" text="{}"/>
            </MultiComboBox>
            <Label text="{i18n>claims}" labelFor="userClaims"/>
            <TextArea id="userClaims" value="{/edit/claims}" rows="3" width="100%" placeholder="{i18n>claimsHelp}"/>
          </VBox>
        </content>
        <beginButton><Button id="saveUser" text="{i18n>save}" type="Emphasized" press=".onSave"/></beginButton>
        <endButton><Button text="{i18n>cancel}" press=".onCloseDialog"/></endButton>
      </Dialog>
      <Dialog id="passwordDialog" title="{/password/title}" contentWidth="26rem">
        <content>
          <VBox class="sapUiSmallMargin">
            <Label text="{i18n>newPassword}" labelFor="temporaryPassword"/>
            <Input id="temporaryPassword" value="{/password/value}" editable="false"/>
            <Text text="{i18n>passwordInfo}" class="sapUiSmallMarginTop"/>
          </VBox>
        </content>
        <endButton><Button id="closePassword" text="{i18n>close}" press=".onCloseDialog"/></endButton>
      </Dialog>
    </dependents>
  </Page>
</mvc:View>
`;

export const USERS_CONTROLLER = `sap.ui.define([
  "sap/ui/core/mvc/Controller",
  "sap/ui/core/format/DateFormat",
  "sap/ui/model/Filter",
  "sap/ui/model/FilterOperator",
  "sap/m/MessageBox",
  "sap/m/MessageToast",
  "rapt/users/controller/texts"
], function (Controller, DateFormat, Filter, FilterOperator, MessageBox, MessageToast, texts) {
  "use strict";

  var API = "/identity/admin/users";
  var oDateFormat = DateFormat.getDateTimeInstance({ style: "medium" });

  return Controller.extend("rapt.users.controller.Users", {
    onInit: function () {
      this._load();
    },

    _model: function () {
      return this.getOwnerComponent().getModel();
    },

    /** A call of the administration API: the JSON answer, or an error with its message. */
    _call: function (sMethod, sPath, oBody) {
      var oInit = { method: sMethod, credentials: "same-origin", headers: { accept: "application/json" } };
      if (oBody !== undefined) {
        oInit.headers["content-type"] = "application/json";
        oInit.body = JSON.stringify(oBody);
      }
      return fetch(API + sPath, oInit).then(function (oResponse) {
        if (oResponse.status === 204) {
          return {};
        }
        return oResponse.json().catch(function () { return {}; }).then(function (oJson) {
          if (!oResponse.ok) {
            throw new Error((oJson.error && oJson.error.message) || ("HTTP " + oResponse.status));
          }
          return oJson;
        });
      });
    },

    _load: function () {
      var that = this;
      var oModel = this._model();
      oModel.setProperty("/busy", true);
      return this._call("GET", "").then(function (oResult) {
        oModel.setProperty("/users", oResult.users);
        oModel.setProperty("/roles", oResult.roles);
        oModel.setProperty("/me", oResult.me);
        oModel.setProperty("/error", "");
      }).catch(function (oError) {
        oModel.setProperty("/error", oError.message);
      }).then(function () {
        oModel.setProperty("/busy", false);
        that.onSearch();
      });
    },

    _fail: function (oError) {
      MessageBox.error(oError.message);
    },

    onHome: function () {
      window.location.href = "/";
    },

    onCloseMessage: function () {
      this._model().setProperty("/error", "");
    },

    onSearch: function () {
      var sQuery = (this.byId("search").getValue() || "").trim();
      var oBinding = this.byId("usersTable").getBinding("items");
      if (!oBinding) {
        return;
      }
      oBinding.filter(sQuery === "" ? [] : [new Filter({
        filters: ["id", "name", "email"].map(function (sPath) { return new Filter(sPath, FilterOperator.Contains, sQuery); }),
        and: false
      })]);
    },

    joinRoles: function (aRoles) {
      return (aRoles || []).join(", ");
    },

    statusText: function (bLocked, bNew) {
      return bLocked ? texts("locked") : bNew ? texts("newPassword") : texts("active");
    },

    statusState: function (bLocked, bNew) {
      return bLocked ? "Error" : bNew ? "Warning" : "Success";
    },

    formatDate: function (sValue) {
      return sValue ? oDateFormat.format(new Date(sValue)) : texts("never");
    },

    _user: function (oEvent) {
      return oEvent.getSource().getBindingContext().getObject();
    },

    /** The claims as lines "name: value, value". */
    _claimsText: function (oAttributes) {
      return Object.keys(oAttributes || {}).map(function (sKey) {
        return sKey + ": " + oAttributes[sKey].join(", ");
      }).join("\\n");
    },

    _claims: function (sText) {
      var oResult = {};
      var bValid = true;
      (sText || "").split("\\n").forEach(function (sLine) {
        if (sLine.trim() === "") {
          return;
        }
        var iColon = sLine.indexOf(":");
        if (iColon <= 0) {
          bValid = false;
          return;
        }
        oResult[sLine.slice(0, iColon).trim()] = sLine.slice(iColon + 1).split(",").map(function (s) { return s.trim(); }).filter(function (s) { return s !== ""; });
      });
      return bValid ? oResult : null;
    },

    onCreate: function () {
      this._model().setProperty("/edit", { create: true, id: "", name: "", email: "", timeZone: "", roles: [], claims: "" });
      this.byId("userDialog").open();
    },

    onEdit: function (oEvent) {
      var oUser = this._user(oEvent);
      var oModel = this._model();
      // roles the launchpad does not know are kept and offered
      var aRoles = oModel.getProperty("/roles").slice();
      oUser.roles.forEach(function (sRole) {
        if (aRoles.indexOf(sRole) < 0) {
          aRoles.push(sRole);
        }
      });
      oModel.setProperty("/roles", aRoles);
      oModel.setProperty("/edit", {
        create: false, id: oUser.id, title: texts("editUser", [oUser.id]), name: oUser.name || "", email: oUser.email || "", timeZone: oUser.timeZone || "",
        roles: oUser.roles.slice(), claims: this._claimsText(oUser.attributes)
      });
      this.byId("userDialog").open();
    },

    onSave: function () {
      var that = this;
      var oEdit = this._model().getProperty("/edit");
      var oClaims = this._claims(oEdit.claims);
      if (oClaims === null) {
        MessageBox.error(texts("claimsInvalid"));
        return;
      }
      var oBody = { name: oEdit.name, email: oEdit.email, timeZone: oEdit.timeZone, roles: this.byId("userRoles").getSelectedKeys(), attributes: oClaims };
      var oCall;
      if (oEdit.create) {
        oBody.id = oEdit.id;
        oCall = this._call("POST", "", oBody).then(function (oResult) {
          that._showPassword(oResult.user.id, oResult.password);
        });
      } else {
        oCall = this._call("PATCH", "/" + encodeURIComponent(oEdit.id), oBody).then(function () {
          MessageToast.show(texts("saved"));
        });
      }
      oCall.then(function () {
        that.byId("userDialog").close();
        return that._load();
      }).catch(this._fail.bind(this));
    },

    _showPassword: function (sUser, sPassword) {
      this._model().setProperty("/password", { title: texts("passwordOf", [sUser]), value: sPassword });
      this.byId("passwordDialog").open();
    },

    onReset: function (oEvent) {
      var that = this;
      var oUser = this._user(oEvent);
      MessageBox.confirm(texts("confirmReset", [oUser.id]), {
        onClose: function (sAction) {
          if (sAction !== MessageBox.Action.OK) {
            return;
          }
          that._call("POST", "/" + encodeURIComponent(oUser.id) + "/password", {}).then(function (oResult) {
            that._showPassword(oUser.id, oResult.password);
            return that._load();
          }).catch(that._fail.bind(that));
        }
      });
    },

    onToggleLock: function (oEvent) {
      var that = this;
      var oUser = this._user(oEvent);
      this._call("PATCH", "/" + encodeURIComponent(oUser.id), { locked: !oUser.locked }).then(function () {
        MessageToast.show(texts("saved"));
        return that._load();
      }).catch(this._fail.bind(this));
    },

    onDelete: function (oEvent) {
      var that = this;
      var oUser = this._user(oEvent);
      MessageBox.confirm(texts("confirmDelete", [oUser.id]), {
        emphasizedAction: MessageBox.Action.OK,
        onClose: function (sAction) {
          if (sAction !== MessageBox.Action.OK) {
            return;
          }
          that._call("DELETE", "/" + encodeURIComponent(oUser.id)).then(function () {
            MessageToast.show(texts("deleted"));
            return that._load();
          }).catch(that._fail.bind(that));
        }
      });
    },

    onCloseDialog: function (oEvent) {
      oEvent.getSource().getParent().close();
    }
  });
});
`;

/** The files of the app, under `users/` of a `ui/` folder. */
export function usersAppFiles(textsModule: (namespace: string) => string, i18nFiles: (texts: Record<string, UiText>) => Array<{ path: string; content: string }>): Array<{ path: string; content: string }> {
  return [
    { path: "users/index.html", content: USERS_INDEX_HTML },
    { path: "users/manifest.json", content: USERS_MANIFEST },
    { path: "users/Component.js", content: USERS_COMPONENT },
    { path: "users/view/Users.view.xml", content: USERS_VIEW },
    { path: "users/controller/Users.controller.js", content: USERS_CONTROLLER },
    { path: "users/controller/texts.js", content: textsModule("rapt.users") },
    ...i18nFiles(USERS_TEXTS).map((f) => ({ path: `users/${f.path}`, content: f.content })),
  ];
}
