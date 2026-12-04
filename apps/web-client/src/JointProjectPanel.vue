<script setup lang="ts">
import { computed, ref } from 'vue';
import { jointProjectCommandSchema, jointProjectDelivery, SIM_SECONDS_PER_YEAR, type JointProject, type SeatCommandEnvelope, type SeatViewProjection } from '@stars/contracts';
import type { TranslationKey } from '@stars/i18n';
import { UiCheckbox } from './ui/index.js';

const props=defineProps<{view:SeatViewProjection;writable:boolean;t:(key:TranslationKey)=>string}>();
const emit=defineEmits<{propose:[action:Extract<SeatCommandEnvelope['action'],{type:'propose_joint_project'}>]}>();
const participants=computed(()=>props.view['self.network'].nodes.filter(n=>
  n.node_id!==(props.view['self.telemetry'].core_node_id??'A') && ['confirmed','detached_autonomous'].includes(n.last_confirmed_status)));
const projects=computed(()=>[...(props.view['self.network'].joint_projects??[])].reverse().map(p=>({project:p,delivery:jointProjectDelivery(p)})));
const selected=ref<Record<string,boolean>>({});
const amounts=ref<Record<string,number>>({});
const facility=ref<JointProject['facility']>('workshop');
const term=ref(50),priority=ref(3);
const proposal=computed(()=>jointProjectCommandSchema.safeParse({type:'propose_joint_project',facility:facility.value,priority:priority.value,term_years:term.value,
  sites:participants.value.filter(n=>selected.value[n.node_id]).map(n=>({node_id:n.node_id,target_t:amounts.value[n.node_id]??20}))}));
const statusKeys:Record<JointProject['status'],TranslationKey>={signing:'jointSigning',ordered:'jointOrdered',reported:'jointReported',unconfirmed:'jointUnconfirmed',expired:'jointExpired',interrupted:'jointInterrupted',shortage:'jointShortage'};
const year=(seconds:number)=>(seconds/SIM_SECONDS_PER_YEAR).toLocaleString(undefined,{maximumFractionDigits:3});
const tonnes=(n:number)=>n.toLocaleString(undefined,{maximumSignificantDigits:6});
function propose() {
  if (proposal.value.success && props.writable) emit('propose',proposal.value.data);
}
</script>

<template>
  <section class="hud-section">
    <div class="subblock">
      <h3 class="subblock-title">{{ t('jointProjects') }}</h3>
      <p v-if="participants.length < 2" class="meta-line">{{ t('jointNeedsStations') }}</p>
      <form v-else class="stack-form" @submit.prevent="propose">
        <label class="field-label">{{ t('jointFacility') }}<select v-model="facility"><option value="workshop">{{ t('workshop') }}</option><option value="power_plant">{{ t('power_plant') }}</option></select></label>
        <div v-for="n in participants" :key="n.node_id">
          <UiCheckbox :model-value="!!selected[n.node_id]" @update:model-value="selected[n.node_id]=$event">{{ n.node_id }} · {{ t(n.local_government ? 'independentPolity' : n.last_confirmed_status) }}</UiCheckbox>
          <label v-if="selected[n.node_id]" class="field-label">{{ t('facilityMass') }}<input type="number" min="0" step="any" required :value="amounts[n.node_id]??20" @input="amounts[n.node_id]=($event.target as HTMLInputElement).valueAsNumber"></label>
        </div>
        <label class="field-label">{{ t('jointTerm') }}<input type="number" v-model.number="term" min="0" step="any" required></label>
        <label class="field-label">{{ t('jointPriority') }}<input type="number" v-model.number="priority" min="1" max="5" step="1" required></label>
        <button type="submit" class="primary" :disabled="!writable || !proposal.success">{{ t('jointSubmit') }}</button>
      </form>
    </div>
    <article v-for="{project:p,delivery} in projects" :key="p.project_id" class="subblock">
      <h4 class="subblock-title">{{ t(p.facility) }} · {{ p.sites.map(s=>s.node_id).join(' + ') }} · {{ t(statusKeys[p.status]) }}</h4>
      <p class="meta-line">{{ t('jointDeadline') }} T+{{ year(p.deadline_sim_s) }} · {{ t('jointPriorityShort') }} {{ p.priority }}</p>
      <p v-if="p.ordered_sim_s!==undefined" class="meta-line">{{ t('jointOrderTime') }} T+{{ year(p.ordered_sim_s) }}</p>
      <p v-if="p.blocking_node" class="meta-line">{{ t('jointBlocker') }} {{ p.blocking_node }}</p>
      <p v-for="s in p.sites" :key="s.node_id" class="meta-line">
        <strong>{{ s.node_id }}</strong> · {{ t('jointRequested') }} {{ tonnes(s.target_t) }} t ·
        {{ s.approved_t===undefined ? t('jointNoReply') : t('jointApproved')+' '+tonnes(s.approved_t)+' t' }}
        <template v-if="s.committed_t!==undefined"> · {{ t('jointBooked') }} {{ tonnes(s.committed_t) }} t</template>
        <template v-if="s.scheduled_start_sim_s!==undefined"> · {{ t('jointStart') }} T+{{ year(s.scheduled_start_sim_s) }}</template>
        <template v-if="s.unconfirmed"> · {{ t('jointUnconfirmed') }}</template>
        <template v-if="s.completed_sim_s!==undefined"> · {{ t('jointCompleted') }} T+{{ year(s.completed_sim_s) }}</template>
        <template v-if="s.lost"> · {{ t('jointStationLost') }}</template>
      </p>
      <p class="meta-line">{{ t('jointOnTime') }} {{ tonnes(delivery.on_time_t) }} / {{ tonnes(delivery.target_t) }} t ({{ (100*delivery.fraction).toFixed(1) }}%)</p>
    </article>
  </section>
</template>
