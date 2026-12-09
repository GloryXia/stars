import { expeditionRisk } from '@stars/contracts';
import { hashSeed, uniform } from './growth.js';
import { activeMechanics } from './runtime-config.js';

export function sampleExpedition(
  seed: string,
  origin: string,
  target: string,
  attempt: number,
  distanceLy: number,
  support = 1,
  progress = 0,
  spacePoints = 0,
  shipLossMultiplier = 1,
) {
  const cfg = activeMechanics().expedition;
  const rng = { rng_state: hashSeed(JSON.stringify(['expedition-v1', seed, origin, target, attempt])) };
  const effShipLossRate = Math.min(1, cfg.ship_loss_rate_per_ly * Math.max(0.1, shipLossMultiplier));
  const risk = expeditionRisk(distanceLy, support, progress, spacePoints, effShipLossRate, cfg.work_hazard_rate_per_ly);
  if (uniform(rng) < risk.shipLoss) return { outcome: 'ship_lost' as const, progress };
  const work = risk.workHazard === 0 ? 1 : -Math.log1p(-uniform(rng)) / risk.workHazard;
  const completed = Math.min(1, progress + work);
  return { outcome: completed === 1 ? 'success' as const : 'incomplete' as const, progress: completed };
}
