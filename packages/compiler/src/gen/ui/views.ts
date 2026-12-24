/**
 * XML views of the generated UI (OpenUI5 freestyle, decision D10): one List Report per root
 * entity set (sap.f.DynamicPage, filter fields, sap.m.Table) and one Object Page per entity set
 * (sap.uxap.ObjectPageLayout, header actions, forms and child tables).
 */

import { GENERAL_SECTION, type UiAction, type UiCard, type UiField, type UiIntent, type UiLayout, type UiPage, type UiPageExtension, type UiPosition, type UiSection, type UiTable, type UiValueHelp } from "./layout.js";

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Safe id of a property or action name. */
const idOf = (name: string): string => name.replace(/[^A-Za-z0-9_]/g, "_");

/** `editable` of a field in an object page or a child table. */
function editable(field: UiField): string {
  if (field.computed) {
    return "false";
  }
  const conditions = ["${ui>/editMode}"];
  if (field.immutable) {
    conditions.push("${ui>/createMode}");
  }
  if (field.updateOnly === true) {
    conditions.push("!${ui>/createMode}");
  }
  if (field.dynamic) {
    // %{…}: the value itself; ${…} would give the text formatted by the OData type ("1")
    conditions.push(`%{__FieldControl/${field.property}} !== 1`);
  }
  return esc(`{= ${conditions.join(" && ")} }`);
}

/**
 * The label of the member of an enumeration type (D55), as an expression binding: the raw value
 * (%{…}) is the member name.
 */
function enumText(field: UiField): string {
  const value = `%{${field.property}}`;
  const cases = (field.options ?? []).map((o) => `${value} === '${o.key.replace(/'/g, "\\'")}' ? '${o.text.replace(/'/g, "\\'")}' : `).join("");
  return esc(`{= ${cases}${value} }`);
}

/** The binding of an enumeration value: a string, the OData type of the member names. */
function enumValue(field: UiField): string {
  return esc(`{ path: '${field.property}', type: 'sap.ui.model.odata.type.String' }`);
}

function enumItems(field: UiField, empty: boolean): string {
  return `${empty ? `<core:Item key="" text=""/>` : ""}${(field.options ?? []).map((o) => `<core:Item key="${esc(o.key)}" text="${esc(o.text)}"/>`).join("")}`;
}

/** The state of a criticality (0 neutral, 1 negative, 2 critical, 3 positive), as an expression (D57). */
function criticalityState(field: UiField): string {
  const c = `%{${field.criticality ?? ""}}`;
  return esc(`{= ${c} === 1 ? 'Error' : ${c} === 2 ? 'Warning' : ${c} === 3 ? 'Success' : ${c} === 5 ? 'Information' : 'None' }`);
}

/**
 * D176: the icon of a criticality, as SAP Fiori elements shows it with the state (UI.CriticalityType,
 * `criticalityRepresentation` WithIcon by default).
 */
function criticalityIcon(field: UiField): string {
  const c = `%{${field.criticality ?? ""}}`;
  return esc(
    `{= ${c} === 1 ? 'sap-icon://error' : ${c} === 2 ? 'sap-icon://alert' : ${c} === 3 ? 'sap-icon://sys-enter-2' : ${c} === 5 ? 'sap-icon://information' : '' }`,
  );
}

/** D176: an empty value shows "–", as in SAP Fiori elements (emptyIndicatorMode). */
const EMPTY = ` emptyIndicatorMode="On"`;

/** The value with its text (`@ObjectModel.text.element`, `@UI.textArrangement`, D57). */
function valueText(field: UiField): string {
  if (field.kind === "enum") {
    return enumText(field);
  }
  const text = field.text;
  if (text === undefined || text.arrangement === "TextSeparate") {
    return `{${field.property}}`;
  }
  const v = `\${${field.property}}`;
  const t = `\${${text.property}}`;
  switch (text.arrangement) {
    case "TextOnly":
      return esc(`{= ${t} ? ${t} : ${v} }`);
    case "TextLast":
      return esc(`{= ${t} ? ${v} + ' (' + ${t} + ')' : ${v} }`);
    default:
      return esc(`{= ${t} ? ${t} + ' (' + ${v} + ')' : ${v} }`);
  }
}

/**
 * A display control: numbers, check boxes, links (e-mail, phone, URL), statuses with their
 * criticality, texts. `extra`: attributes (id, visibility).
 */
/**
 * An attachment (D133): a link opening its content (its file name), and in an object page the
 * buttons uploading and removing it, in edit mode of a draft, in display mode otherwise.
 */
function streamControl(field: UiField, extra: string, upload: boolean): string {
  // (an instance annotation: of type any, else the type Raw of the V4 model refuses to format it)
  const link = `\${path: '${field.property}@odata.mediaReadLink', targetType: 'any'}`;
  const name = field.stream?.fileName === undefined ? "" : `\${${field.stream.fileName}} || `;
  const data = `<customData><core:CustomData key="property" value="${esc(field.property)}"/></customData>`;
  const when = field.stream?.draft === true ? "${ui>/editMode}" : "!${ui>/editMode} && %{__EntityControl/Updatable} !== false";
  const accept = field.stream?.accept === undefined ? "" : ` mimeType="${esc(field.stream.accept.join(","))}"`;
  const buttons = upload
    ? `<u:FileUploader buttonOnly="true" buttonText="{i18n>upload}" icon="sap-icon://upload" sameFilenameAllowed="true" change=".onStreamUpload"${accept} visible="${esc(`{= ${when} }`)}">${data.replace(/customData|core:CustomData/g, (t) => (t === "customData" ? "u:customData" : t))}</u:FileUploader><Button icon="sap-icon://decline" tooltip="{i18n>removeAttachment}" type="Transparent" press=".onStreamRemove" visible="${esc(`{= ${when} && !!${link} }`)}">${data}</Button>`
    : "";
  // one control for a cell, the buttons as other fields of a form element (a form takes no HBox)
  const open = `<Link${extra} text="${esc(`{= ${link} ? (${name}\${i18n>attachment}) : \${i18n>noAttachment} }`)}" enabled="${esc(`{= !!${link} }`)}" press=".onStreamOpen">${data}</Link>`;
  return `${open}${buttons}`;
}

