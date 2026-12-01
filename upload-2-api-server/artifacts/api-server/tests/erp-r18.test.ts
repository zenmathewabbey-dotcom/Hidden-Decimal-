// R18: the market-implied equity risk premium — read from the source, dated, and never later than the valuation date.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ERP_TABLE, PUBLICATION_LAG_DAYS, currentImpliedErp, erpAsOf, parseDamodaranErp, resetErpCache } from "../src/lib/stock-valuation/erp";

const page = `<p><b>Implied ERP on October 1, 2026</b> = 4.20% (Trailing 12 month, with adjusted payout); 3.70% (Trailing 12 month cash yield)</p>`;

test("the headline premium and its date are read from the source page", () => {
  assert.deepEqual(parseDamodaranErp(page), { pct: 4.2, asOf: "2026-10-01" });
  assert.deepEqual(parseDamodaranErp("Implied ERP on&nbsp;March 1, 2027 =&nbsp;4.6% (Trailing 12 month, with adjusted payout)"), { pct: 4.6, asOf: "2027-03-01" });
  assert.equal(parseDamodaranErp("Implied ERP on October 1, 2026 = 3.70% (Trailing 12 month cash yield)"), null, "only the headline measure");
  assert.equal(parseDamodaranErp("Implied ERP on October 1, 2026 = 42% (Trailing 12 month, with adjusted payout)"), null, "implausible figures are parsing errors");
  assert.equal(parseDamodaranErp("<html>nothing here</html>"), null);
});

test("a past valuation only uses a premium that had been published by its date", () => {
  assert.equal(PUBLICATION_LAG_DAYS, 7);
  assert.equal(erpAsOf("2026-01-05")!.pct, 4.33, "the 1 January 2026 figure was not yet out");
  assert.equal(erpAsOf("2026-01-08")!.pct, 4.23);
  assert.equal(erpAsOf("2026-10-21")!.pct, 4.2);
  assert.equal(erpAsOf("2016-06-30")!.pct, 6.12);
  assert.equal(erpAsOf("2020-03-31")!.asOf, "2020-01-01");
  assert.equal(erpAsOf("2005-06-30"), null, "before the table: no figure, never a guess");
  for (let i = 1; i < ERP_TABLE.length; i += 1) assert.ok(ERP_TABLE[i].asOf > ERP_TABLE[i - 1].asOf, "table in date order");
});

test("today's premium comes from the source, falls back to the latest published figure, and is never newer than today", async () => {
  const realFetch = globalThis.fetch;
  try {
    resetErpCache();
    globalThis.fetch = (async () => new Response(page.replace("October 1, 2026", "November 1, 2026").replace("4.20%", "4.31%"), { status: 200 })) as typeof fetch;
    const live = await currentImpliedErp("2026-11-03");
    assert.equal(live.live, true);
    assert.equal(live.pct, 4.31);
    assert.equal(live.asOf, "2026-11-01");
    resetErpCache();
    globalThis.fetch = (async () => { throw new Error("offline"); }) as typeof fetch;
    const fallback = await currentImpliedErp("2026-11-03");
    assert.equal(fallback.live, false);
    assert.equal(fallback.pct, 4.2);
    assert.match(fallback.note ?? "", /could not be reached/);
    resetErpCache();
    globalThis.fetch = (async () => new Response(page.replace("October 1, 2026", "December 1, 2026"), { status: 200 })) as typeof fetch;
    assert.equal((await currentImpliedErp("2026-11-03")).live, false, "a date after today is not trusted");
  } finally {
    globalThis.fetch = realFetch;
    resetErpCache();
  }
});
