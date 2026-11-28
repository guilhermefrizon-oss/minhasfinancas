/**
 * Lê as faturas da Copel e da Supergasbras no Gmail e grava em faturas/{UID}
 * no Firestore. O app aplica esses valores nas despesas Luz e Gás.
 * Configuração: ver README.md desta pasta.
 */
const PROJETO = 'meus-gastos-81e64';
const REMETENTE_COPEL = 'fatura.digital@faturamento.copel.com';
const REMETENTE_GAS = 'naoresponda@supergasbras.com.br';
const JANELA = 'newer_than:45d';

/* ── Leitura (funções puras) ── */
function lerValor(texto) { return Number(texto.replace(/\./g, '').replace(',', '.')); }

function montarFatura(tipo, valor, ano, mes, dia) {
  if (!(valor > 0 && valor < 5000)) return null;
  if (!(mes >= '01' && mes <= '12' && dia >= '01' && dia <= '31')) return null;
  return {
    chave: tipo + '_' + ano + '_' + mes,
    conta: tipo === 'luz' ? 'Luz' : 'Gás',
    mes: ano + '-' + mes, // mês do vencimento
    venc: ano + '-' + mes + '-' + dia,
    val: valor
  };
}

function lerCopel(corpo) {
  const texto = corpo.replace(/\*/g, ' ');
  const venc = texto.match(/Vencimento\s*:\s*(\d{2})\/(\d{2})\/(\d{4})/i);
  const valor = texto.match(/Valor da fatura\s*:\s*(?:R\$)?\s*([\d.]+,\d{2})/i);
  if (!venc || !valor) return null;
  return montarFatura('luz', lerValor(valor[1]), venc[3], venc[2], venc[1]);
}

/** Valor em reais embutido na linha digitável de contas de consumo (começa com 8). */
function valorDaLinhaDigitavel(texto) {
  const m = texto.match(/(8\d{10})[\s.-]*\d\s+(\d{11})[\s.-]*\d\s+\d{11}[\s.-]*\d\s+\d{11}[\s.-]*\d/);
  if (!m) return null;
  const codigo = m[1] + m[2];
  if (codigo[2] !== '6' && codigo[2] !== '8') return null; // 6 e 8 = valor em reais
  return Number(codigo.substring(4, 15)) / 100;
}

function lerSupergasbras(textoPdf, nomeArquivo) {
  let valor = valorDaLinhaDigitavel(textoPdf);
  if (!valor) {
    const m = textoPdf.match(/TOTAL A PAGAR\s*R\$\s*([\d.]+,\d{2})/i);
    valor = m ? lerValor(m[1]) : null;
  }
  const noNome = nomeArquivo.match(/_(20\d{2})(\d{2})(\d{2})_/);
  const noTexto = textoPdf.match(/VENCIMENTO\D{0,20}(\d{2})\/(\d{2})\/(20\d{2})/i);
  const d = noNome ? [noNome[1], noNome[2], noNome[3]]
    : noTexto ? [noTexto[3], noTexto[2], noTexto[1]] : null;
  if (!valor || !d) return null;
  const fatura = montarFatura('gas', valor, d[0], d[1], d[2]);
  if (fatura && /cadastrada em D[ée]bito Autom[áa]tico/i.test(textoPdf)) fatura.status = 'Débito auto';
  return fatura;
}

/* ── Gmail, Drive e Firestore ── */
function textoDoPdf(anexo) {
  const arquivo = Drive.Files.create(
    { name: 'fatura-temporaria', mimeType: 'application/vnd.google-apps.document' },
    anexo.copyBlob(), { ocrLanguage: 'pt' });
  try {
    return DocumentApp.openById(arquivo.id).getBody().getText();
  } finally {
    Drive.Files.remove(arquivo.id); // apaga a cópia convertida
  }
}

function mensagensDe(remetente) {
  const lista = [];
  GmailApp.search('from:' + remetente + ' in:anywhere -in:trash ' + JANELA).forEach(function (conversa) {
    conversa.getMessages().forEach(function (m) {
      if (m.getFrom().toLowerCase().indexOf(remetente) !== -1) lista.push(m);
    });
  });
  return lista.sort(function (a, b) { return a.getDate() - b.getDate(); });
}

function gravar(uid, fatura, idMensagem) {
  const campos = {
    conta: { stringValue: fatura.conta },
    mes: { stringValue: fatura.mes },
    venc: { stringValue: fatura.venc },
    val: { doubleValue: fatura.val },
    versao: { stringValue: idMensagem }
  };
  if (fatura.status) campos.status = { stringValue: fatura.status };
  const itens = {};
  itens[fatura.chave] = { mapValue: { fields: campos } };
  const url = 'https://firestore.googleapis.com/v1/projects/' + PROJETO +
    '/databases/(default)/documents/faturas/' + encodeURIComponent(uid) +
    '?updateMask.fieldPaths=' + encodeURIComponent('itens.' + fatura.chave);
  const resposta = UrlFetchApp.fetch(url, {
    method: 'patch',
    contentType: 'application/json',
    headers: {
      Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
      'x-goog-user-project': PROJETO // usa a API do Firestore do projeto do app
    },
    payload: JSON.stringify({ fields: { itens: { mapValue: { fields: itens } } } }),
    muteHttpExceptions: true
  });
  if (resposta.getResponseCode() !== 200) {
    throw new Error('Firestore ' + resposta.getResponseCode() + ': ' + resposta.getContentText());
  }
}

/** Execute esta função para testar: ela mostra o que leu, sem gravar nada. */
function testarLeitura() { processar(false); }

/** Função do agendamento diário. */
function importarFaturas() { processar(true); }

function processar(salvar) {
  const uid = PropertiesService.getScriptProperties().getProperty('UID');
  if (salvar && !uid) throw new Error('Defina a propriedade UID (ver README).');
  const jaFeitas = PropertiesService.getUserProperties();
  const falhas = [];

  function tratar(mensagem, ler) {
    const id = mensagem.getId();
    if (salvar && jaFeitas.getProperty(id)) return;
    try {
      const fatura = ler(mensagem);
      if (!fatura) throw new Error('não encontrei valor e vencimento');
      console.log(JSON.stringify(fatura));
      if (salvar) { gravar(uid, fatura, id); jaFeitas.setProperty(id, fatura.chave); }
    } catch (e) {
      falhas.push(mensagem.getSubject() + ': ' + e.message);
    }
  }

  mensagensDe(REMETENTE_COPEL).forEach(function (m) {
    tratar(m, function (msg) { return lerCopel(msg.getPlainBody()); });
  });
  mensagensDe(REMETENTE_GAS).forEach(function (m) {
    tratar(m, function (msg) {
      const pdf = msg.getAttachments().filter(function (a) { return /\.pdf$/i.test(a.getName()); })[0];
      return pdf ? lerSupergasbras(textoDoPdf(pdf), pdf.getName()) : null;
    });
  });
  // Lançar erro faz o Google avisar por e-mail quando o agendamento falha.
  if (falhas.length) throw new Error('Falhas:\n' + falhas.join('\n'));
}

/** Execute uma vez para agendar a importação diária. */
function agendar() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('importarFaturas').timeBased().everyDays(1).atHour(7).create();
}