function displayControl(field: UiField, extra: string, upload = false): string {
  if (field.kind === "stream") {
    return streamControl(field, extra, upload);
  }
  const state = field.criticality === undefined ? "" : ` state="${criticalityState(field)}"`;
  switch (field.kind) {
    case "amount":
    case "decimal":
    case "integer":
      return `<ObjectNumber${extra} number="{${field.property}}"${field.unit === undefined ? "" : ` unit="{${field.unit}}"`} emphasized="false"${state}${EMPTY}/>`;
    case "boolean": {
      // D176: Yes or No, as SAP Fiori elements shows a boolean in display mode, not a check box
      const v = `%{${field.property}}`;
      return `<Text${extra} text="${esc(`{= ${v} === true ? \${i18n>yes} : ${v} === false ? \${i18n>no} : '' }`)}"${EMPTY}/>`;
    }
    default:
      break;
  }
  if (field.link?.kind === "intent") {
    // D132: enabled when the launchpad of the user has an application for the intent
    return `<Link${extra} text="${valueText(field)}" press=".onIntentNavigation" enabled="${esc(`{= %{ui>/intents/${field.link.intent.id}} === true }`)}">${intentData(field.link.intent)}</Link>`;
  }
  if (field.link !== undefined) {
    const href =
      field.link.kind === "url" ? `{${field.link.url ?? field.property}}` : esc(`{= ${field.link.kind === "email" ? "'mailto:'" : "'tel:'"} + \${${field.property}} }`);
    return `<Link${extra} text="${valueText(field)}" href="${href}"${field.link.kind === "url" ? ' target="_blank"' : ""}/>`;
  }
  if (field.criticality !== undefined) {
    return `<ObjectStatus${extra} text="${valueText(field)}"${state}${field.criticalityWithoutIcon === true ? "" : ` icon="${criticalityIcon(field)}"`}${EMPTY}/>`;
  }
  return `<Text${extra} text="${valueText(field)}"${field.multiLine === true ? ' renderWhitespace="true"' : ""}${EMPTY}/>`;
}

/** A display control (list report cells). */
function display(field: UiField): string {
  return displayControl(field, "");
}

/** The value as text (display mode of a form or a child table). */
function text(field: UiField, id?: string): string {
  const idAttribute = id === undefined ? "" : ` id="${esc(id)}"`;
  return displayControl(field, `${idAttribute} visible="${esc("{= !${ui>/editMode} }")}"`, true);
}

/** Text in display mode, input in edit mode. */
function displayOrInput(field: UiField, id: string | undefined): string {
  if (field.computed) {
    return text(field, id === undefined ? undefined : `text_${id}`).replace(/ visible="[^"]*"/, "");
  }
  return `${text(field, id === undefined ? undefined : `text_${id}`)}${input(field, id)}`;
}

/** The element describing the values of a value help: the text element of its value, else its first text column. */
function descriptionOf(help: UiValueHelp): string | undefined {
  return help.description ?? help.columns.slice(1).find((c) => c.string)?.property;
}

/**
 * D210: an item of a drop-down list in edit mode shows what the field shows in display mode: the
 * description and the value following the text arrangement of the field; the value with the
 * description beside it for a field without a text.
 */
function dropDownItem(field: UiField, value: string, description: string | undefined): { text: string; additionalText?: string } {
  if (description === undefined) {
    return { text: `{${value}}` };
  }
  if (field.text === undefined || field.text.arrangement === "TextSeparate") {
    return { text: `{${value}}`, additionalText: `{${description}}` };
  }
  return { text: valueText({ ...field, property: value, text: { ...field.text, property: description } }) };
}

/** An input control for an object page or a child table. */
function input(field: UiField, id: string | undefined): string {
  const common = `${id === undefined ? "" : `id="${esc(id)}" `}editable="${editable(field)}" visible="{ui>/editMode}"`;
  const required = field.mandatory ? ` required="{ui>/editMode}"` : "";
  if (field.multiLine === true && field.kind === "text" && field.valueHelp === undefined) {
    return `<TextArea ${common}${required} value="{${field.property}}" rows="4" width="100%" growing="true"/>`;
  }
  switch (field.kind) {
    case "enum":
      return `<Select ${common}${required} forceSelection="false" width="100%" selectedKey="${enumValue(field)}">${enumItems(field, false)}</Select>`;
    case "boolean":
      return `<CheckBox ${common} selected="{${field.property}}"/>`;
    case "date":
      return `<DatePicker ${common}${required} value="{${field.property}}"/>`;
    case "datetime":
      return `<DateTimePicker ${common}${required} value="{${field.property}}"/>`;
    case "time":
      return `<TimePicker ${common}${required} value="{${field.property}}"/>`;
    default: {
      const help = field.valueHelp;
      const property = `<customData><core:CustomData key="property" value="${esc(field.property)}"/></customData>`;
      if (help?.fixedValues === true) {
        // a drop-down list of the values (Common.ValueListWithFixedValues)
        const description = descriptionOf(help);
        // the elements of the items and of the additional bindings
        const select = [...new Set([help.element, ...(description === undefined ? [] : [description]), ...(help.bindings ?? []).map((b) => b.element)])].join(",");
        const item = dropDownItem(field, help.element, description);
        return `<ComboBox ${common}${required} width="100%"${item.additionalText === undefined ? "" : ` showSecondaryValues="true"`} selectedKey="{${field.property}}" selectionChange=".onValueHelpChange" change=".onDropDownChange" items="${esc(`{ path: '/${help.set}', templateShareable: false, length: 500, parameters: { $select: '${select}' } }`)}"><items><core:ListItem key="{${help.element}}" text="${item.text}"${item.additionalText === undefined ? "" : ` additionalText="${item.additionalText}"`}/></items>${property}</ComboBox>`;
      }
      const check = help !== undefined && (help.validation === true || (help.bindings ?? []).some((b) => b.usage !== "filter")) ? ` change=".onValueHelpChange"` : "";
      return `<Input ${common}${required} value="{${field.property}}"${field.unit === undefined ? "" : ` description="{${field.unit}}"`}${
        help === undefined ? "/>" : ` showValueHelp="true" valueHelpRequest=".onValueHelp"${check}>${property}</Input>`
      }`;
    }
  }
}

/**
 * D175, D187: the actions of the header of an object page without draft are hidden while it is
 * edited (created): the changes are only in the browser until they are saved. With a draft they
 * stay, and run on the draft.
 */
const HIDDEN_IN_EDIT = ` visible="${esc("{= !${ui>/editMode} }")}"`;

function actionButton(action: UiAction, owner: string, scope: "object" | "list" | "table", draft = false): string {
  const inEdit = draft ? "" : HIDDEN_IN_EDIT;
  const press = `.onAction`;
  // D175: in the list, an action under instance feature control is enabled when one of the
  // selected rows allows it (their __OperationControl, read with the rows)
  const enabled =
    scope === "object" && action.dynamic && !action.static
      ? ` enabled="${esc(`{= %{__OperationControl/${action.name}} !== false }`)}"${inEdit}`
      : scope === "object"
        ? inEdit
        : action.static
          ? ""
          : action.dynamic
            ? ` enabled="${esc(`{= %{ui>/${owner}Actions/${action.name}} === true }`)}"`
            : ` enabled="{ui>/${owner}Selected}"`;
  return `<Button id="${esc(`${owner}Action_${idOf(action.name)}`)}" text="${esc(action.label)}" press="${press}"${enabled}>
            <customData><core:CustomData key="action" value="${esc(action.name)}"/><core:CustomData key="scope" value="${scope}"/><core:CustomData key="owner" value="${esc(owner)}"/></customData>
          </Button>`;
}

