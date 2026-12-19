// CP2K DFT/PRINT/DOS/CURVE. Density and Occupation columns are distinct.
// All output energies are in eV. The graph uses the same summed DOS as the estimate.
const HARTREE=27.211386245981
const number=/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eEdD][+-]?\d+)?$/
const numeric=value=>number.test(value)?Number(value.replace(/[dD]/,'e')):NaN

export function parseDos(text){
 let zero='',layout,unit,scale,step,spin=false
 const energy=[],total=[]
 for(const line of text.replace(/^\uFEFF/,'').split(/\r\n?|\n/)){
   const value=line.trim()
   if(!value)continue
   if(value.startsWith('#')){
     const reference=value.match(/energy\s+zero\s*[:=]\s*(\w+)/i)
     const columns=value.match(/^#\s*Energy\s*\[([^\]]+)\]\s+(.*)$/i)
     if(energy.length&&(reference||columns||/DOS at iteration/i.test(value)))throw Error('文件中包含多段 DOS，请分开读取。')
     if(reference)zero=reference[1].toUpperCase()
     if(!columns)continue
     unit=columns[1].trim().toLowerCase().replaceAll('.','')
     if(!['ev','au','ha','hartree'].includes(unit))throw Error('暂不支持该能量单位。')
     scale=unit==='ev'?1:HARTREE
     layout=columns[2].trim().toLowerCase().split(/\s+/)
     spin=layout.includes('alpha_density')&&layout.includes('beta_density')
     const types=layout.filter(k=>k!=='occupation')
     if(!(spin&&types.length===2)&&!(types.length===1&&['density','total_density','dos','total_dos'].includes(types[0])))throw Error('需要 CP2K 总态密度文件，请检查 Density 列。')
     continue
   }
   if(!layout)throw Error('未找到 CP2K Energy 和 Density 表头，请拖入 curve.dos。')
   const fields=value.split(/\s+/).map(numeric)
   if(fields.length!==layout.length+1||!fields.every(Number.isFinite))throw Error('DOS 数据缺列或存在无效数值，请检查文件。')
   const e=fields[0]*scale
   let dos=0
   for(let i=0;i<layout.length;i++){
     if(layout[i]==='occupation')continue
     if(fields[i+1]<0)throw Error('检测到负态密度，请使用 CP2K 原始总态密度曲线。')
     dos+=fields[i+1]/scale
   }
   if(!Number.isFinite(e)||!Number.isFinite(dos))throw Error('DOS 数值超出范围。')
   if(energy.length){
     const dx=e-energy.at(-1)
     if(dx<=0)throw Error('能量列未递增，可能包含多段曲线，请分开读取。')
     if(!step)step=dx
     if(Math.abs(dx-step)>Math.max(step*0.025,1e-6))throw Error('DOS 采样间隔不均匀，请检查是否缺行。')
   }
   energy.push(e);total.push(dos)
   if(energy.length>400000)throw Error('曲线超过 40 万点，请先缩小能量范围。')
 }
 if(energy.length<5||!total.some(v=>v>0))throw Error('没有足够的有效 DOS 数据。')
 if(!['HOCO','FERMI','ABSOLUTE'].includes(zero))throw Error('缺少 ENERGY_ZERO 参考，请使用带 HOCO、FERMI 或 ABSOLUTE 标记的曲线。')
 const curve={energy,total,zero,spin,step}
 return {...curve,estimate:estimateGap(curve)}
}

// Broadened curves do not contain exact eigenvalues. Use separated DOS peaks
// rather than mistaking the first non-zero Gaussian tail for a band edge.
function estimateGap({energy:x,total:y,zero,step}){
 if(zero==='ABSOLUTE'||x[0]>=0||x.at(-1)<=0)return null
 const split=x.findIndex(e=>e>=0)
 let max=0
 for(const v of y)max=Math.max(max,v)
 const floor=max*1e-6
 const peak=i=>i>0&&i<y.length-1&&y[i]>floor&&y[i]>=y[i-1]&&y[i]>=y[i+1]&&(y[i]>y[i-1]||y[i]>y[i+1])
 // Three-point interpolation on log density for resolved Gaussian peaks.
 function center(i){
   let a=y[i-1],b=y[i],c=y[i+1]
   if(a>0&&c>0){a=Math.log(a);b=Math.log(b);c=Math.log(c)}
   return x[i]+step*(a-c)/(2*(a-2*b+c))
 }
 let left=split-1
 if(zero==='HOCO'){
   left=Math.abs(x[split])<Math.abs(x[split-1])?split:split-1
   if(y[left]<=floor)return null
 }else{
   while(left>0&&!peak(left))left--
   if(left===0)return null
 }
 let valley=y[left]
 for(let i=left+1;i<x.length-1;i++){
   valley=Math.min(valley,y[i])
   if(i<split||!peak(i))continue
   // A peak within one grid step may be the broadened HOCO itself.
   // Do not skip an unresolved first conduction peak and report a higher one.
   if(zero==='HOCO'&&x[i]<=step&&valley>0.05*Math.min(y[left],y[i]))continue
   if(valley>0.05*Math.min(y[left],y[i]))return null
   const vbm=zero==='HOCO'?0:center(left),cbm=center(i)
   if(cbm<=vbm||!Number.isFinite(cbm-vbm))return null
   return {vbm,cbm,gapEv:Number((cbm-vbm).toFixed(3))}
 }
 return null
}
export async function readDos(file){
 if(!/\.dos$/i.test(file.name))throw Error('请拖入 .dos 文件。')
 if(file.size>32*1024*1024)throw Error('单个 DOS 文件超过 32 MiB，请先缩小能量范围。')
 return parseDos(await file.text())
}

export function dosId(name){
 const ids=new Set(Array.from(name.matchAll(/(?:^|[_-])(\d+)[p.](\d+)(?=[_.+-]|$)/gi),m=>m[1]+'.'+m[2]))
 if(ids.size>1)throw Error('文件名含多个不同组分编号，请先核对文件。')
 return [...ids][0]||''
}

export function applyGaps(data,changes){
 if(!changes.length)throw Error('请勾选需要保存的文件。')
 const next=structuredClone(data),rows=new Map(next.compositions.map(row=>[row.id,row])),seen=new Set()
 for(const {id,stage,gapEv} of changes){
   const row=rows.get(id)
   if(!row||!Object.hasOwn(row.stages,stage))throw Error('请选择组分和计算阶段。')
   if(!Number.isFinite(gapEv)||gapEv<0)throw Error('请核对带隙，单位为 eV。')
   const key=id+'/'+stage
   if(seen.has(key))throw Error('同一组分的同一阶段只能勾选一个文件。')
   seen.add(key)
   row.stages[stage].gapEv=gapEv
 }
 return next
}
