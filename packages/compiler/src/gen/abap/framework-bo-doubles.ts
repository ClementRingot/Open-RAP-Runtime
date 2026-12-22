/**
 * Clean-room classes of the RAP BO Test Double Framework (decision D194), written from the public
 * documentation and signatures of SAP: the transactional buffer double
 * (`cl_botd_txbufdbl_bo_test_env`) and the mock of the EML API (`cl_botd_mockemlapi_bo_test_env`).
 * The ABAP objects are empty: the kernel (ZRAP_EML=>unit_bo) keeps what each of them stands for.
 */

import type { FrameworkSource } from "./framework.js";

interface Parameter {
  name: string;
  /** What follows `TYPE`. */
  type: string;
  optional?: boolean;
  /** The parameter of ZRAP_EML=>unit_bo that takes it. */
  as: "data" | "name" | "association" | "flag" | "times" | "other";
}

interface Method {
  name: string;
  importing: Parameter[];
  /** The interface of the result. */
  returning?: { name: string; type: string };
}

const table = (name = "instances"): Parameter => ({ name, type: "STANDARD TABLE", as: "data" });
const data = (name: string): Parameter => ({ name, type: "data", as: "data" });
const times: Parameter = { name: "times", type: "i", as: "times" };
const entity = (name = "entity_name"): Parameter => ({ name, type: "abp_entity_name", as: "name" });
const other = (name: string, type: string, optional = false): Parameter => ({ name, type: `REF TO ${type}`, as: "other", ...(optional ? { optional } : {}) });
const method = (name: string, importing: Parameter[] = [], returning?: string, type?: string): Method => ({
  name,
  importing,
  ...(returning === undefined || type === undefined ? {} : { returning: { name: returning, type } }),
});
/** A setter, which returns its object: `self`. */
const setter = (type: string, name: string, ...importing: Parameter[]): Method => method(name, importing, "self", type);

const autoFillCid: Parameter = { name: "is_auto_fill_cid", type: "abap_bool", optional: true, as: "flag" };
const dependencies: Parameter = { name: "bdef_dependencies", type: "if_botd_types_def=>tt_bdef_root_entities", as: "data" };

const environment = (variant: string): Record<string, Method[]> => ({
  [`if_botd_${variant}_test_envcfg`]: [
    method("set_bdef_dependencies", [dependencies], "environment_config", `if_botd_${variant}_test_envcfg`),
    method("handle_draft", [dependencies], "environment_config", `if_botd_${variant}_test_envcfg`),
  ],
  [`if_botd_${variant}_bo_test_env`]: [
    method("get_test_double", [{ name: "root_name", type: "abp_root_entity_name", as: "name" }], "double", `if_botd_${variant}_test_double`),
    method("clear_doubles"),
    method("destroy"),
  ],
});

const VERIFICATIONS = [method("is_called_times", [times]), method("is_never_called"), method("is_called_at_least", [times]), method("is_called_at_most", [times])];

const outputs = (type: string, mapped: boolean): Method[] => [
  ...(mapped ? [setter(type, "set_mapped", data("mapped"))] : []),
  setter(type, "set_reported", data("reported")),
  setter(type, "set_failed", data("failed")),
];

