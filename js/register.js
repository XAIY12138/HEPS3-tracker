import {activeClusters,escapeHTML as h} from './model.js?v=12'
import {validMetals,isPure,rowSites} from './systems.js?v=12'
import {newTask} from './tasks.js?v=12'
import {$,chemistry,options} from './views.js?v=12'

function checkItems(items){
 if(!Array.isArray(items)||!items.length||items.length>256)throw Error('一次可登记 1 至 256 份输入。')
}

// 只取清单所需的金属计数，不复制输入文件、计算参数、初始磁矩或本机路径。
function metalCounts(item,c){
 const counts=item?.counts
 if(!validMetals(counts,c)){
   if(isPure(c))throw Error('纯相只接受一种金属，请切换到与结构相符的体系。')
   throw Error('请核对金属元素及原子数，合计须为 '+c.metalSites+'。如元素不同，请先在「组成元素」中切换或新增体系。')
 }
 return Object.fromEntries(c.elements.map(el=>[el,Object.hasOwn(counts,el)?counts[el]:0]))
}

const fileName=value=>typeof value==='string'&&value.length<=512&&/^[^/\\\x00-\x1f\x7f]+\.inp$/i.test(value)?value:''
const stageKey=(item,c)=>['d3bj_600Ry','hse_dos'].includes(item?.stage)&&c.stages.find(s=>s.key===item.stage)
const progressFields=['submittedAt','startedAt','endedAt','jobId','durationSeconds','gapEv','dos','energyHa','magneticMoment','magnetism']

// 同一体系中按编号定位，允许一份结构分别生成优化和 DOS。任何冲突都不返回部分修改。
export function prepareRegistration({items,config:c,rows,actor='',claim=false}){
 checkItems(items)
 const name=typeof actor==='string'?actor.trim():''
 const clusters=new Set(activeClusters(c).map(k=>k.id))
 const next=rows.slice(),index=new Map(rows.map((row,i)=>[row.id,i]))
 const updated=new Set()
 if(index.size!==rows.length)throw Error('当前体系存在重复编号，请先核对组分清单。')
 const details=Array.from(items,item=>{
   if(item?.selected===false)return {kind:'ignored',message:'不登记'}
   try{
     if(!stageKey(item,c)||!fileName(item.input))throw Error('请检查输入文件和目标计算阶段。')
     const id=typeof item.id==='string'?item.id.trim().replace(/^(\d+)[pP](\d+)$/,'$1.$2'):''
     if(!/^\d+(?:\.\d+)?$/.test(id))throw Error('请填写数字编号，可带小数点。')
     if(item.cluster!==''&&!clusters.has(item.cluster))throw Error('请选择有效节点，或暂不指定。')
     if(claim&&(!name||[...name].length>40||/[\x00-\x1f\x7f]/.test(name)))throw Error('认领前请填写有效署名。')
     if(claim&&!c.statuses.some(s=>s.key==='claimed'))throw Error('当前配置不支持认领。')
     const counts=metalCounts(item,c)
     const fresh=!index.has(id),i=fresh?next.length:index.get(id)
     const row=fresh?newTask(c,[],{id,counts}):next[i]
     if(c.elements.some(el=>(row.counts[el]??0)!==counts[el]))throw Error('编号相同但配比不同，请更正编号或取消勾选。')
     const old=row.stages[item.stage]
     if(old.owner&&old.owner!==name)return {kind:'skip',message:'已有其他负责人，跳过该阶段。'}
     if(!['todo','claimed'].includes(old.status)||progressFields.some(k=>old[k]!=null&&old[k]!=='')){
       return {kind:'skip',message:'该阶段已有计算进度，保留原记录。'}
     }
     if(old.cluster&&item.cluster&&old.cluster!==item.cluster)throw Error('已有节点与所选不符。选「暂不指定」可保留原节点。')
     const stage={...old},actions=[]
     if(fresh)actions.push('新增组分')
     if(!old.cluster&&item.cluster){stage.cluster=item.cluster;actions.push('登记节点')}
     if(claim&&old.status==='todo'&&!old.owner){
       stage.status='claimed';stage.owner=name;actions.push('由我认领')
     }
     if(!actions.length)return {kind:'skip',message:'已登记，无需重复写入。'}
     next[i]={...row,stages:{...row.stages,[item.stage]:stage}}
     index.set(id,i)
     if(i<rows.length)updated.add(id)
     return {kind:'ready',message:actions.join(' · ')}
   }catch(e){return {kind:'error',message:e.message}}
 })
 const errors=details.filter(d=>d.kind==='error').length
 const skipped=details.filter(d=>d.kind==='skip').length
 const added=next.length-rows.length
 const ready=!errors&&added+updated.size>0
 return {ready,details,errors,skipped,added,updated:updated.size,nextRows:ready?next:rows}
}

