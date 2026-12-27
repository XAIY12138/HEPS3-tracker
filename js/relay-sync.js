import {activeClusters,escapeHTML as h} from './model.js?v=10'
import {systemKey,systemLabel} from './systems.js?v=10'
import {listPending,clearPending,relayChannel} from './relay-inbox.js?v=10'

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
 const seen=new Set()
 return records.map(entry=>{
   const {id,stage,path}=entry,old=rows.get(id)?.stages[stage],cluster=nodeFor(config,entry)
   const key=id+'/'+stage
   let error=''
   if(data.system?.archived)error='体系已封存'
   else if(!rows.has(id))error='当前体系没有此编号'
   else if(!Object.hasOwn(stages,stage)||!old)error='没有对应阶段'
   else if(!cluster)error='无法匹配计算节点'
   else if(seen.has(key))error='已保留第一条'
   else if(old.path&&normalized(old.path)!==normalized(path))error='已有其他目录，保留原值'
   else if(old.cluster&&old.cluster!==cluster.id&&activeClusters(config).some(c=>c.id===old.cluster))error='已登记其他节点'
   seen.add(key)
   const same=!error&&!!old.path&&old.cluster===cluster.id
   return {entry,cluster,error,same,canSync:!error}
 })
}
// Check the pair together, including after a concurrent GitHub merge.
export function verifySync(state,records){
 if(!records.length||!planSync(state,records).every(item=>item.same))
   throw Error('目录、节点或体系已变化，暂存已保留。请关闭后重新核对。')
}
export function applySync(state,records){
 const plan=planSync(state,records)
 if(!plan.length||plan.some(x=>x.error))throw Error('目录或任务已变化，请重新核对。')
 const changes=new Map()
 for(const {entry,cluster,same} of plan){
   if(same)continue
   const {id,stage,path}=entry
   if(!changes.has(id))changes.set(id,[])
   changes.get(id).push({stage,path,cluster:cluster.id})
 }
 return {...state.data,compositions:state.data.compositions.map(row=>{
   if(!changes.has(row.id))return row
   const next={...row.stages}
   for(const {stage,path,cluster} of changes.get(row.id)){
     next[stage]={...next[stage],path:next[stage].path||path,cluster}
   }
   return {...row,stages:next}
 })}
}

let generation=0
export async function directoryBadge(){
 const badge=document.getElementById('directoryCount')
 if(!badge)return
 const ticket=++generation
 try{
   const entries=await listPending()
   if(ticket!==generation||!badge.isConnected)return
   badge.textContent=String(entries.length)
   badge.hidden=!entries.length
 }catch{
   if(ticket===generation)badge.hidden=true
 }
}
export function watchDirectoryInbox(){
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
 let records
 try{records=await listPending()}catch{return notify('无法读取本机暂存，请允许此网页使用浏览器存储。')}
 if(!valid())return
 if(!records.length){
   modal({title,html:'<h3>暂无待同步的目录</h3><p class="form-note">在工作站的文件管理中，点击收藏星标左侧的「传输数据」。首次接收时请核对窗口里的 8 位码。</p><p class="hint">请在接收目录的同一台电脑、同一浏览器和同一用户配置中打开计算追踪。</p>',buttons:'<button class="btn" data-close>知道了</button>'})
   return
 }
 const plan=planSync(state,records)
 const count=plan.filter(r=>r.canSync).length
 const items=plan.map(({entry:e,cluster,error,same,canSync},i)=>{
    const label=error||(same?'已同步，可清除暂存':'可同步')
    return '<article class="relay-line"><label><input type="checkbox" data-pick="'+i+'" '+(canSync?'checked':'disabled')+'>'+
      '<b>'+h(e.id)+'</b> '+h(stages[e.stage])+' <span class="relay-mark '+(error?'blocked':'')+'">'+h(label)+'</span></label>'+
      '<div class="hint">'+h(e.account)+' · '+h(cluster?.name||e.node)+' · '+h(new Date(e.at).toLocaleString('zh-CN'))+'</div>'+
      '<code>'+h(e.path)+'</code><button type="button" class="link" data-forget="'+i+'">移除暂存</button></article>'
 }).join('')
 modal({title,style:'wide relay-dialog',html:
   '<div class="row-between"><strong>目标体系　'+h(system)+'</strong><span class="tag">'+count+' / '+records.length+' 可处理</span></div>'+
   '<p class="form-note">只填入所选阶段的目录和节点。已有不同目录不会覆盖，保存成功后清除对应暂存。</p>'+
   (multiple?'<label class="relay-system"><input type="checkbox" id="relaySystem">我已核对同编号任务，确认同步到 '+h(system)+'</label>':'')+
   '<div id="relayList">'+items+'</div><p class="hint">不属于这个体系的记录请取消勾选，切换体系后再同步。移除暂存不会删除工作站文件或计算记录。</p>',
   buttons:'<button class="btn" data-close>关闭</button>',confirm:count?'确认同步':'',onConfirm:async()=>{
     const chosen=[...get('relayList').querySelectorAll('[data-pick]:checked:not(:disabled)')].map(el=>plan[Number(el.dataset.pick)])
     if(!chosen.length)throw Error('请先选中目录。')
     if(multiple&&!get('relaySystem').checked)throw Error('请先确认目标体系。')
     const live=await listPending()
     const selected=chosen.map(x=>x.entry)
     if(!valid(true)||!selected.every(e=>live.some(l=>l.nonce===e.nonce&&l.id===e.id&&l.stage===e.stage&&l.path===e.path&&l.account===e.account&&l.node===e.node)))
       throw Error('暂存或目标体系已变化，请关闭后重新核对。')
     const changed=chosen.filter(x=>!x.same).length
     await save(applySync(state,selected),changed,selected)
     try{await clearPending(selected.map(e=>e.nonce))}
     catch{notify('目录已核对，清理暂存失败。再次同步可安全重试。');return}
     directoryBadge()
     notify('已同步 '+changed+' 个目录，已清除 '+selected.length+' 条暂存。')
   }})
 const list=get('relayList')
 function update(){
   const n=list.querySelectorAll('[data-pick]:checked:not(:disabled)').length
   const commit=get('confirm')
   if(commit){commit.textContent='确认同步（'+n+'）';commit.disabled=!n||!!(multiple&&!get('relaySystem').checked)}
 }
 list.onchange=update
 if(multiple)get('relaySystem').onchange=update
 list.onclick=async event=>{
   const btn=event.target.closest('[data-forget]')
   if(!btn||!list.isConnected||list.inert)return
   const item=plan[Number(btn.dataset.forget)].entry
   if(!window.confirm('仅移除 '+item.id+' · '+stages[item.stage]+' 的本机暂存？原始文件和任务不会改变。'))return
   list.inert=true
   if(get('confirm'))get('confirm').disabled=true
   try{
     await clearPending([item.nonce])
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
