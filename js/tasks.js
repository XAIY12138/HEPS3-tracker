import {validateData,activeClusters,clusterName,escapeHTML as h} from './model.js?v=12'
import {$,options,chemistry} from './views.js?v=12'
import {isPure,rowSites} from './systems.js?v=12'
import {icon} from './icons.js?v=12'

const labels={status:'状态',owner:'负责人',cluster:'集群',jobId:'作业号',path:'计算目录',resultPath:'结果位置',submittedAt:'提交时间',startedAt:'开始时间',endedAt:'结束时间',durationSeconds:'计算时间',cores:'核数',nodes:'节点数',gapEv:'带隙',dos:'总 DOS',magneticMoment:'磁矩情况（磁序）',magnetism:'磁矩分析',energyHa:'总能量',notes:'备注'}
export function newTask(config,rows,{id,counts,owner='',cluster='',path=''}){
 id=id.trim().replace(/^(\d+)[pP](\d+)$/,'$1.$2')
 if(rows.some(r=>r.id===id))throw Error('已有编号 '+id+'，请核对后使用其他编号。')
 const stages=Object.fromEntries(config.stages.map(({key})=>[key,{status:'todo'}]))
 const first=stages[config.stages[0].key]
 if(owner.trim())Object.assign(first,{status:'claimed',owner:owner.trim()})
 if(cluster)first.cluster=cluster
 if(path)first.path=path
 const row={id,counts,stages}
 validateData(config,{version:1,compositions:[row]})
 return row
}

export const statusChoices=[['todo','未开始'],['claimed','已认领'],['queued','排队中'],['running','运行中'],['done','已完成'],['rerun','需重新计算']]
export function changeStatus({config,data},id,key,status,actor){
 const row=data.compositions.find(r=>r.id===id)
 const previous=row?.stages[key]
 if(!previous||!config.stages.some(s=>s.key===key)||!config.statuses.some(s=>s.key===status)||!statusChoices.some(([k])=>k===status))
   throw Error('当前记录或状态不可用，请刷新后重试。')
 if(previous.status===status)return data
 const stage={...previous,status}
 if(status==='claimed'&&!stage.owner){
   if(!actor)throw Error('请先在右上角设置署名，再认领任务。')
   stage.owner=actor
 }
 if(status==='todo'&&previous.status==='claimed'&&previous.owner===actor)stage.owner=''
 const changed={...row,stages:{...row.stages,[key]:stage}}
 return {...data,compositions:data.compositions.map(r=>r===row?changed:r)}
}

// 只记字段名和状态变化。路径、作业号和备注原文不进入历史或提交消息。
export function audit(config,base,next,actor,at=new Date().toISOString()){
 const originals=new Map(base.compositions.map(r=>[r.id,r]))
 const updated=next.compositions.map(row=>{
   const prev=originals.get(row.id)
   if(row===prev)return row
   const changes=prev?[]:['添加任务']
   const stages={...row.stages}
   for(const {key,label} of config.stages){
     const before=prev?.stages[key]||{status:'todo'},after=stages[key]
     const diff=Object.keys(labels).filter(k=>k==='magnetism'||k==='dos'?JSON.stringify(before[k])!==JSON.stringify(after[k]):before[k]!==after[k])
     if(!diff.length)continue
     if(diff.includes('owner')&&before.owner&&before.owner!==actor)
       throw Error(label+' 已由 '+before.owner+' 负责，请本人释放或转交。')
     if(prev&&diff.includes('status')&&after.status==='claimed'&&!before.owner&&after.owner!==actor)
       throw Error('认领时请使用自己的署名。')
     const names=diff.map(k=>k==='status'?config.statuses.find(x=>x.key===after.status)?.label:labels[k])
     changes.push(label+' · '+names.join('、'))
     stages[key]={...after,updatedBy:actor,updatedAt:at}
   }
   if(prev&&row.notes!==prev.notes)changes.push('组分备注')
   if(!changes.length)return prev
   const event={id:crypto.randomUUID(),at,actor,action:[...changes.join(' / ')].slice(0,240).join('')}
   const history=[...(prev?.history||[]),event].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)).slice(-50)
   return {...row,stages,updatedBy:actor,updatedAt:at,history}
 })
 const result={...next,compositions:updated}
 validateData(config,result)
 return result
}

