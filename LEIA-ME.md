# Sistema de Controle de Prestação de Serviço – Léo Locações

Sistema online para a equipe preencher o controle de serviço no celular, coletar as assinaturas
e mandar o link para o cliente conferir, assinar e baixar o PDF.

- **Equipe:** entra com a senha em `https://SEU-ENDERECO.onrender.com`
- **Cliente:** recebe um link `https://SEU-ENDERECO.onrender.com/c/...` pelo WhatsApp (não precisa de senha)

Os dados ficam no **Supabase** (banco de dados grátis) e o sistema roda no **Render**.

---

## Passo a passo para publicar (uns 20 minutos)

### 1. Criar o banco de dados no Supabase
1. Entre em https://supabase.com e crie uma conta (pode usar a conta do GitHub).
2. Clique em **New project**. Dê o nome `leo-controle`, crie uma **senha do banco** (anote!) e escolha a região **South America (São Paulo)**.
3. Com o projeto criado, clique no botão **Connect** (no topo da página).
4. Na parte **Session pooler**, copie o endereço que começa com `postgresql://postgres.` …
   *Use o "Session pooler", não o "Direct connection" — o Render não consegue usar o direto.*
5. No endereço copiado, troque `[YOUR-PASSWORD]` pela senha do banco que você criou.
   Esse endereço completo é o seu **DATABASE_URL**.

> As tabelas são criadas sozinhas na primeira vez que o sistema liga. Não precisa mexer em nada no Supabase.

### 2. Colocar os arquivos no GitHub
1. Em https://github.com crie um repositório novo, **privado**, chamado `leo-controle`.
2. Clique em **uploading an existing file** e arraste **todos os arquivos desta pasta**
   (`server.js`, `package.json`, `render.yaml`, a pasta `public`, etc.). Clique em **Commit changes**.

### 3. Publicar no Render
1. No https://dashboard.render.com clique em **New → Web Service** e escolha o repositório `leo-controle`.
2. Confira: **Runtime** `Node`, **Build Command** `npm install`, **Start Command** `npm start`, **Instance type** `Free`.
3. Em **Environment Variables** adicione:

| Nome | Valor |
|---|---|
| `DATABASE_URL` | o endereço do Supabase do passo 1 |
| `SENHA_EQUIPE` | a senha que a equipe vai usar para entrar (mínimo 6 caracteres) |
| `SEGREDO_SESSAO` | clique em **Generate** (ou digite um texto aleatório comprido) |
| `NUMERO_INICIAL` | `249` (o primeiro número de controle) |

4. Clique em **Deploy Web Service**. Quando aparecer **Live**, abra o endereço `…onrender.com`.

Pronto. Salve o endereço na tela inicial do celular (no Chrome: menu ⋮ → *Adicionar à tela inicial*;
no iPhone: Compartilhar → *Adicionar à Tela de Início*) para abrir como um aplicativo.

---

## Como usar no dia a dia
1. **Controle → preencher** equipamento, cobrança, início/término e valores. O total é calculado sozinho.
2. O **motorista/operador assina** no quadro.
3. **Salvar controle** → o número é dado automaticamente (0249, 0250…).
4. **WhatsApp** → abre a conversa com o cliente com o resumo e o link para ele assinar.
   Se o cliente estiver no local, ele pode assinar ali mesmo, no quadro "Contratante".
5. Depois que o cliente assina, o controle fica **fechado**. Para corrigir algo, use **Reabrir**
   (a assinatura do cliente é apagada e ele assina de novo).
6. **Histórico** → busca, total do mês, pendentes, PDF de qualquer controle e **exportar planilha**.

## Bom saber
- **Plano grátis do Render:** se ninguém usar por 15 minutos, o sistema "dorme" e a primeira abertura
  demora uns 30–50 segundos. Depois fica rápido.
- **Plano grátis do Supabase:** o projeto é pausado se ficar **7 dias sem nenhum uso**.
  Se isso acontecer, entre no Supabase e clique em **Restore**. Nada é perdido.
- **Trocar a senha da equipe:** no Render, mude `SENHA_EQUIPE` em *Environment* e salve.
  Para desconectar todo mundo, mude também `SEGREDO_SESSAO`.
- **Backup:** no Histórico, use *Exportar planilha (CSV)* de vez em quando.
