/**
 * Attachments (D133): a RAWSTRING with `@Semantics.largeObject` is an Edm.Stream property, its
 * content read and written at its own URL (GET, PUT with its media type and its file name,
 * DELETE) through an update of the business object, its URL and MIME type in the payload.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, id, ROWS, type Browser } from "./browser.js";
import { generatedVariant, SERVICE, writableApp, type TestApp } from "./helpers.js";
import { attachmentVariant } from "./variants.js";

const RUNTIME_DIR = fileURLToPath(new URL("..", import.meta.url));
const JSON_HEADERS = { accept: "application/json" };
const PDF = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.from([0x00, 0xff, 0x80, 0x0a, 0xe9]), Buffer.from("\n%%EOF\n")]);

let t: TestApp;
let travel: string;

beforeAll(async () => {
  t = await writableApp(generatedVariant(attachmentVariant()));
  const list = await t.app.inject({ method: "GET", url: `${SERVICE}Travel?$top=1&$select=TravelUUID&$orderby=TravelID`, headers: JSON_HEADERS });
  travel = `${SERVICE}Travel(${(JSON.parse(list.body) as { value: Array<{ TravelUUID: string }> }).value[0]!.TravelUUID})`;
}, 180_000);

afterAll(async () => {
  await t?.close();
});

describe("attachments (D133)", () => {
  it("are streams in the $metadata, with their MIME type, file name and accepted types", async () => {
    const response = await t.app.inject({ method: "GET", url: `${SERVICE}$metadata` });
    const metadata = response.body.replace(/>\s+</g, "><");
    expect(metadata).toContain(`<Property Name="Attachment" Type="Edm.Stream"`);
    expect(metadata).toMatch(/<Annotations Target="[^"]+\/Attachment">(?:(?!<\/Annotations>).)*<Annotation Term="Core.MediaType" Path="MimeType"\/><Annotation Term="Core.ContentDisposition"><Record><PropertyValue Property="Type" String="inline"\/><PropertyValue Property="Filename" Path="FileName"\/><\/Record><\/Annotation><Annotation Term="Core.AcceptableMediaTypes"><Collection><String>application\/pdf<\/String><String>image\/\*<\/String><\/Collection><\/Annotation>/);
    expect(metadata).toMatch(/<Annotations Target="[^"]+\/MimeType">(?:(?!<\/Annotations>).)*<Annotation Term="Core.IsMediaType"\/>/);
  });

  it("are written, read and cleared at their own URL", async () => {
    const empty = JSON.parse((await t.app.inject({ method: "GET", url: travel, headers: JSON_HEADERS })).body) as Record<string, unknown>;
    expect(empty).not.toHaveProperty("Attachment");
    expect(empty).not.toHaveProperty("Attachment@odata.mediaReadLink");
    expect((await t.app.inject({ method: "GET", url: `${travel}/Attachment` })).statusCode).toBe(204);

    const put = await t.app.inject({
      method: "PUT",
      url: `${travel}/Attachment`,
      headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="Billet d'avion.pdf"; filename*=UTF-8''Billet%20d'avion%20%C3%A9t%C3%A9.pdf`, "if-match": "*" },
      payload: PDF,
    });
    expect(put.statusCode, put.body).toBe(204);
    expect(put.headers["etag"]).toBeDefined();

    const entity = JSON.parse((await t.app.inject({ method: "GET", url: travel, headers: JSON_HEADERS })).body) as Record<string, unknown>;
    expect(entity).not.toHaveProperty("Attachment");
    expect(entity["Attachment@odata.mediaContentType"]).toBe("application/pdf");
    expect(entity["Attachment@odata.mediaReadLink"]).toMatch(/^Travel\([^)]+\)\/Attachment$/);
    expect(entity).toMatchObject({ MimeType: "application/pdf", FileName: "Billet d'avion été.pdf" });

    const content = await t.app.inject({ method: "GET", url: `${travel}/Attachment` });
    expect(content.statusCode).toBe(200);
    expect(content.headers["content-type"]).toBe("application/pdf");
    expect(content.headers["content-disposition"]).toBe(`inline; filename="Billet d'avion été.pdf"; filename*=UTF-8''Billet%20d'avion%20%C3%A9t%C3%A9.pdf`);
    expect(content.rawPayload.equals(PDF)).toBe(true);

    // a type the attachment does not accept
    const text = await t.app.inject({ method: "PUT", url: `${travel}/Attachment`, headers: { "content-type": "text/plain", "if-match": "*" }, payload: "hello" });
    expect(text.statusCode).toBe(415);

    // the If-Match of the instance
    const stale = await t.app.inject({ method: "PUT", url: `${travel}/Attachment`, headers: { "content-type": "image/png", "if-match": 'W/"20000101000000"' }, payload: Buffer.from([1, 2, 3]) });
    expect(stale.statusCode).toBe(412);

    const removed = await t.app.inject({ method: "DELETE", url: `${travel}/Attachment`, headers: { "if-match": "*" } });
    expect(removed.statusCode, removed.body).toBe(204);
    expect((await t.app.inject({ method: "GET", url: `${travel}/Attachment` })).statusCode).toBe(204);
    const cleared = JSON.parse((await t.app.inject({ method: "GET", url: travel, headers: JSON_HEADERS })).body) as Record<string, unknown>;
    expect(cleared).not.toHaveProperty("Attachment@odata.mediaReadLink");
    expect(cleared).toMatchObject({ MimeType: "", FileName: "" });
  });

  it("serves an active MIME type as a sandboxed download, a passive one inline", async () => {
    const put = await t.app.inject({ method: "PUT", url: `${travel}/Attachment`, headers: { "content-type": "application/pdf", "if-match": "*" }, payload: "<script>alert(1)</script>" });
    expect(put.statusCode, put.body).toBe(204);
    const inline = await t.app.inject({ method: "GET", url: `${travel}/Attachment` });
    expect(inline.headers["content-type"]).toBe("application/pdf");
    expect(String(inline.headers["content-disposition"])).toMatch(/^inline/);

    // the MIME type element is written through the entity, as any other element
    for (const mime of ["text/html", "image/svg+xml", "text/html\r\nX-Injected: 1"]) {
      const patch = await t.app.inject({ method: "PATCH", url: travel, headers: { ...JSON_HEADERS, "content-type": "application/json", "if-match": "*" }, payload: { MimeType: mime } });
      expect(patch.statusCode, patch.body).toBeLessThan(300);
      const content = await t.app.inject({ method: "GET", url: `${travel}/Attachment` });
      expect(content.statusCode).toBe(200);
      expect(content.headers["content-security-policy"]).toBe("default-src 'none'; sandbox");
      expect(String(content.headers["content-disposition"])).toMatch(/^attachment/);
      expect(content.headers["x-injected"]).toBeUndefined();
    }
    await t.app.inject({ method: "DELETE", url: `${travel}/Attachment`, headers: { "if-match": "*" } });
  });
});

const browserType = chromium();

describe.skipIf(browserType === undefined)("attachments in the generated UI (D133)", () => {
  let browser: Browser | undefined;
  let ui: TestApp | undefined;
  afterAll(async () => {
    await browser?.close();
    await ui?.close();
  });

  it("uploads, opens and removes the attachment of an instance", async () => {
    const fixture = generatedVariant(attachmentVariant());
    ui = await writableApp(fixture, { ui: { dir: path.join((await fixture).dir, "ui"), resourcesFrom: RUNTIME_DIR } });
    await ui.app.listen({ port: 0, host: "127.0.0.1" });
    const base = `http://127.0.0.1:${(ui.app.server.address() as { port: number }).port}`;
    browser = await browserType!.launch();
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", (e: unknown) => errors.push(String(e)));
    await page.goto(`${base}/`);
    await page.locator(ROWS).first().waitFor({ timeout: 60_000 });
    await page.locator(`${ROWS} td`).nth(4).click();
    await page.locator(id("TravelObject", "edit")).waitFor({ timeout: 30_000 });
    // none yet; the upload button of a non-draft instance, in display mode
    await page.getByText("None", { exact: true }).first().waitFor({ timeout: 30_000 });
    await page.locator("input[type=file]").first().setInputFiles({ name: "Ticket.pdf", mimeType: "application/pdf", buffer: PDF });
    await page.getByText("Ticket.pdf", { exact: true }).waitFor({ timeout: 30_000 });
    const uuid = String(await page.evaluate(`sap.ui.require("sap/ui/core/Element").getElementById("container-rapt---TravelObject").getBindingContext().getProperty("TravelUUID")`));
    const stored = await ui.app.inject({ method: "GET", url: `${SERVICE}Travel(${uuid})/Attachment` });
    expect(stored.headers["content-type"]).toBe("application/pdf");
    expect(stored.rawPayload.equals(PDF)).toBe(true);
    // the link opens the content at its own URL
    const opened = await page.evaluate(`(function () {
      var oSupport = sap.ui.require("rapt/app/controller/support");
      var oView = sap.ui.require("sap/ui/core/Element").getElementById("container-rapt---TravelObject");
      return fetch(oSupport.streamUrl(oView.getController(), oView.getBindingContext(), "Attachment")).then(function (r) { return r.status + " " + r.headers.get("content-type"); });
    })()`);
    expect(opened).toBe("200 application/pdf");
    // removed: none again, and the instance can still be uploaded to (its new ETag)
    await page.locator("button[title=Remove]").first().click();
    await page.getByText("None", { exact: true }).first().waitFor({ timeout: 30_000 });
    expect((await ui.app.inject({ method: "GET", url: `${SERVICE}Travel(${uuid})/Attachment` })).statusCode).toBe(204);
    await page.locator("input[type=file]").first().setInputFiles({ name: "Photo.png", mimeType: "image/png", buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]) });
    await page.getByText("Photo.png", { exact: true }).waitFor({ timeout: 30_000 });
    expect(errors).toEqual([]);
  }, 180_000);
});
