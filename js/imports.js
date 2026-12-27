import {escapeHTML as h,parseCSV} from './model.js?v=8'
import {isPure,rowSites} from './systems.js?v=8'
import {newTask} from './tasks.js?v=8'
import {$,chemistry} from './views.js?v=8'
import {icon} from './icons.js?v=8'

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
