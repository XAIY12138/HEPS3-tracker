import {validateData} from './model.js?v=12'

export function boardRepo({hostname,search}){
 const requested=new URLSearchParams(search).get('board')
 const user=/^([a-z0-9-]+)\.github\.io$/i.exec(hostname)?.[1]
 const repo=requested??(user?user+'/HEPS3-tracker-board':'')
 if(!repo)return ''
 if(!/^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,38}\/[\w.-]{1,100}$/i.test(repo)||/\/\.{1,2}$|\.git$/i.test(repo))throw Error('公开看板仓库名无效。')
 return repo
}

export function readBoard(raw){
 if(raw?.version!==1||raw.config?.version!==1||raw.data?.version!==1)throw Error('摘要格式不匹配。')
 const {metalSites,elements,stages,statuses}=raw.config
 const config={version:1,metalSites,elements,clusters:[],
   stages:stages.map(({key,label})=>({key,label})),
   statuses:statuses.map(({key,label,color})=>({key,label,color}))}
 const compositions=raw.data.compositions.map(row=>({
   id:row.id,counts:Object.fromEntries(elements.filter(k=>Object.hasOwn(row.counts,k)).map(k=>[k,row.counts[k]])),
   stages:Object.fromEntries(stages.map(({key})=>{
     const {status,durationSeconds,gapEv}=row.stages[key]
     return [key,{status,durationSeconds,gapEv}]
   }))
 }))
 const data={version:1,compositions}
 validateData(config,data,{publicView:true})
 return {config,data}
}

export function boardStore(repo){
 const controller=new AbortController()
 return {
   async load(){
     const res=await fetch('https://raw.githubusercontent.com/'+repo+'/HEAD/board.json',{
       cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
       signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)])
     })
     if(!res.ok)throw Error('暂时无法读取公开进度。')
     return readBoard(await res.json())
   },
   clear(){controller.abort()}
 }
}
