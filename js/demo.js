// Entirely synthetic examples. Never substitute lab records into this module.
export function demo(){
 const config={version:1,metalSites:24,elements:['V','Cr','Zn','Cu'],
 stages:[{key:'cell_fixC',label:'晶胞优化'},{key:'d3bj_600Ry',label:'D3(BJ) 优化'},{key:'hse_dos',label:'HSE DOS'}],
 statuses:[['todo','未开始','#8793a3'],['claimed','已认领','#6956B6'],['queued','排队','#b07918'],['running','运行中','#3477da'],['done','已完成','#128577'],['failed','失败','#dc524d'],['rerun','需重算','#9f6bd5']].map(([key,label,color])=>({key,label,color})),
 clusters:[{id:'demo-A',name:'演示集群 A',short:'A',color:'#0d9488'},{id:'demo-B',name:'演示集群 B',short:'B',color:'#647bd5'}]}
 const compositions=['done','running','todo','done','queued','done','todo','failed'].map((status,i)=>{
 const stages={}
 config.stages.forEach(({key},n)=>{
 const step=n<1?'done':n===1&&status==='done'?'done':n===1?status:status==='done'?'done':'todo'
 stages[key]={status:step,cluster:step==='todo'?'':config.clusters[(i+n)%2].id}
 if(step==='done')stages[key].durationSeconds=1200*(i+n+2)
 })
 if(status==='done')stages.hse_dos.gapEv=[1.12,0,0,1.35,0,1.04][i]
 return {id:'90'+i+'.0001',counts:{V:i+1,Cr:4,Zn:7,Cu:12-i},notes:'虚构演示组分',updatedAt:null,stages}
 })
 return {config,data:{version:1,compositions}}
}
