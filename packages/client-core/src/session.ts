import {
  actorPrincipalSchema, archivedExtinctionSchema, commandResultSchema, publicCatalogSchema, seatContextSchema,
  seatViewSchema, seatCommandSchema, type ActorPrincipal, type PublicCatalog,
  type ArchivedExtinction, type SeatCommandEnvelope, type SeatContext, type SeatViewProjection,
} from '@stars/contracts';

export interface TransportRequest {token?:string; method:'GET'|'POST'; body?:string}
export interface ClientTransport {request(path:string, request:TransportRequest):Promise<unknown>}
export class RequestError extends Error {
  constructor(message:string, readonly httpStatus:number){super(message);}
}
export interface SessionState {
  readonly status:'disconnected'|'connecting'|'connected';
  readonly view:SeatViewProjection|undefined;
  readonly catalog:PublicCatalog;
  readonly busy:boolean;
  readonly pending:boolean;
  readonly error:string;
  readonly canRestart:boolean;
  readonly previousExtinction?:ArchivedExtinction;
}
interface Connection {token?:string; context:SeatContext; principal:ActorPrincipal}
const emptyState=():SessionState=>({status:'disconnected',view:undefined,catalog:[],busy:false,pending:false,error:'',canRestart:false,previousExtinction:undefined});
const sameSeat=(a:SeatContext,b:SeatContext)=>a.epoch_id===b.epoch_id&&a.seat_id===b.seat_id;
const sameGeneration=(a:SeatContext,b:SeatContext)=>sameSeat(a,b)&&a.civ_gen===b.civ_gen;
const message=(error:unknown)=>error instanceof Error?error.message:String(error);

function parseBootstrap(raw:unknown,token?:string) {
  const payload=raw as Record<string,unknown>;
  const context=seatContextSchema.parse(payload.context),principal=actorPrincipalSchema.parse(payload.principal);
  const view=seatViewSchema.parse(payload.view),catalog=publicCatalogSchema.parse(payload.catalog);
  const previousExtinction=archivedExtinctionSchema.optional().parse(payload.previous_extinction);
  if(!sameGeneration(context,view) || previousExtinction && previousExtinction.civ_gen!==context.civ_gen-1)throw new Error('SEAT_CONTEXT_MISMATCH');
  return {connection:{token,context,principal},view,catalog,canRestart:payload.can_restart===true,previousExtinction};
}

function isSuccessor(current:Connection,next:Connection,minimumGeneration:number):boolean {
  return sameSeat(current.context,next.context) && next.context.civ_gen>=minimumGeneration
    && current.principal.subject_id===next.principal.subject_id && current.principal.kind===next.principal.kind;
}

/** Renderer-independent session. Hosts supply networking and UUIDv7 generation.
 * Tokens and unresolved command bodies stay private and in memory.
 */
