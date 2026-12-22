// The tutorial from a clean machine (C2, D198): `node scripts/clean-machine.mjs` follows
// docs/TUTORIAL.md in an empty folder, with an empty home (no npm cache, no configuration), and the
// packages of this commit as npm would publish them (after `pnpm build`).
//   --published        the version on npm instead (`latest`)
//   --docker           step 6 with docker compose; without it, with the PostgreSQL of DATABASE_URL
//   --keep             the folder is left there
// Each command it runs is one the tutorial prints: a command that changes in one of them only
// makes it fail.

import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { addField, documented } from "./lib/tutorial.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TUTORIAL = readFileSync(path.join(ROOT, "docs", "TUTORIAL.md"), "utf8");
const has = (option) => process.argv.includes(option);
const base = mkdtempSync(path.join(tmpdir(), "rapt-clean-"));
const work = path.join(base, "work");
const home = path.join(base, "home");
const prefix = path.join(base, "npm");
for (const dir of [work, home, prefix]) {
  mkdirSync(dir);
}

/** Only what a new machine has: Node.js, npm, the network. */
const env = { HOME: home, PATH: `${path.join(prefix, "bin")}${path.delimiter}${process.env.PATH}`, npm_config_prefix: prefix };
for (const name of ["HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "DOCKER_HOST", "LANG"]) {
  if (process.env[name] !== undefined) {
    env[name] = process.env[name];
  }
}

const fail = (message) => {
  throw new Error(message);
};
const step = (title) => console.log(`\n== ${title}`);

/** Runs a command of the tutorial; its output, or the reason it failed. Not spawnSync: the registry answers meanwhile. */
async function run(command, { cwd = work, extra = {}, code = 0 } = {}) {
  documented(TUTORIAL, command);
  console.log(`$ ${command}`);
  const child = spawn(command, { cwd, env: { ...env, ...extra }, shell: true, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (chunk) => (output += chunk));
  }
  const status = await new Promise((resolve, reject) => child.once("error", reject).once("close", resolve));
  if (status !== code) {
    fail(`${command}: exit code ${status}, not ${code}\n${output.slice(-4000)}`);
  }
  return output;
}

const running = new Set();
/** Starts a command of the tutorial that stays; stop() ends it and all it started. */
function start(command, { cwd = work, extra = {} } = {}) {
  documented(TUTORIAL, command);
  console.log(`$ ${command} &`);
  const child = spawn(command, { cwd, env: { ...env, ...extra }, shell: true, detached: true });
  const server = { output: "", ended: false };
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (chunk) => (server.output += chunk));
  }
  const exited = new Promise((resolve) => child.once("exit", resolve));
  exited.then(() => (server.ended = true));
  server.stop = async (signal = "SIGTERM") => {
    running.delete(server);
    if (!server.ended) {
      process.kill(-child.pid, signal);
      await exited;
    }
  };
  running.add(server);
  return server;
}

