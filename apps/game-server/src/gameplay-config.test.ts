import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { createDatabasePool, migrate, seedDevelopment } from '@stars/database';
import { LAUNCH_SURVEY, type SurveyRelease } from '@stars/contracts';
import { createApp } from './app.js';
import { PostgresSeatRepository } from './repository.js';

it.skipIf(!process.env.TEST_DATABASE_URL)('publishes an admin edition atomically and runs it on a player seat across restarts',async () => {
  const url = new URL(process.env.TEST_DATABASE_URL!);
  const root = createDatabasePool(url.href);
  const schema = 'survey_test_' + randomUUID().replaceAll('-','');
  url.searchParams.set('options','-c search_path=' + schema);
  const pool = createDatabasePool(url.href);
  const playerToken = 'fixture-player';
  const adminToken = randomUUID();
  const options = {repository:new PostgresSeatRepository(pool),admin:{token:adminToken,db:pool},devToken:playerToken,now:()=>0};
  const app = createApp(options).app, restarted = createApp(options).app;
  const path = '/api/admin/gameplay/exploration';
  const player = {authorization:'Bearer ' + playerToken}, admin = {authorization:'Bearer ' + adminToken};
  const publish = (data: SurveyRelease) => app.inject({method:'PUT',url:path,headers:admin,payload:data});
  try {
    await root.query('CREATE SCHEMA ' + schema);
    await migrate(pool); await seedDevelopment(pool);
    expect((await app.inject({url:path})).statusCode).toBe(401);
    expect((await app.inject({method:'PUT',url:path,headers:player,payload:LAUNCH_SURVEY})).statusCode).toBe(401);
    const config:SurveyRelease = (await app.inject({url:path,headers:admin})).json();
    expect(config).toEqual(LAUNCH_SURVEY);
    const newSite = structuredClone(config.catalog.sites[0]!);
    newSite.id = 'lunar_cave';
    config.catalog.sites.push(newSite);
    newSite.outcomes[0]!.away++;
    expect((await publish(config)).statusCode).toBe(400);
    newSite.outcomes[0]!.away--;
    const writes = await Promise.all([publish(config),publish(config)]);
    expect(writes.map(r=>r.statusCode).sort()).toEqual([200,409]);
    const bootstrap = (await restarted.inject({url:'/api/dev/bootstrap',headers:player})).json();
    const exploration = bootstrap.view['self.exploration'];
    expect(exploration).toMatchObject({revision:1,sites:expect.arrayContaining([{id:newSite.id,name:newSite.name}])});
    expect(JSON.stringify(exploration)).not.toContain('outcomes');
    const action = {...bootstrap.context,command_id:'019a8700-0000-7000-8000-000000000099',
      base_view_version:bootstrap.view.view_version,principal:bootstrap.principal,
      action:{type:'analyze_survey',node_id:'A',site:newSite.id,survey_revision:1}};
    const send = () => restarted.inject({method:'POST',url:'/api/commands',headers:player,payload:action});
    expect((await send()).statusCode).toBe(200);
    config.revision=1; config.catalog.sites.pop();
    expect((await publish(config)).statusCode).toBe(200);
    expect((await send()).statusCode).toBe(200);
    const current = (await app.inject({url:'/api/dev/bootstrap',headers:player})).json().view['self.exploration'];
    expect(current.journal).toHaveLength(1);
    expect(current.journal[0]).toMatchObject({site:newSite.id,edition:{revision:1,site_name:newSite.name}});
    expect(current.sites.some((s:{id:string})=>s.id===newSite.id)).toBe(false);
  } finally {
    await Promise.all([app.close(),restarted.close()]); await pool.end();
    await root.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); await root.end();
  }
});
