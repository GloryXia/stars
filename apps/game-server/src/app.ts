import Fastify, { LogController } from 'fastify';
import { prepareStellarSurvey } from './stellar-survey.js';
import { broadcastEpitaphIfNeeded, prepareGalacticTransmissions, publishPingTransmission } from './galactic-transmissions.js';
import { readPublicRuntimeDictionary, registerGameplayAdmin } from './gameplay-config.js';
import { registerAdminOps } from './admin-ops.js';
import { SeatNotFoundError, type DatabasePool } from '@stars/database';
import { createHash, timingSafeEqual } from 'node:crypto';
import { DEFAULT_MECHANICS, LAUNCH_CRISES, LAUNCH_HAZARDS, LAUNCH_PHENOMENA, LAUNCH_SURVEY, DEV_CONTEXT, HUMAN_SCOPES, funnelEventRequestSchema, restartCivilizationSchema, seatCommandSchema, type ArchivedExtinction, type CrisesRelease, type HazardsRelease, type MechanicsConfig, type PhenomenaRelease, type SeatContext, type SeatViewProjection, type PublicCatalog } from '@stars/contracts';
import { acceptCommand, advanceSimulation, createSimulation, createCivilization, migrateLegacySnapshotToV12, projectSeat, publicCatalog, SimError, withRuntimeConfig } from '@stars/sim-core';
import { RepositoryError, type SeatRepository, type SeatTransaction, type StoredState } from './repository.js';
import { GOOGLE_CALLBACK_PATH } from './google-oidc.js';
import { registerWebAuth, type WebAuthOptions } from './web-auth.js';
import { AccountError, type WebPlayer } from './web-accounts.js';
export type TrustProxyOption = boolean | string | string[] | ((address: string, hop: number) => boolean);
export interface AppOptions {admin?:{token:string; db:Pick<DatabasePool,'query'>; origin?:string};configDb?:Pick<DatabasePool,'query'>;repository:SeatRepository; devToken?:string; webAuth?:WebAuthOptions; now?:()=>number; logger?:boolean;newSeatMode?:'civilization'|'m1_fixture';clientOrigins?:string[];trustProxy?:TrustProxyOption}
export const DEV_ACCOUNT_ID='00000000-0000-4000-8000-000000000003';
export const DEV_PRINCIPAL={kind:'human' as const,subject_id:DEV_ACCOUNT_ID,granted_scopes:[...HUMAN_SCOPES]};
const DEV_PLAYER = { accountId: DEV_ACCOUNT_ID, context: DEV_CONTEXT };
const publicAuthPaths = new Set([
  '/api/auth/options',
  '/api/auth/register',
  '/api/auth/register/code',
  '/api/auth/password/reset/code',
  '/api/auth/password/reset',
  '/api/auth/login',
  '/api/auth/google/start',
  GOOGLE_CALLBACK_PATH,
  '/api/auth/logout',
  '/api/gameplay/dictionary',
  '/api/telemetry/funnel',
]);
const principalOf = (player: WebPlayer) => ({ ...DEV_PRINCIPAL, subject_id: player.accountId });
const seatScope = ({epoch_id,seat_id}:SeatContext) => ({epoch_id,seat_id});
const sameSeat = (a: SeatContext, b: SeatContext) => a.epoch_id === b.epoch_id && a.seat_id === b.seat_id;
const sameContext = (a: SeatContext, b: SeatContext) => sameSeat(a,b) && a.civ_gen === b.civ_gen;
// Stable serialization makes object-key order irrelevant to idempotency.
export function canonical(value:unknown):string {
  if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
  if(value!==null && typeof value==='object')return '{'+Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>JSON.stringify(k)+':'+canonical(v)).join(',')+'}';
  return JSON.stringify(value);
}
function authorized(actual:string|undefined,expected:string):boolean {
  const a=createHash('sha256').update(actual??'').digest(); const b=createHash('sha256').update('Bearer '+expected).digest();
  return timingSafeEqual(a,b);
}
export function createApp(options:AppOptions){
  const app=Fastify({
    logger: options.logger ?? false, bodyLimit: 16_384,
    trustProxy: options.trustProxy ?? false,
    logController: new LogController({ disableRequestLogging: request => request.url.startsWith(GOOGLE_CALLBACK_PATH) }),
  });
  if (options.admin && (options.admin.token.length < 32 || options.admin.token === options.devToken)) {
    throw new Error('Use a separate GAME_ADMIN_TOKEN of at least 32 characters');
  }
  const adminUrl = options.admin?.origin ? new URL(options.admin.origin) : undefined;
  if (options.admin?.origin && adminUrl!.origin !== options.admin.origin) {
    throw new Error('ADMIN_ORIGIN must be an exact origin without path or trailing slash');
  }
  const adminExpectedHost = adminUrl?.host.toLowerCase();
  const adminExpectedOrigin = adminUrl?.origin;
  const now=options.now??Date.now;
  app.decorateRequest('player', null);
  const load=async(tx:SeatTransaction, player:WebPlayer, mechanics:MechanicsConfig, hazards:HazardsRelease, phenomena:PhenomenaRelease, crises:CrisesRelease)=>{
    const saved=tx.snapshot as Partial<StoredState>;
    if(saved.simulation===undefined){
      if(Object.keys(saved).length)throw new Error('Unsupported persisted snapshot');
      const isM1Fixture = player === DEV_PLAYER && options.newSeatMode === 'm1_fixture';
      return {
        state: withRuntimeConfig({mechanics, hazards, phenomena, crises}, () =>
          isM1Fixture
            ? createSimulation({context:tx.context})
            : createCivilization({context:tx.context, catalogMode:'sector'}),
        ),
        anchor_real_ms:now(),
      };
    }
    if(!Number.isFinite(saved.anchor_real_ms))throw new Error('Invalid snapshot clock');
    const { state } = migrateLegacySnapshotToV12(saved.simulation, { mechanics, hazards, phenomena, crises });
    if (!sameContext(state.context, tx.context)) throw new Error('Persisted snapshot context mismatch');
    const elapsed=Math.max(state.t_real_s,(now()-saved.anchor_real_ms!)/1000);
    const light=await prepareStellarSurvey(tx,state,saved.anchor_real_ms!,elapsed);
    advanceSimulation(state,elapsed,light,undefined,mechanics,hazards,phenomena,crises);
    await broadcastEpitaphIfNeeded(tx,state,saved.anchor_real_ms!);
    await prepareGalacticTransmissions(tx,state,saved.anchor_real_ms!);
    return {state,anchor_real_ms:saved.anchor_real_ms!};
  };
  app.setErrorHandler((error,_req,reply)=>{
    if(error instanceof AccountError)return reply.code(error.statusCode).send({error:{code:error.code,...(error.meta ?? {})}});
    if(error instanceof SimError || error instanceof RepositoryError)return reply.code(error.statusCode).send({error:{code:error.code}});
    if(error instanceof SeatNotFoundError)return reply.code(404).send({error:{code:'SEAT_NOT_FOUND'}});
    const status=error instanceof Error && 'statusCode' in error ? Number(error.statusCode):500;
    if(status>=400 && status<500)return reply.code(status).send({error:{code:'INVALID_REQUEST'}});
    app.log.error(error); return reply.code(500).send({error:{code:'INTERNAL_ERROR'}});
  });
  app.get('/health/live',async()=>({status:'ok',mode:options.webAuth?'web-accounts':'development-fixture'}));
  app.get('/health/ready',async(_req,reply)=>{try{await options.repository.ready();return {status:'ready'};}catch{return reply.code(503).send({status:'unavailable'});}});
  app.addHook('onRequest',async(req,reply)=>{
    if(!req.url.startsWith('/api/'))return;
    reply.header('Cache-Control','no-store');
    if (req.url.startsWith('/api/admin/')) {
      if (!options.admin) return reply.code(404).send({error:{code:'NOT_FOUND'}});
      if (adminExpectedHost && (req.headers.host ?? '').toLowerCase() !== adminExpectedHost) {
        // Stealth 404 on non-admin hosts (e.g. main game domain) so /api/admin/* is undiscoverable.
        return reply.code(404).send({error:{code:'NOT_FOUND'}});
      }
      reply.header('X-Robots-Tag','noindex, nofollow, noarchive');
      reply.header('Referrer-Policy','no-referrer');
      const origin = req.headers.origin;
      if (adminExpectedOrigin && origin) {
        if (origin !== adminExpectedOrigin) {
          return reply.code(403).send({error:{code:'ORIGIN_NOT_ALLOWED'}});
        }
        reply.header('Access-Control-Allow-Origin', adminExpectedOrigin).header('Vary','Origin');
        reply.header('Access-Control-Allow-Methods','GET,POST,PUT,OPTIONS');
        reply.header('Access-Control-Allow-Headers','Authorization,Content-Type');
        if (req.method === 'OPTIONS') return reply.code(204).send();
      } else if (req.method === 'OPTIONS') {
        return reply.code(403).send({error:{code:'ORIGIN_NOT_ALLOWED'}});
      }
      if (!authorized(req.headers.authorization,options.admin.token))
        return reply.code(401).send({error:{code:'ADMIN_AUTH_REQUIRED'}});
      return;
    }
    const origin=req.headers.origin;
    if(origin && (options.clientOrigins?.includes(origin) || (options.webAuth?.allowedOrigins?.includes(origin)))){
      reply.header('Access-Control-Allow-Origin',origin).header('Vary','Origin');
      reply.header('Access-Control-Allow-Credentials','true');
      reply.header('Access-Control-Allow-Methods','GET,POST,PATCH,DELETE,OPTIONS');
      reply.header('Access-Control-Allow-Headers','Authorization,Content-Type');
      if(req.method==='OPTIONS')return reply.code(204).send();
    }
    if(req.method==='OPTIONS')return reply.code(403).send({error:{code:'ORIGIN_NOT_ALLOWED'}});
    const path = req.url.split('?', 1)[0]!;
    if (publicAuthPaths.has(path)) return;
    const player = req.headers.authorization === undefined
      ? await webAuth?.player(req)
      : options.devToken && authorized(req.headers.authorization, options.devToken) ? DEV_PLAYER : undefined;
    const webAccountOnly = path === '/api/session/bootstrap' || path.startsWith('/api/account/') || path.startsWith('/api/auth/google/link');
    if(!player || path.startsWith('/api/dev/') && player !== DEV_PLAYER || webAccountOnly && player === DEV_PLAYER) {
      return reply.code(401).send({error:{code:'UNAUTHENTICATED'}});
    }
    if (player !== DEV_PLAYER && req.method !== 'GET' && !webAuth?.isOriginAllowed(origin)) {
      return reply.code(403).send({error:{code:'ORIGIN_NOT_ALLOWED'}});
    }
    req.setDecorator('player', player);
  });
  if (options.admin) {
    registerGameplayAdmin(app, options.admin.db);
    registerAdminOps(app, options.admin.db, now);
  }
  app.get('/api/gameplay/dictionary', async () => readPublicRuntimeDictionary(options.configDb ?? options.admin?.db));
  const funnelRateMap = new Map<string, { windowStart: number; count: number }>();
  app.post('/api/telemetry/funnel', async (req, reply) => {
    const parsed = funnelEventRequestSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'INVALID_FUNNEL_EVENT' } });
    const ip = req.ip || 'unknown';
    const ts = now();
    const bucket = funnelRateMap.get(ip);
    if (!bucket || ts - bucket.windowStart >= 60_000) {
      if (funnelRateMap.size > 5_000) funnelRateMap.clear();
      funnelRateMap.set(ip, { windowStart: ts, count: 1 });
    } else if (bucket.count >= 40) {
      return reply.code(204).send();
    } else {
      bucket.count += 1;
    }
    const telemetryDb = options.configDb ?? options.admin?.db;
    if (telemetryDb) {
      await telemetryDb
        .query(
          `INSERT INTO funnel_daily_counts (day_utc, event_name, count, updated_at)
           VALUES (CURRENT_DATE, $1, 1, now())
           ON CONFLICT (day_utc, event_name)
           DO UPDATE SET count = funnel_daily_counts.count + 1, updated_at = now()`,
          [parsed.data.event],
        )
        .catch(() => {});
    }
    return reply.code(204).send();
  });
  const webAuth = options.webAuth && registerWebAuth(app, options.webAuth, now, options.repository);
  const currentSeat=<T>(player:WebPlayer,fn:(tx:SeatTransaction)=>Promise<T>)=>options.repository.transaction(seatScope(player.context),player.accountId,fn);
  const describeSeat=(state:ReturnType<typeof createCivilization>,anchor_real_ms:number,surveyRelease = LAUNCH_SURVEY,mechanics:MechanicsConfig = DEFAULT_MECHANICS,hazards:HazardsRelease = LAUNCH_HAZARDS,phenomena:PhenomenaRelease = LAUNCH_PHENOMENA,crises:CrisesRelease = LAUNCH_CRISES)=>({
    state:{simulation:state,anchor_real_ms},view:projectSeat(state,surveyRelease,mechanics,hazards,phenomena,crises),catalog:publicCatalog(state),
  });
  const readSeat=async(tx:SeatTransaction,player:WebPlayer)=>{
    const [mechanics, hazards, phenomena, crises, survey] = await Promise.all([
      tx.mechanicsRelease?.().then(r => r.catalog) ?? Promise.resolve(DEFAULT_MECHANICS),
      tx.hazardsRelease?.() ?? Promise.resolve(LAUNCH_HAZARDS),
      tx.phenomenaRelease?.() ?? Promise.resolve(LAUNCH_PHENOMENA),
      tx.crisesRelease?.() ?? Promise.resolve(LAUNCH_CRISES),
      tx.surveyRelease?.(),
    ]);
    const runtime=await load(tx,player,mechanics,hazards,phenomena,crises);
    const data=describeSeat(runtime.state,runtime.anchor_real_ms,survey,mechanics,hazards,phenomena,crises);
    await tx.save(data.state,data.view);
    return data;
  };
  const bootstrapPayload=(player:WebPlayer,context:SeatContext,data:{view:SeatViewProjection;catalog:PublicCatalog},canRestart:boolean,previous?:ArchivedExtinction)=>({
    context,principal:principalOf(player),view:data.view,catalog:data.catalog,can_restart:canRestart,
    ...(previous?{previous_extinction:previous}:{}),mode:player===DEV_PLAYER?'development-fixture':'web-account',
  });
  const bootstrapInTransaction=async(tx:SeatTransaction,player:WebPlayer)=>{
    const data=await readSeat(tx,player);
    return bootstrapPayload(player,tx.context,data,!!tx.lifecycle,await tx.lifecycle?.previousExtinction());
  };
  const bootstrap=(player:WebPlayer)=>currentSeat(player,tx=>bootstrapInTransaction(tx,player));
  const view=(player:WebPlayer)=>currentSeat(player,async tx=>(await readSeat(tx,player)).view);
  app.options('/api/*',async(_req,reply)=>reply.code(403).send());
  app.get('/api/auth/options', async req => ({
    google: webAuth?.googleEnabled ?? false,
    password: webAuth?.passwordEnabled ?? false,
    email_verification_required: webAuth?.emailVerificationRequired ?? false,
    ...(webAuth?.turnstileSiteKey ? { turnstile_site_key: webAuth.turnstileSiteKey } : {}),
    development: !!options.devToken,
    resume: webAuth?.canResume(req) ?? false,
  }));
  app.get('/api/dev/bootstrap',async()=>bootstrap(DEV_PLAYER));
  app.get('/api/session/bootstrap',async req=>{
    const player = req.getDecorator<WebPlayer>('player');
    const [payload, account] = await Promise.all([bootstrap(player), webAuth?.profile(player.accountId)]);
    return account ? { ...payload, account } : payload;
  });
  app.get<{Params:{seatId:string}}>('/api/seats/:seatId/view',async(req,reply)=>{
    const player = req.getDecorator<WebPlayer>('player');
    if(req.params.seatId!==player.context.seat_id)return reply.code(404).send({error:{code:'SEAT_NOT_FOUND'}});
    return view(player);
  });
  app.post<{Params:{seatId:string}}>('/api/seats/:seatId/restart',async(req,reply)=>{
    const player=req.getDecorator<WebPlayer>('player');
    if(req.params.seatId!==player.context.seat_id)return reply.code(404).send({error:{code:'SEAT_NOT_FOUND'}});
    const request=restartCivilizationSchema.safeParse(req.body);
    if(!request.success)return reply.code(400).send({error:{code:'INVALID_REQUEST'}});
    return currentSeat(player,async tx=>{
      if(!tx.lifecycle)throw new RepositoryError('RESTART_UNAVAILABLE',409);
      const source=request.data.civ_gen;
      if(source>tx.context.civ_gen)throw new RepositoryError('CIVILIZATION_CHANGED',409);
      // A retry against a generation already archived returns the current civilization.
      if(source<tx.context.civ_gen)return bootstrapInTransaction(tx,player);
      const [mechanics, hazards, phenomena, crises, release] = await Promise.all([
        tx.mechanicsRelease?.().then(r => r.catalog) ?? Promise.resolve(DEFAULT_MECHANICS),
        tx.hazardsRelease?.() ?? Promise.resolve(LAUNCH_HAZARDS),
        tx.phenomenaRelease?.() ?? Promise.resolve(LAUNCH_PHENOMENA),
        tx.crisesRelease?.() ?? Promise.resolve(LAUNCH_CRISES),
        tx.surveyRelease?.(),
      ]);
      const runtime=await load(tx,player,mechanics,hazards,phenomena,crises);
      const ended=describeSeat(runtime.state,runtime.anchor_real_ms,release,mechanics,hazards,phenomena,crises);
      const report=ended.view['extinction.report'];
      if(!report.extinct)throw new RepositoryError('CIVILIZATION_NOT_EXTINCT',409);
      const nextContext={...tx.context,civ_gen:source+1};
      const next=describeSeat(withRuntimeConfig({mechanics, hazards, phenomena, crises}, () => createCivilization({
        context:nextContext,
        catalogMode:'sector',
      })),now(),release,mechanics,hazards,phenomena,crises);
      await tx.lifecycle.restart(ended,next);
      return bootstrapPayload(player,nextContext,next,true,{civ_gen:source,report});
    });
  });
  app.post('/api/commands',async(req,reply)=>{
    const parsed=seatCommandSchema.safeParse(req.body);
    if(!parsed.success)return reply.code(400).send({error:{code:'INVALID_COMMAND'}});
    const command=parsed.data;
    if(command.principal.kind==='external_agent')return reply.code(501).send({error:{code:'AGENT_EXTENSION_DISABLED'}});
    const player = req.getDecorator<WebPlayer>('player');
    if(canonical(command.principal)!==canonical(principalOf(player)))return reply.code(403).send({error:{code:'PRINCIPAL_MISMATCH'}});
    if(!sameSeat(command,player.context))return reply.code(404).send({error:{code:'SEAT_NOT_FOUND'}});
    const payload_hash=createHash('sha256').update(canonical(command)).digest('hex');
    const receipt=await options.repository.transaction(command,player.accountId,async tx=>{
      if(!sameContext(command,tx.context))throw new RepositoryError('SEAT_NOT_FOUND',404);
      const existing=await tx.receipt(command.principal.kind,command.command_id);
      if(existing){if(existing.payload_hash!==payload_hash)throw new RepositoryError('IDEMPOTENCY_CONFLICT',409);return existing;}
      if(!tx.isCurrent)throw new RepositoryError('CIVILIZATION_CHANGED',409);
      const [mechanics, hazards, phenomena, crises, release] = await Promise.all([
        tx.mechanicsRelease?.().then(r => r.catalog) ?? Promise.resolve(DEFAULT_MECHANICS),
        tx.hazardsRelease?.() ?? Promise.resolve(LAUNCH_HAZARDS),
        tx.phenomenaRelease?.() ?? Promise.resolve(LAUNCH_PHENOMENA),
        tx.crisesRelease?.() ?? Promise.resolve(LAUNCH_CRISES),
        tx.surveyRelease?.(),
      ]);
      const runtime=await load(tx, player, mechanics, hazards, phenomena, crises);
      let result:Record<string,unknown>; let http_status=200;
      try{result={...acceptCommand(runtime.state,command,release,mechanics,hazards,phenomena,crises)};}catch(error){
        if(!(error instanceof SimError))throw error;
        http_status=error.statusCode;result={error:{code:error.code}};
      }
      if (http_status === 200 && command.action.type === 'send_beacon_ping') {
        await publishPingTransmission(tx, runtime.state, runtime.anchor_real_ms, command.action.local_dir_vec3, command.action.message);
      }
      await broadcastEpitaphIfNeeded(tx, runtime.state, runtime.anchor_real_ms);
      const projection=projectSeat(runtime.state,release,mechanics,hazards,phenomena,crises);
      await tx.save({simulation:runtime.state,anchor_real_ms:runtime.anchor_real_ms},projection);
      const r={payload_hash,http_status,result}; await tx.record(command.principal.kind,command.command_id,r);return r;
    });
    return reply.code(receipt.http_status).send(receipt.result);
  });
  // Single-fixture worker advances persisted state even without an attached browser.
  return {app,tick:()=>view(DEV_PLAYER)};
}
