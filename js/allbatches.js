import {toCSV,validateData,workflowView} from './model.js?v=11'

export function batchLabel(n){
 if(!Number.isSafeInteger(n)||n<1)throw Error('批次编号应为正整数。')
 if(n>=10000)return '第'+n+'批'
 const digits=String(n)
 let result='',zero=false
 for(let i=0;i<digits.length;i++){
   const digit=Number(digits[i]),power=digits.length-i-1
   if(!digit){zero=true;continue}
   if(zero)result+='零'
   zero=false
   if(!(i===0&&power===1&&digit===1))result+='零一二三四五六七八九'[digit]
   result+=['','十','百','千'][power]
 }
 return '第'+result+'批'
}

// 单批编号唯一。汇总中的身份是 (batch, id)，不能把汇总数组作为单批文件保存。
export function summarize(snapshots){
 if(!snapshots.length)throw Error('暂无可汇总的批次。')
 const seen=new Set(),compositions=[]
 let config,shape
 for(const raw of snapshots){
   const {batch}=raw,label=batchLabel(batch)
   if(seen.has(batch))throw Error(label+' 重复，无法汇总。')
   seen.add(batch)
   validateData(raw.config,raw.data)
   const {config:c,data}=workflowView(raw)
   const signature=JSON.stringify([c.metalSites,c.elements,c.stages.map(s=>s.key),c.statuses.map(s=>s.key),c.clusters.map(s=>s.id)])
   if(shape&&shape!==signature)throw Error(label+' 的配置与其他批次不一致，请重新加载。')
   shape=signature
   config??=c
   for(const row of data.compositions)compositions.push({...row,batch})
 }
 return {config,data:{version:1,compositions}}
}

export function summaryCSV(rows,config,includePath=false){
 // 复用原导出的转义、防公式注入和路径开关。按记录加列，不能按换行拆分含多行字段的 CSV。
 const header=toCSV([],config,includePath)
 const body=rows.map(row=>'"'+batchLabel(row.batch)+'",'+toCSV([row],config,includePath).slice(header.length))
 return header.replace(/^\uFEFF/,'\uFEFF"batch",')+body.join('')
}
