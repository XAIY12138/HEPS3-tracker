
import {parseCp2kFile} from './cp2k.js'
import {escapeHTML as h,formatDuration} from './model.js'
import {$,options} from './views.js'
import {icon} from './icons.js'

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
export function importTimings({config,data},modal,commit,report){
 const results=[]
 modal({title:'从 CP2K 输出读取耗时',style:'wide',html:`<div class="import-box" id="timeDrop">
 <div class="row-between"><div><h3>拖入一个或多个 .out 文件</h3><p>在本机配对 PROGRAM STARTED AT 和 PROGRAM ENDED AT。</p></div>
 <button class="btn" id="timeChoose">${icon('import')}选择文件</button>
 <input type="file" hidden accept=".out,.log,.txt" id="timeFiles" multiple></div></div>
 <p class="hint">只更新勾选阶段的起止时间与耗时，计算状态由你另行确认。已有耗时的记录需手动勾选覆盖。</p>
 <div class="time-list" aria-live="polite" id="timeList"></div>`,
 confirm:'保存所选耗时',onConfirm:async()=>{
   const changes=[]
   for(const box of $('#timeList').querySelectorAll('.time-entry')){
    if(!box.querySelector('input:checked'))continue
    const {runs}=results[Number(box.dataset.index)]
    changes.push({id:box.querySelector('.id').value,stage:box.querySelector('.stage').value,timing:runs[Number(box.querySelector('.run').value)]})
   }
   const next=applyTimings(data,changes,new Date().toISOString())
   await commit(next,'timing '+changes.map(x=>'['+x.id+'] '+x.stage).join(', '))
 }})
 const list=$('#timeList'),drop=$('#timeDrop'),pick=$('#timeChoose'),files=$('#timeFiles'),ok=$('#confirm')
 ok.disabled=true
 let reading=false
 function render(item,i){
  const {name,runs,unmatchedStarts,unmatchedEnds}=item
  const {id,stage}=suggest(name,config,data)
  const block=document.createElement('div')
  block.className='time-entry';block.dataset.index=i;list.append(block)
  if(!runs.length){
    block.innerHTML=`<p>${h(name)}</p><p class="hint warn">${item.error?'读取失败':'没有可配对的起止时间'}，跳过此文件。</p>`
    return
  }
  const ambiguous=unmatchedStarts+unmatchedEnds>0||runs.length>1
  block.innerHTML=`<label class="flex"><input type="checkbox">${h(name)}</label>
  <div class="formgrid"><select class="id" aria-label="组分">${options([['','选择组分'],...data.compositions.map(x=>[x.id,x.id])],id)}</select>
  <select class="stage" aria-label="计算阶段">${options([['','选择阶段'],...config.stages.map(x=>[x.key,x.label])],stage)}</select></div>
  <select class="run" aria-label="运行时段">${options(runs.map((r,n)=>[n,r.startedAt.replace('T',' ')+' → '+r.endedAt.replace('T',' ')]),runs.length-1)}</select>
  <p class="hint">${ambiguous?'完整时段 '+runs.length+' 个，未配对标记 '+(unmatchedStarts+unmatchedEnds)+' 个。请核对所选时段。':''}</p>
  <div class="time-detail"></div>`
  const check=block.querySelector('input')
  function update(initial){
    const selected=data.compositions.find(x=>x.id===block.querySelector('.id').value)
    const record=selected?.stages[block.querySelector('.stage').value]
    const value=runs[Number(block.querySelector('.run').value)]
    const existing=record&&(record.durationSeconds!=null||record.startedAt||record.endedAt)
    check.checked=!!record&&!existing&&initial&&!ambiguous
    block.querySelector('.time-detail').innerHTML=`<strong>${formatDuration(value.durationSeconds)}</strong> ${existing?'<small>已有记录 '+formatDuration(record.durationSeconds)+'，勾选后将替换。</small>':''}`
  }
  block.querySelectorAll('select').forEach(el=>el.onchange=()=>update(false))
  update(true)
 }
 async function inspect(entries){
   if(reading||!entries.length)return
   reading=true;pick.disabled=ok.disabled=true;list.replaceChildren();results.length=0;report('')
   for(const file of entries){
      let result
      try{result=await parseCp2kFile(file)}catch{result={error:true,runs:[]}}
      if(!list.isConnected)return
      const item={name:file.name,...result}
      render(item,results.length);results.push(item)
   }
   reading=pick.disabled=false
   ok.disabled=!results.some(i=>i.runs.length)
 }
 pick.onclick=()=>files.click()
 files.onchange=()=>{inspect([...files.files]);files.value=''}
 drop.ondragover=e=>{e.preventDefault();drop.classList.add('drag')}
 drop.ondragleave=()=>drop.classList.remove('drag')
 drop.ondrop=e=>{e.preventDefault();drop.classList.remove('drag');inspect([...e.dataTransfer.files])}
}
