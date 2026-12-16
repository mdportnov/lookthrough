import { z } from "zod";
import { NodeIdSchema, NumSchema } from "./primitives.ts";

export const EXPOSURE_AXES = [
  "protocol",
  "venue",
  "denomination",
  "chain",
  "collateral",
  "issuer",
  "oracle",
  "curator",
] as const;
export const PARTITION_AXES = ["protocol", "venue", "denomination", "chain"] as const;

export const ExposureAxisIdSchema = z.enum(EXPOSURE_AXES);
export type ExposureAxisId = z.infer<typeof ExposureAxisIdSchema>;

export const ExposurePathSchema = z.object({
  nodeIds: z.array(NodeIdSchema).min(1),
  usd: z.number(),
});
export type ExposurePath = z.infer<typeof ExposurePathSchema>;

export const ExposureRowSchema = z.object({
  nodeId: NodeIdSchema,
  usd: NumSchema,
  shareOfPortfolio: NumSchema,
  /** up to 3 largest */
  paths: z.array(ExposurePathSchema).max(3),
});
export type ExposureRow = z.infer<typeof ExposureRowSchema>;

export const ExposureAxisSchema = z
  .object({
    axis: ExposureAxisIdSchema,
    /** true for protocol, venue, denomination, chain */
    partition: z.boolean(),
    /** descending by usd */
    rows: z.array(ExposureRowSchema),
    /** only when partition=true */
    nEff: NumSchema.nullable(),
    top1Share: NumSchema,
    /** C-23 (R-4): share of the portfolio that depends on any row of the axis (union, C-01 rule) */
    coverageShare: NumSchema.optional(),
  })
  .refine(
    (a) => a.partition === (PARTITION_AXES as readonly string[]).includes(a.axis),
    "partition flag must match axis",
  )
  .refine((a) => a.partition || a.nEff === null, "nEff is only defined for partition axes");
export type ExposureAxis = z.infer<typeof ExposureAxisSchema>;