/** Waits for an answer that `ready` accepts. */
async function answer(url, ready, server, seconds = 120) {
  let last = "no answer";
  for (const end = Date.now() + seconds * 1000; Date.now() < end; ) {
    if (server?.ended) {
      fail(`the server stopped\n${server.output.slice(-4000)}`);
    }
    try {
      const response = await fetch(url, { redirect: "manual" });
      const text = await response.text();
      if (ready(response, text)) {
        return { response, text };
      }
      last = `${response.status} ${text.slice(0, 300)}`;
    } catch (error) {
      last = String(error.cause ?? error);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return fail(`${url}: ${last}\n${server?.output.slice(-4000) ?? ""}`);
}

async function send(url, method, body, headers = {}) {
  const response = await fetch(url, { method, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const text = await response.text();
  return response.ok ? JSON.parse(text || "{}") : fail(`${method} ${url}: ${response.status} ${text.slice(0, 1000)}`);
}

/**
 * The four packages of this commit, served as the npm registry serves them, for the scope @open-rap
 * only: `npm install -g @open-rap/cli` is the command of the tutorial, and everything else comes from npm.
 */
async function registry() {
  const packages = new Map();
  for (const name of ["model", "compiler", "runtime", "cli"]) {
    const into = path.join(base, "packs", name);
    mkdirSync(into, { recursive: true });
    const packed = spawnSync("pnpm", ["pack", "--pack-destination", into], { cwd: path.join(ROOT, "packages", name), encoding: "utf8" });
    const [archive] = readdirSync(into);
    if (packed.status !== 0 || archive === undefined) {
      fail(`pnpm pack ${name}: ${packed.stderr}`);
    }
    const file = path.join(into, archive);
    // the manifest of the archive: pnpm has replaced the workspace: versions in it
    const manifest = JSON.parse(spawnSync("tar", ["-xzOf", file, "package/package.json"], { encoding: "utf8" }).stdout);
    packages.set(manifest.name, { file, manifest });
  }
  const server = createServer((request, response) => {
    const name = decodeURIComponent((request.url ?? "").slice(1).replace(/\.tgz$/, ""));
    const found = packages.get(name);
    if (found === undefined) {
      response.writeHead(404).end();
    } else if (request.url.endsWith(".tgz")) {
      response.end(readFileSync(found.file));
    } else {
      const { version } = found.manifest;
      const dist = { tarball: `http://${request.headers.host}/${encodeURIComponent(name)}.tgz` };
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ name, "dist-tags": { latest: version }, versions: { [version]: { ...found.manifest, dist } } }));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  writeFileSync(path.join(home, ".npmrc"), `@open-rap:registry=http://127.0.0.1:${server.address().port}/\n`);
  return { close: () => server.close(), version: packages.get("@open-rap/cli").manifest.version };
}

const ORIGIN = "http://localhost:8080";
const SERVICE = `${ORIGIN}/sap/opu/odata4/sap/zmg_ui_sales_o4/srvd/sap/zmg_ui_sales/0001`;
const ok = (response) => response.ok;

/** A read and a change through OData, the page of the application. */
async function useApplication(server) {
  await answer(`${ORIGIN}/health`, ok, server);
  const { text } = await answer(`${SERVICE}/Customer?$count=true`, ok, server);
  const before = JSON.parse(text)["@odata.count"];
  const { CustomerUUID, CustomerID, "@odata.etag": etag } = await send(`${SERVICE}/Customer`, "POST", { Name: "Clean Machine" });
  if (Number(CustomerID) <= 0) {
    fail(`the customer has no number: ${CustomerID}`);
  }
  await send(`${SERVICE}/Customer(${CustomerUUID})`, "PATCH", { City: "Lille" }, { "if-match": etag });
  const after = JSON.parse((await answer(`${SERVICE}/Customer?$count=true&$filter=City eq 'Lille'`, ok, server)).text);
  if (after["@odata.count"] !== 1) {
    fail(`the change is not there: ${JSON.stringify(after)}`);
  }
  await answer(`${ORIGIN}/ui/index.html`, ok, server);
  console.log(`   ${before} customers, one created (${CustomerID}) and changed`);
  return before;
}

/** What a browser meets with the sign-in: no data, and the page that asks for the password. */
async function signInAsked(server) {
  await answer(`${ORIGIN}/health`, ok, server, 240);
  await answer(`${SERVICE}/Customer`, (response) => response.status === 401, server);
  const login = await answer(`${ORIGIN}/`, (response) => response.status === 302, server);
  let url = new URL(login.response.headers.get("location"), ORIGIN);
  for (let hop = 0; hop < 5; hop += 1) {
    const response = await fetch(url, { redirect: "manual" });
    if (response.status !== 302) {
      const page = await response.text();
      if (!response.ok || !page.includes('type="password"')) {
        fail(`${url}: ${response.status}, not the page that asks for the password\n${page.slice(0, 500)}`);
      }
      console.log("   no data without sign-in; the page asks for the password");
      return;
    }
    url = new URL(response.headers.get("location"), url);
  }
  fail("the sign-in goes round in circles");
}

async function follow() {
  step("1. Install");
  const local = has("--published") ? undefined : await registry();
  try {
    await run("npm install -g @open-rap/cli");
  } finally {
    local?.close();
  }
  const version = spawnSync("rapt --help", { env, shell: true, encoding: "utf8" }).stdout.split("\n")[0];
  if (local !== undefined && !version.includes(local.version)) {
    fail(`rapt is not ${local.version}: ${version}`);
  }
  console.log(`   ${version}`);

  step("2. Create the application");
  await run("rapt new sales --template management");

  step("3. Develop, and a change");
  const dev = start("rapt dev sales");
  await useApplication(dev);
  addField(TUTORIAL, path.join(work, "sales"));
  await answer(`${SERVICE}/$metadata`, (_, text) => text.includes('Name="VATNumber"'), dev);
  const kept = await answer(`${SERVICE}/Customer?$filter=City eq 'Lille'&$select=Name,VATNumber`, ok, dev);
  if (!kept.text.includes("Clean Machine")) {
    fail(`the customer is lost after the change: ${kept.text}`);
  }
  console.log("   VATNumber is in the service, the customers are kept");
  await dev.stop("SIGINT");

  step("4. Check");
  await run("rapt abapgit sales --check", { code: 1 }); // the XML of the changed table is outdated
  await run("rapt check sales --warnings-as-errors");
  await run("rapt abapgit sales");
  await run("rapt abapgit sales --check");

  step("5. Build, with an embedded database");
  await run("rapt build sales --out out/sales");
  const app = path.join(work, "out", "sales");
  await run("npm install", { cwd: app });
  const demo = start("PGLITE_DIR=./data SEED=auto npm start", { cwd: app });
  if ((await useApplication(demo)) !== 3) {
    fail("SEED=auto has not loaded the three customers");
  }
  await demo.stop();

  step("6. Run it on a server");
  if (has("--docker")) {
    try {
      await run("docker compose --env-file identity.env up --build -d", { cwd: app });
      await signInAsked();
    } catch (error) {
      console.error(spawnSync("docker compose --env-file identity.env logs --tail 100", { cwd: app, env, shell: true, encoding: "utf8" }).stdout);
      throw error;
    } finally {
      spawnSync("docker compose --env-file identity.env down -v", { cwd: app, env, shell: true });
    }
  }
  const { DATABASE_URL } = process.env;
  if (DATABASE_URL === undefined) {
    console.log("   no DATABASE_URL: not run on PostgreSQL");
    return;
  }
  const identity = Object.fromEntries(
    readFileSync(path.join(app, "identity.env"), "utf8").split("\n").filter((line) => /^\w+=/.test(line)).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  );
  // the schema of this run: the database may hold something else
  const schema = `clean_${process.pid}`;
  const psql = (sql) => {
    const done = spawnSync(process.execPath, ["--input-type=module", "-e", `import pg from ${JSON.stringify(path.join(app, "node_modules", "pg", "lib", "index.js"))};
      const c = new pg.Client(process.env.DATABASE_URL); await c.connect(); await c.query(process.env.SQL); await c.end();`], { env: { ...env, DATABASE_URL, SQL: sql }, encoding: "utf8" });
    return done.status === 0 || fail(done.stderr);
  };
  const url = new URL(DATABASE_URL);
  url.searchParams.set("options", `-c search_path=${schema}`);
  const extra = { DATABASE_URL: url.href };
  psql(`create schema ${schema}`);
  try {
    const server = start("npm start", { cwd: app, extra: { ...extra, ...identity } });
    await signInAsked(server);
    await server.stop();

    step("7. Operate");
    writeFileSync(path.join(app, "customers.csv"), "Name,City\nPort Hotel,Lille\n,Nowhere\n");
    const imported = await run("npm run import -- Customer customers.csv", { cwd: app, extra, code: 1 });
    if (!imported.includes("customers.csv:3: Enter the name of the customer") || !imported.includes("1 created, 1 failed (2 rows)")) {
      fail(`the import does not answer as the tutorial says\n${imported}`);
    }
    const saved = await run("npm run backup -- backup.jsonl.gz", { cwd: app, extra });
    console.log(`   ${/backup written to .*/.exec(saved)?.[0] ?? fail(`no backup\n${saved}`)}`);
  } finally {
    psql(`drop schema ${schema} cascade`);
  }
}

const started = Date.now();
try {
  await follow();
  console.log(`\n✓ the tutorial works from a clean machine (${Math.round((Date.now() - started) / 1000)} s)`);
} catch (error) {
  console.error(`\n✗ ${error.message}`);
  process.exitCode = 1;
} finally {
  for (const server of [...running]) {
    await server.stop("SIGKILL");
  }
  if (has("--keep")) {
    console.log(base);
  } else {
    rmSync(base, { recursive: true, force: true });
  }
}
