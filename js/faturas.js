/* ══════ FATURAS IMPORTADAS (Copel / Supergasbras) ══════
   O script em integracoes/apps-script grava em faturas/{uid}.
   Cada fatura nova aparece num popup (aceitar, editar ou cancelar)
   e só entra na despesa do mês depois da confirmação. */

// Altera `data` e devolve as faturas tratadas ({chave: versao}) e quantas despesas mudaram.
function applyInvoices(data, itens, aplicadas){
  const tratadas={};
  let alteradas=0;
  Object.entries(itens||{}).forEach(([chave,f])=>{
    if(!f||!f.versao||(aplicadas||{})[chave]===f.versao)return;
    if(!/^\d{4}-\d{2}$/.test(f.mes||'')||!/^\d{4}-\d{2}-\d{2}$/.test(f.venc||'')||!(f.val>0))return;
    tratadas[chave]=f.versao;
    const nome=normalizeEntryName(f.conta);
    const modelo=(data.recorrentes||[]).find(r=>normalizeEntryName(r.nome)===nome);
    // Conta encerrada empresta categoria e pagamento, mas não recebe cobranças novas.
    const encerrada=!!modelo&&(!!modelo.encerradaEm||!!(modelo.fim&&modelo.fim<f.mes));
    const doMes=data.despesas.filter(d=>d.mes===f.mes&&(normalizeEntryName(d.nome)===nome||(modelo&&d.recorrenteId===modelo.id)));
    const valores={val:f.val,venc:f.venc,diaVenc:Number(f.venc.slice(-2))};
    if(f.status)valores.status=f.status;
    if(doMes.length){
      const aberta=doMes.find(d=>d.status!=='Pago');
      if(aberta){Object.assign(aberta,valores);alteradas++;}
      return; // já paga: não mexe
    }
    // Respeita o que foi excluído de propósito.
    if((modelo?.pularMeses||[]).includes(f.mes))return;
    if((data.lixeira||[]).some(t=>t.tipo==='despesa'&&t.item?.mes===f.mes&&normalizeEntryName(t.item.nome)===nome))return;
    const base=modelo||[...data.despesas].filter(d=>normalizeEntryName(d.nome)===nome).sort((a,b)=>a.mes.localeCompare(b.mes)).pop()||{};
    data.despesas.push({id:Date.now()+Math.random(),recorrenteId:modelo&&!encerrada?modelo.id:null,origem:'fatura',
      nome:base.nome||f.conta,cat:base.cat||'Moradia',pag:base.pag||'',tipo:base.tipo||'fixa',icon:base.icon||null,
      mes:f.mes,status:base.status==='Débito auto'?'Débito auto':'Falta Pagar',pagoEm:null,...valores});
    alteradas++;
  });
  return {tratadas,alteradas};
}

let _unsubscribeInvoices=null;
let _invoiceQueue=Promise.resolve();
let _invoiceAnswer=null; // resolve do popup aberto
let _invoiceShown=null;
const _invoicesDone=new Set();
const invoicePause=()=>new Promise(r=>setTimeout(r,2000));

/* ── Popup ── */
function askInvoice(fatura){
  return new Promise(resolve=>{
    _invoiceAnswer=resolve;
    _invoiceShown=fatura;
    const [y,m,d]=fatura.venc.split('-');
    document.getElementById('invoice-name').textContent=fatura.conta;
    document.getElementById('invoice-edit-name').textContent=fatura.conta;
    document.getElementById('invoice-value').textContent=fmt(fatura.val);
    document.getElementById('invoice-due').textContent=`${d}/${m}/${y}`;
    setMoneyField('invoice-edit-value',fatura.val);
    document.getElementById('invoice-edit-due').value=fatura.venc;
    showInvoiceFields(false);
    document.getElementById('invoice-modal').classList.add('open');
  });
}

function showInvoiceFields(editing){
  document.getElementById('invoice-summary').style.display=editing?'none':'grid';
  document.getElementById('invoice-fields').style.display=editing?'grid':'none';
  document.getElementById('invoice-edit-btn').style.display=editing?'none':'';
  document.getElementById('invoice-accept-btn').textContent=editing?'Salvar':'Aceitar';
}
function editInvoice(){showInvoiceFields(true);}

