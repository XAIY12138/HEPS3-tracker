// 无 system 的旧清单始终属于 config 指定的体系，不因浏览而迁移。
const pureElements=['Mg','Mn','Fe','Co','Ni','Cu','Cr','V','Zn']
export const isPure=config=>config?.kind==='pure'
export const pureSystem=()=>({kind:'pure',elements:[...pureElements],metalSites:null,archived:false,revision:0})
export const systemKey=config=>isPure(config)?'pure':config.elements.join('')+'PS3'
export const systemLabel=key=>key==='pure'?'纯相':key
export const rowSites=(row,config)=>isPure(config)?Object.values(row.counts).reduce((sum,n)=>sum+n,0):config.metalSites
export function validMetals(counts,config){
  if(!counts||typeof counts!=='object'||Array.isArray(counts)||
    Object.entries(counts).some(([el,n])=>!config.elements.includes(el)||!Number.isSafeInteger(n)||n<0))return false
  const numbers=Object.values(counts)
  if(isPure(config))return numbers.filter(v=>v>0).length===1
  return numbers.reduce((sum,n)=>sum+n,0)===config.metalSites
}
export const sameElements=(a,b)=>a.length===b.length&&a.every(x=>b.includes(x))

export function makeSystem(elements,metalSites){
  if(!Array.isArray(elements)||!elements.length||new Set(elements).size!==elements.length||
    !elements.every(e=>typeof e==='string'&&/^[A-Z][a-z]?$/.test(e)&&!['P','S'].includes(e)))
    throw Error('请填写不重复的金属元素符号，P 和 S 无需填写。')
  if(!Number.isSafeInteger(metalSites)||metalSites<1)throw Error('金属位点总数必须是正整数。')
  return {elements:[...elements],metalSites,archived:false,revision:0}
}

export function parseElements(value){
  const name=value.replace(/[\s,，·、-]/g,'').replace(/PS[3₃]$/,'')
  const elements=name.match(/[A-Z][a-z]?/g)||[]
  if(!name||elements.join('')!==name)throw Error('请按元素符号的大小写填写，例如 MgMnFeCoNi。')
  return makeSystem(elements,1).elements
}

export function withSystem(config,data){
  if(!Object.hasOwn(data,'system'))return config
  const s=data.system
  if(!s||typeof s.archived!=='boolean'||!Number.isSafeInteger(s.revision)||s.revision<0||Object.keys(s).length!==(isPure(s)?5:4))
    throw Error('体系封存标志或版本无效，已停止加载。')
  if(isPure(s)){
    if(s.metalSites!==null||JSON.stringify(s.elements)!==JSON.stringify(pureElements))
      throw Error('纯相体系定义无效。')
    return {...config,kind:'pure',elements:[...pureElements],metalSites:null}
  }
  const {elements,metalSites}=makeSystem(s.elements,s.metalSites)
  return {...config,elements,metalSites}
}
