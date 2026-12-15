/**
 * D162: the uses of the objects of the components in the sources of a project, found by the
 * context of each name: members, names the source declares, literals, message classes.
 */

import { describe, expect, it } from "vitest";
import { componentUses } from "../src/input/component-uses.js";
import type { SourceFile } from "../src/input/project.js";

function file(type: string, name: string, extension: string, content: string, extra: Partial<SourceFile> = {}): SourceFile {
  const fileName = `${name.toLowerCase()}.${type.toLowerCase()}.${extension}`;
  return { path: `src/${fileName}`, absolute: `/p/src/${fileName}`, name, type, extension, fileName, content, ...extra };
}

/** The objects of the component core: a released view, data element and message class; a table of the same name as the message class. */
const CORE: SourceFile[] = [
  file("DDLS", "ZCORE_I_TRAVEL", "asddls", "", { component: "core", released: true }),
  file("DDLS", "ZCORE_I_HIDDEN", "asddls", "", { component: "core" }),
  file("DTEL", "ZCORE_STATUS", "xml", "", { component: "core", released: true }),
  file("CLAS", "ZCL_CORE_FORMAT", "abap", "", { component: "core", released: true }),
  file("MSAG", "ZCORE", "xml", "", { component: "core", released: true }),
  file("TABL", "ZCORE", "xml", "<TABCLASS>TRANSP</TABCLASS>", { component: "core" }),
];

const uses = (source: SourceFile): Array<[string, boolean, number, number]> => componentUses([...CORE, source]).map((u) => [u.name, u.released, u.line, u.column]);

describe("uses of the objects of a component (D162)", () => {
  it("finds the objects a CDS view names, not its members, aliases nor comments", () => {
    const view = file(
      "DDLS",
      "ZST_I_VIEW",
      "asddls",
      [
        "define view entity ZST_I_View as select from ZCORE_I_TRAVEL as zcore_i_hidden // ZCORE_I_HIDDEN in a comment",
        "  association [0..1] to ZCORE_I_TRAVEL as _Travel on _Travel.TravelID = $projection.TravelID",
        "{",
        "  key zcore_i_hidden.TravelID,",
        "      cast( Status as ZCORE_STATUS preserving type ) as ZCORE_STATUS,",
        "      _Travel.ZCORE_I_HIDDEN as Other, /* ZCORE_I_HIDDEN */",
        "      'ZCORE_I_HIDDEN is a text' as Text,",
        "      _Travel",
        "}",
      ].join("\n"),
    );
    expect(uses(view)).toEqual([
      ["ZCORE_I_TRAVEL", true, 1, 46],
      ["ZCORE_I_TRAVEL", true, 2, 25],
      ["ZCORE_STATUS", true, 5, 23],
    ]);
  });

  it("finds a released view a value help names in a literal", () => {
    const view = file("DDLS", "ZST_I_VIEW", "asddls", "define view entity ZST_I_View as select from ZCORE_I_TRAVEL {\n  @Consumption.valueHelpDefinition: [{ entity: { name: 'ZCORE_I_HIDDEN', element: 'Status' } }]\n  key TravelID\n}");
    expect(uses(view)).toEqual([
      ["ZCORE_I_TRAVEL", true, 1, 46],
      ["ZCORE_I_HIDDEN", false, 2, 57],
    ]);
  });

  it("finds the objects ABAP names, not its data objects, components nor literals", () => {
    const pool = file(
      "CLAS",
      "ZBP_ST_R_STOCK",
      "locals_imp.abap",
      [
        "  METHOD check.",
        "    DATA zcore_i_hidden TYPE zcore_status.",
        "    zcore_i_hidden = zcl_core_format=>label( ls_row-zcore_i_hidden ).",
        `    DATA(text) = 'a"b'. SELECT SINGLE * FROM zcore_i_travel INTO @DATA(row).`,
        "* SELECT * FROM zcore_i_hidden",
        "    DATA(other) = |{ zcore_i_hidden }|.",
        "    MESSAGE e001(zcore) INTO DATA(msg).",
        "    reported-travel = VALUE #( ( %msg = new_message( id = 'ZCORE' number = '002' severity = if_abap_behv_message=>severity-error ) ) ).",
        "    SELECT * FROM zcore INTO TABLE @DATA(rows).",
        "  ENDMETHOD.",
      ].join("\n"),
    );
    expect(uses(pool)).toEqual([
      ["ZCORE_STATUS", true, 2, 30],
      ["ZCL_CORE_FORMAT", true, 3, 22],
      ["ZCORE_I_TRAVEL", true, 4, 46],
      ["ZCORE", true, 7, 18],
      ["ZCORE", true, 8, 60],
      // the table, not the message class of the same name: never released
      ["ZCORE", false, 9, 19],
    ]);
  });

  it("takes a name the source declares as a type or a class where it is used as one", () => {
    const pool = file("CLAS", "ZCL_ST_X", "abap", "    DATA zcl_core_format TYPE REF TO zcl_core_format.\n    zcl_core_format = NEW #( ).\n    zcl_core_format=>label( ).");
    expect(uses(pool)).toEqual([
      ["ZCL_CORE_FORMAT", true, 1, 38],
      ["ZCL_CORE_FORMAT", true, 3, 5],
    ]);
  });
});