/** The intent of a button or a link (D132), read by support.navigateByIntent. */
function intentData(intent: UiIntent): string {
  const mapping = intent.mapping.map((m) => `${m.local}:${m.target}`).join(",");
  return `<customData><core:CustomData key="semanticObject" value="${esc(intent.semanticObject)}"/>${intent.action === undefined ? "" : `<core:CustomData key="action" value="${esc(intent.action)}"/>`}${mapping === "" ? "" : `<core:CustomData key="mapping" value="${esc(mapping)}"/>`}</customData>`;
}

/**
 * A button of intent-based navigation (D132): shown when the launchpad of the user has an
 * application for the intent, as SAP Fiori elements hides it otherwise; in the list report,
 * enabled with a selected row when it requires a context.
 */
function intentButton(intent: UiIntent, owner: "table" | "object"): string {
  const enabled = owner === "object" ? "" : intent.requiresContext ? ` enabled="{ui>/tableSelected}"` : "";
  const visible = owner === "object" ? `{= %{ui>/intents/${intent.id}} === true && !\${ui>/editMode} }` : `{= %{ui>/intents/${intent.id}} === true }`;
  return `<Button id="${esc(`${owner}Intent_${intent.id}`)}" text="${esc(intent.label)}" press=".onIntentNavigation" visible="${esc(visible)}"${enabled}${owner === "table" ? ' type="Transparent"' : ""}>
            ${intentData(intent)}
          </Button>`;
}

/**
 * Responsive columns as in Fiori Elements V4 (mdc ResponsiveTableType): the table places them
 * itself (autoPopinMode), by @UI.lineItem importance, in pop-in on a narrow screen.
 */
function popin(c: UiField): string {
  return c.importance === undefined ? "" : ` importance="${c.importance}"`;
}

/** The attributes of a sap.m.Table whose columns move in pop-in on a narrow screen. */
const responsive = `autoPopinMode="true" contextualWidth="Auto" popinLayout="Block"`;

function columns(table: UiTable): string {
  return table.columns
    .map((c) => `<Column id="${esc(`${idOf(table.set)}${table.navigation === undefined ? "" : "Child"}Col_${idOf(c.property)}`)}"${popin(c)}${c.kind === "amount" || c.kind === "decimal" || c.kind === "integer" ? ' hAlign="End"' : ""}><Text text="${esc(c.label)}"/></Column>`)
    .join("\n            ");
}

/**
 * Places the extensions among the generated items (D126), as SAP Fiori elements does: before or
 * after their anchor (a generated item or an extension placed before), else at the end (After)
 * or at the start (Before).
 */
export function place<T>(items: Array<{ id: string; item: T }>, extensions: Array<{ id: string; item: T; position?: UiPosition }>): T[] {
  const result = [...items];
  for (const extension of extensions) {
    const placement = extension.position?.placement ?? "After";
    const index = extension.position?.anchor === undefined ? -1 : result.findIndex((r) => r.id === extension.position?.anchor);
    const at = index < 0 ? (placement === "Before" ? 0 : result.length) : placement === "Before" ? index : index + 1;
    result.splice(at, 0, { id: extension.id, item: extension.item });
  }
  return result.map((r) => r.item);
}

/** An XML fragment of the project (D126), in a view: its controls get the id of the view as prefix. */
const fragment = (name: string): string => `<core:Fragment fragmentName="${esc(name)}" type="XML"/>`;

/** A custom action (D126): its handler is read from the layout by its key. */
function extensionButton(action: NonNullable<UiPageExtension["actions"]>[number], owner: "object" | "table", draft = false): string {
  const enabled = owner === "object" ? (draft ? "" : HIDDEN_IN_EDIT) : action.requiresSelection === true ? ` enabled="{ui>/tableSelected}"` : "";
  return `<Button id="${esc(`${owner}Ext_${idOf(action.key)}`)}" text="${esc(action.text)}" press=".onExtensionAction"${enabled}${owner === "table" ? ' type="Transparent"' : ""}>
            <customData><core:CustomData key="extension" value="${esc(action.key)}"/></customData>
          </Button>`;
}

/**
 * The export of a table to a spreadsheet (D143), as in SAP Fiori elements: a split button, Export
 * at once, or "Export As..." with the file name and the filter settings.
 */
function exportButton(id: string, press: string, menu: string, extra: string, data = ""): string {
  return `<MenuButton id="${id}" icon="sap-icon://excel-attachment" tooltip="{i18n>exportToSpreadsheet}" buttonMode="Split" useDefaultActionOnly="true" defaultAction="${press}" type="Transparent" ${extra}>
            ${data}
            <menu><Menu itemSelected="${menu}"><MenuItem id="${id}MenuExport" text="{i18n>export}"/><MenuItem id="${id}MenuExportAs" text="{i18n>exportAs}"><customData><core:CustomData key="exportAs" value="true"/></customData></MenuItem></Menu></menu>
          </MenuButton>`;
}

/** The control of a filter field: conditions (tokens) with their value help dialog (D68), or yes/no. */
function filterControl(f: UiField): string {
  const controlId = `filter_${idOf(f.property)}`;
  switch (f.kind) {
    case "boolean":
      return `<Select id="${controlId}" width="100%" change=".onFilterChange"><core:Item key="" text=""/><core:Item key="true" text="{i18n>yes}"/><core:Item key="false" text="{i18n>no}"/></Select>`;
    case "enum":
      return `<Select id="${controlId}" width="100%" change=".onFilterChange">${enumItems(f, true)}</Select>`;
    default:
      break;
  }
  const property = `<customData><core:CustomData key="property" value="${esc(f.property)}"/></customData>`;
  const help = f.valueHelp;
  if (help?.fixedValues === true) {
    // D177: the values of a fixed value list (Common.ValueListWithFixedValues) in a drop-down list
    // of the filter bar, as SAP Fiori elements: several values, or one with a single value filter
    const description = descriptionOf(help);
    const select = [...new Set([help.element, ...(description === undefined ? [] : [description])])].join(",");
    // D203: the values are read once the field is shown (_resumeValueLists of the controller)
    const items = esc(`{ path: '/${help.set}', suspended: true, templateShareable: false, length: 500, parameters: { $select: '${select}' } }`);
    const item = `<core:ListItem key="{${help.element}}" text="{${description ?? help.element}}"${description === undefined ? "" : ` additionalText="{${help.element}}"`}/>`;
    return f.filter?.single === true
      ? `<ComboBox id="${controlId}" width="100%" showSecondaryValues="${description !== undefined}" selectionChange=".onFilterChange" items="${items}">${item}${property}</ComboBox>`
      : `<MultiComboBox id="${controlId}" width="100%" showSecondaryValues="${description !== undefined}" selectionFinish=".onFilterChange" items="${items}">${item}${property}</MultiComboBox>`;
  }
  if (f.kind === "date" && f.filter?.single === true) {
    // D177: a date filtered on one value or one range: the semantic dates of SAP Fiori elements
    // (DynamicDateRange): today, yesterday, this week, last 7 days, a date, a range...
    const options = f.filter.expressions === "SingleValue" ? DATE_VALUE_OPTIONS : DATE_RANGE_OPTIONS;
    return `<DynamicDateRange id="${controlId}" width="100%" standardOptions="${options.join(",")}" change=".onFilterChange">${property}</DynamicDateRange>`;
  }
  return `<MultiInput id="${controlId}" width="100%"${f.filter?.single === true ? ' maxTokens="1"' : ""} submit=".onFilterSubmit" tokenUpdate=".onFilterChange" showValueHelp="true" valueHelpRequest=".onFilterValueHelp">${property}</MultiInput>`;
}

