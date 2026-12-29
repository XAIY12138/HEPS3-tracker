import {validateDirectory} from './relay-inbox.js?v=15'
import {allPairs,putPair,taskBox,restartBox,deposit,readBox} from './relay-store.js?v=15'
// Only the two shipped desktop listeners. Neither a URL fragment nor a
// stored preference may supply a host, path, or arbitrary port.
const ports=[19787,19786]
const verifiedPorts=new Map()
function destinations(pair,op){
 const known=verifiedPorts.get(pair.key)
 if(op!=='pair'&&op!=='list'){
   check(ports.includes(known),'请先重新同步工作站清单。')
   return [known]
 }
 const first=known??(ports.includes(pair.port)?pair.port:pair.paired?19786:19787)
 return [first,...ports.filter(p=>p!==first)]
}
const alg={name:'ECDSA',namedCurve:'P-256'}
const signatureAlg={name:'ECDSA',hash:'SHA-256'}
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true})
const encode=data=>btoa(String.fromCharCode(...new Uint8Array(data))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
function check(ok,message='工作站数据不完整或签名未通过，请重新传输。'){if(!ok)throw Error(message)}
function decode(text){
 check(typeof text==='string'&&text.length<=512*1024&&/^[\w-]+$/.test(text))
 return Uint8Array.from(atob(text.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0))
}
const unpack=text=>JSON.parse(decoder.decode(decode(text)))
const digest=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),n=>n.toString(16).padStart(2,'0')).join('')
async function open(packet,key){
 check(typeof key==='string'&&key.length===122&&packet?.key===key&&typeof packet.body==='string'&&packet.body.length<=524288)
 const publicKey=await crypto.subtle.importKey('spki',decode(key),alg,false,['verify'])
 check(await crypto.subtle.verify(signatureAlg,publicKey,decode(packet.signature),encoder.encode(packet.body)))
 return unpack(packet.body)
}
const validAccount=account=>typeof account==='string'&&/^[a-z][a-z0-9_-]{0,31}$/.test(account)
const fresh=(at,max)=>Number.isSafeInteger(at)&&at>Date.now()-max&&at<=Date.now()+120000

export async function readTicket(fragment){
 check(fragment.startsWith('R2_')&&fragment.length<=1900)
 const packet=unpack(fragment.slice(3))
 const value=await open(packet,packet.key)
 check(value.v===2&&value.kind==='connect'&&validAccount(value.account)&&/^[0-9a-f-]{36}$/.test(value.nonce))
 check(fresh(value.at,900000),'配对链接已过期，请重新传输。')
 const code=(await digest(decode(packet.key))).slice(0,8).toUpperCase()
 return {...value,key:packet.key,code}
}
export async function newPair({account,key}){
 const generated=await crypto.subtle.generateKey(alg,false,['sign','verify'])
 const client=encode(await crypto.subtle.exportKey('spki',generated.publicKey))
 return {account,key,privateKey:generated.privateKey,client}
}
async function exchange(pair,op,params={}){
 const nonce=crypto.randomUUID()
 const body=encode(encoder.encode(JSON.stringify({...params,op,nonce,server:pair.key,client:pair.client,at:Date.now()})))
 const signature=encode(await crypto.subtle.sign(signatureAlg,pair.privateKey,encoder.encode(body)))
 let offline
 for(const port of destinations(pair,op)){
   let response
   try{
     response=await fetch('http://127.0.0.1:'+port+'/heps3/receive-v2',{
       method:'POST',credentials:'omit',mode:'cors',redirect:'error',referrerPolicy:'no-referrer',
       cache:'no-store',headers:{'Content-Type':'application/json','X-HEPS3-Relay':'2'},
       body:JSON.stringify({body,signature}),signal:AbortSignal.timeout(op==='file'?120000:10000)})
   }catch(error){
     if(!(error instanceof TypeError)&&error.name!=='TimeoutError')throw error
     offline=error
     continue
   }
   // A second local installation rejects a key that belongs to its peer.
   // A malformed or unsigned success must fail immediately, without fallback.
   if(!response.ok)continue
   if(op==='file')return response
   const length=Number(response.headers.get('content-length'))
   check(length>0&&length<=600000)
   const result=await open(await response.json(),pair.key)
   check(result.op===op&&result.nonce===nonce&&result.account===pair.account)
   if(op==='pair')check(result.client===pair.client)
   if(op==='list'||op==='pair')verifiedPorts.set(pair.key,port)
   return result
 }
 if(offline)throw offline
 throw Error('工作站尚未传输或配对已变化，请先在工作站点击「传输数据」。')
}
export async function pairWorkstation(fragment,confirmedCode){
 const ticket=await readTicket(fragment)
 check(ticket.code===confirmedCode,'请在两端确认相同的工作站核对码。')
 const prior=(await allPairs()).find(p=>p.key===ticket.key&&p.account===ticket.account)
 const pair=prior||await newPair(ticket)
 // Persist the non-exportable browser key before acknowledging the workstation.
 if(!prior)await putPair(pair)
 await exchange(pair,'pair',{ticket:ticket.nonce})
 await putPair({...pair,paired:true,port:verifiedPorts.get(pair.key)})
 return pullResults()
}