export class GameSession {
  private current=emptyState();
  private connection:Connection|undefined;
  private revision=0;
  private pendingCommand:{body:string; id:string}|undefined;
  private errorSource:'view'|'command'|undefined;
  private polling:{connection:Connection; task:Promise<void>}|undefined;
  private listeners=new Set<()=>void>();
  constructor(private transport:ClientTransport, private commandId:()=>string){}
  get state():SessionState{return this.current;}
  subscribe(listener:()=>void):()=>void{this.listeners.add(listener);return ()=>{this.listeners.delete(listener);};}
  private patch(patch:Partial<SessionState>):void{
    this.current={...this.current,...patch};
    for(const listener of this.listeners)listener();
  }
  private async readBootstrap(token?:string) {
    const path=token===undefined?'/api/session/bootstrap':'/api/dev/bootstrap';
    return parseBootstrap(await this.transport.request(path,{token,method:'GET'}),token);
  }
  private adoptBootstrap({connection,...state}:ReturnType<typeof parseBootstrap>):void {
    this.connection=connection;
    this.errorSource=undefined;
    this.patch({...state,status:'connected',error:''});
  }
  async connect(token?:string):Promise<boolean>{
    // Changing sessions must not silently discard an order whose outcome is unknown.
    if(this.current.busy||this.pendingCommand)return false;
    const revision=++this.revision;
    this.connection=undefined;this.errorSource=undefined;
    this.patch({...emptyState(),status:'connecting'});
    try{
      const bootstrap=await this.readBootstrap(token);
      if(revision!==this.revision)return false;
      this.adoptBootstrap(bootstrap);return true;
    }catch(error){
      if(revision===this.revision){
        const signedOut = token === undefined && error instanceof RequestError && error.httpStatus === 401;
        this.patch({...emptyState(),error:signedOut ? '' : message(error)});
      }
      return false;
    }
  }
  disconnect():boolean{
    if(this.current.busy||this.pendingCommand)return false;
    ++this.revision;this.connection=undefined;this.patch(emptyState());return true;
  }
  async refresh():Promise<void>{
    const connection=this.connection;if(!connection)return;
    if(this.polling?.connection===connection)return this.polling.task;
    const task=this.readView(connection);
    this.polling={connection,task};
    try{await task;}finally{if(this.polling?.task===task)this.polling=undefined;}
  }
  private async readView(connection:Connection):Promise<void>{
    try{
      const view=seatViewSchema.parse(await this.transport.request(`/api/seats/${connection.context.seat_id}/view`,{token:connection.token,method:'GET'}));
      if(this.connection!==connection)return;
      if(!sameGeneration(view,connection.context)){
        if(!sameSeat(view,connection.context) || view.civ_gen<=connection.context.civ_gen)throw new Error('SEAT_CONTEXT_MISMATCH');
        if(this.current.busy||this.pendingCommand)return;
        // Verify the current generation and account before replacing local state.
        const bootstrap=await this.readBootstrap(connection.token);
        if(this.connection!==connection||this.current.busy||this.pendingCommand)return;
        if(!isSuccessor(connection,bootstrap.connection,view.civ_gen))throw new Error('SEAT_CONTEXT_MISMATCH');
        this.adoptBootstrap(bootstrap);
        return;
      }
      const old=this.current.view;
      if(!old||view.view_version>=old.view_version&&view.t_sim_s>=old.t_sim_s)this.patch({view});
      if(this.errorSource==='view'){this.errorSource=undefined;this.patch({error:''});}
    }catch(error){if(this.connection===connection){this.errorSource='view';this.patch({error:message(error)});}}
  }
  async restartCivilization():Promise<boolean>{
    const connection=this.connection;
    if(!connection||this.current.busy||this.pendingCommand||!this.current.canRestart||!this.current.view?.['extinction.report'].extinct)return false;
    const {seat_id,civ_gen}=connection.context;
    this.errorSource=undefined;
    this.patch({busy:true,error:''});
    try {
      const raw=await this.transport.request(`/api/seats/${seat_id}/restart`,{token:connection.token,method:'POST',body:JSON.stringify({civ_gen})});
      const bootstrap=parseBootstrap(raw,connection.token);
      if(!isSuccessor(connection,bootstrap.connection,civ_gen+1))throw new Error('SEAT_CONTEXT_MISMATCH');
      this.adoptBootstrap(bootstrap);
      return true;
    } catch(error) {
      this.errorSource='command';
      this.patch({error:message(error)});
      return false;
    } finally {
      this.patch({busy:false});
    }
  }
  async send(action?:SeatCommandEnvelope['action']):Promise<boolean>{
    const connection=this.connection,view=this.current.view;
    if(!connection||!view||this.current.busy||action&&this.pendingCommand)return false;
    if(action&&view['extinction.report'].extinct)return false;
    if(!this.pendingCommand){
      if(!action)return false;
      const command=seatCommandSchema.parse({...connection.context,principal:connection.principal,command_id:this.commandId(),base_view_version:view.view_version,action});
      this.pendingCommand={id:command.command_id,body:JSON.stringify(command)};
    }
    const pending=this.pendingCommand;
    this.errorSource=undefined;
    this.patch({busy:true,pending:true,error:''});
    try{
      const result=commandResultSchema.parse(await this.transport.request('/api/commands',{token:connection.token,method:'POST',body:pending.body}));
      if(result.command_id!==pending.id)throw new Error('COMMAND_RECEIPT_MISMATCH');
      this.pendingCommand=undefined;this.patch({pending:false});
      // Finish any older poll, then explicitly read the post-command projection.
      if(this.polling?.connection===connection)await this.polling.task;
      await this.refresh();return true;
    }catch(error){
      if(error instanceof RequestError&&error.httpStatus>=400&&error.httpStatus<500){
        this.pendingCommand=undefined;this.patch({pending:false});
        await this.refresh();
      }
      this.errorSource='command';this.patch({error:message(error)});return false;
    }finally{this.patch({busy:false});}
  }
}
