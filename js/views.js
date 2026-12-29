
import {escapeHTML as h,overall,nextStage,gap,formatDuration,activeClusters,clusterName} from './model.js?v=15'
import {icon} from './icons.js?v=15'
import {isPure,rowSites} from './systems.js?v=15'
import {absoluteMoment} from './magnetism.js?v=15'
import {batchLabel} from './allbatches.js?v=15'
const hasBatch=r=>Number.isSafeInteger(r.batch)&&r.batch>0
const batchAttr=r=>hasBatch(r)?' data-batch="'+r.batch+'"':''
const batchPrefix=r=>hasBatch(r)?batchLabel(r.batch)+' · ':''
export const $=s=>document.querySelector(s)
export const options=(choices,chosen)=>choices.map(([v,label])=>`<option value="${h(v)}" ${chosen===v?'selected':''}>${h(label)}</option>`).join('')
const stats=[['done','已完成','#10947f'],['running','进行中','#4486e3'],['claimed','已认领','#8874ca'],['todo','待计算','#c3cfd9'],['failed','需处理','#e47762']]
const pct=(value,n)=>n?Math.round(value/n*100):0
const pad=n=>String(n).padStart(2,'0')
function elapsed(s){
 if(s==null)return ''
 return `<small class="elapsed">${icon('clock',12)} ${h(formatDuration(s))}</small>`
}
function dateText(v){if(!v)return '—';const d=new Date(v);return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())}
const metal=(row,cfg)=>cfg.elements.find(e=>row.counts[e]>0)
export const chemistry=(row,cfg)=>isPure(cfg)?metal(row,cfg)+'PS<sub>3</sub>':cfg.elements.filter(e=>row.counts[e]).map(e=>e+'<sub>'+row.counts[e]+'</sub>').join('')+'(PS<sub>3</sub>)<sub>'+cfg.metalSites+'</sub>'
export const fractions=(row,cfg)=>cfg.elements.filter(e=>row.counts[e]).map(e=>e+' '+(row.counts[e]/rowSites(row,cfg)).toFixed(3)).join(' · ')
export function renderStats(c,rows){
 const n=rows.length,groups=stats.map(([key,label,color])=>({key,label,color,count:rows.filter(r=>overall(r)===key).length}))
 let pos=0
 const arcs=groups.map(({count,color})=>{
   const length=n?count*100/n:0
   const arc=length?`<circle cx="60" cy="60" r="51" fill="none" stroke="${color}" stroke-width="11" pathLength="100" stroke-dasharray="${length===100?100:Math.max(length*.8,length-0.65)} 100" stroke-dashoffset="${-pos}"/>`:''
   pos+=length
   return arc
 }).join('')
 const next=rows.map(row=>({row,stage:nextStage(row,c)})).filter(o=>o.stage)
 $('#stats').innerHTML=`<section><div class="stat-name"><h2>整体进度</h2><small>共 ${n} 个组分</small></div>
 <div class="ring-out"><div class="ring"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="51" fill="none" stroke="var(--line)" stroke-width="11"/>${arcs}</svg>
 <div><b>${pct(groups[0].count,n)}%</b><small>完成率</small></div></div>
 <ul class="legend">${groups.map(g=>`<li><span><i class="dot" style="--tone:${g.color}"></i>${g.label}</span><strong>${g.count}</strong></li>`).join('')}</ul></div></section>
 <section><div class="stat-name"><h2>阶段完成率</h2><small>已完成 / 总数</small></div>
 ${c.stages.map(({key,label},i)=>{
    const count=rows.filter(row=>row.stages[key].status==='done').length
    return `<div class="progress-item"><div class="row-between"><span>${h(label)}</span><span><span class="frac">${count} / ${n}</span>${pct(count,n)}%</span></div>
     <div class="track"><i style="width:${pct(count,n)}%;--tone:${['#159688','#4e86d5','#8572c7'][i%3]}"></i></div></div>`
 }).join('')}</section>
 <section><div class="stat-name"><h2>${icon('bolt')}下一步计算</h2><span class="count">${next.length} 项</span></div>
 <div class="next-list">${next.slice(0,3).map(({row,stage})=>`<button class="next" data-id="${row.id}"${batchAttr(row)} data-stage="${stage.key}">${hasBatch(row)?'<span>'+batchLabel(row.batch)+'</span>':''}<code>${row.id}</code><span>${h(stage.label)}</span>${icon('arrow',16)}</button>`).join('')||'<div class="empty">暂无可开始的阶段</div>'}</div>
 ${next.length>3?'<button class="link pad-top" id="allNext">查看全部候选 '+icon('arrow',14)+'</button>':'<p class="hint">仅列出前序已完成、尚未认领的阶段</p>'}</section>`
}
export function filterOptions(c,f,rows=[],mode){
 const owners=new Set(rows.flatMap(r=>Object.values(r.stages).map(s=>s.owner)).filter(Boolean))
 if(f.owner?.startsWith('user:'))owners.add(f.owner.slice(5))
 const build=(name,caption,opts)=>`<select data-filter="${name}" aria-label="${caption}">${options([['',caption],...opts],f[name])}</select>`
 return build('stage','全部阶段',c.stages.map(x=>[x.key,x.label]))+
   build('status','全部状态',c.statuses.map(x=>[x.key,x.label]))+
   (mode==='board'?'':build('cluster','全部集群',[['~','未指定集群'],...activeClusters(c).map(x=>[x.id,x.short||x.name])])+
   build('owner','全部负责人',[['~','未分配'],...[...owners].sort().map(x=>['user:'+x,x])]))+
   build('element','全部元素',c.elements.map(e=>[e,e]))+
   '<button id="reset" class="link">重置筛选</button>'
}
export function selectedRows(rows,c,f){
 const q=f.query.toLowerCase().trim()
 const clusters=new Map(activeClusters(c).map(k=>[k.id,k]))
 const matchesStage=s=>[s.owner,s.path,s.magneticMoment,clusterName(c,s.cluster),clusters.get(s.cluster)?.short]
   .some(v=>String(v??'').toLowerCase().includes(q))
 const output=rows.filter(r=>{
   if(q&&!r.id.includes(q.replace(/^(\d+)p(\d+)$/,'$1.$2'))&&!c.elements.filter(x=>r.counts[x]).join(' ').toLowerCase().includes(q)&&!Object.values(r.stages).some(matchesStage))return false
   if(f.unfinished&&overall(r)==='done'||f.element&&!r.counts[f.element])return false
   return c.stages.some(({key})=>{
     const s=r.stages[key]
     const cluster=clusters.has(s.cluster)?s.cluster:'~'
     return (!f.stage||f.stage===key)&&(!f.status||f.status===s.status)&&(!f.cluster||cluster===f.cluster)&&(!f.owner||f.owner===(s.owner?'user:'+s.owner:'~'))
   })
 })
 const value=r=>{
   if(f.sort==='id')return r.id
   if(f.sort==='counts')return c.elements.map(e=>String(r.counts[e]||0).padStart(8,'0')).join('')
   if(f.sort==='gap')return gap(r,c)
   if(f.sort==='updated')return r.updatedAt?Date.parse(r.updatedAt):null
   const stage=r.stages[f.sort.slice(2)]
   return c.statuses.findIndex(x=>x.key===stage.status)
 }
 const collator=new Intl.Collator('en',{numeric:true})
 return output.sort((a,b)=>{
   const x=value(a),y=value(b)
   if(x==null||y==null)return (x==null)-(y==null)
   const num=f.sort==='id'||typeof x==='number'
   return (num?Number(x)-Number(y)||collator.compare(String(x),String(y)):collator.compare(x,y))*f.dir
 })
}
const byline=who=>who?`<small class="byline" title="${h(who)}">${icon('person',12)} ${h(who)}</small>`:''
export function renderTable(c,rows,f,axis,mode,writable=false,changedId=''){
 const rowHTML=r=>`<tr class="data-row" data-id="${r.id}"${batchAttr(r)}>
 <td><button class="row-id" data-id="${r.id}"${batchAttr(r)}>${r.id}${hasBatch(r)?'<small class="byline">'+batchLabel(r.batch)+'</small>':''}</button></td>
 <td title="${fractions(r,c)}"><span class="formula">${chemistry(r,c)}</span><small>${isPure(c)?rowSites(r,c)+' 个金属位点':axis+' 摩尔分数 '+((r.counts[axis]||0)/c.metalSites).toFixed(3)}</small></td>
 ${c.stages.map(({key,label})=>{
    const s=r.stages[key],status=c.statuses.find(t=>t.key===s.status),node=clusterName(c,s.cluster)
    const quick=writable,isDos=key==='hse_dos'
    const tip=quick?' · 右键更改状态':''
    const nodeLine=node?'<small class="node-name">'+h(node)+'</small>':''
    return `<td data-id="${r.id}"${batchAttr(r)} data-stage="${key}"><button class="pill" data-id="${r.id}"${batchAttr(r)} data-stage="${key}" ${quick?'aria-haspopup="dialog" aria-keyshortcuts="Shift+F10"':''} title="${batchPrefix(r)}${h(label)} · ${h(node||'未指定集群')}${isDos?'':' · '+h(formatDuration(s.durationSeconds))}${tip}" style="--tone:${status.color||'#64748b'}">${s.status==='done'?icon('check',13):'<i class="dot"></i>'}${h(status.label)}</button>${byline(s.owner)}${nodeLine}${isDos?'':elapsed(s.durationSeconds)}${s.dos?'<small class="spin-total">'+icon('curve',13)+' 总 DOS</small>':''}${!isDos&&s.magnetism?`<small class="spin-total" title="${h(s.magnetism.method)} 总磁矩">${Number(s.magnetism.total.toFixed(6))} μB</small>`:''}</td>`
 }).join('')}
 <td>${gap(r,c)!=null?'<span class="gapval">'+gap(r,c)+'</span>':'<span class="dash">—</span>'}</td>
 ${mode==='board'?'':`<td class="muted" title="${h(r.updatedAt)}">${dateText(r.updatedAt)}${byline(r.updatedBy)}</td>`}
 <td class="muted"><div class="row-actions">${['github','local'].includes(mode)?`<button class="link" data-locations="${r.id}" title="查看计算目录">${icon('folder',16)}位置</button>`:icon('right',16)}
 ${writable?`<button class="link remove" data-remove="${r.id}" aria-label="删除组分 ${r.id}">${icon('trash',15)}删除</button>`:''}</div></td></tr>`
 // Preserve scroll position and the other rows on a quick status edit.
 // Fall back to the normal renderer when sorting or filtering moved a row.
 if(changedId&&rows.length){
   const body=$('#rows tbody')
   if(body?.rows.length===rows.length&&rows.every((row,i)=>body.rows[i].dataset.id===row.id)){
     const index=rows.findIndex(row=>row.id===changedId)
     if(index>=0)body.rows[index].outerHTML=rowHTML(rows[index])
     return
   }
 }
 const headings=[['id','组分编号'],['counts','化学式'],...c.stages.map(s=>['s:'+s.key,s.label]),['gap','带隙 (eV)']]
 if(mode!=='board')headings.push(['updated','最后更新'])
 $('#rows').innerHTML=`<table><thead><tr>${headings.map(([k,v])=>`<th aria-sort="${f.sort===k?(f.dir===1?'ascending':'descending'):'none'}"><button data-sort="${k}" ${f.sort===k?'data-current':''}>${h(v)}${icon(f.sort===k?(f.dir===1?'up':'down'):'sort',14)}</button></th>`).join('')}<th></th></tr></thead><tbody>
 ${rows.map(rowHTML).join('')}</tbody></table>${rows.length?'':'<div class="empty">没有匹配的组分。<button class="link" id="clearFilters">清空筛选</button></div>'}`
 $('#count').textContent=rows.length
}
// 各计算阶段和布居方法分别作图，缺失结果不补零。
export function plotSeries(c,rows,axis,selected='gap'){
 const series=[{key:'gap',label:'HSE 带隙分布',unit:'eV',value:r=>gap(r,c)}]
 for(const stage of c.stages){
   const tables=rows.map(r=>r.stages[stage.key].magnetism).filter(Boolean)
   for(const method of new Set(tables.map(t=>t.method))){
     const get=r=>{
       const t=r.stages[stage.key].magnetism
       return t?.method===method?t:null
     }
     const label=stage.label+' · '+method+' · ',key=stage.key+'/'+method+'/'
     series.push({key:key+'total',label:label+'总磁矩',unit:'μB',value:r=>get(r)?.total})
     series.push({key:key+'absolute',label:label+'磁矩绝对值加和',unit:'μB',value:r=>absoluteMoment(get(r))})
     for(const el of c.elements){
       if(tables.some(t=>t.method===method&&t.elements[el]))series.push({key:key+el,
         label:label+el+' 平均 |磁矩|',unit:'μB',value:r=>get(r)?.elements[el]?.meanAbs})
     }
   }
 }
 const metric=series.find(v=>v.key===selected)||series[0]
 const points=rows.map(r=>({id:r.id,batch:r.batch,x:isPure(c)?c.elements.indexOf(metal(r,c)):(r.counts[axis]||0)/c.metalSites,y:metric.value(r)})).filter(p=>Number.isFinite(p.y))
 return {points,metric,series}
}
export function renderAnalysis(c,rows,axis,selected){
 const {points,series,metric}=plotSeries(c,rows,axis,selected)
 const {unit}=metric
 const xs=points.map(p=>p.x),ys=points.map(p=>p.y)
 const bounds=(v,horizontal)=>{
   const min=Math.min(...v),max=Math.max(...v)
   const pad=Math.max((max-min)*.23,horizontal ? .005 : .05)
   return [horizontal||unit==='eV'?Math.max(0,min-pad):min-pad,horizontal?Math.min(1,max+pad):max+pad]
 }
 const pure=isPure(c),xLabel=pure?'金属元素':axis+' 摩尔分数'
 const [a,b]=pure?[-.5,c.elements.length-.5]:bounds(xs,true),[u,v]=bounds(ys,false)
 const x=p=>56+448*(p-a)/(b-a),y=p=>164-132*(p-u)/(v-u)
 let plot=''
 if(points.length){
   const ticks=[0,.25,.5,.75,1]
   const batches=[...new Set(points.filter(hasBatch).map(p=>p.batch))].sort((a,b)=>a-b)
   const color=n=>'hsl('+((167+(n-1)*137.5)%360)+' 60% 44%)'
   const xTicks=pure?c.elements.map((label,i)=>[x(i),label]):ticks.map(i=>[56+448*i,(a+(b-a)*i).toFixed(3)])
   plot=`<svg class="plot" viewBox="0 0 546 214" aria-label="${h(metric.label)}与${xLabel}散点图">
   <text x="12" y="13">${unit}</text>${ticks.map(i=>`<path class="guide" d="M56 ${164-132*i}h448"/><text x="46" y="${168-132*i}" text-anchor="end">${(u+(v-u)*i).toFixed(2)}</text>`).join('')}
   ${xTicks.map(([px,label])=>`<text x="${px}" y="184" text-anchor="middle">${label}</text>`).join('')}
   <text x="280" y="209" text-anchor="middle">${xLabel}</text>
   ${points.map(p=>`<g data-id="${p.id}"${batchAttr(p)} tabindex="0" role="button" aria-label="${batchPrefix(p)}${p.id} · ${p.y} ${unit}"><title>${batchPrefix(p)}${p.id} · ${pure?c.elements[p.x]+'PS₃':axis+' '+p.x.toFixed(3)} · ${p.y} ${unit}</title><circle cx="${x(p.x)}" cy="${y(p.y)}" r="5.8"${hasBatch(p)?' style="fill:'+color(p.batch)+'"':''}/>${points.length<7?`<text class="label" text-anchor="middle" x="${x(p.x)}" y="${y(p.y)-12}">${Number(p.y.toFixed(4))} ${unit}</text>`:''}</g>`).join('')}</svg>`
   if(batches.length)plot+='<div class="flex" style="flex-wrap:wrap;justify-content:center">'+batches.map(n=>`<small><i class="dot" style="--tone:${color(n)}"></i> ${batchLabel(n)}</small>`).join('')+'</div>'
 }
 $('#chart').innerHTML=`<div class="plot-controls">${series.length===1?'<h2>HSE 带隙分布</h2>':`<select id="metric" aria-label="纵轴物理量">${options(series.map(m=>[m.key,m.label]),metric.key)}</select>`}<select id="axis" aria-label="横轴元素" ${pure?'hidden':''}>${options(c.elements.map(e=>[e,e+' 摩尔分数']),axis)}</select></div>${plot||'<div class="empty">当前筛选结果暂无带隙数据</div>'}`
 const stages=rows.flatMap(r=>Object.values(r.stages))
 const active=activeClusters(c),ids=new Set(active.map(k=>k.id))
 const clusters=[...active,{id:'',name:'未指定集群',color:'#91a0b0'}]
 $('#clusters').innerHTML=`<div class="row-between"><h2>集群统计</h2><small>按阶段计数</small></div>
 <div class="table-clip"><table><thead><tr><th>计算集群</th><th>运行中</th><th>排队</th><th>已完成</th><th>需处理</th></tr></thead>
 <tbody>${clusters.map(k=>{
    const list=stages.filter(s=>k.id?s.cluster===k.id:!ids.has(s.cluster)),count=keys=>list.filter(x=>keys.includes(x.status)).length
    return `<tr><td><i class="dot" style="--tone:${k.color||'#64748b'}"></i>${h(k.name)}</td>${[['running'],['queued'],['done'],['failed','rerun']].map(keys=>'<td>'+count(keys)+'</td>').join('')}</tr>`
 }).join('')}</tbody></table></div><p class="hint">按当前筛选出的组分统计，未指定的阶段单列。</p>`
}
