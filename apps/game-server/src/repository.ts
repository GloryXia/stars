import type { StellarNeighborhood } from './stellar-survey.js';
import type { GalacticTransmissionRecord } from './galactic-transmissions.js';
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
  publishGalacticTransmission?(record: GalacticTransmissionRecord): Promise<void>;
  listGalacticTransmissions?(center:[number,number,number]): Promise<GalacticTransmissionRecord[]>;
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
        async publishGalacticTransmission(record){
          await client.query(
            `INSERT INTO galactic_transmissions(
              transmission_id,epoch_id,sender_seat_id,sender_civ_gen,kind,sender_tag,
              origin_gal_vec3,dir_gal_vec3,emitted_real_ms,duration_sim_yr,message,extinction_cause,lifespan_sim_yr
            ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
            ON CONFLICT DO NOTHING`,
            [
              record.transmission_id,
              record.epoch_id,
              record.sender_seat_id,
              record.sender_civ_gen,
              record.kind,
              record.sender_tag,
              record.origin_gal_vec3,
              record.dir_gal_vec3,
              record.emitted_real_ms,
              record.duration_sim_yr,
              record.message,
              record.extinction_cause,
              record.lifespan_sim_yr,
            ],
          );
        },
        async listGalacticTransmissions(center){
          const r = await client.query<{
            transmission_id: string;
            epoch_id: string;
            sender_seat_id: string;
            sender_civ_gen: number;
            kind: 'ping' | 'epitaph';
            sender_tag: string;
            origin_gal_vec3: number[];
            dir_gal_vec3: number[] | null;
            emitted_real_ms: string | number;
            duration_sim_yr: number;
            message: string;
            extinction_cause: string | null;
            lifespan_sim_yr: number | null;
          }>(
            `SELECT transmission_id,epoch_id,sender_seat_id,sender_civ_gen,kind,sender_tag,
              origin_gal_vec3,dir_gal_vec3,emitted_real_ms,duration_sim_yr,message,extinction_cause,lifespan_sim_yr
            FROM galactic_transmissions
            WHERE epoch_id=$1 AND sender_seat_id<>$2
            ORDER BY
              power(origin_gal_vec3[1]-$3,2) + power(origin_gal_vec3[2]-$4,2) + power(origin_gal_vec3[3]-$5,2),
              emitted_real_ms DESC
            LIMIT 48`,
            [epoch_id, seat_id, ...center],
          );
          return r.rows.map(row => ({
            transmission_id: row.transmission_id,
            epoch_id: row.epoch_id,
            sender_seat_id: row.sender_seat_id,
            sender_civ_gen: Number(row.sender_civ_gen),
            kind: row.kind,
            sender_tag: row.sender_tag,
            origin_gal_vec3: [Number(row.origin_gal_vec3[0]), Number(row.origin_gal_vec3[1]), Number(row.origin_gal_vec3[2])],
            dir_gal_vec3: row.dir_gal_vec3 ? [Number(row.dir_gal_vec3[0]), Number(row.dir_gal_vec3[1]), Number(row.dir_gal_vec3[2])] : null,
            emitted_real_ms: Number(row.emitted_real_ms),
            duration_sim_yr: Number(row.duration_sim_yr),
            message: row.message ?? '',
            extinction_cause: row.extinction_cause,
            lifespan_sim_yr: row.lifespan_sim_yr === null ? null : Number(row.lifespan_sim_yr),
          }));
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
            const nextSimSector = (next.state.simulation as { sector_env?: { sector_id?: unknown } } | undefined)?.sector_env?.sector_id;
            const nextSectorId = typeof nextSimSector === 'string' && nextSimSector.trim() ? nextSimSector.trim() : generation.sector_id;
            await client.query(`INSERT INTO sectors(epoch_id,sector_id) VALUES($1,$2) ON CONFLICT (epoch_id,sector_id) DO NOTHING`,[epoch_id,nextSectorId]);
            await client.query(`INSERT INTO civilization_generations(epoch_id,seat_id,civ_gen,sector_id,state_snapshot,view_version)
              VALUES($1,$2,$3,$4,$5,$6)`,[epoch_id,seat_id,civ_gen+1,nextSectorId,JSON.stringify(next.state),next.view.view_version]);
            await saveProjection(next.view);
            await client.query('UPDATE seats SET current_civ_gen=$3 WHERE epoch_id=$1 AND seat_id=$2',[epoch_id,seat_id,civ_gen+1]);
          },
        },
      });
    });
  }
}