const specifications={
 out:['d3bj_600Ry',/\.out$/i,128],
 dos:['hse_dos',/(?:^|[-_.])curve-1\.dos$/i,32],
 restart:['d3bj_600Ry',/-1\.restart$/i,16]
}
export async function manifest(packet,pair){
 const {v,files,...row}=await open(packet,pair.key)
 check(v===2&&validAccount(row.account)&&row.account===pair.account&&fresh(row.at,7*86400000))
 validateDirectory({...row,v:1})
 check(Array.isArray(files)&&files.length<=2&&new Set(files.map(f=>f.kind)).size===files.length)
 for(const {kind,name,size,sha256} of files){
   check(Object.hasOwn(specifications,kind))
   const [stage,pattern,limit]=specifications[kind]
   check(row.stage===stage&&typeof name==='string'&&name.length<=255&&!/[\\/\p{Cc}\p{Cf}]/u.test(name)&&pattern.test(name))
   check(Number.isSafeInteger(size)&&size>0&&size<=limit*1024**2&&/^[0-9a-f]{64}$/.test(sha256))
 }
 return {row,files}
}
export async function verifyEntry(entry,box,pairs){
 const pair=pairs.find(p=>p.key===entry.packet?.key&&p.paired)
 check(pair,'无法确认本机配对信息。请重新配对后重试。')
 const {row,files}=await manifest(entry.packet,pair)
 check(['account','id','stage','at','nonce','node','path'].every(k=>row[k]===entry[k]))
 const meta=files.find(f=>(f.kind==='restart')===(box===restartBox))
 if(!meta){check(!entry.file&&box===taskBox);return row}
 const file=entry.file
 check(file?.name===meta.name&&file.size===meta.size&&await digest(await file.arrayBuffer())===meta.sha256)
 return {...row,file}
}
export async function validatedBox(box){
 const entries=await readBox(box)
 if(!entries.length)return []
 const pairs=await allPairs(),results=[]
 for(const entry of entries)results.push(await verifyEntry(entry,box,pairs))
 return results
}

// Verify the manifest and every selected file before a durable receipt. A
// second tab can safely retry because both databases deduplicate by nonce.
export async function receivePacket(pair,packet,save=deposit){
 const {row,files}=await manifest(packet,pair)
 const content=new Map()
 for(const meta of files){
   const response=await exchange(pair,'file',{entry:row.nonce,kind:meta.kind})
   check(Number(response.headers.get('content-length'))===meta.size)
   const buffer=await response.arrayBuffer()
   check(buffer.byteLength===meta.size&&await digest(buffer)===meta.sha256)
   content.set(meta.kind,{file:new File([buffer],meta.name,{type:'text/plain',lastModified:row.at}),digest:meta.sha256})
 }
 const task=await save(taskBox,{...row,packet,...(content.get('out')||content.get('dos'))})
 const restart=content.has('restart')?await save(restartBox,{...row,packet,...content.get('restart')}):null
 const conflict=task==='conflict'||restart==='conflict'
 const ack=await exchange(pair,'ack',{entry:row.nonce,conflict})
 check(ack.entry===row.nonce)
 return {task,restart,conflict,variant:task==='variant'||restart==='variant'}
}
async function collect(){
 const pairs=(await allPairs()).filter(p=>p.paired)
 let count=0,conflict=false,offline=false,failure,connected=false
 for(const pair of pairs){
   let active=false
   try{
     for(let batch=0;batch<15;batch++){
       const {list}=await exchange(pair,'list')
       active=connected=true
       check(Array.isArray(list)&&list.length<=8)
       for(const packet of list){
         const received=await receivePacket(pair,packet)
         if(received.conflict||received.variant)conflict=true
         count++
       }
       if(list.length<8)break
     }
   }catch(e){
     if(e instanceof TypeError||e.name==='TimeoutError')offline=true
     else if(active||!e.message.startsWith('工作站尚未传输'))failure=e
   }
 }
 return {count,conflict,paired:pairs.length>0,offline:!connected&&offline,failure}
}
let pulling
export function pullResults(){
 if(!pulling){
   const locks=globalThis.navigator?.locks
   const run=locks?locks.request('heps3-receive-v2',collect):collect()
   pulling=run.finally(()=>{pulling=null})
 }
 return pulling
}
export function watchResults(refresh,notify){
 let timer,delay=5000
 async function checkNow(){
   clearTimeout(timer)
   try{
     const result=await pullResults()
     if(result.count)refresh()
     if(result.conflict)notify('同一任务收到了不同版本，请在同步时选择。')
     delay=result.offline?Math.min(delay*2,60000):5000
     if(!result.paired)delay=30000
     if(document.hidden)delay=Math.max(delay,15000)
   }catch{delay=30000}
   clearTimeout(timer)
   timer=setTimeout(checkNow,delay)
 }
 window.addEventListener('focus',checkNow)
 document.addEventListener('visibilitychange',checkNow)
 checkNow()
}
