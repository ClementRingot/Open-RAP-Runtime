// The former GitHub Pages website of the project (https://clementringot.github.io/Open-Rap-Runtime/)
// redirects to its new address, https://open-rap-runtime.abaper.app/ (D155): one page per former
// URL (home, feedback, each documentation page docs/<name>.html, screenshots, .vsix) sends the
// visitor to the same page of the new website, and 404.html sends the others to its home.
// GitHub Pages cannot answer with a 301: each page has a canonical link, a refresh and a script
// that keeps the anchor (#anchor-<id> of the former pages → #<id>).
//
//   node scripts/build-redirects.mjs _site
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SITE = "https://open-rap-runtime.abaper.app";
const REPO = "https://github.com/ClementRingot/Open-RAP-Runtime";
const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.resolve(process.argv[2] ?? path.join(repo, "_site"));

/** Former path → new URL. */
const targets = new Map([
  ["index.html", `${SITE}/`],
  ["feedback.html", `${SITE}/feedback/`],
  ["docs/index.html", `${SITE}/docs/`],
  ["open-rap-runtime-vscode.vsix", `${REPO}/releases/latest`],
]);
// The documentation pages the former website rendered: docs/*.md and, from the root, these files.
const documents = readdirSync(path.join(repo, "docs")).filter((f) => f.endsWith(".md"));
for (const name of ["KNOWN_GAPS.md", "AGENTS.md", "PLAN.md"]) {
  if (existsSync(path.join(repo, name))) documents.push(name);
}
for (const file of documents) {
  const id = file.replace(/\.md$/i, "").toLowerCase();
  // AGENTS.md and PLAN.md concern the contributors: they stay in the repository.
  const target = ["agents", "plan"].includes(id) ? `${REPO}/blob/main/${file}` : `${SITE}/docs/${id.replace(/_/g, "-")}/`;
  targets.set(`docs/${id}.html`, target);
}
for (const image of readdirSync(path.join(repo, "docs", "images"))) {
  targets.set(`images/${image}`, `${SITE}/images/${image}`);
}

const escape = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const page = (target) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Open RAP Runtime has moved</title>
  <meta name="robots" content="noindex">
  <link rel="canonical" href="${escape(target)}">
  <meta http-equiv="refresh" content="0; url=${escape(target)}">
  <script>location.replace(${JSON.stringify(target)} + location.hash.replace(/^#anchor-/, "#"));</script>
</head>
<body>
  <p>Open RAP Runtime has moved to <a href="${escape(target)}">${escape(target)}</a>.</p>
</body>
</html>
`;

rmSync(out, { recursive: true, force: true });
for (const [former, target] of targets) {
  // A file (.png, .vsix) cannot redirect: its page is served at the same name, as HTML, by GitHub
  // Pages only when the name ends with .html, so those get a folder with an index.html.
  const file = former.endsWith(".html") ? former : path.join(former, "index.html");
  mkdirSync(path.dirname(path.join(out, file)), { recursive: true });
  writeFileSync(path.join(out, file), page(target));
}
writeFileSync(
  path.join(out, "404.html"),
  page(`${SITE}/`).replace(
    "<script>",
    `<script>var p = location.pathname.replace(/^\\/Open-Ra[pP]-Runtime/i, ""); if (/^\\/docs\\/\\w+\\.html$/.test(p)) { location.replace(${JSON.stringify(SITE)} + p.replace(/\\.html$/, "/").replace(/_/g, "-")); } else `,
  ),
);
console.log(`${out}: ${targets.size} redirections to ${SITE}`);
