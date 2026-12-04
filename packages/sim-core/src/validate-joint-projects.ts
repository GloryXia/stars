import { SimError } from './errors.js';
import type { SimulationState } from './index.js';

export function validateJointProjects(state:SimulationState) {
  const now=state.t_sim_ms/1000;
  const projects=state.joint_projects??[];
  const byId=new Map(projects.map(p=>[p.project_id,p]));
  const nodes=new Set(state.nodes.map(n=>n.node_id));
  const fail=()=>{throw new SimError('INVALID_JOINT_PROJECT_SNAPSHOT',422);};
  if (byId.size!==projects.length || (projects.length && (!state.station_access || !state.freight_draws))) fail();

  const events=new Set<string>();
  for (const e of state.events) {
    if (!e.joint_id && !e.kind.startsWith('joint_')) continue;
    const project=byId.get(e.joint_id??'');
    if (!project) return fail();
    const key=JSON.stringify([e.joint_id,e.kind,e.access_node]);
    if (events.has(key)) fail();
    events.add(key);
    if (e.kind==='joint_deadline') {
      if (e.access_node || e.due_sim_ms!==Math.round(project.deadline_sim_s*1000)) fail();
      continue;
    }
    const site=project.sites.find(s=>s.node_id===e.access_node);
    if (!site) return fail();
    if (e.kind==='joint_reply') {
      if (e.offered_t===undefined || e.offered_t>site.target_t) fail();
    } else if (e.kind==='remote_facility_order' || e.kind==='remote_facility_done') {
      if (e.request_id!==project.project_id || e.facility_kind!==project.facility ||
          !site.committed_t || e.offered_t!==site.committed_t || site.completed_sim_s!==undefined ||
          (e.kind==='remote_facility_done' && (e.completed_sim_s===undefined || e.completed_sim_s>e.due_sim_ms/1000 ||
            e.completed_sim_s<site.scheduled_start_sim_s!))) fail();
    } else if (e.kind!=='joint_request' && e.kind!=='joint_report_timeout') fail();
  }
  for (const p of projects) {
    if (!nodes.has(p.coordinator) || p.proposed_sim_s>now || (p.ordered_sim_s!==undefined &&
        (p.ordered_sim_s<p.proposed_sim_s || p.ordered_sim_s>Math.min(now,p.deadline_sim_s)))) fail();
    if (p.status==='signing' && (p.sites.every(s=>s.approved_t!==undefined) || p.deadline_sim_s<=now ||
        !events.has(JSON.stringify([p.project_id,'joint_deadline',null])))) fail();
    for (const s of p.sites) {
      if (s.node_id===p.coordinator || !nodes.has(s.node_id) || (s.reply_sim_s!==undefined &&
          (s.reply_sim_s<p.proposed_sim_s || s.reply_sim_s>now)) ||
          (s.completed_sim_s!==undefined && (s.completed_sim_s<s.scheduled_start_sim_s! || s.completed_sim_s>now))) fail();
      if (p.status==='ordered' && !s.lost && !s.unconfirmed && s.completed_sim_s===undefined &&
          !events.has(JSON.stringify([p.project_id,'joint_report_timeout',s.node_id]))) fail();
    }
  }
}
