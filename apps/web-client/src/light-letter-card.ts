import type { Locale } from '@stars/i18n';

export interface ShareableLightLetter {
  kind: 'expedition_receipt' | 'peer_transmission';
  sector_label: string;
  route_label: string;
  distance_ly: number;
  emit_year: number;
  arrive_year: number;
  launch_year?: number;
  speed_c?: number;
  known_evidence: string;
  wager_summary: string;
  outcome_summary: string;
  quote: string;
}

export function formatLightLetterPlainText(card: ShareableLightLetter, locale: Locale): string {
  const isZh = locale === 'zh-CN';
  if (isZh) {
    return [
      `【光锥之外 · 星际光信邮戳】 ${card.sector_label}`,
      `航路／信源：${card.route_label}`,
      `发信纪年：T+ ${card.emit_year.toFixed(1)} 年  →  收信纪年：T+ ${card.arrive_year.toFixed(1)} 年（光程迟滞 ${card.distance_ly.toFixed(2)} 年）`,
      `当时已知旧情报：${card.known_evidence}`,
      `盲区押注与抉择：${card.wager_summary}`,
      `迟到光信结局：${card.outcome_summary}`,
      `“${card.quote}”`,
      `—— 《光锥之外》 全局统一流速 1 现实分钟 = 1 模拟年 (κ_t = 525,960)`,
    ].join('\n');
  }
  return [
    `[BEYOND THE LIGHT CONE · CAUSAL POSTMARK] ${card.sector_label}`,
    `Route / Source: ${card.route_label}`,
    `Emitted: T+ ${card.emit_year.toFixed(1)} yr  ->  Received: T+ ${card.arrive_year.toFixed(1)} yr (Light lag ${card.distance_ly.toFixed(2)} yr)`,
    `Known then: ${card.known_evidence}`,
    `Commitment in the dark: ${card.wager_summary}`,
    `Delayed truth: ${card.outcome_summary}`,
    `"${card.quote}"`,
    `-- Beyond the Light Cone · Unified 1 real min = 1 sim yr (kappa_t = 525,960)`,
  ].join('\n');
}
