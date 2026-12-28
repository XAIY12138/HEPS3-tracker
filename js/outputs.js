import {createParser} from './cp2k.js?v=14'
import {createMagneticParser,validateMagnetism} from './magnetism.js?v=14'
import {isPure,rowSites} from './systems.js?v=14'
import {dosId} from './dos.js?v=14'

// 编号是字符串，保留末尾 0。旧文件允许 HEPS3_123p4567 前缀。
const prefixPattern=/^(?:HEPS3[_-])?(\d+(?:[p.]\d+)?)(?=[_+-]|\.(?:dos|out|inp|vasp|restart)$|$)/i

// 批量匹配只认文件名开头，不能把正文、路径或 curve 序号当成组分。
export function prefixId(name){
  const prefix=typeof name==='string'&&!/[/\\\x00-\x1f]/.test(name)&&prefixPattern.exec(name)
  if(!prefix)throw Error('文件名未以组分编号开头，无法自动匹配。')
  const {id}=identifyOutput(name)
  // 整数编号不参与 dosId 的小数扫描，只检查重复项目字段，跳过原子数及 curve 序号。
  const repeated=/^_(\d+)(?=[_+]|\.(?:out|dos)$)/i.exec(name.slice(prefix[0].length))
  const copies=name.matchAll(/(?:^|[_-])(?:HEPS3|HSE(?:06)?[_-]DOS)[_-](\d+)(?=[_+])/ig)
  if((repeated&&repeated[1]!==id)||Array.from(copies).some(m=>m[1]!==id))
    throw Error('文件名含多个不同组分编号，请先核对文件。')
  return id
}

export function identifyOutput(name){
  const id=prefixPattern.exec(name)?.[1].replace(/p/i,'.')||''
  const other=dosId(name)
  if(id&&other&&id!==other)throw Error('文件名含多个不同组分编号，请先核对文件。')
  const stage=/\.dos$|(?:^|[_-])HSE(?:06)?[_-]DOS(?=[_.-]|$)/i.test(name)?'hse_dos':
    /(?:^|[_-])(?:CELL_fixC|D3BJ)(?=[_.-]|$)/i.test(name)?'d3bj_600Ry':''
  // curve 文件有时把项目名写两次。-HSE-DOS- 后的编号不是材料配比。
  let elements=null,counts=null
  for(const tag of name.matchAll(/-((?:[A-Z][a-z]?)+)-(\d+(?:_\d+)*)(?=[_.-]|$)/g)){
    if(tag[1]==='DOS'||tag[1]==='HSE')continue
    const symbols=tag[1].match(/[A-Z][a-z]?/g)
    if(elements&&(elements.length!==symbols.length||symbols.some(e=>!elements.includes(e))))
      throw Error('文件名含不同的元素组合，请核对文件。')
    elements=symbols
    if(tag[2]==='0'&&/^-0(?=[_.-]|$)/.test(name.slice(tag.index+tag[0].length)))continue
    const numbers=tag[2].split('_').map(Number)
    if(symbols.length!==numbers.length||new Set(symbols).size!==symbols.length||!numbers.every(Number.isSafeInteger))
      throw Error('文件名中的元素与原子数不匹配。')
    if(counts&&symbols.some((e,i)=>counts[e]!==numbers[i]))
      throw Error('文件名含不同的原子配比，请核对文件。')
    counts=Object.fromEntries(symbols.map((e,i)=>[e,numbers[i]]))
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

export async function readOutput(file,id,key,{optimizationOnly=false}={}){
  if(!/\.out$/i.test(file.name))throw Error('请拖入 CP2K 的 .out 文件。')
  const hint=identifyOutput(file.name)
  if(hint.id&&hint.id!==id)throw Error('文件编号 '+hint.id+' 与当前组分 '+id+' 不符。')
  if(hint.stage&&hint.stage!==key&&!(optimizationOnly&&key==='d3bj_600Ry'))throw Error('文件名与当前计算阶段不符，请核对后再拖入。')
  return parseOutput(file)
}

// 批量 .out 固定录入结构优化。时间与磁矩必须来自同一完整运行段。
export async function readOptimization(file,row,config){
  if(!/\.out$/i.test(file.name))throw Error('请选择 CP2K 的 .out 文件。')
  const id=prefixId(file.name)
  if(id!==row.id)throw Error('文件编号 '+id+' 与当前组分 '+row.id+' 不符。')
  checkComposition(file.name,row,config)
  const {seconds,magnetism,incomplete}=await parseOutput(file)
  const warnings=[]
  if(identifyOutput(file.name).stage==='hse_dos')
    warnings.push('文件名含 HSE DOS 标记，.out 仍将录入结构优化，请核对来源。')
  if(seconds.length>1)warnings.push('共 '+seconds.length+' 段完整运行，仅取最后一段，耗时不累加。')
  if(incomplete)warnings.push('有未配对的起止时间，仅取最后一段完整运行，请核对。')
  const result={durationSeconds:seconds.at(-1),warnings}
  if(incomplete||seconds.length>1)result.requiresReview=true
  const table=magnetism.at(-1)
  if(table){
    validateMagnetism(table)
    checkMagneticCounts(table,row,config)
    result.magnetism=table
  }else warnings.push('该段未读到完整磁矩表，只录入耗时，原有磁矩保留。')
  return result
}

async function parseOutput(file){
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
