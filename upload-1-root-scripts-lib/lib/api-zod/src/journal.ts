import * as zod from "zod";

const num = zod.number().finite().nullable();

export const CreateJournalEntryBody = zod.object({
  symbol: zod.string().trim().min(1).max(10),
  name: zod.string().max(200),
  cik: zod.string().max(20).nullable(),
  source: zod.enum(["filings", "manual"]),
  price: zod.number().finite().positive(),
  valueLow: num,
  valueBase: num,
  valueHigh: num,
  buyBelow: num,
  verdict: zod.string().max(200),
  startingGrowthPct: num,
  operatingMarginPct: num,
  targetMarginPct: num,
  stableRocPct: num,
  waccPct: num,
  exitMultiple: num,
  revenueB: num,
  revenuePeriodEnd: zod.string().max(20).nullable(),
  moatScore: zod.number().int().min(0).max(100).nullable(),
  note: zod.string().max(1000).nullable(),
  assumptions: zod.record(zod.string(), zod.unknown()),
});
export type CreateJournalEntryBody = zod.infer<typeof CreateJournalEntryBody>;

export const JournalIdParams = zod.object({ id: zod.coerce.number().int().positive() });