/** D177: the semantic date options of a date filtered on one value, and on one range. */
const DATE_VALUE_OPTIONS = ["DATE", "TODAY", "YESTERDAY", "TOMORROW"];
const DATE_RANGE_OPTIONS = [...DATE_VALUE_OPTIONS, "DATERANGE", "FROM", "TO", "LASTDAYS", "NEXTDAYS", "THISWEEK", "LASTWEEK", "NEXTWEEK", "THISMONTH", "LASTMONTH", "NEXTMONTH", "THISYEAR", "LASTYEAR", "NEXTYEAR"];

/**
 * The avatar of the signed-in user in the title of a page, when the application runs standalone
 * with browser sessions (D116): no shell bar above the page, as SAP Fiori elements in a
 * standalone app; behind a launchpad, its shell bar has the avatar (D37).
 */
const USER_AVATAR = `<Avatar id="userAvatar" initials="{ui>/me/user/initials}" tooltip="{ui>/me/user/name}" displaySize="XS" press=".onUserMenu" visible="{= !!\${ui>/me} }" class="sapUiTinyMarginBegin"/>`;

function listReport(page: UiPage): string {
  const list = page.list as NonNullable<UiPage["list"]>;
  const table = list.table;
  // draft (D54): the active instances and the new drafts; an edited instance shows its marker
  // D175: the operation control of the actions of the toolbar, read with the rows
  const controlled = table.actions.filter((a) => a.dynamic && !a.static).map((a) => `__OperationControl/${a.name}`);
  const parameters = [
    `$count: true`,
    ...(table.orderby === undefined ? [] : [`$orderby: '${table.orderby}'`]),
    ...(page.draft === undefined ? [] : [`$filter: 'IsActiveEntity eq true or HasActiveEntity eq false'`]),
    ...(controlled.length === 0 ? [] : [`$select: '${controlled.join(",")}'`]),
  ];
  const filters = list.filterFields
    .map((f) => `<VBox id="filterItem_${idOf(f.property)}" class="raptFilterItem" width="12rem" visible="{= %{lr>/visible/${f.property}} === true }"><Label text="${esc(f.label)}" labelFor="filter_${idOf(f.property)}"${f.filter?.mandatory === true ? ' required="true"' : ""}/>${filterControl(f)}</VBox>`)
    .join("\n          ");
  const search = list.searchable
    ? `<VBox class="raptFilterItem" width="12rem"><SearchField id="search" width="100%" search=".onSearch"/></VBox>`
    : "";
  const worklist = page.floorplan === "worklist";
  const alp = page.floorplan === "analyticalListPage";
  const chart = alp ? page.charts[0] : undefined;
  // worklist: no filter bar; the search in the toolbar, the selection variants as tabs (D53)
  const header = worklist
    ? ""
    : `<f:header>
      <f:DynamicPageHeader pinnable="true">
        <FlexBox id="filterBar" wrap="Wrap" alignItems="End" class="raptFilterBar">
          ${search}
          ${page.draft === undefined ? "" : `<VBox id="filterItem_EditingStatus" class="raptFilterItem" width="12rem"><Label text="{i18n>editingStatus}" labelFor="filter_EditingStatus"/><Select id="filter_EditingStatus" width="100%" change=".onFilterChange"><core:Item key="" text="{i18n>all}"/><core:Item key="own" text="{i18n>ownDraft}"/><core:Item key="locked" text="{i18n>lockedByAnotherUser}"/><core:Item key="unsaved" text="{i18n>unsavedByAnotherUser}"/><core:Item key="unchanged" text="{i18n>noChanges}"/></Select></VBox>`}
          ${filters}
          <HBox id="filterButtons" class="raptFilterItem raptFilterButtons">
            ${page.settings?.listReport?.liveMode === true ? "" : `<Button id="go" text="{i18n>go}" type="Emphasized" press=".onSearch"/>`}
            ${page.settings?.listReport?.showClearButton === true ? `<Button id="clearFilters" text="{i18n>clear}" type="Transparent" press=".onClearFilters" class="sapUiTinyMarginBegin"/>` : ""}
            <Button id="adaptFilters" text="{= \${lr>/active} > 0 ? \${i18n>adaptFilters} + ' (' + \${lr>/active} + ')' : \${i18n>adaptFilters} }" type="Transparent" press=".onAdaptFilters" class="sapUiTinyMarginBegin"/>
          </HBox>
        </FlexBox>
      </f:DynamicPageHeader>
    </f:header>`;
  const tabs =
    worklist && page.selectionVariants.length > 0
      ? `<IconTabHeader id="worklistTabs" mode="Inline" select=".onWorklistTab" selectedKey="all">
          <items>
            <IconTabFilter key="all" text="{i18n>all}" count="{lr>/tabCounts/all}"/>
            ${page.selectionVariants.map((v) => `<IconTabFilter key="${esc(v.key)}" text="${esc(v.text)}" count="{lr>/tabCounts/${esc(v.key)}}"/>`).join("\n            ")}
          </items>
        </IconTabHeader>`
      : "";
  // analytical list page: the chart above the table, the views chart / table / both (D53)
  const chartArea =
    chart === undefined
      ? ""
      : `<VBox id="chartArea" visible="{= \${lr>/view} !== 'table' }" class="raptChartArea">
          <Toolbar style="Clear"><Title id="chartTitle" text="${esc(chart.title)}" level="H3"/><ToolbarSpacer/><Text id="chartSelection" text="{= \${lr>/chartSelection} ? '${esc(chart.dimension.label)}: ' + \${lr>/chartSelection} : '' }"/></Toolbar>
          <rapt:Chart id="chart" type="${chart.type}" height="16rem" select=".onChartSelect"/>
        </VBox>`;
  const viewSwitch =
    chart === undefined
      ? ""
      : `<SegmentedButton id="viewSwitch" selectedKey="{lr>/view}" selectionChange=".onViewSwitch">
              <items>
                <SegmentedButtonItem key="both" icon="sap-icon://chart-table-view" tooltip="{i18n>chartAndTable}"/>
                <SegmentedButtonItem key="chart" icon="sap-icon://vertical-bar-chart" tooltip="{i18n>chart}"/>
                <SegmentedButtonItem key="table" icon="sap-icon://table-view" tooltip="{i18n>table}"/>
              </items>
            </SegmentedButton>`;
  const toolbarSearch = worklist && list.searchable ? `<SearchField id="search" width="14rem" search=".onSearch"/>` : "";
  // the columns of the line item and the custom columns (D126), each with its cell
  const extension = page.extensions?.listReport;
  const columnsAndCells = place(
    table.columns.map((c, i) => ({ id: c.property, item: { column: listColumns({ ...table, columns: [c] }), cell: display(table.columns[i] as UiField) } })),
    (extension?.columns ?? []).map((c) => ({
      id: c.key,
      item: { column: `<Column id="${esc(`${idOf(table.set)}Col_ext_${idOf(c.key)}`)}"${c.width === undefined ? "" : ` width="${esc(c.width)}"`}><Text text="${esc(c.header)}"/></Column>`, cell: fragment(c.fragment) },
      ...(c.position === undefined ? {} : { position: c.position }),
    })),
  );
  return `<mvc:View controllerName="rapt.app.controller.List" xmlns:mvc="sap.ui.core.mvc" xmlns="sap.m" xmlns:f="sap.f" xmlns:core="sap.ui.core" xmlns:rapt="rapt.app.controller">
  <f:DynamicPage id="page" toggleHeaderOnTitleClick="true" headerPinned="false">
    <f:customData><core:CustomData key="set" value="${esc(page.set)}"/><core:CustomData key="floorplan" value="${page.floorplan}"/></f:customData>
    <f:title>
      <f:DynamicPageTitle>
        <f:heading>
          <VariantManagement id="variants" level="H2" titleStyle="H2" supportPublic="false" supportContexts="false" supportApplyAutomatically="false"
            selectedKey="{lr>/variant}" defaultKey="{lr>/defaultVariant}" modified="{lr>/modified}"
            select=".onVariantSelect" save=".onVariantSave" manage=".onVariantManage"
            items="{path: 'lr>/variants', templateShareable: false}">
            <items><VariantItem key="{lr>key}" title="{lr>title}" author="{lr>author}" rename="{lr>changeable}" remove="{lr>changeable}" changeable="{lr>changeable}" favorite="{lr>favorite}"/></items>
          </VariantManagement>
        </f:heading>
        <f:snappedContent><Text id="filterSummary" text="{lr>/summary}"/></f:snappedContent>
        <f:navigationActions>${USER_AVATAR}</f:navigationActions>
      </f:DynamicPageTitle>
    </f:title>
    ${header}
    <f:content>
      <VBox id="content" renderType="Bare" height="100%">
      ${tabs}
      ${chartArea}
      <Table id="table" ${responsive} visible="{= \${lr>/view} !== 'chart' }" growing="true" growingThreshold="25" growingScrollToLoad="true" mode="MultiSelect" selectionChange=".onSelectionChange" updateFinished=".onUpdateFinished" sticky="ColumnHeaders,HeaderToolbar"
        items="{path: '/${esc(page.set)}', parameters: {${esc(parameters.join(", "))}}}">
        <headerToolbar>
          <OverflowToolbar>
            <Title id="tableTitle" text="{lr>/tableTitle}" level="H3"><customData><core:CustomData key="plural" value="${esc(page.typeNamePlural)}"/></customData></Title>
            <ToolbarSpacer/>
            ${toolbarSearch}
            ${table.insertable ? `<Button id="create" text="{i18n>create}" type="Transparent" press=".onCreate" visible="${esc(`{= %{ui>/permissions/${page.set}/create} !== false }`)}"/>` : ""}
            ${table.deletable ? `<Button id="delete" text="{i18n>delete}" type="Transparent" press=".onDelete" enabled="{ui>/tableSelected}"/>` : ""}
            ${table.actions.map((a) => actionButton(a, "table", "list")).join("\n            ")}
            ${(table.intents ?? []).map((i) => intentButton(i, "table")).join("\n            ")}
            ${(extension?.actions ?? []).map((a) => extensionButton(a, "table")).join("\n            ")}
            ${exportButton("export", ".onExport", ".onExportMenu", "enabled=\"{= ${lr>/count} !== 0 }\"")}
            <Button id="tableSettings" icon="sap-icon://action-settings" tooltip="{i18n>tableSettings}" type="Transparent" press=".onTableSettings"/>
            ${viewSwitch}
          </OverflowToolbar>
        </headerToolbar>
        <noData><IllustratedMessage id="noData" illustrationType="sapIllus-NoSearchResults" illustrationSize="Auto" enableVerticalResponsiveness="true" title="{i18n>noDataFound}" description="{i18n>noDataFoundHint}"/></noData>
        <columns>
            ${columnsAndCells.map((c) => c.column).join("\n            ")}
            ${page.draft === undefined ? "" : `<Column id="${esc(idOf(table.set))}Col_EditingStatus" width="8rem"><Text text="{i18n>editingStatus}"/></Column>`}
        </columns>
        <items>
          <ColumnListItem type="Navigation" press=".onItemPress">
            <cells>
              ${columnsAndCells.map((c) => c.cell).join("\n              ")}
              ${page.draft === undefined ? "" : `<ObjectMarker type="${esc("{= %{IsActiveEntity} ? (%{DraftAdministrativeData/InProcessByUser} ? 'LockedBy' : 'UnsavedBy') : 'Draft' }")}" additionalInfo="${esc("{= %{IsActiveEntity} ? (%{DraftAdministrativeData/InProcessByUser} || %{DraftAdministrativeData/LastChangedByUser}) : '' }")}" visible="${esc("{= !%{IsActiveEntity} || %{HasDraftEntity} }")}"/>`}
            </cells>
          </ColumnListItem>
        </items>
      </Table>
      </VBox>
    </f:content>
  </f:DynamicPage>
</mvc:View>
`;
}

