import {escapeHTML as h} from './model.js?v=10'
import {absoluteMoment} from './magnetism.js?v=10'

const digits=n=>Number(n.toFixed(6)).toString()
export function renderMoments(box,table,id,stage){
  if(!table){box.hidden=true;box.replaceChildren();return}
  box.hidden=false
  const {method,total,atoms,elements}=table
  const rows=Object.entries(elements)
  box.innerHTML=`<div class="row-between"><div class="flex" style="flex-wrap:wrap;gap:6px 18px"><h3>总磁矩 <strong>${digits(total)} μB</strong></h3>
    <h3 title="全部原子的磁矩分别取绝对值后求和，包含 P 和 S">磁矩绝对值加和 <strong>${digits(absoluteMoment(table))} μB</strong></h3></div><small>${h(method)} · 自旋布居</small></div>
    <div class="moment-scroll"><table aria-label="分元素磁矩"><thead><tr><th>元素</th><th>原子数</th><th>合计</th><th>平均值</th><th>绝对值平均</th></tr></thead>
    <tbody>${rows.map(([e,v])=>'<tr><th>'+h(e)+'</th><td>'+v.count+'</td><td>'+digits(v.sum)+'</td><td>'+digits(v.mean)+'</td><td>'+digits(v.meanAbs)+'</td></tr>').join('')}</tbody></table></div>
    <p class="hint">磁矩绝对值加和为 ∑ |mᵢ|，包含 P 和 S，正负磁矩不会抵消。磁序请手动确认。</p>
    <details><summary>逐原子磁矩 · ${atoms.length} 个原子</summary>
    <div class="row-between"><select aria-label="按元素筛选原子"><option value="">全部元素</option>${rows.map(([e])=>'<option>'+h(e)+'</option>').join('')}</select>
    <button type="button" class="link">导出全部原子 CSV</button></div>
    <div class="moment-scroll"><table aria-label="逐原子磁矩"><thead><tr><th>原子序号</th><th>元素</th><th>磁矩（μB）</th></tr></thead><tbody></tbody></table></div></details>`
  const details=box.querySelector('details'),select=details.querySelector('select')
  const draw=()=>{
    details.querySelector('tbody').innerHTML=atoms.filter(a=>!select.value||a.element===select.value)
      .map(a=>'<tr><td>'+a.index+'</td><td>'+h(a.element)+'</td><td>'+digits(a.moment)+'</td></tr>').join('')
  }
  details.ontoggle=()=>{if(details.open)draw()}
  select.onchange=draw
  details.querySelector('button').onclick=()=>{
    const csv='\uFEFFindex,element,moment_muB,method\r\n'+atoms.map(a=>[a.index,a.element,a.moment,method].join(',')).join('\r\n')+'\r\n'
    const link=document.createElement('a')
    link.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}))
    link.download=id+'-'+stage+'-moments.csv'
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),1000)
  }
}
