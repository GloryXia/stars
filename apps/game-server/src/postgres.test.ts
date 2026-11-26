import { randomUUID } from 'node:crypto';
import { afterAll,beforeAll,describe,expect,it } from 'vitest';
import { createDatabasePool,migrate,seedDevelopment,type DatabasePool } from '@stars/database';
import { DEV_CONTEXT } from '@stars/contracts';
import { GameSession, RequestError, type ClientTransport } from '@stars/client-core';
import { createCivilization } from '@stars/sim-core';
import { createApp,DEV_PRINCIPAL,canonical } from './app.js';
import { PostgresSeatRepository } from './repository.js';
import { PostgresWebAccounts } from './web-accounts.js';
import { GOOGLE_CALLBACK_PATH, type GoogleIdentityProvider } from './google-oidc.js';
const databaseUrl=process.env.TEST_DATABASE_URL;
const schema='gateway_test_'+randomUUID().replaceAll('-','');
let admin:DatabasePool;let pool:DatabasePool;
describe.skipIf(!databaseUrl)('PostgreSQL HTTP command integration',()=>{
  beforeAll(async()=>{
    admin=createDatabasePool(databaseUrl!);await admin.query(`CREATE SCHEMA ${schema}`);
    const scoped=new URL(databaseUrl!);scoped.searchParams.set('options',`-c search_path=${schema}`);
    pool=createDatabasePool(scoped.toString());await migrate(pool);await seedDevelopment(pool);
  });
  afterAll(async()=>{await pool?.end();if(admin){await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();}});
  it('commits one command under concurrent requests and restores its receipt and causal snapshot after restart',async()=>{
    let time=0;const repository=new PostgresSeatRepository(pool);
    const token='database-test-only-fixture-token-12345';const headers={authorization:'Bearer '+token};
    const command={...DEV_CONTEXT,command_id:'019a8700-0000-7000-8000-000000000001',base_view_version:0,principal:DEV_PRINCIPAL,action:{type:'dispatch_expedition',target_node_id:'B'}};
    const {app}=createApp({newSeatMode:'m1_fixture',repository,devToken:token,now:()=>time});
    const results=await Promise.all(Array.from({length:5},()=>app.inject({method:'POST',url:'/api/commands',headers,payload:command})));
    expect(results.map(r=>r.statusCode)).toEqual([200,200,200,200,200]);expect(new Set(results.map(r=>canonical(r.json()))).size).toBe(1);
    expect((await pool.query('SELECT count(*) FROM command_receipts')).rows[0].count).toBe('1');
    time=2639_000;const before=await app.inject({url:'/api/dev/bootstrap',headers});expect(before.json().view['self.telemetry'].controlled_node_count).toBe(1);
    await app.close();
    const restarted=createApp({newSeatMode:'m1_fixture',repository,devToken:token,now:()=>2640_000});
    const after=await restarted.app.inject({url:'/api/dev/bootstrap',headers});expect(after.json().view['self.telemetry'].controlled_node_count).toBe(2);
    const retry=await restarted.app.inject({method:'POST',url:'/api/commands',headers,payload:command});expect(retry.json()).toEqual(results[0]!.json());
    await restarted.app.close();
  });

  it('creates one seat per Google identity, isolates reads and commands, and recovers after signing in again', async () => {
    const origin = 'https://game.example.test';
    const google: GoogleIdentityProvider = {
      async authorizationUrl(attempt) {
        expect(attempt.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
        const url = new URL('https://identity.example.test/authorize');
        url.search = new URLSearchParams({ state: attempt.state, nonce: attempt.nonce }).toString();
        return url;
      },
      async verifyCallback(query, attempt) {
        if (query.get('state') !== attempt.state || query.get('nonce') !== attempt.nonce) throw new Error('Invalid callback');
        return query.get('code')!;
      },
    };
    let now = Date.now();
    const options = {
      repository: new PostgresSeatRepository(pool), now: () => now,
      webAuth: { origin, google, accounts: new PostgresWebAccounts(pool) },
    };
    const original = createApp(options).app;
    const replacement = createApp(options).app;
    const bootstrap = (app: typeof original, cookie: string) => app.inject({ url: '/api/session/bootstrap', headers: { cookie } });
    const signIn = async (app: typeof original, code: string, checkCallback = false) => {
      const start = await app.inject({ method: 'POST', url: '/api/auth/google/start', headers: { origin } });
      expect(start.statusCode).toBe(200);
      expect(start.headers['cache-control']).toBe('no-store');
      expect(start.cookies[0]).toMatchObject({ name: '__Host-stars_login', secure: true, httpOnly: true, sameSite: 'Lax', path: '/' });
      const login = `${start.cookies[0]!.name}=${start.cookies[0]!.value}`;
      const returnTo = new URL(start.json().url);
      returnTo.searchParams.set('code', code);
      const callback = `${GOOGLE_CALLBACK_PATH}${returnTo.search}`;
      if (checkCallback) {
        expect((await app.inject(callback)).headers.location).toBe('/?login=failed');
        const wrongState = new URLSearchParams(returnTo.search);
        wrongState.set('state', 'wrong');
        const mismatch = await app.inject({ url: `${GOOGLE_CALLBACK_PATH}?${wrongState}`, headers: { cookie: login } });
        expect(mismatch.headers.location).toBe('/?login=failed');
      }
      const complete = await app.inject({ url: callback, headers: { cookie: login } });
      expect(complete.statusCode).toBe(303);
      expect(complete.headers.location).toBe('/');
      const cookie = complete.cookies.find(item => item.name === '__Host-stars_session');
      expect(cookie).toMatchObject({ secure: true, httpOnly: true, sameSite: 'Lax', path: '/' });
      if (checkCallback) expect((await app.inject({ url: callback, headers: { cookie: login } })).headers.location).toBe('/?login=failed');
      return `${cookie!.name}=${cookie!.value}`;
    };

    try {
      expect((await original.inject({ method: 'POST', url: '/api/auth/google/start' })).statusCode).toBe(403);
      expect((await bootstrap(original, '')).statusCode).toBe(401);
      expect((await original.inject('/api/auth/options')).json()).toEqual({ google: true, development: false, resume: false });
      const [cookieA, duplicateA, cookieB] = await Promise.all([
        signIn(original, 'first-subject', true), signIn(original, 'first-subject'), signIn(original, 'second-subject'),
      ]);
      const a = (await bootstrap(original, cookieA)).json(), b = (await bootstrap(original, cookieB)).json();
      expect(a.view['self.telemetry']).toMatchObject({ progression_model: 'local_engineering_v1', n_worlds: 1 });
      expect(b.view['self.telemetry']).toMatchObject({ progression_model: 'local_engineering_v1', n_worlds: 1 });
      expect(a.context).toEqual((await bootstrap(original, duplicateA)).json().context);
      expect((await original.inject({ url: '/api/auth/options', headers: { cookie: cookieA } })).json().resume).toBe(true);
      expect(a.context.seat_id).not.toBe(b.context.seat_id);
      expect(a.principal.subject_id).not.toBe(b.principal.subject_id);
      expect((await original.inject({ url: '/api/dev/bootstrap', headers: { cookie: cookieA } })).statusCode).toBe(401);
      expect((await original.inject({ url: `/api/seats/${a.context.seat_id}/view`, headers: { cookie: cookieB } })).statusCode).toBe(404);
      expect((await original.inject({ method:'POST',url:`/api/seats/${a.context.seat_id}/restart`,headers:{cookie:cookieB,origin},payload:{civ_gen:1} })).statusCode).toBe(404);

      const command = { ...a.context, command_id: '019a8700-0000-7000-8000-000000000007', base_view_version: a.view.view_version,
        principal: a.principal, action: { type: 'allocate_evolution_point', dimension: 'world_up' } };
      const send = (cookie: string, payload: object, requestOrigin = origin) => original.inject({ method: 'POST', url: '/api/commands', headers: { cookie, origin: requestOrigin }, payload });
      expect((await send(cookieB, command)).statusCode).toBe(403);
      expect((await send(cookieB, { ...command, principal: b.principal })).statusCode).toBe(404);
      expect((await send(cookieA, command, 'https://other.example.test')).statusCode).toBe(403);
      expect((await send(cookieA, command)).statusCode).toBe(200);
      expect((await original.inject({ method: 'POST', url: '/api/auth/logout', headers: { origin, cookie: cookieA } })).statusCode).toBe(204);
      expect((await bootstrap(original, cookieA)).statusCode).toBe(401);

      now += 31 * 60_000;
      const nextCookieA = await signIn(replacement, 'first-subject');
      const resumed = (await bootstrap(replacement, nextCookieA)).json();
      expect(resumed.context).toEqual(a.context);
      expect(resumed.view['self.telemetry']).toMatchObject({ n_worlds: 2 });
      expect((await bootstrap(replacement, cookieB)).json().view['self.telemetry']).toMatchObject({ n_worlds: 1 });
      expect((await pool.query("SELECT account_id FROM oidc_identities WHERE provider = 'google'")).rows).toHaveLength(2);
    } finally {
      await Promise.all([original.close(), replacement.close()]);
    }
  });

  it('archives an extinct generation, tolerates concurrent restarts and restores the latest seat on reconnect',async()=>{
    const state=createCivilization({seed:'restart-test',evolution:{initial_points:10}});
    state.instability!.fatal_remaining=state.instability!.fatal_rate;
    state.instability!.crisis_remaining=1000;
    await pool.query('UPDATE civilization_generations SET state_snapshot=$1 WHERE epoch_id=$2 AND seat_id=$3 AND civ_gen=$4',
      [JSON.stringify({simulation:state,anchor_real_ms:0}),DEV_CONTEXT.epoch_id,DEV_CONTEXT.seat_id,DEV_CONTEXT.civ_gen]);
    let now=0, loseRestartResponse=true;
    const token='test-only-generation-restart-token-12345';
    const headers={authorization:`Bearer ${token}`};
    const options={repository:new PostgresSeatRepository(pool),devToken:token,now:()=>now};
    const {app}=createApp(options);
    const other=createApp(options).app;
    const restartUrl=`/api/seats/${DEV_CONTEXT.seat_id}/restart`;
    const restart=()=>other.inject({method:'POST',url:restartUrl,headers,payload:{civ_gen:1}});
    let body='';
    const transport:ClientTransport={async request(url,request){
      if(url==='/api/commands'&&request.body)body=request.body;
      const response=await app.inject({url,method:request.method,headers,
        ...(request.body ? {payload:JSON.parse(request.body)} : {})});
      const result=response.json();
      if(response.statusCode>=400)throw new RequestError(result.error.code,response.statusCode);
      if(url===restartUrl&&loseRestartResponse){loseRestartResponse=false;throw new RequestError('RESPONSE_LOST',503);}
      return result;
    }};
    const client=new GameSession(transport,()=> '019a8700-0000-7000-8000-00000000008a');
    const secondTab=new GameSession(transport,()=> '019a8700-0000-7000-8000-00000000008b');
    try {
      expect((await restart()).json().error.code).toBe('CIVILIZATION_NOT_EXTINCT');
      expect(await client.connect(token)).toBe(true);
      expect(await client.send({type:'allocate_evolution_point',dimension:'obs'})).toBe(true);
      const oldCommand=JSON.parse(body);
      await secondTab.connect(token);
      now=60_001;
      await Promise.all([client.refresh(),secondTab.refresh()]);
      const report=client.state.view?.['extinction.report'];
      expect(report).toMatchObject({extinct:true,cause:'ColdWar_SelfDestruct'});
      const [lost,duplicate]=await Promise.all([client.restartCivilization(),restart()]);
      expect(lost).toBe(false);
      expect(client.state).toMatchObject({busy:false,error:'RESPONSE_LOST',view:{civ_gen:1}});
      expect(duplicate.json()).toMatchObject({context:{civ_gen:2},previous_extinction:{civ_gen:1,report}});
      expect(await client.restartCivilization()).toBe(true);
      expect(client.state).toMatchObject({view:{civ_gen:2,t_sim_s:0,'self.telemetry':{progression_model:'local_engineering_v1',n_worlds:1,birth_k:expect.any(Number)}},previousExtinction:{civ_gen:1,report}});
      expect(client.state.view?.['self.telemetry'].k_value).toBe(client.state.view?.['self.telemetry'].birth_k);
      await secondTab.refresh();
      expect(secondTab.state.view).toEqual(client.state.view);
      expect(secondTab.state.previousExtinction).toEqual(client.state.previousExtinction);
      const generations=await pool.query('SELECT civ_gen,status FROM civilization_generations WHERE epoch_id=$1 AND seat_id=$2 ORDER BY civ_gen',
        [DEV_CONTEXT.epoch_id,DEV_CONTEXT.seat_id]);
      expect(generations.rows).toEqual([{civ_gen:1,status:'extinct'},{civ_gen:2,status:'active'}]);

      const storedRetry=await other.inject({method:'POST',url:'/api/commands',headers,payload:oldCommand});
      expect(storedRetry.json()).toMatchObject({accepted:true,command_id:oldCommand.command_id});
      const stale=await other.inject({method:'POST',url:'/api/commands',headers,payload:{...oldCommand,command_id:'019a8700-0000-7000-8000-00000000008c'}});
      expect(stale.json().error.code).toBe('CIVILIZATION_CHANGED');
      expect(client.disconnect()).toBe(true);
      expect(await client.connect(token)).toBe(true);
      expect(client.state.view?.civ_gen).toBe(2);
      expect(client.state.previousExtinction?.report).toEqual(report);
      expect(await client.send({type:'allocate_evolution_point',dimension:'world_up'})).toBe(true);
      expect(JSON.parse(body).civ_gen).toBe(2);
    }finally{
      await Promise.all([app.close(),other.close()]);
    }
  });
});
