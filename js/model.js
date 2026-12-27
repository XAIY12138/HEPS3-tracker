import {validateMagnetism,absoluteMoment} from './magnetism.js?v=10'
import {withSystem,isPure,pureSystem,validMetals,rowSites} from './systems.js?v=10'
import {validateDosPlot} from './dos.js?v=10'
export const escapeHTML = v => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const keyPattern=/^[a-zA-Z][\w-]*$/
const idPattern=/^\d+(?:\.\d+)?$/
const simple=o=>!!o && typeof o==='object' && !Array.isArray(o)
function check(ok,msg){if(!ok) throw new Error(msg)}
const unique=a=>new Set(a).size===a.length
const named=k=>keyPattern.test(k)&&!Object.hasOwn(Object.prototype,k)&&!['prototype','__proto__'].includes(k)
const nonempty=x=>typeof x==='string' && !!x.trim()
const person=value=>typeof value==='string'&&[...value].length<=40&&!/[\x00-\x1f\x7f]/.test(value)&&value===value.trim()
const utc=value=>nonempty(value)&&/(?:Z|\+00:00)$/.test(value)&&Number.isFinite(Date.parse(value))
const eventId=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
export function validateData(config,data,{publicView=false}={}){
  check(config?.version===1 && data?.version===1 && Array.isArray(data.compositions),'数据格式或版本不匹配。')
  const effective=withSystem(config,data)
  check(isPure(config)===isPure(effective)&&config.metalSites===effective.metalSites&&JSON.stringify(config.elements)===JSON.stringify(effective.elements),'体系与配置不符。')
  const {metalSites,elements,stages,statuses,clusters}=config
  if(isPure(config))check(metalSites===null&&JSON.stringify(elements)===JSON.stringify(pureSystem().elements),'纯相配置无效。')
  else check(Number.isSafeInteger(metalSites)&&metalSites>0,'金属位点总数应为正整数。')
  check(Array.isArray(elements)&&elements.length&&unique(elements)&&elements.every(k=>typeof k==='string'&&/^[A-Z][a-z]?$/.test(k)&&!['P','S'].includes(k)),'请核对金属元素列表。')
  for(const [list,field,title] of [[stages,'key','阶段'],[statuses,'key','状态'],[clusters,'id','集群']]){
    check(Array.isArray(list)&&list.every(x=>simple(x)&&nonempty(x[field])&&named(x[field])&&nonempty(field==='id'?x.name:x.label))&&unique(list.map(x=>x[field])),title+'配置有误，名称与编号不能为空，编号不能重复。')
    check(list.every(x=>x.color===undefined||typeof x.color==='string'&&/^#[0-9a-f]{6}$/i.test(x.color)),title+'颜色须为六位十六进制。')
  }
  const keys=stages.map(x=>x.key), allowed=statuses.map(x=>x.key)
  check(keys.length && allowed.includes('todo') && allowed.includes('done'),'至少需要一个阶段和 todo、done 状态。')
  const seen=new Set()
  for(const row of data.compositions){
    check(simple(row)&&typeof row.id==='string'&&idPattern.test(row.id),'编号必须是数字字符串，可包含小数点。')
    const id=row.id
    check(!seen.has(id),'编号重复 '+id); seen.add(id)
    check(validMetals(row.counts,config),isPure(config)?id+' 纯相只允许一种金属，位点数须为正整数。':id+' 的金属位点数必须合计 '+metalSites+'，且元素必须已配置。')
    check(simple(row.stages)&&keys.every(k=>Object.hasOwn(row.stages,k))&&Object.keys(row.stages).every(k=>keys.includes(k)),id+' 的阶段与配置不符。')
    check(row.notes==null||typeof row.notes==='string',id+' 的备注须为文字。')
    check(row.updatedAt==null||(nonempty(row.updatedAt)&&Number.isFinite(Date.parse(row.updatedAt))),id+' 更新时间无效。')
    check(row.updatedBy===undefined||person(row.updatedBy),id+' 修改人格式无效。')
    if(row.history!==undefined){
      check(Array.isArray(row.history)&&row.history.length<=50&&row.history.every(e=>simple(e)&&Object.keys(e).length===4&&nonempty(e.id)&&eventId.test(e.id)&&utc(e.at)&&person(e.actor)&&e.actor&&nonempty(e.action)&&[...e.action].length<=240)&&unique(row.history.map(e=>e.id.toLowerCase())),id+' 修改记录格式无效。')
    }
    for(const [k,s] of Object.entries(row.stages)){
      const field=id+' · '+k
      check(simple(s)&&allowed.includes(s.status),field+' 的状态未配置。')
      check(s.cluster==null||s.cluster===''||clusters.some(x=>x.id===s.cluster),field+' 的集群未配置。')
      for(const key of ['jobId','path','resultPath','notes','magneticMoment'])check(s[key]==null||typeof s[key]==='string',field+' '+key+' 应为文本。')
      if(s.dos!==undefined)validateDosPlot(s.dos)
      if(s.magnetism!==undefined){
        validateMagnetism(s.magnetism)
        const groups=s.magnetism.elements
        if(isPure(config))check(groups.P?.count===rowSites(row,config)&&groups.S?.count===3*rowSites(row,config),field+' 磁矩表与纯相位点数不符。')
        check(elements.every(e=>(groups[e]?.count??0)===(row.counts[e]??0))&&
          Object.keys(groups).every(e=>elements.includes(e)||e==='P'||e==='S'),field+' 磁矩表与组成元素或原子数不符。')
      }
      for(const key of ['owner','updatedBy'])check(s[key]===undefined||person(s[key]),field+' 姓名最多 40 字，请去掉首尾空格和控制符。')
      check(s.updatedAt==null||utc(s.updatedAt),field+' 修改时间格式无效。')
      check(publicView||s.status!=='claimed'||s.owner,field+' 认领时请填写负责人。')
      for(const key of ['submittedAt','startedAt','endedAt'])check(s[key]==null||(nonempty(s[key])&&Number.isFinite(Date.parse(s[key]))),field+' '+key+' 不是有效时间。')
      for(const key of ['cores','nodes'])check(s[key]==null||(Number.isSafeInteger(s[key])&&s[key]>0),field+' '+key+' 须为正整数。')
      for(const key of ['gapEv','durationSeconds','energyHa'])check(s[key]==null||(Number.isFinite(s[key])&&(key==='energyHa'||s[key]>=0)),field+' '+key+' 数值无效。')
    }
  }
  return true
}
// 旧库仍按三阶段校验。视图只在空白 D3 上继承认领，不转用旧计算结果。
export function inheritsCellClaim(stages){
  const d3=stages.d3bj_600Ry
  return stages.cell_fixC?.status==='claimed'&&d3?.status==='todo'&&
    Object.entries(d3).every(([key,value])=>key==='status'||value==null||value==='')
}
export function workflowView(snapshot){
  const {config,data}=snapshot
  if(!config.stages.some(s=>s.key==='cell_fixC')||!config.stages.some(s=>s.key==='d3bj_600Ry'))return snapshot
  const stages=config.stages.filter(s=>s.key!=='cell_fixC').map(s=>s.key==='d3bj_600Ry'?
    {...s,description:'PBE+U+D3(BJ) 同时优化晶胞与原子位置，截断能 600 Ry'}:s)
  const compositions=data.compositions.map(row=>{
    const {cell_fixC:old,...visible}=row.stages
    if(inheritsCellClaim(row.stages)){
      const d3={...visible.d3bj_600Ry,status:'claimed'}
      if(old.owner)d3.owner=old.owner
      if(old.cluster)d3.cluster=old.cluster
      visible.d3bj_600Ry=d3
    }
    return {...row,stages:visible}
  })
  return {...snapshot,config:{...config,stages},data:{...data,compositions}}
}
// 仅编辑过 D3 才写入沿用的认领，释放后保留审计时间，防止再次继承。
export function storedWorkflowData(original,view,changed){
  if(!original.config.stages.some(s=>s.key==='cell_fixC')||view.config.stages.some(s=>s.key==='cell_fixC'))return changed
  const oldRows=new Map(original.data.compositions.map(r=>[r.id,r]))
  const shown=new Map(view.data.compositions.map(r=>[r.id,r]))
  const compositions=changed.compositions.map(row=>{
    const raw=oldRows.get(row.id),before=shown.get(row.id)
    if(before===row)return raw
    const stages={cell_fixC:raw?.stages.cell_fixC??{status:'todo'},...row.stages}
    if(raw&&inheritsCellClaim(raw.stages)&&JSON.stringify(stages.d3bj_600Ry)===JSON.stringify(before.stages.d3bj_600Ry)){
      stages.d3bj_600Ry=raw.stages.d3bj_600Ry
    }
    return {...row,stages}
  })
  return {...changed,compositions}
}
export function overall(row){
  const values=Object.values(row.stages).map(s=>s.status)
  if(values.every(x=>x==='done'))return 'done'
  if(values.some(x=>['failed','rerun'].includes(x)))return 'failed'
  if(values.some(x=>['running','queued'].includes(x)))return 'running'
  if(Object.values(row.stages).some(s=>s.status==='claimed'||s.status==='todo'&&s.owner))return 'claimed'
  return 'todo'
}
export function nextStage(row,config){
  const current=config.stages.find(st=>row.stages[st.key].status!=='done')
  return current && row.stages[current.key].status==='todo'&&!row.stages[current.key].owner?current:null
}
export function gap(row,config){
  return row.stages.hse_dos?.gapEv ?? config.stages.map(s=>row.stages[s.key].gapEv).filter(v=>v!=null).at(-1) ?? null
}
export const activeClusters=config=>config.clusters.filter(x=>x.state!=='archived'&&!/^示例集群 [AB]$/.test(x.name))
export const clusterName=(config,id)=>id?(activeClusters(config).find(x=>x.id===id)?.name||'待指定'):''
export function durationHours(seconds){
  if(!Number.isFinite(seconds))return null
  const hours=seconds/3600
  return Number(hours.toFixed(hours>0&&hours<0.000001?10:6))
}
export function formatDuration(seconds){
  const hours=durationHours(seconds)
  if(hours==null)return '—'
  return (hours>0&&hours<0.01?hours:hours.toFixed(2))+' 小时'
}
export function formula(row,config){
  return config.elements.filter(el=>row.counts[el]>0).map(el=>el+row.counts[el]).join('')+'(PS3)'+rowSites(row,config)
}
export function parseCSV(source,config,existing){
  const lines=source.replace(/^\uFEFF/,'').split(/\r\n?|\n/).filter(s=>s.trim())
  const fields=s=>s.split(/[,，\t]/).map(v=>v.trim().replace(/^"([^"]*)"$/,'$1').trim())
  const [idHead,...els]=fields(lines.shift()||'')
  check(idHead.toLowerCase()==='id'&&els.length&&unique(els)&&els.every(e=>config.elements.includes(e)),'表头应为 id 和不重复的金属元素符号。')
  const ids=new Set(existing.map(x=>x.id)), additions=[],duplicates=[]
  for(const [i,line] of lines.entries()){
    const [id,...numbers]=fields(line)
    if(ids.has(id)){duplicates.push(id);continue}
    check(idPattern.test(id)&&numbers.length===els.length&&numbers.every(x=>/^\d+$/.test(x)), '第 '+(i+2)+' 行的编号、列数或数量不正确。')
    const row={id,counts:Object.fromEntries(els.map((e,j)=>[e,Number(numbers[j])])),stages:Object.fromEntries(config.stages.map(s=>[s.key,{status:'todo'}])),updatedAt:new Date().toISOString()}
    additions.push(row);ids.add(id)
  }
  validateData(config,{version:1,compositions:additions})
  return {additions,duplicates}
}
function cell(value){
  let v=String(value??'')
  if(typeof value==='string'&&/^\s*[=+@\-\t\r]/.test(v))v="'"+v
  return '"'+v.replaceAll('"','""')+'"'
}
export function toCSV(rows,config,includePath=false){
  const keys=['status','owner','cluster',...(includePath?['path']:[]),'durationHours','gapEv','magneticMoment','spinMethod','totalMuB','absoluteSumMuB','elementMomentsMuB','updatedAt','updatedBy']
  const header=['id',...config.elements,'formula','overall','gapEv','updatedAt','updatedBy',...config.stages.flatMap(s=>keys.map(k=>s.key+'.'+k))]
  const stageCells=s=>keys.map(k=>k==='durationHours'?durationHours(s.durationSeconds):k==='cluster'?clusterName(config,s.cluster):
    k==='spinMethod'?s.magnetism?.method:k==='totalMuB'?s.magnetism?.total:k==='absoluteSumMuB'?absoluteMoment(s.magnetism):
    k==='elementMomentsMuB'?(s.magnetism?JSON.stringify(s.magnetism.elements):''):s[k])
  const values=rows.map(row=>[row.id,...config.elements.map(el=>row.counts[el]??0),formula(row,config),overall(row),gap(row,config),row.updatedAt,row.updatedBy,...config.stages.flatMap(s=>stageCells(row.stages[s.key]))])
  return '\uFEFF'+[header,...values].map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n'
}
