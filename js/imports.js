import {escapeHTML as h,parseCSV,durationHours,validateData} from './model.js?v=15'
import {isPure,rowSites,systemKey,systemLabel} from './systems.js?v=15'
import {newTask} from './tasks.js?v=15'
import {$,chemistry} from './views.js?v=15'
import {icon} from './icons.js?v=15'
import {prefixId,readOptimization,checkComposition} from './outputs.js?v=15'
import {makeDosPlot,readDos} from './dos.js?v=15'
import {dosSvg} from './gaps.js?v=15'
import {absoluteMoment} from './magnetism.js?v=15'
import {renderMoments} from './moments.js?v=15'

// Preserve the first filename field as text. The later fields describe the structure.
const vaspId=name=>/\.vasp$/i.test(name)&&name.slice(0,-5).match(/^(\d+(?:[.p]\d+)?)(?:_|$)/i)
export function parseVasp(name,text,config){
 const match=vaspId(name)
 if(!match)throw Error('文件名应以数字编号开头，编号和后续说明之间用下划线分隔。')
 const lines=text.split(/\r\n?|\n/,7)
 const fields=line=>line.split(/[!#]/,1)[0].trim().split(/\s+/)
 if(lines.length<7)throw Error('结构文件缺少元素或数量行。')
 const elements=fields(lines[5]),numbers=fields(lines[6])
 if(elements.length!==numbers.length||new Set(elements).size!==elements.length||
    !numbers.every(n=>/^\d+$/.test(n)&&Number.isSafeInteger(Number(n)))){
   throw Error('请检查第 6、7 行，元素不能重复，原子数须为一一对应的非负整数。')
 }
 const counts={}
 for(const [i,el] of elements.entries()){
   if(el==='P'||el==='S')continue
   if(Number(numbers[i])===0&&!config.elements.includes(el))continue
   if(!config.elements.includes(el))throw Error('第 6 行含未配置的元素 '+el+'。')
   counts[el]=Number(numbers[i])
 }
 const row=newTask(config,[],{id:match[1],counts})
 const sites=rowSites(row,config)
 for(const [el,n] of [['P',sites],['S',3*sites]]){
   if(elements.includes(el)&&Number(numbers[elements.indexOf(el)])!==n)throw Error('结构中 '+el+' 的原子数与 MPS₃ 比例不符。')
 }
 return row
}

export async function readCompositionFile(file,config,id=''){
 if(/\.vasp$/i.test(file.name)){
   const header=file.slice(0,64*1024),text=await header.text()
   if(header.size<file.size&&text.split(/\r\n?|\n/,8).length<8)throw Error('结构文件的表头过长。')
   if(id&&!/^\d+(?:[.p]\d+)?$/i.test(id))throw Error('请填写数字编号，可带小数点。')
   return {additions:[parseVasp(id?id+'.vasp':file.name,text,config)],duplicates:[]}
 }
 if(!/\.(csv|tsv|txt)$/i.test(file.name))throw Error('仅支持 .vasp、.csv、.tsv 和 .txt 文件。')
 const group=parseCSV(await file.text(),config,[])
 if(!group.additions.length)throw Error('表格缺少组分数据。')
 return group
}

// Rebuild on removal, so the next copy of an ID can become the one being imported.
export function prepareImports(sources,rows){
 const seen=new Set(rows.map(r=>r.id)),additions=[],duplicates=[]
 const groups=sources.map(source=>{
   if(source.reading||source.error)return source
   const fresh=[],skipped=[...source.duplicates]
   for(const row of source.additions){
     if(seen.has(row.id))skipped.push(row.id)
     else{seen.add(row.id);fresh.push(row);additions.push(row)}
   }
   for(const id of skipped)duplicates.push(id)
   return {...source,additions:fresh,duplicates:skipped}
 })
 const ready=additions.length>0&&!groups.some(g=>g.reading||g.error)
 return {groups,additions,duplicates,ready}
}

export function importCompositions({config,rows,modal,report,save,files=[]}){
 const sources=[]
 modal({title:'导入组分',style:'wide',html:`
 <div class="import-box" id="compositionDrop">
   <div class="row-between">
     <div><h3>拖入一个或多个 .vasp 结构文件</h3><p>也支持 CSV、TSV 和 TXT 表格，可分批拖入。</p></div>
     <button class="btn" id="chooseCompositions">${icon('import')}选择文件</button>
     <input type="file" hidden multiple id="csv" accept=".vasp,.csv,.tsv,.txt">
   </div>
 </div>
 <p class="hint">按第 6、7 行读取元素与数量。${isPure(config)?'每份结构只含一种金属，位点数按结构确定。':'金属位点应合计 '+config.metalSites+'，不计 P、S。'}文件名无编号时可手动填写。结构文件留在本机。</p>
 <details class="task-locations pad-top">
   <summary>粘贴 Excel 或 CSV 表格</summary>
   <label class="field pad-top">首列为 id，其他列为金属元素的原子数
     <textarea rows="4" id="bulk" placeholder="id,${config.elements.join(',')}" spellcheck="false"></textarea>
   </label>
 </details>
 <p id="preview" class="form-note" role="status"></p>
 <div id="importList"></div>`,
 confirm:'确认导入',onConfirm:async()=>{
   const result=collect()
   if(!result.ready)throw Error('请先检查导入预览。')
   await save(result.additions)
 }})
 const input=$('#csv'),bulk=$('#bulk'),preview=$('#preview'),list=$('#importList'),ok=$('#confirm')
 const drop=$('#compositionDrop'),body=drop.closest('.modal-body')
 function collect(){
   const groups=sources.slice()
   if(bulk.value.trim()){
     const name='粘贴的表格'
     try{groups.push({name,...parseCSV(bulk.value,config,[])})}
     catch(e){groups.push({name,error:e.message})}
   }
   return prepareImports(groups,rows)
 }
 function render(){
   report('')
   const {groups,additions,duplicates,ready}=collect()
   ok.disabled=!ready
   preview.textContent=groups.length?`新增 ${additions.length} 个组分，跳过 ${duplicates.length} 个重复编号。`:'确认导入后，新组分的各阶段均为「未开始」。'
   if(groups.some(g=>g.error))preview.textContent+='请先修正或移除错误项。'
   list.innerHTML=groups.map((g,i)=>{
     const remove=i<sources.length?`<button class="icon plain" data-remove-file="${i}" aria-label="移除 ${h(g.name)}">${icon('close')}</button>`:''
     const header=`<div class="row-between"><p class="muted">${h(g.name)}</p>${remove}</div>`
     let content
     if(g.reading)content='<p class="hint">正在读取…</p>'
     else if(g.error)content=`<p class="warn" role="alert">${h(g.error)}</p>`
     else{
       content=g.additions.map(row=>`<p><code class="row-id">${h(row.id)}</code>　${chemistry(row,config)}${isPure(config)?' · '+rowSites(row,config)+' 个金属位点':''}</p>`).join('')
       if(g.duplicates.length)content+=`<p class="hint">编号重复，已跳过 ${h(g.duplicates.join('、'))}</p>`
     }
     if(g.file&&!g.reading)content+=`<div class="flex"><label class="field">组分编号<input data-source-id="${i}" spellcheck="false" placeholder="请填写数字编号" value="${h(g.id)}"></label><button class="btn" data-set-id="${i}">识别结构</button></div>`
     return `<div class="audit pad-top">${header}${content}</div>`
   }).join('')
 }
 async function append(entries){
   const batch=Array.from(entries,file=>({file,source:{name:file.name,reading:true}}))
   if(!batch.length||body.inert)return
   for(const {source} of batch)sources.push(source)
   render()
   for(const {file,source} of batch){
     if(!list.isConnected)return
     try{Object.assign(source,await readCompositionFile(file,config))}
     catch(e){
       source.error=e.message||'无法读取文件。'
       if(/\.vasp$/i.test(file.name)&&!vaspId(file.name))source.file=file
     }
     source.reading=false
   }
   if(list.isConnected&&!body.inert)render()
 }
 list.oninput=e=>{
   if(!e.target.matches('[data-source-id]'))return
   const source=sources[Number(e.target.dataset.sourceId)]
   source.id=e.target.value.trim()
   source.error='请按「识别结构」确认编号。'
   ok.disabled=true
 }
 list.onclick=async e=>{
   const button=e.target.closest('[data-set-id]')
   if(button){
     const source=sources[Number(button.dataset.setId)]
     source.reading=true;render()
     try{
       Object.assign(source,await readCompositionFile(source.file,config,source.id))
       delete source.error
     }catch(error){source.error=error.message}
     source.reading=false
     if(list.isConnected)render()
     return
   }
   const el=e.target.closest('[data-remove-file]')
   if(el){sources.splice(Number(el.dataset.removeFile),1);render()}
 }
 bulk.oninput=render
 $('#chooseCompositions').onclick=()=>input.click()
 input.onchange=()=>{append(input.files);input.value=''}
 body.ondragover=e=>{
   if(!e.dataTransfer.types.includes('Files'))return
   e.preventDefault();e.stopPropagation();drop.classList.add('drag')
 }
 body.ondragleave=e=>{if(!body.contains(e.relatedTarget))drop.classList.remove('drag')}
 body.ondrop=e=>{
   if(!e.dataTransfer.types.includes('Files'))return
   e.preventDefault();e.stopPropagation();drop.classList.remove('drag');append(e.dataTransfer.files)
 }
 if(files.length)append(files)
 else render()
}

// 计算结果只在当前体系中精确匹配。每份文件独立解析，原文及文件名不进入记录。
const fieldsByStage={d3bj_600Ry:['durationSeconds','magnetism'],hse_dos:['gapEv','dos']}
const resultKey=item=>item.id+'/'+item.stage
const matchResult=(name,rows)=>{
 const stage=/\.out$/i.test(name)?'d3bj_600Ry':/\.dos$/i.test(name)?'hse_dos':''
 if(!stage)throw Error('仅接收 .out 和 .dos。结构请另行导入。')
 const id=prefixId(name),row=rows.get(id)
 if(!row)throw Error('当前体系找不到编号 '+id+'，请先核对体系或添加组分。')
 if(!row.stages[stage])throw Error('该组分缺少对应阶段。')
 return {id,stage,row}
}

export async function readBatchResult(file,config,rows){
 const {id,stage,row}=matchResult(file.name,rows)
 const values={},warnings=[]
 let requiresReview=false
 if(stage==='d3bj_600Ry'){
   const opt=await readOptimization(file,row,config)
   warnings.push(...opt.warnings)
   requiresReview=!!opt.requiresReview
   values.durationSeconds=opt.durationSeconds
   if(opt.magnetism)values.magnetism=opt.magnetism
 }else{
   checkComposition(file.name,row,config)
   const curve=await readDos(file)
   if(curve.estimate)values.gapEv=curve.estimate.gapEv
   else warnings.push('未识别到可靠带边，可单独保存曲线或手动填入带隙。')
   try{
     values.dos=makeDosPlot(curve)
     if(values.dos.fermiEv===null)warnings.push('费米能级不明确，曲线沿用文件零点，不标虚线。')
   }catch(error){
     if(values.gapEv==null)throw error
     warnings.push(error.message+' 仅可录入带隙。')
   }
 }
 return {id,stage,values,warnings,requiresReview}
}

export function batchFieldState(record,key,value,requiresReview=false){
 if(value==null)return 'missing'
 if(record[key]==null)return requiresReview?'review':'new'
 if(JSON.stringify(record[key])===JSON.stringify(value))return 'same'
 return 'replace'
}

// 只复制受影响的行与阶段。相同编号的优化结果和 DOS 可以一次保存。
export function applyBatchResults(config,data,changes){
 if(data.system?.archived)throw Error('当前体系已封存，不能录入。')
 if(!changes.length)throw Error('请先选择要录入的结果。')
 const next=data.compositions.slice(),index=new Map(next.map((r,i)=>[r.id,i])),seen=new Set()
 for(const change of changes){
   const {id,stage,values}=change,allowed=fieldsByStage[stage]
   const i=index.get(id),row=next[i]
   if(!row||!Object.hasOwn(fieldsByStage,stage)||!row.stages[stage])throw Error('请核对编号和阶段。')
   if(!values||!Object.keys(values).length||Object.entries(values).some(([key,v])=>!allowed.includes(key)||v==null))
     throw Error('请核对 '+id+' 的录入字段。')
   if(seen.has(resultKey(change)))throw Error(id+' 同一阶段只可选择一份文件。')
   seen.add(resultKey(change))
   next[i]={...row,stages:{...row.stages,[stage]:{...row.stages[stage],...values}}}
 }
 const result={...data,compositions:next}
 validateData(config,result)
 return result
}

export const resultLabel=(key,v)=>{
 if(key==='durationSeconds')return durationHours(v)+' 小时'
 if(key==='magnetism')return '总磁矩 '+Number(v.total.toFixed(6))+' μB · ∑|mᵢ| '+Number(absoluteMoment(v).toFixed(6))+' μB'
 return key==='dos'?'总 DOS 图':v+' eV'
}

export function importResults({state:{config,data},modal,report,files=[],save}){
 const rows=new Map(data.compositions.map(row=>[row.id,row])),items=new Set(),queue=[]
 let running=false
 modal({title:'批量录入 · '+systemLabel(systemKey(config)),style:'wide batch-results',html:`
 <div id="resultDrop" class="import-box"><div class="row-between">
  <div><h3>将 .out 和 .dos 一起拖到这里</h3>
  <p>按文件名开头的编号匹配当前体系，可多次拖入。原文件留在本机。</p></div>
  <button type="button" class="btn" id="chooseResults">${icon('import')}选择文件</button>
  <input type="file" accept=".out,.dos" multiple hidden id="resultInput">
 </div></div>
 <div class="route-pair">
  <div><strong>.out</strong><span>D3(BJ) 优化</span><small>计算时间、磁矩</small></div>
  <div><strong>.dos</strong><span>HSE DOS</span><small>估算带隙、总 DOS 图</small></div>
 </div>
 <p class="hint">仅自动勾选空缺项。替换已有值需手动勾选，保存不改变计算状态和磁序。</p>
 <div id="resultTools" hidden><div class="row-between">
  <strong role="status" id="resultStats"></strong>
  <div class="flex"><button type="button" class="link" id="selectNew">只选空缺</button><button type="button" class="link" id="clearSelection">取消全选</button>
  <label class="flex"><input type="checkbox" id="needsCheck">只看需核对</label></div>
 </div><progress id="resultProgress" aria-label="文件读取进度"></progress></div>
 <div id="resultList"></div>`,buttons:'<span class="hint" id="saveCount"></span><button class="btn" data-close>取消</button>',
 confirm:'确认录入',onConfirm:async()=>{
   if(running||queue.length)throw Error('文件仍在读取，请稍候。')
   const changes=[]
   for(const item of items){
     if(!item.choices||item.duplicate)continue
     const values={}
     for(const [key,choice] of item.choices){
       if(choice.box.checked&&!choice.box.disabled)values[key]=item.values[key]
     }
     if(Object.keys(values).length)changes.push({id:item.id,stage:item.stage,values})
   }
   const next=applyBatchResults(config,data,changes)
   await save(next,[...new Set(changes.map(x=>x.id))],changes.length)
 }})
 const zone=$('#resultDrop'),body=zone.closest('.modal-body'),list=$('#resultList'),ok=$('#confirm')
 const tools=$('#resultTools'),stats=$('#resultStats'),bar=$('#resultProgress'),check=$('#needsCheck')
 const total=$('#saveCount'),input=$('#resultInput')
 const alive=()=>list.isConnected&&list.closest('dialog')?.open
 const selected=item=>item.choices&&[...item.choices.values()].some(c=>c.box.checked&&!c.box.disabled)
 function summary(){
   if(!alive())return
   let loaded=0,attention=0,chosen=0,replaced=0
   const ids=new Set()
   for(const item of items){
     if(item.done)loaded++
     if(item.attention)attention++
     const hidden=check.checked&&!item.attention
     if(item.node.hidden!==hidden)item.node.hidden=hidden
     if(!selected(item))continue
     chosen++;ids.add(item.id)
     for(const c of item.choices.values())if(c.box.checked&&c.state==='replace')replaced++
   }
   tools.hidden=items.size===0
   bar.max=items.size||1;bar.value=loaded;bar.hidden=loaded===items.size
   stats.textContent='已读 '+loaded+' / '+items.size+' 份 · 需核对 '+attention+' 份'
   total.textContent=chosen?ids.size+' 个组分 · '+chosen+' 份文件'+(replaced?' · 替换 '+replaced+' 项':''):'未选择结果'
   ok.disabled=!chosen||running||loaded!==items.size
 }
 function refreshField(item,key,auto){
   const choice=item.choices.get(key),v=item.values[key],record=rows.get(item.id).stages[item.stage]
   const state=batchFieldState(record,key,v,item.requiresReview)
   choice.state=state
   choice.box.disabled=item.duplicate||state==='same'||state==='missing'
   if(auto||choice.box.disabled)choice.box.checked=auto&&state==='new'&&!item.duplicate
   choice.label.textContent=v==null?'带隙待填写':(key==='gapEv'?'带隙 ':'')+resultLabel(key,v)
   choice.note.textContent=state==='same'?'与原记录一致':state==='replace'?
     (key==='dos'?'勾选替换旧图':'替换原值 '+resultLabel(key,record[key])):''
   choice.note.classList.toggle('replace',state==='replace')
 }
 function rowState(item){
   item.attention=!!(item.error||item.duplicate||item.warnings?.length||
     item.choices&&[...item.choices.values()].some(c=>c.state==='replace'||c.state==='missing'))
   item.node.classList.toggle('review',item.attention)
 }
 function duplicates(){
   const counts=new Map()
   for(const item of items)if(item.choices)counts.set(resultKey(item),(counts.get(resultKey(item))||0)+1)
   for(const item of items){
     if(!item.choices)continue
     const duplicate=counts.get(resultKey(item))>1
     if(item.duplicate===duplicate)continue
     item.duplicate=duplicate
     item.node.querySelector('.repeat').hidden=!duplicate
     for(const key of item.choices.keys())refreshField(item,key,true)
     rowState(item)
   }
 }
 function remove(item){
   items.delete(item);item.node.remove()
   duplicates();summary()
 }
 function renderItem(item){
   const {node,values,stage}=item
   const opt=stage==='d3bj_600Ry'
   const content=node.querySelector('.batch-body')
   content.innerHTML=`<div class="batch-fields"></div>
   <div class="repeat" hidden>编号和阶段重复，请选择一份。<button type="button" class="link">只用此文件</button></div>
   <p class="batch-warn">${h(item.warnings.join(' '))}</p>`
   node.querySelector('.repeat button').onclick=()=>{
     for(const other of items)if(other!==item&&other.choices&&resultKey(other)===resultKey(item)){
       items.delete(other);other.node.remove()
     }
     duplicates();summary()
   }
   const choices=content.querySelector('.batch-fields')
   item.choices=new Map()
   for(const key of fieldsByStage[stage]){
     if(key!=='gapEv'&&values[key]==null)continue
     const label=document.createElement('label')
     label.innerHTML='<input type="checkbox"><span><span></span><small></small></span>'
     const box=label.querySelector('input')
     item.choices.set(key,{box,label:label.querySelector('span span'),note:label.querySelector('small')})
     box.onchange=summary
     choices.append(label)
   }
   const detail=document.createElement('details')
   if(opt&&!values.magnetism)return
   detail.innerHTML='<summary>'+(opt?'查看磁矩':'预览总 DOS · 调整带隙')+'</summary>'
   if(!opt){
     const manual=document.createElement('label')
     manual.className='field'
     manual.innerHTML='带隙（eV）<input type="number" min="0" step="any" placeholder="核对后填写">'
     const gap=manual.querySelector('input')
     gap.value=values.gapEv??''
     gap.oninput=()=>{
       values.gapEv=gap.value!==''&&gap.validity.valid?gap.valueAsNumber:null
       refreshField(item,'gapEv',true);rowState(item);summary()
     }
     detail.append(manual)
   }
   const graph=document.createElement('div')
   graph.className=opt?'moments':'dos-figure'
   detail.append(graph)
   detail.ontoggle=()=>{
     if(!detail.open){graph.replaceChildren();return}
     if(opt)renderMoments(graph,values.magnetism,item.id,stage)
     else if(values.dos)graph.innerHTML=dosSvg(values.dos)
   }
   content.append(detail)
 }

 async function drain(){
   if(running)return
   running=true
   let last=performance.now()
   try{
     // 按序读取，避免同时持有多份完整的 DOS 能量数组或 .out 文本。
     while(queue.length&&alive()){
       const item=queue.shift()
       if(!items.has(item))continue
       const node=item.node,stageLabel=node.querySelector('.batch-stage')
       try{
         const target=matchResult(item.file.name,rows)
         stageLabel.textContent=target.id+' · '+(target.stage==='hse_dos'?'HSE DOS':'D3(BJ) 优化')
         const result=await readBatchResult(item.file,config,rows)
         if(!alive()||!items.has(item))continue
         Object.assign(item,result)
         renderItem(item)
         item.duplicate=false
         for(const key of item.choices.keys())refreshField(item,key,true)
       }catch(e){
         item.choices=null
         item.error=e.message||'无法读取该文件。'
         if(!stageLabel.textContent)stageLabel.textContent='未匹配'
         const reason=node.querySelector('.batch-body')
         reason.classList.add('batch-warn');reason.textContent=item.error
       }finally{
         item.done=true;item.file=null
         rowState(item)
       }
       if(performance.now()-last>=80){
         duplicates();summary()
         await new Promise(resolve=>setTimeout(resolve,0))
         last=performance.now()
       }
     }
   }finally{
     running=false
     if(alive()){duplicates();summary()}
   }
 }
 function append(entries){
   if(!alive()||body.inert||!entries.length)return
   report('');check.checked=false
   const fragment=document.createDocumentFragment()
   for(const file of entries){
     const node=document.createElement('section')
     node.className='batch-row'
     node.innerHTML=`<div class="batch-file"><strong class="batch-stage"></strong><span title="${h(file.name)}">${h(file.name)}</span></div>
      <div class="batch-body">正在读取…</div>
      <button class="icon plain" type="button" aria-label="移除 ${h(file.name)}">${icon('close')}</button>`
     const item={file,node}
     node.querySelector('button').onclick=()=>remove(item)
     items.add(item);queue.push(item);fragment.append(node)
   }
   list.append(fragment);summary();drain()
 }
 function setSelection(onlyNew){
   for(const item of items)if(item.choices)for(const c of item.choices.values())
     c.box.checked=onlyNew&&c.state==='new'&&!c.box.disabled
   summary()
 }
 $('#selectNew').onclick=()=>setSelection(true)
 $('#clearSelection').onclick=()=>setSelection(false)
 check.onchange=summary
 $('#chooseResults').onclick=()=>input.click()
 input.onchange=()=>{append([...input.files]);input.value=''}
 body.ondragover=e=>{
   if(!e.dataTransfer.types.includes('Files'))return
   e.preventDefault();e.stopPropagation();zone.classList.add('drag')
 }
 body.ondragleave=e=>{if(!body.contains(e.relatedTarget))zone.classList.remove('drag')}
 body.ondrop=e=>{
   if(!e.dataTransfer.types.includes('Files'))return
   e.preventDefault();e.stopPropagation();zone.classList.remove('drag');append([...e.dataTransfer.files])
 }
 summary();append(files)
}
