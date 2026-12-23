# Integração Nubank (100% Gratuita) + Firebase Auth

Este guia configura o **Gerenciador SG Multimídia** com:

* **Firebase Authentication (E-mail e Senha)** no lugar da antiga senha fixa no HTML;
* **Regras de segurança** do Firestore e Storage restritas ao seu e-mail;
* **Cloudflare Workers (plano Free, sem cartão)** sincronizando transações do **Nubank** via **Meu Pluggy (Open Finance)** automaticamente 2× ao dia **e** pelo botão **"Sincronizar Nubank"** no módulo Financeiro.

---

## 1. Ativar o Firebase Authentication

1. Acesse o [Firebase Console](https://console.firebase.google.com/) e abra o projeto `banco-de-dados-do-gerenciador`.
2. Vá em **Build → Authentication → Get started**.
3. Na aba **Sign-in method**, ative **E-mail/senha**.
4. Na aba **Users**, clique em **Add user** e crie seu login com seu e-mail e uma senha forte.
5. *(Recomendado)* Desative cadastros públicos mantendo apenas o seu usuário criado manualmente.

---

## 2. Publicar as regras de segurança

1. Abra [firestore.rules](firestore.rules), substitua `"seu-email@exemplo.com"` pelo **mesmo e-mail** cadastrado no passo 1 (em minúsculas).
2. No Firebase Console, vá em **Firestore Database → Rules**, cole o conteúdo atualizado e clique em **Publish**.
3. Faça o mesmo com [storage.rules](storage.rules) em **Storage → Rules** (se estiver usando o Firebase Storage).

> **Dica:** o Cloudflare Worker usa uma Service Account do Google Cloud para gravar no Firestore, então ele continua funcionando mesmo com as regras bloqueando qualquer acesso sem login.

---

## 3. Gerar a Service Account do Firebase

1. No Firebase Console, clique na engrenagem → **Project settings → Service accounts**.
2. Clique em **Generate new private key** e salve o arquivo `.json` no seu computador.
3. **NUNCA** envie esse arquivo `.json` para o GitHub! Ele será colado apenas como segredo criptografado no Cloudflare Workers.

---

## 4. Conectar o Nubank no Meu Pluggy (grátis para uso próprio)

1. Acesse o [Meu Pluggy / Passport](https://www.pluggy.ai/meu-pluggy) e crie sua conta.
2. Conecte sua conta do **Nubank** autorizando pelo Open Finance no aplicativo do Nubank (nenhuma senha do banco é entregue).
3. Abra **Acesso à API**, ative o acesso e selecione a conexão do Nubank.
4. Copie os 3 valores:
   * `PLUGGY_CLIENT_ID`
   * `PLUGGY_CLIENT_SECRET`
   * `PLUGGY_ITEM_ID` *(o `itemId` da conexão selecionada)*

> **Atenção:** pelas regras do Banco Central, o consentimento do Open Finance expira periodicamente (normalmente após 1 ano) e precisa ser renovado no app do Nubank. Quando expirar, o botão **"Sincronizar Nubank"** avisará você.

---

## 5. Publicar o Cloudflare Worker (plano Free)

No seu terminal, dentro da pasta `workers/nubank-sync`:

```bash
cd workers/nubank-sync
npx wrangler login
npx wrangler deploy
```

*(Na primeira vez, ele pedirá para criar uma conta gratuita na Cloudflare — não exige cartão.)*

Depois, cadastre os **5 segredos** no Worker (um por vez; o Wrangler pede o valor no terminal):

```bash
npx wrangler secret put PLUGGY_CLIENT_ID
npx wrangler secret put PLUGGY_CLIENT_SECRET
npx wrangler secret put PLUGGY_ITEM_ID
npx wrangler secret put ALLOWED_EMAIL
npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_JSON
```

* Em `ALLOWED_EMAIL`, digite o mesmo e-mail do passo 1.
* Em `FIREBASE_SERVICE_ACCOUNT_JSON`, cole o conteúdo inteiro do arquivo `.json` baixado no passo 3 (em uma linha só ou direto pelo prompt/stdin).

No final do `wrangler deploy`, copie a URL gerada, por exemplo:
`https://gerenciador-sg-nubank-sync.seu-subdominio.workers.dev`

### Ajustes opcionais em `workers/nubank-sync/wrangler.toml`
* `SYNC_DAYS_BACK = "30"`: quantos dias para trás buscar por execução.
* `INCLUDE_CREDIT_CARDS = "false"`: mantenha `"false"` para evitar duplicar compras do cartão quando a fatura for paga.
* `ALLOWED_ORIGINS = "*"`: depois que publicar o app em um domínio fixo (ex.: GitHub Pages), restrinja para `"https://samuelgug.github.io"`.
* `crons = ["0 9,21 * * *"]`: roda automaticamente às 06:00 e 18:00 (horário de Brasília).

Para testar se o Worker está no ar, abra no navegador:
`https://sua-url.workers.dev/health` → deve responder `{"ok":true,"service":"gerenciador-sg-nubank-sync"}`.

---

## 6. Conectar no Gerenciador SG

1. Abra o app e faça login com seu e-mail e senha do Firebase Auth.
2. Vá em **Financeiro → Movimentações**.
3. Clique no ícone de **engrenagem** (`⚙`), cole a URL do seu Worker e clique em **Salvar URL**.
4. Clique em **Sincronizar Nubank**. As novas movimentações aparecerão marcadas com a tag **Nubank** e sem duplicidade (re-clicar ou rodar o cron ignora o que já foi importado).
