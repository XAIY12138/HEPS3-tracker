
import {validateData,escapeHTML as h,toCSV,nextStage,workflowView,storedWorkflowData} from './model.js?v=14'
import {systemKey,systemLabel,isPure,parseElements} from './systems.js?v=14'
import {restartSync} from './restart-sync.js?v=14'
import {registerInputs} from './register.js?v=14'
import {demo} from './demo.js?v=14'
import {directoryBadge,watchDirectoryInbox,directoryDialog,verifySync} from './relay-sync.js?v=14'
import {icon} from './icons.js?v=14'
import {GitHubStore} from './github.js?v=14'
import {editRow} from './editor.js?v=14'
import {importCompositions,importResults} from './imports.js?v=14'
import {importGaps} from './gaps.js?v=14'
import {audit,addTask,locations,statusChoices} from './tasks.js?v=14'
import {createStatusQueue,guardData} from './status-queue.js?v=14'
import {boardRepo,boardStore} from './board.js?v=14'
import {$,chemistry,renderStats,renderTable,filterOptions,selectedRows,renderAnalysis} from './views.js?v=14'

let snapshot,state,axis,metric,store,mode,filtered=[],f,timer,saving=false
const sourceNames={demo:'演示数据',board:'公开进度',github:'GitHub 私有库',local:'本机私有数据'}
let frame=$('#converter')
let systems=[],switching=false,port,storeCanWrite=false
const shared=()=>mode==='github'
const currentKey=()=>systemKey(state.config)
const archived=()=>!!state.data.system?.archived
const locked=()=>archived()||!!store?.legacy
let actor='',nickname='',writable=false,checkedAt=0,checking=null,pending=null,publicRepo=''
const dialog=$('#dialog')
const workshopInbox=restartSync({modal,report,notify,refresh:directoryBadge})
watchDirectoryInbox(notify)
const localKey=document.querySelector('meta[name=local-session]')?.content
function localStore(key=''){
 let systems=[]
 async function request(body){
   const url='/__data'+(!body&&key?'?system='+encodeURIComponent(key):'')
   const reply=await fetch(url,{method:body?'POST':'GET',headers:{'X-HEPS3':localKey,'Content-Type':'application/json'},body:body&&JSON.stringify({...body,systemKey:key}),cache:'no-store',redirect:'error',credentials:'omit'})
   if(!reply.ok)throw Error(({409:'体系已存在或数据版本已变化，请刷新后再试。',403:'当前体系只读或无权修改。',423:'数据被锁定，请刷新后重试。',413:'数据超出本地写入上限。'})[reply.status]||'无法访问本机私有数据，请检查启动窗口和数据文件。')
   const value=await reply.json()
   if(body?.action==='create'||body?.action==='createPure')return value.key
   validateData(value.config,value.data)
   key=systemKey(value.config)
   systems=value.systems||[{key,legacyBatch:0}]
   return value
 }
 return {load:()=>request(),save:(_,data,_message,_verify,{version=snapshot.version}={})=>request({data,version}),clear:()=>{},
   get systems(){return systems},openSystem:localStore,
   createPureSystem:()=>request({action:'createPure'}),
   createSystem:(elements,metalSites)=>request({action:'create',elements,metalSites}),
   setArchived:archived=>request({action:'archive',archived,version:statusAck?.version??snapshot.version})}
}
function notify(message){
 clearTimeout(timer);$('#toast').textContent=message;$('#toast').hidden=false
 timer=setTimeout(()=>{$('#toast').hidden=true},4200)
}
// Quick edits never enter the modal's global saving/inert state. Keep server
// acknowledgements separate from a poll, especially while a form is open.
let statusQueue,statusAck,noticeTimer,analysisTimer,inboxRead
const notice=document.createElement('div')
notice.id='statusSave'
notice.hidden=true
notice.innerHTML='<span role="status" aria-live="polite"></span><button class="link" hidden>查看</button>'
document.body.append(notice)
notice.querySelector('button').onclick=reviewStatus
notice.querySelector('button').title='查看未确认的状态更改'
function warnBeforeExit(event){
 event.preventDefault()
 event.returnValue=''
}
function markSaving(){
 const list=statusQueue?.pending||[]
 const keys=new Set(list.map(op=>op.id+'/'+op.key))
 for(const el of document.querySelectorAll('#rows .pill[data-write]')){
   delete el.dataset.write;el.removeAttribute('aria-description')
 }
 if(!keys.size)return
 for(const el of document.querySelectorAll('#rows .pill[data-id]')){
   if(!keys.has(el.dataset.id+'/'+el.dataset.stage))continue
   el.dataset.write=statusQueue.error?'error':'pending'
   el.setAttribute('aria-description',statusQueue.error?'状态未保存，请查看提示':'状态正在后台保存')
 }
}
function showWrites(saved=false){
 clearTimeout(noticeTimer)
 const n=statusQueue?.pending.length||0
 const failed=!!statusQueue?.error
 if(n)window.addEventListener('beforeunload',warnBeforeExit)
 else window.removeEventListener('beforeunload',warnBeforeExit)
 markSaving()
 notice.hidden=!n&&!saved
 notice.dataset.state=failed?'error':n?'pending':'success'
 notice.querySelector('button').hidden=!failed
 notice.querySelector('span').textContent=n?
   (failed?n+' 项状态未确认':'正在保存 '+n+' 项状态')+(statusQueue.volatile?' · 请勿刷新':''):
   (saved?(shared()?'已保存到私有库':'已保存到本机'):'')
 if(saved)noticeTimer=setTimeout(()=>{notice.hidden=true},1800)
}
function startWrites(client){
 statusQueue?.stop()
 statusQueue=statusAck=inboxRead=null
 if(storeCanWrite&&!client?.legacy){
   let storage
   if(shared())try{storage=window.sessionStorage}catch{}
   const q=createStatusQueue({client,actor,storage,readInProgress:()=>inboxRead,
     onChange:()=>{if(statusQueue===q&&q.pending.length)showWrites()},
     onSaved:value=>{
       if(statusQueue!==q||store!==client)return
       checkedAt=Date.now()
       if(dialog.open||saving)statusAck=value
       else applySnapshot(value)
       syncLabel()
       showWrites(true)
     }})
   statusQueue=q
   const restored=writable&&q.recover(snapshot)
   if(restored)useSnapshot(restored)
 }
 showWrites()
}
function reviewStatus(){
 const q=statusQueue,client=store
 if(!q?.error||dialog.open||switching||saving)return
 const reason=q.error.message.replace(/\.stages\.([\w-]+)\.status/g,(_,key)=>
   ' 的 '+(state.config.stages.find(s=>s.key===key)?.label||key)+' 状态')
 const items=q.pending.map(({id,key,status})=>{
   const stage=state.config.stages.find(s=>s.key===key)?.label||key
   const label=statusChoices.find(([k])=>k===status)?.[1]||status
   return '<li><code>'+h(id)+'</code> · '+h(stage)+' · <strong>'+h(label)+'</strong></li>'
 }).join('')
 modal({title:'状态尚未确认',html:'<p class="write-reason">'+h(reason)+'</p><ol class="write-items">'+items+'</ol>'+
   '<p class="hint">列表按操作顺序显示。关闭此窗口会保留待保存的更改。</p>',
   buttons:'<button class="link remove" id="discardStatus">放弃本地更改…</button>'+
     '<button class="btn" data-close>关闭</button>'+(q.recovery?'':'<button class="btn primary" id="retryStatus">重试保存</button>')})
 if($('#retryStatus'))$('#retryStatus').onclick=()=>{
   dialog.close()
   q.retry().catch(()=>{}) // onChange keeps the error visible and actionable.
 }
 $('#discardStatus').onclick=()=>{
   modal({title:'使用最新数据？',html:'<p>将重新读取当前体系并放弃这 '+q.pending.length+' 项本地状态更改。已写入的记录会保留。读取失败时，本地更改也会保留。</p>',
     confirm:'放弃并重新读取',onConfirm:async()=>{
       const value=await client.load()
       if(client!==store||q!==statusQueue)return
       q.discard()
       pending=statusAck=null;checkedAt=Date.now()
       useSnapshot(value)
       if(!state.config.elements.includes(axis))axis=state.config.elements[0]
       dialog.close();render();showWrites()
       notify('已重新读取最新数据')
     }})
 }
}
async function finishStatuses(){
 const q=statusQueue
 if(!q?.pending.length)return
 try{await q.flush()}
 catch{throw Error('还有未确认的状态。请关闭窗口，点击“查看”核对或重试。')}
 if(q!==statusQueue)throw Error('数据源已切换，请重新核对。')
}
function confirmExit(){
 if(!statusQueue?.pending.length)return true
 const hint=shared()&&!statusQueue.volatile?'可在此标签页重新连接相同账号和体系后核对。':'未保存的状态可能丢失。'
 return window.confirm('还有状态未确认。'+hint+'仍要断开当前连接吗？')
}
function report(text){$('#message').textContent=text}
function modal({title,html,style='',buttons,confirm,onConfirm}){
 dialog.className=style
 dialog.innerHTML=`<div class="modal-head"><h2 id="modalTitle">${h(title)}</h2><button class="icon plain" aria-label="关闭窗口" data-close>${icon('close',20)}</button></div>
 <div class="modal-body">${html}</div><div role="alert" id="message"></div><div class="modal-end">${buttons||'<button class="btn" data-close>取消</button>'}${confirm?'<button class="btn primary" id="confirm">'+h(confirm)+'</button>':''}</div>`
 const close=()=>{if(!saving)dialog.close()}
 dialog.querySelectorAll('[data-close]').forEach(btn=>btn.onclick=close)
 dialog.oncancel=e=>{e.preventDefault();close()}
 dialog.onclose=()=>{
   if(dialog.open)return
   dialog.replaceChildren()
   if(statusAck&&!statusQueue?.pending.length){
     const value=statusAck;statusAck=null
     applySnapshot(value)
   }
   if(pending&&!statusQueue?.pending.length){applySnapshot(pending);pending=null}
   autoRefresh()
 }
 if(confirm&&onConfirm)$('#confirm').onclick=async()=>{
   if(saving)return
   report('');saving=true
   const btn=$('#confirm'),body=$('.modal-body')
   btn.disabled=true;btn.textContent='处理中…'
   try{
     const pending=onConfirm()
     body.inert=true
     await pending
   }catch(e){report(e.message||'操作失败，请重试。')}
   finally{saving=false;btn.disabled=false;btn.textContent=confirm;body.inert=false}
 }
 if(!dialog.open)dialog.showModal()
}
function reset(){
 f={stage:'',status:'',element:'',cluster:'',owner:'',query:'',unfinished:false,sort:'id',dir:1}
 $('#query').value='';$('#unfinished').checked=false
 $('#filters').innerHTML=filterOptions(state.config,f,state.data.compositions,mode)
}
function useSnapshot(value){
 snapshot=value
 state=workflowView(value)
 writable=storeCanWrite&&!locked()
}
function setSource(next,client,payload,identity,keepSystems=false){
 validateData(payload.config,payload.data,{publicView:next==='board'})
 if(!keepSystems){
   systems=[]
   if(shared()||mode==='local'){
     port?.close();port=null
     // Disconnecting must discard converted inputs immediately.
     const clean=frame.cloneNode(false)
     clean.removeAttribute('src')
     clean.addEventListener('load',connectWorkshop)
     frame.replaceWith(clean);frame=clean
   }
 }
 if(client!==store)store?.clear()
 mode=next;store=client
 storeCanWrite=mode==='local'||!!identity?.writable
 useSnapshot(payload)
 if(mode==='local')systems=client.systems
 actor=mode==='local'?nickname:identity?.login||''
 checking=pending=null;checkedAt=Date.now()
 startWrites(client)
 metric="gap"
 axis=state.config.elements.includes('Co')?'Co':state.config.elements[0]
 reset();$('#filters').hidden=true
 render()
 if(!keepSystems&&next==='github')client.listSystems().then(list=>{
   if(client===store&&!switching){systems=list;renderSystems()}
 }).catch(()=>{if(client===store)notify('已打开默认体系，其他体系列表读取失败，请点击刷新。')})
}
function applySnapshot(value){
 if(value===snapshot)return
 const configChanged=JSON.stringify(snapshot.config)!==JSON.stringify(value.config)
 if(!configChanged&&(mode==='local'?value.version===snapshot.version:JSON.stringify(snapshot.data)===JSON.stringify(value.data)))return
 useSnapshot(value)
 if(configChanged){axis=state.config.elements[0];reset()}
 render()
}
function syncLabel(error=false){
 const el=$('#sync')
 if(!el)return
 el.classList.toggle('warn',error)
 el.textContent=error?'刷新失败 · 保留上次数据':(mode==='local'?'本机读取':mode==='board'?'公开摘要':'同步')+' '+new Date(checkedAt).toLocaleTimeString('zh-CN',{hour12:false})
}
async function refresh(manual=false){
 if(!store||checking||saving||dialog.open||switching)return
 if(statusQueue?.pending.length){
   if(manual){
     if(statusQueue.error)return reviewStatus()
     notify('状态正在保存，完成后会自动更新。')
   }
   return
 }
 const client=store,base=state
 checking=client
 try{
   const value=await (client.poll?client.poll():client.load())
   if(client!==store||base!==state||statusQueue?.pending.length)return
   if(client.systems&&JSON.stringify(client.systems)!==JSON.stringify(systems)){
     systems=client.systems;renderSystems()
   }
   checkedAt=Date.now()
   if(value){
     if(dialog.open||saving)pending=value
     else applySnapshot(value)
   }
   syncLabel()
   if(manual)notify('数据已刷新')
 }catch(e){
   if(client!==store)return
   checkedAt=Date.now();syncLabel(true)
   if(manual)notify(e.message)
 }finally{if(checking===client)checking=null}
}
function autoRefresh(){
 if(!document.hidden&&Date.now()-checkedAt>=({local:8000,github:20000,board:90000}[mode]??Infinity))refresh()
}
setInterval(autoRefresh,1000)
document.addEventListener('visibilitychange',autoRefresh)
window.addEventListener('focus',autoRefresh)
function draw(changedId=''){
 const c=state.config
 filtered=selectedRows(state.data.compositions,c,f)
 renderTable(c,filtered,f,axis,mode,writable,changedId)
 markSaving()
 clearTimeout(analysisTimer)
 if(changedId)analysisTimer=setTimeout(()=>renderAnalysis(state.config,filtered,axis,metric),280)
 else renderAnalysis(c,filtered,axis,metric)
 const active=['stage','status','cluster','element','owner'].filter(k=>f[k]).length
 const button=$('#filterToggle')
 button.innerHTML=icon('filter')+'筛选'+(active?' · '+active:'')
 button.classList.toggle('active',!!active||!$('#filters').hidden)
 button.setAttribute('aria-expanded',!$('#filters').hidden)
}
function render(){
 const c=state.config,rows=state.data.compositions
 const limited=mode==='demo'||mode==='board'
 $('#source').innerHTML=icon(limited?'db':'lock')+(limited?'连接私有库':sourceNames[mode])+icon('down',14)
 $('#intro').innerHTML=`<div><div class="hero-title"><h1>计算总览</h1><span class="tag">${mode==='demo'?'虚构演示 · 只读':mode==='board'?'公开进度 · 只读':mode==='local'?'仅本机':writable?'共享任务':'私有库 · 只读'}</span></div>
 <p class="muted">${isPure(c)?'单金属 MPS₃ · 各结构按实际位点数记录':c.elements.join(' · ')+'<span> / </span>'+c.metalSites+' 个金属位点'}<span> / </span>${c.stages.length} 个阶段</p></div>
 <div class="action-stack"><div class="actions">
 <button id="directorySync" class="btn" title="同步工作站目录、优化耗时、磁矩、带隙与总 DOS">${icon('refresh')}同步数据<span class="tag" id="directoryCount" hidden></span></button>
 <button id="batchResults" class="btn" title="混合拖入 .out 与 .dos，按编号批量录入结果">${icon('import')}批量录入</button>
 <button id="gaps" class="btn" title="拖入 CP2K curve.dos，预览总态密度曲线">${icon('curve')}带隙与总 DOS</button>
 <button id="export" class="btn">${icon('export')}导出 CSV</button>
 ${mode==='board'?'':'<button id="import" class="btn" title="也可以直接拖入 .vasp 或 CSV 文件">'+icon('import')+'导入组分</button>'}
 <button id="add" class="btn primary" ${writable?'':'title="连接可写的私有数据仓库后添加"'}>${icon('plus')}添加任务</button></div>
 ${store?`<div class="sync-line">
 ${limited?'':`<button class="link" id="me" title="${mode==='local'?'设置本机署名':'当前 GitHub 账号'}">${icon('person',14)}${h(actor||'设置署名')}</button>`}
 <span id="sync" role="status"></span><button id="refresh" class="link" title="刷新数据" aria-label="刷新数据">${icon('refresh',14)}</button></div>`:''}</div>`
 syncLabel()
 directoryBadge()
 $('#filters').innerHTML=filterOptions(c,f,rows,mode)
 $('#query').placeholder=limited?'搜索组分编号或元素':'编号、负责人、节点或路径'
 $('#query').setAttribute('aria-label',$('#query').placeholder)
 $('#foot').textContent=mode==='demo'?'示例数据仅供体验，不包含科研记录。':sourceNames[mode]+' · 计算状态由你手动确认'
 $('#clusters').hidden=mode==='board'
 $('#analysis').classList.toggle('solo',mode==='board')
 renderSystems()
 showWorkshop()
 renderStats(c,rows)
 draw()
}
function renderSystems(){
 const active={key:currentKey(),legacyBatch:store?.legacy?store.batch:0}
 const items=[...systems]
 if(!items.some(s=>systemValue(s)===systemValue(active)))items.unshift(active)
 if(!items.some(s=>s.key==='pure'))items.push({key:'pure',legacyBatch:0})
 const choices=items.map(item=>'<option value="'+h(systemValue(item))+'"'+(systemValue(item)===systemValue(active)?' selected':'')+'>'+h(systemLabel(item.key))+(item.legacyBatch?' · 旧清单 '+item.legacyBatch+'（只读）':'')+'</option>').join('')
 const create=storeCanWrite?'<option value="new">＋ 新增体系</option>':''
 const html='<label class="batch-switch">组成元素<select data-system-select '+(!store?.openSystem||switching?'disabled':'')+'>'+choices+create+'</select></label>'
 $('.hero-title .system-tools')?.remove()
 const archive=storeCanWrite&&!store?.legacy?'<button type="button" class="link archive-action" id="toggleArchive" '+(switching?'disabled':'')+'>'+icon('lock',14)+(archived()?'数据解封':'封存数据')+'</button>':''
 $('.hero-title').insertAdjacentHTML('beforeend','<div class="system-tools">'+html+archive+'</div>')
 if($('#toggleArchive'))$('#toggleArchive').onclick=toggleArchive
 $('#workshopBatch').innerHTML=html
 $('#workshopNote').textContent=locked()?'当前体系只读，可转换文件，不能登记。':writable?'文件仅在本机转换，确认后登记到 '+systemLabel(currentKey()):'可直接转换文件，连接可写的私有库后可登记'
 if(locked()){
   $('.hero-title .tag').textContent=archived()?'已封存 · 只读':'旧清单 · 只读'
   for(const id of ['batchResults','gaps','add','import'])$('#'+id)?.remove()
 }
}
function systemValue({key,legacyBatch}){return key+(legacyBatch?'#'+legacyBatch:'')}
async function switchSystem(key,legacyBatch=0){
 if(switching||!store?.openSystem)return
 const original=store
 switching=true
 $('#top').inert=true;$('#source').disabled=true
 renderSystems()
 $('#sync').textContent='切换体系中…'
 let next
 try{
   await finishStatuses()
   next=await original.openSystem(key,legacyBatch)
   const payload=await next.load(),identity=await next.identity?.()
   if(store!==original)return
   setSource(mode,next,payload,identity,true)
 }catch(e){
   if(store===original)notify('无法打开 '+systemLabel(key)+'。'+e.message)
 }finally{
   if(next&&next!==store)next.clear()
   switching=false;$('#top').inert=false;$('#source').disabled=false
   renderSystems();syncLabel()
 }
}
function newPureSystem(){
 if(!storeCanWrite)return notify('尚未建立纯相清单。请连接有写入权限的私有库后创建。')
 const client=store
 modal({title:'创建纯相清单',html:'<p>将 NiPS₃、MnPS₃ 等单金属材料放在同一清单中。每个结构单独记录金属位点数，支持不同大小的超胞。</p><p class="hint">只新建空清单，现有体系和计算记录保持不变。</p>',confirm:'创建并切换',onConfirm:async()=>{
   await finishStatuses()
   const key=await client.createPureSystem()
   if(store!==client)return
   if(!systems.some(item=>item.key===key))systems.push({key,legacyBatch:0})
   dialog.close()
   await switchSystem(key)
 }})
}
function newSystem(){
 if(!storeCanWrite)return
 const client=store
 modal({title:'新增体系',html:'<label class="field">金属元素<input id="newElements" maxlength="120" placeholder="例如 MgMnFeCoNi"></label>'+
 '<label class="field pad-top">金属位点总数<input type="number" min="1" step="1" id="sites" value="'+(state.config.metalSites??98)+'"></label>'+
 '<p class="hint">自动补上 PS₃。同一组元素的不同配比，请在已有体系中添加任务。</p>',confirm:'创建并切换',onConfirm:async()=>{
   const elements=parseElements($('#newElements').value)
   await finishStatuses()
   const key=await client.createSystem(elements,$('#sites').valueAsNumber)
   if(store!==client)return
   systems.push({key,legacyBatch:0})
   dialog.close()
   await switchSystem(key)
 }})
}
function toggleArchive(){
 if(!storeCanWrite||store.legacy||switching)return
 const client=store,expected=snapshot.data,target=!archived(),key=systemLabel(currentKey())
 const action=target?'封存数据':'数据解封'
 modal({title:action,html:'<strong>'+h(key)+' · '+expected.compositions.length+' 个组分</strong><p>'+
   (target?'封存后，整个体系只能查看和导出。新增、修改、删除、登记和工作站录入都会暂停，直到手动解封。':'解封后，有写入权限的成员可以重新修改这个体系。')+'</p>',confirm:action,onConfirm:async()=>{
     await finishStatuses()
     const value=await client.setArchived(target,expected)
     if(store!==client)return
     pending=statusAck=null;checkedAt=Date.now();applySnapshot(value)
     dialog.close()
     notify(key+(target?' 已封存，只读':' 已解封'))
   }})
}
document.addEventListener('change',async e=>{
 if(!e.target.matches('[data-system-select]')||switching||!store?.openSystem)return
 const value=e.target.value
 renderSystems()
 if(value==='new')return newSystem()
 const item=systems.find(x=>systemValue(x)===value)
 if(item)await switchSystem(item.key,item.legacyBatch)
 else if(value==='pure')newPureSystem()
})
function visitRow(el){openRow(el.dataset.id,el.dataset.stage)}
// The preview runs without access to GitHub, the parent DOM or credentials.
function showWorkshop(){
 if(!$('#workshop').hidden&&!frame.hasAttribute('src'))frame.src='./workshop.html?v=14'
}
// Only the current converter port can submit a plain .inp file. Never accept
// a URL or a path. An acknowledgement means a request, not a completed save.
function downloadWorkshopInput(file){
 if(!(file instanceof File)||!file.size||file.size>128*1024*1024||
    !/^[^\\/:*?"<>|\p{Cc}\p{Cf}]+\.inp$/iu.test(file.name)||!file.name.slice(0,-4).trim()||
    /^(?:con|prn|aux|nul|com\d|lpt\d)\./i.test(file.name))return false
 const a=document.createElement('a')
 const url=URL.createObjectURL(new Blob([file],{type:'text/plain;charset=utf-8'}))
 try{
   a.href=url;a.download=file.name
   document.body.append(a)
   a.click()
   return true
 }finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)}
}
function connectWorkshop(event){
 if(event.target!==frame)return
 if(!frame.hasAttribute('src'))return
 port?.close()
 const link=new MessageChannel()
 port=link.port1
 workshopInbox.attach(port)
 port.onmessage=({data:msg,ports})=>{
   if(msg?.type==='heps3:download-inp'){
     const reply=ports[0]
     if(!reply)return
     let sent=false
     try{sent=port===link.port1&&!$('#workshop').hidden&&downloadWorkshopInput(msg.file)}
     finally{reply.postMessage(sent);reply.close()}
     return
   }
   if(msg?.type==='heps3:ready'||msg?.type==='heps3:converted'){
     void workshopInbox.message(link.port1,msg)
     return
   }
   if(msg?.type!=='heps3:register'||dialog.open||saving||$('#workshop').hidden)return
   if(switching||locked())return notify('当前体系不可登记。')
   if(!writable){source();return}
   const {config,data}=state
   try{
     registerInputs({items:msg.items,config,rows:data.compositions,modal,report,actor,local:mode==='local',
       systemLabel:systemLabel(currentKey()),save:async(rows,name)=>{
         await commit({...data,compositions:rows},'register inputs in '+currentKey(),name)
         reset();draw()
         notify('已登记到'+systemLabel(currentKey())+'，可返回总览查看。尚未提交计算。')
       }})
   }catch(e){notify(e.message)}
 }
 // sandboxed without allow-same-origin, so the frame's origin is opaque.
 frame.contentWindow.postMessage({type:'heps3:link'},'*',[link.port2])
}
frame.addEventListener('load',connectWorkshop)

