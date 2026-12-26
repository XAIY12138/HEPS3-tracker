
import {validateData,escapeHTML as h,toCSV,nextStage,workflowView,storedWorkflowData,activeClusters} from './model.js?v=5'
import {batchLabel,summarize,summaryCSV} from './allbatches.js?v=5'
import {registerInputs} from './register.js?v=5'
import {demo} from './demo.js?v=5'
import {icon} from './icons.js?v=5'
import {GitHubStore} from './github.js?v=5'
import {editRow} from './editor.js?v=5'
import {importCompositions} from './imports.js?v=5'
import {importGaps} from './gaps.js?v=5'
import {audit,addTask,locations} from './tasks.js?v=5'
import {boardRepo,boardStore} from './board.js?v=5'
import {$,chemistry,renderStats,renderTable,filterOptions,selectedRows,renderAnalysis} from './views.js?v=5'

let snapshot,state,axis,store,mode,filtered=[],f,timer,saving=false
const sourceNames={demo:'演示数据',board:'公开进度',github:'GitHub 私有库',summary:'GitHub 私有库',local:'本机私有数据'}
let frame=$('#converter')
let batches=[1],switching=false,port,presets,storeCanWrite=false
const shared=()=>mode==='github'||mode==='summary'
const currentBatch=()=>mode==='summary'?0:store?.batch||1
let actor='',nickname='',writable=false,checkedAt=0,checking=null,pending=null,publicRepo=''
const dialog=$('#dialog')
const localKey=document.querySelector('meta[name=local-session]')?.content
function localStore(){
 async function request(body){
   const reply=await fetch('/__data',{method:body?'POST':'GET',headers:{'X-HEPS3':localKey,'Content-Type':'application/json'},body:body&&JSON.stringify(body),cache:'no-store',redirect:'error',credentials:'omit'})
   if(!reply.ok)throw Error(({409:'记录已被其他人更新，未覆盖。请保留修改内容并刷新后再试。',423:'有其他程序正在写入，请稍后重试。',413:'数据过大，本地写入上限为 16 MiB。'})[reply.status]||'无法访问本机私有数据，请检查启动窗口和数据文件。')
   const value=await reply.json()
   validateData(value.config,value.data)
   return value
 }
 return {load:()=>request(),save:(_,data)=>request({data,version:state.version}),clear:()=>{}}
}
function notify(message){
 clearTimeout(timer);$('#toast').textContent=message;$('#toast').hidden=false
 timer=setTimeout(()=>{$('#toast').hidden=true},4200)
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
   if(pending){applySnapshot(pending);pending=null}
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
}
function setSource(next,client,payload,identity,keepBatches=false){
 if(next!=='summary')validateData(payload.config,payload.data,{publicView:next==='board'})
 if(!keepBatches){
   batches=[1]
   presets=null
   if(shared()||mode==='local'){
     port?.close();port=null
     // Disconnecting must discard the private paths and converted inputs immediately.
     const clean=frame.cloneNode(false)
     clean.removeAttribute('src')
     clean.addEventListener('load',connectWorkshop)
     frame.replaceWith(clean);frame=clean
   }
 }
 if(client!==store)store?.clear()
 mode=next;store=client
 if(next==='summary'){snapshot=null;state=payload}
 else useSnapshot(payload)
 writable=mode==='local'||!!identity?.writable
 if(mode!=='summary')storeCanWrite=writable
 actor=mode==='local'?nickname:identity?.login||''
 checking=pending=null;checkedAt=Date.now()
 axis=state.config.elements.includes('Co')?'Co':state.config.elements[0]
 reset();$('#filters').hidden=true
 render()
 if(!keepBatches&&next==='github')client.listBatches().then(list=>{
   if(client===store&&!switching){batches=list;renderBatches()}
 }).catch(()=>{if(client===store)notify('已打开第一批，批次列表读取失败，请点击刷新。')})
}
function applySnapshot(value){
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
 if(mode==='summary')return switchBatch(0)
 const client=store,base=state
 checking=client
 try{
   const value=await (client.poll?client.poll():client.load())
   if(client!==store||base!==state||switching)return
   if(mode==='github'&&client.batches.join()!==batches.join()){
     batches=client.batches;renderBatches()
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
function draw(){
 const c=state.config
 filtered=selectedRows(state.data.compositions,c,f)
 renderTable(c,filtered,f,axis,mode,writable)
 renderAnalysis(c,filtered,axis)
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
 <p class="muted">${c.elements.join(' · ')}<span> / </span>${c.metalSites} 个金属位点<span> / </span>${c.stages.length} 个阶段</p></div>
 <div class="action-stack"><div class="actions">
 <button id="gaps" class="btn" title="拖入 CP2K curve.dos，预览总态密度曲线">${icon('curve')}读取带隙</button>
 <button id="export" class="btn">${icon('export')}导出 CSV</button>
 ${mode==='board'?'':'<button id="import" class="btn" title="也可以直接拖入 .vasp 或 CSV 文件">'+icon('import')+'导入组分</button>'}
 <button id="add" class="btn primary" ${writable?'':'title="连接可写的私有数据仓库后添加"'}>${icon('plus')}添加任务</button></div>
 ${store?`<div class="sync-line">
 ${limited?'':`<button class="link" id="me" title="${mode==='local'?'设置本机署名':'当前 GitHub 账号'}">${icon('person',14)}${h(actor||'设置署名')}</button>`}
 <span id="sync" role="status"></span><button id="refresh" class="link" title="刷新数据" aria-label="刷新数据">${icon('refresh',14)}</button></div>`:''}</div>`
 syncLabel()
 $('#filters').innerHTML=filterOptions(c,f,rows,mode)
 $('#query').placeholder=limited?'搜索组分编号或元素':'编号、负责人、节点或路径'
 $('#query').setAttribute('aria-label',$('#query').placeholder)
 $('#foot').textContent=mode==='demo'?'示例数据仅供体验，不包含科研记录。':sourceNames[mode]+' · 计算状态由你手动确认'
 $('#clusters').hidden=mode==='board'
 $('#analysis').classList.toggle('solo',mode==='board')
 renderBatches()
 showWorkshop()
 renderStats(c,rows)
 draw()
}
function renderBatches(){
 const summary=mode==='summary'
 const numbers=shared()?[0,...batches]:[1]
 const choices=numbers.map(n=>'<option value="'+n+'"'+(currentBatch()===n?' selected':'')+'>'+(n?batchLabel(n):'全部批次')+'</option>').join('')
 const create=shared()&&storeCanWrite?'<option value="new">＋ 新建批次</option>':''
 const html='<label class="batch-switch">计算批次<select data-batch-select '+(!shared()||switching?'disabled':'')+'>'+choices+create+'</select></label>'
 $('.hero-title .batch-switch')?.remove()
 $('.hero-title').insertAdjacentHTML('beforeend',html)
 $('#workshopBatch').innerHTML=html
 $('#workshopNote').textContent=summary?'请选择具体批次后登记':writable?'文件仅在本机转换，确认后登记到'+batchLabel(currentBatch()):'可直接转换文件，连接可写的私有库后可登记'
 if(summary){
   $('.hero-title .tag').textContent='跨批汇总 · 点击记录进入对应批次'
   for(const id of ['gaps','add','import'])$('#'+id)?.remove()
 }
}
async function switchBatch(n){
 if(switching||!shared())return false
 const original=store
 switching=true
 $('#top').inert=true;$('#source').disabled=true
 renderBatches()
 $('#sync').textContent=n?'切换批次中…':'读取全部批次…'
 $('#workshopNote').textContent=$('#sync').textContent
 let next
 try{
   if(n===0){
     const numbers=await original.listBatches(),snapshots=[]
     for(const batch of numbers){
       if(store!==original)return false
       const view=await original.openBatch(batch)
       try{snapshots.push({...await view.load(),batch})}finally{view.clear()}
     }
     if(store!==original)return false
     const combined=summarize(snapshots)
     batches=numbers
     setSource('summary',original,combined,{login:actor,writable:false},true)
   }else{
     next=await original.openBatch(n)
     const payload=await next.load(),identity=await next.identity()
     if(store!==original)return false
     setSource('github',next,payload,identity,true)
   }
   return true
 }catch(e){
   if(store===original)notify('无法打开'+(n?batchLabel(n):'全部批次')+'。'+e.message)
   return false
 }finally{
   if(next&&next!==store)next.clear()
   switching=false;$('#top').inert=false;$('#source').disabled=false
   renderBatches();syncLabel()
 }
}
function newBatch(){
 const n=Math.max(...batches)+1,label=batchLabel(n)
 const client=store
 modal({title:'新建'+label,html:'<p>在共享私有库创建空白批次。之前的组分和进度保持原样，新批次可以重用组分编号。</p>',confirm:'创建并切换',onConfirm:async()=>{
   await client.createBatch(n)
   if(store!==client)return
   batches.push(n);dialog.close()
   if(await switchBatch(n))notify('已创建并打开'+label)
 }})
}
document.addEventListener('change',async e=>{
 if(!e.target.matches('[data-batch-select]')||switching||!shared())return
 const value=e.target.value
 e.target.value=String(currentBatch())
 if(value==='new')newBatch()
 else await switchBatch(Number(value))
})
async function visitRow(el){
 const {id,stage,batch}=el.dataset
 if(mode==='summary'){
   if(!batch)return
   if(dialog.open)dialog.close()
   if(!await switchBatch(Number(batch)))return
 }
 openRow(id,stage)
}
// The preview runs without access to GitHub, the parent DOM or credentials.
// Send only the available preset names and validated basis directory strings.
function showWorkshop(){
 if($('#workshop').hidden)return
 if(!frame.hasAttribute('src'))frame.src='./workshop.html?v=5'
 if(!port||!shared()||presets)return
 const client=store,connection=port
 const load=client.workshopPresets()
 presets=load
 load.then(value=>{
   if(load!==presets||connection!==port)return
   if(!value||value.version!==1)throw Error()
   const stations=activeClusters(state.config).flatMap(({id,name})=>{
     const dir=value.basisDirs?.[id]
     return typeof dir==='string'&&/^\/(?:[\w.+-]+\/)+$/.test(dir)?[{id,name,dir}]:[]
   })
   if(!stations.length)throw Error()
   connection.postMessage({type:'heps3:stations',stations})
 }).catch(()=>{
   if(load!==presets)return
   presets=null
   if(store!==client)showWorkshop()
   else notify('未加载节点预设，可在工坊中手动设置基组路径。')
 })
}
function connectWorkshop(event){
 if(event.target!==frame)return
 if(!frame.hasAttribute('src'))return
 port?.close()
 const link=new MessageChannel()
 port=link.port1;presets=null
 port.onmessage=({data:msg})=>{
   if(msg?.type!=='heps3:register'||dialog.open||saving||$('#workshop').hidden)return
   if(switching||mode==='summary')return notify('请先选定要登记的批次。')
   if(!writable){source();return}
   const {config,data}=state,batch=currentBatch()
   try{
     registerInputs({items:msg.items,config,rows:data.compositions,modal,report,actor,local:mode==='local',
       batchLabel:batchLabel(batch),save:async(rows,name)=>{
         await commit({...data,compositions:rows},'register inputs in batch '+batch,name)
         reset();draw()
         notify('已登记到'+batchLabel(batch)+'，可返回总览查看。尚未提交计算。')
       }})
   }catch(e){notify(e.message)}
 }
 // sandboxed without allow-same-origin, so the frame's origin is opaque.
 frame.contentWindow.postMessage({type:'heps3:link'},'*',[link.port2])
 showWorkshop()
}
frame.addEventListener('load',connectWorkshop)

function source(intent='',files=[]){
 const useLocal=localKey&&mode!=='local'
 modal({title:'数据源',html:`<div class="row-between"><span class="flex">${icon(mode==='demo'?'db':'lock')}${sourceNames[mode]}</span>
 ${shared()?'<button class="link" id="exit">退出并清除令牌</button>':mode==='local'?'<button class="link" id="exit">切换至演示</button>':''}</div>
 <p class="form-note">${intent?'添加或导入任务需要连接可写的共享仓库，或在本机启动器中打开私有数据。':mode==='local'?'当前更改只写入本机独立数据目录，未自动上传。':'请两位成员连接同一私有仓库，各自使用自己的账号。'}</p>
 ${useLocal?'<button class="btn pad-top" id="local">打开本机私有数据</button>':''}
 <hr class="line"><h3>连接 GitHub 私有数据仓库</h3>
 <label class="field pad-top">仓库名称<input autocomplete="off" id="repo" placeholder="owner/private-repository"></label>
 <label class="field pad-top">Fine-grained token<input autocomplete="off" type="password" placeholder="仅授权这个私有数据仓库" id="token"></label>
 <p class="hint">请只在可信的站点输入令牌。读取需要 Contents 读取权限，保存需要读写权限。令牌只在内存中使用，刷新或退出即清除。</p>
 <p class="hint">切换数据源不会复制或上传当前记录。</p>`,
 confirm:'连接私有库',onConfirm:async()=>{
    const client=new GitHubStore($('#repo').value.trim(),$('#token').value.trim())
    $('#token').value=''
    try{
      const data=await client.load(),user=await client.identity()
      setSource('github',client,data,user);dialog.close()
      notify(user.writable?'已连接私有数据仓库':'此账号当前仅可查看')
      if(intent&&user.writable)queueMicrotask(()=>intent==='add'?createTask():importRows(files))
    }
    catch(e){client.clear();throw e}
 }})
 if($('#exit'))$('#exit').onclick=()=>{if(saving)return;setSource('demo',null,demo());dialog.close();if(publicRepo)loadBoard();else notify('已切换至虚构演示数据')}
 if(useLocal)$('#local').onclick=async e=>{
   const client=localStore()
   try{
     e.target.disabled=true
     const value=await client.load()
     if(e.target.isConnected&&dialog.open&&!saving){setSource('local',client,value);dialog.close();if(intent)intent==='add'?createTask():importRows(files)}
   }catch(err){report(err.message)}finally{e.target.disabled=false}
 }
}
async function commit(next,message,name=actor){
 if(!writable)throw Error('当前数据源只读。')
 const client=store
 const changed=storedWorkflowData(snapshot,state,audit(state.config,state.data,next,name||'本机'))
 if(/(?:github_pat_|gh[pousr]_)[a-zA-Z0-9_]{20,}/.test(JSON.stringify(changed)))
   throw Error('检测到疑似 GitHub 令牌，已停止保存。请检查浏览器是否误填了登录信息。')
 const result=await client.save(snapshot.data,changed,message)
 if(store!==client)return
 if(mode==='local')actor=nickname=name
 pending=null;checkedAt=Date.now()
 useSnapshot({...snapshot,...result});dialog.close();render()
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
function openRow(id,stage){
 const row=state.data.compositions.find(r=>r.id===id)
 if(!row)return
 editRow({config:state.config,row,stage,store,modal,report,mode,actor,edit:writable,save:async(draft,msg,name)=>{
  const next={...state.data,compositions:state.data.compositions.map(o=>o.id===id?draft:o)}
  await commit(next,msg,name)
 }})
}
// 快捷菜单和详情编辑共用保存、防重复提交和轮询保护。
$('#rows').addEventListener('contextmenu',e=>{
 const cell=e.target.closest('td[data-id][data-stage]')
 if(!cell||!writable||saving||dialog.open)return
 const {id,stage:key}=cell.dataset
 const {data,config}=state
 const row=data.compositions.find(r=>r.id===id)
 if(row?.stages[key]?.status!=='claimed')return
 e.preventDefault()
 const stage=config.stages.find(s=>s.key===key)
 const pill=cell.querySelector('.pill')
 const rect=pill.getBoundingClientRect()
 const pointer=e.clientX||e.clientY
 const x=pointer?e.clientX:rect.left,y=pointer?e.clientY:rect.bottom
 pill.focus({preventScroll:true})
 modal({title:id+' · '+stage.label,style:'quick-done',html:'',confirm:'标记为已完成',onConfirm:async()=>{
   const draft=structuredClone(row)
   draft.stages[key].status='done'
   await commit({...data,compositions:data.compositions.map(r=>r===row?draft:r)},'update ['+id+'] '+key+' done')
 }})
 $('#confirm').insertAdjacentHTML('afterbegin',icon('check',16))
 dialog.style.setProperty('--menu-x',x+'px')
 dialog.style.setProperty('--menu-y',y+'px')
 dialog.classList.toggle('above',y>innerHeight/2)
 $('#confirm').focus({preventScroll:true})
})
dialog.addEventListener('click',e=>{
 if(e.target!==dialog||saving||!dialog.classList.contains('quick-done'))return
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
function openGaps(files=[]){
 importGaps({state,modal,report,files,commit:writable?commit:null})
}
// 拖放时保留原文件在本机，弹窗负责预览，只有确认后才提交结构化字段。
const fileDrag=e=>e.dataTransfer?.types.includes('Files')
document.addEventListener('dragover',e=>{
 if(!fileDrag(e))return
 e.preventDefault()
 if(!dialog.open&&!saving&&$('#workshop').hidden&&mode!=='summary')document.body.classList.add('file-hover')
})
document.addEventListener('dragleave',e=>{
 if(!e.relatedTarget)document.body.classList.remove('file-hover')
})
document.addEventListener('drop',e=>{
 document.body.classList.remove('file-hover')
 if(!fileDrag(e)||e.defaultPrevented)return
 e.preventDefault()
 if(dialog.open||saving||switching||!$('#workshop').hidden)return
 if(mode==='summary')return notify('请先选择具体批次。')
 const files=Array.from(e.dataTransfer.files)
 if(!files.length)return
 if(files.every(f=>/\.dos$/i.test(f.name)))openGaps(files)
 else if(files.every(f=>/\.(vasp|csv|txt|tsv)$/i.test(f.name)))importRows(files)
 else notify('请分开拖入组分文件（.vasp 或表格）和带隙文件（.dos）。')
})
function exportRows(){
 modal({title:'导出 CSV',html:`<p>导出当前筛选的 ${filtered.length} 个组分，包含各阶段的状态、计算时间（小时）和结果。</p>
 ${mode==='board'?'':'<label class="toggle pad-top"><input id="paths" type="checkbox"><span></span>包含计算目录</label>'}
 <p class="hint">文件包含科研记录，仅保存在自己的设备上。</p>`,confirm:'下载 CSV',onConfirm:()=>{
  const csv=(mode==='summary'?summaryCSV:toCSV)(filtered,state.config,$('#paths')?.checked)
  const a=document.createElement('a');a.download='HEPS3-'+(currentBatch()?batchLabel(currentBatch()):'全部批次')+'-'+new Date().toISOString().slice(0,10)+'.csv'
  a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}))
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);dialog.close()
 }})
}
function allNext(){
 const c=state.config,rows=state.data.compositions
 const groups=c.stages.map(s=>({s,rs:rows.filter(r=>nextStage(r,c)?.key===s.key)})).filter(x=>x.rs.length)
 modal({title:'下一步计算',html:groups.map(({s,rs})=>`<h3 class="pad-top">${h(s.label)} · ${rs.length}</h3>${rs.map(r=>`<button data-id="${r.id}" data-stage="${s.key}" data-batch="${r.batch||''}" class="next">${r.batch?batchLabel(r.batch):''}<code>${r.id}</code>${icon('arrow')}</button>`).join('')}`).join(''),buttons:'<button class="btn" data-close>关闭</button>'})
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
$('#analysis').onchange=e=>{if(e.target.id==='axis'){axis=e.target.value;draw()}}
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
window.addEventListener('pagehide',()=>{if(shared()){dialog.close();setSource('demo',null,demo())}})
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
