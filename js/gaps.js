import {identifyOutput,checkComposition} from './outputs.js?v=11'
import {readDos,applyGaps,makeDosPlot,plotSeries} from './dos.js?v=11'
import {escapeHTML as h} from './model.js?v=11'
import {icon} from './icons.js?v=11'
import {$,options} from './views.js?v=11'

const round=v=>Number(v.toFixed(3))
function chooser(container,multiple,read){
 container.innerHTML=`<div class="import-box dos-drop"><div class="row-between"><div>
 <h3>${icon('curve')} ${multiple?'拖入一个或多个 .dos 文件':'导入总 DOS 与带隙'}</h3>
 <p>${multiple?'CP2K curve.dos · 原文件仅在本机读取。':'拖入 curve.dos，保存总 DOS 图或填入带隙。'}</p></div>
 <button class="btn" type="button">${icon('import')}选择 .dos</button>
 <input type="file" accept=".dos" ${multiple?'multiple':''} hidden></div></div>`
 const box=container.firstElementChild,input=box.querySelector('input')
 box.querySelector('button').onclick=()=>input.click()
 input.onchange=()=>{read([...input.files]);input.value=''}
 const zone=multiple?container.closest('.modal-body'):box
 zone.ondragover=e=>{
   if(!e.dataTransfer.types.includes('Files'))return
   e.preventDefault();e.stopPropagation();box.classList.add('drag')
 }
 zone.ondragleave=e=>{if(!zone.contains(e.relatedTarget))box.classList.remove('drag')}
 zone.ondrop=e=>{
   if(!e.dataTransfer.types.includes('Files'))return
   e.preventDefault();e.stopPropagation();box.classList.remove('drag')
   if(!zone.closest('[inert]'))read([...e.dataTransfer.files])
 }
}

function renderDos(plot,{series,top}){
 const x=e=>Number((130+126*(e+2)).toFixed(4))
 const y=v=>Number((308-288*(v/top)).toFixed(4))
 const line=series.map(([e,v])=>x(e)+','+y(v)).join(' ')
 const ticks=[]
 for(let i=-4;i<=10;i++){
   const pos=x(i/2)
   ticks.push(`<path d="M${pos} 308v-${i%2?6:11}"/>`)
   if(i%2===0)ticks.push(`<text x="${pos}" y="341">${String(i/2).replace('-','−')}</text>`)
 }
 const divisions=top%4===0?4:5
 for(let i=0;i<=divisions;i++){
   const value=top*(i/divisions),pos=y(value)
   const label=String(Number(value.toPrecision(4)))
   ticks.push(`<path d="M130 ${pos}h11"/><text x="116" y="${pos+8}" text-anchor="end" ${label.length>6?'font-size="16"':''}>${label}</text>`)
 }
 const known=plot.fermiEv!==null
 const sub=known?'F':plot.zero==='HOCO'?'HOCO':''
 const title=sub?`<tspan font-style="italic">E</tspan> − <tspan font-style="italic">E</tspan><tspan dy="6" font-size="19">${sub}</tspan><tspan dy="-6"> (eV)</tspan>`:'Energy (eV)'
 return `<svg xmlns="http://www.w3.org/2000/svg" width="1040" height="400" viewBox="0 0 1040 400" role="img" aria-label="Total DOS, ${sub?'energy relative to '+(known?'Fermi level':'HOCO'):'absolute energy'} in eV">
<rect width="1040" height="400" fill="#fff"/>
<polyline points="${line}" fill="none" stroke="#e00000" stroke-width="2.25" stroke-linejoin="round" stroke-linecap="round"/>
${known?`<path d="M${x(0)} 20V308" stroke="#000" stroke-dasharray="8 6" stroke-width="1.8"/>`:''}
<rect x="130" y="20" width="882" height="288" fill="none" stroke="#000" stroke-width="2"/>
<g font-family="Arial, Helvetica, sans-serif" font-size="25" text-anchor="middle" fill="#000">
${ticks.join('').replaceAll('<path ','<path stroke="#000" stroke-width="1.8" ')}
<text x="571" y="380" font-size="29">${title}</text>
<text transform="translate(35 164) rotate(-90)" font-size="26">Total DOS (states/eV)</text>
</g></svg>`
}
export function dosSvg(plot){return renderDos(plot,plotSeries(plot))}

