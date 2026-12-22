/**
 * The texts of the generated UI and of the launchpad, in English and in French (decision D127):
 * written to `i18n/i18n.properties` (English, the fallback) and `i18n/i18n_fr.properties`, read by
 * the views (`{i18n>key}`) and by the controllers (the `texts` module). OpenUI5 picks the language
 * of the browser (or `sap-ui-language`); its own controls (dialogs, draft indicator, tables…) are
 * translated by the message bundles of OpenUI5. The French terms follow those of OpenUI5.
 */

import { ADMIN_TILE_TEXTS } from "../launchpad/admin.js";
import { USERS_TILE_TEXTS } from "../launchpad/users.js";
import { CONFIGURATIONS_TILE_TEXTS } from "../launchpad/configurations.js";

export interface UiText {
  en: string;
  fr: string;
}

/** The texts of the generated UI (`rapt.app`). */
export const APP_TEXTS: Record<string, UiText> = {
  home: { en: "Home", fr: "Accueil" },
  help: { en: "Help", fr: "Aide" },
  userName: { en: "User name: {0}", fr: "Nom d'utilisateur : {0}" },
  roles: { en: "Roles: {0}", fr: "Rôles : {0}" },
  developmentUser: { en: "Development user (no login)", fr: "Utilisateur de développement (sans connexion)" },
  signOut: { en: "Sign Out", fr: "Se déconnecter" },
  ok: { en: "OK", fr: "OK" },
  cancel: { en: "Cancel", fr: "Annuler" },
  requestFailed: { en: "The request failed", fr: "La requête a échoué" },
  // the operators of "Define Conditions" (D68)
  op_EQ: { en: "equal to", fr: "égal à" },
  op_Contains: { en: "contains", fr: "contient" },
  op_StartsWith: { en: "starts with", fr: "commence par" },
  op_EndsWith: { en: "ends with", fr: "se termine par" },
  op_BT: { en: "between", fr: "entre" },
  op_LT: { en: "less than", fr: "inférieur à" },
  op_LE: { en: "less than or equal to", fr: "inférieur ou égal à" },
  op_GT: { en: "greater than", fr: "supérieur à" },
  op_GE: { en: "greater than or equal to", fr: "supérieur ou égal à" },
  op_Empty: { en: "empty", fr: "vide" },
  op_NE: { en: "not equal to", fr: "différent de" },
  op_NotContains: { en: "does not contain", fr: "ne contient pas" },
  op_NotStartsWith: { en: "does not start with", fr: "ne commence pas par" },
  op_NotEndsWith: { en: "does not end with", fr: "ne se termine pas par" },
  op_NB: { en: "not between", fr: "pas entre" },
  op_NOTLT: { en: "not less than", fr: "pas inférieur à" },
  op_NOTLE: { en: "not less than or equal to", fr: "pas inférieur ou égal à" },
  op_NOTGT: { en: "not greater than", fr: "pas supérieur à" },
  op_NOTGE: { en: "not greater than or equal to", fr: "pas supérieur ou égal à" },
  op_NotEmpty: { en: "not empty", fr: "pas vide" },
  enterValidValue: { en: "Enter a valid value", fr: "Saisissez une valeur valide" },
  removeCondition: { en: "Remove Condition", fr: "Supprimer la condition" },
  add: { en: "Add", fr: "Ajouter" },
  searchAndSelect: { en: "Search and Select", fr: "Rechercher et sélectionner" },
  defineConditions: { en: "Define Conditions", fr: "Définir des conditions" },
  selectedItemsAndConditions: { en: "Selected Items and Conditions ({0})", fr: "Éléments sélectionnés et conditions ({0})" },
  noData: { en: "No data", fr: "Aucune donnée" },
  noDataFound: { en: "No data found", fr: "Aucune donnée trouvée" },
  noDataFoundHint: { en: "Try changing your search or filter criteria.", fr: "Essayez de modifier vos critères de recherche ou de filtre." },
  newObject: { en: "New Object", fr: "Nouvel objet" },
  unnamedObject: { en: "Unnamed Object", fr: "Objet sans nom" },
  // list report
  search: { en: "Search", fr: "Rechercher" },
  filteredBy: { en: "Filtered By: {0}", fr: "Filtré par : {0}" },
  none: { en: "None", fr: "Aucun" },
  go: { en: "Go", fr: "Lancer" },
  clear: { en: "Clear", fr: "Effacer" },
  standardVariant: { en: "Standard", fr: "Standard" },
  adaptFilters: { en: "Adapt Filters", fr: "Adapter les filtres" },
  adaptFiltersCount: { en: "Adapt Filters ({0})", fr: "Adapter les filtres ({0})" },
  enterValidCondition: { en: "Enter a valid value or condition (=, !=, >, >=, <, <=, a...b, *x*)", fr: "Saisissez une valeur ou une condition valide (=, !=, >, >=, <, <=, a...b, *x*)" },
  fillInFilter: { en: "Fill in this filter", fr: "Renseignez ce filtre" },
  columns: { en: "Columns", fr: "Colonnes" },
  sort: { en: "Sort", fr: "Tri" },
  viewSettings: { en: "View Settings", fr: "Paramètres de la vue" },
  viewNotSaved: { en: "The view could not be saved", fr: "La vue n'a pas pu être sauvegardée" },
  editingStatus: { en: "Editing Status", fr: "Statut de traitement" },
  all: { en: "All", fr: "Tous" },
  ownDraft: { en: "Own Draft", fr: "Brouillon personnel" },
  lockedByAnotherUser: { en: "Locked by Another User", fr: "Verrouillé par un autre utilisateur" },
  unsavedByAnotherUser: { en: "Unsaved Changes by Another User", fr: "Modifications non sauvegardées d'un autre utilisateur" },
  noChanges: { en: "No Changes", fr: "Aucune modification" },
  yes: { en: "Yes", fr: "Oui" },
  no: { en: "No", fr: "Non" },
  create: { en: "Create", fr: "Créer" },
  delete: { en: "Delete", fr: "Supprimer" },
  edit: { en: "Edit", fr: "Modifier" },
  save: { en: "Save", fr: "Sauvegarder" },
  chartAndTable: { en: "Chart and table", fr: "Graphique et tableau" },
  chart: { en: "Chart", fr: "Graphique" },
  table: { en: "Table", fr: "Tableau" },
  tableSettings: { en: "Table settings", fr: "Paramètres du tableau" },
  // D143: export to spreadsheet
  export: { en: "Export", fr: "Exporter" },
  exportAs: { en: "Export As...", fr: "Exporter sous..." },
  exportToSpreadsheet: { en: "Export to Spreadsheet", fr: "Exporter vers le tableur" },
  fileName: { en: "File Name", fr: "Nom du fichier" },
  includeFilterSettings: { en: "Include filter settings", fr: "Inclure les paramètres de filtre" },
  filters: { en: "Filters", fr: "Filtres" },
  close: { en: "Close", fr: "Fermer" },
  exportFinished: { en: "The export is finished.", fr: "L'export est terminé." },
  exportFailed: { en: "The export failed: {0}", fr: "L'export a échoué : {0}" },
  deleteObject: { en: "Delete this object?", fr: "Supprimer cet objet ?" },
  objectDeleted: { en: "Object deleted", fr: "Objet supprimé" },
  deleteObjects: { en: "Delete the {0} selected objects?", fr: "Supprimer les {0} objets sélectionnés ?" },
  objectsDeleted: { en: "Objects deleted", fr: "Objets supprimés" },
  actionNotApplicable: {
    en: "The action can't be performed on {0} of the {1} selected objects. Continue with the remaining objects?",
    fr: "L'action ne peut pas être exécutée pour {0} des {1} objets sélectionnés. Continuer avec les autres objets ?",
  },
  actionDone: { en: "{0}: done", fr: "{0} : effectué" },
  // object page
  generalInformation: { en: "General Information", fr: "Informations générales" },
  // attachments (D133)
  attachment: { en: "Open", fr: "Ouvrir" },
  upload: { en: "Upload", fr: "Charger" },
  removeAttachment: { en: "Remove", fr: "Supprimer" },
  noAttachment: { en: "None", fr: "Aucun" },
  fillInField: { en: "Fill in this field", fr: "Renseignez cette zone" },
  enterValidValueOf: { en: "Enter a valid value: {0} is not in {1}", fr: "Saisissez une valeur valide : {0} ne figure pas dans {1}" },
  editingTogether: { en: "Editing together:", fr: "En cours de traitement par :" },
  invite: { en: "Invite", fr: "Inviter" },
  inviteUsers: { en: "Invite Users", fr: "Inviter des utilisateurs" },
  userInvited: { en: "{0} can now edit the draft", fr: "{0} peut maintenant modifier le brouillon" },
  draftEndedByOther: { en: "Another user has saved or discarded this draft. The current version is displayed.", fr: "Un autre utilisateur a sauvegardé ou rejeté ce brouillon. La version actuelle est affichée." },
  draftDiscardedByOther: { en: "Another user has discarded this draft.", fr: "Un autre utilisateur a rejeté ce brouillon." },
  user: { en: "User", fr: "Utilisateur" },
  userId: { en: "User ID", fr: "ID utilisateur" },
  keepDraftQuestion: { en: "Do you want to keep the draft of your changes?", fr: "Voulez-vous conserver le brouillon de vos modifications ?" },
  leavePage: { en: "Leave Page", fr: "Quitter la page" },
  keepDraft: { en: "Keep Draft", fr: "Conserver le brouillon" },
  discardDraft: { en: "Discard Draft", fr: "Rejeter le brouillon" },
  discard: { en: "Discard", fr: "Rejeter" },
  draftDiscarded: { en: "Draft discarded", fr: "Brouillon rejeté" },
  discardChanges: { en: "Discard the changes?", fr: "Rejeter les modifications ?" },
  discardAllChanges: { en: "Discard all changes?", fr: "Rejeter toutes les modifications ?" },
  discardThisDraft: { en: "Discard this draft?", fr: "Rejeter ce brouillon ?" },
  objectCreated: { en: "Object created", fr: "Objet créé" },
  changesSaved: { en: "Changes saved", fr: "Modifications sauvegardées" },
  // D146: the change history of the object page (enhanced mode)
  changeHistory: { en: "Change History", fr: "Historique des modifications" },
  noChangeDocuments: { en: "No changes", fr: "Aucune modification" },
  changedOn: { en: "Changed On", fr: "Modifié le" },
  changedBy: { en: "Changed By", fr: "Modifié par" },
  changedObject: { en: "Object", fr: "Objet" },
  changedField: { en: "Field", fr: "Zone" },
  changeType: { en: "Change", fr: "Modification" },
  oldValue: { en: "Old Value", fr: "Ancienne valeur" },
  newValue: { en: "New Value", fr: "Nouvelle valeur" },
  changeCreated: { en: "Created", fr: "Créé" },
  changeUpdated: { en: "Changed", fr: "Modifié" },
  changeDeleted: { en: "Deleted", fr: "Supprimé" },
  refresh: { en: "Refresh", fr: "Actualiser" },
  // D137: the bell of the shell bar
  notifications: { en: "Notifications", fr: "Notifications" },
  noNotifications: { en: "No notifications", fr: "Aucune notification" },
  markAllAsRead: { en: "Mark All as Read", fr: "Tout marquer comme lu" },
  notificationActionDone: { en: "Done", fr: "Effectué" },
  notificationActionFailed: { en: "The action failed", fr: "L'action a échoué" },
  noApplicationForNotification: { en: "No application of the launchpad for this notification", fr: "Aucune application du launchpad pour cette notification" },
};

