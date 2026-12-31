/** `$apply` (D52): groupby, aggregate, filter, with $orderby, $top, $count and the access controls. */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseApply } from "../src/odata/uri/parser.js";
import { fixtureApp, SERVICE, type TestApp } from "./helpers.js";

let t: TestApp;
beforeAll(async () => {
  t = await fixtureApp();
});
afterAll(async () => {
  await t.close();
});

async function get(url: string): Promise<{ status: number; json: Record<string, unknown> }> {
  const response = await t.app.inject({ method: "GET", url: `${SERVICE}${url}`, headers: { accept: "application/json" } });
  return { status: response.statusCode, json: JSON.parse(response.body) as Record<string, unknown> };
}

describe("$apply", () => {
  it("parses the transformations of the analytical requests", () => {
    expect(parseApply("filter(OverallStatus eq 'O')/groupby((CurrencyCode),aggregate(TotalPrice with sum as Total,$count as Count))")).toEqual([
      { kind: "filter", filter: expect.objectContaining({ kind: "binary" }) },
      { kind: "groupby", properties: ["CurrencyCode"], aggregate: [{ property: "TotalPrice", method: "sum", alias: "Total" }, { method: "count", alias: "Count" }] },
    ]);
    expect(parseApply("aggregate(BookingFee with max as Max)")).toEqual([{ kind: "aggregate", aggregate: [{ property: "BookingFee", method: "max", alias: "Max" }] }]);
    expect(() => parseApply("compute(A as B)")).toThrow(/not supported/);
  });

  it("groups and aggregates", async () => {
    const byCurrency = await get("Travel?$apply=groupby((CurrencyCode),aggregate(TotalPrice with sum as Total,$count as Count))&$orderby=Total desc&$count=true");
    expect(byCurrency.status, JSON.stringify(byCurrency.json)).toBe(200);
    expect(byCurrency.json["@odata.count"]).toBe(2);
    expect(byCurrency.json["value"]).toEqual([
      { CurrencyCode: "EUR", Total: 1520.5, Count: 2 },
      { CurrencyCode: "USD", Total: 310, Count: 1 },
    ]);
    const filtered = await get(`Travel?$apply=${encodeURIComponent("filter(OverallStatus ne 'X')/aggregate(BookingFee with average as Average,TravelID with countdistinct as Travels)")}`);
    expect(filtered.json["value"]).toEqual([{ Average: 15, Travels: 2 }]);
    const top = await get("Travel?$apply=groupby((OverallStatus))&$orderby=OverallStatus&$top=2");
    expect(top.json["value"]).toEqual([{ OverallStatus: "A" }, { OverallStatus: "O" }]);
  });

  it("transforms the groups: filter, orderby, topcount, skip, top, a second aggregate (D235)", async () => {
    const values = async (apply: string, rest = ""): Promise<unknown> => {
      const { status, json } = await get(`Travel?$apply=${encodeURIComponent(apply)}${rest}`);
      expect(status, JSON.stringify(json)).toBe(200);
      return json["value"];
    };
    const totals = "groupby((CurrencyCode),aggregate(TotalPrice with sum as Total,$count as Count))";
    expect(await values(`${totals}/filter(Total gt 1000)`)).toEqual([{ CurrencyCode: "EUR", Total: 1520.5, Count: 2 }]);
    expect(await values(`${totals}/filter(CurrencyCode eq 'USD' and Count eq 1)`)).toEqual([{ CurrencyCode: "USD", Total: 310, Count: 1 }]);
    expect(await values(`${totals}/topcount(1,Total)`)).toEqual([{ CurrencyCode: "EUR", Total: 1520.5, Count: 2 }]);
    expect(await values(`${totals}/bottomcount(1,Total)`)).toEqual([{ CurrencyCode: "USD", Total: 310, Count: 1 }]);
    expect(await values(`${totals}/orderby(Total)/skip(1)/top(1)`)).toEqual([{ CurrencyCode: "EUR", Total: 1520.5, Count: 2 }]);
    expect(await values(`${totals}/orderby(Total)`)).toMatchObject([{ CurrencyCode: "USD" }, { CurrencyCode: "EUR" }]);
    expect(await values(`${totals}/aggregate(Total with max as Highest,$count as Groups)`)).toEqual([{ Highest: 1520.5, Groups: 2 }]);
    // of the instances, before they are grouped
    expect(await values("topcount(1,TotalPrice)/aggregate(TotalPrice with sum as Total,$count as Count)")).toMatchObject([{ Count: 1 }]);
    const counted = await get(`Travel?$apply=${encodeURIComponent(`${totals}/filter(Total gt 1000)`)}&$count=true`);
    expect(counted.json["@odata.count"]).toBe(1);
  });

  it("gives the rows of the sequences of concat one after the other, as OpenUI5 asks for them (D235)", async () => {
    const apply = "groupby((CurrencyCode),aggregate(TotalPrice with sum as Total))/concat(aggregate($count as UI5__count),orderby(Total desc)/top(1))";
    const { status, json } = await get(`Travel?$apply=${encodeURIComponent(apply)}`);
    expect(status, JSON.stringify(json)).toBe(200);
    expect(json["value"]).toEqual([{ UI5__count: 2 }, { CurrencyCode: "EUR", Total: 1520.5 }]);
    const grand = await get(`Travel?$apply=${encodeURIComponent("concat(aggregate(TotalPrice with sum as Total),groupby((CurrencyCode),aggregate(TotalPrice with sum as Total)))")}&$skip=1&$top=1&$count=true`);
    expect(grand.json["@odata.count"]).toBe(3);
    expect(grand.json["value"]).toEqual([{ CurrencyCode: "EUR", Total: 1520.5 }]);
  });

  it("refuses what it cannot do", async () => {
    expect((await get("Travel?$apply=groupby((Nothing))")).status).toBe(400);
    expect((await get("Travel?$apply=groupby((CurrencyCode))&$orderby=TotalPrice")).status).toBe(400);
    // the instances themselves: $orderby and $top
    expect((await get("Travel?$apply=topcount(2,TotalPrice)")).status).toBe(400);
    expect((await get("Travel?$apply=groupby((CurrencyCode))/filter(TotalPrice gt 1)")).status).toBe(400);
    expect((await get("Travel?$apply=topcount(x,TotalPrice)")).status).toBe(400);
    expect((await get("Travel?$apply=compute(TotalPrice as Same)")).status).toBe(501);
    expect((await get("Travel?$apply=concat(groupby((CurrencyCode)),groupby((OverallStatus)))/top(1)")).status).toBe(501);
  });
});
