import {readOutput,identifyOutput,checkComposition,checkMagneticCounts} from './outputs.js?v=11'
import {icon} from './icons.js?v=11'
import {durationHours,formatDuration} from './model.js?v=11'

// Filename hints only. Do not infer calculation status or fold restarts together.
export function suggest(name,config,data){
 const {id,stage}=identifyOutput(name)
 return {id:data.compositions.some(r=>r.id===id)?id:'',stage:config.stages.some(s=>s.key===stage)?stage:''}
}
export function applyTimings(data,changes,now){
 if(!changes.length)throw Error('请先选择要登记的记录。')
 const next=structuredClone(data),seen=new Set()
 for(const {id,stage,timing} of changes){
   const row=next.compositions.find(r=>r.id===id)
   if(!row||!stage||!Object.hasOwn(row.stages,stage)||!timing)throw Error('请为勾选的每一项指定组分、阶段和运行时段。')
   const key=id+'/'+stage
   if(seen.has(key))throw Error('同一阶段只能登记一段时间，请取消重复勾选。')
   seen.add(key)
   const {startedAt,endedAt,durationSeconds}=timing
   Object.assign(row.stages[stage],{startedAt,endedAt,durationSeconds})
   row.updatedAt=now
 }
 return next
}

// 文件名可同时出现 CELL_fixC、D3BJ 和 HSE_DOS，最后一步的标记优先。
export async function readStageTiming(file,id,key){
 const {seconds,incomplete}=await readOutput(file,id,key)
 return {seconds,incomplete}
}

export function stageTiming(box,id,stage,field,row,config,onMoments){
 box.innerHTML=`<div class="import-box timing-drop"><div class="row-between"><div>
   <h3>${icon('clock')} 读取时间和磁矩</h3><p>拖入 CP2K 的 .out，提取耗时（小时）和末次自旋布居。</p></div>
   <button type="button" class="btn">${icon('import')}选择 .out</button>
   <input type="file" accept=".out" hidden></div></div>
   <div role="status" aria-live="polite"></div>`
 const zone=box.firstElementChild,input=zone.querySelector('input'),result=box.lastElementChild
 let serial=0,applying=false
 function message(text){
   const p=document.createElement('p')
   p.className='hint'
   p.textContent=text
   result.replaceChildren(p)
 }
 // 读取时切换阶段、重新选文件或手动改值，旧请求均不应覆盖新内容。
 field.addEventListener('input',()=>{
   if(applying)return
   delete field.dataset.seconds
   delete field.dataset.importedHours
   serial++
   delete box.dataset.reading
   result.replaceChildren()
 })
 async function read(files){
   if(!box.isConnected||box.closest('[inert]'))return
   const ticket=++serial
   box.dataset.reading='true'
   message('正在读取时间和磁矩…')
   try{
     if(files.length!==1)throw Error('请一次拖入一份 .out 文件。')
     checkComposition(files[0].name,row,config)
     const {seconds,incomplete,magnetism}=await readOutput(files[0],id,stage.key,{optimizationOnly:true})
     if(ticket!==serial||!box.isConnected||!field.isConnected||box.closest('[inert]'))return
     const note=document.createElement('p')
     note.className='hint'
     function apply(index){
       const table=magnetism[index]
       try{checkMagneticCounts(table,row,config)}
       catch(e){note.textContent=e.message;return}
       onMoments(table)
       note.textContent=(table?'已填入时间和 '+table.method+' 磁矩。':'未读到完整自旋布居表，只填入时间，保留原有磁矩。')+'磁序不变，保存记录后生效。'
       const duration=seconds[index]
       field.value=String(durationHours(duration))
       field.dataset.seconds=String(duration)
       field.dataset.importedHours=field.value
       applying=true
       try{field.dispatchEvent(new Event('input',{bubbles:true}))}
       finally{applying=false}
     }
     const choose=seconds.length>1||incomplete
     const hint=identifyOutput(files[0].name).stage==='hse_dos'?' · 文件名含 HSE DOS 标记，.out 只录入结构优化。':''
     message(files[0].name+hint+(incomplete?' · 有未配对的时间标记。':'')+(choose?' 请选择要录入的完整运行段。':''))
     if(choose){
       const select=document.createElement('select')
       select.setAttribute('aria-label','选择完整运行段')
       select.add(new Option('请选择运行段',''))
       select.options[0].disabled=true
       seconds.forEach((duration,i)=>select.add(new Option('第 '+(i+1)+' 段 · '+formatDuration(duration)+(magnetism[i]?' · '+magnetism[i].method:' · 仅时间'),String(i))))
       select.onchange=()=>apply(Number(select.value))
       result.append(select)
     }else apply(0)
     result.append(note)
   }catch(err){
     if(ticket===serial&&box.isConnected)message(err.message||'文件读取失败，已保留原值。')
   }finally{
     if(ticket===serial)delete box.dataset.reading
   }
 }
 zone.querySelector('button').onclick=()=>input.click()
 input.onchange=()=>{read([...input.files]);input.value=''}
 box.ondragover=e=>{
   if(!e.dataTransfer.types.includes('Files'))return
   e.preventDefault();e.stopPropagation();zone.classList.add('drag')
 }
 box.ondragleave=e=>{if(!box.contains(e.relatedTarget))zone.classList.remove('drag')}
 box.ondrop=e=>{
   if(!e.dataTransfer.types.includes('Files'))return
   e.preventDefault();e.stopPropagation();zone.classList.remove('drag')
   read([...e.dataTransfer.files])
 }
 return read
}