/** A card of the Overview Page (D53): list, table, chart or KPI. */
function cardXml(card: UiCard): string {
  const params = [`$count: true`, ...(card.filter === undefined ? [] : [`$filter: '${card.filter.replace(/'/g, "\\'")}'`]), ...(card.orderby === undefined ? [] : [`$orderby: '${card.orderby}'`])];
  const items = `{path: '/${card.set}', parameters: {${params.join(", ")}}}`;
  const header =
    card.type === "kpi"
      ? `<card:NumericHeader id="${card.id}_header" title="${esc(card.title)}" subtitle="${esc(card.subtitle ?? "")}" number="{ovp>/kpi/${card.id}/number}" unitOfMeasurement="{ovp>/kpi/${card.id}/unit}" details="{ovp>/kpi/${card.id}/details}" press=".onCardHeader"/>`
      : `<card:Header id="${card.id}_header" title="${esc(card.title)}" subtitle="${esc(card.subtitle ?? "")}" statusText="{ovp>/counts/${card.id}}" press=".onCardHeader"/>`;
  const [first, second, third] = card.fields;
  let content = "";
  if (card.type === "list") {
    content = `<List id="${card.id}_list" growing="false" growingThreshold="${card.top}" showNoData="true" items="${esc(items)}" updateFinished=".onCardUpdated" showSeparators="Inner">
            <items><StandardListItem type="Navigation" press=".onCardItem" title="{${first?.property ?? ""}}"${second === undefined ? "" : ` description="{${second.property}}"`}${third === undefined ? "" : ` info="{${third.property}}"`}/></items>
          </List>`;
  } else if (card.type === "table") {
    content = `<Table id="${card.id}_table" growing="false" growingThreshold="${card.top}" items="${esc(items)}" updateFinished=".onCardUpdated">
            <columns>${card.fields.map((f) => `<Column${f.kind === "amount" || f.kind === "decimal" || f.kind === "integer" ? ' hAlign="End"' : ""}><Text text="${esc(f.label)}"/></Column>`).join("")}</columns>
            <items><ColumnListItem type="Navigation" press=".onCardItem"><cells>${card.fields.map(display).join("")}</cells></ColumnListItem></items>
          </Table>`;
  } else if (card.type === "chart") {
    content = `<rapt:Chart id="${card.id}_chart" type="${card.chart?.type ?? "column"}" height="14rem" select=".onCardChartSelect"/>`;
  } else {
    content = `<VBox id="${card.id}_kpi" class="sapUiSmallMargin"><Text text="{ovp>/kpi/${card.id}/text}"/></VBox>`;
  }
  return `<f:Card id="${card.id}" width="${card.type === "table" || card.type === "chart" ? "36rem" : "22rem"}" class="raptCard">
        <f:customData><core:CustomData key="card" value="${card.id}"/></f:customData>
        <f:header>${header}</f:header>
        <f:content>
          ${content}
        </f:content>
      </f:Card>`;
}

