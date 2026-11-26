<script setup lang="ts">
import { ref } from 'vue';
import { SURVEY_WEIGHT_TOTAL, surveyReleaseSchema, type SurveyRelease } from '@stars/contracts';

const endpoint = '/api/admin/gameplay/exploration';
const token = ref('');
const release = ref<SurveyRelease>();
const selected = ref(0);
const status = ref('');
const busy = ref(false);
const locales = ['zh-CN','en'] as const;
const regions = ['home','away'] as const;
const regionLabel = {home:'母星系', away:'外星系'};
const language = {'zh-CN':'中文', en:'英文'};
const emptyText = () => ({'zh-CN':'', en:''});
const emptyOutcome = () => ({id:'', name:emptyText(), description:emptyText(), ancient_ruin:false, home:0, away:0});
const percent = (weight: number) => weight / (SURVEY_WEIGHT_TOTAL / 100);
function chance(weight: number) {
  if (!weight) return '不会发现';
  return '平均约 ' + (SURVEY_WEIGHT_TOTAL / weight).toLocaleString('zh-CN',{maximumFractionDigits:1}) + ' 次调查出现一次';
}
function setWeight(event: Event, outcome: ReturnType<typeof emptyOutcome>, region: typeof regions[number]) {
  const value = (event.target as HTMLInputElement).valueAsNumber;
  outcome[region] = Number.isFinite(value)
    ? Math.min(SURVEY_WEIGHT_TOTAL, Math.max(0, Math.round(value * (SURVEY_WEIGHT_TOTAL / 100))))
    : 0;
}
function addSite() {
  if (!release.value) return;
  release.value.catalog.sites.push({id:'',name:emptyText(),outcomes:[{...emptyOutcome(),home:SURVEY_WEIGHT_TOTAL,away:SURVEY_WEIGHT_TOTAL}]});
  selected.value = release.value.catalog.sites.length - 1;
}
function removeSite() {
  release.value?.catalog.sites.splice(selected.value,1);
  selected.value = Math.max(0,selected.value-1);
}
async function request(publish = false) {
  if (busy.value) return;
  if (publish) {
    const valid = surveyReleaseSchema.safeParse(release.value);
    if (!valid.success) {
      const issue = valid.error.issues[0]!;
      status.value = issue.path.join(' / ') + ' · ' + issue.message;
      return;
    }
  }
  busy.value = true;
  status.value = '';
  try {
    const response = await fetch(endpoint,{
      method:publish ? 'PUT' : 'GET', credentials:'omit', cache:'no-store',
      headers:{Authorization:'Bearer ' + token.value, ...(publish ? {'Content-Type':'application/json'} : {})},
      ...(publish ? {body:JSON.stringify(release.value)} : {}),
    });
    if (!response.ok) throw new Error(response.status === 409 ? '已有更新版本。请备份当前修改后，重新载入已发布版本。'
      : response.status === 401 ? '无法验证管理令牌。' : '请求失败（HTTP ' + response.status + '）');
    release.value = surveyReleaseSchema.parse(await response.json());
    selected.value = Math.min(selected.value, release.value.catalog.sites.length-1);
    status.value = publish ? '已发布。新调查将使用此版本。' : '已载入发布版本。';
  } catch (error) { status.value = error instanceof Error ? error.message : '无法连接服务'; }
  finally { busy.value = false; }
}
function logout() {
  token.value=''; release.value=undefined; status.value=''; selected.value=0;
}
</script>