// acao: 'aceitar', 'cancelar' ou null (fechado sem resposta, pergunta de novo depois)
function answerInvoice(acao){
  if(!_invoiceAnswer)return;
  let fatura=_invoiceShown;
  if(acao==='aceitar'&&document.getElementById('invoice-fields').style.display!=='none'){
    const val=readMoneyField('invoice-edit-value'),venc=document.getElementById('invoice-edit-due').value;
    if(!(val>0)){fieldError('invoice-edit-value','Informe o valor');return;}
    if(!venc){fieldError('invoice-edit-due','Informe o vencimento');return;}
    fatura={...fatura,val,venc,mes:venc.slice(0,7)};
  }
  document.getElementById('invoice-modal').classList.remove('open');
  const resolve=_invoiceAnswer;
  _invoiceAnswer=null;_invoiceShown=null;
  resolve(acao?{acao,fatura}:null);
}

/* ── Sincronização ── */
function stopInvoiceSync(){
  if(_unsubscribeInvoices){_unsubscribeInvoices();_unsubscribeInvoices=null;}
  answerInvoice(null);
}

function startInvoiceSync(uid){
  stopInvoiceSync();
  const fns=fbFns();
  _unsubscribeInvoices=fns.onSnapshot(fns.doc(fbDb(),'faturas',uid),{includeMetadataChanges:true},snap=>{
    if(!snap.exists()||snap.metadata.fromCache||snap.metadata.hasPendingWrites)return;
    const {itens,aplicadas}=snap.data();
    _invoiceQueue=_invoiceQueue.then(()=>importInvoices(uid,itens,aplicadas))
      .catch(e=>console.warn('[Faturas] Não foi possível aplicar:',e));
  },e=>console.warn('[Faturas] Sem acesso:',e.code));
}

// Dados atuais do servidor (salvar regrava o documento inteiro). null = tentar depois.
async function serverExpenses(uid){
  // Espera o app terminar de salvar.
  for(let i=0;i<5&&_pendingSync;i++)await invoicePause();
  if(_pendingSync)return null;
  const fns=fbFns();
  const atual=await fns.getDocFromServer(fns.doc(fbDb(),'gastos',uid));
  if(!atual.exists()||_pendingSync||window._fbUser?.uid!==uid)return null;
  const d=atual.data();
  return {despesas:d.despesas||[],receitas:d.receitas||[],recorrentes:d.recorrentes||[],recorrentesVersao:d.recorrentesVersao||null,lixeira:d.lixeira||[]};
}

async function importInvoices(uid,itens,aplicadas){
  const novas=Object.entries(itens||{})
    .filter(([k,f])=>f?.versao&&(aplicadas||{})[k]!==f.versao&&!_invoicesDone.has(k+f.versao))
    .sort((a,b)=>String(a[1].venc).localeCompare(String(b[1].venc)));
  for(const [chave,fatura] of novas){
    let data=await serverExpenses(uid);
    if(!data)return;
    // Ensaio numa cópia: conta já paga ou excluída não gera pergunta.
    const ensaio=applyInvoices(JSON.parse(JSON.stringify(data)),{[chave]:fatura},{});
    if(!ensaio.tratadas[chave])continue; // dados incompletos
    if(ensaio.alteradas){
      const resposta=await askInvoice(fatura);
      if(!resposta)return;
      if(resposta.acao==='aceitar'){
        data=await serverExpenses(uid); // pode ter mudado com o popup aberto
        if(!data){showToast('Não consegui salvar. A fatura volta na próxima abertura.');return;}
        if(applyInvoices(data,{[chave]:resposta.fatura},{}).alteradas){
          DATA=data;
          initializeRecurringAccounts(false);
          saveData();
          renderOverview();
          if(document.getElementById('page-despesas')?.classList.contains('active'))renderDespTable();
          updateNotifBadge();
          showToast('Fatura adicionada!');
        } else showToast('Essa conta já está paga ou foi excluída nesse mês.');
      }
    }
    _invoicesDone.add(chave+fatura.versao);
    const fns=fbFns();
    await fns.setDoc(fns.doc(fbDb(),'faturas',uid),{aplicadas:{[chave]:fatura.versao}},{merge:true});
  }
}
