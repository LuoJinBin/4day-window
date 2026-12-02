// Shared forecast definitions for both the planner and the original Guangzhou page.
const MDL = {'ecmwf_ifs025':'ECMWF','ecmwf_aifs025_single':'ECMWF-AI','ukmo_seamless':'UKMO','cma_grapes_global':'CMA','icon_seamless':'ICON','meteofrance_seamless':'Météo-FR'};
const W_MDL = {'ecmwf_ifs025':0.18,'ecmwf_aifs025_single':0.18,'cma_grapes_global':0.16,'ukmo_seamless':0.16,'icon_seamless':0.14,'meteofrance_seamless':0.18};
const ORG = {'ecmwf_ifs025':'ECMWF','ecmwf_aifs025_single':'ECMWF','ukmo_seamless':'UKMO','cma_grapes_global':'CMA','icon_seamless':'ICON','meteofrance_seamless':'MF'};
const ORG_NAME = {'ECMWF':'欧洲中心','UKMO':'英国气象局','CMA':'中国气象局','ICON':'德国 DWD','MF':'法国气象局'};
const MODEL_TOTAL = 6, ORG_TOTAL = 5;
const CONF_TXT = ['仅趋势','低','中','高'];
const LEAD_TXT = function(lead){ return lead<=3? '短期（1–3 天）' : lead<=7? '中期（4–7 天）' : lead<=10? '趋势参考（8–10 天）' : '低置信趋势（11–15 天）'; };
const CODE = (c)=> c===0||c===1?['晴','晴']: c===2?['多云','多云']: c===3||c===45||c===48?['阴','阴']
  : c<=57?['小雨','雨']: c<=67?['中雨','雨']: c<=77?['小雨','雨']: c<=82?['阵雨','雨']
  : c<=86?['阵雨','雨']: ['雷阵雨','雨'];

const RUB = {
  cond: {'晴':100,'多云转晴':95,'多云~晴':95,'晴~多云':95,'晴转多云':95,'阴转晴':90,'多云':88,'阴转多云':85,
         '多云转阴':70,'阴':30,'小雨':25,'小雨转多云':45,'多云转小雨':30,'小雨~阴':30,'小雨转阴':30,'阴~小雨':30,
         '阵雨':35,'雨':22,'中雨':12,'中雨~小雨':14,'小雨转中雨':16,'多云~中雨':22,'大雨':6,'阴转雨':18},
  cat: {'晴':'晴','多云转晴':'晴','多云~晴':'晴','晴~多云':'晴','晴转多云':'晴','阴转晴':'晴','多云':'多云',
        '多云转阴':'阴','阴转多云':'多云','阴':'阴','雨':'雨','小雨':'雨','小雨转多云':'雨','多云转小雨':'雨',
        '小雨~阴':'雨','小雨转阴':'雨','阴~小雨':'雨','中雨':'雨','小雨转中雨':'雨','中雨~小雨':'雨',
        '阵雨':'雨','多云~中雨':'雨','大雨':'雨','阴转雨':'雨'}
};
const NEED = {
  '晴':{s:'sun', c:'s'},
  '多云':{s:'cloud', c:'c'},
  '阴':{s:'over', c:'o'},
  '雨':{s:'rain', c:'r'}
};
const WD = ['周日','周一','周二','周三','周四','周五','周六'];
const APP_TIME_ZONE='Asia/Shanghai';
function chinaParts(value=new Date()){
  const d=value instanceof Date? value : new Date(value);
  if(!Number.isFinite(d.getTime())) throw new Error('无效日期');
  const out={};
  new Intl.DateTimeFormat('en-CA',{
    timeZone:APP_TIME_ZONE,year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',hourCycle:'h23'
  }).formatToParts(d).forEach(p=>{ if(p.type!=='literal') out[p.type]=p.value; });
  return out;
}
function chinaIso(value=new Date()){
  const p=chinaParts(value);
  return p.year+'-'+p.month+'-'+p.day;
}
function chinaHour(value=new Date()){ return Number(chinaParts(value).hour); }
function chinaStamp(value){
  const p=chinaParts(value);
  return Number(p.month)+'-'+p.day+' '+p.hour+':'+p.minute;
}

