
import {escapeHTML as h,nextStage,formatDuration} from './model.js'
import {parseCp2kFile} from './cp2k.js'
import {icon} from './icons.js'
import {$,chemistry,fractions,options} from './views.js'

const numberFields=['cores','nodes','gapEv','durationSeconds','energyHa']
const dates=['submittedAt','startedAt','endedAt']
const localDate=s=>s?.replace(/(Z|[+-]\d\d:\d\d)$/,'').slice(0,23)??''
export function editRow({config:c,row,stage,store,modal,report,save,mode,actor,edit}){
 if(mode==='board'){
   modal({title:'组分 '+row.id,html:`<p class="formula">${chemistry(row,c)}</p><p class="hint">${fractions(row,c)}</p>`+
     c.stages.map(({key,label})=>{
       const s=row.stages[key]
       return `<section class="locations"><div class="row-between"><h3>${h(label)}</h3><strong>${h(c.statuses.find(v=>v.key===s.status).label)}</strong></div>
       <p class="muted">耗时 ${formatDuration(s.durationSeconds)} · 带隙 ${s.gapEv==null?'—':s.gapEv+' eV'}</p></section>`
     }).join(''),buttons:'<button class="btn" data-close>关闭</button>'})
   return
 }
 const draft=structuredClone(row)
 const selected=stage||nextStage(row,c)?.key||c.stages[0].key
 const local=mode==='local'
 const name=()=>local?$('#editorActor').value.trim():actor
 const when=v=>v?new Date(v).toLocaleString('zh-CN',{hour12:false}):''
 let key=selected, dirty=false, reveal=false, token=0
 const fields=()=>$('#stageFields')
 const dialog=$('#dialog')
 modal({title:'组分 '+row.id,style:'sheet',html:`<div class="row-between"><span class="formula">${chemistry(row,c)}</span><small>${c.metalSites} 个金属位点</small></div>
 <p class="hint">${fractions(row,c)}</p>
 ${!edit?'<p class="form-note">当前数据只读。请连接可写的私有仓库或打开本机私有数据后编辑。</p>':''}
 ${local?`<label class="flex signer">我的署名<input id="editorActor" maxlength="40" autocomplete="off" value="${h(actor)}" placeholder="认领前填写，留空记为本机"></label>`:''}
 <div class="tabs"></div><div id="stageFields"></div>
 <hr class="line"><label class="field">组分备注<textarea id="rowNotes" rows="2" ${edit?'':'readonly'}>${h(row.notes)}</textarea></label>
 <button class="link pad-top" id="history">${icon('clock')} 查看修改历史</button><div id="historyList"></div>`,
 buttons:edit?'':'<button class="btn" data-close>关闭</button>',confirm:edit?'保存记录':'',beforeClose:()=>!dirty||confirm('放弃本次未保存的修改？'),onConfirm:async()=>{
  if(!dirty){dialog.close();return}
  collect()
  if(row.notes!==undefined||$('#rowNotes').value)draft.notes=$('#rowNotes').value
  draft.updatedAt=new Date().toISOString()
  const changed=c.stages.filter(s=>JSON.stringify(row.stages[s.key])!==JSON.stringify(draft.stages[s.key]))
  const description=changed.map(({key:k})=>k+' '+draft.stages[k].status+(draft.stages[k].cluster?' @'+draft.stages[k].cluster:'')).join(', ')
  await save(draft,'update ['+row.id+'] '+(description||'notes'),name())
 }})
 $('#rowNotes').oninput=()=>{dirty=true}
 function collect(){
  if(!edit)return
  const s=draft.stages[key]
  for(const el of fields().querySelectorAll('[data-field]')){
   if(!el.reportValidity())throw Error('请检查输入的数值和时间。')
   const name=el.dataset.field
   if(el.value===el.dataset.original)continue
   if(numberFields.includes(name))s[name]=el.value===''?null:Number(el.value)
   else if(dates.includes(name))s[name]=el.value||null
   else s[name]=name==='owner'?el.value.trim():el.value
  }
  if(s.status==='claimed'&&!s.owner)throw Error('请填写负责人，或将状态改为未开始以释放认领。')
  if(s.startedAt&&s.endedAt&&Date.parse(s.endedAt)<Date.parse(s.startedAt))throw Error('结束时间早于开始时间，请核对。')
 }
 function draw(){
  const current=++token
  const s=draft.stages[key]
  const stageInfo=c.stages.find(x=>x.key===key)
  $('.tabs').innerHTML=c.stages.map(x=>`<button class="${x.key===key?'current':''}" data-tab="${x.key}"><i class="dot" style="--tone:${c.statuses.find(z=>z.key===draft.stages[x.key].status).color||'#64748b'}"></i>${h(x.label)}</button>`).join('')
  const disabled=edit?'':'disabled'
  const original=row.stages[key]
  const allowClaim=c.statuses.some(x=>x.key==='claimed')&&original.status==='todo'&&!original.owner
  const mayRelease=original.status==='claimed'
  const pathField=(id,label)=>`<div class="full field"><div class="row-between"><span>${label}</span>${id==='path'?'<button class="link" id="showPath">'+(reveal?'隐藏路径':'显示路径')+'</button>':''}</div>
   <div class="flex"><input aria-label="${label}" autocomplete="off" type="${reveal?'text':'password'}" data-field="${id}" ${edit?'':'readonly'} value="${h(s[id])}"><button class="icon" id="${id==='path'?'copyPath':'copyResult'}" aria-label="复制${label}" title="复制${label}">${icon('copy')}</button></div></div>`
  const field=(name,label,type='text',attrs='',cl='')=>`<label class="field ${cl}">${label}<input type="${type}" data-field="${name}" ${attrs} value="${h(dates.includes(name)?localDate(s[name]):s[name])}" ${disabled}></label>`
  const select=(name,label,pairs)=>`<label class="field">${label}<select data-field="${name}" ${disabled}>${options(pairs,s[name]||'')}</select></label>`
  fields().innerHTML=`<div class="formgrid">
  ${stageInfo.description?'<p class="muted full">'+h(stageInfo.description)+'</p>':''}
  <div class="full assign"><div class="row-between"><label for="owner">阶段负责人</label><small>${h(s.updatedBy)} ${when(s.updatedAt)}</small></div>
  <div class="flex"><input id="owner" data-field="owner" value="${h(s.owner)}" maxlength="40" autocomplete="off" placeholder="未分配" ${disabled}>
  ${edit&&(allowClaim||mayRelease)?'<button class="btn" id="claim"></button>':''}</div><p class="hint" id="ownerHelp"></p></div>
  ${select('status','计算状态 · 手动确认',c.statuses.filter(x=>x.key!=='claimed'||allowClaim||mayRelease).map(x=>[x.key,x.label]))}
  ${select('cluster','计算集群',[['','未指定集群'],...c.clusters.map(k=>[k.id,k.name])])}
  ${pathField('path','计算目录')}
  ${pathField('resultPath','结果位置')}
  ${edit?`<div class="import-box full" id="drop"><div class="row-between"><div><h3>${icon('clock')} 读取 CP2K 耗时</h3><p>拖入 .out 或选择文件，只提取时间，不改状态。</p></div>
  <button class="btn" id="pickLog">${icon('import')}选择 .out</button><input type="file" id="log" accept=".out,.log,.txt" hidden></div>
  <div id="logResult" aria-live="polite"></div></div>`:''}
  ${field('startedAt','开始时间','datetime-local','step="0.001"','stamp')}
  ${field('endedAt','结束时间','datetime-local','step="0.001"','stamp')}
  ${field('durationSeconds','持续时间（秒）','number','min="0" step="any"')}
  <div class="field">换算耗时<strong id="duration" class="form-note" style="margin:0">${formatDuration(s.durationSeconds)}</strong></div>
  ${field('submittedAt','提交时间','datetime-local','step="0.001"','stamp')}
  ${field('jobId','作业号')}
  ${field('cores','核数','number','min="1" step="1"')}
  ${field('nodes','节点数','number','min="1" step="1"')}
  ${field('gapEv','带隙（eV）','number','min="0" step="any"')}
  ${field('energyHa','总能量（Ha）','number','step="any"')}
  <label class="full field">阶段备注<textarea data-field="notes" rows="2" ${disabled}>${h(s.notes)}</textarea></label></div>`
  for(const el of fields().querySelectorAll('[data-field]'))el.dataset.original=el.value
  const get=name=>fields().querySelector('[data-field="'+name+'"]')
  $('#showPath').onclick=e=>{reveal=!reveal;get('path').type=get('resultPath').type=reveal?'text':'password';e.target.textContent=reveal?'隐藏路径':'显示路径'}
  for(const [id,fieldName] of [['#copyPath','path'],['#copyResult','resultPath']])$(id).onclick=async()=>{
   try{
    if(!get(fieldName).value)throw Error('尚未填写路径。')
    await navigator.clipboard.writeText(get(fieldName).value)
    if(current===token&&$(id))$(id).innerHTML=icon('check')
   }catch{report('路径为空或剪贴板不可用，请先显示路径再复制。')}
  }
  if(!edit)return
  const owner=get('owner'),status=get('status'),claim=$('#claim')
  function assignment(){
    const locked=!!original.owner&&original.owner!==name()
    owner.readOnly=locked
    $('#ownerHelp').textContent=locked?'已有人负责。请由原负责人释放或转交。':'填写同伴的账号可分配或转交。点击“保存记录”后生效。'
    if(!claim)return
    const release=status.value==='claimed'
    claim.textContent=release?'释放认领':'我来认领'
    claim.hidden=!release&&(!allowClaim||status.value!=='todo'||!!owner.value.trim())
    claim.disabled=locked
    claim.onclick=()=>{
      if(!release&&!name()){report('请先填写你的署名。');$('#editorActor')?.focus();return}
      owner.value=release?'':name();status.value=release?'todo':'claimed'
      dirty=true;report('');assignment()
    }
  }
  if(local)$('#editorActor').oninput=assignment
  assignment()
  const display=()=>{$('#duration').textContent=formatDuration(get('durationSeconds').value===''?null:Number(get('durationSeconds').value))}
  fields().oninput=e=>{
    if(!e.target.dataset.field)return
    dirty=true
    if(['owner','status'].includes(e.target.dataset.field))assignment()
    if(['startedAt','endedAt'].includes(e.target.dataset.field)){
      const delta=get('endedAt').valueAsNumber-get('startedAt').valueAsNumber
      if(Number.isFinite(delta)&&delta>=0)get('durationSeconds').value=delta/1000
    }
    display()
  }
  const output=$('#logResult'),drop=$('#drop')
  const pick=$('#pickLog')
  let serial=0
  async function read(file){
    if(!file)return
    const readId=++serial
    output.textContent='正在本机读取时间标记…'
    try{
      const {runs,unmatchedStarts,unmatchedEnds}=await parseCp2kFile(file)
      if(current!==token||readId!==serial||!output.isConnected)return
      if(!runs.length){output.textContent='没有成对的 PROGRAM STARTED AT 和 PROGRAM ENDED AT，原时间未改动。';return}
      const match=file.name.match(/(?:HEPS3[_-])?(\d+)[p.](\d+)/i)
      const different=match&&match[1]+'.'+match[2]!==row.id
      const warn=different?'文件名中的组分编号与此记录不同，请核对。':''
      const incomplete=unmatchedStarts+unmatchedEnds
      output.innerHTML=`<b>${h(file.name)}</b><p>${warn}找到 ${runs.length} 段完整记录${incomplete?'，另有 '+incomplete+' 个未配对标记':''}。</p>
      <select id="segment" aria-label="选择运行时段">${options(runs.map((r,i)=>[i,r.startedAt.replace('T',' ')+' → '+r.endedAt.replace('T',' ')]),runs.length-1)}</select>
      <div class="row-between pad-top"><strong id="value"></strong><button class="btn" id="applyLog">填入时间</button></div>`
      const segment=$('#segment'),apply=$('#applyLog')
      const preview=()=>{$('#value').textContent=formatDuration(runs[Number(segment.value)].durationSeconds);apply.textContent='填入时间'}
      preview();segment.onchange=preview
      apply.onclick=()=>{
        for(const [name,v] of Object.entries(runs[Number(segment.value)]))get(name).value=v
        dirty=true;display();apply.textContent='已填入，待保存'
      }
      if(!different&&runs.length===1&&!incomplete&&!get('startedAt').value&&!get('endedAt').value&&!get('durationSeconds').value)apply.click()
    }catch{output.textContent='读取失败，请检查本地输出文件。'}
  }
  pick.onclick=()=>$('#log').click()
  $('#log').onchange=e=>{read(e.target.files[0]);e.target.value=''}
  drop.ondragover=e=>{e.preventDefault();drop.classList.add('drag')}
  drop.ondragleave=()=>drop.classList.remove('drag')
  drop.ondrop=e=>{e.preventDefault();drop.classList.remove('drag');read(e.dataTransfer.files[0])}
 }
 draw()
 $('.tabs').onclick=e=>{
   const el=e.target.closest('[data-tab]');if(!el||el.dataset.tab===key)return
   try{collect();key=el.dataset.tab;reveal=false;draw();report('')}catch(e){report(e.message)}
 }
 $('#history').onclick=async()=>{
   const list=$('#historyList')
   list.innerHTML=[...(row.history||[])].reverse().map(e=>`<div class="audit"><b>${h(e.actor)}</b> · ${h(e.action)}<time>${when(e.at)}</time></div>`).join('')||'<p class="hint">尚无修改记录。</p>'
   list.scrollIntoView({block:'nearest'})
   if(mode!=='github')return
   const commits=document.createElement('div')
   list.append(commits);commits.textContent='正在查询 GitHub 提交…'
   try{
     const history=await store.history(row.id)
     commits.innerHTML=history.map(item=>`<div class="audit"><a rel="noopener noreferrer" target="_blank" href="${h(item.url)}">${h(item.message)}</a><time>${h(item.at)}</time></div>`).join('')||'近 100 次数据提交中没有带此编号的记录。'
   }catch(e){commits.textContent=e.message}
 }
}
