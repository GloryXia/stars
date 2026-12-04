import { z } from 'zod';

const quantity = z.number().finite().nonnegative();
const site = z.object({node_id:z.string().min(1).max(128),target_t:quantity.positive()}).strict();
const facility = z.enum(['workshop','power_plant']);
const priority = z.number().int().min(1).max(5);
const distinctSites = (sites: {node_id:string}[]) => new Set(sites.map(s=>s.node_id)).size===sites.length;

export const jointProjectCommandSchema = z.object({
  type:z.literal('propose_joint_project'),facility,priority,term_years:quantity.positive(),
  sites:z.array(site).min(2).refine(distinctSites,'Duplicate project station').refine(s=>Number.isFinite(s.reduce((n,site)=>n+site.target_t,0))),
}).strict();

const reportedSite = site.extend({
  grant_until_sim_s:quantity.optional(),approved_t:quantity.optional(),reply_sim_s:quantity.optional(),committed_t:quantity.positive().optional(),
  scheduled_start_sim_s:quantity.optional(),completed_sim_s:quantity.optional(),unconfirmed:z.literal(true).optional(),lost:z.literal(true).optional(),
}).strict().refine(s=>(s.approved_t===undefined)===(s.reply_sim_s===undefined) &&
  (s.scheduled_start_sim_s===undefined)===(s.committed_t===undefined) &&
  (s.approved_t??0)<=s.target_t && (s.committed_t??0)<=(s.approved_t??0) &&
  ((!s.unconfirmed && !s.lost) || s.committed_t!==undefined) && !(s.unconfirmed && s.lost) &&
  (s.completed_sim_s===undefined || (s.committed_t!==undefined && !s.lost && !s.unconfirmed)));

export const jointProjectSchema = z.object({
  project_id:z.string().uuid(),coordinator:z.string(),facility,priority,
  proposed_sim_s:quantity,deadline_sim_s:quantity,ordered_sim_s:quantity.optional(),
  status:z.enum(['signing','ordered','reported','unconfirmed','expired','interrupted','shortage']),
  blocking_node:z.string().optional(),sites:z.array(reportedSite).min(2).refine(distinctSites),
}).strict().refine(p=>{
  if (p.deadline_sim_s<=p.proposed_sim_s || !Number.isFinite(p.sites.reduce((sum,s)=>sum+s.target_t,0))) return false;
  const ordered=p.ordered_sim_s!==undefined;
  if (!p.sites.every(s=>(s.committed_t!==undefined)===ordered)) return false;
  if (p.status==='interrupted') return true;
  if (ordered!==['ordered','reported','unconfirmed'].includes(p.status)) return false;
  if (p.status==='reported') return p.sites.every(s=>s.completed_sim_s!==undefined || s.lost);
  if (p.status==='unconfirmed') return p.sites.some(s=>s.unconfirmed) && p.sites.every(s=>s.completed_sim_s!==undefined || s.lost || s.unconfirmed);
  return true;
});
export type JointProject = z.infer<typeof jointProjectSchema>;

export function jointProjectDelivery(project:JointProject) {
  const target=project.sites.reduce((sum,s)=>sum+s.target_t,0);
  const onTime=project.sites.reduce((sum,s)=>sum+(s.completed_sim_s!==undefined && s.completed_sim_s<=project.deadline_sim_s ? s.committed_t! : 0),0);
  return {target_t:target,on_time_t:onTime,fraction:onTime/target};
}