function median(a){const b=a.slice().sort((x,y)=>x-y);const n=b.length;return n%2?b[(n-1)/2]:(b[n/2-1]+b[n/2])/2}
function dayScore(cs,hi,lo,popMax){
  const comp = 0.65*cs + 0.35*(100 - popMax*0.9);
  const heat = Math.max(0,hi-28)*2, cold = Math.max(0,15-lo)*1.5, swing = (hi-lo)>11?3:0;
  return Math.max(0, Math.min(100, Math.round(comp - heat - cold - swing)));
}
function inferPop(mm){
  if(mm==null) return null;
  if(mm<=0) return 0; if(mm<=1) return 15; if(mm<=3) return 35; if(mm<=8) return 55; return 75;
}
function metrics(recs, wMap, lead){
  const use = recs.filter(r=>!r.out && r.hi!=null);
  const groups={};
  use.forEach(r=>{ const o=ORG[r.p]||r.p; (groups[o]=groups[o]||[]).push(r); });
  // 同一家机构的多个模式先合成一票，ECMWF 与 ECMWF-AI 不算两个独立机构
  const orgs=Object.keys(groups).map(function(org){
    const rs=groups[org];
    const modelWeights=rs.map(r=>W_MDL[r.p]||0.1);
    // 同一机构的多个模式只算一票；机构权重取模式权重均值，不能因模式数量多而加权。
    const w=modelWeights.reduce((s,v)=>s+v,0)/modelWeights.length;
    const cw={};
    rs.forEach((r,i)=>{ const c=RUB.cat[r.cond]; cw[c]=(cw[c]||0)+modelWeights[i]; });
    const modelWeightTotal=modelWeights.reduce((s,v)=>s+v,0);
    let cat='多云', bestShare=0;
    Object.keys(cw).forEach(c=>{
      const share=cw[c]/modelWeightTotal;
      if(share>bestShare){bestShare=share;cat=c;}
    });
    // 机构内部模式各执一词时，不用数组顺序强行判晴或判雨。
    if(bestShare<=0.5) cat='多云';
    const avg=function(k){ const v=rs.map(r=>r[k]).filter(x=>x!=null); return v.length? v.reduce((a,b)=>a+b,0)/v.length : null; };
    return {org:org, w:w, cat:cat, mm:avg('mm'), pop:avg('pop'), hi:avg('hi'), lo:avg('lo'),
            wind:avg('wind'), n:rs.length, models:rs.map(r=>r.name)};
  });
  const wTotal=orgs.reduce((s,o)=>s+o.w,0);
  const avgO=function(k){ let sw=0,sv=0; orgs.forEach(o=>{ if(o[k]!=null){ sw+=o.w; sv+=o.w*o[k]; } }); return sw>0? sv/sw : null; };
  const hi=avgO('hi'), lo=avgO('lo'), wind=avgO('wind');
  const cs = wTotal>0? orgs.reduce((s,o)=> s+o.w*(RUB.cond[o.cat]||50),0)/wTotal : 0;
  const pops = orgs.map(o=>o.pop).filter(x=>x!=null);
  const mms  = orgs.map(o=>o.mm).filter(x=>x!=null);
  const popMed = pops.length? median(pops) : null;
  const popMax = pops.length? Math.max.apply(null,pops) : null;
  const mmMed  = mms.length? median(mms) : null;
  const catW={}; orgs.forEach(o=>{ catW[o.cat]=(catW[o.cat]||0)+o.w; });
  let modal='晴', best=-1;
  Object.keys(catW).forEach(c=>{ if(catW[c]>best){best=catW[c];modal=c;} });
  const rainShare = wTotal>0? (catW['雨']||0)/wTotal : 0;
  const forecastRainSignal = orgs.some(o=> o.cat==='雨' && ((o.mm!=null && o.mm>=1.0) || (o.pop!=null && o.pop>=60)));
  const heavyShare = wTotal>0? orgs.filter(o=> o.cat==='雨' && ((o.mm!=null && o.mm>=3.5) || (o.pop!=null && o.pop>=80)))
      .reduce((s,o)=>s+o.w,0)/wTotal : 0;
  const heavy = heavyShare>=0.5;
  // 降雨判定门槛保持不变：加权多数且有降雨信号，或达到明显降雨门槛。
  const rainy = (rainShare>=0.5 && forecastRainSignal) || heavy;
  const rainDisagreement = (catW['雨']||0)>0 && !rainy;
  const overcastOrgs = orgs.filter(o=>o.cat==='阴').length;
  const overcastShare = wTotal>0? (catW['阴']||0)/wTotal : 0;
  // 少数模式报雨但未达到整体降雨门槛时，不把主天气显示成“雨”；风险仍单独保留。
  if(modal==='雨' && !rainy) modal = overcastShare>=0.5 ? '阴' : '多云';
  const overcast = modal==='阴';
  const overcastMinority = !overcast && overcastShare>=0.3;
  const mist = orgs.some(o=>o.cat==='雨') && !forecastRainSignal;
  const rainLevel = rainy? '明显' : (mist? '零星' : '无');
  const nOrg=orgs.length, nModel=use.length;
  const thin = nOrg<2;
  const hiVals=use.map(r=>r.hi).filter(x=>x!=null);
  const hiSpread = hiVals.length>1? Math.max.apply(null,hiVals)-Math.min.apply(null,hiVals) : 0;
  const topShare = wTotal>0? Math.max.apply(null,Object.keys(catW).map(k=>catW[k]))/wTotal : 0;
  const diverge = topShare<0.6 || hiSpread>4 || overcastMinority;
  let conf = lead<=3?3 : lead<=7?2 : lead<=10?1 : 0;
  if(nOrg<=2) conf=Math.min(conf,1);
  if(nOrg<2) conf=0;
  if(diverge) conf=Math.max(0,conf-1);
  const ok = !thin && !overcast && !rainy && conf>=2 && lead<=7;
  const loose = !thin && !rainy && conf>=2 && lead<=7;
  const trend = !thin && !overcast && !rainy;
  const outReason = thin? (nModel===0? '数据不足':'仅一家') : rainy? '雨' : overcast? '阴' : (lead>7||conf<2)? '远期' : '';
  const agree = use.filter(r=>RUB.cat[r.cond]===modal).length;
  const why = LEAD_TXT(lead)+'；'+nOrg+' 家独立机构、'+nModel+' 个模式有数'
    +(overcastMinority? '；'+overcastOrgs+' 家机构报阴，未达加权多数门槛'
      : diverge? '；各家分歧较大（最高温差 '+hiSpread.toFixed(1)+'℃）' : '；各家分歧不大');
  return {hi:hi,lo:lo,wind:wind,condScore:cs,popMed:popMed,popMax:popMax,mmMed:mmMed,
          score:dayScore(cs,hi==null?22:hi,lo==null?15:lo,popMax==null?20:popMax),
          modal:modal,n:nModel,nOrg:nOrg,agree:agree,rainDisagreement:rainDisagreement,overcast:overcast,overcastOrgs:overcastOrgs,
          overcastShare:overcastShare,overcastMinority:overcastMinority,rainy:rainy,mist:mist,
          rainLevel:rainLevel,ok:ok,loose:loose,trend:trend,outReason:outReason,
          conf:conf,confText:CONF_TXT[conf],confWhy:why,diverge:diverge,hiSpread:hiSpread,
          lead:lead,orgs:orgs,thin:thin};
}

