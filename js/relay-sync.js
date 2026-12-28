import {activeClusters,escapeHTML as h} from './model.js?v=13'
import {systemKey,systemLabel} from './systems.js?v=13'
import {listPending,clearPending,relayChannel} from './relay-inbox.js?v=13'
import {pullResults,validatedBox,watchResults} from './relay-client.js?v=13'
import {taskBox,restartBox,readBox,removeEntries} from './relay-store.js?v=13'
import {readBatchResult,applyBatchResults,batchFieldState,resultLabel} from './imports.js?v=13'
import {identifyOutput} from './outputs.js?v=13'

const stages={d3bj_600Ry:'结构优化',hse_dos:'HSE_DOS'}
const normalized=path=>(path||'').replace(/\/+$/,'')
function nodeFor(config,{node,path}){
 // Node names and IDs come from the connected private configuration.
 const seg=path.split('/')
 const labels=new Set([node.toLowerCase()])
 if(/^\d+$/.test(node)&&seg[2]?.endsWith(node))labels.add(seg[2].toLowerCase())
 const matches=activeClusters(config).filter(c=>[c.name,c.id,c.short].some(v=>v&&labels.has(String(v).trim().toLowerCase())))
 return matches.length===1?matches[0]:null
}

// The currently selected system is the only destination. Never guess across systems.
export function planSync({config,data},records){
 const rows=new Map(data.compositions.map(row=>[row.id,row]))
 const counts=new Map(),clusters=activeClusters(config)
 const plan=records.map(entry=>{
   const {id,stage,path}=entry,old=rows.get(id)?.stages[stage],cluster=nodeFor(config,entry)
   const key=id+'/'+stage
   let error=''
   if(data.system?.archived)error='体系已封存'
   else if(!rows.has(id))error='当前体系没有此编号'
   else if(!Object.hasOwn(stages,stage)||!old)error='没有对应阶段'
   else if(!cluster)error='无法匹配计算节点'
   else if(entry.issue)error=entry.issue
   if(error)return {entry,key,cluster,error,same:false,canSync:false}
   counts.set(key,(counts.get(key)||0)+1)
   const samePath=normalized(old.path)===normalized(path)
   const fields=Object.entries(entry.values||{}).map(([field,value])=>batchFieldState(old,field,value))
   const same=!!old.path&&samePath&&old.cluster===cluster.id&&fields.every(v=>v==='same')
   const replace=!!(old.path&&!samePath||old.cluster&&old.cluster!==cluster.id||fields.includes('replace'))
   const previousNode=clusters.find(c=>c.id===old.cluster)?.name||old.cluster
   return {entry,key,cluster,error,same,canSync:true,replace,old,previousNode}
 })
 for(const item of plan)item.alternatives=counts.get(item.key)>1
 return plan
}
// Check the pair together, including after a concurrent GitHub merge.
export function verifySync(state,records){
 if(!records.length||!planSync(state,records).every(item=>item.same&&!item.alternatives))
   throw Error('目录、结果、节点或体系已变化，暂存已保留。请关闭后重新核对。')
}
// Replacement is a local, per-entry choice in this dialog. A workstation
// packet cannot grant itself permission to overwrite any saved value.
export function applySync(state,records,replacements=new Set()){
 const plan=planSync(state,records)
 if(!plan.length||plan.some(x=>x.error))throw Error('目录或任务已变化，请重新核对。')
 if(plan.some(x=>x.alternatives))throw Error('同一组分的同一阶段只能选择一条记录。')
 if(plan.some(x=>x.replace&&!replacements.has(x.entry)))throw Error('请先核对差异并选择是否使用本次数据。')
 const changes=new Map(),results=[]
 for(const {entry,cluster,same} of plan){
   if(same)continue
   const {id,stage,path}=entry
   if(entry.values)results.push({id,stage,values:entry.values})
   if(!changes.has(id))changes.set(id,[])
   changes.get(id).push({stage,path,cluster:cluster.id})
 }
 const data={...state.data,compositions:state.data.compositions.map(row=>{
   if(!changes.has(row.id))return row
   const next={...row.stages}
   for(const {stage,path,cluster} of changes.get(row.id)){
     next[stage]={...next[stage],path:normalized(next[stage].path)===normalized(path)?next[stage].path:path,cluster}
   }
   return {...row,stages:next}
 })}
 return results.length?applyBatchResults(state.config,data,results):data
}

