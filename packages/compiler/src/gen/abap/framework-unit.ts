/**
 * Clean-room classes of ABAP Unit (decision D185), written from the public documentation of SAP:
 * `cl_abap_unit_assert`, the constants of `if_abap_unit_constant` and the constraints
 * (`if_constraint`). The checks run in the kernel (ZRAP_EML=>unit_assert), which knows the test
 * that runs and the ABAP line of the call.
 */

import type { FrameworkSource } from "./framework.js";
import { OO_DOUBLE_FRAMEWORK_SOURCES, OO_DOUBLE_KERNEL_DEFINITIONS, OO_DOUBLE_KERNEL_IMPLEMENTATIONS } from "./framework-oo-doubles.js";
import { BO_DOUBLE_FRAMEWORK_SOURCES, BO_DOUBLE_KERNEL_DEFINITION, BO_DOUBLE_KERNEL_IMPLEMENTATION } from "./framework-bo-doubles.js";
import { TEST_DOUBLE_FRAMEWORK_SOURCES, TEST_DOUBLE_KERNEL_DEFINITIONS, TEST_DOUBLE_KERNEL_IMPLEMENTATIONS } from "./framework-test-doubles.js";

const IF_ABAP_UNIT_CONSTANT = `INTERFACE if_abap_unit_constant PUBLIC.
  CONSTANTS:
    BEGIN OF severity,
      low    TYPE i VALUE 0,
      medium TYPE i VALUE 1,
      high   TYPE i VALUE 2,
    END OF severity.
  CONSTANTS:
    BEGIN OF quit,
      no      TYPE i VALUE 0,
      test    TYPE i VALUE 1,
      class   TYPE i VALUE 2,
      program TYPE i VALUE 3,
    END OF quit.
ENDINTERFACE.
`;

const IF_CONSTRAINT = `INTERFACE if_constraint PUBLIC.
  METHODS is_valid
    IMPORTING data_object   TYPE data
    RETURNING VALUE(result) TYPE abap_bool.
  METHODS get_description
    RETURNING VALUE(result) TYPE string_table.
ENDINTERFACE.
`;

interface Assertion {
  name: string;
  /** The parameters of the check: declaration, and the argument of the kernel. */
  parameters: Array<{ name: string; type: string; as: string }>;
  check: string;
}

const act = (type = "any", addition = ""): Assertion["parameters"][number] => ({ name: "act", type: `${type}${addition}`, as: "act" });
const exp = (type = "any", addition = ""): Assertion["parameters"][number] => ({ name: "exp", type: `${type}${addition}`, as: "exp" });

const ASSERTIONS: Assertion[] = [
  {
    name: "assert_equals",
    check: "EQUALS",
    parameters: [act(), exp(), { name: "ignore_hash_sequence", type: "abap_bool DEFAULT abap_false", as: "ignore_sequence" }, { name: "tol", type: "f OPTIONAL", as: "tolerance" }],
  },
  { name: "assert_equals_float", check: "EQUALS_FLOAT", parameters: [act("numeric"), exp("numeric"), { name: "rtol", type: "f OPTIONAL", as: "tolerance" }] },
  { name: "assert_differs", check: "DIFFERS", parameters: [act("simple"), exp("simple"), { name: "tol", type: "f OPTIONAL", as: "tolerance" }] },
  { name: "assert_bound", check: "BOUND", parameters: [act()] },
  { name: "assert_not_bound", check: "NOT_BOUND", parameters: [act()] },
  { name: "assert_initial", check: "INITIAL", parameters: [act()] },
  { name: "assert_not_initial", check: "NOT_INITIAL", parameters: [act()] },
  { name: "assert_true", check: "TRUE", parameters: [act("abap_bool")] },
  { name: "assert_false", check: "FALSE", parameters: [act("abap_bool")] },
  { name: "assert_char_cp", check: "CP", parameters: [act("csequence"), exp("csequence")] },
  { name: "assert_char_np", check: "NP", parameters: [act("csequence"), exp("csequence")] },
  { name: "assert_text_matches", check: "MATCHES", parameters: [{ name: "pattern", type: "csequence", as: "exp" }, { name: "text", type: "csequence", as: "act" }] },
  { name: "assert_number_between", check: "BETWEEN", parameters: [{ name: "lower", type: "numeric", as: "exp" }, { name: "upper", type: "numeric", as: "upper" }, { name: "number", type: "numeric", as: "act" }] },
  { name: "assert_table_contains", check: "CONTAINS", parameters: [{ name: "line", type: "any", as: "exp" }, { name: "table", type: "ANY TABLE", as: "act" }] },
  { name: "assert_table_not_contains", check: "NOT_CONTAINS", parameters: [{ name: "line", type: "any", as: "exp" }, { name: "table", type: "ANY TABLE", as: "act" }] },
  { name: "assert_subrc", check: "SUBRC", parameters: [exp("i", " DEFAULT 0"), act("i", " DEFAULT sy-subrc")] },
  { name: "assert_return_code", check: "SUBRC", parameters: [exp("i", " DEFAULT 0"), act("i", " DEFAULT sy-subrc")] },
];

