// 无 system 的旧清单始终属于 config 指定的体系，不因浏览而迁移。
export const systemKey=config=>config.elements.join('')+'PS3'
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
  if(!s||typeof s.archived!=='boolean'||!Number.isSafeInteger(s.revision)||s.revision<0||Object.keys(s).length!==4)
    throw Error('体系封存标志或版本无效，已停止加载。')
  const {elements,metalSites}=makeSystem(s.elements,s.metalSites)
  return {...config,elements,metalSites}
}