/** The texts of the launchpad (`rapt.launchpad`). */
export const LAUNCHPAD_TEXTS: Record<string, UiText> = {
  home: APP_TEXTS["home"] as UiText,
  help: APP_TEXTS["help"] as UiText,
  developmentUser: APP_TEXTS["developmentUser"] as UiText,
  signOut: APP_TEXTS["signOut"] as UiText,
  searchApps: { en: "Search for apps", fr: "Rechercher des applications" },
  page: { en: "Page", fr: "Page" },
  noApplicationForIntent: { en: "No application of the launchpad for the intent {0}", fr: "Aucune application du launchpad pour l'intention {0}" },
  noAppMatches: { en: "No app matches the search.", fr: "Aucune application ne correspond à la recherche." },
  noAppAssigned: { en: "No application is assigned to your roles.", fr: "Aucune application n'est attribuée à vos rôles." },
  notifications: APP_TEXTS["notifications"] as UiText,
  noNotifications: APP_TEXTS["noNotifications"] as UiText,
  markAllAsRead: APP_TEXTS["markAllAsRead"] as UiText,
  notificationActionDone: APP_TEXTS["notificationActionDone"] as UiText,
  notificationActionFailed: APP_TEXTS["notificationActionFailed"] as UiText,
  noApplicationForNotification: APP_TEXTS["noApplicationForNotification"] as UiText,
  // D138: the tiles of the administration apps
  ...ADMIN_TILE_TEXTS,
  ...USERS_TILE_TEXTS,
  ...CONFIGURATIONS_TILE_TEXTS,
};