const COMMON = `                msg                     TYPE csequence OPTIONAL
                level                   TYPE i DEFAULT if_abap_unit_constant=>severity-medium
                quit                    TYPE i DEFAULT if_abap_unit_constant=>quit-test
      RETURNING VALUE(assertion_failed) TYPE abap_bool`;

const CL_ABAP_UNIT_ASSERT = `CLASS cl_abap_unit_assert DEFINITION PUBLIC ABSTRACT FINAL CREATE PRIVATE.
  PUBLIC SECTION.
${ASSERTIONS.map(
  (a) => `    CLASS-METHODS ${a.name}
      IMPORTING
${a.parameters.map((p) => `                ${p.name} TYPE ${p.type}`).join("\n")}
${COMMON}.`,
).join("\n")}
    CLASS-METHODS assert_that
      IMPORTING
                act TYPE any
                exp TYPE REF TO if_constraint
${COMMON}.
    CLASS-METHODS fail
      IMPORTING
                detail                  TYPE csequence OPTIONAL
${COMMON.replace("RETURNING", "PREFERRED PARAMETER msg\n      RETURNING")}.
    CLASS-METHODS skip
      IMPORTING msg    TYPE csequence
                detail TYPE csequence OPTIONAL.
    CLASS-METHODS abort
      IMPORTING msg    TYPE csequence OPTIONAL
                detail TYPE csequence OPTIONAL
                quit   TYPE i DEFAULT if_abap_unit_constant=>quit-test
      PREFERRED PARAMETER msg.
ENDCLASS.

CLASS cl_abap_unit_assert IMPLEMENTATION.
${ASSERTIONS.map(
  (a) => `  METHOD ${a.name}.
    assertion_failed = zrap_eml=>unit_assert( check = \`${a.check}\` ${a.parameters.map((p) => `${p.as} = ${p.name}`).join(" ")} msg = msg level = level quit = quit ).
  ENDMETHOD.
`,
).join("\n")}
  METHOD assert_that.
    DATA description TYPE string.
    IF exp->is_valid( act ) = abap_true.
      RETURN.
    ENDIF.
    description = concat_lines_of( table = exp->get_description( ) sep = \` \` ).
    assertion_failed = zrap_eml=>unit_assert( check = \`THAT\` act = act detail = description msg = msg level = level quit = quit ).
  ENDMETHOD.

  METHOD fail.
    assertion_failed = zrap_eml=>unit_assert( check = \`FAIL\` detail = detail msg = msg level = level quit = quit ).
  ENDMETHOD.

  METHOD skip.
    zrap_eml=>unit_assert( check = \`SKIP\` msg = msg detail = detail ).
  ENDMETHOD.

  METHOD abort.
    zrap_eml=>unit_assert( check = \`SKIP\` msg = msg detail = detail quit = quit ).
  ENDMETHOD.
ENDCLASS.
`;

export const UNIT_KERNEL_DEFINITIONS = `    "! ABAP Unit (D185): one check of cl_abap_unit_assert, in the test that runs.
    CLASS-METHODS unit_assert
      IMPORTING check           TYPE string
                act             TYPE any OPTIONAL
                exp             TYPE any OPTIONAL
                upper           TYPE any OPTIONAL
                tolerance       TYPE f OPTIONAL
                ignore_sequence TYPE abap_bool DEFAULT abap_false
                msg             TYPE csequence OPTIONAL
                detail          TYPE csequence OPTIONAL
                level           TYPE i DEFAULT 1
                quit            TYPE i DEFAULT 1
      RETURNING VALUE(failed)   TYPE abap_bool.
${OO_DOUBLE_KERNEL_DEFINITIONS}${TEST_DOUBLE_KERNEL_DEFINITIONS}${BO_DOUBLE_KERNEL_DEFINITION}`;

export const UNIT_KERNEL_IMPLEMENTATIONS = `  METHOD unit_assert.
  ENDMETHOD.
${OO_DOUBLE_KERNEL_IMPLEMENTATIONS}${TEST_DOUBLE_KERNEL_IMPLEMENTATIONS}${BO_DOUBLE_KERNEL_IMPLEMENTATION}`;

/** Given to the transpiler when a project uses them, as the other utilities (frameworkClosure). */
export const UNIT_FRAMEWORK_SOURCES: FrameworkSource[] = [
  { fileName: "if_abap_unit_constant.intf.abap", source: IF_ABAP_UNIT_CONSTANT },
  { fileName: "if_constraint.intf.abap", source: IF_CONSTRAINT },
  { fileName: "cl_abap_unit_assert.clas.abap", source: CL_ABAP_UNIT_ASSERT },
  ...OO_DOUBLE_FRAMEWORK_SOURCES,
  ...TEST_DOUBLE_FRAMEWORK_SOURCES,
  ...BO_DOUBLE_FRAMEWORK_SOURCES,
];
