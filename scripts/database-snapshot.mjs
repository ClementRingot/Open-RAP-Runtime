#!/usr/bin/env node
// Writes the database of a released version (D190): the Travel fixture with the variants that use
// the most framework tables, built and started by the published `@open-rap/cli@<version>` on
// PostgreSQL, a few requests, then its dump in fixtures/databases/<version>.sql and its backup in
// <version>.jsonl.gz (D191). The test packages/runtime/test/upgrade.test.ts starts the current
// version on each of them, and restores each backup.
//
//   DATABASE_URL=postgres://… node scripts/database-snapshot.mjs 0.11.3
//
// Run it once for the last release of each minor version, and commit the files. The database user
// creates a schema `rapt_snapshot`, dropped at the end; pg_dump is needed.

import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applyVariants } from "./lib/roundtrip.mjs";

/** The variants of the snapshot, also applied by the test. */
const VARIANTS = ["draft", "events", "jobs", "changedocs"];
const SCHEMA = "rapt_snapshot";
const PORT = 8199;

const version = process.argv[2];
const url = process.env["DATABASE_URL"];
if (!/^\d+\.\d+\.\d+/.test(version ?? "") || url === undefined) {
  process.stderr.write("Usage: DATABASE_URL=postgres://… node scripts/database-snapshot.mjs <released version>\n");
  process.exit(2);
}
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(path.join(tmpdir(), "rapt-snapshot-"));
const psql = (statement) => execFileSync("psql", ["-X", "-w", "-q", "-v", "ON_ERROR_STOP=1", "-d", url, "-c", statement], { stdio: ["ignore", "inherit", "inherit"] });
const clean = () => psql(`SET client_min_messages = warning; DROP SCHEMA IF EXISTS ${SCHEMA}, ${SCHEMA}_rapt_abap CASCADE`);
let server;
try {
  writeFileSync(path.join(work, "package.json"), JSON.stringify({ private: true }));
  execFileSync("npm", ["install", "--no-audit", "--no-fund", "--silent", `@open-rap/cli@${version}`], { cwd: work, stdio: "inherit" });
  cpSync(path.join(root, "fixtures", "travel"), path.join(work, "app"), { recursive: true });
  applyVariants(path.join(work, "app", "src"), JSON.parse(readFileSync(path.join(root, "fixtures", "variants.json"), "utf8")), VARIANTS);
  execFileSync(path.join(work, "node_modules", ".bin", "rapt"), ["build", path.join(work, "app"), "--out", path.join(work, "dist")], { stdio: ["ignore", "ignore", "inherit"] });

  clean();
  psql(`CREATE SCHEMA ${SCHEMA}`);
  const base = `http://localhost:${PORT}`;
  const env = {
    PATH: process.env["PATH"],
    DATABASE_URL: `${url}${url.includes("?") ? "&" : "?"}options=-c+search_path%3D${SCHEMA}`,
    PORT: String(PORT),
    AUTH_MODE: "none",
    DEV_USER: "first.user@example.com",
    DEV_ROLES: "travel_manager",
    IDENTITY: "on",
    // a password of the snapshot only
    IDENTITY_ADMIN_PASSWORD: "snapshot password",
    IDENTITY_REDIRECT_ORIGINS: "https://client.example.com",
  };
  server = spawn("node", [path.join(work, "dist", "server.mjs")], { cwd: path.join(work, "dist"), env, stdio: ["ignore", "ignore", "inherit"] });
  let ready = false;
  for (let i = 0; i < 60 && !ready; i++) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    ready = await fetch(`${base}/health`).then((r) => r.ok, () => false);
  }
  if (!ready) {
    throw new Error("the application did not start");
  }
  const model = JSON.parse(readFileSync(path.join(work, "dist", "model", "model.json"), "utf8"));
  const service = `${base}${model.service.path ?? ""}`;
  const call = async (method, target, body) => {
    const response = await fetch(target.startsWith("/") ? `${base}${target}` : `${service}${target}`, {
      method,
      headers: { "content-type": "application/json", accept: "application/json", "if-match": "*" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`${method} ${target}: ${response.status} ${text}`);
    }
    return text === "" ? undefined : JSON.parse(text);
  };
  const namespace = /Schema Namespace="([^"]+)"/g;
  const metadata = await (await fetch(`${service}$metadata`)).text();
  const own = [...metadata.matchAll(namespace)].map((m) => m[1]).find((n) => n.startsWith("com."));
  // two travels created and saved
  const travels = [];
  for (const Description of ["First travel", "Second travel"]) {
    const draft = await call("POST", "Travel", { AgencyID: "070001", CustomerID: "000100", BeginDate: "2026-07-01", EndDate: "2026-07-15", TravelID: Description === "First travel" ? "00000001" : "00000002", BookingFee: 20.5, CurrencyCode: "EUR", Description });
    await call("POST", `Travel(TravelUUID=${draft.TravelUUID},IsActiveEntity=false)/_Booking`, { BookingID: "0001", BookingDate: "2026-06-01", CarrierID: "LH", ConnectionID: "0400", FlightDate: "2026-07-02", FlightPrice: 150, CurrencyCode: "EUR" });
    travels.push(await call("POST", `Travel(TravelUUID=${draft.TravelUUID},IsActiveEntity=false)/${own}.Activate`, {}));
  }
  const key = (travel, active) => `Travel(TravelUUID=${travel.TravelUUID},IsActiveEntity=${active})`;
  // a saved change (change documents, events), an accepted travel (job), then a draft left open
  await call("POST", `${key(travels[0], true)}/${own}.Edit`, {});
  await call("PATCH", key(travels[0], false), { Description: `Saved by ${version}` });
  await call("POST", `${key(travels[0], false)}/${own}.Activate`, {});
  await call("POST", `${key(travels[1], true)}/${own}.acceptTravel`, {});
  await call("POST", `${key(travels[0], true)}/${own}.Edit`, {});
  await call("PATCH", key(travels[0], false), { Description: `Draft of ${version}` });
  await call("PUT", "$variants?page=Travel", { items: [{ key: "mine", title: "My view", content: {} }] });
  await call("POST", "/identity/register", { client_name: "Snapshot client", redirect_uris: ["https://client.example.com/callback"] });
  await new Promise((resolve) => setTimeout(resolve, 1500));
  server.kill();
  await new Promise((resolve) => server.once("exit", resolve));
  server = undefined;

  // the signing key is a private key: the current version writes a new one
  psql(`DELETE FROM ${SCHEMA}.rapt_identity_key`);
  const out = path.join(root, "fixtures", "databases");
  mkdirSync(out, { recursive: true });
  execFileSync("node", [path.join(work, "dist", "server.mjs"), "backup", path.join(out, `${version}.jsonl.gz`)], { cwd: path.join(work, "dist"), env, stdio: ["ignore", "ignore", "inherit"] });
  const dump = execFileSync("pg_dump", ["-w", "-d", url, "-n", SCHEMA, "--no-owner", "--no-privileges", "--inserts"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const statements = dump
    .split("\n")
    // the settings of the session, the meta-commands of psql and the comments of pg_dump
    .filter((line) => !/^(SET |SELECT pg_catalog\.set_config|\\|--)/.test(line))
    .join("\n")
    .replaceAll(`${SCHEMA}_rapt_abap`, "rapt_abap")
    .replaceAll(`CREATE SCHEMA ${SCHEMA};`, "")
    .replaceAll(`${SCHEMA}.`, "public.")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  writeFileSync(path.join(out, `${version}.sql`), `-- The database of the Travel fixture (${VARIANTS.join(", ")}) written by Open RAP Runtime ${version}: scripts/database-snapshot.mjs\n\n${statements}\n`);
  process.stdout.write(`fixtures/databases/${version}.sql and ${version}.jsonl.gz written\n`);
} finally {
  server?.kill();
  clean();
  rmSync(work, { recursive: true, force: true });
}
