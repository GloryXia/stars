// A single source for DOM custom properties, website tokens, and Three.js materials (Art Direction v0.4).
export const color = {
  void0: '#05070B', void1: '#0A0F17', void2: '#121A26', rule: '#24344A',
  ink3: '#5C6B7D', ink2: '#9AA9BA', ink1: '#E6EEF7', self: '#6FE3FF',
  selfDim: '#2C7F99', front: '#EAF2FF', thermal: '#FF8A3D', radio: '#4CF2A0',
  laser: '#FF4FA3', neutrino: '#78C2FF', gw: '#A98BFF', alert: '#D96B43', dead: '#7E8A66',
  star: { O: '#9DB4FF', B: '#AABFFF', A: '#CAD8FF', F: '#FBF8FF', G: '#FFF4E8', K: '#FFDDB4', M: '#FFBD6F' },
  cb: { radio: '#589CFF', thermal: '#FFC24D' },
} as const;

export const motion = {
  press: 80, quick: 160, panel: 280, arrival: 600, trace: 300, camera: 900, breath: 4000,
} as const;

export const avionicsUi = {
  panelRadius: 4,
  chipRadius: 2,
  hairline: 1,
  surface: 'rgba(10, 15, 23, 0.86)',
  surfaceStrong: 'rgba(10, 15, 23, 0.94)',
  hairlineColor: 'rgba(36, 52, 74, 0.55)',
  telemetryBarHeight: 4,
  sdiThresholdTick: 0.38,
} as const;

export const typography = {
  fontSerif: '"Source Han Serif SC", "Noto Serif SC", "Songti SC", "STSong", "Source Serif 4", Georgia, serif',
  fontSans: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", Roboto, "Noto Sans SC", sans-serif',
  fontMono: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  fsDisplay: 'clamp(48px, 6vw, 88px)',
  fsTitle: '20px',
  fsBody: '14px',
  fsData: '16px',
  fsCaption: '12px',
  fsMicro: '11px',
  spaceSection: 'clamp(120px, 16vh, 200px)',
} as const;

export function applyTokens(root: HTMLElement): void {
  for (const [key, value] of Object.entries(color)) {
    if (typeof value === 'string') root.style.setProperty(`--${key}`, value);
  }
  for (const [key, value] of Object.entries(color.star)) {
    root.style.setProperty(`--star-${key.toLowerCase()}`, value);
  }
  for (const [key, value] of Object.entries(motion)) {
    root.style.setProperty(`--motion-${key}`, `${value}ms`);
  }
  root.style.setProperty('--surface', avionicsUi.surface);
  root.style.setProperty('--surface-strong', avionicsUi.surfaceStrong);
  root.style.setProperty('--void1-surface', avionicsUi.surface);
  root.style.setProperty('--hairline', avionicsUi.hairlineColor);
  root.style.setProperty('--radius-panel', `${avionicsUi.panelRadius}px`);
  root.style.setProperty('--radius-chip', `${avionicsUi.chipRadius}px`);
  root.style.setProperty('--font-serif', typography.fontSerif);
  root.style.setProperty('--font-sans', typography.fontSans);
  root.style.setProperty('--font-mono', typography.fontMono);
  root.style.setProperty('--fs-display', typography.fsDisplay);
  root.style.setProperty('--fs-title', typography.fsTitle);
  root.style.setProperty('--fs-body', typography.fsBody);
  root.style.setProperty('--fs-data', typography.fsData);
  root.style.setProperty('--fs-caption', typography.fsCaption);
  root.style.setProperty('--fs-micro', typography.fsMicro);
  root.style.setProperty('--space-section', typography.spaceSection);
}
