/* Start the local server; run with node qa/planner-browser.cjs [--live|--pages].
   Set PLAYWRIGHT_MODULE / CHROMIUM_BIN if Playwright or Chromium is custom-installed. */
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.QINGCHUANG_URL || 'http://127.0.0.1:19893/';
const live = process.argv.includes('--live'), pages = process.argv.includes('--pages');
const output = process.env.QINGCHUANG_SCREENSHOTS;
const plus = (day,n) => new Date(Date.parse(day+'T00:00:00Z')+86400000*n).toISOString().slice(0,10);
const tokyo = {id:'1850147',name:'东京',region:'东京都',country:'日本',latitude:35.6895,longitude:139.6917,timezone:'Asia/Tokyo'};
function payload(p, scenario) {
  const start=p.get('start'), end=p.get('end')??plus(start,15), timezone=p.get('timezone');
  const latitude=Number(p.get('latitude')),longitude=Number(p.get('longitude')),data=[];
  if(p.get('kind')==='daily') {
    for(let date=start,i=0;date<=end;date=plus(date,1),i++) {
      const rainy=scenario?.forceRain || !scenario?.cloudy && i%6===2;
      data.push({date,n:3,nOrg:3,lo:16+i%4,hi:24+i%4,modal:rainy?'雨':scenario?.cloudy?'多云':'晴',rainy,loose:!rainy,ok:!rainy,
        trend:!rainy,score:rainy?32:95-i,popMax:rainy?80:12+i*2,conf:3,lead:i,mmMed:rainy?9:0,wind:9,cloud:rainy?90:15});
      if (i >= scenario?.thinFrom) Object.assign(data.at(-1), {
        n:1, nOrg:1, thin:true, modal:'晴', rainy:false, loose:false, ok:false, trend:true, conf:0, mmMed:0, popMax:0
      });
    }
  } else {
    for(let t=Date.parse(start+'T00:00:00Z')-14*3600000;t<=Date.parse(end+'T00:00:00Z')+48*3600000;t+=3600000) {
      const h=new Date(t).getUTCHours()%6;
      data.push([t,[0,18+h,17+h,0,8,15,9],[0,19+h,18+h,0,11,15,9],[0,20+h,19+h,0,14,15,9]]);
    }
  }
  return {start,end,timezone,latitude,longitude,scope:latitude===23.129?'guangzhou-districts':'city',
    updatedAt:new Date().toISOString(),models:['ecmwf_ifs025','ukmo_seamless','gfs_seamless'],data};
}
async function setup(browser,width,height,fresh) {
  const p=await browser.newPage({viewport:{width,height},locale:'zh-CN'});
  p.setDefaultTimeout(11000);
  if(!fresh) await p.addInitScript(()=>{
    const k='qingchuang.preferences.v1';
    if(!localStorage.getItem(k)) localStorage.setItem(k,JSON.stringify({weatherGoal:'sunny'}));
  });
  const state={requests:[],errors:[],fail:'',wrong:false};
  p.on('pageerror',e=>state.errors.push(e.message));
  if(!live) {
    await p.route('**/api/geocoding?*',r=>r.fulfill({json:{cities:new URL(r.request().url()).searchParams.get('q')==='东京'?[tokyo]:[]}}));
    await p.route('**/api/forecast?*',r=>{
      const req=new URL(r.request().url()).searchParams;
      state.requests.push(req);
      if(req.get('kind')===state.fail)return r.fulfill({status:503,json:{error:'天气服务暂不可用'}});
      const data=payload(req,state); if(state.wrong)data.timezone='UTC';
      return r.fulfill({json:data});
    });
  }
  return [p,state];
}
const waitText=(p,s,t)=>p.waitForFunction(([s,t])=>document.querySelector(s)?.textContent.includes(t),[s,t]);
const days=p=>p.locator('#resultDays button');
const tabs=p=>p.locator('#windowSwitch button');
const open=p=>p.locator('.planner-trip-editor>summary').click();
const apply=p=>p.locator('#queryWeather').click();
const noOverflow=async p=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
async function ready(p) {
  try{await days(p).first().waitFor({timeout:35000});}
  catch {throw Error(await p.locator('#status').innerText());}
}
async function shot(p,name){if(output)await p.screenshot({path:path.join(output,name+'.png'),animations:'disabled'});}
async function launch(){
  const bin=process.env.CHROMIUM_BIN;
  const args=process.env.CHROMIUM_ARGS ? JSON.parse(process.env.CHROMIUM_ARGS) : [];
  return chromium.launch({executablePath:bin,args});
}
async function run(width,height,check,fresh=false){
  const browser=await launch();
  try{const [p,s]=await setup(browser,width,height,fresh);await check(p,s);assert.deepEqual(s.errors,[]);}
  finally{await browser.close();}
}
(async()=>{
    for(const [w,h] of [[1440,930],[390,844],[320,740]]) await run(w,h,async(p,s)=>{
      await p.goto(base); await ready(p); await noOverflow(p);
      assert.ok(await days(p).count() >= 14);
      assert.equal(await p.locator('#resultDays button[data-window]:not([data-window=""])').count(),4);
      assert.ok(await p.locator('#destinationPhoto').isVisible());
      assert.ok(await p.locator('#destinationPhoto path').count() > 0, '广州天际线已渲染');
      if(live) assert.match(await p.locator('#status').innerText(),/获取的预报/);
      await shot(p,(live?'live-':'fixture-')+w);
      if(!live||await tabs(p).count()>1){
        const range=p.locator('#windowSwitch button[aria-pressed=true]');
        const initial=await range.innerText(), start=await p.locator('#startDate').inputValue();
        const requests=s.requests.length;
        await tabs(p).nth(1).click();
        assert.notEqual(await range.innerText(),initial);
        assert.equal(await p.locator('#startDate').inputValue(),start);
        assert.equal(s.requests.length,requests);
        await tabs(p).nth(1).press('Home');
        assert.equal(await range.innerText(),initial);
      }
      await days(p).first().press('ArrowRight');
      assert.equal(await days(p).nth(1).getAttribute('aria-current'),'date');
      await p.locator('#hourDetails tbody tr').first().waitFor({timeout:35000});
      assert.equal(await p.locator('#hourDetails thead th').count(),8);
      assert.ok(await p.locator('#hourDetails tbody tr').count()>=23);
      await noOverflow(p);
      await days(p).nth(1).click();
      assert.equal(await p.locator('#hourDetails').isVisible(),false);
      await p.locator('.planner-packing>summary').click();
      assert.match(await p.locator('#packingAdvice').innerText(),/洗衣机|预报/);
      assert.equal(await p.getByText('查看数据依据', {exact:true}).count(),0);
      assert.ok(await p.locator('.planner-source a[href="https://open-meteo.com/"]').isVisible());
      await p.locator('#resultDays svg.planner-rain-flow').waitFor();
      assert.equal(await p.locator('a[href="./guangzhou.html"]').count(),0);
      console.log('✓',live?'真实接口':'固定数据',w,h,'日期对比、逐小时、衣物、趋势、尺寸');
      if(live&&w===390){
        await open(p);
        await p.locator('#minTemp').fill('-60');await p.locator('#maxTemp').fill('60');await apply(p);
        await waitText(p,'#temperatureHeader','60');
        await open(p);await p.locator('#cityShortcuts').getByRole('button',{name:'北京',exact:true}).click();
        await p.waitForFunction(()=>document.querySelector('#plannerResult:not([hidden])')?.dataset.city==='1816670',{},{timeout:35000});
        assert.match(await p.locator('#localCity').innerText(),/北京/);
        assert.equal(await p.locator('#destinationPhoto').isVisible(),false);
        console.log('✓ 真实气温筛选及跨城');
      }
    });
    if(!live){
      await run(390,844,async(p,s)=>{
        await p.goto(base);await ready(p);await open(p);
        await p.locator('#cityInput').fill('东京');await p.locator('#cityResults button').first().waitFor();
        await p.locator('#cityInput').press('ArrowDown');await p.keyboard.press('Enter');
        await waitText(p,'#localCity','东京');await ready(p);
        assert.ok(s.requests.some(r=>r.get('timezone')==='Asia/Tokyo'));
        assert.equal(await p.locator('#destinationPhoto').isVisible(),false);
        await p.locator('.planner-advanced summary').click();
        await p.locator('#weekend').selectOption('any');await p.locator('#tripDays').selectOption('7');
        await p.locator('#tripPeriod').selectOption('custom');
        await p.locator('#startTime').fill('22:00');await p.locator('#endTime').fill('03:00');await apply(p);
        await ready(p);assert.equal(await p.locator('#resultDays button[data-window]:not([data-window=""])').count(),7);await noOverflow(p);
        await p.locator('#resultDays button[data-window-edge=start]').click();await p.locator('#hourDetails table').waitFor();
        assert.match(await p.locator('#hourDetails table').innerText(),/次日 02:00/);
        assert.equal(await p.locator('#hourDetails tbody tr').count(),5);
        await days(p).last().scrollIntoViewIfNeeded();
        assert.ok(await p.locator('.planner-days-scroll').evaluate(n=>n.scrollLeft>0));
        await p.reload();await ready(p);await open(p);
        assert.equal(await p.locator('#cityInput').inputValue(),'东京');
        assert.equal(await p.locator('#weekend').inputValue(),'any');
        assert.equal(await p.locator('#startTime').inputValue(),'22:00');
        await p.locator('#cityInput').press('Escape');
        assert.equal(await p.locator('.planner-trip-editor').getAttribute('open'),null);
        console.log('✓ 城市键盘搜索、时区、周末、跨夜、七天窄屏滚动、偏好保留');
      });
      await run(390,844,async(p)=>{
        await p.goto(base);await ready(p);await open(p);
        await p.locator('#minTemp').fill('28');await p.locator('#maxTemp').fill('22');await apply(p);
        await waitText(p,'#formFeedback','最低气温不能高于最高');
        await p.locator('#minTemp').fill('');await p.locator('#maxTemp').fill('0');await apply(p);
        await waitText(p,'#formFeedback','符合气温条件');assert.equal(await p.locator('#plannerResult').isVisible(),true);
        assert.equal(await days(p).count(),16);
        assert.equal(await p.locator('#weatherWindowLabel').isVisible(),false);
        await p.getByText('自己选日期',{exact:true}).click();
        const start=p.locator('#startDate'),lo=await start.getAttribute('min');
        await start.fill(plus(lo,2));await apply(p);await p.locator('.planner-temp-status[data-match=no]').waitFor();
        assert.equal(await start.inputValue(),plus(lo,2));
        await open(p);
        await p.locator('#clearTemp').click();await ready(p);
        assert.equal(await p.locator('#maxTemp').inputValue(),'');
        assert.equal(await p.locator('.planner-temp-status').count(),0);
        await start.fill(plus(lo,-1));await apply(p);
        await waitText(p,'#formFeedback','所选日期超出预报范围');
        console.log('✓ 气温倒置、单边0℃无结果、手选不改期、过去日期拒绝');
      });
      await run(900,800,async(p,s)=>{
        s.fail='daily';await p.goto(base);await waitText(p,'#formFeedback','天气服务暂不可用');
        s.fail='';s.wrong=true;await open(p);await apply(p);await waitText(p,'#formFeedback','预报与本次查询条件不一致');
        s.wrong=false;await apply(p);await ready(p);
        s.fail='hourly';await days(p).first().click();await waitText(p,'#hourDetails','天气服务暂不可用');
        s.fail='';await p.locator('#hourDetails').getByRole('button',{name:'重试'}).click();await p.locator('#hourDetails table').waitFor();
        const before = s.requests.length;
        s.fail='daily';await p.locator('#refreshForecast').click();await waitText(p,'#status','旧预报');await ready(p);
        assert.ok(s.requests.length > before, '手动刷新真的重新请求接口');
        await p.evaluate(()=>{const k='qingchuang.forecasts.v1',c=JSON.parse(sessionStorage.getItem(k));c.forEach(r=>r[1].saved=0);sessionStorage.setItem(k,JSON.stringify(c));});
        s.fail='daily';await p.reload();await ready(p);await waitText(p,'#status','旧预报');
        console.log('✓ 503恢复、拒绝错配、逐小时重试、手动刷新失败保留并标记旧预报');
      });
      await run(390,844,async(p)=>{
        await p.goto(base);await ready(p); await tabs(p).nth(1).click();
        assert.ok(await p.locator('#weatherWindowLabel').evaluate(n=>n.getAnimations().length));
        await p.emulateMedia({reducedMotion:'reduce'}); await tabs(p).first().click();
        assert.equal(await p.locator('#weatherWindowLabel').evaluate(n=>n.getAnimations().length),0);
        assert.equal(await p.locator('.planner-day-cursor').evaluate(n=>getComputedStyle(n).transitionDuration),'0s');
        await tabs(p).nth(1).click();
        await p.getByRole('button',{name:'使用图上这段日期'}).click();
        await ready(p);assert.ok(await p.locator('input[name=mode][value=manual]').isChecked());
        console.log('✓ 日期动效、减少动态效果、对比转为手动');
      });
      await run(390,844,async (p,s)=>{
        s.cloudy=true;await p.goto(base);await ready(p);
        const verdict=await p.locator('#bestWindow').innerText();
        assert.match(verdict,/(没有|未找到|暂未|未见|无|等不到).{0,20}(晴天|晴窗|放晴|连晴)/s);
        await p.locator('button[data-edit=minTemp]').click();
        assert.equal(await p.evaluate(()=>document.activeElement?.id),'minTemp');
        assert.ok(await p.locator('#minTemp').isVisible());
        console.log('✓ 全多云不标成连续晴天，手机快捷气温筛选可用');
      });
      await run(390,844,async(p,s)=>{
        // A distant comparison ranks above a near-term rainy trip, but does not explain the verdict.
        s.thinFrom=4;await p.goto(base);await ready(p);await open(p);
        await p.locator('.planner-advanced summary').click();
        await p.locator('#weekend').selectOption('any');await apply(p);await ready(p);
        await waitText(p,'.planner-result-summary','有降雨风险');
        const summary=await p.locator('.planner-result-summary').innerText();
        assert.match(summary,/仅 .* 可判断，.*预报可查至/s);
        assert.match(await p.locator('.planner-result-details p').textContent(),/有明显降雨风险/);
        await noOverflow(p);
        s.thinFrom=0;await p.locator('#refreshForecast').click();
        await waitText(p,'#bestWindow','暂不能确认连晴');
        assert.match(await p.locator('.planner-result-summary').innerText(),/机构不足/);
        assert.match(await p.locator('#comparisonNote').innerText(),/仅 1 家机构/);
        assert.equal(await p.locator('.planner-hero').getAttribute('data-sunny'),'false');
        console.log('✓ 可判断范围独立于预报可查范围，单机构远期不误判为连晴');
      });
      await run(390,844,async(p,s)=>{
        s.cloudy=true;await p.goto(base);await ready(p);
        assert.equal(await p.getByRole('button',{name:'只要不下雨'}).getAttribute('aria-pressed'),'true');
        await waitText(p,'#bestWindow','预计 4 天无雨');
        assert.match(await days(p).first().innerText(),/多云/);
        await p.getByRole('button',{name:'只找晴天'}).click();
        await waitText(p,'#bestWindow','暂未见 4 天连晴');
        await p.reload();await ready(p);
        assert.equal(await p.getByRole('button',{name:'只找晴天'}).getAttribute('aria-pressed'),'true');
        await p.getByRole('button',{name:'只要不下雨'}).click();
        await waitText(p,'#bestWindow','预计 4 天无雨');
        s.thinFrom=0;await p.locator('#refreshForecast').click();
        await waitText(p,'#bestWindow','可能无雨，先作备选');
        s.thinFrom=undefined;s.forceRain=true;await p.locator('#refreshForecast').click();
        await waitText(p,'#bestWindow','暂未见 4 天无雨');
        await noOverflow(p);
        console.log('✓ 默认无雨模式、云天放行、切换与偏好保留；远期仅供参考，雨天不推荐');
      },true);
      if(pages){
        await run(1024,768,async p=>{
          const response=await p.goto(new URL('guangzhou.html',base).href);
          assert.equal(response.status(),404);
        });
        console.log('✓ Pages 子目录与已退役广州旧页 404');
      }
    }
})().catch(e=>{console.error(e);process.exitCode=1;});