// Open-Meteo daily weather_code is the most severe condition of the day,
// not the representative daytime sky. Derive the 07:00–17:00 category from hourly codes.
function weatherGroup(code){
  if(code===0 || code===1) return 'clear';
  if(code===2) return 'cloudy';
  if(code===3 || code===45 || code===48) return 'overcast';
  return 'precipitation';
}
function applyDaylightWeatherCodes(daily,hourly,cutoff){
  if(!daily || !Array.isArray(daily.time) || !hourly || !Array.isArray(hourly.time)) return 0;
  const indicesByDate={};
  hourly.time.forEach(function(stamp,index){
    if(typeof stamp!=='string') return;
    const match=/^(\d{4}-\d{2}-\d{2})T(\d{2}):/.exec(stamp);
    if(!match || (cutoff && match[1]>=cutoff)) return;
    const hour=Number(match[2]);
    if(hour<7 || hour>17) return;
    (indicesByDate[match[1]]||(indicesByDate[match[1]]=[])).push(index);
  });
  let applied=0;
  Object.keys(MDL).forEach(function(model){
    const key='weather_code_'+model, hourlyCodes=hourly[key], dailyCodes=daily[key];
    if(!Array.isArray(hourlyCodes) || !Array.isArray(dailyCodes)) return;
    daily.time.forEach(function(date,dayIndex){
      const original=dailyCodes[dayIndex];
      // Keep a daily precipitation code; rain risk is assessed separately as well.
      if(original==null || weatherGroup(original)==='precipitation') return;
      const indices=indicesByDate[date]||[];
      const counts={clear:0,cloudy:0,overcast:0};
      let valid=0;
      indices.forEach(function(hourIndex){
        const code=hourlyCodes[hourIndex];
        if(code==null) return;
        const group=weatherGroup(code);
        if(group==='precipitation') return;
        counts[group]+=1; valid+=1;
      });
      // Require six usable daylight hours; otherwise retain the original daily code.
      if(valid<6) return;
      const overcastShare=counts.overcast/valid, clearShare=counts.clear/valid;
      dailyCodes[dayIndex]=overcastShare>=0.6?3:clearShare>=0.6?0:2;
      applied+=1;
    });
  });
  return applied;
}
function compareWindowPreference(a,b,badKey='bad',tolerance=5){
  const ba=Number.isFinite(a[badKey])?a[badKey]:0;
  const bb=Number.isFinite(b[badKey])?b[badKey]:0;
  if(ba!==bb) return ba-bb;
  const sa=Number.isFinite(a.score)?a.score:-Infinity;
  const sb=Number.isFinite(b.score)?b.score:-Infinity;
  if(Math.abs(sa-sb)<=tolerance && a.wk!==b.wk) return a.wk-b.wk;
  if(sa!==sb) return sb-sa;
  if(a.wk!==b.wk) return a.wk-b.wk;
  return a.start===b.start?0:(a.start<b.start?-1:1);
}
function buildWindows(days){
  const out=[];
  for(let i=0;i+3<days.length;i++){
    const g=days.slice(i,i+4);
    const avg=g.reduce((s,d)=>s+d.score,0)/4;
    const mn=Math.min.apply(null,g.map(d=>d.score));
    const bad=g.filter(d=>!d.ok).length;
    const looseBad=g.filter(d=>!d.loose).length;
    const trendBad=g.filter(d=>!d.trend).length;
    const wk=g.filter(d=> d.wd==='周六'||d.wd==='周日').length;
    out.push({start:g[0].date,end:g[3].date,span:g[0].date+'—'+g[3].date,avg:avg,min:mn,
              bad:bad,valid:bad===0,days:g.slice(),
              looseBad:looseBad,looseValid:looseBad===0,
              trendBad:trendBad,trendValid:trendBad===0,
              conf:Math.min.apply(null,g.map(d=>d.conf)),
              far:g.some(d=>d.lead>7),wk:wk,
              reasons:g.map(d=>d.ok?'':d.outReason)});
  }
  out.forEach(w=>{w.score = 0.55*w.avg + 0.45*w.min - 1.5*w.bad});
  out.sort((a,b)=>compareWindowPreference(a,b,'bad',5));
  return out;
}
function leadOf(dateStr, now=new Date()){
  const today=chinaParts(now), y=Number(today.year);
  const base=Date.UTC(y,Number(today.month)-1,Number(today.day));
  const full=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr));
  if(full){
    const year=Number(full[1]), month=Number(full[2]), day=Number(full[3]);
    if(month<1||month>12||day<1||day>31) return NaN;
    const target=Date.UTC(year,month-1,day), check=new Date(target);
    if(check.getUTCFullYear()!==year||check.getUTCMonth()!==month-1||check.getUTCDate()!==day) return NaN;
    return Math.round((target-base)/86400000);
  }
  const short=/^(\d{1,2})-(\d{1,2})$/.exec(String(dateStr));
  if(!short) return NaN;
  const month=Number(short[1]), day=Number(short[2]);
  if(month<1||month>12||day<1||day>31) return NaN;
  const candidates=[y-1,y,y+1].map(year=>Date.UTC(year,month-1,day))
    .filter(target=>{
      const check=new Date(target);
      return check.getUTCMonth()===month-1&&check.getUTCDate()===day;
    });
  if(!candidates.length) return NaN;
  candidates.sort((a,b)=>Math.abs(a-base)-Math.abs(b-base)||b-a);
  return Math.round((candidates[0]-base)/86400000);
}
function applyDayProgress(day, progress, options={}){
  const out=Object.assign({},day);
  const mm=progress && progress.mm!=null? Number(progress.mm) : NaN;
  // Forecast API past_days is archived model output, not station observations.
  // Attach it only as context for today's elapsed hours; never overwrite the all-day forecast.
  if(!Number.isFinite(mm) || options.isToday!==true) return out;
  const hour=Number.isInteger(options.hour)? String(options.hour).padStart(2,'0') : '当前';
  out.progressEstimateMm=Math.max(0,mm);
  out.progressNote='截至 '+hour+':00，归档预报回算前序雨量 '+out.progressEstimateMm.toFixed(1)+'mm（非实测）；全天仍按剩余时段预报判断';
  return out;
}

function completedHourlyRainEstimate(daily,hourly,now=new Date()){
  if(!daily || !Array.isArray(daily.time)
    || !hourly || !Array.isArray(hourly.time) || !Array.isArray(hourly.precipitation)) return null;
  const today=chinaIso(now), parts=chinaParts(now), cut=today+'T'+parts.hour+':00';
  let total=0, count=0;
  for(let i=0;i<hourly.time.length;i++){
    const t=hourly.time[i], v=hourly.precipitation[i];
    if(typeof t!=='string' || v==null || !Number.isFinite(Number(v))
      || t<today+'T06:00' || t>=cut) continue;
    total+=Number(v); count++;
  }
  if(!count) return null;
  const mm=Math.round(total*10)/10;
  daily.__completedHoursRainMm=mm;
  daily.__completedHoursCount=count;
  daily.__completedHoursRainDate=today;
  daily.__completedHoursRainHour=Number(parts.hour);
  return {mm,hours:count};
}

function packDays(raw){
  return raw.map(d=>{
    const lead=d.lead!=null? d.lead : leadOf(d.date);
    const m=metrics(d.recs, d.wMap||W_SCORE, lead);
    return Object.assign({date:d.date, wd:d.wd}, m, {recs:d.recs});
  });
}

