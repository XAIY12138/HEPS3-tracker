import {parseCp2kText} from './cp2k.js?v=11'

// CP2K 以 6 位小数打印 Mulliken，以 3 位小数打印 Hirshfeld。
// 自旋布居保留符号，同一元素的不同 KIND 汇总到一起。
const layouts={
  Mulliken:{
    header:/^#\s*Atom\s+Element\s+Kind\s+Atomic\s+population\s*\(\s*alpha\s*,\s*beta\s*\)\s+Net\s+charge\s+Spin\s+moment$/i,
    footer:/^#\s*Total\s+charge\s+and\s+spin\s+/i,
    columns:7,alpha:3,moment:6,precision:1e-6
  },
  Hirshfeld:{
    header:/^#\s*Atom\s+Element\s+Kind\s+Ref\s+Charge\s+Population\s+Spin\s+moment\s+Net\s+charge$/i,
    footer:/^#?\s*Total\s+Charge\s+/i,
    columns:8,alpha:4,moment:6,precision:1e-3
  }
}
const number=/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eEdD][+-]?\d+)?$/
const numeric=s=>number.test(s)?Number(s.replace(/[dD]/,'e')):NaN
const symbol=s=>typeof s==='string'&&/^[A-Z][a-z]?$/.test(s)
const near=(a,b,tolerance=1e-10)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=tolerance
const clean=n=>Number(n.toFixed(12))
const sum=atoms=>atoms.reduce((value,a)=>value+a.moment,0)
// 逐原子取绝对值后相加，包含非金属。旧记录可直接复算，无需改写。
export function absoluteMoment(table){
  if(!table)return null
  return clean(table.atoms.reduce((value,a)=>value+Math.abs(a.moment),0))
}
const agrees=(method,atoms,total)=>near(sum(atoms),total,method==='Mulliken'?(atoms.length+1)*0.5e-6+1e-10:1e-10)

function aggregate(atoms){
  const elements={}
  for(const {element,moment} of atoms){
    const group=elements[element]??={count:0,sum:0,mean:0,meanAbs:0}
    group.count++
    group.sum+=moment
    group.meanAbs+=Math.abs(moment)
  }
  for(const group of Object.values(elements)){
    group.mean=clean(group.sum/group.count)
    group.meanAbs=clean(group.meanAbs/group.count)
    group.sum=clean(group.sum)
  }
  return elements
}

const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const exact=(v,fields)=>object(v)&&Object.keys(v).length===fields.length&&fields.every(k=>Object.hasOwn(v,k))
export function validateMagnetism(value){
  if(!exact(value,['method','total','atoms','elements'])||!['Mulliken','Hirshfeld'].includes(value.method))
    throw Error('磁矩表格式或分析方法无效。')
  const {method,total,atoms,elements}=value
  if(!Array.isArray(atoms)||!atoms.length)throw Error('磁矩表缺少逐原子结果。')
  for(const [i,atom] of atoms.entries()){
    if(!exact(atom,['index','element','moment'])||atom.index!==i+1||!symbol(atom.element)||!Number.isFinite(atom.moment))
      throw Error('磁矩表的原子序号、元素或自旋布居无效。')
  }
  if(!agrees(method,atoms,total))throw Error('总磁矩与逐原子自旋布居不符。')
  const expected=aggregate(atoms)
  if(!exact(elements,Object.keys(expected)))throw Error('磁矩表的元素清单不符。')
  for(const [el,group] of Object.entries(expected)){
    const entry=elements[el]
    if(!exact(entry,Object.keys(group))||entry.count!==group.count||
       !['sum','mean','meanAbs'].every(k=>near(entry[k],group[k])))
      throw Error(el+' 的磁矩统计与逐原子结果不符。')
  }
}