// Reuse the same validation and plot builder as drag-and-drop. Unnumbered
// outputs inherit only the ID explicitly submitted by the paired workstation.
export async function prepareResults({config,data},records){
 const rows=new Map(data.compositions.map(row=>[row.id,row]))
 const results=[]
 for(const record of records){
   const entry={...record},row=rows.get(entry.id)
   results.push(entry)
   if(!row||!row.stages[entry.stage]||!entry.file)continue
   try{
     const {file,id,stage}=entry
     if(/^lx.*\.out$/i.test(file.name))throw Error('已排除 LX 调度日志。请在工作站重新选择计算输出。')
     const hint=identifyOutput(file.name)
     if((hint.id&&hint.id!==id)||(hint.stage&&hint.stage!==stage))throw Error('文件与组分或阶段不符')
     const input=/^(?:HEPS3[_-])?\d/i.test(file.name)?file:new File([file],id+'_'+file.name)
     const parsed=await readBatchResult(input,config,rows)
     if(parsed.id!==id||parsed.stage!==stage)throw Error('文件与组分或阶段不符')
     entry.values=parsed.values
     entry.warnings=parsed.warnings
     entry.review=parsed.requiresReview||Object.entries(entry.values).some(([key,v])=>
       batchFieldState(row.stages[stage],key,v)==='replace')
     if(stage==='hse_dos'&&(!entry.values.dos||entry.values.gapEv==null))entry.review=true
     entry.summary=Object.entries(entry.values).map(([key,v])=>resultLabel(key,v)).join(' · ')
   }catch(error){entry.issue=error.message||'文件解析失败，保留暂存'}
 }
 return results
}
async function pendingResults(){
 const [old,current]=await Promise.all([listPending(),validatedBox(taskBox)])
 return [...old,...current].sort((a,b)=>a.at-b.at)
}
async function clearResults(nonces){
 await Promise.all([clearPending(nonces),removeEntries(taskBox,nonces)])
}
let generation=0
export async function directoryBadge(){
 const ticket=++generation
 try{
   const [old,tasks,restarts]=await Promise.all([listPending(),readBox(taskBox),readBox(restartBox)])
   if(ticket!==generation)return
   for(const [id,count] of [['directoryCount',old.length+tasks.length],['restartCount',restarts.length]]){
     const badge=document.getElementById(id)
     if(!badge)continue
     badge.textContent=String(count)
     badge.hidden=!count
   }
 }catch{
   if(ticket===generation)for(const id of ['directoryCount','restartCount']){
     const badge=document.getElementById(id)
     if(badge)badge.hidden=true
   }
 }
}
export function watchDirectoryInbox(notify){
 watchResults(directoryBadge,notify)
 window.addEventListener('focus',directoryBadge)
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)directoryBadge()})
 try{
   const events=new BroadcastChannel(relayChannel)
   events.onmessage=directoryBadge
 }catch{/* The button still reads the inbox on demand. */}
}
const get=id=>document.getElementById(id)
export async function directoryDialog({state,modal,notify,valid,save,multiple,report}){
 const title='同步数据',system=systemLabel(systemKey(state.config))
 let records,notice=''
 try{
   const pulled=await pullResults()
   if(pulled.failure)notice=pulled.failure.message
   else if(pulled.conflict)notice='同一任务有多个版本，请选择要同步的那一条。'
   else if(pulled.offline)notice='暂时未连接到本机工作站，已接收的内容仍可同步。'
   records=await prepareResults(state,await pendingResults())
 }catch(error){return notify(error.message||'无法读取本机暂存，请允许此网页使用浏览器存储。')}
 if(!valid())return
 if(!records.length){
   modal({title,html:'<h3>暂无待同步的目录或结果</h3><p>'+h(notice)+'</p><p class="form-note">在工作站的文件管理中，点击收藏星标左侧的「传输数据」。首次接收时请核对窗口里的 8 位码。</p><p class="hint">请在接收目录的同一台电脑、同一浏览器和同一用户配置中打开计算追踪。</p>',buttons:'<button class="btn" data-close>知道了</button>'})
   return
 }
 const plan=planSync(state,records)
 const count=plan.filter(r=>r.canSync).length
 // Keep alternative versions next to one another, in arrival order.
 const groups=new Map()
 for(const item of plan){
   if(!groups.has(item.key))groups.set(item.key,[])
   groups.get(item.key).push(item)
 }
 const items=[...groups.values()].map(group=>group.map(item=>{
    const {entry:e,cluster,error,same,canSync,old,previousNode,replace,alternatives}=item
    const i=plan.indexOf(item)
    const label=error||(replace?'有差异':same?'已同步，可清除暂存':alternatives?'请选择一条':e.review?'请核对后勾选':'可同步')
    const title='<b>'+h(e.id)+'</b> '+h(stages[e.stage])+' <span class="relay-mark '+(error?'blocked':replace?'relay-diff':'')+'">'+h(label)+'</span>'
    const checked=canSync&&!alternatives&&(!e.review||same)
    const header=replace?'<div class="relay-heading">'+title+'</div>':
      '<label><input type="checkbox" data-pick="'+i+'" '+(canSync?(checked?'checked':''):'disabled')+'>'+title+'</label>'
    const info=h(e.account)+' · '+h(cluster?.name||e.node)+' · '+h(new Date(e.at).toLocaleString('zh-CN'))
    const results=e.file?'<div class="relay-output"><b>'+h(e.summary||'')+'</b><div class="hint">'+h(e.file.name)+'</div>'+
        (e.warnings||[]).map(text=>'<div class="hint">'+h(text)+'</div>').join('')+'</div>':''
    let contents='<div class="hint">'+info+'</div><code>'+h(e.path)+'</code>'+results
    if(replace){
      const previous=Object.keys(e.values||{}).filter(key=>old[key]!=null).map(key=>resultLabel(key,old[key])).join(' · ')
      contents='<div class="relay-compare"><div><strong>原有记录</strong><div class="hint">'+h(previousNode||'未登记节点')+
        '</div><code>'+h(old.path||'未登记目录')+'</code><div class="relay-output">'+h(previous)+'</div></div>'+
        '<div><strong>本次传输</strong>'+contents+'</div></div>'+
        '<div class="relay-choice" role="radiogroup" aria-label="'+h(e.id+' '+stages[e.stage])+'">'+
        '<label><input type="radio" name="resolution-'+i+'" data-keep="'+i+'" checked>保留原有数据</label>'+
        '<label><input type="radio" name="resolution-'+i+'" data-pick="'+i+'">使用本次数据</label></div>'
    }
    return '<article class="relay-line">'+header+contents+
      '<button type="button" class="link" data-forget="'+i+'">移除暂存</button></article>'
 }).join('')).join('')
 modal({title,style:'wide relay-dialog',html:
   '<div class="row-between"><strong>目标体系　'+h(system)+'</strong><span class="tag">'+count+' / '+records.length+' 可处理</span></div>'+
   (notice?'<p class="hint">'+h(notice)+'</p>':'')+
   '<p class="form-note">有差异时默认保留原值。选择「使用本次数据」并确认后，只更新目录、节点和本次传入的结果，保留负责人和手动状态。每个阶段可选一条，保存成功才清除所选暂存。重启文件请到晶格工坊同步。</p>'+
   (multiple?'<label class="relay-system"><input type="checkbox" id="relaySystem">我已核对同编号任务，确认同步到 '+h(system)+'</label>':'')+
   '<div id="relayList">'+items+'</div><p class="hint">不属于这个体系的记录请取消勾选，切换体系后再同步。移除暂存不会删除工作站文件或计算记录。</p>',
   buttons:'<button class="btn" data-close>关闭</button>',confirm:count?'确认同步':'',onConfirm:async()=>{
     const chosen=[...get('relayList').querySelectorAll('[data-pick]:checked:not(:disabled)')].map(el=>plan[Number(el.dataset.pick)])
     if(!chosen.length)throw Error('请先选中目录。')
     if(multiple&&!get('relaySystem').checked)throw Error('请先确认目标体系。')
     const live=await pendingResults()
     const selected=chosen.map(x=>x.entry)
     if(!valid(true)||!selected.every(e=>live.some(l=>l.nonce===e.nonce&&l.id===e.id&&l.stage===e.stage&&l.path===e.path&&l.account===e.account&&l.node===e.node)))
       throw Error('暂存或目标体系已变化，请关闭后重新核对。')
     const changed=chosen.filter(x=>!x.same).length
     const replacements=new Set(chosen.filter(x=>x.replace).map(x=>x.entry))
     await save(applySync(state,selected,replacements),changed,selected)
     try{await clearResults(selected.map(e=>e.nonce))}
     catch{notify('目录已核对，清理暂存失败。再次同步可安全重试。');return}
     directoryBadge()
     notify('已同步 '+changed+' 项，已清除 '+selected.length+' 条暂存。')
   }})
 const list=get('relayList')
 function update(){
   const n=list.querySelectorAll('[data-pick]:checked:not(:disabled)').length
   const commit=get('confirm')
   if(commit){commit.textContent='确认同步（'+n+'）';commit.disabled=!n||!!(multiple&&!get('relaySystem').checked)}
 }
 list.onchange=event=>{
   const input=event.target
   if(input.matches('[data-pick]')&&input.checked){
     const item=plan[Number(input.dataset.pick)]
     for(const other of list.querySelectorAll('[data-pick]:checked')){
       if(other===input||plan[Number(other.dataset.pick)].key!==item.key)continue
       const keep=list.querySelector('[data-keep="'+other.dataset.pick+'"]')
       if(keep)keep.checked=true
       else other.checked=false
     }
   }
   update()
 }
 if(multiple)get('relaySystem').onchange=update
 list.onclick=async event=>{
   const btn=event.target.closest('[data-forget]')
   if(!btn||!list.isConnected||list.inert)return
   const item=plan[Number(btn.dataset.forget)].entry
   if(!window.confirm('仅移除 '+item.id+' · '+stages[item.stage]+' 的本机暂存？原始文件和任务不会改变。'))return
   list.inert=true
   if(get('confirm'))get('confirm').disabled=true
   try{
     await clearResults([item.nonce])
     directoryBadge()
     if(!list.isConnected)return
     btn.closest('article').remove()
     const remaining=list.querySelectorAll('article').length
     if(!remaining)get('dialog').close()
     else list.closest('.modal-body').querySelector('.tag').textContent='剩余 '+remaining+' 条'
   }catch{if(list.isConnected)report('未能移除，请重试。')}
   finally{if(list.isConnected){list.inert=false;update()}}
 }
 update()
}