function recommendPacking(days){
  if(!Array.isArray(days) || days.length!==4){
    return {available:false, missingDates:[], reason:'需要完整的四天行程预报，暂不生成衣物数量。'};
  }
  const missingDates=days.filter(d=>!d || !(d.n>0) ||
    !Number.isFinite(d.hi) || !Number.isFinite(d.lo)).map(d=>d && d.date ? d.date : '未知日期');
  if(missingDates.length){
    return {available:false, missingDates, reason:'部分日期缺少完整天气数据，暂不编造衣物数量。'};
  }

  const topType=function(d){
    if(d.hi>=25) return 'short';
    if(d.hi<=16) return 'warm';
    return 'long';
  };
  const tops={short:0,long:0,warm:0};
  // Wash after every two days. Clothes worn on the previous two days can
  // be reused once dry; otherwise pack a new top for that temperature band.
  days.slice(1).forEach(function(d,index){
    const i=index+1, type=topType(d);
    const reusable=i>=3 && [topType(days[i-3]),topType(days[i-2])].includes(type);
    if(!reusable) tops[type]+=1;
  });

  const layerLevel=function(d){
    const wind=Number.isFinite(d.wind)?d.wind:0;
    if(d.lo<10 || d.hi<=15) return 2;
    if(d.lo<18 || wind>=35) return 1;
    return 0;
  };
  const departureLayer=layerLevel(days[0]);
  const laterLayer=Math.max(0,...days.slice(1).map(layerLevel));
  const items=[];
  const add=function(name,quantity,unit,reason){
    if(quantity>0) items.push({name,quantity,unit,reason});
  };

  add('内裤',Math.min(days.length-1,2),'条','出发当天穿的 1 条不计；按第二晚洗衣、之后每两天轮换');
  add('袜子',Math.min(days.length-1,2),'双','出发当天穿的 1 双不计；按第二晚洗衣、之后每两天轮换');
  add('短袖上衣',tops.short,'件','按逐日最高温安排；相近温度的衣服洗后轮换');
  add('长袖上衣',tops.long,'件','按逐日最高温安排；相近温度的衣服洗后轮换');
  add('保暖上衣',tops.warm,'件','对应最高温不超过 16℃ 的行程日');
  add('下装（裤子/裙子）',days.length>=3?1:0,'条',
    '出发穿的那条先穿两天；中途洗衣，备用这条再轮换');
  add('睡衣裤',days.length>=2?(days.length>=5?2:1):0,'套',
    days.length>=5?'单独用于睡觉，带两套轮换并中途清洗':'单独用于睡觉；四天三晚带一套重复穿，不与白天裤子混算');
  if(laterLayer>departureLayer){
    add(laterLayer===2?'保暖外套':'薄外套/防风外套',1,'件',
      '后续日期比出发日更冷或风更大；出发时身上的外套不够用');
  }
  if(days.some(d=>riskOf(d)>=2)){
    add('折叠伞',1,'把','行程中有降雨信号，整趟共用一把');
  }

  const uncertainDates=days.filter(d=>d.conf<=1 || d.lead>7 || d.nOrg<3).map(d=>d.date);
  const laundryRule=days.length>=4
    ? '默认住宿有洗衣机：第二晚洗一次，四天行程可在第四天轮换洗净晾干的衣物；超过四天后每两天再洗一次。按自然晾干计算，不默认有烘干机；若衣物不易干，额外带 1 套速干内衣袜子。'
    : '默认住宿有洗衣机；行程较短，备用衣物够用，不必专门安排洗衣。睡衣单独计算，不与白天衣物混穿。';
  return {
    available:true, departure:days[0].date, returnDate:days[3].date,
    items, days, uncertainDates,
    rule:laundryRule
  };
}