function readRow(table,line){
  const {layout,atoms,kinds}=table
  const fields=line.split(/\s+/)
  const [index,element,kind]=fields
  if(fields.length!==layout.columns||!/^[1-9]\d*$/.test(index)||Number(index)!==atoms.length+1||
     !symbol(element)||!/^[1-9]\d*$/.test(kind)||kinds.has(kind)&&kinds.get(kind)!==element)return false
  const values=fields.slice(3).map(numeric)
  const alpha=layout.alpha-3,moment=values[layout.moment-3]
  // alpha、beta 与 Spin moment 各自都有半个末位的舍入误差。
  if(!values.every(Number.isFinite)||!near(values[alpha]-values[alpha+1],moment,1.5*layout.precision+1e-10))return false
  kinds.set(kind,element)
  atoms.push({index:Number(index),element,moment})
  return true
}

function finishTable(table,line,count){
  const {method,layout,atoms,paired}=table
  if(!atoms.length||(count!==null&&count!==atoms.length))return null
  const fields=line.replace(layout.footer,'').split(/\s+/).map(numeric)
  if(!fields.every(Number.isFinite))return null
  let total
  if(method==='Mulliken'){
    if(fields.length!==4||!near(fields[0]-fields[1],fields[3],1.5*layout.precision+1e-10))return null
    total=fields[3]
  }else{
    // Hirshfeld 的 Total Charge 行只含电荷，不能当作总自旋。
    if(fields.length!==1)return null
    if(paired){
      if(paired.atoms.length!==atoms.length||atoms.some((a,i)=>a.element!==paired.atoms[i].element))return null
      return paired
    }
    total=clean(sum(atoms))
  }
  if(!agrees(method,atoms,total))return null
  return {method,total,atoms,elements:aggregate(atoms)}
}

export function createMagneticParser(){
  const runs=[]
  let tail='',start=null,count=null,table=null,last=null,paired=null,hasMarkers=false
  function readLine(raw){
    const marker=/\bPROGRAM\s+(STARTED|ENDED)\s+AT\b/i.exec(raw)
    if(marker){
      hasMarkers=true
      if(marker[1].toUpperCase()==='STARTED'){
        start=raw
        last=null
      }else{
        // 与耗时解析共用时间戳校验。没有磁矩的完整时段也必须占位。
        if(start!==null&&parseCp2kText(start+'\n'+raw).runs.length===1)runs.push(last)
        else last=null
        start=null
      }
      count=table=paired=null
      return
    }
    if(hasMarkers&&start===null)return
    const line=raw.trim()
    if(!line)return
    const size=/^(?:-\s*)?(?:Number\s+of\s+)?Atoms\s*:\s*(\d+)$/i.exec(line)
    if(size)count=Number(size[1])
    const method=/^Mulliken\s+Population\s+Analysis$/i.test(line)?'Mulliken':
      /^Hirshfeld\s+Charges$/i.test(line)?'Hirshfeld':null
    if(method){
      // 每次新表都让旧结果失效，避免末次输出被截断时误用旧构型。
      // 两种分析紧邻输出时，优先保存较高精度的 Mulliken 表。
      table={method,layout:layouts[method],header:false,atoms:[],kinds:new Map(),
        paired:method==='Hirshfeld'?paired:null}
      last=paired=null
      return
    }
    if(!/^[!#*=-]+$/.test(line))paired=null
    if(!table)return
    if(!table.header){
      if(table.layout.header.test(line))table.header=true
      else table=null
    }else if(table.layout.footer.test(line)){
      last=finishTable(table,line,count)
      if(table.method==='Mulliken')paired=last
      table=null
    }else if(!readRow(table,line))table=null
  }
  return {
    append(chunk){
      const lines=(tail+chunk).split(/\r\n?|\n/)
      tail=lines.pop().slice(-4096)
      for(const line of lines)readLine(line)
    },
    finish(){
      if(tail)readLine(tail)
      tail=''
      return runs
    },
    latest(){return hasMarkers&&start!==null?null:last}
  }
}

export function parseMagneticRuns(text){
  const parser=createMagneticParser()
  parser.append(text)
  return parser.finish()
}

export function parseMagnetism(text){
  const parser=createMagneticParser()
  parser.append(text)
  parser.finish()
  return parser.latest()
}