/** The Overview Page (D53): the cards of rapt/config.json in a grid. */
function overviewPage(layout: UiLayout): string {
  const overview = layout.overview as NonNullable<UiLayout["overview"]>;
  return `<mvc:View controllerName="rapt.app.controller.Overview" xmlns:mvc="sap.ui.core.mvc" xmlns="sap.m" xmlns:f="sap.f" xmlns:card="sap.f.cards" xmlns:core="sap.ui.core" xmlns:rapt="rapt.app.controller">
  <f:DynamicPage id="page" toggleHeaderOnTitleClick="false" class="raptOverview">
    <f:title>
      <f:DynamicPageTitle>
        <f:heading><Title id="overviewTitle" text="${esc(overview.title)}" level="H2"/></f:heading>
        <f:navigationActions>${USER_AVATAR}</f:navigationActions>
      </f:DynamicPageTitle>
    </f:title>
    <f:content>
      <FlexBox id="cards" wrap="Wrap" alignItems="Start" class="raptCards">
      ${overview.cards.map(cardXml).join("\n      ")}
      </FlexBox>
    </f:content>
  </f:DynamicPage>
</mvc:View>
`;
}

/** The columns of the list report: their visibility is a setting of the user (variants). */
function listColumns(table: UiTable): string {
  return table.columns
    .map((c) => `<Column id="${esc(`${idOf(table.set)}Col_${idOf(c.property)}`)}" visible="{= %{lr>/columns/${c.property}} !== false }"${popin(c)}${c.kind === "amount" || c.kind === "decimal" || c.kind === "integer" ? ' hAlign="End"' : ""}><Text text="${esc(c.label)}"/></Column>`)
    .join("\n            ");
}

function form(section: Extract<UiSection, { kind: "form" }>): string {
  const content = section.fields
    .map((f) => `<Label text="${esc(f.label)}"${f.mandatory ? ' required="{ui>/editMode}"' : ""}/>\n                ${displayOrInput(f, `field_${idOf(section.id)}_${idOf(f.property)}`)}`)
    .join("\n                ");
  return `<form:SimpleForm id="form_${idOf(section.id)}" editable="true" layout="ColumnLayout" columnsM="2" columnsL="3" columnsXL="4">
              <form:content>
                ${content}
              </form:content>
            </form:SimpleForm>`;
}

function childTable(section: Extract<UiSection, { kind: "table" }>): string {
  const table = section.table;
  const id = `table_${idOf(section.id)}`;
  // D202: Insertable of the parent disables the button, as in SAP Fiori elements
  const creatable = table.insertableDynamic === true ? ` enabled="${esc(`{= %{__CreateByAssociationControl/${table.navigation}} !== false }`)}"` : "";
  return `<Table id="${id}" ${responsive} growing="true" growingThreshold="20" mode="{= \${ui>/editMode} ? 'SingleSelectLeft' : 'None' }" selectionChange=".onChildSelectionChange"
              items="{path: '${esc(table.navigation ?? "")}', parameters: {$$updateGroupId: '${table.draft === true ? "$auto" : "changes"}'${table.orderby === undefined ? "" : `, $orderby: '${esc(table.orderby)}'`}}}">
              <customData><core:CustomData key="set" value="${esc(table.set)}"/></customData>
              <headerToolbar>
                <OverflowToolbar>
                  <Title text="${esc(section.label)}" level="H4"/>
                  <ToolbarSpacer/>
                  ${table.insertable ? `<Button id="${id}_create" text="{i18n>create}" type="Transparent" press=".onCreateChild" visible="{ui>/editMode}"${creatable}><customData><core:CustomData key="table" value="${id}"/><core:CustomData key="section" value="${esc(section.id)}"/></customData></Button>` : ""}
                  ${table.deletable ? `<Button id="${id}_delete" text="{i18n>delete}" type="Transparent" press=".onDeleteChild" visible="{ui>/editMode}" enabled="{ui>/childSelected}"><customData><core:CustomData key="table" value="${id}"/><core:CustomData key="section" value="${esc(section.id)}"/></customData></Button>` : ""}
                  ${exportButton(`${id}_export`, ".onExportChild", ".onExportChildMenu", `visible="{= !\${ui>/editMode} }"`, `<customData><core:CustomData key="table" value="${id}"/><core:CustomData key="section" value="${esc(section.id)}"/></customData>`)}
                </OverflowToolbar>
              </headerToolbar>
              <columns>
                ${columns(table)}
              </columns>
              <items>
                <ColumnListItem type="{= \${ui>/editMode} ? 'Inactive' : 'Navigation' }" press=".onChildPress">
                  <cells>
                    ${table.columns.map((c) => `<VBox${c.kind === "amount" || c.kind === "decimal" || c.kind === "integer" ? ' alignItems="End"' : ""}>${displayOrInput(c, undefined)}</VBox>`).join("\n                    ")}
                  </cells>
                </ColumnListItem>
              </items>
            </Table>`;
}

/** The title of a section: the default section of the fields, without facets, in the language of the user (D127). */
function sectionTitle(s: UiSection): string {
  return s.id === GENERAL_SECTION.id && s.label === GENERAL_SECTION.label ? "{i18n>generalInformation}" : esc(s.label);
}

function section(s: UiSection): string {
  const subSections =
    s.kind === "collection"
      ? s.sections.map((inner) => `<uxap:ObjectPageSubSection id="sub_${idOf(inner.id)}" title="${esc(inner.label)}"><uxap:blocks>${inner.kind === "table" ? childTable(inner) : inner.kind === "form" ? form(inner) : ""}</uxap:blocks></uxap:ObjectPageSubSection>`).join("\n        ")
      : // one sub-section: OpenUI5 shows its title in place of the title of the section; a table
        // carries the title in its toolbar, a form shows it there
        `<uxap:ObjectPageSubSection id="sub_${idOf(s.id)}" title="${sectionTitle(s)}"${s.kind === "table" ? ' showTitle="false"' : ""}>
          <uxap:blocks>
            ${s.kind === "table" ? childTable(s) : form(s)}
          </uxap:blocks>
        </uxap:ObjectPageSubSection>`;
  return `<uxap:ObjectPageSection id="section_${idOf(s.id)}" title="${sectionTitle(s)}" titleUppercase="false">
      <uxap:subSections>
        ${subSections}
      </uxap:subSections>
    </uxap:ObjectPageSection>`;
}