/* ---------- 结论文案 ---------- */
/* ---------- 极简首屏：只回答去哪儿、什么时候、什么天气 ---------- */
let LAST_TS=null;
function fmtStamp(v){
  if(v==null) return '—';
  if(typeof v==='string'){
    const parsed=Date.parse(v);
    if(!Number.isFinite(parsed) || !v.includes('T')) return v;
    v=parsed;
  }
  return chinaStamp(v);
}
function setUpdated(v){
  LAST_TS=v;
  const el=document.getElementById('sUpdated');
  if(el) el.textContent='更新于 '+fmtStamp(v);
}
function forecastMeta(payload, now=Date.now()){
  const raw=payload && payload.updatedAt;
  const ts=typeof raw==='number'? raw : (typeof raw==='string'? Date.parse(raw) : NaN);
  const valid=Number.isFinite(ts);
  const rawAge=payload && payload.ageMinutes!=null? Number(payload.ageMinutes) : NaN;
  const age=Number.isFinite(rawAge) && rawAge>=0 ? rawAge : (valid? Math.max(0,Math.round((now-ts)/60000)) : null);
  return {updatedAt:valid?ts:null,stale:!payload || payload.stale===true || !valid,ageMinutes:age};
}
function riskOf(d){
  if(d.rainy || d.rainLevel==='明显') return (d.mmMed!=null && d.mmMed>=10)? 3 : 3;
  if(d.mist || d.rainLevel==='零星') return 2;
  if(d.mmMed!=null && d.mmMed>=1) return 2;
  if(d.popMax!=null && d.popMax>=40) return 2;
  return 1;
}
function riskText(r,d){
  if(r===2 && d && d.rainDisagreement && d.popMed!=null && d.popMed<30
    && d.popMax!=null && d.popMax>=40 && d.mmMed!=null && d.mmMed<1) return '模型分歧';
  const prefix=d && Number.isFinite(d.progressEstimateMm)? '后续降雨 ' : '降雨 ';
  return prefix+(r===3? '高' : r===2? '中' : '低');
}
function wxWord(d){
  if(Number.isFinite(d.progressEstimateMm)){
    const past=d.progressEstimateMm<0.05? '前序估算无雨'
      : d.progressEstimateMm<1? '前序估算微雨' : '前序估算有雨';
    return d.rainy || d.mist ? past+'，后续仍有雨预报' : (d.modal||'天气')+'，'+past;
  }
  if(d.rainy) return (d.mmMed!=null && d.mmMed>=10)? '持续降雨' : '明显降雨';
  if(d.mist || d.rainLevel==='零星') return '短时小雨';
  return d.modal;
}
function confTier(d){ return d.conf>=3? 3 : d.conf===2? 2 : 1; }
function confWhy(d){
  const t=confTier(d);
  const base=t===3? (d.diverge? '日期近，各家略有分歧' : '日期近，预报稳定')
    : t===2? (d.diverge? '几天内，各家有分歧' : '几天内，基本稳定')
    : (d.lead>9? '日期太远，仅供参考' : '日期偏远，可能变化');
  return d.overcastMinority? base+'；'+d.overcastOrgs+' 家机构报阴，未达加权多数' : base;
}
function winPen(w){
  let p=0;
  w.days.forEach(function(d){
    const r=riskOf(d);
    if(r===3) p += (d.mmMed!=null && d.mmMed>=10)? 58 : 44;
    else if(r===2) p += 12;
    if(d.hi!=null){ const t=Math.abs(d.hi-23)-3; if(t>0) p+=t*2.2; }
    if(d.lo!=null && d.lo<12) p+=(12-d.lo)*2.5;
  });
  return p;
}
function rankTripWindows(wins){
  if(!Array.isArray(wins)||!wins.length) return null;
  // Auto recommendations are strictly weekday-only; a better forecast never overrides this rule.
  const eligible=wins.filter(function(w){ return w && w.wk===0; });
  if(!eligible.length) return null;
  const scored=eligible.map(function(w){
    return {w:w,pen:winPen(w),conf:Math.min.apply(null,w.days.map(function(d){return d.conf;}))};
  });
  const minPen=Math.min.apply(null,scored.map(function(x){return x.pen;}));
  const pool=scored.filter(function(x){return x.pen<=minPen+10;});
  pool.sort(function(a,b){
    if(b.conf!==a.conf) return b.conf-a.conf;
    if(Math.abs(a.pen-b.pen)<=6 && a.w.wk!==b.w.wk) return a.w.wk-b.w.wk;
    if(a.pen!==b.pen) return a.pen-b.pen;
    if(a.w.wk!==b.w.wk) return a.w.wk-b.w.wk;
    return a.w.start===b.w.start?0:(a.w.start<b.w.start?-1:1);
  });
  return pool.length?pool[0].w:null;
}
function verdictOf(w){
  const days=w.days, pen=winPen(w);
  const hiN=days.filter(function(d){ return riskOf(d)===3; });
  const midN=days.filter(function(d){ return riskOf(d)===2; });
  const minConf=Math.min.apply(null,days.map(function(d){ return d.conf; }));
  const cold=days.filter(function(d){ return d.lo!=null && d.lo<12; });
  const hot=days.filter(function(d){ return d.hi!=null && d.hi>28; });
  const drench=days.filter(function(d){ return d.mmMed!=null && d.mmMed>=10; });
  if(drench.length){
    return {k:'wait',t:'建议继续等待',why:drench.map(function(d){return d.date;}).join('、')+' 有大雨，四天里泡一天不划算；等预报把这段雨挪走再看。'};
  }
  if(pen<=22 && hiN.length===0 && midN.length===0 && minConf>=2){
    return {k:'rec',t:'推荐出发',why:'这四天没有明显降雨，气温也舒服，可以按这趟安排。'};
  }
  if(pen<=72 && hiN.length<=1 && minConf>=1){
    const bits=[];
    if(hiN.length) bits.push(hiN.map(function(d){return d.date;}).join('、')+' 有明显降雨');
    if(midN.length && !hiN.length){
      const disputed=midN.filter(function(d){
        return d.rainDisagreement && d.popMed!=null && d.popMed<30
          && d.popMax!=null && d.popMax>=40 && d.mmMed!=null && d.mmMed<1;
      });
      if(disputed.length){
        bits.push(disputed.map(function(d){
          return d.date+' 少数模式报小雨（综合概率 '+Math.round(d.popMed)+'%，雨量中位数 '+d.mmMed.toFixed(1)+'mm）';
        }).join('、')+'，不按确定降雨处理');
      }else{
        bits.push(midN.length+' 天有零星降雨或模型提示，带把伞更稳妥');
      }
    }
    if(cold.length) bits.push('最低到 '+Math.round(Math.min.apply(null,cold.map(function(d){return d.lo;}))) + '℃，早晚加件外套');
    if(hot.length) bits.push('最高到 '+Math.round(Math.max.apply(null,hot.map(function(d){return d.hi;}))) + '℃，中午偏热');
    if(minConf<=1) bits.push('日期还远，预报可能变');
    return {k:'maybe',t:'可以考虑',why:(bits.join('；')||'天气不算完美，但能安排')+'。'};
  }
  const why = hiN.length
    ? hiN.map(function(d){return d.date;}).join('、')+' 有明显降雨'
    : (minConf===0? '这几天的预报还不够稳' : '这几天雨水偏多');
  return {k:'wait',t:'建议继续等待',why:why+'，现在订行程容易踩空。日期近了会重新算。'};
}
function selectDisplayWindow(wins){
  // Keep Saturday/Sunday out of every tier and every fallback, not merely as a ranking preference.
  const weekdays=(Array.isArray(wins)?wins:[]).filter(function(w){ return w && w.wk===0; });
  if(!weekdays.length) return null;
  const tiers=[
    ['strict',weekdays.filter(w=>w.valid)],
    ['loose',weekdays.filter(w=>w.looseValid)],
    ['trend',weekdays.filter(w=>w.trendValid)]
  ];
  for(const entry of tiers){
    if(entry[1].length){
      return {tier:entry[0],window:rankTripWindows(entry[1]),candidates:entry[1]};
    }
  }
  const best=rankTripWindows(weekdays);
  return best? {tier:'none',window:best,candidates:[]} : null;
}
function windowVerdict(w,tier){
  const base=verdictOf(w);
  if(tier==='strict') return base;
  if(tier==='loose'){
    if(base.k==='wait') return base;
    const cloudy=w.days.filter(d=>d.modal==='阴'||d.overcast).map(d=>d.date);
    const prefix=cloudy.length
      ? '这段有阴天（'+cloudy.join('、')+'），但没有明显降雨；按阴天放宽口径可以考虑。'
      : '这段符合阴天放宽口径，可以考虑。';
    const extra=base.k==='rec'? '温度和降雨风险也在可接受范围。' : base.why;
    return {k:'maybe',t:'可以考虑',why:prefix+(extra?' '+extra:'')};
  }
  if(tier==='trend'){
    return {k:'wait',t:'建议继续等待',why:'目前没有满足严格晴好或阴天放宽条件的四天窗口；'+(w.span||'这段日期')+'只作远期趋势参考，预报还会变化，不建议据此订行程。'};
  }
  return {k:'wait',t:'建议继续等待',why:'当前预报没有满足严格晴好或阴天放宽条件的连续四天窗口，继续等待下一轮预报。'};
}

