import {identifyOutput,checkComposition} from './outputs.js?v=6'
import {readDos,applyGaps} from './dos.js?v=6'
import {escapeHTML as h} from './model.js?v=6'
import {icon} from './icons.js?v=6'
import {$,options} from './views.js?v=6'

const round=v=>Number(v.toFixed(3))
function chooser(container,multiple,read){
 container.innerHTML=`<div class="import-box dos-drop"><div class="row-between"><div>
 <h3>${icon('curve')} ${multiple?'拖入一个或多个 .dos 文件':'读取带隙'}</h3>
 <p>${multiple?'CP2K curve.dos · 原文件仅在本机读取。':'拖入 curve.dos，预览总态密度曲线。'}</p></div>
 <button class="btn" type="button">${icon('import')}选择 .dos</button>
 <input type="file" accept=".dos" ${multiple?'multiple':''} hidden></div></div>`
 const box=container.firstElementChild,input=box.querySelector('input')
 box.querySelector('button').onclick=()=>input.click()
 input.onchange=()=>{read([...input.files]);input.value=''}
 const zone=multiple?container.closest('.modal-body'):box
 zone.ondragover=e=>{
   if(!e.dataTransfer.types.includes('Files'))return
   e.preventDefault();box.classList.add('drag')
 }
 zone.ondragleave=e=>{if(!zone.contains(e.relatedTarget))box.classList.remove('drag')}
 zone.ondrop=e=>{
   if(!e.dataTransfer.types.includes('Files'))return
   e.preventDefault();box.classList.remove('drag')
   if(!zone.closest('[inert]'))read([...e.dataTransfer.files])
 }
}