/** The anchor of a custom section: a section nested in a collection facet stands for that collection (D126). */
function topLevel(page: UiPage, position: UiPosition): UiPosition {
  const parent = page.sections.find((s) => s.kind === "collection" && s.sections.some((inner) => inner.id === position.anchor));
  return parent === undefined ? position : { ...position, anchor: parent.id };
}

/** A custom section (D126): a sub-section whose block is the fragment, bound to the instance. */
function customSection(c: NonNullable<UiPageExtension["sections"]>[number]): string {
  return `<uxap:ObjectPageSection id="section_ext_${idOf(c.key)}" title="${esc(c.title)}" titleUppercase="false">
      <uxap:subSections>
        <uxap:ObjectPageSubSection id="sub_ext_${idOf(c.key)}" title="${esc(c.title)}" showTitle="false">
          <uxap:blocks>
            ${fragment(c.fragment)}
          </uxap:blocks>
        </uxap:ObjectPageSubSection>
      </uxap:subSections>
    </uxap:ObjectPageSection>`;
}

/**
 * D146 (enhanced mode): the change history of an instance of a change documents master, from
 * `$changes/<set>(<key>)`, in the JSON model "history" the controller fills; not while creating.
 */
function changeHistorySection(): string {
  return `<uxap:ObjectPageSection id="section_changeHistory" title="{i18n>changeHistory}" titleUppercase="false" visible="{= !\${ui>/createMode} }">
      <uxap:subSections>
        <uxap:ObjectPageSubSection id="sub_changeHistory" title="{i18n>changeHistory}" showTitle="false">
          <uxap:blocks>
            <Table id="changeHistory" items="{history>/}" growing="true" growingThreshold="20" noDataText="{i18n>noChangeDocuments}">
              <headerToolbar>
                <OverflowToolbar>
                  <Title text="{i18n>changeHistory}" level="H3"/>
                  <ToolbarSpacer/>
                  <Button id="changeHistoryRefresh" icon="sap-icon://refresh" tooltip="{i18n>refresh}" type="Transparent" press=".onChangeHistoryRefresh"/>
                </OverflowToolbar>
              </headerToolbar>
              <columns>
                <Column><Text text="{i18n>changedOn}"/></Column>
                <Column><Text text="{i18n>changedBy}"/></Column>
                <Column minScreenWidth="Tablet" demandPopin="true"><Text text="{i18n>changedObject}"/></Column>
                <Column><Text text="{i18n>changedField}"/></Column>
                <Column minScreenWidth="Tablet" demandPopin="true"><Text text="{i18n>changeType}"/></Column>
                <Column><Text text="{i18n>oldValue}"/></Column>
                <Column><Text text="{i18n>newValue}"/></Column>
              </columns>
              <items>
                <ColumnListItem>
                  <cells>
                    <Text text="{history>changedOn}"/>
                    <Text text="{history>user}"/>
                    <Text text="{history>object}" tooltip="{history>instance}"/>
                    <Text text="{history>field}"/>
                    <Text text="{history>change}"/>
                    <Text text="{history>oldValue}"/>
                    <Text text="{history>newValue}"/>
                  </cells>
                </ColumnListItem>
              </items>
            </Table>
          </uxap:blocks>
        </uxap:ObjectPageSubSection>
      </uxap:subSections>
    </uxap:ObjectPageSection>`;
}

/** Breadcrumbs of an object page: its list report (D167, not a skipped one: D170), then the parent object (back). */
function breadcrumbs(page: UiPage, layout: UiLayout): string {
  const start = layout.pages.find((p) => p.set === (page.home ?? layout.start));
  const parent = layout.pages.find((p) => p.set !== page.set && p.sections.some((s) => tablesOf(s).some((t) => t.set === page.set)));
  const links = [];
  // D170: no list report above a business configuration that skips it (its singleton root)
  if (start?.list !== undefined && start.skipTo === undefined) {
    links.push(`<Link id="crumbList" text="${esc(start.typeNamePlural)}" press=".onNavList"/>`);
  }
  // D176: the parent object of a child entity only: a root with its own list report is reached
  // from it, not from an object that shows it in a table
  if (parent !== undefined && page.list === undefined) {
    links.push(`<Link id="crumbParent" text="${esc(parent.typeName)}" press=".onNavBack"/>`);
  }
  // D176: the pages above, without the current one, as the breadcrumbs of SAP Fiori elements
  return links.length === 0 ? "" : `<uxap:breadcrumbs><Breadcrumbs id="breadcrumbs">${links.join("")}</Breadcrumbs></uxap:breadcrumbs>`;
}

function tablesOf(section: UiSection): UiTable[] {
  return section.kind === "table" ? [section.table] : section.kind === "collection" ? section.sections.flatMap(tablesOf) : [];
}

/** The header facets of the object page: data points and field groups (D57). */
function headerContent(page: UiPage): string {
  const facets = page.headerFacets ?? [];
  if (facets.length === 0) {
    return "";
  }
  const blocks = facets.map((facet) => {
    const title = facet.title === "" ? "" : `<Title text="${esc(facet.title)}" level="H5" class="sapUiTinyMarginBottom"/>`;
    if (facet.kind === "fields") {
      const rows = facet.fields.map((f) => `<HBox alignItems="Center"><Label text="${esc(f.label)}:" class="sapUiTinyMarginEnd"/>${display(f)}</HBox>`).join("");
      return `<VBox id="header_${idOf(facet.id)}" class="sapUiLargeMarginEnd sapUiSmallMarginBottom">${title}${rows}</VBox>`;
    }
    const f = facet.field;
    const state = f.criticality === undefined ? "" : ` state="${criticalityState(f)}"`;
    let control: string;
    if (facet.visualization === "rating") {
      control = `<RatingIndicator value="{${f.property}}" maxValue="${facet.target ?? 5}" editable="false" iconSize="1.25rem"/>`;
    } else if (facet.visualization === "progress") {
      const target = facet.target ?? 100;
      control = `<ProgressIndicator width="12rem" percentValue="${esc(`{= Math.min(100, Math.max(0, %{${f.property}} * 100 / ${target})) }`)}" displayValue="${esc(`{= %{${f.property}} + ' / ${target}' }`)}"${state}/>`;
    } else if (f.kind === "amount" || f.kind === "decimal" || f.kind === "integer") {
      control = `<ObjectNumber number="{${f.property}}"${f.unit === undefined ? "" : ` unit="{${f.unit}}"`} emphasized="true" class="sapMObjectNumberLarge"${state}/>`;
    } else {
      control = `<ObjectStatus text="${valueText(f)}"${state} class="sapMObjectStatusLarge"/>`;
    }
    return `<VBox id="header_${idOf(facet.id)}" class="sapUiLargeMarginEnd sapUiSmallMarginBottom">${title}${control}</VBox>`;
  });
  return `<uxap:headerContent><FlexBox wrap="Wrap" alignItems="Start">${blocks.join("")}</FlexBox></uxap:headerContent>`;
}