function renderPacking(days, view){
  const panel=document.getElementById('sPacking');
  if(!panel) return;
  panel.replaceChildren();
  const advice=recommendPacking(days);
  panel.hidden=false;

  const head=document.createElement('div');
  head.className='s-pack-head';
  const title=document.createElement('h2');
  title.textContent='最少携带衣物';
  const scope=document.createElement('span');
  scope.textContent='不含出发当天身上穿的白天衣物；睡衣单独计算';
  head.append(title,scope);
  panel.append(head);

  if(!advice.available){
    const message=document.createElement('p');
    message.className='s-pack-note';
    message.textContent=advice.reason+(advice.missingDates.length
      ? ' 缺少预报：'+advice.missingDates.join('、')+'。' : '');
    panel.append(message);
    return;
  }

  const intro=document.createElement('p');
  intro.className='s-pack-intro';
  intro.textContent=advice.departure+' '+days[0].wd+' 出发 · '+days.length+' 天 · '+advice.returnDate+' '+days[3].wd+' 结束';
  panel.append(intro);

  const list=document.createElement('ul');
  list.className='s-pack-list';
  advice.items.forEach(function(item){
    const row=document.createElement('li');
    const name=document.createElement('b');
    name.textContent=item.name+' × '+item.quantity+' '+item.unit;
    const reason=document.createElement('small');
    reason.textContent=item.reason;
    row.append(name,reason);
    list.append(row);
  });
  if(!advice.items.length){
    const row=document.createElement('li');
    row.textContent='无需额外换洗衣物。';
    list.append(row);
  }
  panel.append(list);

  const weather=document.createElement('p');
  weather.className='s-pack-note';
  weather.textContent='天气依据：'+days.map(function(d){
    return d.date+' '+d.wd+' '+Math.round(d.hi)+'°/'+Math.round(d.lo)+'°'+
      (riskOf(d)>=2?' · 有雨风险':'');
  }).join('；');
  panel.append(weather);

  const rule=document.createElement('p');
  rule.className='s-pack-note';
  rule.textContent=advice.rule;
  panel.append(rule);

  if(advice.uncertainDates.length){
    const note=document.createElement('p');
    note.className='s-pack-note';
    note.textContent='以下日期预报把握较低：'+advice.uncertainDates.join('、')+'；临近出发再刷新清单。';
    panel.append(note);
  }
  if(view && view.stale){
    const note=document.createElement('p');
    note.className='s-pack-note';
    note.textContent='当前使用的是旧预报，临近出发请重新计算。';
    panel.append(note);
  }
}

function renderSimple(view){
  const rEl=document.getElementById('sRange'); if(!rEl) return;
  const age=Number.isFinite(view && view.ageMinutes)?view.ageMinutes
    : Number.isFinite(view && view.updatedAt)?Math.max(0,(Date.now()-view.updatedAt)/60000):Infinity;
  const expired=!view || view.stale===true || !Number.isFinite(age) || age>12*60;
  if(expired){
    rEl.textContent='暂不推荐出发日期';
    document.getElementById('sSub').textContent='最近一次预报：'+
      (Number.isFinite(view && view.updatedAt)?fmtStamp(view.updatedAt):'更新时间未知')+
      ' · '+(Number.isFinite(age)?Math.floor(age/60)+' 小时前':'数据时间未知')+' · 数据已过期';
    document.getElementById('sVerdict').innerHTML='<span class="vpill v-wait"><i></i>预报已过期</span>';
    document.getElementById('sWhy').textContent='为避免用旧天气安排出行，已暂停日期推荐和衣物清单。';
    document.getElementById('sDays').replaceChildren();
    document.getElementById('sAlt').replaceChildren();
    const oldPacking=document.getElementById('sPacking');
    if(oldPacking){ oldPacking.hidden=true; oldPacking.replaceChildren(); }
    return;
  }
  const wins=(view.windows||[]).filter(function(w){ return w.days && w.days.length===4; });
  const packingPanel=document.getElementById('sPacking');
  if(!wins.length){
    rEl.textContent='暂无可用的四天窗口';
    document.getElementById('sSub').textContent='';
    document.getElementById('sVerdict').replaceChildren();
    document.getElementById('sWhy').textContent='当前没有完整的四天预报数据。';
    document.getElementById('sDays').replaceChildren();
    document.getElementById('sAlt').replaceChildren();
    if(packingPanel){ packingPanel.hidden=true; packingPanel.replaceChildren(); }
    return;
  }
  // All tiers and alternatives use only four-day windows with zero weekend days.
  const selected=selectDisplayWindow(wins);
  if(!selected || !selected.window){
    rEl.textContent='暂无连续四个工作日窗口';
    document.getElementById('sSub').textContent='自动推荐已排除周六、周日；当前预报范围内没有完整的四个工作日连续行程。';
    document.getElementById('sVerdict').replaceChildren();
    document.getElementById('sWhy').textContent='不会为了凑出行日期而推荐包含周末的行程。';
    document.getElementById('sDays').replaceChildren();
    document.getElementById('sAlt').replaceChildren();
    if(packingPanel){ packingPanel.hidden=true; packingPanel.replaceChildren(); }
    return;
  }
  const best=selected.window, candidatePool=selected.candidates;
  const minPen=candidatePool.length? Math.min.apply(null,candidatePool.map(function(w){return winPen(w);})) : Infinity;
  const days=best.days, v=windowVerdict(best,selected.tier);
  const mc=Math.min.apply(null,days.map(function(d){ return d.conf; }));
  const tent=mc<=1? ' · 暂定' : '';
  rEl.innerHTML=days[0].date+' <small>'+days[0].wd+' 出发 · '+days[3].date+' '+days[3].wd+' 返程'+tent+'</small>';
  document.getElementById('sSub').textContent='4 天 3 晚 · 出发 '+days[0].date+' · 返程 '+days[3].date
    + (mc<=1? ' · 这几天的预报还远，日期先当暂定' : '')+' · 全程工作日（不含周末）';
  document.getElementById('sVerdict').innerHTML='<span class="vpill v-'+v.k+'"><i></i>'+v.t+'</span>';
  document.getElementById('sWhy').textContent=v.why;

  document.getElementById('sDays').innerHTML=days.map(function(d){
    const r=riskOf(d), c=confTier(d);
    const ico=svgIcon(d.rainy? 'rain' : d.modal==='晴'? 'sun' : d.modal==='阴'? 'over' : 'cloud');
    return '<div class="s-row">'
      +'<div class="s-d"><b>'+d.date+'</b><span>'+d.wd+'</span></div>'
      +'<div class="s-ic">'+ico+'</div>'
      +'<div class="s-desc">'+wxWord(d)+'</div>'
      +'<div class="s-temp"><b>'+(d.hi==null?'—':Math.round(d.hi)+'°')+'</b><span>/ '+(d.lo==null?'—':Math.round(d.lo)+'°')+'</span></div>'
      +'<div class="s-risk r'+r+'">'+riskText(r,d)+'</div>'
      +'<div class="s-conf"><span class="cf c'+c+'">可信 '+(c===3?'高':c===2?'中':'低')+'</span><small>'+confWhy(d)+'</small></div>'
      +'</div>';
  }).join('');
  renderPacking(days,view);

  // 备选：最多一个，且不能与主选重叠；备选同样只允许工作日
  const altBox=document.getElementById('sAlt');
  const idxOf=function(w){ return view.days.findIndex(function(d){ return d.date===w.days[0].date; }); };
  const bi=idxOf(best);
  let alt=null;
  if(v.k!=='wait'){
    const candidates=candidatePool.filter(function(w){
      return w!==best && Math.abs(idxOf(w)-bi)>=4 && winPen(w)<=minPen+25;
    }).map(function(w){ return {w:w,p:winPen(w)}; });
    candidates.sort(function(a,b){
      if(Math.abs(a.p-b.p)<=10 && a.w.wk!==b.w.wk) return a.w.wk-b.w.wk;
      if(a.p!==b.p) return a.p-b.p;
      if(a.w.wk!==b.w.wk) return a.w.wk-b.w.wk;
      return a.w.start===b.w.start?0:(a.w.start<b.w.start?-1:1);
    });
    alt=candidates.length?candidates[0].w:null;
  }
  if(alt){
    const av=windowVerdict(alt,selected.tier);
    altBox.innerHTML='<span class="s-altbox"><span class="s-altk">备选</span>'
      +'<b>'+alt.days[0].date+' '+alt.days[0].wd+' — '+alt.days[3].date+' '+alt.days[3].wd+'</b>'
      +'<span>出发 '+alt.days[0].date+' · 返程 '+alt.days[3].date+'</span>'
      +'<span class="s-altv v-'+av.k+'">'+av.t+'</span></span>';
  }else{
    altBox.innerHTML='';
  }
  if(LAST_TS==null) setUpdated('—');
}


