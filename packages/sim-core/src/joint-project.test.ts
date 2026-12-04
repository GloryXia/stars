import { describe,expect,it } from 'vitest';
import { jointProjectDelivery,SIM_SECONDS_PER_YEAR as Y,type SeatCommandEnvelope } from '@stars/contracts';
import { acceptCommand,advanceToRealSeconds,createCivilization,fixtureCommand,projectSeat,restoreSimulation,scheduleNodeReport,serializeSimulation,type SimulationState } from './index.js';

function command(s:SimulationState,id:number,action:SeatCommandEnvelope['action']):SeatCommandEnvelope {
  return {...fixtureCommand(),command_id:'019a8700-0000-7000-8000-'+String(id).padStart(12,'0'),base_view_version:s.view_version,action};
}
function stations() {
  const s=createCivilization({seed:'flight-0',instability:false,evolution:{n_worlds:2,tech_levels_5:{persist:2}}});
  acceptCommand(s,command(s,1,{type:'dispatch_expedition',target_node_id:'B'}));
  advanceToRealSeconds(s,32*60);
  acceptCommand(s,command(s,2,{type:'dispatch_expedition',target_node_id:'C'}));
  advanceToRealSeconds(s,120*60);
  return s;
}
const plan=(mass=10,priority=3,term=23)=>({type:'propose_joint_project' as const,facility:'workshop' as const,priority,term_years:term,
  sites:[{node_id:'B',target_t:mass},{node_id:'C',target_t:mass}]});
const book=(s:SimulationState)=>projectSeat(s)['self.network'].joint_projects!;
const visit=(s:SimulationState,year:number)=>advanceToRealSeconds(s,year*60);

describe('joint construction decisions',()=>{
  it('waits for both replies, charges once, and credits production by local completion time after the receipt',()=>{
    const s=stations(),order=command(s,3,plan());
    const before=structuredClone(s.freight_draws);
    const receipt=acceptCommand(s,order);
    visit(s,127.999);
    expect(book(s)[0]?.sites.map(site=>site.approved_t)).toEqual([undefined,undefined]);
    expect(s.freight_draws).toEqual(before);
    visit(s,128);
    expect(book(s)[0]?.sites.map(site=>site.approved_t)).toEqual([10,undefined]);
    const saved=restoreSimulation(serializeSimulation(s));
    visit(s,129);
    expect(book(s)[0]).toMatchObject({status:'ordered',ordered_sim_s:129*Y});
    expect(s.freight_remainders).toMatchObject({B:50,C:50});
    expect(acceptCommand(s,order)).toEqual(receipt);
    visit(s,146.999);
    expect(jointProjectDelivery(book(s)[0]!).on_time_t).toBe(0);
    visit(s,147);
    expect(book(s)[0]?.sites[0]?.completed_sim_s).toBe(143*Y);
    expect(jointProjectDelivery(book(s)[0]!)).toEqual({target_t:20,on_time_t:10,fraction:0.5});
    visit(s,148);
    expect(book(s)[0]).toMatchObject({status:'reported',sites:[{completed_sim_s:143*Y},{completed_sim_s:143.5*Y}]});
    expect(jointProjectDelivery(book(s)[0]!).fraction).toBe(0.5);
    expect(s.station_access?.C?.facilities?.workshop_t).toBe(10);
    expect(s.station_access?.C?.construction).toBeUndefined();
    visit(saved,148);expect(serializeSimulation(saved)).toBe(serializeSimulation(s));
  });

  it('settles simultaneous approvals by priority, then submission order, respecting the independent local reserve',()=>{
    const s=stations();
    const b=s.nodes.find(n=>n.node_id==='B')!;
    b.last_confirmed_status='detached_autonomous';b.local_government={since_sim_s:120*Y,repair_reserve_t:7};
    for (const [i,p] of [1,5,5].entries()) acceptCommand(s,command(s,3+i,plan(40,p,100)));
    visit(s,129);
    expect(book(s).map(p=>p.status)).toEqual(['shortage','ordered','ordered']);
    expect(book(s)[0]?.blocking_node).toBe('B');
    expect(book(s)[1]?.sites.map(site=>site.committed_t)).toEqual([40,40]);
    expect(book(s)[2]?.sites.map(site=>site.committed_t)).toEqual([13,20]);
    expect(s.freight_remainders).toMatchObject({B:7,C:0});
  });

  it('uses existing agreements immediately and rejects an invalid participant atomically',()=>{
    const s=stations();
    for (const [i,id] of ['B','C'].entries()) acceptCommand(s,command(s,3+i,{type:'request_station_access',node_id:id,dispatch_t:0,share_survey:false,allow_construction:true,term_years:100}));
    visit(s,129);
    const saved=serializeSimulation(s);
    for (const invalid of ['A','D','B']) expect(()=>acceptCommand(s,command(s,5,{...plan(),sites:[{node_id:'B',target_t:10},{node_id:invalid,target_t:10}]}))).toThrow();
    expect(serializeSimulation(s)).toBe(saved);
    acceptCommand(s,command(s,5,plan()));
    expect(book(s)[0]).toMatchObject({status:'ordered',proposed_sim_s:129*Y,ordered_sim_s:129*Y});
  });

  it('keeps missing receipts distinct from confirmed destruction after booking',()=>{
    const s=stations();
    acceptCommand(s,command(s,3,plan()));
    visit(s,129);
    const silent=restoreSimulation(serializeSimulation(s));
    silent.branch='no-ack';
    visit(silent,150);
    const pending=book(restoreSimulation(serializeSimulation(silent)))[0]!;
    expect(pending).toMatchObject({status:'unconfirmed',sites:[{unconfirmed:true},{unconfirmed:true}]});
    expect(jointProjectDelivery(pending).on_time_t).toBe(0);

    scheduleNodeReport(s,{node_id:'C',event_id:'lost-C',status:'destroyed',t_source_sim_s:135*Y,t_arrive_sim_s:139.5*Y});
    visit(s,150);
    expect(book(s)[0]).toMatchObject({status:'reported',sites:[{completed_sim_s:143*Y},{lost:true}]});
    expect(jointProjectDelivery(book(s)[0]!).on_time_t).toBe(10);
  });

  it('rejects a stored reply exceeding the requested quantity',()=>{
    const s=stations();
    acceptCommand(s,command(s,3,plan()));
    visit(s,124);
    s.events.find(event=>event.kind==='joint_reply')!.offered_t=11;
    expect(()=>restoreSimulation(serializeSimulation(s))).toThrow('INVALID_JOINT_PROJECT_SNAPSHOT');
  });

  it('closes unanswered or revoked proposals without booking any inventory',()=>{
    const s=stations(),control=restoreSimulation(serializeSimulation(s));
    s.branch='no-ack';
    acceptCommand(s,command(s,3,plan(20,3,10)));
    visit(s,130);
    expect(book(s)[0]?.status).toBe('expired');
    expect(s.freight_draws).toEqual(control.freight_draws);
    acceptCommand(control,command(control,3,plan()));
    scheduleNodeReport(control,{node_id:'B',event_id:'destroy-B',status:'destroyed',t_source_sim_s:123*Y,t_arrive_sim_s:127*Y});
    visit(control,140);
    expect(book(control)[0]).toMatchObject({status:'interrupted',blocking_node:'B'});
    expect(control.freight_draws).toEqual(s.freight_draws);
  });
});