async function exportDos(svg,base,png){
 let blob
 if(png){
   // The page's image CSP permits data: and rejects blob: image sources.
   const image=new Image()
   image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)
   await image.decode()
   const canvas=document.createElement('canvas')
   canvas.width=4160;canvas.height=1600
   canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height)
   blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
   if(!blob)throw Error('PNG')
 }else blob=new Blob([svg],{type:'image/svg+xml;charset=utf-8'})
 const anchor=document.createElement('a')
 const url=URL.createObjectURL(blob)
 anchor.href=url
 anchor.download=base.replace(/[^\w.-]/g,'_')+'-TDOS.'+(png?'png':'svg')
 anchor.click()
 setTimeout(()=>URL.revokeObjectURL(url),30000)
}

function publication(box,source,base,change,readonly=false){
 const saved=source.version===1
 const known=source.fermiEv!==null
 const manual=!saved&&!known
 box.innerHTML=`<div class="row-between dos-legend"><strong>总 DOS ${source.spin?'· α + β':''}</strong>
 <div class="flex"><button type="button" class="link svg-save" title="下载矢量图">导出 SVG</button>
 <button type="button" class="link png-save" title="4160 × 1600 像素">高清 PNG</button></div></div>
 <div class="dos-figure"></div>
 <div class="dos-settings">
 <label>纵轴上限<input type="number" class="dos-upper" step="any" min="0" ${readonly?'disabled':''}></label>
 ${manual?'<label>费米能级（相对文件零点，eV）<input class="dos-ef" type="number" step="any" placeholder="未知留空"></label>':''}
 </div><p class="hint dos-note"></p><p class="warn dos-error" role="alert"></p>`
 const q=s=>box.querySelector(s)
 const upper=q('.dos-upper'),ef=q('.dos-ef'),graph=q('.dos-figure'),error=q('.dos-error'),note=q('.dos-note')
 const svgBtn=q('.svg-save'),pngBtn=q('.png-save')
 let value,svg
 upper.value=source.upper??''
 function draw(){
   try{
     if(upper.validity.badInput||ef?.validity.badInput)throw Error('请输入有效数字。')
     const fermiEv=ef?.value?ef.valueAsNumber:source.fermiEv
     const limit=upper.value===''?null:upper.valueAsNumber
     if(limit!==null&&!(limit>0))throw Error('请输入正数，留空可自动设置纵轴。')
     value=saved?{...source,upper:limit}:makeDosPlot(source,{fermiEv,upper:limit})
     const data=plotSeries(value)
     svg=renderDos(value,data)
     graph.innerHTML=svg
     if(!upper.value)upper.placeholder='自动 '+data.top
     const ref=fermiEv!==null?`黑虚线为费米能级${ef?.value?'（手动指定）':''}。`:
      `文件${source.zero==='HOCO'?'以 HOCO 为零点':'采用绝对能量'}，未确定统一费米能级，不标虚线。`
     const partial=data.series[0][0]>-2||data.series.at(-1)[0]<5
     note.textContent=ref+(partial?'曲线只画到文件覆盖的范围。':'')
     error.textContent=''
   }catch(e){
     value=null;svg='';graph.replaceChildren()
     note.textContent=''
     error.textContent=e.message
   }
   svgBtn.disabled=pngBtn.disabled=!value
   change(value)
 }
 for(const btn of [svgBtn,pngBtn])btn.onclick=async()=>{
   if(!value)return
   error.textContent=''
   try{await exportDos(svg,base,btn===pngBtn)}
   catch{error.textContent='图片导出失败，请重试或改用 SVG。'}
 }
 upper.oninput=draw
 if(ef)ef.oninput=draw
 draw()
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
function preview(container,curve,base,change){
 const {estimate,zero}=curve
 let plotData
 const desc=zero==='HOCO'?'以 HOCO 为 0，取其右侧首个分离峰的峰心。':'取费米能级两侧分离峰的峰心差。'
 container.innerHTML=`<div class="publication"></div><details class="dos-inspect"><summary>带边辅助图 · 原文件能量零点</summary><div class="row-between dos-legend"><strong>带边附近</strong>
 <button class="link range">完整曲线</button></div>
 <div class="dos-graph"></div></details><div class="dos-controls">
 <label class="field">价带顶 (eV)<input class="vbm" type="number" step="any"></label>
 <label class="field">导带底 (eV)<input class="cbm" type="number" step="any"></label>
 <label class="field">带隙 (eV)<input type="number" class="gap-edit" step="any" min="0"></label></div>
 <p class="hint">${estimate?'估算 '+estimate.gapEv+' eV。'+desc+'展宽会影响结果。':'无法确定分离的带边。请核对曲线并手动输入带隙。'} 带边按原文件零点，可手动调整。</p>`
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
   change(value(),plotData)
 }
 function draw(){
   plot=chart(curve,wide)
   graph.innerHTML=plot.svg
   find('.dos-inspect .dos-legend strong').textContent=wide?'完整曲线':'带边附近'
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
 publication(find('.publication'),curve,base,plot=>{plotData=plot;change(value(),plot)})
 draw()
}

export function stageGap(box,id,stage,field,row,config,record,edit){
 const area=document.createElement('div'),out=document.createElement('div'),saved=document.createElement('section')
 const base=id+'-'+stage.key
 box.append(area,out,saved)
 let original=record.dos,serial=0,originalInvalid=false
 function saveDraft(plot,invalid){
   if(!edit)return
   if(invalid)box.dataset.invalid='true'
   else delete box.dataset.invalid
   if(plot)record.dos=plot
   else delete record.dos
 }
 if(original){
   saved.className='dos-output'
   publication(saved,original,base,plot=>{
     if(plot)original=plot
     originalInvalid=!plot
     saveDraft(original,originalInvalid)
   },!edit)
 }else if(!edit)box.hidden=true
 if(!edit)return
 chooser(area,false,async files=>{
   const index=++serial
   box.dataset.reading='true'
   saveDraft(original,originalInvalid)
   saved.hidden=false
   out.className='dos-output';out.textContent='正在读取…'
   try{
     if(files.length!==1)throw Error('请拖入一份 .dos 文件。批量处理请用总览的「带隙与总 DOS」。')
     const file=files[0],target=identifyOutput(file.name).id
     checkComposition(file.name,row,config)
     if(target&&target!==id)throw Error('文件编号 '+target+' 与当前组分 '+id+' 不符，未填入。')
     const curve=await readDos(file)
     if(index!==serial||!out.isConnected)return
     out.innerHTML=`<p class="muted">${h(file.name)}</p><div class="preview"></div>
      <label class="flex pad-top"><input type="checkbox" class="save-dos">${original?'替换已有总 DOS 图':'随记录保存总 DOS 图'}（−2 至 5 eV）</label>
      <div class="row-between pad-top"><small>${h(id)} / ${h(stage.label)} · 点「保存记录」生效</small><button type="button" class="btn apply-gap"></button></div>`
     const apply=out.querySelector('.apply-gap'),save=out.querySelector('.save-dos')
     let upload,gap
     function sync(){
       saved.hidden=save.checked
       saveDraft(save.checked?upload:original,save.checked?!upload:originalInvalid)
     }
     save.onchange=sync
     preview(out.querySelector('.preview'),curve,base,(value,plot)=>{
       gap=value;upload=plot
       apply.disabled=value==null
       apply.textContent=field.value!==''&&field.valueAsNumber!==value?'替换原带隙':'填入带隙'
       sync()
     })
     save.checked=!original&&!!upload
     sync()
     apply.onclick=()=>{
       if(gap==null)return
       field.value=gap
       field.dispatchEvent(new Event('input',{bubbles:true}))
       apply.textContent='已填入，待保存'
     }
   }catch(error){if(index===serial)out.textContent=error.message}
   finally{if(index===serial)delete box.dataset.reading}
 })
}

export function importGaps({state:{config,data},modal,report,files=[],commit}){
 const items=new Set()
 modal({title:'带隙与总 DOS',style:'wide',html:`<div id="gapDrop"></div>
 <p class="hint">${commit?'图和带隙可分别勾选，已有结果需要手动勾选替换。保存不改变计算状态。':'当前仅在本机预览。可直接导出图片，连接可写的私有库后可保存到记录。'}</p>
 <div id="gapFiles" aria-live="polite"></div>`,confirm:commit?'保存所选结果':'',buttons:commit?'':'<button class="btn" data-close>关闭</button>',
 onConfirm:async()=>{
   const changes=[]
   for(const item of items){
     if(!item.gap?.checked&&!item.plot?.checked)continue
     if(item.plot.checked&&!item.dos)throw Error('总 DOS 图无效，请检查能量零点和纵轴上限。')
     changes.push({id:item.id.value,stage:item.stage.value,
       ...(item.gap.checked?{gapEv:item.gapEv}:{}),...(item.plot.checked?{dos:item.dos}:{})})
   }
   await commit(applyGaps(data,changes),'DOS '+changes.map(v=>'['+v.id+'] '+v.stage).join(', '))
 }})
 const list=$('#gapFiles'),ok=$('#confirm')
 function update(){
   if(ok)ok.disabled=![...items].some(item=>item.gap?.checked||item.plot?.checked)||[...items].some(item=>item.reading)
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
       preview(graph,curve,file.name.replace(/\.dos$/i,'').slice(0,100),(gapEv,dos)=>{
         item.gapEv=gapEv;item.dos=dos;update()
       })
       if(commit){
         const row=data.compositions.find(r=>r.id===id)
         const suggested=config.stages.find(s=>s.key==='hse_dos')?.key||''
         const target=document.createElement('div')
         target.innerHTML=`<div class="formgrid pad-top"><label class="field">组分<select class="id">${options([['','选择组分'],...data.compositions.map(r=>[r.id,r.id])],row?.id||'')}</select></label>
         <label class="field">阶段<select class="stage" disabled>${options([[suggested,suggested?'HSE DOS':'无 HSE DOS 阶段']],suggested)}</select></label></div>
         <p class="warn"></p>
         <label class="flex pad-top"><input type="checkbox" class="save-dos"><span class="dos-text"></span></label>
         <label class="flex pad-top"><input type="checkbox" class="save-gap"><span class="gap-text"></span></label>`
         node.append(target)
         item.plot=target.querySelector('.save-dos');item.gap=target.querySelector('.save-gap')
         item.id=target.querySelector('.id');item.stage=target.querySelector('.stage')
         function select(auto=false){
           const selected=data.compositions.find(r=>r.id===item.id.value)
           const record=selected?.stages[item.stage.value]
           let mismatch=''
           if(record)try{checkComposition(file.name,selected,config)}
           catch(e){mismatch=e.message}
           const disabled=!record||!!mismatch
           item.plot.disabled=item.gap.disabled=disabled
           item.plot.checked=auto&&!disabled&&!record.dos&&!!item.dos
           item.gap.checked=auto&&!disabled&&record.gapEv==null&&item.gapEv!=null
           target.querySelector('.warn').textContent=mismatch||(!record?'请指定组分和阶段':'')
           target.querySelector('.dos-text').textContent=(record?.dos?'替换已有总 DOS 图':'保存总 DOS 图')+'（−2 至 5 eV）'
           target.querySelector('.gap-text').textContent=record?.gapEv!=null?'替换已有带隙 '+record.gapEv+' eV':'保存带隙'
           update()
         }
         item.id.onchange=item.stage.onchange=()=>select()
         item.gap.onchange=item.plot.onchange=update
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
