// 两个独立的浏览器数据库。共享的只是签名核对流程，原文件分开暂存。
import {relayChannel} from './relay-inbox.js?v=11'
export const taskBox='heps3-results-v2',restartBox='heps3-restarts-v2'
const lifetime=7*86400000
const storageError=()=>Error('本机暂存不可用，请检查浏览器的网站存储权限和可用空间。')
function update(){
 try{const channel=new BroadcastChannel(relayChannel);channel.postMessage('changed');channel.close()}catch{}
}
function transaction(box,names,mode,action){
 return new Promise((resolve,reject)=>{
   let request
   const fail=()=>reject(storageError())
   try{request=indexedDB.open(box,1)}catch{return fail()}
   request.onerror=request.onblocked=fail
   request.onupgradeneeded=()=>{
     const db=request.result
     db.createObjectStore('queue')
     db.createObjectStore('received').createIndex('expiry','until')
     if(box===taskBox)db.createObjectStore('pairs')
   }
   request.onsuccess=()=>{
     const db=request.result
     let result,tx
     try{
       tx=db.transaction(names,mode)
       tx.onabort=fail
       tx.oncomplete=()=>resolve(result)
       action(name=>tx.objectStore(name),value=>{result=value})
     }catch{if(tx)tx.abort();fail()}
     finally{db.close()}
   }
 })
}
export function putPair(pair){
 return transaction(taskBox,['pairs'],'readwrite',store=>store('pairs').put(pair,pair.key))
}
export function allPairs(){
 return transaction(taskBox,['pairs'],'readonly',(store,done)=>{
   const read=store('pairs').getAll()
   read.onsuccess=()=>done(read.result)
 })
}
export function insertDecision(previous,entry){
 if(!previous||previous.at+lifetime<=Date.now())return 'added'
 if(previous.path!==entry.path||previous.node!==entry.node)return 'conflict'
 if(!previous.file&&entry.file)return 'added'
 if(previous.file&&entry.file&&previous.digest!==entry.digest)return 'conflict'
 return 'duplicate'
}
// A receipt survives successful import for a bounded period. Interrupted ACKs
// or two receiving tabs must not resurrect or remove a newer file.
export async function deposit(box,entry){
 const key=entry.id+'/'+entry.stage
 const outcome=await transaction(box,['queue','received'],'readwrite',(store,done)=>{
   const queue=store('queue'),received=store('received')
   const known=received.get(entry.nonce)
   known.onsuccess=()=>{
     if(known.result){done(known.result.outcome);return}
     const read=queue.get(key)
     read.onsuccess=()=>{
       const outcome=insertDecision(read.result,entry)
       if(outcome==='added')queue.put(entry,key)
       received.put({outcome,until:Date.now()+lifetime},entry.nonce)
       done(outcome)
     }
   }
 })
 if(outcome==='added')update()
 return outcome
}
export async function readBox(box){
 return transaction(box,['queue','received'],'readwrite',(store,done)=>{
   const now=Date.now()
   const expired=store('received').index('expiry').openCursor(IDBKeyRange.upperBound(now))
   expired.onsuccess=()=>{const cursor=expired.result;if(cursor){cursor.delete();cursor.continue()}}
   const queue=store('queue'),read=queue.getAll()
   read.onsuccess=()=>{
     const pending=[]
     for(const row of read.result){
       if(row.at+lifetime<=now)queue.delete(row.id+'/'+row.stage)
       else pending.push(row)
     }
     done(pending.sort((a,b)=>a.at-b.at))
   }
 })
}
export async function removeEntries(box,nonces){
 if(!nonces.length)return 0
 const selected=new Set(nonces)
 const count=await transaction(box,['queue'],'readwrite',(store,done)=>{
   const queue=store('queue'),read=queue.openCursor()
   let n=0
   read.onsuccess=()=>{
     const cursor=read.result
     if(!cursor)return done(n)
     if(selected.has(cursor.value.nonce)){cursor.delete();n++}
     cursor.continue()
   }
 })
 if(count)update()
 return count
}
