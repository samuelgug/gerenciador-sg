# Ativar o login do Gerenciador SG (Firebase Auth)

Este PR troca a antiga senha fixa no HTML por login de verdade com
**Firebase Authentication (e-mail e senha)** e regras do Firestore/Storage
restritas ao dono. Siga a ordem abaixo: ela evita ficar trancado para fora
do próprio sistema.

## 1. Antes de tudo: guarde o estado atual

1. No [Firebase Console](https://console.firebase.google.com/), abra o projeto
   `banco-de-dados-do-gerenciador`.
2. Em **Firestore Database > Rules**, copie as regras atuais e guarde num
   arquivo seu. Faça o mesmo em **Storage > Rules**. É o seu caminho de volta
   se algo der errado.
3. Anote quantos documentos há em cada coleção (`clients`, `budgets`,
   `projects`, `transactions`, `schedules`, `services`, `combos`) para
   conferir depois que nada sumiu.

## 2. Criar o seu usuário

1. Vá em **Build > Authentication > Get started**.
2. Na aba **Sign-in method**, ative **E-mail/senha**.
3. Na aba **Users**, clique em **Add user** e crie o login com seu e-mail e
   uma senha forte, diferente da senha antiga do app.
4. Copie o **UID** desse usuário (coluna "User UID" na lista de usuários).
5. Em **Authentication > Settings > User actions**, desative a criação de
   contas públicas (desmarque "Enable create (sign-up)"), para ninguém criar
   conta no seu projeto. O seu usuário já criado continua funcionando.
6. Se o login falhar com erro de domínio não autorizado, adicione
   `samuelgug.github.io` em **Authentication > Settings > Authorized domains**.

## 3. Colocar o seu UID nas regras

1. Abra [firestore.rules](firestore.rules) e troque
   `COLE_O_UID_DO_SAMUEL_AQUI` pelo UID copiado. Faça o mesmo em
   [storage.rules](storage.rules).
2. Commit dessa troca na branch deste PR, para as regras versionadas serem
   exatamente as que vão para o console.

> Não publique as regras ainda. Se publicar agora, o app atual (que ainda
> não faz login) para de enxergar os dados até o merge sair.

## 4. Merge e publicação das regras, na mesma janela

1. Faça o merge deste PR na `main` e espere o GitHub Pages publicar
   (normalmente 1–2 minutos).
2. Abra o app, faça login com o e-mail e a senha criados no passo 2 e
   confira se os dados carregam.
3. **Logo em seguida**, publique as regras: cole o conteúdo de
   `firestore.rules` em **Firestore Database > Rules** e clique em
   **Publish**; repita com `storage.rules` em **Storage > Rules**.
4. Recarregue o app e confira de novo: login funcionando, dados presentes
   (compare com as contagens do passo 1), upload de arquivo num projeto
   funcionando.
5. Teste o botão **Sair**: deve voltar para a tela de login sem mostrar
   dado nenhum. Teste também o **Esqueci minha senha**.

## 5. Se algo der errado

- **Login entra mas diz que não tem permissão:** o UID nas regras publicadas
  não é o do usuário que você criou. Confira o UID no console e republice as
  regras corrigidas.
- **Precisa voltar atrás:** republice as regras antigas guardadas no passo 1
  e reverta o merge deste PR na `main`. O app volta a ser o de antes.
- A senha antiga do app estava no código público: não reutilize essa senha
  em nenhum outro lugar.

## Depois que estiver no ar

- Feche o PR #1 (ele misturava esta parte de Auth com uma sincronização
  bancária que foi descartada) e apague a branch dele.