function resumeImport(intent,files){
 if(!intent||!writable)return
 if(intent==='directory')setTimeout(openDirectorySync,0)
 else if(intent==='add')createTask()
 else if(intent==='results')openResults(files)
 else importRows(files)
}
function source(intent='',files=[]){
 const useLocal=localKey&&mode!=='local'
 modal({title:'数据源',html:`<div class="row-between"><span class="flex">${icon(mode==='demo'?'db':'lock')}${sourceNames[mode]}</span>
 ${shared()?'<button class="link" id="exit">退出并清除令牌</button>':mode==='local'?'<button class="link" id="exit">切换至演示</button>':''}</div>
 <p class="form-note">${intent?'录入数据需要连接可写的共享仓库，或在本机启动器中打开私有数据。':mode==='local'?'当前更改只写入本机独立数据目录，未自动上传。':'请两位成员连接同一私有仓库，各自使用自己的账号。'}</p>
 ${useLocal?'<button class="btn pad-top" id="local">打开本机私有数据</button>':''}
 <hr class="line"><h3>连接 GitHub 私有数据仓库</h3>
 <label class="field pad-top">仓库名称<input autocomplete="off" id="repo" placeholder="owner/private-repository"></label>
 <label class="field pad-top">Fine-grained token<input autocomplete="off" type="password" placeholder="仅授权这个私有数据仓库" id="token"></label>
 <p class="hint">请只在可信的站点输入令牌。读取需要 Contents 读取权限，保存需要读写权限。令牌只在内存中使用，刷新或退出即清除。</p>
 <p class="hint">切换数据源不会复制或上传当前记录。</p>`,
 confirm:'连接私有库',onConfirm:async()=>{
    if(!confirmExit())return
    const client=new GitHubStore($('#repo').value.trim(),$('#token').value.trim())
    $('#token').value=''
    try{
      const data=await client.load(),user=await client.identity()
      setSource('github',client,data,user);dialog.close()
      notify(user.writable?'已连接私有数据仓库':'此账号当前仅可查看')
      queueMicrotask(()=>resumeImport(intent,files))
    }
    catch(e){client.clear();throw e}
 }})
 if($('#exit'))$('#exit').onclick=()=>{if(saving||!confirmExit())return;setSource('demo',null,demo());dialog.close();if(publicRepo)loadBoard();else notify('已切换至虚构演示数据')}
 if(useLocal)$('#local').onclick=async e=>{
   if(!confirmExit())return
   const client=localStore()
   try{
     e.target.disabled=true
     const value=await client.load()
     if(e.target.isConnected&&dialog.open&&!saving){setSource('local',client,value);dialog.close();resumeImport(intent,files)}
   }catch(err){report(err.message)}finally{e.target.disabled=false}
 }
}
async function commit(next,message,name=actor,verify){
 if(!writable||locked())throw Error('当前数据源只读。')
 const client=store,original=snapshot
 const changed=storedWorkflowData(original,state,audit(state.config,state.data,next,name||'本机'))
 guardData(changed)
 await finishStatuses()
 if(client!==store)throw Error('数据源已切换，请重新核对。')
 const result=await client.save(original.data,changed,message,verify,{version:statusAck?.version??original.version})
 if(verify){
   if(store!==client)throw Error('数据源已切换，请重新核对，暂存已保留。')
   verify(result.data)
 }
 if(store!==client)return
 if(mode==='local')actor=nickname=name
 pending=statusAck=null;checkedAt=Date.now()
 useSnapshot({...original,...result});dialog.close();render()
 notify(mode==='github'?'已保存到私有仓库':'已保存到本机私有目录')
}
function signature(){
 if(mode!=='local'){source();return}
 modal({title:'设置署名',html:`<label class="field">你的名字或昵称<input id="nickname" maxlength="40" value="${h(actor)}" autocomplete="off" autofocus></label>
 <p class="hint">用于本机认领和修改记录。本次页面有效，若之后使用共享仓库，建议使用相同的 GitHub 用户名。</p>`,
 confirm:'确定',onConfirm:()=>{
   const name=$('#nickname').value.trim()
   if(!name)throw Error('请输入署名。')
   actor=nickname=name;dialog.close();render()
 }})
}
function createTask(seed){
 if(!writable){source('add');return}
 const {config,data}=state
 addTask({config,rows:data.compositions,actor,local:mode==='local',modal,seed,save:async(row,name,more)=>{
   await commit({...data,compositions:[...data.compositions,row]},'add ['+row.id+']',name)
   reset();draw()
   if(more)createTask(row)
   else{
     const item=document.querySelector('.data-row[data-id="'+row.id+'"]')
     item?.classList.add('added');item?.scrollIntoView({block:'nearest'})
   }
 }})
}
function openRow(id,stage,output){
 const row=state.data.compositions.find(r=>r.id===id)
 if(!row)return
 editRow({config:state.config,row,stage,output,store,modal,report,mode,actor,edit:writable,save:async(draft,msg,name)=>{
  const next={...state.data,compositions:state.data.compositions.map(o=>o.id===id?draft:o)}
  await commit(next,msg,name)
 }})
}
// Right-click edits take effect locally before any repository I/O.
function statusMenu(e){
 const pill=e.target.closest('.pill[data-id][data-stage]')
 if(!pill||!writable||locked()||switching||saving||dialog.open)return
 const {id,stage:key}=pill.dataset
 const base=state,client=store,{data,config}=base
 const stage=config.stages.find(s=>s.key===key)
 const current=data.compositions.find(r=>r.id===id)?.stages[key]
 if(!current||!stage)return
 e.preventDefault()
 const rect=pill.getBoundingClientRect(),pointer=e.clientX||e.clientY
 const x=pointer?e.clientX:rect.left,y=pointer?e.clientY:rect.bottom
 pill.focus({preventScroll:true})
 const html=statusChoices.map(([value,label])=>{
   const def=config.statuses.find(s=>s.key===value)
   const selected=value===current.status
   return '<button type="button" class="status-choice" data-choice="'+value+'" aria-pressed="'+selected+'" '+(def?'':'disabled')+'><i class="dot" style="--tone:'+h(def?.color||'#64748b')+'"></i>'+label+(selected?icon('check',16):'')+'</button>'
 }).join('')
 modal({title:id+' · '+stage.label,style:'quick-status',html})
 const options=[...dialog.querySelectorAll('.status-choice:enabled')]
 options.forEach((button,index)=>{
   button.onclick=()=>{
     if(saving||!dialog.open)return
     if(client!==store||base!==state||pending||switching||!statusQueue)
       return report('数据已变化，请关闭菜单后重试。')
     // While the menu was open, the last local disk write may have finished.
     const before=statusAck?.version!=null?{...snapshot,version:statusAck.version}:snapshot
     let next
     try{next=statusQueue.enqueue(before,id,key,button.dataset.choice,actor)}
     catch(err){report(err.message);return}
     dialog.close()
     if(next===before)return
     statusAck=null
     useSnapshot(next)
     const {config:c,data:{compositions:rows}}=state
     $('#filters').innerHTML=filterOptions(c,f,rows,mode)
     renderStats(c,rows)
     draw(id)
     const updated=[...document.querySelectorAll('#rows .pill[data-write]')].find(el=>el.dataset.id===id&&el.dataset.stage===key)
     updated?.focus({preventScroll:true})
   }
   button.onkeydown=event=>{
     const to={ArrowUp:index-1,ArrowDown:index+1,Home:0,End:options.length-1}[event.key]
     if(to==null)return
     event.preventDefault()
     options[(to+options.length)%options.length].focus()
   }
 })
 dialog.style.setProperty('--menu-x',x+'px')
 dialog.style.setProperty('--menu-y',y+'px')
 dialog.classList.toggle('above',y>innerHeight/2)
 ;(options.find(b=>b.dataset.choice===current.status)||options[0])?.focus({preventScroll:true})
}
$('#rows').addEventListener('contextmenu',statusMenu)
$('#rows').addEventListener('keydown',e=>{if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10'))statusMenu(e)})
dialog.addEventListener('click',e=>{
 if(e.target!==dialog||saving||!dialog.classList.contains('quick-status'))return
 const {left,right,top,bottom}=dialog.getBoundingClientRect()
 if(e.clientX<left||e.clientX>right||e.clientY<top||e.clientY>bottom)dialog.close()
})
function removeRow(id){
 if(!writable)return
 const {data,config}=state
 const row=data.compositions.find(r=>r.id===id)
 if(!row)return
 modal({title:'删除组分 '+id+'？',style:'remove-dialog',html:`
 <p class="formula">${chemistry(row,config)}</p>
 <p class="form-note">将从${mode==='github'?'共享私有库':'本机清单'}删除该组分及全部阶段记录。集群中的计算和文件不受影响。</p>`,
 confirm:'确认删除',onConfirm:async()=>{
   await commit({...data,compositions:data.compositions.filter(r=>r.id!==id)},'delete ['+id+']')
   notify('已从'+(mode==='github'?'共享私有库':'本机清单')+'删除组分 '+id)
 }})
}
function importRows(files=[]){
 if(!writable){source('import',files);return}
 const {config,data}=state
 importCompositions({config,rows:data.compositions,modal,report,files,save:async additions=>{
   await commit({...data,compositions:[...data.compositions,...additions]},'import '+additions.length+' compositions '+additions.map(r=>'['+r.id+']').join(' '))
   reset();draw()
 }})
}
let readingInbox=false
async function openDirectorySync(){
 if(!store||mode==='board')return source('directory')
 if(locked()||!writable)return notify('当前体系只读，请切换至可写体系后再同步。')
 if(readingInbox||saving||switching||dialog.open)return
 const client=store
 const button=$('#directorySync')
 readingInbox=true
 button.disabled=true
 try{
   await finishStatuses()
   if(client!==store||dialog.open||switching||saving)return
   // Always recheck the active system before offering to clear already-saved rows.
   const initial=state
   const read=inboxRead=client.load()
   let value
   try{value=await read}finally{if(inboxRead===read)inboxRead=null}
   if(client!==store||initial!==state||dialog.open||switching||saving)return
   applySnapshot(value)
   if(!writable||locked())return notify('当前体系已封存，暂存记录已保留。')
   const original=state
   const valid=(confirming=false)=>client===store&&original===state&&!pending&&!switching&&writable&&!locked()&&
     (confirming?dialog.open&&saving:!dialog.open&&!saving)
   await directoryDialog({state,modal,notify,report,valid,
     multiple:!systems.length||systems.filter(s=>!s.legacyBatch).length>1,
     save:async(next,changed,selected)=>{
       if(!valid(true))throw Error('任务已变化，请重新打开同步数据。')
       if(changed){
         await commit(next,'sync '+changed+' calculation records',actor,
           data=>verifySync({config:original.config,data},selected))
       }else{
         const latest=await client.load()
         if(!valid(true))throw Error('数据源已变化，请重新核对。')
         verifySync(latest,selected)
         dialog.close()
         applySnapshot(latest)
       }
     }})
 }catch(e){notify(e.message||'无法读取任务，暂存记录已保留。')}
 finally{readingInbox=false;button.disabled=false}
}
function openResults(files=[]){
 if(locked())return notify('当前体系已封存或只读，不能录入结果。')
 if(!writable){source('results',files);return}
 const original=state
 importResults({state,modal,report,files,save:async(next,ids,count)=>{
   if(state!==original||pending||locked())throw Error('当前体系或数据已变化，请刷新后重新核对。')
   await commit(next,'batch results '+currentKey()+' '+ids.map(id=>'['+id+']').join(' '))
   notify('已保存 '+ids.length+' 个组分的 '+count+' 份结果，计算状态未改变。')
 }})
}
function openGaps(files=[]){
 importGaps({state,modal,report,files,commit:writable?commit:null})
}
// 拖放时保留原文件在本机，弹窗负责预览，只有确认后才提交结构化字段。
const fileDrag=e=>e.dataTransfer?.types.includes('Files')
document.addEventListener('dragover',e=>{
 if(!fileDrag(e))return
 e.preventDefault()
 if(!dialog.open&&!saving&&$('#workshop').hidden&&!locked())document.body.classList.add('file-hover')
})
document.addEventListener('dragleave',e=>{
 if(!e.relatedTarget)document.body.classList.remove('file-hover')
})
document.addEventListener('drop',e=>{
 document.body.classList.remove('file-hover')
 if(!fileDrag(e)||e.defaultPrevented)return
 e.preventDefault()
 if(dialog.open||saving||switching||!$('#workshop').hidden)return
 if(locked())return notify('当前体系只读，不能导入文件。')
 const files=Array.from(e.dataTransfer.files)
 if(!files.length)return
 if(files.every(f=>/\.(vasp|csv|txt|tsv)$/i.test(f.name)))importRows(files)
 else if(!writable&&files.every(f=>/\.dos$/i.test(f.name)))openGaps(files)
 else if(files.some(f=>/\.(out|dos)$/i.test(f.name)))openResults(files)
 else notify('请拖入 .out、.dos，或另行导入结构文件和组分表格。')
})
function exportRows(){
 modal({title:'导出 CSV',html:`<p>导出当前筛选的 ${filtered.length} 个组分，包含各阶段的状态、计算时间（小时）和结果。</p>
 ${mode==='board'?'':'<label class="toggle pad-top"><input id="paths" type="checkbox"><span></span>包含计算目录</label>'}
 <p class="hint">文件包含科研记录，仅保存在自己的设备上。</p>`,confirm:'下载 CSV',onConfirm:()=>{
  const csv=toCSV(filtered,state.config,$('#paths')?.checked)
  const a=document.createElement('a');a.download='HEPS3-'+currentKey()+'-'+new Date().toISOString().slice(0,10)+'.csv'
  a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}))
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);dialog.close()
 }})
}
function allNext(){
 const c=state.config,rows=state.data.compositions
 const groups=c.stages.map(s=>({s,rs:rows.filter(r=>nextStage(r,c)?.key===s.key)})).filter(x=>x.rs.length)
 modal({title:'下一步计算',html:groups.map(({s,rs})=>`<h3 class="pad-top">${h(s.label)} · ${rs.length}</h3>${rs.map(r=>`<button data-id="${r.id}" data-stage="${s.key}" class="next"><code>${r.id}</code>${icon('arrow')}</button>`).join('')}`).join(''),buttons:'<button class="btn" data-close>关闭</button>'})
}
function theme(dark){
 document.documentElement.dataset.theme=dark?'dark':'light'
 $('#theme').innerHTML=icon(dark?'sun':'moon',19)
 $('#theme').title=dark?'浅色模式':'深色模式'
}
theme(matchMedia('(prefers-color-scheme: dark)').matches)
$('#theme').onclick=()=>theme(document.documentElement.dataset.theme!=='dark')
$('#source').onclick=()=>source()
$('#searchIcon').innerHTML=icon('search')
$('#query').oninput=e=>{f.query=e.target.value;draw()}
$('#unfinished').onchange=e=>{f.unfinished=e.target.checked;draw()}
$('#filters').onchange=e=>{if(e.target.dataset.filter){f[e.target.dataset.filter]=e.target.value;draw()}}
$('#analysis').onchange=e=>{if(e.target.id==='axis'){axis=e.target.value;draw()}
 else if(e.target.id==='metric'){metric=e.target.value;draw()}}
