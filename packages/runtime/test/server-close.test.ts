/**
 * Closing the server (start().close, the restart of rapt dev): a request that never completes,
 * such as a large response a client stops reading, must not keep the close waiting forever.
 */

import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { closeApp } from "../src/server.js";

describe("closeApp", () => {
  it("cuts the connections still open after the grace period", async () => {
    const app = Fastify();
    app.get("/stuck", () => new Promise<never>(() => undefined));
    app.get("/ok", () => ({ ok: true }));
    const address = await app.listen({ port: 0, host: "127.0.0.1" });
    const pending = fetch(`${address}/stuck`).catch((error: unknown) => error);
    // the request is in progress on the server when the close starts
    await expect.poll(async () => (await fetch(`${address}/ok`)).status).toBe(200);
    const begin = Date.now();
    await closeApp(app, 300);
    expect(Date.now() - begin).toBeLessThan(5000);
    // the client sees its connection cut
    expect(await pending).toBeInstanceOf(Error);
  });

  it("returns as soon as the server is closed when nothing is in progress", async () => {
    const app = Fastify();
    app.get("/ok", () => ({ ok: true }));
    const address = await app.listen({ port: 0, host: "127.0.0.1" });
    expect((await fetch(`${address}/ok`)).status).toBe(200);
    const begin = Date.now();
    await closeApp(app, 10_000);
    expect(Date.now() - begin).toBeLessThan(2000);
  });
});
