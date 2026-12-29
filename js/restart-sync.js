import {escapeHTML as h} from './model.js?v=16'
import {validatedBox,pullResults} from './relay-client.js?v=16'
import {removeEntries,restartBox} from './relay-store.js?v=16'

export function successfulIds(entries,message,batch){
 if(message?.type!=='heps3:converted'||message.batch!==batch||!Array.isArray(message.successful))return []
 const allowed=new Set(entries.map(e=>e.nonce))
 return [...new Set(message.successful.filter(nonce=>allowed.has(nonce)))]
}
export function restartBatch(entries){
 const ids=new Set(),selected=[]
 let size=0
 for(const entry of entries){
   if(ids.has(entry.id))throw Error('同一组分每次只能选择一份重启文件。')
   ids.add(entry.id)
   if(selected.length>=256||size+entry.file.size>128*1024**2)break
   size+=entry.file.size
   selected.push(entry)
 }
 return selected
}
// Only this module consumes the workshop's inbox. No repository or file
// management capability is given to the sandbox, just a batch of File objects.
export function restartSync({modal,report,notify,refresh}){
 const button=document.getElementById('restartSync')
 const manage=document.getElementById('manageRestarts')
 if(!button||!manage)return {attach(){},message(){}}
 const visible=()=>!document.getElementById('workshop').hidden
 let pending,channel,busy=false,ready=false
 function controls(){
   button.disabled=busy||!ready
   manage.disabled=busy
   button.querySelector('span').textContent=busy?'正在同步…':'同步数据'
 }
 function reset(){
   clearTimeout(pending?.timer)
   pending=null
   busy=false
   controls()
   refresh()
 }
 function attach(port){
   if(pending)notify('工坊已重新打开，尚未确认的重启文件仍在暂存中。')
   channel=port;ready=false;reset()
 }
 async function message(port,msg){
   if(port!==channel)return
   if(msg?.type==='heps3:ready'){ready=true;controls();return}
   if(!pending||msg?.type!=='heps3:converted'||msg.batch!==pending.batch)return
   const current=pending
   clearTimeout(current.timer)
   pending=null
   const ok=successfulIds(current.entries,msg,current.batch)
   const kept=current.entries.length-ok.length
   try{
     await removeEntries(restartBox,ok)
     notify(ok.length?'已生成 '+ok.length+' 份 HSE_DOS 输入。'+(kept?'其余 '+kept+' 份保留在工坊暂存中。':'请在本页下载。'):
       '未生成输入，重启文件已保留。请检查转换提示或关闭工坊弹窗再试。')
   }catch{notify('输入已生成，暂存未清理。可在「管理暂存」核对后移除。')}
   finally{reset()}
 }
 function convert(entries){
     const batch=crypto.randomUUID(),selected=restartBatch(entries)
     const items=selected.map(({nonce,id,file})=>({nonce,id,file}))
     channel.postMessage({type:'heps3:restarts',batch,items})
     pending={batch,entries:selected,timer:setTimeout(()=>{
       if(pending?.batch!==batch)return
       reset();notify('工坊未确认转换，暂存未清理。请检查转换列表。')
     },180000)}
     if(entries.length>items.length)notify('本批先转换 '+items.length+' 份，下载并清空列表后可继续同步。')
 }
 function choose(entries,current){
   const groups=new Map()
   entries.forEach((entry,i)=>{
     if(!groups.has(entry.id))groups.set(entry.id,[])
     groups.get(entry.id).push(i)
   })
   const choices=[...groups].map(([id,indices],n)=>{
     const repeated=indices.length>1
     return '<article class="relay-line"><b>'+h(id)+'</b>'+
       (repeated?' · 请选择本次要用的版本':'')+indices.map(i=>{
         const e=entries[i]
         return '<label><input type="'+(repeated?'radio':'checkbox')+'" name="restart-'+n+'" data-restart="'+i+'" '+
           (repeated?'':'checked')+'>'+h(e.account)+' · '+h(new Date(e.at).toLocaleString('zh-CN'))+' · '+
           Math.ceil(e.file.size/1024)+' KiB<code>'+h(e.path)+'<br>'+h(e.file.name)+'</code></label>'
       }).join('')+(repeated?'<label><input type="radio" name="restart-'+n+'" checked>暂不同步此组分</label>':'')+'</article>'
   }).join('')
   modal({title:'选择重启文件',style:'wide relay-dialog',html:
     '<p class="form-note">同一组分每次选择一份生成 HSE_DOS 输入。未选和转换失败的版本会保留在「管理暂存」。</p>'+
     '<div id="restartVersions">'+choices+'</div>',confirm:'同步所选文件',onConfirm:async()=>{
       const chosen=[...document.querySelectorAll('#restartVersions [data-restart]:checked')].map(el=>entries[Number(el.dataset.restart)])
       if(!chosen.length)throw Error('请至少选择一份重启文件。')
       const wanted=new Set(chosen.map(e=>e.nonce))
       const live=(await validatedBox(restartBox)).filter(e=>wanted.has(e.nonce))
       if(live.length!==chosen.length||current!==channel||!visible()||busy||!ready)
         throw Error('工坊或暂存已变化，请重新同步。')
       busy=true;controls()
       try{convert(live);document.getElementById('dialog').close()}catch(err){reset();throw err}
     }})
 }
 async function open(manageOnly){
   if(busy||!visible()||(!manageOnly&&!ready))return
   busy=true;controls()
   const current=channel
   try{
     const received=await pullResults()
     const entries=await validatedBox(restartBox)
     if(!visible()||current!==channel)return
     if(!entries.length){
       notify(received.failure?.message||(received.offline?'工作站未连接，暂无已接收的重启文件。':'暂无重启文件。请在工作站的结构优化目录传输 -1.restart 文件。'))
       return
     }
     if(manageOnly){
       modal({title:'工坊暂存 · 重启文件',style:'wide relay-dialog',html:
         '<p class="form-note">点击「同步数据」后批量生成 HSE_DOS 输入，转换成功的文件会从此处移除。手动移除仅清理本机暂存。</p>'+
         '<div id="restartList">'+entries.map((e,i)=>'<article class="relay-line"><b>'+h(e.id)+'</b> · '+h(e.account)+
           '<div class="hint">'+h(new Date(e.at).toLocaleString('zh-CN'))+'</div><code>'+h(e.path)+'<br>'+h(e.file.name)+'</code><button class="link" data-forget="'+i+'">移除暂存</button></article>').join('')+'</div>',
         buttons:'<button class="btn" data-close>关闭</button>'})
       const list=document.getElementById('restartList')
       list.onclick=async e=>{
         const btn=e.target.closest('[data-forget]')
         if(!btn||btn.disabled)return
         const item=entries[Number(btn.dataset.forget)]
         if(!window.confirm('仅从工坊暂存移除 '+item.file.name+'？工作站原件会保留。'))return
         btn.disabled=true
         try{
           await removeEntries(restartBox,[item.nonce]);refresh()
           if(!list.isConnected)return
           btn.closest('article').remove()
           if(!list.children.length)document.getElementById('dialog').close()
         }catch{if(list.isConnected){btn.disabled=false;report('暂存未移除，请重试。')}}
       }
       return
     }
     if(new Set(entries.map(e=>e.id)).size!==entries.length)return choose(entries,current)
     convert(entries)
   }catch(e){notify(e.message||'同步失败，重启文件已保留。')}
   finally{if(!pending)reset()}
 }
 button.onclick=()=>open(false)
 manage.onclick=()=>open(true)
 controls()
 return {attach,message}
}
