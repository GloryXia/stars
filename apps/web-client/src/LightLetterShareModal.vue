<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Locale, TranslationKey } from '@stars/i18n';
import { formatLightLetterPlainText, type ShareableLightLetter } from './light-letter-card.js';

const props = defineProps<{
  open: boolean;
  card: ShareableLightLetter | null;
  locale: Locale;
  t: (key: TranslationKey) => string;
}>();

const emit = defineEmits<{
  close: [];
}>();

const copied = ref(false);
let copyTimer: number | undefined;

const shareText = computed(() => (props.card ? formatLightLetterPlainText(props.card, props.locale) : ''));

async function copyPostmark() {
  if (!props.card) return;
  try {
    await navigator.clipboard.writeText(shareText.value);
    copied.value = true;
    window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => {
      copied.value = false;
    }, 2200);
  } catch {
    // Fallback textarea copy if clipboard API is restricted
    const el = document.createElement('textarea');
    el.value = shareText.value;
    document.body.append(el);
    el.select();
    document.execCommand('copy');
    el.remove();
    copied.value = true;
  }
}

function wrapCanvasLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const chars = [...text];
  const lines: string[] = [];
  let cur = '';
  for (const ch of chars) {
    const test = cur + ch;
    if (ctx.measureText(test).width > maxWidth && cur.length > 0) {
      lines.push(cur);
      cur = ch;
    } else {
      cur = test;
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 3);
}