const BUFFER: Record<string, Method[]> = {
  ...environment("txbufdbl"),
  if_botd_txbufdbl_test_double: [
    method("create_modify_input_config", [], "result", "if_botd_bufdbl_in_cfg_mod"),
    method("create_modify_output_config", [], "result", "if_botd_bufdbl_out_cfg_mod"),
    method("create_read_input_config", [], "result", "if_botd_bufdbl_in_cfg_read"),
    method("create_read_output_config", [], "result", "if_botd_bufdbl_out_cfg_read"),
    method("configure_additional_behavior", [], "bo_testdouble_configuration", "if_botd_bufdbl_add_behv_config"),
    method("clear_double"),
    method("insert_test_data", [table()]),
  ],
  if_botd_bufdbl_add_behv_config: [
    ...["create", "create_ba", "update", "delete"].map((operation) => method(`for_modify_${operation}`, [], "modify_input_setter", "if_botd_bufdbl_in_set_mod")),
    method("for_read", [], "read_input_setter", "if_botd_bufdbl_in_set_read"),
    method("for_read_ba", [], "read_input_setter", "if_botd_bufdbl_in_set_read"),
    method("set_fields_handler", [other("fields_handler", "if_botd_bufdbl_fields_handler")]),
  ],
  if_botd_bufdbl_in_cfg_mod: [setter("if_botd_bufdbl_in_cfg_mod", "set_instance", data("instance"))],
  if_botd_bufdbl_in_cfg_read: [setter("if_botd_bufdbl_in_cfg_read", "set_instance", data("instance"))],
  if_botd_bufdbl_in_set_mod: [method("when_input", [other("input_configuration", "if_botd_bufdbl_in_cfg_mod")], "modify_output_setter", "if_botd_bufdbl_out_set_mod")],
  if_botd_bufdbl_in_set_read: [method("when_input", [other("input_configuration", "if_botd_bufdbl_in_cfg_read")], "read_output_setter", "if_botd_bufdbl_out_set_read")],
  if_botd_bufdbl_out_cfg_mod: outputs("if_botd_bufdbl_out_cfg_mod", true),
  if_botd_bufdbl_out_cfg_read: outputs("if_botd_bufdbl_out_cfg_read", false),
  if_botd_bufdbl_out_set_mod: [setter("if_botd_bufdbl_out_set_mod", "then_set_output", other("output_configuration", "if_botd_bufdbl_out_cfg_mod"))],
  if_botd_bufdbl_out_set_read: [setter("if_botd_bufdbl_out_set_read", "then_set_output", other("output_configuration", "if_botd_bufdbl_out_cfg_read"))],
};

/** The interfaces both statements (`mod`: MODIFY, `read`: READ) have. */
const mockStatement = (kind: "mod" | "read", name: "modify" | "read"): Record<string, Method[]> => ({
  [`if_botd_mockeml_inbldr_${kind}`]: [
    method("build_entity_part", [entity()], "entity_part", `if_botd_mockeml_entpart_${kind}`),
    method("build_input_for_eml", [], "input_configuration", `if_botd_mockeml_in_cfg_${kind}`),
  ],
  [`if_botd_mockeml_outbldr_${kind}`]: [method("build_output_for_eml", [], "result", `if_botd_mockeml_out_cfg_${kind}`)],
  [`if_botd_mockeml_in_cfg_${kind}`]: [setter(`if_botd_mockeml_in_cfg_${kind}`, "add_entity_part", other("entity_part", `if_botd_mockeml_entpart_${kind}`))],
  [`if_botd_mockeml_in_set_${kind}`]: [
    method("when_input", [other("input_configuration", `if_botd_mockeml_in_cfg_${kind}`)], `${name}_output_setter`, `if_botd_mockeml_out_set_${kind}`),
    method("ignore_input", [], `${name}_output_setter`, `if_botd_mockeml_out_set_${kind}`),
    method("when_partial_input", [other("input_configuration", `if_botd_mockeml_in_cfg_${kind}`)], `${name}_output_setter`, `if_botd_mockeml_out_set_${kind}`),
  ],
  [`if_botd_mockeml_out_set_${kind}`]: [
    setter(`if_botd_mockeml_out_set_${kind}`, "then_set_output", other("output_configuration", `if_botd_mockeml_out_cfg_${kind}`)),
    setter(`if_botd_mockeml_out_set_${kind}`, "for_times", times),
  ],
  [`if_botd_mockeml_verify_${name}`]: VERIFICATIONS,
});