/* ---------- 三个事实 ---------- */
/* ---------- 图标 ---------- */
function svgIcon(t){
  const S='<svg viewBox="0 0 30 26" width="26" height="22" aria-hidden="true">';
  const stroke='stroke="currentColor" stroke-width="1.7" fill="none" stroke-linejoin="round"';
  if(t==='sun') return S+'<g color="#D9962B"><circle cx="15" cy="13" r="6.2" fill="none" stroke="#D9962B" stroke-width="1.8"/><g stroke="#D9962B" stroke-width="1.7" stroke-linecap="round"><path d="M15 1.5v3M15 21.5v3M2.5 13h3M24.5 13h3M6 4.5l2.1 2.1M21.9 19.4l2.1 2.1M24 4.5L21.9 6.6M8.1 19.4L6 21.5"/></g></g></svg>';
  if(t==='cloud') return S+'<g color="#485853"><circle cx="11" cy="10" r="4.6" fill="none" stroke="#D9962B" stroke-width="1.6"/><path d="M8.5 20.5h13a4.8 4.8 0 0 0 .6-9.5 6.4 6.4 0 0 0-12.2-1.6 4.9 4.9 0 0 0-1.4 11.1Z" '+stroke+'/></g></svg>';
  if(t==='over') return S+'<g color="#6C7C77"><ellipse cx="15" cy="12" rx="12" ry="5.4" fill="#E4EAE6" stroke="#6C7C77" stroke-width="1.4"/><ellipse cx="15" cy="12" rx="8" ry="4" fill="none" stroke="#6C7C77" stroke-width="1.2" opacity=".7"/></g></svg>';
  return S+'<g color="#54748A"><path d="M9 16.5a4.6 4.6 0 0 1 .9-9.1 6 6 0 0 1 11.3 1.3 4.2 4.2 0 0 1-1.2 8.3Z" '+stroke+'/><g stroke="#54748A" stroke-width="1.6" stroke-linecap="round"><path d="M10.5 19v3M15 19.6v3M19.5 19v3"/></g></g></svg>';
}
const W_SCORE={cma:.32,ecmwf:.20,qweather:.16,cmaweb:.16,moji:.12,eastday:.02,twc:.02};

