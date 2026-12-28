// The receiver needs no repository credentials or network requests. Only a
// user-confirmed key is trusted, and only in this browser's local inbox.
export const relayChannel='heps3-directory-relay-v1'
const minute=60000,day=24*60*minute,clockSkew=2*minute,delivery=15*minute
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true})
const invalid='目录记录不完整或来源校验失败，请在工作站重新传输。'
const expired='核对时间已过，请在工作站重新传输。'
const unavailable='此浏览器无法使用本地暂存，请检查网站存储权限。'
function check(ok,message=invalid){if(!ok)throw Error(message)}
function exact(object,keys){
  check(object&&Object.getPrototypeOf(object)===Object.prototype&&
    Object.keys(object).length===keys.length&&keys.every(k=>Object.hasOwn(object,k)))
}
function bytes(raw){
  check(typeof raw==='string'&&raw.length>0&&raw.length<=8192&&/^[\w-]+$/.test(raw))
  const std=raw.replaceAll('-','+').replaceAll('_','/')
  const decoded=atob(std)
  check(btoa(decoded).replace(/=+$/,'')===std)
  return Uint8Array.from(decoded,c=>c.charCodeAt(0))
}
const parse=raw=>JSON.parse(dec.decode(bytes(raw)))
export function validateDirectory(row){
  exact(row,['v','account','id','stage','node','path','at','nonce'])
  const {account,id,stage,node,path,at,nonce}=row
  check(row.v===1&&typeof account==='string'&&/^[a-z][a-z0-9_-]{0,31}$/.test(account))
  check(typeof id==='string'&&id.length<=64&&/^\d+(?:\.\d+)?$/.test(id))
  check(stage==='d3bj_600Ry'||stage==='hse_dos')
  check(typeof node==='string'&&/^(?:[1-9]\d{0,3}|[a-z][a-z0-9_-]{0,31})$/.test(node))
  check(typeof path==='string'&&path.startsWith('/')&&enc.encode(path).length<=4096&&
    path.isWellFormed()&&!/[\\\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(path))
  const segments=path.slice(1).split('/')
  check(segments.every(s=>s!=='.'&&s!=='..'&&s&&s===s.trim()&&enc.encode(s).length<=255))
  // Match the node segment. The authenticated workstation owns the account
  // allowlist; the tracker resolves the exact cluster from private config.
  if(/^\d+$/.test(node))check(segments.length>=3&&segments[0]==='home'&&
    /^[A-Za-z][\w-]*$/.test(segments[1])&&segments[1].match(/\d+$/)?.[0]===node)
  else check(segments.length>=4&&segments[1]==='home'&&segments[2]===node)
  check(Number.isSafeInteger(at)&&at>0&&typeof nonce==='string'&&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(nonce))
}

export const verifyPacket=packet=>verify(packet,delivery)
async function verify(packet,maxAge){
  check(globalThis.crypto?.subtle,'请使用支持安全连接的浏览器打开接收页。')
  try{
    const envelope=parse(packet)
    exact(envelope,['body','key','signature'])
    const {key,body,signature}=envelope
    const spki=bytes(key),sig=bytes(signature)
    check(spki.length===91&&sig.length===64&&typeof body==='string')
    const pub=await crypto.subtle.importKey('spki',spki,{name:'ECDSA',namedCurve:'P-256'},false,['verify'])
    check(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},pub,sig,enc.encode(body)))
    const row=parse(body)
    validateDirectory(row)
    const now=Date.now()
    check(row.at<=now+clockSkew&&row.at>=now-maxAge,expired)
    const fingerprint=new Uint8Array(await crypto.subtle.digest('SHA-256',spki))
    const code=Array.from(fingerprint.slice(0,4),n=>n.toString(16).padStart(2,'0')).join('').toUpperCase()
    return {...row,key,code}
  }catch(err){throw Error(err.message===expired?expired:invalid)}
}

function notify(){
  try{
    const channel=new BroadcastChannel(relayChannel)
    channel.postMessage('changed')
    channel.close()
  }catch{/* The tracker can still refresh manually. */}
}

// A single read/write transaction serializes simultaneous receiver tabs.
// Rows, previously received nonces and paired keys expire independently.
// A cleared nonce retains no path, filename, node, task or account.
async function transact(action){
  return new Promise((resolve,reject)=>{
    const fail=()=>reject(Error(unavailable))
    let open
    try{open=indexedDB.open(relayChannel,1)}catch{return fail()}
    open.onerror=fail
    open.onupgradeneeded=()=>open.result.createObjectStore('relay')
    open.onsuccess=()=>{
      const db=open.result
      let tx,result,failure,changed=false
      try{
        tx=db.transaction('relay','readwrite')
        tx.onabort=()=>reject(failure||Error(unavailable))
        tx.oncomplete=()=>{if(changed)notify();resolve(result)}
        const store=tx.objectStore('relay'),read=store.get('inbox')
        read.onsuccess=()=>{
          try{
            const now=Date.now()
            const state=read.result||{rows:[],seen:[],trusted:[]}
            const previous=state.rows.length
            state.rows=state.rows.filter(row=>row.at+7*day>now)
            state.seen=state.seen.filter(entry=>entry.until>=now)
            state.trusted=state.trusted.filter(entry=>entry.until>now)
            result=action(state,now)
            changed=previous!==state.rows.length
            store.put(state,'inbox')
          }catch(err){failure=err;tx.abort()}
        }
      }catch{fail()}finally{db.close()}
    }
  })
}

export function isTrustedKey(key,account){
  return transact(state=>state.trusted.some(t=>t.key===key&&t.account===account))
}

export async function approvePacket(packet,confirmedCode){
  const {key,code,...row}=await verifyPacket(packet)
  return transact(({rows,seen,trusted},now)=>{
    check(row.at>=now-delivery&&row.at<=now+clockSkew,expired)
    if(seen.some(s=>s.nonce===row.nonce))return 'replay'
    if(!trusted.some(t=>t.key===key&&t.account===row.account)){
      if(confirmedCode!==code)return 'confirm'
      trusted.push({key,account:row.account,until:now+day})
    }
    const duplicate=rows.some(r=>{
      if(r.id!==row.id||r.stage!==row.stage)return false
      const previous=parse(parse(r.packet).body)
      return previous.path===row.path&&previous.node===row.node
    })
    check(duplicate||rows.length<500,'待同步目录已满，请先回计算追踪同步。')
    seen.push({nonce:row.nonce,until:row.at+delivery+clockSkew})
    if(duplicate)return 'duplicate'
    const {id,stage,nonce,at}=row
    rows.push({id,stage,nonce,at,key,packet})
    return 'added'
  })
}

export async function listPending(){
  const rows=await transact(state=>state.rows)
  // Re-check the signed payload when importing, not just at arrival. Do
  // cryptographic work outside IndexedDB and retain its insertion order.
  return Promise.all(rows.map(async record=>{
    const {key,code,...row}=await verify(record.packet,7*day)
    check(key===record.key&&row.id===record.id&&row.stage===record.stage&&
      row.nonce===record.nonce&&row.at===record.at,'本地暂存记录与工作站签名不一致。')
    return row
  }))
}

export function clearPending(nonces){
  check(Array.isArray(nonces)&&nonces.every(n=>typeof n==='string'))
  const accepted=new Set(nonces)
  return transact(state=>{
    const before=state.rows.length
    state.rows=state.rows.filter(r=>!accepted.has(r.nonce))
    return before-state.rows.length
  })
}
