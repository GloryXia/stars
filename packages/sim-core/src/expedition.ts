import { expeditionRisk } from '@stars/contracts';
import { hashSeed, uniform } from './growth.js';

export function sampleExpedition(seed: string, origin: string, target: string, attempt: number, distanceLy: number, support = 1, progress = 0) {
  const rng = { rng_state: hashSeed(JSON.stringify(['expedition-v1', seed, origin, target, attempt])) };
  const risk = expeditionRisk(distanceLy, support, progress);
  if (uniform(rng) < risk.shipLoss) return { outcome: 'ship_lost' as const, progress };
  const work = risk.workHazard === 0 ? 1 : -Math.log1p(-uniform(rng)) / risk.workHazard;
  const completed = Math.min(1, progress + work);
  return { outcome: completed === 1 ? 'success' as const : 'incomplete' as const, progress: completed };
}