const MOCK: Record<string, Method[]> = {
  ...environment("mockemlapi"),
  if_botd_mockemlapi_test_double: [
    method("configure_call", [], "bo_testdouble_configuration", "if_botd_mockeml_call_config"),
    method("clear_double"),
    method("verify", [], "behavior_verification", "if_botd_mockeml_verification"),
  ],
  if_botd_mockeml_call_config: [
    method("for_read", [], "read_input_setter", "if_botd_mockeml_in_set_read"),
    method("for_modify", [], "modify_input_setter", "if_botd_mockeml_in_set_mod"),
  ],
  if_botd_mockeml_in_cfgbldr: [
    method("for_modify", [], "input_config_builder_4_modify", "if_botd_mockeml_inbldr_mod"),
    method("for_read", [], "input_config_builder_4_read", "if_botd_mockeml_inbldr_read"),
  ],
  if_botd_mockeml_out_cfgbldr: [
    method("for_modify", [], "output_config_builder_4_modify", "if_botd_mockeml_outbldr_mod"),
    method("for_read", [], "output_config_builder_4_read", "if_botd_mockeml_outbldr_read"),
  ],
  ...mockStatement("mod", "modify"),
  ...mockStatement("read", "read"),
  if_botd_mockeml_entpart_mod: [
    setter("if_botd_mockeml_entpart_mod", "set_instances_for_create", table(), autoFillCid),
    setter("if_botd_mockeml_entpart_mod", "set_instances_for_create_ba", table(), autoFillCid),
    setter("if_botd_mockeml_entpart_mod", "set_instances_for_update", table()),
    setter("if_botd_mockeml_entpart_mod", "set_instances_for_delete", table()),
    setter("if_botd_mockeml_entpart_mod", "set_instances_for_action", table()),
  ],
  if_botd_mockeml_entpart_read: ["read", "read_ba", "function"].map((operation) => setter("if_botd_mockeml_entpart_read", `set_instances_for_${operation}`, table())),
  if_botd_mockeml_out_cfg_mod: [...outputs("if_botd_mockeml_out_cfg_mod", true), setter("if_botd_mockeml_out_cfg_mod", "set_result_for_action", table("result"))],
  if_botd_mockeml_out_cfg_read: [
    ...outputs("if_botd_mockeml_out_cfg_read", false),
    setter("if_botd_mockeml_out_cfg_read", "set_result_for_read", table("result")),
    setter("if_botd_mockeml_out_cfg_read", "set_result_for_read_ba", entity("source_entity_name"), { name: "assoc_name", type: "abp_association_name", as: "association" }, table("result")),
    setter("if_botd_mockeml_out_cfg_read", "set_result_for_function", table("result")),
  ],
  if_botd_mockeml_verification: [
    ...VERIFICATIONS,
    method("modify", [other("input_configuration", "if_botd_mockeml_in_cfg_mod", true)], "behavior_verification", "if_botd_mockeml_verify_modify"),
    method("read", [other("input_configuration", "if_botd_mockeml_in_cfg_read", true)], "behavior_verification", "if_botd_mockeml_verify_read"),
  ],
};

const signature = (m: Method, statement = "METHODS"): string => {
  const importing = m.importing.map((p) => `      ${p.name} TYPE ${p.type}${p.optional === true ? " OPTIONAL" : ""}`);
  const lines = [
    `  ${statement} ${m.name}`,
    ...(importing.length === 0 ? [] : ["    IMPORTING", ...importing]),
    ...(m.returning === undefined ? [] : [`    RETURNING VALUE(${m.returning.name}) TYPE REF TO ${m.returning.type}`]),
  ];
  return `${lines.join("\n")}.\n`;
};

const interfaceSource = (name: string, methods: Method[]): string => `INTERFACE ${name} PUBLIC.\n${methods.map((m) => signature(m)).join("")}ENDINTERFACE.\n`;

const kernelCall = (m: Method, object: boolean, variant = ""): string => {
  const call = `zrap_eml=>unit_bo( method = \`${m.name}\`${variant === "" ? "" : ` variant = \`${variant}\``}${object ? " object = me" : ""}${m.importing.map((p) => ` ${p.as} = ${p.name}`).join("")} )`;
  return m.returning === undefined ? `    ${call}.\n` : `    ${m.returning.name} ?= ${call}.\n`;
};

/** The class of all the objects of a variant. */
const objectClass = (name: string, interfaces: Record<string, Method[]>): string => `CLASS ${name} DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
${Object.keys(interfaces)
  .map((i) => `    INTERFACES ${i}.\n`)
  .join("")}ENDCLASS.

CLASS ${name} IMPLEMENTATION.
${Object.entries(interfaces)
  .flatMap(([i, methods]) => methods.map((m) => `  METHOD ${i}~${m.name}.\n${kernelCall(m, true)}  ENDMETHOD.\n`))
  .join("\n")}ENDCLASS.
