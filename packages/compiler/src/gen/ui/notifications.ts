/**
 * The bell of the shell bar (decision D137): the launchpad notifications of the applications of
 * the user (`notifications` of `/launchpad/config`: `<service path>$notifications`), in the
 * launchpad and in an application opened behind it. A popover lists them (NotificationListItem of
 * sap.m): pressed, a notification is marked as read and opens the application of its intent
 * (the tiles of the launchpad, as D132); its buttons are the actions of its provider; closed, it
 * is dismissed. The number of the notifications not read is read again every minute.
 */

/** The `notifications` module of a component (`<namespace>/controller/notifications`), ES5. */
export function notificationsModule(namespace: string): string {
  const path = namespace.replace(/\./g, "/");
  return `sap.ui.define([
  "sap/m/ResponsivePopover",
  "sap/m/List",
  "sap/m/NotificationListItem",
  "sap/m/Button",
  "sap/m/MessageToast",
  "sap/ui/core/format/DateFormat",
  "${path}/controller/texts"
], function (ResponsivePopover, List, NotificationListItem, Button, MessageToast, DateFormat, texts) {
  "use strict";

  var PRIORITIES = { HIGH: "High", MEDIUM: "Medium", LOW: "Low" };
  var BUTTON_TYPES = { POSITIVE: "Accept", NEGATIVE: "Reject" };
  var REFRESH = 60000;

  /**
   * The URL of the application of an intent among the tiles of the launchpad (D132): the tile of
   * the semantic object and the action (none: the first one of the semantic object), with the
   * parameters of the notification before the hash of its target.
   */
  function intentTarget(aGroups, oNavigation) {
    var aTiles = [];
    (aGroups || []).forEach(function (oGroup) {
      aTiles = aTiles.concat(oGroup.tiles || []);
    });
    var sObject = oNavigation.semanticObject;
    var sAction = oNavigation.action || "";
    var oTile = aTiles.find(function (t) {
      var sIntent = String(t.intent || "").split("?")[0];
      return t.target && (sAction ? sIntent === sObject + "-" + sAction : sIntent.indexOf(sObject + "-") === 0);
    });
    if (!oTile) {
      return undefined;
    }
    var oParameters = new URLSearchParams();
    var mParameters = oNavigation.parameters || {};
    Object.keys(mParameters).forEach(function (sName) {
      oParameters.append(sName, mParameters[sName]);
    });
    var sQuery = oParameters.toString();
    var iHash = oTile.target.indexOf("#");
    var sBase = iHash < 0 ? oTile.target : oTile.target.slice(0, iHash);
    return {
      url: sBase + (sQuery ? (sBase.indexOf("?") < 0 ? "?" : "&") + sQuery : "") + (iHash < 0 ? "" : oTile.target.slice(iHash)),
      external: !!oTile.external
    };
  }

  function Bell(oShellBar, oConfig) {
    var that = this;
    this._oShellBar = oShellBar;
    this._oConfig = oConfig;
    this._aItems = [];
    this._mTokens = {};
    oShellBar.setShowNotifications(true);
    oShellBar.attachNotificationsPressed(function (oEvent) {
      that.open(oEvent.getParameter("button"));
    });
    this.load();
    setInterval(function () {
      if (document.visibilityState === "visible") {
        that.load();
      }
    }, REFRESH);
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") {
        that.load();
      }
    });
  }

  /** The notifications of every application, the most recent first; an application that fails has none. */
  Bell.prototype.load = function () {
    var that = this;
    return Promise.all(this._oConfig.notifications.map(function (sSource) {
      return fetch(sSource, { credentials: "same-origin", headers: { accept: "application/json" } })
        .then(function (oResponse) { return oResponse.ok ? oResponse.json() : { value: [], unread: 0 }; })
        .catch(function () { return { value: [], unread: 0 }; })
        .then(function (oResult) {
          (oResult.value || []).forEach(function (oItem) {
            oItem.source = sSource;
          });
          return oResult;
        });
    })).then(function (aResults) {
      var iUnread = 0;
      var aItems = [];
      aResults.forEach(function (oResult) {
        iUnread += oResult.unread || 0;
        aItems = aItems.concat(oResult.value || []);
      });
      aItems.sort(function (a, b) {
        return a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0;
      });
      that._aItems = aItems;
      that._oShellBar.setNotificationsNumber(iUnread > 0 ? String(iUnread) : "");
      that._render();
    });
  };

  /** A request changing the notifications of an application, with its CSRF token. */
  Bell.prototype._post = function (sSource, oBody, bRetry) {
    var that = this;
    var pToken = this._mTokens[sSource] ? Promise.resolve(this._mTokens[sSource]) : fetch(sSource, { method: "HEAD", credentials: "same-origin", headers: { "x-csrf-token": "Fetch" } })
      .then(function (oResponse) {
        that._mTokens[sSource] = oResponse.headers.get("x-csrf-token") || "";
        return that._mTokens[sSource];
      });
    return pToken.then(function (sToken) {
      return fetch(sSource, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", accept: "application/json", "x-csrf-token": sToken },
        body: JSON.stringify(oBody)
      });
    }).then(function (oResponse) {
      if (oResponse.status === 403 && !bRetry) {
        delete that._mTokens[sSource];
        return that._post(sSource, oBody, true);
      }
      return oResponse;
    });
  };

  Bell.prototype.open = function (oButton) {
    var that = this;
    if (!this._oPopover) {
      this._oList = new List("notificationList", { noDataText: texts("noNotifications"), showSeparators: "None" });
      this._oPopover = new ResponsivePopover("notificationsPopover", {
        title: texts("notifications"),
        placement: "Bottom",
        contentWidth: "26rem",
        content: [this._oList],
        endButton: new Button("notificationsReadAll", {
          text: texts("markAllAsRead"),
          press: function () {
            Promise.all(that._oConfig.notifications.map(function (sSource) {
              return that._post(sSource, { operation: "read" });
            })).then(function () { that.load(); });
          }
        })
      });
      this._oShellBar.addDependent(this._oPopover);
    }
    this._render();
    this._oPopover.openBy(oButton);
    this.load();
  };

  Bell.prototype._render = function () {
    var that = this;
    if (!this._oList) {
      return;
    }
    var oFormat = DateFormat.getDateTimeInstance({ style: "medium" });
    this._oList.destroyItems();
    this._aItems.forEach(function (oItem) {
      var oListItem = new NotificationListItem({
        title: oItem.title,
        description: [oItem.subtitle, oItem.description].filter(function (s) { return !!s; }).join("\\n"),
        datetime: oFormat.format(new Date(oItem.createdAt)),
        unread: !oItem.isRead,
        priority: PRIORITIES[oItem.priority] || "None",
        showCloseButton: true,
        close: function () {
          that._post(oItem.source, { operation: "dismiss", id: oItem.id }).then(function () { that.load(); });
        },
        press: function () {
          that._open(oItem);
        }
      });
      if (oItem.actor) {
        oListItem.setAuthorName(oItem.actor.name);
        if (oItem.actor.imageUrl) {
          oListItem.setAuthorPicture(oItem.actor.imageUrl);
        }
      }
      (oItem.actions || []).forEach(function (oAction) {
        oListItem.addButton(new Button({
          text: oAction.text,
          type: BUTTON_TYPES[oAction.nature] || "Default",
          press: function () {
            that._post(oItem.source, { operation: "action", id: oItem.id, action: oAction.key })
              .then(function (oResponse) { return oResponse.json().catch(function () { return {}; }); })
              .then(function (oResult) {
                MessageToast.show(oResult.message || texts(oResult.success ? "notificationActionDone" : "notificationActionFailed"));
                that.load();
              });
          }
        }));
      });
      that._oList.addItem(oListItem);
    });
  };

  /** A notification pressed: read, then the application of its intent. */
  Bell.prototype._open = function (oItem) {
    var that = this;
    var pRead = oItem.isRead ? Promise.resolve() : this._post(oItem.source, { operation: "read", id: oItem.id });
    pRead.then(function () {
      if (!oItem.navigation) {
        return that.load();
      }
      var oTarget = intentTarget(that._oConfig.groups, oItem.navigation);
      if (!oTarget) {
        MessageToast.show(texts("noApplicationForNotification"));
        return that.load();
      }
      that._oPopover.close();
      if (oTarget.external) {
        window.open(oTarget.url, "_blank", "noopener");
      } else {
        window.location.assign(oTarget.url);
      }
      return undefined;
    });
  };

  return {
    /** The bell of a shell bar for the notifications of a launchpad configuration; none without any. */
    attach: function (oShellBar, oConfig) {
      if (!oShellBar || !oConfig || !oConfig.notifications || oConfig.notifications.length === 0 || oShellBar.data("raptNotifications")) {
        return undefined;
      }
      oShellBar.data("raptNotifications", true);
      return new Bell(oShellBar, oConfig);
    },
    intentTarget: intentTarget
  };
});
`;
}
