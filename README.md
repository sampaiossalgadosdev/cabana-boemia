# Cabana Boemia — Sistema de pedidos

Monorepo npm workspaces: `api` (Express + Prisma + Socket.IO), `site` (cliente), `retaguarda` (dono), `pdv` (Electron, balcão), `app` (Taaki Delivery, Expo, Android/iOS; em desenvolvimento) e `shared`.

Em produção é **um serviço só** no Railway, o serviço **"Taaki Delivery"** (mais o PostgreSQL), em **https://api.taakidelivery.com.br** (e no domínio `.up.railway.app` do próprio serviço). O serviço antigo `cabana-boemia` e o domínio `cabana.managerpix.com.br` foram **desativados de propósito** (decisão do dono, 2026-12-03): o serviço fica só arquivado e o domínio fora do ar não é problema. A API serve tudo:

| Caminho | O quê |
|---|---|
| `/` | site do cliente (SPA) |
| `/admin` | retaguarda do dono (SPA) |
| `/garcom` | app do garçom, Taaki Garçom (PWA; em produção `taakidelivery.com.br/garcom/`) |
| `/api/...` | rotas da API (ex.: `/api/health`, `/api/publico/cardapio`) |
| `/api/socket.io` | tempo real da equipe (PDV) |

Nos domínios do **Taaki Delivery** (`api.taakidelivery.com.br` hoje; `taakidelivery.com.br` e `www` quando entrarem no Railway; lista em `TAAKI_HOSTS`) o mesmo serviço mostra em `/` a **landing do Taaki** (não o site da Cabana), `/app` leva ao app no Google Play e `/parceiro` à retaguarda (`/admin/`); `/api`, `/admin` e as páginas do app (`/privacidade-app`, `/termos-app`, `/excluir-conta`) valem em todos os domínios. Detalhes e o plano de tirar o domínio da Cabana: `CLAUDE.md` › Domínios.

O PDV fala com o mesmo serviço: na primeira tela do app instalado o servidor já vem preenchido com `https://api.taakidelivery.com.br` (desde o Taaki PDV 0.3.1; antes era `https://cabana.managerpix.com.br`, que **não responde mais**: um PDV que ainda esteja com ele precisa trocar o servidor, ver abaixo). Digite só o domínio: o PDV acrescenta o `/api`.

## Desenvolvimento

```bash
npm install
npm run dev:api          # API em http://localhost:3000 (lê api/.env)
npm run dev:site         # http://localhost:5173 (repassa /api para a 3000)
npm run dev:retaguarda   # http://localhost:5174/admin/
npm run dev:garcom       # app do garçom em http://localhost:5175/garcom/ (pelo celular na mesma rede: http://<ip do computador>:5175/garcom/)
npm run dev:pdv
npm run dev:app          # app Taaki Delivery (Expo; abrir no Expo Go pelo QR)
npm test                 # todos os workspaces
npm run seed:demo        # dados de demonstração do dia (roteiro em DEMO.md)
npm run dist -w pdv      # instalador do PDV → pdv/dist/Taaki-PDV-Setup-<versão>.exe
npm run previa-cupons -w shared   # prévia em texto de todos os papéis impressos (80 e 58 mm), sem gastar papel
```

App Taaki Delivery: login (Google Cloud, Apple) em `app/CONFIGURACAO_LOGIN.md`; build, envio às lojas, regra do `versionCode` e formulários de privacidade em `app/PUBLICACAO.md`.

### Taaki PDV (balcão)

Um PDV só para **todas as lojas**: o programa se chama **Taaki PDV** (antes "Táqui PDV", "PDV do Batiá", "PDV do Abatiá" e, no começo, "Cabana Boemia PDV"). A loja vem do login: dono e atendente entram na loja deles; o administrador da plataforma escolhe a loja ("Em qual loja?") e o computador lembra a escolha.

O instalador (`npm run dist -w pdv`, no Windows → `pdv/dist/Taaki-PDV-Setup-<versão>.exe`) instala só para o usuário do Windows, sem pedir administrador, cria atalho "Taaki PDV" na área de trabalho e no menu Iniciar e abre o PDV ao terminar; a partir daí ele abre sozinho com o Windows. O instalador não é assinado: na primeira vez o Windows SmartScreen avisa "editor desconhecido" (Mais informações › Executar assim mesmo). O log da impressão fica em `%APPDATA%\PDV do Abatiá\logs\impressao.log` (a pasta de dados mantém o nome de antes das trocas de nome, de propósito: ver `CLAUDE.md` › PDV › Nome).