// Preserve extrema per bin when showing tens of thousands of samples.
function chart(curve,wide){
 const {energy:x,total:y,estimate,zero}=curve
 const full=wide||zero==='ABSOLUTE'||x[0]>0||x.at(-1)<0
 const low=full?x[0]:Math.max(x[0],Math.min(-.65,(estimate?.vbm||0)-.4))
 const high=full?x.at(-1):Math.min(x.at(-1),Math.max(1.4,(estimate?.cbm||0)+.5))
 const start=x.findIndex(v=>v>=low),end=x.findLastIndex(v=>v<=high)
 let top=0
 for(let i=start;i<=end;i++)top=Math.max(top,y[i])
 if(!full&&(!top||end-start<4))return chart(curve,true)
 const px=v=>46+510*(v-low)/(high-low),py=v=>146-130*v/top
 const line=[]
 const stride=Math.ceil((end-start+1)/900)
 for(let i=start;i<=end;i+=stride){
   let max=i,min=i
   for(let j=i+1;j<=end&&j<i+stride;j++){
     if(y[j]>y[max])max=j
     if(y[j]<y[min])min=j
   }
   for(const j of max===min?[min]:[min,max].sort((a,b)=>a-b))line.push(px(x[j]).toFixed(2)+','+py(y[j]).toFixed(2))
 }
 const ticks=[0,.25,.5,.75,1].map(f=>`<text x="${46+510*f}" y="166" text-anchor="middle">${round(low+(high-low)*f)}</text>`).join('')
 const guides=[0,.5,1].map(f=>`<path d="M46 ${py(f*top)}H556"/><text x="40" y="${py(f*top)+4}" text-anchor="end">${Number((top*f).toPrecision(3))}</text>`).join('')
 const svg=`<svg viewBox="0 0 580 192" role="img" aria-label="总态密度曲线，横轴能量 eV，纵轴态密度" class="dos-plot">
 <g class="guides">${guides}${ticks}<text x="300" y="187" text-anchor="middle">能量 (eV)</text></g>
 <g class="edges"></g><polyline points="${line.join(' ')}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`
 return {svg,px,low,high}
}
function preview(container,curve,change){
 const {estimate,spin,zero}=curve
 const desc=zero==='HOCO'?'以 HOCO 为 0，取其右侧首个分离峰的峰心。':'取费米能级两侧分离峰的峰心差。'
 container.innerHTML=`<div class="row-between dos-legend"><strong>总态密度 ${spin?'· α + β':''}</strong>
 <button class="link range">完整曲线</button></div>
 <div class="dos-graph"></div><div class="dos-controls">
 <label class="field">价带顶 (eV)<input class="vbm" type="number" step="any"></label>
 <label class="field">导带底 (eV)<input class="cbm" type="number" step="any"></label>
 <label class="field">带隙 (eV)<input type="number" class="gap-edit" step="any" min="0"></label></div>
 <p class="hint">${estimate?'估算 '+estimate.gapEv+' eV。'+desc+'展宽会影响结果。':'无法确定分离的带边。请核对曲线并手动输入带隙。'} 数值可修改。</p>`
 const find=s=>container.querySelector(s)
 const graph=find('.dos-graph'),range=find('.range'),a=find('.vbm'),b=find('.cbm'),gap=find('.gap-edit')
 let wide=zero==='ABSOLUTE'||curve.energy[0]>0||curve.energy.at(-1)<0,plot
 if(estimate){a.value=round(estimate.vbm);b.value=round(estimate.cbm);gap.value=estimate.gapEv}
 function value(){return gap.value!==''&&gap.validity.valid?gap.valueAsNumber:null}
 function mark(){
   const {low,high,px}=plot
   const left=a.valueAsNumber,right=b.valueAsNumber
   const inside=v=>v>=low&&v<=high
   const visible=inside(left)&&inside(right)&&right>=left
   find('.edges').innerHTML=(visible?`<rect x="${px(left)}" y="16" width="${px(right)-px(left)}" height="130" fill="currentColor" opacity=".1"/>`:'')+
     [left,right].filter(inside).map(v=>`<path stroke="currentColor" stroke-dasharray="4 3" d="M${px(v)} 16V146"/>`).join('')
   change(value())
 }
 function draw(){
   plot=chart(curve,wide)
   graph.innerHTML=plot.svg
   range.textContent=wide?'带边附近':'完整曲线'
   range.hidden=zero==='ABSOLUTE'||curve.energy[0]>0||curve.energy.at(-1)<0
   mark()
 }
 range.onclick=()=>{wide=!wide;draw()}
 a.oninput=b.oninput=()=>{
   const diff=b.valueAsNumber-a.valueAsNumber
   gap.value=diff>=0&&Number.isFinite(diff)?round(diff):''
   mark()
 }
 gap.oninput=()=>{
   b.value=a.value!==''&&value()!=null?round(a.valueAsNumber+value()):''
   mark()
 }
 draw()
 return value
}

export function stageGap(box,id,stage,field,row,config){
 const area=document.createElement('div'),out=document.createElement('div')
 box.append(area,out)
 let serial=0
 chooser(area,false,async files=>{
   const index=++serial
   out.className='dos-output';out.textContent='正在读取…'
   try{
     if(files.length!==1)throw Error('请拖入一份 .dos 文件。批量处理请用总览的「读取带隙」。')
     const file=files[0],target=identifyOutput(file.name).id
     checkComposition(file.name,row,config)
     if(target&&target!==id)throw Error('文件编号 '+target+' 与当前组分 '+id+' 不符，未填入。')
     const curve=await readDos(file)
     if(index!==serial||!out.isConnected)return
     out.innerHTML=`<p class="muted">${h(file.name)}</p><div class="preview"></div>
      <div class="row-between pad-top"><small>${h(id)} / ${h(stage.label)} · 填入后点「保存记录」</small><button class="btn apply-gap">填入带隙</button></div>`
     const apply=out.querySelector('.apply-gap')
     const get=preview(out.querySelector('.preview'),curve,value=>{
       apply.disabled=value==null;apply.textContent='填入带隙'
     })
     apply.onclick=()=>{
       if(get()==null)return
       field.value=get()
       field.dispatchEvent(new Event('input',{bubbles:true}))
       apply.textContent='已填入，待保存'
     }
   }catch(error){if(index===serial)out.textContent=error.message}
 })
}