`;

/** A class of the framework: its static methods. */
const staticClass = (name: string, variant: string, methods: Method[]): string => `CLASS ${name} DEFINITION PUBLIC FINAL CREATE PRIVATE.
  PUBLIC SECTION.
${methods.map((m) => signature(m, "  CLASS-METHODS")).join("")}ENDCLASS.

CLASS ${name} IMPLEMENTATION.
${methods.map((m) => `  METHOD ${m.name}.\n${kernelCall(m, false, variant)}  ENDMETHOD.\n`).join("\n")}ENDCLASS.
`;

const environmentClass = (variant: string): string =>
  staticClass(`cl_botd_${variant}_bo_test_env`, variant, [
    method("prepare_environment_config", [], "environment_config", `if_botd_${variant}_test_envcfg`),
    method("create", [other("environment_config", `if_botd_${variant}_test_envcfg`)], "result", `if_botd_${variant}_bo_test_env`),
  ]);

const TYPES = `INTERFACE if_botd_types_def PUBLIC.
  TYPES tt_bdef_root_entities TYPE STANDARD TABLE OF abp_root_entity_name WITH DEFAULT KEY.
ENDINTERFACE.
`;

const FIELDS_HANDLER = `INTERFACE if_botd_bufdbl_fields_handler PUBLIC.
  METHODS set_readonly_fields
    IMPORTING
      entity_name      TYPE abp_entity_name
      operation        TYPE abp_behv_op_modify
      association_name TYPE abp_association_name OPTIONAL
    CHANGING
      instances        TYPE STANDARD TABLE.
ENDINTERFACE.
`;

export const BO_DOUBLE_KERNEL_DEFINITION = `    "! Test doubles of the business objects (D194): cl_botd_*. The result is an object of the framework.
    CLASS-METHODS unit_bo
      IMPORTING method        TYPE string
                variant       TYPE string OPTIONAL
                object        TYPE REF TO object OPTIONAL
                other         TYPE REF TO object OPTIONAL
                data          TYPE any OPTIONAL
                name          TYPE csequence OPTIONAL
                association   TYPE csequence OPTIONAL
                flag          TYPE abap_bool OPTIONAL
                times         TYPE i OPTIONAL
      RETURNING VALUE(result) TYPE REF TO object.
`;

export const BO_DOUBLE_KERNEL_IMPLEMENTATION = `  METHOD unit_bo.\n  ENDMETHOD.\n`;

const intf = (name: string, source: string): FrameworkSource => ({ fileName: `${name}.intf.abap`, source });
const clas = (name: string, source: string): FrameworkSource => ({ fileName: `${name}.clas.abap`, source });

export const BO_DOUBLE_FRAMEWORK_SOURCES: FrameworkSource[] = [
  intf("if_botd_types_def", TYPES),
  intf("if_botd_bufdbl_fields_handler", FIELDS_HANDLER),
  ...Object.entries({ ...BUFFER, ...MOCK }).map(([name, methods]) => intf(name, interfaceSource(name, methods))),
  clas("zrap_cl_bo_buffer_double", objectClass("zrap_cl_bo_buffer_double", BUFFER)),
  clas("zrap_cl_bo_mock_double", objectClass("zrap_cl_bo_mock_double", MOCK)),
  // the kernel creates the objects: the name of their class makes them part of the build
  clas("cl_botd_txbufdbl_bo_test_env", `" objects: zrap_cl_bo_buffer_double\n${environmentClass("txbufdbl")}`),
  clas("cl_botd_mockemlapi_bo_test_env", `" objects: zrap_cl_bo_mock_double\n${environmentClass("mockemlapi")}`),
  clas(
    "cl_botd_mockemlapi_bldrfactory",
    `" objects: zrap_cl_bo_mock_double\n${staticClass("cl_botd_mockemlapi_bldrfactory", "mockemlapi", [
      method("get_input_config_builder", [], "input_config_builder", "if_botd_mockeml_in_cfgbldr"),
      method("get_output_config_builder", [], "output_config_builder", "if_botd_mockeml_out_cfgbldr"),
    ])}`,
  ),
];
