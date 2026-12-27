
import {escapeHTML as h,nextStage,formatDuration,durationHours,activeClusters} from './model.js?v=10'
import {stageGap} from './gaps.js?v=10'
import {rowSites} from './systems.js?v=10'
import {renderMoments} from './moments.js?v=10'
import {stageTiming} from './timings.js?v=10'
import {icon} from './icons.js?v=10'
import {$,chemistry,fractions,options} from './views.js?v=10'

export function editRow({config:c,row,stage,output,store,modal,report,save,mode,actor,edit}){
 if(mode==='board'){
   modal({title:'组分 '+row.id,html:`<p class="formula">${chemistry(row,c)}</p><p class="hint">${fractions(row,c)}</p>`+
     c.stages.map(({key,label})=>{
       const s=row.stages[key]
       return `<section class="locations"><div class="row-between"><h3>${h(label)}</h3><strong>${h(c.statuses.find(v=>v.key===s.status).label)}</strong></div>
       <p class="muted">${key==='hse_dos'?'带隙 '+(s.gapEv==null?'—':s.gapEv+' eV'):'耗时 '+formatDuration(s.durationSeconds)}</p></section>`
     }).join(''),buttons:'<button class="btn" data-close>关闭</button>'})
   return
 }
 const draft=structuredClone(row)
 const selected=stage||nextStage(row,c)?.key||c.stages[0].key
 const local=mode==='local'
 const name=()=>local?$('#editorActor').value.trim():actor
 const when=v=>v?new Date(v).toLocaleString('zh-CN',{hour12:false}):''
 let key=selected, token=0
 const fields=()=>$('#stageFields')
 const dialog=$('#dialog')
 modal({title:'组分 '+row.id,style:'sheet',html:`<div class="row-between"><span class="formula">${chemistry(row,c)}</span><small>${rowSites(row,c)} 个金属位点</small></div>
 <p class="hint">${fractions(row,c)}</p>
 ${!edit?'<p class="form-note">当前体系只读，可查看记录、导出总 DOS 图和磁矩。</p>':''}
 ${local&&edit?`<label class="flex signer">我的署名<input id="editorActor" maxlength="40" autocomplete="off" value="${h(actor)}" placeholder="认领前填写，留空记为本机"></label>`:''}
 <div class="tabs"></div><div id="stageFields"></div>
 <button class="link pad-top" id="history">${icon('clock')} 查看修改历史</button><div id="historyList"></div>`,
 buttons:edit?'':'<button class="btn" data-close>关闭</button>',confirm:edit?'保存记录':'',onConfirm:async()=>{
  collect()
  const changed=c.stages.filter(s=>JSON.stringify(row.stages[s.key])!==JSON.stringify(draft.stages[s.key]))
  if(!changed.length){dialog.close();return}
  draft.updatedAt=new Date().toISOString()
  const description=changed.map(({key:k})=>k+' '+draft.stages[k].status+(draft.stages[k].cluster?' @'+draft.stages[k].cluster:'')).join(', ')
  await save(draft,'update ['+row.id+'] '+description,name())
 }})
 function collect(){
  if(!edit)return
  if($('#stageTiming')?.dataset.reading==='true')throw Error('正在读取时间与磁矩，请稍后再操作。')
  if($('#stageGap')?.dataset.reading)throw Error('正在读取总 DOS，请稍后再操作。')
  if($('#stageGap')?.dataset.invalid)throw Error('总 DOS 图无效，请检查能量零点、纵轴上限或取消勾选保存。')
  const s={...draft.stages[key]}
  for(const el of fields().querySelectorAll('[data-field]')){
   if(!el.reportValidity())throw Error('请检查输入内容。')
   const name=el.dataset.field
   if(name==='durationHours'){
     if(el.dataset.importedHours===el.value)s.durationSeconds=Number(el.dataset.seconds)
     else if(el.value!==el.dataset.original){
       const seconds=el.valueAsNumber*3600
       if(el.value!==''&&(!Number.isFinite(seconds)||seconds>Number.MAX_SAFE_INTEGER))throw Error('请检查计算时间。')
       s.durationSeconds=el.value===''?null:Math.round(seconds*1000)/1000
     }
     continue
   }
   if(el.value===el.dataset.original)continue
   if(name==='gapEv')s[name]=el.value===''?null:Number(el.value)
   else if(name==='path'){
     if(/[\r\n]/.test(el.value.trim()))throw Error('计算目录只能填写一行。')
     s.path=el.value.trim()
   }
   else s[name]=name==='owner'?el.value.trim():el.value
  }
  if(s.status==='claimed'&&!s.owner)throw Error('请填写负责人，或将状态改为未开始以释放认领。')
  draft.stages[key]=s
 }
 function draw(){
  const current=++token
  const s=draft.stages[key]
  const stageInfo=c.stages.find(x=>x.key===key)
  const isDos=key==='hse_dos'
  const legacyDos=!isDos&&(s.dos||s.gapEv!=null)
  $('.tabs').innerHTML=c.stages.map(x=>`<button class="${x.key===key?'current':''}" data-tab="${x.key}"><i class="dot" style="--tone:${c.statuses.find(z=>z.key===draft.stages[x.key].status).color||'#64748b'}"></i>${h(x.label)}</button>`).join('')
  const disabled=edit?'':'disabled'
  const original=row.stages[key]
  const allowClaim=c.statuses.some(x=>x.key==='claimed')&&original.status==='todo'&&!original.owner
  const mayRelease=original.status==='claimed'
  const clusters=activeClusters(c)
  const select=(name,label,pairs)=>`<label class="field">${label}<select data-field="${name}" ${disabled}>${options(pairs,s[name]||'')}</select></label>`
  fields().innerHTML=`<div class="formgrid">
  ${stageInfo.description?'<p class="muted full">'+h(stageInfo.description)+'</p>':''}
  <div class="full assign"><div class="row-between"><label for="owner">阶段负责人</label><small>${h(s.updatedBy)} ${when(s.updatedAt)}</small></div>
  <div class="flex"><input id="owner" data-field="owner" value="${h(s.owner)}" maxlength="40" autocomplete="off" placeholder="未分配" ${disabled}>
  ${edit&&(allowClaim||mayRelease)?'<button class="btn" id="claim"></button>':''}</div><p class="hint" id="ownerHelp"></p></div>
  ${select('status','计算状态 · 手动确认',c.statuses.filter(x=>x.key!=='claimed'||allowClaim||mayRelease).map(x=>[x.key,x.label]))}
  ${select('cluster','计算集群',[['','待指定'],...clusters.map(k=>[k.id,k.short||k.name])])}
  <div class="full field"><div class="row-between"><label for="calcPath">计算目录</label>
   <button type="button" class="link" id="showPath" aria-controls="calcPath"></button></div>
   <div class="flex"><button type="button" class="path-cover" id="pathCover">路径已隐藏，点击显示</button>
   <textarea id="calcPath" data-field="path" rows="2" autocomplete="off" spellcheck="false" placeholder="填写计算目录" ${edit?'':'readonly'} hidden></textarea>
   <button type="button" class="icon" id="copyPath" aria-label="复制计算目录" title="复制计算目录">${icon('copy')}</button></div></div>
  ${isDos?'':`
  ${edit?'<div class="full" id="stageTiming"></div>':''}
  <label class="field">计算时间（小时）<input type="number" data-field="durationHours" min="0" step="any" value="${h(durationHours(s.durationSeconds))}" placeholder="拖入 .out 或手动填写" ${disabled}></label>
  <label class="field">磁序 · 手动确认<input type="text" data-field="magneticMoment" autocomplete="off" value="${h(s.magneticMoment)}" placeholder="如 FM、AFM 或待确认" ${disabled}></label>
  <section class="full moments" id="magneticData" hidden></section>`}
  ${legacyDos?`<p class="full hint">历史记录 · 只读${s.gapEv!=null?' · 带隙 '+h(s.gapEv)+' eV':''}。新曲线请在 HSE DOS 中录入。</p>`:''}
  ${isDos||s.dos?'<div class="full" id="stageGap"></div>':''}
  ${isDos?`<label class="field full">带隙（eV）<input type="number" data-field="gapEv" min="0" step="any" value="${h(s.gapEv)}" ${disabled}></label>`:''}</div>`
  const path=$('#calcPath'),cover=$('#pathCover'),toggle=$('#showPath'),copy=$('#copyPath')
  path.value=s.path??''
  for(const el of fields().querySelectorAll('[data-field]'))el.dataset.original=el.value
  const get=name=>fields().querySelector('[data-field="'+name+'"]')
  function showPath(visible){
    path.hidden=!visible
    cover.hidden=visible
    toggle.textContent=visible?'隐藏路径':'显示路径'
    toggle.setAttribute('aria-expanded',String(visible))
  }
  showPath(!path.value)
  toggle.onclick=cover.onclick=()=>showPath(path.hidden)
  path.oninput=()=>{copy.innerHTML=icon('copy')}
  copy.onclick=async()=>{
   try{
    if(!path.value)throw Error('尚未填写路径。')
    await navigator.clipboard.writeText(path.value)
    if(current===token)copy.innerHTML=icon('check')
   }catch{report('路径为空或剪贴板不可用，请先显示路径再复制。')}
  }
  const moments=table=>renderMoments($('#magneticData'),table,row.id,key)
  if(!isDos)moments(s.magnetism)
  if(isDos||s.dos)stageGap($('#stageGap'),row.id,stageInfo,get('gapEv'),row,c,s,edit&&isDos)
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
      report('');assignment()
    }
  }
  if(local)$('#editorActor').oninput=assignment
  assignment()
  fields().oninput=e=>{
    if(['owner','status'].includes(e.target.dataset.field))assignment()
  }
  if(isDos)return
  const readOutput=stageTiming($('#stageTiming'),row.id,stageInfo,get('durationHours'),row,c,table=>{
    if(current!==token)return
    if(table)s.magnetism=table
    else if(original.magnetism)s.magnetism=original.magnetism
    else delete s.magnetism
    moments(s.magnetism)
  })
  if(output){
    const file=output
    output=null
    $('#stageTiming').scrollIntoView({block:'nearest'})
    readOutput([file])
  }
 }
 draw()
 $('.tabs').onclick=e=>{
   const el=e.target.closest('[data-tab]');if(!el||el.dataset.tab===key)return
   try{collect();key=el.dataset.tab;draw();report('')}catch(e){report(e.message)}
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
