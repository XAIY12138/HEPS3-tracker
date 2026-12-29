import {workflowView,storedWorkflowData} from './model.js?v=16'
import {audit,changeStatus,statusChoices} from './tasks.js?v=16'

// Only one row changes. Keep the original legacy stage and run the same claim
// and audit checks as the editor without traversing unrelated DOS curves here.
function apply(raw,id,key,status,actor){
 if(raw.data.system?.archived)throw Error('该体系已封存。')
 const rows=raw.data.compositions,index=rows.findIndex(r=>r.id===id)
 if(index<0)throw Error('找不到这个组分，请刷新。')
 const original={config:raw.config,data:{...raw.data,compositions:[rows[index]]}}
 const view=workflowView(original)
 const next=changeStatus(view,id,key,status,actor)
 if(next===view.data)return null
 const audited=audit(view.config,view.data,next,actor||'本机')
 const updated=storedWorkflowData(original,view,audited).compositions[0]
 const event=updated.history.find(h=>!rows[index].history?.some(prev=>prev.id===h.id))
 if(!event)throw Error('未能记录状态修改，请核对系统时间。')
 const compositions=rows.slice()
 compositions[index]=updated
 return {snapshot:{...raw,data:{...raw.data,compositions}},item:{id,key,status,event:event.id}}
}

function completed(data,items){
 const rows=new Map(data.compositions.map(r=>[r.id,r]))
 return items.every(item=>rows.get(item.id)?.history?.some(h=>h.id===item.event))
}
function validItem(item){
 return item&&typeof item.id==='string'&&/^\d+(\.\d+)?$/.test(item.id)&&
   typeof item.key==='string'&&/^[a-zA-Z][\w-]*$/.test(item.key)&&
   statusChoices.some(([key])=>item.status===key)&&typeof item.event==='string'&&/^[a-f0-9-]{36}$/.test(item.event)
}
export function guardData(data){
 if(/(?:github_pat_|gh[pousr]_)[a-zA-Z0-9_]{20,}/.test(JSON.stringify(data)))
   throw Error('检测到疑似 GitHub 令牌，已停止保存。请检查浏览器是否误填了登录信息。')
}

// Each queue belongs to exactly one connection and one system. During a write,
// later clicks build on its immutable target, never on its eventual reply.
// GitHubStore merges those later deltas against the latest confirmed remote
// snapshot, so concurrent fields are preserved and conflicting edits stop.
export function createStatusQueue({client,actor,storage,readInProgress,onSaved=()=>{},onChange=()=>{},delay=240}){
 const scope=client.statusScope&&actor?'heps3-status-v1/'+JSON.stringify([client.statusScope,actor]):''
 let items=[],base,target,batch,revision,timer,running,error,recovery,stopped=false,volatile=false
 function remember(){
   if(!scope)return
   try{
     if(items.length)storage.setItem(scope,JSON.stringify({revision,items}))
     else storage.removeItem(scope)
     volatile=false
   }catch{volatile=true}
 }
 function recover(raw){
   if(!scope||items.length||stopped)return null
   let record
   try{record=JSON.parse(storage.getItem(scope)||'null')}catch{volatile=true;return null}
   if(!record||!Array.isArray(record.items)||!record.items.length||!record.items.every(validItem))return null
   const left=record.items.filter(item=>!completed(raw.data,[item]))
   if(!left.length){remember();return null}
   // Never send restored data automatically. A different source revision
   // requires manual reconciliation instead of replay against a newer task.
   recovery={stale:true,items:left}
   error=Error('数据版本已变化，之前的状态未自动提交。请核对后使用最新数据。')
   if(record.revision!==client.statusRevision)return null
   try{
     const replay=[]
     let view=raw
     for(const op of left){
       const step=apply(view,op.id,op.key,op.status,actor)
       if(!step)return null
       replay.push(step.item)
       view=step.snapshot
     }
     base=raw;target=view;revision=record.revision;items=replay
     recovery=null
     error=Error('发现上次未确认的状态，核对后可重试保存。')
     remember()
     return view
   }catch{return null}
 }
 function enqueue(raw,id,key,status,signature=actor){
   if(stopped||items.length&&raw!==target)throw Error('当前数据源已变化，请重新核对。')
   if(recovery)throw error
   const step=apply(raw,id,key,status,scope?actor:signature)
   if(!step)return raw
   if(!items.length){base=raw;revision=client.statusRevision}
   target=step.snapshot
   items.push(step.item)
   remember()
   if(!error&&!running&&!timer)timer=setTimeout(()=>flush().catch(()=>{}),delay)
   onChange()
   return target
 }
 async function drain(){
   const read=readInProgress?.()
   if(read)await read.catch(()=>{}) // The directory check reports its own error.
   while(items.length&&!stopped){
     // Retain a failed batch (including event IDs) until its outcome is known.
     batch??={to:target,ops:items.slice()}
     const {to,ops}=batch
     const ids=[...new Set(ops.map(op=>'['+op.id+']'))].join(' ')
     guardData(to.data)
     // Let input events through between the safety scan and snapshot cloning.
     if(globalThis.scheduler?.yield)await globalThis.scheduler.yield()
     if(stopped)return
     // A rapid A → B → A can look unchanged to a three-way merge. Stop
     // before committing if a collaborator set that stage to a third value.
     const last=new Map(ops.map(op=>[op.id+'/'+op.key,op]))
     const verify=data=>{
       const rows=new Map(data?.compositions?.map(r=>[r.id,r]))
       for(const {id,key,status} of last.values()){
         if(rows.get(id)?.stages[key]?.status!==status)
           throw Error('组分 ['+id+'] 的状态未能确认，请核对最新数据。')
       }
     }
     const result=await client.save(base.data,to.data,'update status '+ids,verify,{background:true,version:base.version})
     if(stopped)return
     verify(result?.data)
     const confirmed=result.matchesNext?to:{...to,...result}
     items.splice(0,ops.length)
     batch=null
     // Keep the visible base until the last batch. Only advance the local
     // revision used for optimistic locking of the next filesystem write.
     base={...to,version:confirmed.version}
     revision=client.statusRevision
     remember()
     if(!items.length){
       base=target=null
       onSaved(confirmed)
     }
     onChange()
   }
 }
 function flush(){
   clearTimeout(timer);timer=null
   if(stopped)return Promise.reject(Error('已断开连接，请重新登录。'))
   if(error)return Promise.reject(error)
   if(running)return running
   if(!items.length)return Promise.resolve()
   running=drain().catch(err=>{
     if(!stopped){error=err;onChange()}
     throw err
   }).finally(()=>{running=null})
   return running
 }
 function retry(){
   if(recovery)return Promise.reject(error)
   error=null
   onChange()
   return flush()
 }
 function discard(){
   if(stopped||running)throw Error('还有状态正在保存，请稍后重试。')
   clearTimeout(timer);timer=null
   base=target=batch=error=recovery=null;items=[]
   remember()
   onChange()
 }
 function stop(){
   stopped=true
   clearTimeout(timer)
 }
 return {enqueue,flush,retry,stop,discard,recover,
   get pending(){return recovery?.items||items.slice()},
   get error(){return error},get recovery(){return recovery},get volatile(){return volatile}}
}
