# Faturas da Copel e da Supergasbras

Outlook → regra → Gmail → Apps Script (diário) → Firestore `faturas/{UID}` → app.

## 1. Permissão no Firestore

Console do Firebase → Firestore Database → Regras. **Mantenha as regras atuais** e acrescente este bloco dentro de `match /databases/{database}/documents { ... }`:

```
match /faturas/{uid} {
  allow read, write: if request.auth != null && request.auth.uid == uid;
}
```

Publique. Depois, em Authentication → Usuários, copie o **UID** do seu usuário do app.

## 2. Regra no Outlook

Outlook na web → Configurações → Email → Regras → Adicionar nova regra:

- Condição "De": `fatura.digital@faturamento.copel.com` e `naoresponda@supergasbras.com.br`
- Ação: **Redirecionar para** o seu Gmail

Para testar com as faturas que já chegaram, encaminhar não serve (troca o remetente). Use "Executar regra agora", se o Outlook oferecer, ou espere a próxima fatura.

## 3. Apps Script

Entre com o Gmail que recebe as faturas. De preferência, a mesma conta dona do projeto Firebase. Se for outra, adicione-a no Google Cloud (IAM) do projeto `meus-gastos-81e64` com o papel "Usuário do Cloud Datastore" e permissão para usar o projeto ("Consumidor de uso do serviço").

1. Em https://script.google.com crie um projeto.
2. Configurações do projeto → marque "Mostrar o arquivo de manifesto appsscript.json".
3. Cole o conteúdo de `Code.gs` e de `appsscript.json` desta pasta.
4. Configurações do projeto → Propriedades do script → `UID` = o UID copiado no passo 1.

## 4. Testar e agendar

1. Execute `testarLeitura`: o registro mostra conta, valor e vencimento lidos, sem gravar.
2. Confira com as faturas. Depois execute `importarFaturas`.
3. Execute `agendar` uma vez (todo dia, por volta das 7h).

Se uma leitura falhar, o Google avisa por e-mail.

## O que o app faz com cada fatura

- Ao abrir o app, mostra um popup com conta, valor e vencimento: **Aceitar**, **Editar** ou **Cancelar**. Nada muda sem a sua confirmação, e uma fatura cancelada não é perguntada de novo.
- Lança no mês do **vencimento**, na despesa `Luz` ou `Gás`.
- Atualiza valor e vencimento. Despesa já paga não muda.
- Se não houver despesa no mês, cria uma. Se você excluiu a daquele mês e ela está na lixeira, não recria.
- Pergunta uma única vez por fatura: ajustes manuais posteriores são mantidos.

O script pede acesso amplo ao Gmail e ao Drive dessa conta (é o que o Google exige para ler e-mails e converter o PDF). Ele só busca os dois remetentes e apaga a cópia convertida.
