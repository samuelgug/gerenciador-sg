# Gerenciador SG Multimídia

Aplicativo web/PWA para gerenciar a SG Multimídia: serviços e combos, clientes,
orçamentos, projetos em Kanban, financeiro com planejamento MEI, agenda e
contratos. Sem etapa de build: HTML, CSS e JavaScript puros, com Firebase
Firestore e Storage como banco de dados.

## Como funciona

- `index.html` — telas, estilos e toda a lógica do app.
- `manifest.json` e `icon.png` — instalação como PWA.
- `sw.js` — service worker (cache e uso offline da interface).
- Coleções do Firestore: `clients`, `budgets`, `projects`, `transactions`,
  `schedules`, `services` e `combos`.
- Arquivos de projeto ficam no Firebase Storage, na pasta `projects/`.

O lançamento financeiro é manual: o app não se conecta a nenhum banco.

## Rodar localmente

Sirva a pasta com qualquer servidor estático, por exemplo:

```bash
python3 -m http.server 8000
```

Depois abra `http://localhost:8000`. Abrir o `index.html` direto pelo arquivo
(`file://`) quebra o service worker e pode quebrar o login.

## Publicar

O app é publicado pelo GitHub Pages a partir da branch `main`. Merge na
`main` publica automaticamente em alguns minutos. Mudanças em andamento ficam
em branches e pull requests em rascunho até serem aprovadas.

## Firebase

A configuração do projeto Firebase fica no início do script em `index.html`
(`firebaseConfig`). Essa configuração é pública por natureza; a proteção dos
dados vem do Firebase Authentication e das regras do Firestore e do Storage
(`firestore.rules` e `storage.rules`, quando presentes no repositório).

Ao mexer em autenticação ou regras, siga esta ordem para não derrubar o app:

1. Guarde cópia das regras atuais e anote quantos documentos há em cada coleção.
2. Prepare o código novo em PR e faça o merge.
3. Só depois publique as regras novas no console do Firebase.
4. Teste login, leitura dos dados e upload de arquivo.
5. Se algo der errado, republicar as regras antigas guardadas desfaz a parte
   mais crítica.

## Backup

Use **Exportar Backup** no menu para baixar um JSON com todas as coleções e
**Importar Backup** para restaurar. A importação sobrescreve registros com o
mesmo ID e não apaga nada. Os arquivos do Storage não vão no backup, apenas
os links guardados nos projetos.

Guarde uma cópia do backup fora do Firebase (Drive, HD externo) de tempos em
tempos.

## Manutenção

- Antes de mergear, confira a sintaxe do JavaScript.
- Mudanças que mexem em dinheiro, datas ou exclusão merecem teste manual no
  app depois do merge: aprovar orçamento, gerar recibo, excluir registro com
  vínculo e lançar transação.
- Não coloque senha, chave privada ou credencial no código: o repositório é
  público.