<template>
  <main>
    <header><div><p>光锥之外</p><h1>玩法管理</h1></div><button v-if="release" :disabled="busy" @click="logout">退出管理</button></header>
    <form v-if="!release" class="login" @submit.prevent="request()">
      <label>管理令牌<input type="password" v-model="token" required autocomplete="off"></label>
      <button :disabled="busy">进入后台</button>
    </form>
    <template v-else>
      <div class="bar"><h2>星系调查</h2><span>当前发布版本 v{{ release.revision }}</span></div>
      <p>每处地点仅调查一次。发布后，已生成的日志保留原文。</p>
      <form @submit.prevent="request(true)">
        <fieldset :disabled="busy" class="workspace">
          <nav aria-label="调查地点">
            <button v-for="(site,i) in release.catalog.sites" type="button" :key="i" :aria-pressed="selected===i" @click="selected=i">{{ site.name['zh-CN'] || '新地点' }}</button>
            <button type="button" @click="addSite">＋ 添加地点</button>
          </nav>
          <section v-for="(site,i) in release.catalog.sites" :key="i" v-show="selected===i">
            <div class="bar"><h3>调查地点</h3><button type="button" :disabled="release.catalog.sites.length===1" @click="removeSite">移出草稿</button></div>
            <label>地点标识<input v-model="site.id" placeholder="debris_belt"></label>
            <div class="pair"><label v-for="lang in locales" :key="lang">{{language[lang]}}名称<input v-model="site.name[lang]"></label></div>
            <article v-for="(outcome,j) in site.outcomes" :key="j">
              <div class="bar"><h3>{{outcome.name['zh-CN'] || '新发现'}}</h3><button type="button" :disabled="site.outcomes.length===1" @click="site.outcomes.splice(j,1)">移除发现</button></div>
              <label>发现标识<input v-model="outcome.id"></label>
              <label class="toggle"><input type="checkbox" v-model="outcome.ancient_ruin">远古文明遗迹（同一恒星系共用稀有度判定）</label>
              <div class="pair"><label v-for="lang in locales" :key="lang">{{language[lang]}}标题<input v-model="outcome.name[lang]"></label></div>
              <div class="pair"><label v-for="lang in locales" :key="lang">{{language[lang]}}日志<textarea v-model="outcome.description[lang]" rows="3"></textarea></label></div>
              <div class="pair"><label v-for="region in regions" :key="region">{{ regionLabel[region] }}概率（%）
                <input type="number" min="0" max="100" step="0.00001" :value="percent(outcome[region])" @input="setWeight($event,outcome,region)">
                <small>{{chance(outcome[region])}}</small></label></div>
            </article>
            <button type="button" @click="site.outcomes.push(emptyOutcome())">＋ 添加发现</button>
            <p>概率合计 <span v-for="region in regions" :key="region">{{ regionLabel[region] }} {{ percent(site.outcomes.reduce((n,o)=>n+o[region],0)) }}%　</span></p>
          </section>
        </fieldset>
        <footer><button type="submit" :disabled="busy">发布调查配置</button><button type="button" :disabled="busy" @click="request()">重新载入已发布版本</button></footer>
      </form>
    </template>
    <p role="status">{{status}}</p>
  </main>
</template>

<style>
*{box-sizing:border-box}body{margin:0;color:#dce7ed;background:#101820;font:15px/1.5 system-ui,sans-serif}main{max-width:1100px;margin:auto;padding:28px clamp(16px,4vw,50px)}header,.bar,footer{display:flex;align-items:center;justify-content:space-between;gap:12px}header{border-bottom:1px solid #405362;padding-bottom:16px}h1,h2,h3,p{margin:0}h2{margin-top:20px}p,small,label,span{color:#b2c6cf}label{display:grid;gap:4px;margin:9px 0}button,input,textarea{font:inherit;color:inherit;border:1px solid #516675;background:#14222d;border-radius:4px;padding:8px 12px}button{cursor:pointer}button:disabled{opacity:.5}button[aria-pressed=true],button[type=submit]{border-color:#81c7ca;color:#a2e1dc}input,textarea{width:100%;min-width:0}.workspace{border:0;padding:0;margin:24px 0;display:grid;grid-template-columns:180px minmax(0,1fr);gap:26px}.pair{display:grid;grid-template-columns:1fr 1fr;gap:12px}nav{display:flex;flex-direction:column;align-self:start;gap:8px}article{border-top:1px solid #405362;padding:18px 0}.toggle{display:flex;align-items:center;gap:8px}.toggle input{width:auto}.login{max-width:460px;margin:28px 0}footer{justify-content:flex-start;border-top:1px solid #405362;padding:16px 0}section>p{margin-top:10px}button:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid #81c7ca}@media(max-width:650px){.workspace,.pair{grid-template-columns:1fr}nav{flex-direction:row;flex-wrap:wrap}.pair{gap:0}}
</style>
