/**
 * The requests of the HTTP services (decision D212), on the ABAP side: the handler class
 * (IF_HTTP_SERVICE_EXTENSION) runs in an ABAP session of its own, where it ends its LUWs itself
 * (COMMIT ENTITIES, ROLLBACK ENTITIES), reads the request and fills the response.
 */

import type { HttpServiceModel } from "@open-rap/model";
import type { Kysely } from "kysely";
import type { User } from "../auth/user.js";
import type { RapRuntime } from "../rap/runtime.js";
import { abapGlobal, abapString, appendRow, component, rowsOf, type AbapData } from "./convert.js";

/** A request as an HTTP service receives it. */
export interface HttpServiceRequest {
  method: string;
  /** The path below the service, `/orders/1`, or an empty text. */
  pathInfo: string;
  /** The path and the query as the client wrote them. */
  uri: string;
  /** The query, without `?`. */
  query: string;
  protocol: string;
  headers: Record<string, string>;
  body: Buffer;
}

export interface HttpServiceResponse {
  status: number;
  reason: string;
  headers: Array<{ name: string; value: string }>;
  body: Buffer;
}

/** A request being answered: what the kernel gives to the handler class and takes from it. */
export interface HttpServiceCall {
  service: HttpServiceModel;
  request: HttpServiceRequest;
  response?: HttpServiceResponse;
}

type Input = Record<string, AbapData> | undefined;
type Field = { name: string; value: string };

/** The text of a body, in the character set of its content type (UTF-8 by default). */
function textOf(body: Buffer, contentType: string): string {
  const charset = /charset\s*=\s*"?([^";\s]+)/i.exec(contentType)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    return body.toString("utf8");
  }
}

/** The fields of the query, then those of a form. */
function formFields(request: HttpServiceRequest, text: string): Field[] {
  const contentType = (request.headers["content-type"] ?? "").toLowerCase();
  const form = contentType.startsWith("application/x-www-form-urlencoded") ? text : "";
  return [request.query, form].flatMap((fields) => [...new URLSearchParams(fields)].map(([name, value]) => ({ name, value })));
}

/** The header fields, and the pseudo header fields of the ICF (`~path_info`…). */
function headerFields(call: HttpServiceCall): Field[] {
  const { request, service } = call;
  const pseudo: Record<string, string> = {
    "~request_method": request.method,
    "~request_uri": request.uri,
    "~path": request.uri.split("?")[0] ?? "",
    "~path_info": request.pathInfo,
    "~script_name": service.path,
    "~query_string": request.query,
    "~server_protocol": request.protocol,
  };
  return Object.entries({ ...request.headers, ...pseudo }).map(([name, value]) => ({ name, value }));
}

export function installHttpServices(kernel: AbapData, runtime: RapRuntime): void {
  const running = (): HttpServiceCall => {
    const call = runtime.context().http;
    if (call === undefined) {
      throw new Error("no HTTP service is running");
    }
    return call;
  };
  const fill = (table: AbapData | undefined, fields: Field[]): void => {
    table?.clear();
    for (const field of fields) {
      appendRow(table, (row) => {
        component(row, "name")?.set(field.name);
        component(row, "value")?.set(field.value);
      });
    }
  };

  kernel.http_service_request = async (input: Input): Promise<void> => {
    const call = running();
    const { request } = call;
    const text = textOf(request.body, request.headers["content-type"] ?? "");
    input?.["method"]?.set(request.method);
    input?.["path"]?.set(request.uri.split("?")[0] ?? "");
    input?.["query"]?.set(request.query);
    fill(input?.["headers"], headerFields(call));
    fill(input?.["form"], formFields(request, text));
    input?.["body"]?.set(text);
    input?.["binary"]?.set(request.body.toString("hex").toUpperCase());
  };

  kernel.http_service_response = async (input: Input): Promise<void> => {
    const binary = abapString(input?.["binary"]);
    const text = String(input?.["body"]?.get?.() ?? "");
    const headers = rowsOf(input?.["headers"]).map((row): Field => ({ name: abapString(component(row, "name")).toLowerCase(), value: abapString(component(row, "value")) }));
    if ((binary !== "" || text !== "") && !headers.some((h) => h.name === "content-type")) {
      // the default of the ICF for a text
      headers.push({ name: "content-type", value: binary === "" ? "text/html; charset=utf-8" : "application/octet-stream" });
    }
    running().response = {
      status: Number(input?.["status"]?.get?.() ?? 200),
      reason: abapString(input?.["reason"]),
      headers,
      body: binary === "" ? Buffer.from(text, "utf8") : Buffer.from(binary, "hex"),
    };
  };
}

/**
 * Answers a request with the handler class of the service. An exception the class does not handle
 * is an Error with its text; what the class did not commit is then undone.
 */
export async function runHttpService(runtime: RapRuntime, db: Kysely<unknown>, user: User, language: string, service: HttpServiceModel, request: HttpServiceRequest): Promise<HttpServiceResponse> {
  const call: HttpServiceCall = { service, request };
  let unsaved: boolean;
  try {
    ({ unsaved } = await runtime.session(db, user, language, call, async () => {
      await abapGlobal().Classes["ZRAP_CL_HTTP_SERVICE"].zrap_run({ class_name: new (abapGlobal().types.String)().set(service.className) });
    }));
  } catch (error) {
    const name = (error as { constructor?: { INTERNAL_NAME?: string } })?.constructor?.INTERNAL_NAME;
    const text = name !== undefined ? `${name}: ${runtime.bridge.exceptionText(error)}` : error instanceof Error ? error.message : String(error);
    throw new Error(`HTTP service ${service.name} (${service.className}): ${text}`, { cause: error });
  }
  if (unsaved) {
    process.stderr.write(`open-rap-runtime: HTTP service ${service.name}: ${service.className} ended without COMMIT ENTITIES: what waited for a commit (changes of business objects, e-mails, background processes) is lost\n`);
  }
  if (call.response === undefined) {
    throw new Error(`HTTP service ${service.name} (${service.className}): no response`);
  }
  return call.response;
}