function downloadPng() {
  const c = props.card;
  if (!c) return;
  const W = 1080;
  const H = 760;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // 1. Deep void background & subtle radial glow
  ctx.fillStyle = '#080D14';
  ctx.fillRect(0, 0, W, H);
  const grad = ctx.createRadialGradient(W * 0.8, H * 0.18, 20, W * 0.8, H * 0.18, 520);
  grad.addColorStop(0, 'rgba(111, 227, 255, 0.12)');
  grad.addColorStop(1, 'rgba(8, 13, 20, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Outer card frame
  ctx.strokeStyle = 'rgba(154, 169, 186, 0.28)';
  ctx.lineWidth = 2;
  ctx.strokeRect(28, 28, W - 56, H - 56);

  // 2. Postmark wave seal top-right
  ctx.strokeStyle = 'rgba(111, 227, 255, 0.42)';
  ctx.lineWidth = 1.6;
  for (let row = 0; row < 3; row++) {
    ctx.beginPath();
    const y0 = 72 + row * 14;
    for (let x = 760; x <= 930; x += 4) {
      const y = y0 + Math.sin((x - 760) * 0.12) * 4;
      if (x === 760) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(976, 86, 36, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(229, 184, 105, 0.65)';
  ctx.stroke();
  ctx.fillStyle = '#E5B869';
  ctx.font = '600 15px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(`${c.distance_ly.toFixed(1)} LY`, 976, 84);
  ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillStyle = '#9AA9BA';
  ctx.fillText('1.00c', 976, 101);
  ctx.textAlign = 'left';

  // 3. Header title & route
  ctx.fillStyle = '#6FE3FF';
  ctx.font = '600 14px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(`${props.t('shareModalBadge')} · ${c.sector_label}`, 64, 76);

  ctx.fillStyle = '#EAF2FF';
  ctx.font = '700 32px system-ui, -apple-system, sans-serif';
  ctx.fillText(c.route_label, 64, 122);

  // 4. Minkowski Causal Timeline Bar (Launch -> Emit -> Blackout -> Receipt)
  const barY = 178;
  const barX0 = 64;
  const barX1 = W - 64;
  ctx.strokeStyle = 'rgba(154, 169, 186, 0.3)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(barX0, barY);
  ctx.lineTo(barX1, barY);
  ctx.stroke();

  const emitX = c.launch_year !== undefined ? barX0 + (barX1 - barX0) * 0.58 : barX0 + 80;
  // Shaded causal blackout zone [emitX, barX1]
  ctx.fillStyle = 'rgba(229, 184, 105, 0.14)';
  ctx.fillRect(emitX, barY - 14, barX1 - emitX, 28);
  ctx.strokeStyle = '#E5B869';
  ctx.beginPath();
  ctx.moveTo(emitX, barY);
  ctx.lineTo(barX1, barY);
  ctx.stroke();

  const drawNode = (x: number, colorHex: string, topText: string, botText: string, align: CanvasTextAlign = 'center') => {
    ctx.fillStyle = colorHex;
    ctx.beginPath();
    ctx.arc(x, barY, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.textAlign = align;
    ctx.font = '600 14px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#EAF2FF';
    ctx.fillText(topText, x, barY - 20);
    ctx.font = '13px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#9AA9BA';
    ctx.fillText(botText, x, barY + 28);
  };

  if (c.launch_year !== undefined) {
    drawNode(
      barX0,
      '#6FE3FF',
      `T+ ${c.launch_year.toFixed(1)} yr`,
      c.speed_c ? `${c.speed_c.toFixed(2)}c` : 'LAUNCH',
      'left',
    );
  }
  drawNode(emitX, '#E5B869', `T+ ${c.emit_year.toFixed(1)} yr`, props.t('shareEmitYear'), 'center');
  drawNode(barX1, '#7BE0B8', `T+ ${c.arrive_year.toFixed(1)} yr`, props.t('shareArriveYear'), 'right');
  ctx.textAlign = 'left';

  // 5. Three Narrative Blocks (Known Then / Wager / Outcome)
  const blocks = [
    { label: props.t('shareKnownThen'), body: c.known_evidence, accent: '#6FE3FF' },
    { label: props.t('shareWagerMade'), body: c.wager_summary, accent: '#E5B869' },
    { label: props.t('shareActualEnd'), body: c.outcome_summary, accent: '#7BE0B8' },
  ];

  let curY = 248;
  for (const blk of blocks) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
    ctx.fillRect(64, curY, W - 128, 118);
    ctx.fillStyle = blk.accent;
    ctx.fillRect(64, curY, 4, 118);

    ctx.font = '600 14px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = blk.accent;
    ctx.fillText(blk.label, 84, curY + 28);

    ctx.font = '19px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#EAF2FF';
    const lines = wrapCanvasLines(ctx, blk.body, W - 176);
    lines.forEach((ln, idx) => {
      ctx.fillText(ln, 84, curY + 60 + idx * 26);
    });
    curY += 134;
  }

  // 6. Quote & Unified Clock Signature Footer
  ctx.fillStyle = '#9AA9BA';
  ctx.font = 'italic 17px Georgia, "Songti SC", serif';
  ctx.fillText(`“${c.quote}”`, 64, 676);

  ctx.fillStyle = 'rgba(154, 169, 186, 0.65)';
  ctx.font = '13px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(
    props.locale === 'zh-CN'
      ? '《光锥之外》 · 全局统一时间流速 1 现实分钟 = 1 模拟年 (κ_t = 525,960)'
      : 'Beyond the Light Cone · Globally Unified Time 1 real min = 1 sim yr (κ_t = 525,960)',
    64,
    712,
  );

  const link = document.createElement('a');
  link.download = `light-letter-T${Math.round(c.arrive_year)}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}
</script>

<template>
  <Transition name="veil-fade">
    <div
      v-if="open && card"
      class="ll-share-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ll-share-title"
      @click.self="emit('close')"
    >
      <div class="ll-share-modal">
        <header class="ll-share-head">
          <div>
            <span class="ll-share-badge">{{ t('shareModalBadge') }} · {{ card.sector_label }}</span>
            <h2 id="ll-share-title">{{ t('shareModalTitle') }}</h2>
          </div>
          <button type="button" class="icon-close" :aria-label="t('close')" @click="emit('close')">×</button>
        </header>

        <article class="ll-postmark-preview">
          <div class="ll-route-row">
            <strong>{{ card.route_label }}</strong>
            <span class="ll-lag-seal">{{ t('shareLightLag') }} {{ card.distance_ly.toFixed(2) }} {{ t('simYearUnit') }}</span>
          </div>

          <div class="ll-epochs">
            <div v-if="card.launch_year !== undefined">
              <span>{{ card.speed_c ? `${card.speed_c.toFixed(2)}c` : 'LAUNCH' }}</span>
              <strong>T+ {{ card.launch_year.toFixed(1) }} {{ t('simYearUnit') }}</strong>
            </div>
            <div>
              <span>{{ t('shareEmitYear') }}</span>
              <strong>T+ {{ card.emit_year.toFixed(1) }} {{ t('simYearUnit') }}</strong>
            </div>
            <div>
              <span>{{ t('shareArriveYear') }}</span>
              <strong>T+ {{ card.arrive_year.toFixed(1) }} {{ t('simYearUnit') }}</strong>
            </div>
          </div>

          <div class="ll-story-grid">
            <div class="ll-story-block is-cyan">
              <span>{{ t('shareKnownThen') }}</span>
              <p>{{ card.known_evidence }}</p>
            </div>
            <div class="ll-story-block is-amber">
              <span>{{ t('shareWagerMade') }}</span>
              <p>{{ card.wager_summary }}</p>
            </div>
            <div class="ll-story-block is-emerald">
              <span>{{ t('shareActualEnd') }}</span>
              <p>{{ card.outcome_summary }}</p>
            </div>
          </div>

          <blockquote class="ll-quote">“{{ card.quote }}”</blockquote>
        </article>

        <footer class="ll-share-actions">
          <button type="button" class="primary" @click="downloadPng">
            {{ t('shareDownloadPng') }}
          </button>
          <button type="button" class="ghost-btn" @click="copyPostmark">
            {{ copied ? `✓ ${t('shareCopied')}` : t('shareCopyText') }}
          </button>
        </footer>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.ll-share-backdrop {
  position: fixed;
  inset: 0;
  z-index: 95;
  display: grid;
  place-items: center;
  padding: 1rem;
  background: rgba(5, 9, 15, 0.78);
  backdrop-filter: blur(6px);
}
.ll-share-modal {
  width: min(38rem, 100%);
  max-height: calc(100vh - 2rem);
  overflow-y: auto;
  display: grid;
  gap: 0.85rem;
  padding: 1.15rem 1.25rem;
  background: #0a1019;
  border: 1px solid rgba(111, 227, 255, 0.26);
  border-radius: 8px;
  color: #eaf2ff;
  box-shadow: 0 20px 52px rgba(0, 0, 0, 0.65);
}
.ll-share-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 0.75rem;
}
.ll-share-head h2 {
  margin: 0.2rem 0 0;
  font-size: 1.1rem;
}
.ll-share-badge {
  font-size: 0.72rem;
  letter-spacing: 0.08em;
  color: #6fe3ff;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
.ll-postmark-preview {
  display: grid;
  gap: 0.75rem;
  padding: 0.9rem;
  background: #070b12;
  border: 1px solid rgba(154, 169, 186, 0.2);
  border-radius: 6px;
}
.ll-route-row {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 0.5rem;
  font-size: 1rem;
}
.ll-lag-seal {
  font-size: 0.78rem;
  padding: 0.18rem 0.5rem;
  border: 1px solid rgba(229, 184, 105, 0.5);
  border-radius: 999px;
  color: #e5b869;
  font-variant-numeric: tabular-nums;
}
.ll-epochs {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(7.5rem, 1fr));
  gap: 0.5rem;
  padding: 0.55rem 0.65rem;
  background: rgba(111, 227, 255, 0.04);
  border-radius: 4px;
  font-variant-numeric: tabular-nums;
}
.ll-epochs div {
  display: grid;
  gap: 0.12rem;
}
.ll-epochs span {
  font-size: 0.74rem;
  color: #9aa9ba;
}
.ll-story-grid {
  display: grid;
  gap: 0.5rem;
}
.ll-story-block {
  padding: 0.5rem 0.65rem;
  background: rgba(255, 255, 255, 0.025);
  border-left: 3px solid #6fe3ff;
}
.ll-story-block.is-amber {
  border-left-color: #e5b869;
}
.ll-story-block.is-emerald {
  border-left-color: #7be0b8;
}
.ll-story-block span {
  display: block;
  font-size: 0.75rem;
  font-weight: 600;
  color: #9aa9ba;
  margin-bottom: 0.18rem;
}
.ll-story-block p {
  margin: 0;
  font-size: 0.86rem;
  line-height: 1.45;
}
.ll-quote {
  margin: 0;
  padding-top: 0.35rem;
  border-top: 1px dashed rgba(154, 169, 186, 0.2);
  font-size: 0.85rem;
  font-style: italic;
  color: #9aa9ba;
}
.ll-share-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.55rem;
  justify-content: flex-end;
}
</style>
