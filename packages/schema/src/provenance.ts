import { z } from "zod";
import {
  AddressSchema,
  ChainIdSchema,
  ConfidenceSchema,
  FactIdSchema,
  HttpsUrlSchema,
  IsoDateSchema,
  IsoTimeSchema,
} from "./primitives.ts";

export const SourceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("rpc"),
    chainId: ChainIdSchema,
    block: z.number().int().nonnegative(),
    to: AddressSchema,
    fn: z.string(),
    selector: z.string().regex(/^0x[0-9a-f]{8}$/),
    args: z.array(z.string()).optional(),
  }),
  z.object({
    kind: z.literal("http"),
    url: HttpsUrlSchema,
    jsonPath: z.string().optional(),
    fetchedAt: IsoTimeSchema,
  }),
  z.object({
    kind: z.literal("registry"),
    file: z.string(),
    key: z.string(),
    reviewedAt: IsoDateSchema,
  }),
  z.object({
    kind: z.literal("derived"),
    formula: z.string(),
    inputs: z.array(FactIdSchema),
  }),
  z.object({
    kind: z.literal("assumption"),
    name: z.string(),
    note: z.string(),
  }),
  z.object({
    kind: z.literal("fixture"),
    note: z.string(),
  }),
]);
export type Source = z.infer<typeof SourceSchema>;

export const FactUnitSchema = z.enum(["usd", "ratio", "token", "seconds", "count", "bool", "text"]);
export type FactUnit = z.infer<typeof FactUnitSchema>;

export const FactSchema = z.object({
  id: FactIdSchema,
  value: z.union([z.number(), z.string(), z.boolean(), z.null()]),
  unit: FactUnitSchema,
  asOf: IsoTimeSchema,
  confidence: ConfidenceSchema,
  source: SourceSchema,
});
export type Fact = z.infer<typeof FactSchema>;