/* ---------- 日历 ---------- */
let CUR=null;
function isToday(mmdd){ return mmdd===chinaIso().slice(5); }
function renderCal(view){
  const days=view.days;
  document.querySelector('.calinner').style.setProperty('--n', days.length);
  const cal=document.getElementById('cal');
  cal.innerHTML='';
  const hl=document.createElement('div'); hl.className='calhead'; hl.textContent='适合出门'; cal.appendChild(hl);
  days.forEach(d=>{
    const col = d.ok? 'var(--good)' : (d.outReason==='阴'? '#6C7C77' : 'var(--alert)');
    const bg = d.ok? '#F7FBF8' : (d.outReason==='阴'? '#F2F4F3' : '#FBF3F1');
    const b=document.createElement('button');
    b.className='cell'+(d.ok?'':' out'); b.type='button';
    b.style.setProperty('--c',col); b.style.setProperty('--bg',bg);
    b.setAttribute('aria-label', d.date+' '+d.wd+' '+d.modal+' '+d.score+' 分'+(d.ok?' 能过':' 过不了'));
    b.innerHTML =
      '<div class="dt"><span class="num">'+d.date+(isToday(d.date)?'<span class="tdy">今</span>':'')+'</span><span class="w">'+d.wd+'</span></div>'
      +'<div class="ic">'+svgIcon(d.rainy?'rain':(d.modal==='晴'?'sun':d.modal==='阴'?'over':'cloud'))+'<span class="cn">'+(d.n===0?'缺数据':d.modal)+'</span></div>'
      +'<div class="tp">'+(d.hi==null?'—':Math.round(d.hi)+'°')+'<small>/'+(d.lo==null?'—':Math.round(d.lo)+'°')+'</small></div>'
      +'<div class="po"><span>雨<i>'+(d.popMed==null?'—':Math.round(d.popMed)+'%')+'</i></span><span>'+d.nOrg+'家/'+d.n+'模</span></div>'
      +'<div class="sc"><span class="bar"><i style="width:'+d.score+'%"></i></span><span class="sv">'+d.score+'</span></div>'
      +'<div class="cf">'+(d.lead<=3?'短期':d.lead<=7?'中期':d.lead<=10?'趋势':'低置信')+'·'+d.confText
      +(d.ok?'':('·'+(d.outReason==='阴'?(d.loose? '阴次档':'阴'):(d.outReason==='雨'?'雨':(d.outReason==='数据不足'?'缺':(d.outReason==='仅一家'?'1家':'远'))))))+'</div>'
      +(d.progressNote? '<div class="anote">'+d.progressNote+'</div>' : (d.mist? '<div class="anote">少数预报提示零星小雨，未达到整体降雨判定</div>' : ''));
    b.addEventListener('click',()=>{
      openPanel(d,b);
      if(typeof fetchRainHours==='function' && d.rainHoursState!=='ready' && d.rainHoursState!=='unavailable'){
        const pending=fetchRainHours(view);
        openPanel(d,b);
        pending.then(()=>{
          if(b.isConnected && b.getAttribute('aria-current')==='true') openPanel(d,b);
        });
      }
    });
    cal.appendChild(b);
  });
}
function openPanel(d,btn){
  document.querySelectorAll('.cell').forEach(c=>c.setAttribute('aria-current','false'));
  btn.setAttribute('aria-current','true');
  const p=document.getElementById('panel'); p.hidden=false;
  const why = d.thin? (d.n===0? '数据不足：这一天没有可用预报，不按晴或无雨处理' : '只有 '+d.nOrg+' 家机构有预报，不作确定结论')
    : d.ok? '能过'
    : d.outReason==='阴'? (d.loose? '严格档未通过（加权多数报阴），宽松档可以' : '未通过：加权多数机构报阴')
    : d.outReason==='雨'? '过不了：多数机构报雨，或有明显降雨'
    : d.lead>7? '远期只作趋势参考，不出确定结论' : '置信度不够';
  const skyTxt = d.thin? '数据缺失，不能按晴或无雨处理'
    : d.rainDisagreement? '多云（少数模式报小雨，未达到整体降雨判定）'
    : d.modal+'（'+d.nOrg+' 家机构里 '+d.agree+' 个模式同向，ECMWF 与 ECMWF-AI 只算一家）';
  const hourlyText=d.rainHoursState==='loading'? '正在读取逐小时降雨…'
    : d.rainHoursState==='unavailable'? '逐小时数据暂不可用'
    : d.rainHoursState==='ready'? (d.rainHours && d.rainHours.length? d.rainHours.join('、') : '未出现 ≥0.2mm/h 的时段')
    : '点击日期后读取';
  const rainTxt = (d.popMed==null? '降水概率：各家都没给，显示缺失' : '降水概率 中位 '+Math.round(d.popMed)+'%｜最高 '+Math.round(d.popMax)+'%')
    +'<br>预期雨量：'+(d.mmMed==null? '缺失' : '中位 '+d.mmMed.toFixed(1)+'mm')
    +'<br>降雨级别：'+(d.rainLevel==='无'? '无明显降雨' : d.rainLevel==='零星'? '有零星小雨提示，未达到整体降雨门槛' : '明显降雨')
    +'<br>逐小时时段：'+hourlyText;
  const comfortTxt = '最高 '+(d.hi==null?'—':d.hi.toFixed(1)+'°')+'，最低 '+(d.lo==null?'—':d.lo.toFixed(1)+'°')
    +'<br>最大风速：'+(d.wind==null? '缺失' : Math.round(d.wind)+' km/h')
    +'<br>'+(d.rainy? '有雨，户外安排要改' : d.modal==='阴'? '不晒，适合逛街，拍照偏灰' : '适合户外，注意早晚温差');
  p.innerHTML='<div class="panel-h"><h3 class="num">'+d.date+' '+d.wd+'</h3>'
    +'<span class="tag'+(d.ok?'':' al')+'">'+why+'</span>'
    +'<span class="tag">可信度 '+d.confText+'</span>'
    +'<span class="tag">'+LEAD_TXT(d.lead)+'</span>'
    +'<span class="tag">'+d.nOrg+' 家机构 / '+d.n+' 个模式</span></div>'
    +'<p class="acc-note">'+d.confWhy+'</p>'
    +'<div class="p3d"><div><h4>天空状况</h4><p>'+skyTxt+'</p></div>'
    +'<div><h4>降雨情况</h4><p>'+rainTxt+'</p></div>'
    +'<div><h4>出行舒适度</h4><p>'+comfortTxt+'</p></div></div>'
    +'<table class="plats"><colgroup><col style="width:20%"><col style="width:16%"><col style="width:24%"><col style="width:16%"><col style="width:12%"><col style="width:12%"></colgroup>'
    +'<thead><tr><th>模式（机构）</th><th>天气</th><th>最高/最低</th><th>下雨概率</th><th>雨量</th><th>风</th></tr></thead><tbody>'
    + d.recs.map(r=>'<tr class="'+(r.out?'is-out':'')+'"><td>'+r.name+'<span class="oof">'+(ORG_NAME[ORG[r.p]]||'')+'</span></td>'
      +'<td>'+r.cond+'</td><td class="c">'+(r.hi==null?'—':Math.round(r.hi)+'°')+' / '+(r.lo==null?'—':Math.round(r.lo)+'°')+'</td>'
      +'<td class="c">'+(r.pop==null?'缺':r.pop+'%')+'</td><td class="c">'+(r.mm==null?'缺':r.mm+'mm')+'</td>'
      +'<td class="c">'+(r.wind==null?'—':Math.round(r.wind))+'</td>'
      +'</tr>').join('')
    +'</tbody></table>';
  if(typeof wrapTables==='function') wrapTables();
  p.scrollIntoView({block:'nearest',behavior:'smooth'});
}
/* ---------- 排名图 ---------- */
