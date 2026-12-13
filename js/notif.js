/* ══════ NOTIFICAÇÕES ══════ */
function urgencyOf(d){if(!d.venc)return 999;const today=new Date();today.setHours(0,0,0,0);return Math.round((new Date(d.venc+'T00:00:00')-today)/(1000*60*60*24));}
/* Recorrentes que chegaram ao último mês: o usuário decide se estende. */
function recurringsToExtend(){
  const cm=currentMonthKey();
  return (DATA.recorrentes||[]).filter(r=>r.fim&&r.fim<=cm&&!r.encerradaEm&&r.ativo!==false&&r.fimDispensado!==r.fim).sort((a,b)=>a.fim.localeCompare(b.fim)||(a.nome||'').localeCompare(b.nome||''));
}
function extendRecurring(id,months){
  const r=(DATA.recorrentes||[]).find(x=>x.id===id);if(!r||!r.fim)return;
  if(months==='none'){delete r.fim;}
  else{
    let target;
    if(typeof months==='string'&&/^\d{4}-\d{2}$/.test(months))target=months;
    else{const cm=currentMonthKey();target=monthKeyOffset(r.fim<cm?cm:r.fim,Number(months));}
    if(target<=r.fim&&target<currentMonthKey()){showToast('Escolha um mês a partir do atual.');return;}
    r.fim=target;
  }
  delete r.fimDispensado;
  ensureRecurringEntriesForMonth(currentMonthKey(),false);
  saveData();
  if(typeof refreshRecurringAdmin==='function')refreshRecurringAdmin();
  renderNotif();
  showToast(r.fim?`"${r.nome}" estendida até ${mesLabel(r.fim)}.`:`"${r.nome}" agora não tem data final.`);
}
function extendRecurringCustom(id){
  const v=document.getElementById('ext-month-'+id)?.value;
  if(!v){showToast('Escolha o mês final.');return;}
  extendRecurring(id,v);
}
function dismissRecurringExtend(id){
  const r=(DATA.recorrentes||[]).find(x=>x.id===id);if(!r)return;
  r.fimDispensado=r.fim;saveData();renderNotif();
  showToast(`"${r.nome}" terminará em ${mesLabel(r.fim)}.`);
}
function updateNotifBadge(){
  const count=DATA.despesas.filter(d=>(d.status==='Falta Pagar'||d.status==='Débito auto')&&d.venc&&urgencyOf(d)>=0&&urgencyOf(d)<=3).length+recurringsToExtend().length;
  document.getElementById('notif-badge-nav').textContent=count||'';
  const bb=document.getElementById('bn-badge');
  if(bb) bb.textContent=count||'';
  const sb=document.getElementById('sidebar-badge');
  if(sb) sb.textContent=count||'';
  // Badge no botão de notif do header (mobile)
  const hb=document.getElementById('header-notif-badge');
  if(hb) hb.textContent=count||'';
}
function renderNotif(){
  updateNotifBadge();
  const iminentes=DATA.despesas.filter(d=>(d.status==='Falta Pagar'||d.status==='Débito auto')&&d.venc&&urgencyOf(d)>=0&&urgencyOf(d)<=3).sort((a,b)=>urgencyOf(a)-urgencyOf(b));
  const extendHtml=recurringsToExtend().map(r=>{
    const past=r.fim<currentMonthKey();
    const chip=(label,arg)=>`<button class="edit-btn" style="padding:4px 10px" onclick="extendRecurring('${r.id}',${arg})">${label}</button>`;
    return `<div class="anim-fade-up" style="background:var(--surface);border:1px solid var(--border);border-left:3px solid var(--purple);border-radius:var(--radius);padding:14px 16px;margin-bottom:10px">
      <div style="display:flex;align-items:center;gap:10px">
        <div style="flex-shrink:0">${itemIcon(r.nome,r.icon)}</div>
        <div style="flex:1;min-width:0">
          <div style="font-weight:700;font-size:15px;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${r.nome}</div>
          <div style="font-size:11px;color:var(--text3);margin-top:1px">Conta recorrente ${past?'terminou':'termina'} em ${mesLabel(r.fim)}</div>
        </div>
      </div>
      <div style="font-size:12px;color:var(--text2);margin-top:10px">Deseja estender esta conta?</div>
      <div style="display:flex;align-items:center;gap:6px;margin-top:8px;flex-wrap:wrap">
        ${chip('+3 meses',3)}${chip('+6 meses',6)}${chip('+12 meses',12)}${chip('Sem prazo',"'none'")}
      </div>
      <div style="display:flex;align-items:center;gap:6px;margin-top:8px;flex-wrap:wrap">
        <input type="month" id="ext-month-${r.id}" min="${currentMonthKey()}" aria-label="Mês final" style="flex:1;min-width:130px;max-width:180px">
        <button class="edit-btn" style="padding:4px 10px" onclick="extendRecurringCustom('${r.id}')">Estender até</button>
        <div style="flex:1"></div>
        <button class="edit-btn" style="padding:4px 10px" onclick="dismissRecurringExtend('${r.id}')">Não estender</button>
      </div>
    </div>`;
  }).join('');
  if(!iminentes.length&&!extendHtml){
    document.getElementById('notif-list').innerHTML=`
      <div style="text-align:center;padding:3rem 1rem">
        <div style="margin-bottom:12px">${uiIcon('checkCircle',48,'var(--green)')}</div>
        <div style="font-size:16px;font-weight:700;color:var(--text)">Tudo em dia!</div>
        <div style="font-size:13px;color:var(--text3);margin-top:6px">Nenhuma conta vence nos próximos 3 dias e nenhuma recorrência precisa de decisão.</div>
      </div>`;
    return;
  }
  document.getElementById('notif-list').innerHTML=extendHtml+iminentes.map((d,ni)=>{
    const diff=urgencyOf(d);
    const isDebito=d.status==='Débito auto';
    let label,urgColor;
    if(diff===0){label='Vence hoje'; urgColor='var(--amber)';}
    else if(diff===1){label='Vence amanhã'; urgColor='var(--red)';}
    else{label=`Em ${diff} dias`; urgColor='var(--blue)';}
    const nd=`anim-d${Math.min(ni+1,10)}`;
    const statusLabel = isDebito ? 'Débito auto' : 'Falta Pagar';
    const statusColor = isDebito ? 'var(--blue)' : 'var(--amber)';
    const statusBg    = isDebito ? 'var(--blue-bg)' : 'var(--amber-bg)';
    return `
    <div class="anim-fade-up ${nd}" style="
      background:var(--surface);
      border:1px solid var(--border);
      border-left:3px solid ${urgColor};
      border-radius:var(--radius);
      padding:14px 16px;
      margin-bottom:10px;
    ">
      <!-- Linha 1: ícone + nome + valor -->
      <div style="display:flex;align-items:center;gap:10px">
        <div style="flex-shrink:0">${itemIcon(d.nome,d.icon)}</div>
        <div style="flex:1;min-width:0">
          <div style="font-weight:700;font-size:15px;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${d.nome}</div>
          <div style="font-size:11px;color:var(--text3);margin-top:1px">${mesLabel(d.mes)}</div>
        </div>
        <div style="font-size:16px;font-weight:800;color:var(--red);flex-shrink:0">${d.val>0?fmt(d.val):'—'}</div>
      </div>
      <!-- Linha 2: status + urgência + editar -->
      <div style="display:flex;align-items:center;gap:8px;margin-top:10px;flex-wrap:wrap">
        <span style="font-size:11px;font-weight:700;padding:3px 10px;border-radius:20px;background:${statusBg};color:${statusColor}">${statusLabel}</span>
        <span style="font-size:11px;font-weight:700;padding:3px 10px;border-radius:20px;background:${urgColor}22;color:${urgColor}">${label}</span>
        <div style="flex:1"></div>
        <button class="edit-btn" onclick="openModal(${d.id})" style="padding:4px 10px;display:inline-flex;align-items:center;gap:5px">${uiIcon('edit',13)} Editar</button>
      </div>
    </div>`;
  }).join('');
}