Atualizar um PDV que se chama "PDV do Abatiá", "PDV do Batiá" ou "Táqui PDV" para o "Taaki PDV": é o mesmo programa para o Windows (mesmo `appId`), então o instalador novo atualiza por cima. Servidor, login, impressora e fila de impressão continuam, porque a pasta de dados não muda. Depois de instalar, confira se ficou um atalho só ("Taaki PDV") na área de trabalho e apague um "PDV do Abatiá"/"PDV do Batiá"/"Táqui PDV" que tenha sobrado (a atualização por cima com nome novo ainda não foi testada numa instalação real).

#### Instalar numa loja nova

1. Antes, na retaguarda (`/admin`), o administrador cria a loja em **Lojas** e o **dono** dela ("Criar dono"). O dono cadastra os produtos, os turnos e horários e a área de entrega, e cria os atendentes em **Equipe**. Se a loja tem mais de uma cozinha (ex.: pastel e lanche), o dono cria as ilhas em **Ilhas de impressão** e liga a elas as categorias (ou os produtos: vários de uma vez em **Alterar em lote**, ou no cadastro de cada um). Loja com uma impressora só não precisa mexer ali: tudo sai na ilha padrão "Cozinha", que imprime na principal.
2. No computador do balcão da loja: copie `Taaki-PDV-Setup-<versão>.exe` (pen drive ou link) e execute.
3. Primeira abertura: o servidor já vem preenchido com `https://api.taakidelivery.com.br` (confira e salve); depois a impressora térmica (lista do Windows, largura 80/58 mm, "Imprimir teste") ou "Configurar depois".
4. Entre com o e-mail e a senha do dono ou de um atendente **daquela loja**: a barra mostra a logo e o nome dela, e só os pedidos, o caixa e os cupons dela aparecem.
5. Impressoras (só o **dono** salva; o "Imprimir teste" é de todos): clique no indicador da impressora, na barra de cima, para abrir a tela **Impressoras**.
   - **Este computador**: "Imprime".
   - **Impressora principal** (cupom completo do pedido, conta e fechamento de caixa): USB (escolha a impressora instalada no Windows) ou rede. Clique em **Salvar** e depois em **Imprimir teste**.
   - **Cada ilha**: "Sai na impressora principal" (não gera papel separado) ou "Impressora própria". Na impressora própria, USB ou **rede: o IP da impressora (fixo, reservado no roteador, para não mudar) e a porta 9100**. Clique em **Salvar** e em **Imprimir teste**: o cupom de teste sai com "ILHA: <nome>", para conferir que é a impressora certa daquela cozinha.
   - **Salve sempre as impressoras por esta tela** (não deixe só a impressora da primeira execução, que fica só neste computador): é assim que a loja fica registrada como "imprime", e os avisos do app do garçom ("PDV da loja desconectado" e "Não imprimiu") dependem disso.
   - Acentos saindo errados no "Imprimir teste" (letras estranhas no lugar de "ç", "ã")? Troque a **Tabela de caracteres** para cp850 e teste de novo; se continuar, escolha **Sem acentos** (o papel sai sem acento, mas legível).
   - Se uma impressora de ilha ficar offline, aparece um aviso vermelho com o nome da ilha; os papéis dela esperam e saem quando ela voltar, ou pelo botão **Imprimir na principal**.
6. Confira: um pedido de teste (Delivery › Novo pedido) cai no painel, o ticket de entrega sai na principal com o nome da loja e cada ilha com impressora própria recebe a ordem de produção só com os itens dela. Loja com uma impressora só que quer também a ordem de produção (dois papéis): retaguarda › Ilhas de impressão › "Imprimir ordem de produção". No salão, "Enviar à cozinha e sair" imprime a ordem de produção dos itens novos em cada ilha.
7. Cada loja tem **um computador só** com o Taaki PDV, e é ele que imprime tudo, inclusive nas impressoras de rede. Se por engano um segundo computador da loja ficar com a impressão ligada, a API reserva cada cupom para um computador e nada sai duas vezes.

#### Trocar o servidor de um PDV já instalado

O servidor fica salvo no computador (`%APPDATA%\PDV do Abatiá\config.json`, campo `apiUrl`) e **vale mais que o padrão do programa**: instalar uma versão nova não troca o servidor de quem já configurou. Para passar um PDV para `https://api.taakidelivery.com.br`:

1. No PDV, clique em **Sair** (o servidor só pode ser trocado deslogado). Se houver caixa aberto, não precisa fechar: ele continua no servidor (é o mesmo banco).
2. Na tela de login, embaixo do botão **Entrar**, aparece "Servidor: <o endereço antigo> **alterar**" (por exemplo `https://cabana.managerpix.com.br`). Clique em **alterar**.
3. No campo do endereço, apague o antigo, digite `https://api.taakidelivery.com.br` e salve.
4. Entre com o e-mail e a senha de sempre. A barra mostra a loja; confira que a impressora continua escolhida (ela fica no mesmo `config.json` e não muda).

Pelo arquivo (se a tela não abrir): feche o PDV (inclusive no Gerenciador de Tarefas), abra `%APPDATA%\PDV do Abatiá\config.json` no Bloco de Notas, troque o valor de `"apiUrl"` para `"https://api.taakidelivery.com.br"` (sem `/api`, sem barra no fim), salve e abra o PDV. A sessão salva continua valendo (mesmo banco); se pedir login, é só entrar.

#### Migrar o computador da Cabana (do "Cabana Boemia PDV")

A API multi-loja **não atende mais o programa antigo** (ele para de receber pedidos na hora e de imprimir). Por isso a troca é **junto com o deploy**, de preferência com a loja fechada:

1. **Backup do banco** de produção (ver `api/prisma/REVERTER_MULTI_LOJA.md`).
2. Merge da branch `feat/multi-loja` na `main` e push: o Railway faz o deploy e roda as migrations.
3. No Railway (`railway ssh`): `npm run seed -w api` (a Cabana ganha a logo e a cor padrão; nada do que o dono editou muda).
4. No computador da Cabana: **feche o PDV antigo** (Sair e fechar a janela; se precisar, feche pelo Gerenciador de Tarefas) e execute `Taaki-PDV-Setup-<versão>.exe`.
   - É outro programa (instala ao lado do antigo). Na **primeira abertura** ele importa do antigo, sozinho: o **endereço do servidor**, a **impressora** (modo, largura, tabela, guilhotina), o **login salvo** (abre já logado, no mesmo usuário do Windows) e o identificador do computador para a fila de impressão. O antigo **deixa de abrir com o Windows** (o instalador e o PDV novo apagam a entrada dele) e o novo passa a abrir.
   - Se o login não vier (ex.: o antigo já tinha saído da conta), é só entrar com o usuário da Cabana.
5. Confira no PDV novo: a barra mostra a logo e o nome "Cabana Boemia"; um pedido de teste chega no painel; o cupom sai na impressora; o "Caixa" abre normal; em Impressora, a térmica certa está escolhida.
6. **Desinstale o programa antigo**: Configurações do Windows › Aplicativos › Aplicativos instalados › **Cabana Boemia PDV** › Desinstalar (ou Painel de Controle › Programas). Não abra o antigo antes de desinstalar: ele usaria o mesmo login já girado pelo novo, e a API, por segurança, encerraria as sessões desse usuário (aí é só entrar de novo no PDV novo).
7. A pasta de dados antiga (`%APPDATA%\Cabana Boemia PDV`) fica no computador; pode ser apagada depois que o PDV novo estiver funcionando.

Build de produção local (o mesmo que o Railway roda):

```bash
npm run build            # site + retaguarda → api/public/{site,admin} + prisma generate
NODE_ENV=production npm start   # prisma migrate deploy && node scripts/semear-catalogo-imagens.js && node scripts/semear-lojas-novas.js && node src/server.js
```

## Deploy no Railway

### Como o Railway monta o serviço

O Railway usa o **Railpack**, que reconhece os workspaces pelo `package.json` da raiz:

- **Node:** `engines.node = "24.x"`.
- **Instalação:** só `api`, `site`, `retaguarda`, `shared` e `garcom`, pela variável `RAILPACK_NODE_NPM_INSTALL` (tabela abaixo). Sem ela o Railpack roda `npm install` na raiz e instala também o `app` (Expo/React Native) e o `pdv` (Electron), que o servidor não usa. No seu computador nada muda: `npm install` continua instalando todos.
- **Build:** `npm run build` (raiz).
- **Start:** `npm start` (raiz) → `prisma migrate deploy && node scripts/semear-catalogo-imagens.js && node scripts/semear-lojas-novas.js && node src/server.js` no workspace `api`. As migrations rodam a cada deploy; o **seed do cardápio não roda sozinho**. O **banco de imagens** da plataforma (`api/prisma/catalogo-imagens/catalogo.json`: fotos e descrições dos produtos de marca) é cadastrado/atualizado a cada deploy, antes das lojas novas; um erro ali vai ao log com `*** [catalogo-imagens] ERRO ... ***` e a API sobe assim mesmo. As **lojas novas** de `api/prisma/lojas-novas/*.json` são cadastradas no deploy se o slug ainda não existe (loja já existente não é tocada); um erro ali é registrado no log com `*** [lojas-novas] ERRO ... ***`, nada é gravado e a API sobe assim mesmo.
- **Root Directory do serviço: vazio** (raiz do repositório). Apontar para `api/` quebra os workspaces.

### Variáveis de ambiente do serviço `api`

| Variável | Valor |
|---|---|
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (referência ao serviço do banco; o nome antes do ponto é o nome do serviço) |
| `JWT_SECRET`, `JWT_REFRESH_SECRET`, `JWT_CLIENTE_SECRET` | 48 bytes aleatórios cada, **diferentes entre si** e dos de dev. Gerar: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`. Sem eles (ou com menos de 32 caracteres) a API não inicia. |
| `GOOGLE_CLIENT_ID` | ID do cliente OAuth "Site Cabana Boemia" (`456901563669-…apps.googleusercontent.com`, valor público). Vazio = login do site responde 503. |
| `CORS_ORIGINS` | origens extras do navegador (com `https://`, sem barra no fim, separadas por vírgula sem espaço). As dos hosts do Taaki entram sozinhas (`TAAKI_HOSTS`). |
| `TAAKI_HOSTS`, `TAAKI_APP_URL`, `TAAKI_APP_URL_IOS` | opcionais; vazias = `taakidelivery.com.br,www.taakidelivery.com.br,api.taakidelivery.com.br`, Google Play e o mesmo no iPhone. As origens `https://` dos hosts do Taaki entram no CORS sozinhas. |
| `GOOGLE_MAPS_SERVER_KEY`, `GOOGLE_MAPS_WEB_KEY` | chaves do Google Maps do servidor (Geocoding + Routes) e da retaguarda (Maps JavaScript). Vazias = sem busca no mapa e distância estimada. Opcionais: `MAPAS_LIMITE_GEOCODING_DIA` (300), `MAPAS_LIMITE_ROTAS_DIA` (500), `MAPAS_CENTRO`, `TAXA_KM_BASE_CENTAVOS` (100), `TAXA_KM_POR_KM_CENTAVOS` (90). Passo a passo em `app/CONFIGURACAO_MAPAS.md`. |
| `EXPO_ACCESS_TOKEN` | opcional; o "access token" do expo.dev para enviar o push do chamado dos entregadores (obrigatório só com "Enhanced Security for Push Notifications" ligado no projeto). Passo a passo em `app/CONFIGURACAO_PUSH.md`. |
| `NODE_ENV` | `production` |
| `BCRYPT_CUSTO` | `12` |
| `RAILPACK_NODE_NPM_INSTALL` | `npm ci --workspace=api --workspace=site --workspace=retaguarda --workspace=shared --workspace=garcom` (o `garcom` entrou com o app do garçom; variável de build do Railpack: troca só o comando de instalação; direto, não via `npm run`) |
| `ELECTRON_SKIP_BINARY_DOWNLOAD` | `1` (segurança, caso a instalação volte a incluir o PDV: não baixa o Electron no servidor) |

`PORT` **não** é definida: o Railway injeta. `VITE_API_URL` também não: o site e a retaguarda chamam `/api` no mesmo domínio. O dono tem todas prontas em `api/.env.railway` (não versionado) para colar no Raw Editor.

O CORS só importa para o navegador (site e retaguarda, no próprio domínio). O PDV chama a API pelo processo principal do Electron, sem `Origin`, e passa sempre.

### Criar o banco

1. No projeto do Railway: **+ New → Database → PostgreSQL**. Deixe o nome do serviço `Postgres` (é o nome usado em `${{Postgres.DATABASE_URL}}`).
2. As tabelas são criadas no primeiro deploy da `api` (`prisma migrate deploy` no start).

### Seed do cardápio e primeiro dono (uma vez, à mão)

