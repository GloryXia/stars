import type { StellarNeighborhood } from './stellar-survey.js';
import {
  readCrisesRelease,
  readHazardsRelease,
  readMechanicsRelease,
  readPhenomenaRelease,
  readSurveyRelease,
} from './gameplay-config.js';
import {
  archivedExtinctionSchema,
  type ArchivedExtinction,
  type CrisesRelease,
  type HazardsRelease,
  type MechanicsRelease,
  type PhenomenaRelease,
  type SeatContext,
  type SeatViewProjection,
  type SurveyRelease,
} from '@stars/contracts';
import { withLockedSeat, type DatabasePool, type SeatSelection } from '@stars/database';
export interface Receipt {payload_hash:string;http_status:number;result:Record<string,unknown>}
export interface StoredState {simulation:unknown; anchor_real_ms:number}
interface GenerationData { state: StoredState; view: SeatViewProjection }
export interface SeatTransaction {
  context: SeatContext;
  isCurrent: boolean;
  surveyRelease?(): Promise<SurveyRelease>;
  mechanicsRelease?(): Promise<MechanicsRelease>;
  hazardsRelease?(): Promise<HazardsRelease>;
  phenomenaRelease?(): Promise<PhenomenaRelease>;
  crisesRelease?(): Promise<CrisesRelease>;
  stellarNeighborhoods?(center:[number,number,number]):Promise<StellarNeighborhood[]>;
  stellarSource?(source:SeatContext):Promise<StoredState | undefined>;
  snapshot: unknown;
  receipt(kind:string,id:string): Promise<Receipt | undefined>;
  save(state:StoredState,view:SeatViewProjection): Promise<void>;
  record(kind:string,id:string,receipt:Receipt): Promise<void>;
  lifecycle?: {
    previousExtinction(): Promise<ArchivedExtinction | undefined>;
    restart(ended: GenerationData, next: GenerationData): Promise<void>;
  };
}
export interface SeatRepository {
  ready():Promise<void>;
  transaction<T>(selection:SeatSelection,accountId:string,fn:(tx:SeatTransaction)=>Promise<T>):Promise<T>;
}
export class RepositoryError extends Error {constructor(public code:string,public statusCode:number){super(code);}}
export class PostgresSeatRepository implements SeatRepository {
  private latestSurvey?: SurveyRelease;
  private latestMechanics?: MechanicsRelease;
  private latestHazards?: HazardsRelease;
  private latestPhenomena?: PhenomenaRelease;
  private latestCrises?: CrisesRelease;
  constructor(private pool:DatabasePool) {}
  async ready(){await this.pool.query('SELECT 1 FROM schema_migrations LIMIT 1');}
  async transaction<T>(selection:SeatSelection, accountId:string,fn:(tx:SeatTransaction)=>Promise<T>):Promise<T>{
    return withLockedSeat(this.pool,selection,async(client,generation)=>{
      const {epoch_id,seat_id,civ_gen}=generation;
      const context={epoch_id,seat_id,civ_gen};
      const scope=[context.epoch_id,context.seat_id,context.civ_gen];
      if(generation.account_id!==accountId) throw new RepositoryError('SEAT_NOT_FOUND',404);
      const isCurrent=civ_gen===generation.current_civ_gen;
      const requireCurrent=()=>{
        if(!isCurrent) throw new RepositoryError('CIVILIZATION_CHANGED',409);
      };
      const saveProjection=async(view:SeatViewProjection)=>{
        await client.query(`INSERT INTO seat_knowledge_snapshots(epoch_id,seat_id,civ_gen,view_version,observed_sim_ms,projection)
          VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(epoch_id,seat_id,civ_gen) DO UPDATE
          SET view_version=EXCLUDED.view_version,observed_sim_ms=EXCLUDED.observed_sim_ms,projection=EXCLUDED.projection,updated_at=now()`,
          [view.epoch_id,view.seat_id,view.civ_gen,view.view_version,Math.ceil(view.t_sim_s*1000),JSON.stringify(view)]);
      };
      const save=async(state:StoredState,view:SeatViewProjection)=>{
        requireCurrent();
        await client.query('UPDATE civilization_generations SET state_snapshot=$4,view_version=$5,updated_at=now() WHERE epoch_id=$1 AND seat_id=$2 AND civ_gen=$3',[...scope,JSON.stringify(state),view.view_version]);
        await saveProjection(view);
      };
      return fn({
        context,isCurrent,
        surveyRelease: async () => {
          const release = await readSurveyRelease(client,this.latestSurvey);
          this.latestSurvey = release;
          return release;
        },
        mechanicsRelease: async () => {
          const release = await readMechanicsRelease(client,this.latestMechanics);
          this.latestMechanics = release;
          return release;
        },
        hazardsRelease: async () => {
          const release = await readHazardsRelease(client,this.latestHazards);
          this.latestHazards = release;
          return release;
        },
        phenomenaRelease: async () => {
          const release = await readPhenomenaRelease(client,this.latestPhenomena);
          this.latestPhenomena = release;
          return release;
        },
        crisesRelease: async () => {
          const release = await readCrisesRelease(client,this.latestCrises);
          this.latestCrises = release;
          return release;
        },
        async stellarNeighborhoods(center){
          const result=await client.query<StellarNeighborhood>(`SELECT epoch_id,seat_id,civ_gen,
            state_snapshot #>> '{simulation,evolution,growth,seed}' AS seed,
            state_snapshot #> '{simulation,sector_env}' AS environment,
            state_snapshot #> '{simulation,custom_catalog}' AS catalog
            FROM civilization_generations WHERE epoch_id=$1 AND seat_id<>$2
            AND state_snapshot #> '{simulation,sector_env}' IS NOT NULL
            ORDER BY
              power((state_snapshot #>> '{simulation,sector_env,r_gal_ly}')::float8 *
                cos((state_snapshot #>> '{simulation,sector_env,theta_rad}')::float8)-$3,2) +
              power((state_snapshot #>> '{simulation,sector_env,r_gal_ly}')::float8 *
                sin((state_snapshot #>> '{simulation,sector_env,theta_rad}')::float8)-$4,2) +
              power((state_snapshot #>> '{simulation,sector_env,z_ly}')::float8-$5,2),
              seat_id,civ_gen DESC LIMIT 12`,[epoch_id,seat_id,...center]);
          return result.rows;
        },
        async stellarSource(source){
          if (source.epoch_id!==epoch_id || source.seat_id===seat_id) return;
          const r=await client.query<{state_snapshot:StoredState}>(
            'SELECT state_snapshot FROM civilization_generations WHERE epoch_id=$1 AND seat_id=$2 AND civ_gen=$3',
            [epoch_id,source.seat_id,source.civ_gen]);
          return r.rows[0]?.state_snapshot;
        },
        snapshot:generation.state_snapshot,
        async receipt(kind,id){const r=await client.query<Receipt>('SELECT payload_hash,http_status,result FROM command_receipts WHERE epoch_id=$1 AND seat_id=$2 AND civ_gen=$3 AND principal_kind=$4 AND command_id=$5',[...scope,kind,id]);return r.rows[0];},
        save,
        async record(kind,id,r){
          requireCurrent();
          await client.query('INSERT INTO command_receipts(epoch_id,seat_id,civ_gen,principal_kind,command_id,payload_hash,http_status,result) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[...scope,kind,id,r.payload_hash,r.http_status,JSON.stringify(r.result)]);
        },
        lifecycle:{
          async previousExtinction(){
            if(civ_gen===1)return;
            const result=await client.query(`SELECT civ_gen, projection -> 'extinction.report' AS report
              FROM seat_knowledge_snapshots WHERE epoch_id=$1 AND seat_id=$2 AND civ_gen=$3`,[epoch_id,seat_id,civ_gen-1]);
            const previous=result.rows[0];
            return previous && archivedExtinctionSchema.parse(previous);
          },
          async restart(ended,next){
            requireCurrent();
            if (!ended.view['extinction.report'].extinct) throw new RepositoryError('CIVILIZATION_NOT_EXTINCT',409);
            await save(ended.state,ended.view);
            await client.query(`UPDATE civilization_generations SET status='extinct' WHERE epoch_id=$1 AND seat_id=$2 AND civ_gen=$3`,scope);
            await client.query(`INSERT INTO civilization_generations(epoch_id,seat_id,civ_gen,sector_id,state_snapshot,view_version)
              VALUES($1,$2,$3,$4,$5,$6)`,[epoch_id,seat_id,civ_gen+1,generation.sector_id,JSON.stringify(next.state),next.view.view_version]);
            await saveProjection(next.view);
            await client.query('UPDATE seats SET current_civ_gen=$3 WHERE epoch_id=$1 AND seat_id=$2',[epoch_id,seat_id,civ_gen+1]);
          },
        },
      });
    });
  }
}
