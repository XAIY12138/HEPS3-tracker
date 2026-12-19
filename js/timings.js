import {parseCp2kFile} from './cp2k.js?v=4'
import {dosId} from './dos.js?v=4'
import {icon} from './icons.js?v=4'
import {durationHours,formatDuration} from './model.js?v=4'

// Filename hints only. Do not infer calculation status or fold restarts together.
export function suggest(name,config,data){
 const match=name.match(/(?:^|[_-])(\d+)[p.](\d+)(?=[_.-]|$)/i)
 const id=match?match[1]+'.'+match[2]:''
 const stage=/_HSE_DOS\.out$/i.test(name)?'hse_dos':
  /_D3BJ_600Ry(?:_ATOMIC)?\.out$/i.test(name)?'d3bj_600Ry':''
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
 if(!/\.out$/i.test(file.name))throw Error('请拖入 CP2K 的 .out 文件。')
 const target=dosId(file.name)
 if(target&&target!==id)throw Error('文件编号 '+target+' 与当前组分 '+id+' 不符。')
 const stage=/(?:^|[_-])HSE(?:06)?[_-]DOS(?=[_.-])/i.test(file.name)?'hse_dos':
   /(?:^|[_-])D3BJ(?=[_.-])/i.test(file.name)?'d3bj_600Ry':
   /(?:^|[_-])CELL_fixC\.out$/i.test(file.name)?'cell_fixC':''
 if(stage&&stage!==key)throw Error('文件名与当前计算阶段不符，请核对后再拖入。')
 const {runs,unmatchedStarts,unmatchedEnds}=await parseCp2kFile(file)
 if(!runs.length)throw Error('未找到完整的 PROGRAM STARTED AT 和 PROGRAM ENDED AT 时间对，已保留原值。')
 return {seconds:runs.map(r=>r.durationSeconds),incomplete:!!(unmatchedStarts||unmatchedEnds)}
}

export function stageTiming(box,id,stage,field){
 box.innerHTML=`<div class="import-box timing-drop"><div class="row-between"><div>
   <h3>${icon('clock')} 读取计算时间</h3><p>拖入 CP2K 的 .out 文件，自动换算为小时。</p></div>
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
   message('正在读取计算时间…')
   try{
     if(files.length!==1)throw Error('请一次拖入一份 .out 文件。')
     const {seconds,incomplete}=await readStageTiming(files[0],id,stage.key)
     if(ticket!==serial||!box.isConnected||!field.isConnected||box.closest('[inert]'))return
     function apply(index){
       const duration=seconds[index]
       field.value=String(durationHours(duration))
       field.dataset.seconds=String(duration)
       field.dataset.importedHours=field.value
       applying=true
       try{field.dispatchEvent(new Event('input',{bubbles:true}))}
       finally{applying=false}
     }
     message(files[0].name+' · '+(seconds.length>1?'默认填入最后一段完整运行。':'已填入计算时间。')+
       (incomplete?'存在不完整的时间标记，未结束的运行未计入。':'')+'保存记录后生效。')
     if(seconds.length>1){
       const select=document.createElement('select')
       select.setAttribute('aria-label','选择完整运行段')
       seconds.forEach((duration,i)=>select.add(new Option('第 '+(i+1)+' 段 · '+formatDuration(duration),String(i))))
       select.selectedIndex=seconds.length-1
       select.onchange=()=>apply(select.selectedIndex)
       result.append(select)
     }
     apply(seconds.length-1)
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
}