export function registerInputs({items,config:c,rows,modal,report,actor,local,systemLabel,save}){
 checkItems(items)
 const choices=[['','暂不指定'],...activeClusters(c).map(k=>[k.id,k.short||k.name])]
 const canClaim=c.statuses.some(s=>s.key==='claimed')
 const entries=Array.from(items,(item,i)=>{
   const stage=stageKey(item,c)
   let formula=''
   try{
     const row={counts:metalCounts(item,c)}
     formula=chemistry(row,c)+(isPure(c)?' · '+rowSites(row,c)+' 个金属位点':'')
   }catch{/* 在预览中逐项显示校验结果。 */}
   const known=choices.some(([id])=>id===item?.cluster)
   return `<section class="audit">
     <div class="row-between"><label class="flex"><input type="checkbox" checked data-include>登记第 ${i+1} 项 · ${h(stage?.label||'阶段未知')}</label>
       <span class="formula">${formula}</span></div>
     <p class="muted">${h(fileName(item?.input)||'无效输入文件名')}</p>
     <div class="formgrid pad-top">
       <label class="field">组分编号<input data-number autocomplete="off" spellcheck="false" placeholder="请填写编号" value="${h(typeof item?.id==='string'?item.id:'')}"></label>
       <label class="field">计算节点<select data-node>${known?'':'<option value="!">请重新选择节点</option>'}${options(choices,item?.cluster)}</select></label>
     </div>
     <p class="hint" data-result></p></section>`
 })
 modal({title:'登记到计算追踪',style:'wide',html:`
   <div class="saved">目标体系 · ${h(systemLabel)}</div>
   <p class="hint">这里只登记组分和所选阶段的节点，不提交计算。新组分默认未开始，已有计算进度会保留。</p>
   ${local?'<label class="signer">记录人<input id="registerActor" autocomplete="off" maxlength="40" placeholder="认领前请填写署名" value="'+h(actor)+'"></label>':''}
   ${canClaim?'<label class="flex pad-top"><input type="checkbox" id="registerClaim"> 我来认领勾选项中尚未分配的阶段</label>':''}
   <p class="form-note" id="registerSummary" role="status"></p>
   <div class="pad-top" id="importList">${entries.join('')}</div>`,
   confirm:'确认登记',onConfirm:async()=>{
     const result=refresh()
     if(!result.ready)throw Error($('#registerSummary').textContent)
     await save(result.nextRows,name())
   }})
 const name=()=>local?$('#registerActor').value.trim():actor
 const fields=Array.from($('#importList').children,section=>({
   include:section.querySelector('[data-include]'),id:section.querySelector('[data-number]'),
   node:section.querySelector('[data-node]'),result:section.querySelector('[data-result]')
 }))
 function refresh(){
   report('')
   const chosen=fields.map(({include,id,node},i)=>({
     id:id.value,cluster:node.value,selected:include.checked,counts:items[i]?.counts,
     stage:items[i]?.stage,input:items[i]?.input
   }))
   const result=prepareRegistration({items:chosen,config:c,rows,actor:name(),claim:$('#registerClaim')?.checked})
   fields.forEach(({include,id,node,result:status},i)=>{
     id.disabled=node.disabled=!include.checked
     status.classList.toggle('warn',result.details[i].kind==='error')
     status.textContent=result.details[i].message
   })
   const {errors,added,updated,skipped,ready}=result
   $('#registerSummary').textContent=errors?'有 '+errors+' 项需要核对，请更正或取消勾选。':
     ready?'将新增 '+added+' 个组分，更新 '+updated+' 个组分，跳过 '+skipped+' 项。':
     skipped?'已登记或已有进度，无需重复写入。':'请勾选需要登记的输入。'
   $('#confirm').disabled=!ready
   return result
 }
 $('#importList').closest('.modal-body').oninput=refresh
 refresh()
}
