import { GUANGZHOU } from './planner-calendar.js';
import districts from './guangzhou-districts.js';

const ns = 'http://www.w3.org/2000/svg';
const defaults = new Set(['440103','440104','440105','440106']);
const defaultLabel = '原四区：荔湾、越秀、天河、海珠';
const groups = f => f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [f.geometry.coordinates];
const containsRing = ([x,y], ring) => {
  let inside = false;
  for (let i=1; i<ring.length; ++i) {
    const [a,b] = ring[i-1], [c,d] = ring[i];
    if ((b>y)!==(d>y) && x<(c-a)*(y-b)/(d-b)+a) inside = !inside;
  }
  return inside;
};
export function containsPoint(f, point) {
  return groups(f).some(([outer,...holes]) => containsRing(point,outer) && !holes.some(r=>containsRing(point,r)));
}
export function supportsDistrictMap(city) {
  if (!city) return false;
  if (city.id === GUANGZHOU.id || districts.features.some(f=>'gz-district:'+f.properties.id === city.id)) return true;
  return districts.features.some(f=>containsPoint(f,[city.longitude,city.latitude]));
}
export function districtLocation(id) {
  if (id === 'default') return GUANGZHOU;
  const f=districts.features.find(f=>f.properties.id === id);
  if (!f) return null;
  const [longitude,latitude]=f.properties.representative;
  return {id:'gz-district:'+id, name:f.properties.name, region:'广州市', country:'中国',countryCode:'CN',
    longitude,latitude,timezone:GUANGZHOU.timezone,point:true,districtId:id};
}
// WGS84, equirectangular at Guangzhou latitude. Schematics are not for navigation.
const project = ([x,y]) => [+(x*550*Math.cos(23.3*Math.PI/180)).toFixed(1),+(-y*550).toFixed(1)];
export function renderPath(f) {
  return groups(f).flatMap(p=>p.map(r=>r.map((ll,i)=>(i?'L':'M')+project(ll).join(' ')).join('')+'Z')).join('');
}
const coords = districts.features.flatMap(f=>groups(f).flatMap(p=>p[0].map(project)));
const bounds = [Math.min(...coords.map(p=>p[0])),Math.min(...coords.map(p=>p[1])),Math.max(...coords.map(p=>p[0])),Math.max(...coords.map(p=>p[1]))];
const viewBox = [bounds[0]-10,bounds[1]-10,bounds[2]-bounds[0]+20,bounds[3]-bounds[1]+20].join(' ');
const svgNode = tag => document.createElementNS(ns,tag);
export function openWeatherMap(city, choose) {
  const byId=id=>document.getElementById(id);
  const modal=byId('weatherMap'); if (modal.open) return;
  const panel=byId('weatherMapCanvas'), list=byId('weatherMapChoices'), status=byId('weatherMapStatus');
  const apply=byId('weatherMapConfirm'), reset=byId('weatherMapDefault'), search=byId('weatherMapSearch');
  const supported=supportsDistrictMap(city);
  byId('weatherMapTitle').textContent = supported?'广州 · 选择行政区':'选择行政区';
  byId('weatherMapHelp').textContent = supported?'点选地图上的区，或直接点区名。':'这座城市还没有可点选的区界，可以按区县名搜索。';
  byId('weatherMapSource').hidden = !supported;
  panel.hidden=list.hidden=reset.hidden=apply.hidden=!supported;
  search.hidden=supported;
  search.onclick=e=>{
    e.stopPropagation(); modal.close();
    const input=byId('cityInput'); const editor=input.closest('details');
    if (editor) editor.open=true;
    input.focus(); input.select();
  };
  byId('weatherMapClose').onclick=()=>modal.close();
  list.replaceChildren();panel.replaceChildren();status.textContent='';
  if (supported) {
    const svg=svgNode('svg'); svg.setAttribute('viewBox',viewBox);svg.setAttribute('aria-label','广州十一个行政区');svg.setAttribute('role','group');
    let selected=city.districtId && districtLocation(city.districtId) ? city.districtId : city.id===GUANGZHOU.id?'default':null;
    const layers=new Map();
    function select(id) {
      selected=id;
      const four=id==='default';
      for (const [key,[path,control]] of layers) {
        const active=key===id || (four&&defaults.has(key));
        path.classList.toggle('selected',active);
        path.setAttribute('aria-pressed',String(active));
        control.setAttribute('aria-pressed',String(key===id));
      }
      reset.setAttribute('aria-pressed',String(four));
      apply.disabled=!id;apply.textContent=four?'查看原四区天气':id?'查看'+districtLocation(id).name+'天气':'查看天气';
      status.textContent=four?defaultLabel+' · 综合预报':id?districtLocation(id).name+' · 使用区内代表地点的预报，不是全区平均。':'请选择行政区。';
    }
    for (const f of districts.features) {
      const {id,name}=f.properties;
      const path=svgNode('path');path.setAttribute('d',renderPath(f)); path.setAttribute('fill-rule','evenodd');path.setAttribute('role','button');
      path.setAttribute('aria-label',name);path.setAttribute('tabindex','0');path.dataset.district=id;
      const title=svgNode('title');title.textContent=name;path.appendChild(title);
      path.onclick=()=>select(id);
      path.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();select(id);}};
      const control=document.createElement('button');control.type='button';control.textContent=name;control.onclick=()=>select(id);
      list.append(control);svg.appendChild(path);layers.set(id,[path,control]);
    }
    panel.appendChild(svg);reset.onclick=()=>select('default');select(selected);
    apply.onclick=()=>{const location=districtLocation(selected);if(location){modal.close();choose(location);}};
  }
  modal.showModal();
}
