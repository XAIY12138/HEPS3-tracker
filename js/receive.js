import {pairWorkstation,readTicket} from './relay-client.js?v=16'
import {verifyPacket,approvePacket} from './relay-inbox.js?v=16'

// No path in the query string, HTTP request or referrer. Remove the
// fragment before any user interaction, including verification failures.
let packet=location.hash.slice(1)
history.replaceState(null,'',location.pathname)
const get=id=>document.getElementById(id)
const approve=get('approve'),cancel=get('cancel')
let code=''

function display(title,message){
  get('title').textContent=title
  get('message').textContent=message
}
function finish(title,message,error=false){
  packet=code=''
  for(const id of ['code','account','composition','stage','directory'])get(id).textContent=''
  approve.hidden=cancel.hidden=get('pair').hidden=true
  get('tracker').hidden=false
  document.querySelector('.receive').toggleAttribute('data-error',error)
  display(title,message)
}
function fail(e){
  const message=e instanceof Error&&/^[\u3400-\u9fff]/.test(e.message)?
    e.message:'请检查浏览器的网站存储权限，再从工作站重新传输。'
  finish('未接收目录',message,true)
}
async function receive(confirmed=false){
  try{
    if(!packet)return finish('没有待接收的目录','请在工作站的文件管理页点击「传输数据」。')
    if(window.top!==window)throw Error('请从工作站打开独立的接收页。')
    if(packet.startsWith('R2_')){
      const ticket=await readTicket(packet)
      if(!confirmed){
        code=ticket.code
        display('首次配对工作站','请对照工作站里的 8 位核对码。若不一致，或你没有发起传输，请拒绝接收。')
        get('code').textContent=code
        get('account').textContent=ticket.account
        for(const field of ['composition','stage','directory']){
          const el=get(field)
          el.hidden=el.previousElementSibling.hidden=true
        }
        get('pairNote').textContent='仅首次配对需要核对。请允许此页面访问本机工作站，之后直接回到已登录的追踪标签页，无需重新连接私有库。'
        get('pair').hidden=approve.hidden=cancel.hidden=false
        approve.disabled=cancel.disabled=false
        return
      }
      display('正在连接本机工作站…','如浏览器询问是否允许访问本机，请选择允许。')
      let received
      try{received=await pairWorkstation(packet,code)}
      catch(err){
        const offline=err instanceof TypeError||err.name==='TimeoutError'
        display('尚未完成配对',offline?'未能连接本机 Sync2 或 Sync2-OUT。请保持发起传输的工作站登录，允许本机网络访问后重试。若链接已过期，请从工作站重新打开配对页。':err.message)
        approve.disabled=cancel.disabled=false
        return
      }
      const note=received.conflict?'同一任务有不同版本，请在同步时选择。':received.failure||received.offline?'请保持工作站登录，在原页面重试同步。':''
      finish('已配对 · 可以关闭此页',note+'请回到原来已登录的页面。目录和结果在「计算总览」同步，重启文件在「晶格工坊」同步。以后换目录无需重复核对。')
      get('tracker').hidden=true
      return
    }
    const result=await approvePacket(packet,confirmed?code:undefined)
    const next='请回到当前浏览器已打开的 HEPS₃ 计算追踪页，点击「同步数据」。'
    if(result==='added')return finish('已接收目录',next+' 此页可以关闭。')
    if(result==='duplicate')return finish('此目录已在暂存中','同一任务的相同目录不会重复添加。'+next)
    if(result==='replay')return finish('已处理过这条记录','本次没有重复添加。需要再次登记时，请在工作站重新传输。')
    const row=await verifyPacket(packet)
    code=row.code
    display('核对工作站来源','请对照工作站「传输数据」窗口中的 8 位核对码。若不一致，或不是你刚刚发送的目录，请拒绝接收。')
    get('code').textContent=code
    get('account').textContent=row.account
    get('composition').textContent=row.id
    get('stage').textContent=row.stage==='hse_dos'?'HSE_DOS':'结构优化'
    get('directory').textContent=row.path
    get('pair').hidden=approve.hidden=cancel.hidden=false
    approve.disabled=cancel.disabled=false
  }catch(e){fail(e)}
}
approve.addEventListener('click',e=>{
  if(!e.isTrusted||!code||approve.disabled)return
  approve.disabled=cancel.disabled=true
  receive(true)
})
cancel.addEventListener('click',()=>finish('已拒绝接收','没有添加这条目录。请返回工作站核对编号、阶段和路径。'))
receive()