export function addTask({config:c,rows,actor,local,modal,save,seed}){
 const first=c.stages[0],last=c.elements.at(-1),pure=isPure(c)
 const metalOf=row=>c.elements.find(e=>row?.counts[e]>0)||c.elements[0]
 const initialMetal=metalOf(seed)
 const canClaim=c.statuses.some(s=>s.key==='claimed')
 const clusterChoices=[['','暂不指定'],...activeClusters(c).map(o=>[o.id,o.short||o.name])]
 modal({title:'添加任务',style:'task',html:`
 ${seed?'<div class="saved">'+icon('check')+' 已添加 '+h(seed.id)+'，已沿用上次的元素数量。</div>':''}
 <div class="formgrid">
 <label class="field">组分编号<input id="taskId" autofocus spellcheck="false" autocomplete="off" placeholder="数字或带小数点的编号"></label>
 <label class="field">沿用已有配比<select id="preset">${options([['','手动填写'],...rows.map(r=>[r.id,r.id])],seed?.id||'')}</select></label>
 <div class="full">
 ${pure?`<div class="formgrid">
 <label class="field">纯相金属<select id="pureMetal">${options(c.elements.map(e=>[e,e+'PS₃']),initialMetal)}</select></label>
 <label class="field">金属位点数<input data-metal="${initialMetal}" type="number" required min="1" step="1" inputmode="numeric" placeholder="按结构填写，如 112" value="${seed?rowSites(seed,c):''}"></label>
 </div>`:`<div class="row-between"><h3>金属原子数</h3><button class="link" id="fillLast">用 ${last} 补足</button></div>
 <div class="metals">${c.elements.map(e=>`<label class="field">${e}<input data-metal="${e}" type="number" min="0" max="${c.metalSites}" step="1" inputmode="numeric" placeholder="0" value="${seed?.counts[e]??''}"></label>`).join('')}</div>`}
 <div class="balance" role="status"><div class="row-between"><strong id="balance"></strong><span id="formula" class="formula"></span></div><div class="track" ${pure?'hidden':''}><i></i></div></div>
 </div>
 <label class="field">${h(first.label)} · 集群<select id="taskCluster">${options(clusterChoices,'')}</select></label>
 <label class="field">记录人<input id="taskActor" maxlength="40" value="${h(actor)}" placeholder="可选，留空记为本机" ${local?'':'readonly'}></label>
 ${canClaim?`<label class="flex full"><input type="checkbox" id="take"> 我来认领第一阶段 · ${h(first.label)}</label>`:''}
 <label class="field full">第一阶段计算目录（可选）<input type="text" id="taskPath" autocomplete="off" spellcheck="false" placeholder="任务所在的工作目录"></label></div>
 <p class="hint">每个编号对应一个组分，自动建立 ${c.stages.length} 个阶段。这里只登记任务，不提交计算。</p>`,
 buttons:'<label class="flex keep"><input type="checkbox" id="more" '+(seed?'checked':'')+'> 连续添加</label><button class="btn" data-close>取消</button>',
 confirm:'添加任务',onConfirm:async()=>{
   const name=$('#taskActor').value.trim(),take=$('#take')?.checked
   if(take&&!name)throw Error('请先填入你的署名，再认领第一阶段。')
   if(inputs.some(el=>!el.checkValidity()))throw Error(pure?'请填写该结构中金属原子的实际数量。':'请填写非负整数，空白按 0 计算。')
   const row=newTask(c,rows,{id:$('#taskId').value,counts:counts(),owner:take?name:'',cluster:$('#taskCluster').value,
     path:$('#taskPath').value})
   await save(row,name,$('#more').checked)
 }})
 const inputs=Array.from(document.querySelectorAll('[data-metal]'))
 const counts=()=>Object.fromEntries(inputs.map(el=>[el.dataset.metal,Number(el.value)]))
 function update(){
   const values=counts(),sum=Object.values(values).reduce((a,b)=>a+b,0),left=c.metalSites-sum
   const invalid=inputs.some(el=>!el.checkValidity())
   if(pure){
     $('#balance').textContent=invalid?'每条记录按超胞实际位点数保存':sum+' 个金属位点 · '+(sum*5)+' 个原子'
     $('#formula').innerHTML=invalid?'':chemistry({counts:values},c)
     return
   }
   $('#balance').textContent=invalid?'请填写非负整数':sum+' / '+c.metalSites+(left>0?' · 还差 '+left:left<0?' · 超出 '+(-left):' · 已配平')
   $('.balance').classList.toggle('warn',invalid||left<0)
   $('.balance .track i').style.width=Math.min(100,Math.max(0,sum*100/c.metalSites))+'%'
   $('#formula').innerHTML=invalid||!sum?'':chemistry({counts:values},c)
 }
 inputs.forEach(el=>el.oninput=()=>{$('#preset').value='';update()})
 if(pure)$('#pureMetal').onchange=e=>{
   inputs[0].dataset.metal=e.target.value
   $('#preset').value='';update()
 }
 $('#preset').onchange=e=>{
   const row=rows.find(r=>r.id===e.target.value)
   if(pure)inputs[0].dataset.metal=$('#pureMetal').value=metalOf(row)
   for(const el of inputs)el.value=row?.counts[el.dataset.metal]??''
   update()
 }
 if(!pure)$('#fillLast').onclick=()=>{
   inputs.at(-1).value=Math.max(0,c.metalSites-inputs.slice(0,-1).reduce((sum,i)=>sum+Number(i.value),0))
   $('#preset').value='';update()
 }
 update();$('#taskId').focus()
}

export function locations(row,c,modal,report){
 modal({title:row.id+' · 计算目录',html:c.stages.map(({key,label})=>{
   const s=row.stages[key]
   return `<section class="locations"><h3>${h(label)}</h3><p class="muted">${h(clusterName(c,s.cluster)||'未指定集群')} · ${h(s.owner||'未分配')}</p>
    <div class="place"><span>计算目录</span><code>${h(s.path||'未填写')}</code><button class="icon" aria-label="复制计算目录" data-copy ${s.path?'':'disabled'}>${icon('copy')}</button></div></section>`
 }).join(''),buttons:'<button class="btn" data-close>关闭</button>'})
 for(const button of document.querySelectorAll('[data-copy]'))button.onclick=async()=>{
   try{await navigator.clipboard.writeText(button.previousElementSibling.textContent);button.innerHTML=icon('check')}
   catch{report('剪贴板不可用，请选中路径手动复制。')}
 }
}