/**
 * The draft state in the header of the object page (D58): the draft marker, the lock of another
 * user, and for a collaborative draft (D59) its users and the invitation.
 */
function draftHeader(page: UiPage): string {
  if (page.draft === undefined) {
    return "";
  }
  const markers = `<HBox class="sapUiTinyMarginTop"><ObjectMarker id="draftMarker" type="Draft" visible="{ui>/draft}"/><ObjectMarker id="lockMarker" type="${esc("{= %{DraftAdministrativeData/InProcessByUser} ? 'LockedBy' : 'UnsavedBy' }")}" additionalInfo="${esc("{= %{DraftAdministrativeData/InProcessByUser} || %{DraftAdministrativeData/LastChangedByUser} }")}" visible="${esc("{= !${ui>/draft} && %{HasDraftEntity} === true && (%{DraftAdministrativeData/InProcessByUser} || %{DraftAdministrativeData/LastChangedByUser}) !== ${ui>/user} }")}"/></HBox>`;
  if (page.draft.collaborative !== true || !page.draft.root) {
    return markers;
  }
  const users = `<HBox id="collabUsers" items="{ui>/collab/users}" class="sapUiTinyMarginBegin"><Avatar initials="{ui>initials}" displaySize="XS" tooltip="{ui>UserID}" class="sapUiTinyMarginEnd"/></HBox>`;
  return `${markers}<HBox id="collab" alignItems="Center" visible="{ui>/draft}" class="sapUiTinyMarginTop"><Label text="{i18n>editingTogether}"/>${users}<Button id="invite" icon="sap-icon://add-employee" text="{i18n>invite}" type="Transparent" press=".onInvite"/></HBox>`;
}

function objectPage(page: UiPage, layout: UiLayout): string {
  // D176: an empty title is "New Object" while the object is created, else "Unnamed Object", as in
  // SAP Fiori elements
  const isNew = page.draft === undefined ? "${ui>/createMode}" : "(${ui>/createMode} || (%{IsActiveEntity} === false && %{HasActiveEntity} === false))";
  const title =
    page.title === undefined
      ? `<Title text="${esc(page.typeName)}" wrapping="true"/>`
      : `<Title text="${esc(`{= %{${page.title}} ? %{${page.title}} : ${isNew} ? \${i18n>newObject} : \${i18n>unnamedObject} }`)}" wrapping="true"/>`;
  const edit = page.updatable
    ? `<Button id="edit" text="{i18n>edit}" type="Emphasized" press=".onEdit" visible="{= !\${ui>/editMode} }"${page.updatableDynamic ? ` enabled="${esc("{= %{__EntityControl/Updatable} !== false }")}"` : ""}/>`
    : "";
  const remove = page.deletable
    ? `<Button id="deleteObject" text="{i18n>delete}" type="Transparent" press=".onDelete" visible="{= !\${ui>/editMode} }"${page.deletableDynamic ? ` enabled="${esc("{= %{__EntityControl/Deletable} !== false }")}"` : ""}/>`
    : "";
  return `<mvc:View controllerName="rapt.app.controller.Object" xmlns:mvc="sap.ui.core.mvc" xmlns="sap.m" xmlns:uxap="sap.uxap" xmlns:form="sap.ui.layout.form" xmlns:core="sap.ui.core" xmlns:u="sap.ui.unified">
  <uxap:ObjectPageLayout id="page" showFooter="{ui>/editMode}" upperCaseAnchorBar="false" busy="{ui>/busy}" busyIndicatorDelay="0">
    <uxap:customData><core:CustomData key="set" value="${esc(page.set)}"/></uxap:customData>
    <uxap:headerTitle>
      <uxap:ObjectPageDynamicHeaderTitle id="headerTitle">
        ${breadcrumbs(page, layout)}
        <uxap:heading>${title}</uxap:heading>
        <uxap:snappedTitleOnMobile><Title text="${esc(page.typeName)}"/></uxap:snappedTitleOnMobile>
        <uxap:expandedContent><VBox>${page.description === undefined ? `<Text text="${esc(page.typeName)}"/>` : `<Text text="{${page.description}}"/>`}${draftHeader(page)}</VBox></uxap:expandedContent>
        <uxap:actions>
          ${edit}
          ${remove}
          ${page.actions.map((a) => actionButton(a, "object", "object", page.draft !== undefined)).join("\n          ")}
          ${(page.intents ?? []).map((i) => intentButton(i, "object")).join("\n          ")}
          ${(page.extensions?.objectPage?.actions ?? []).map((a) => extensionButton(a, "object", page.draft !== undefined)).join("\n          ")}
        </uxap:actions>
        <uxap:navigationActions>${USER_AVATAR}</uxap:navigationActions>
      </uxap:ObjectPageDynamicHeaderTitle>
    </uxap:headerTitle>
    ${headerContent(page)}
    <uxap:sections>
    ${place(
      page.sections.map((s) => ({ id: s.id, item: section(s) })),
      (page.extensions?.objectPage?.sections ?? []).map((c) => ({ id: c.key, item: customSection(c), ...(c.position === undefined ? {} : { position: topLevel(page, c.position) }) })),
    ).join("\n    ")}${page.changeHistory === true ? `\n    ${changeHistorySection()}` : ""}
    </uxap:sections>
    <uxap:footer>
      <OverflowToolbar>
        <Button id="messages" icon="sap-icon://message-popup" type="Negative" text="{= \${message>/}.length }" visible="{= \${message>/}.length > 0 }" press=".onMessages"/>
        <ToolbarSpacer/>
        <DraftIndicator id="draftStatus" class="raptDraftStatus" visible="{ui>/draft}" minDisplayTime="500">
          <layoutData><OverflowToolbarLayoutData shrinkable="true"/></layoutData>
        </DraftIndicator>
        <Button id="save" text="{= \${ui>/createMode} ? \${i18n>create} : \${i18n>save} }" type="Emphasized" press=".onSave"/>
        <Button id="cancel" text="{= \${ui>/draft} ? \${i18n>discardDraft} : \${i18n>cancel} }" press=".onCancel"/>
      </OverflowToolbar>
    </uxap:footer>
  </uxap:ObjectPageLayout>
</mvc:View>
`;
}

export function views(layout: UiLayout): Array<{ path: string; content: string }> {
  const files: Array<{ path: string; content: string }> = [];
  if (layout.overview !== undefined) {
    files.push({ path: "view/Overview.view.xml", content: overviewPage(layout) });
  }
  for (const page of layout.pages) {
    if (page.list !== undefined) {
      files.push({ path: `view/${page.set}List.view.xml`, content: listReport(page) });
    }
    files.push({ path: `view/${page.set}Object.view.xml`, content: objectPage(page, layout) });
  }
  return files;
}
