import {createParser} from './cp2k.js?v=8'
import {createMagneticParser} from './magnetism.js?v=8'
import {isPure,rowSites} from './systems.js?v=8'
import {dosId} from './dos.js?v=8'

// 编号是字符串，保留末尾 0。旧文件允许 HEPS3_123p4567 前缀。
export function identifyOutput(name){
  const prefix=/^(?:HEPS3[_-])?(\d+(?:[p.]\d+)?)(?=[_+-]|\.(?:dos|out|inp|vasp|restart)$|$)/i.exec(name)
  const id=prefix?prefix[1].replace(/p/i,'.'):''
  const other=dosId(name)
  if(id&&other&&id!==other)throw Error('文件名含多个不同组分编号，请先核对文件。')
  const stage=/\.dos$|(?:^|[_-])HSE(?:06)?[_-]DOS(?=[_.-]|$)/i.test(name)?'hse_dos':
    /(?:^|[_-])(?:CELL_fixC|D3BJ)(?=[_.-]|$)/i.test(name)?'d3bj_600Ry':''
  const composition=/-((?:[A-Z][a-z]?)+)-(\d+(?:_\d+)*)(?=[_.-]|$)/.exec(name)
  const elements=composition?composition[1].match(/[A-Z][a-z]?/g):null
  let counts=null
  if(elements&&!(composition[2]==='0'&&name.includes('-'+composition[1]+'-0-0'))){
    const numbers=composition[2].split('_').map(Number)
    if(elements.length!==numbers.length||new Set(elements).size!==elements.length||!numbers.every(Number.isSafeInteger))
      throw Error('文件名中的元素与原子数不匹配。')
    counts=Object.fromEntries(elements.map((e,i)=>[e,numbers[i]]))
  }
  return {id:id||other,stage,counts,elements}
}

export function checkComposition(name,row,config){
  const {id,elements,counts}=identifyOutput(name)
  if(id&&id!==row.id)throw Error('文件编号 '+id+' 与当前组分 '+row.id+' 不符。')
  const active=config.elements.filter(e=>row.counts[e]>0)
  if(elements&&(!elements.every(e=>config.elements.includes(e))||!active.every(e=>elements.includes(e))||
      isPure(config)&&!counts&&elements.length!==1))
    throw Error('文件名中的元素与当前体系不符。')
  if(counts&&config.elements.some(e=>(counts[e]??0)!== (row.counts[e]??0)))
    throw Error('文件名中的配比与组分记录不符。')
}

export function checkMagneticCounts(m,row,config){
  if(!m)return
  const sites=rowSites(row,config),expected={...row.counts,P:sites,S:3*sites}
  for(const e of new Set([...Object.keys(m.elements),...config.elements,'P','S'])){
    if((m.elements[e]?.count??0)!==(expected[e]??0))throw Error('磁矩表中 '+e+' 的原子数与组分不符，已保留原值。')
  }
}

export async function readOutput(file,id,key){
  if(!/\.out$/i.test(file.name))throw Error('请拖入 CP2K 的 .out 文件。')
  const hint=identifyOutput(file.name)
  if(hint.id&&hint.id!==id)throw Error('文件编号 '+hint.id+' 与当前组分 '+id+' 不符。')
  if(hint.stage&&hint.stage!==key)throw Error('文件名与当前计算阶段不符，请核对后再拖入。')
  const time=createParser(),mag=createMagneticParser(),decoder=new TextDecoder()
  const reader=file.stream().getReader()
  function append(chunk){time.append(chunk);mag.append(chunk)}
  try{
    while(true){
      const {value,done}=await reader.read()
      if(done)break
      append(decoder.decode(value,{stream:true}))
    }
    append(decoder.decode())
  }finally{reader.releaseLock()}
  const {runs,unmatchedStarts,unmatchedEnds}=time.finish()
  const magnetism=mag.finish()
  if(!runs.length)throw Error('未找到完整的 PROGRAM STARTED AT 和 PROGRAM ENDED AT 时间对，已保留原值。')
  if(magnetism.length!==runs.length)throw Error('磁矩表与计算时段无法对应，未录入。')
  return {seconds:runs.map(r=>r.durationSeconds),incomplete:!!(unmatchedStarts||unmatchedEnds),magnetism}
}
