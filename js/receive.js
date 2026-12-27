import {verifyPacket,approvePacket} from './relay-inbox.js?v=10'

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
    const result=await approvePacket(packet,confirmed?code:undefined)
    const next='请回到当前浏览器已打开的 HEPS₃ 计算追踪页，点击「同步数据」。'
    if(result==='added')return finish('已接收目录',next+' 此页可以关闭。')
    if(result==='duplicate')return finish('已保留先收到的目录','同一组分和阶段已有待同步记录，本次未替换。'+next)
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