/** The languages of the texts: "" (English, the fallback) and "fr". */
export const TEXT_LANGUAGES = ["", "fr"] as const;

/** A .properties value: non-ASCII characters as \uXXXX, as UI5 reads them in any encoding. */
function propertiesValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}`);
}

/** The i18n files of a set of texts: `i18n/i18n.properties` (English) and `i18n/i18n_fr.properties`. */
export function i18nFiles(texts: Record<string, UiText>): Array<{ path: string; content: string }> {
  const file = (language: "en" | "fr"): string => Object.entries(texts).map(([key, text]) => `${key}=${propertiesValue(text[language])}`).join("\n") + "\n";
  return [
    { path: "i18n/i18n.properties", content: file("en") },
    { path: "i18n/i18n_fr.properties", content: file("fr") },
  ];
}

/**
 * The `texts` module of a component (`<namespace>/controller/texts`): a function giving a text by
 * its key (and its arguments), and `ready`, the promise of the bundle, awaited by the component
 * before its views are created.
 */
export function textsModule(namespace: string): string {
  return `sap.ui.define([
  "sap/base/i18n/ResourceBundle",
  "sap/m/OverflowToolbar"
], function (ResourceBundle, OverflowToolbar) {
  "use strict";

  // D171: on a phone, OpenUI5 1.154 moves the shadow of the overflow popover of a toolbar
  // before the popover is rendered, and the error stops the opening (the button "..." does
  // nothing). Every page loads this module first: the shadow waits for the popover.
  var fnShiftPopupShadow = OverflowToolbar.prototype._shiftPopupShadow;
  if (fnShiftPopupShadow && !fnShiftPopupShadow.raptGuarded) {
    OverflowToolbar.prototype._shiftPopupShadow = function () {
      var oPopover = this._getPopover && this._getPopover();
      if (oPopover && oPopover.getDomRef()) {
        fnShiftPopupShadow.apply(this, arguments);
      }
    };
    OverflowToolbar.prototype._shiftPopupShadow.raptGuarded = true;
  }

  var oBundle;

  /**
   * A text of the UI in the language of the user (D127): English, French. D175: its arguments
   * replace {0}, {1}... as they are, without the MessageFormat of the bundle, for which an
   * apostrophe starts a quotation (the French "d'utilisateur : {0}" lost {0}).
   */
  function texts(sKey, aArgs) {
    var sText = oBundle ? oBundle.getText(sKey) : sKey;
    return aArgs ? sText.replace(/\\{(\\d+)\\}/g, function (sMatch, sIndex) {
      return aArgs[sIndex] === undefined ? sMatch : String(aArgs[sIndex]);
    }) : sText;
  }

  texts.ready = ResourceBundle.create({ bundleName: "${namespace}.i18n.i18n", supportedLocales: ${JSON.stringify(TEXT_LANGUAGES)}, fallbackLocale: "", async: true }).then(function (oLoaded) {
    oBundle = oLoaded;
    return oLoaded;
  });

  return texts;
});
`;
}