export function importGaps({state:{config,data},modal,report,files=[],commit}){
 const items=new Set()
 modal({title:'读取带隙',style:'wide',html:`<div id="gapDrop"></div>
 <p class="hint">${commit?'核对组分、阶段和带隙后保存。已有数值需要手动勾选替换，不改变计算状态。':'当前仅在本机预览。连接可写的私有库后才能保存带隙。'}</p>
 <div id="gapFiles" aria-live="polite"></div>`,confirm:commit?'保存所选带隙':'',buttons:commit?'':'<button class="btn" data-close>关闭</button>',
 onConfirm:async()=>{
   const changes=[]
   for(const item of items)if(item.check?.checked)changes.push({id:item.id.value,stage:item.stage.value,gapEv:item.get()})
   await commit(applyGaps(data,changes),'gap '+changes.map(v=>'['+v.id+'] '+v.stage).join(', '))
 }})
 const list=$('#gapFiles'),ok=$('#confirm')
 function update(){
   if(ok)ok.disabled=![...items].some(item=>item.check?.checked)||[...items].some(item=>item.reading)
 }
 async function append(entries){
   if(!list.isConnected||list.closest('.modal-body').inert)return
   report('')
   const batch=entries.map(file=>{
     const node=document.createElement('section')
     node.className='dos-output'
     node.innerHTML=`<div class="row-between"><p class="muted">${h(file.name)}</p>
       <button class="icon plain" aria-label="移除文件">${icon('close')}</button></div>
       <div class="preview">正在读取…</div>`
     list.append(node)
     const item={file,node,reading:true}
     node.querySelector('button').onclick=()=>{items.delete(item);node.remove();update()}
     items.add(item)
     return item
   })
   update()
   for(const item of batch){
     if(!list.isConnected)return
     const {file,node}=item
     const graph=node.querySelector('.preview')
     try{
       const id=identifyOutput(file.name).id,curve=await readDos(file)
       if(!node.isConnected)continue
       item.get=preview(graph,curve,()=>update())
       if(commit){
         const row=data.compositions.find(r=>r.id===id)
         const suggested=config.stages.find(s=>s.key==='hse_dos')?.key||''
         const target=document.createElement('div')
         target.innerHTML=`<div class="formgrid pad-top"><label class="field">组分<select class="id">${options([['','选择组分'],...data.compositions.map(r=>[r.id,r.id])],row?.id||'')}</select></label>
         <label class="field">阶段<select class="stage">${options([['','选择阶段'],...config.stages.map(s=>[s.key,s.label])],suggested)}</select></label></div>
         <label class="flex pad-top"><input type="checkbox"><span></span></label>`
         node.append(target)
         item.check=target.querySelector('input');item.id=target.querySelector('.id');item.stage=target.querySelector('.stage')
         function select(auto=false){
           const record=data.compositions.find(r=>r.id===item.id.value)?.stages[item.stage.value]
           let mismatch=''
           if(record)try{checkComposition(file.name,data.compositions.find(r=>r.id===item.id.value),config)}
           catch(e){mismatch=e.message}
           item.check.disabled=!record||!!mismatch
           item.check.checked=auto&&!item.check.disabled&&record.gapEv==null&&item.get()!=null
           target.querySelector('span').textContent=mismatch?mismatch:!record?'请指定组分和阶段':record.gapEv!=null?'替换已有的 '+record.gapEv+' eV':'保存此带隙'
           update()
         }
         item.id.onchange=item.stage.onchange=()=>select()
         item.check.onchange=update
         select(true)
       }
     }catch(error){graph.textContent=error.message;graph.classList.add('warn')}
     finally{item.reading=false;update()}
   }
 }
 chooser($('#gapDrop'),true,append)
 if(files.length)append(files)
 else update()
}
