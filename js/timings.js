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