$('#filterToggle').onclick=()=>{$('#filters').hidden=!$('#filters').hidden;draw()}
document.addEventListener('click',async e=>{
 const el=e.target.closest('[data-id],button')
 if(!el||saving||switching)return
 if(el.dataset.id){await visitRow(el);return}
 if(el.dataset.sort){
    f.dir=el.dataset.sort===f.sort?-f.dir:1;f.sort=el.dataset.sort;draw();return
 }
 switch(el.id){
   case 'refresh':await refresh(true);break
   case 'add':createTask();break
   case 'me':signature();break
   case 'directorySync':await openDirectorySync();break
   case 'batchResults':openResults();break
   case 'gaps':openGaps();break
   case 'import':importRows();break
   case 'export':exportRows();break
   case 'allNext':allNext();break
   case 'reset':case 'clearFilters':reset();draw();break
   default:if(el.dataset.remove)removeRow(el.dataset.remove)
   else if(el.dataset.locations)locations(state.data.compositions.find(r=>r.id===el.dataset.locations),state.config,modal,report)
 }
})
document.addEventListener('keydown',e=>{
 if(e.key==='Enter'&&e.target.matches('g[data-id]'))visitRow(e.target)
})
function activeLink(){
 const workshop=location.hash==='#workshop'
 $('#top').hidden=workshop;$('#workshop').hidden=!workshop
 if(workshop){window.scrollTo(0,0);if(state)showWorkshop()}
 else if(location.hash==='#analysis')$('#analysis').scrollIntoView()
 else window.scrollTo(0,0)
 document.querySelectorAll('nav a').forEach(a=>a.classList.toggle('active',a.hash===(location.hash||'#top')))
}
window.addEventListener('hashchange',activeLink);activeLink()
window.addEventListener('pagehide',event=>{if(!event.persisted&&shared()){dialog.close();setSource('demo',null,demo())}})
async function loadBoard(){
 const client=boardStore(publicRepo)
 try{
   const value=await client.load()
   if(!store&&!dialog.open)setSource('board',client,value)
 }catch{if(!store)notify('公开摘要未配置或无法读取，当前显示虚构演示。')}
}
setSource('demo',null,demo())
try{publicRepo=boardRepo(location)}catch(e){notify(e.message)}
if(publicRepo)await loadBoard()
else if(localKey){
 try{const client=localStore();setSource('local',client,await client.load())}
 catch(e){notify('本地加载失败，当前为演示数据。'+e.message)}
}
