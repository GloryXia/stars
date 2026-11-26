import { z } from 'zod';

const points = z.number().finite().nonnegative();
export const civilizationCapabilities = ['energy','industry','information','space','organization','survival'] as const;
export const capabilityNameSchema = z.enum(civilizationCapabilities);
export const capabilityPointsSchema = z.object({
  energy:points, industry:points, information:points, space:points, organization:points, survival:points,
}).strict();
export type CapabilityPoints = z.infer<typeof capabilityPointsSchema>;
export type CivilizationCapability = typeof civilizationCapabilities[number];
export const initialCapabilityPoints: CapabilityPoints = {energy:0,industry:0,information:0,space:0,organization:0,survival:0};

export const capabilityMultiplier = (investment = 0) => 1 + investment / 10;