Com a [Railway CLI](https://docs.railway.com/guides/cli) instalada e logada:

```bash
railway link          # escolha o projeto e o serviço api
railway ssh           # abre um shell dentro do container da api
npm run seed -w api
npm run criar-dono -w api -- --nome "Nome do Dono" --email dono@exemplo.com --senha "senha-forte"
exit
```

O seed é idempotente (só cria o que falta e nunca sobrescreve o que o dono editou). Pode rodar de novo depois de mudar `api/prisma/cardapio-cabana-boemia.json`.

Alternativa sem `ssh`: rodar do seu computador contra o banco do Railway usando a URL **pública** do Postgres (aba *Variables* do serviço Postgres → `DATABASE_PUBLIC_URL`):

```bash
DATABASE_URL="<DATABASE_PUBLIC_URL>" node api/prisma/seed.js
```

### Domínio

- `api.taakidelivery.com.br`: CNAME no **Cloudflare** (só DNS, sem proxy) para o alvo que o Railway mostrou em *Settings → Networking → Custom Domain* do serviço "Taaki Delivery". O Railway emite o certificado `https` sozinho. O plano do Railway aceita 2 domínios customizados (a raiz `taakidelivery.com.br` é o outro; conferir no Railway antes de mexer, ver `CLAUDE.md` › Domínios).
- **Histórico**: `cabana.managerpix.com.br` (CNAME no Registro.br) e o serviço `cabana-boemia` estão **desativados de propósito** (decisão do dono, 2026-12-03). O DNS que ainda aponta para o Railway não precisa de correção.
- Trocar de domínio (ex.: `cabanaboemia.com.br`): Custom Domain no Railway + DNS, verificar o domínio novo no Search Console e pôr no Branding do Google, acrescentar a origem no cliente OAuth e no `CORS_ORIGINS`, e trocar o servidor no PDV (deslogado). Nenhuma mudança de código: o sistema não guarda o domínio.

### Google (login do cliente no site)

Configurado no [Google Cloud Console](https://console.cloud.google.com/), projeto **Cabana Boemia**, em **Google Auth Platform**:

- **Branding** (ainda do tempo do site da Cabana; o domínio está desativado, ver "Domínio"): app "Cabana Boemia", página inicial `https://cabana.managerpix.com.br`, política `https://cabana.managerpix.com.br/privacidade`, termos `https://cabana.managerpix.com.br/termos`, domínio autorizado `managerpix.com.br` (verificado no [Google Search Console](https://search.google.com/search-console) por registro TXT). **Sem logo:** logo exige verificação de marca pelo Google (dias); só colocar se for pedir essa verificação.
- **Público-alvo:** Externo, **Em produção** (qualquer conta Google entra). Escopos só básicos (`openid`, `email`, `profile`): não precisa de verificação de escopos.
- **Cliente "Site Cabana Boemia"** (Aplicativo da Web):
  - Origens JavaScript autorizadas: `https://cabana.managerpix.com.br`, `https://cabana-boemia-production.up.railway.app`, `http://localhost`, `http://localhost:5173`.
  - URIs de redirecionamento: **nenhuma** (o site usa o Google Identity Services com popup e ID token).
  - **Client secret não é usado** e foi excluído do console. Só o ID do cliente (público) vai para `GOOGLE_CLIENT_ID` no Railway (e no `api/.env` para testar o login em dev).

As páginas `/privacidade` e `/termos` são do próprio site (`site/src/componentes/PaginaLegal.jsx`); se mudar o que o site coleta, atualize o texto. Mudanças de origem no Google podem levar alguns minutos para valer.

### Segurança das páginas (CSP)

A API manda uma Content-Security-Policy própria para o site e para a retaguarda (`api/src/lib/estaticos.js`). O site libera só o Google Identity Services (`accounts.google.com/gsi/client` para script, `/gsi/` para iframe e conexões, `/gsi/style` e estilos inline, que o botão do Google usa); a retaguarda libera só as origens do Google Maps JavaScript (o pino da loja no Perfil da loja e em Lojas: scripts de `*.googleapis.com`, `*.gstatic.com`, `*.google.com`, `*.ggpht.com` e `*.googleusercontent.com`, estilos inline e `fonts.googleapis.com`, `worker-src blob:`; sem `unsafe-eval` nem script inline). Quem adicionar um recurso externo (fonte, imagem, analytics) precisa acrescentá-lo ali.
