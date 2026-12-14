# Taaki Delivery: preparação do ambiente para a fase de ataques

Data: 14/12/2026. Branch `seguranca/ambiente-local` (criada a partir da `main` em `ef47117`), quatro commits, sem push e sem merge. Nenhuma requisição foi feita a taakidelivery.com.br, api.taakidelivery.com.br, Mercado Pago, Comtele ou Expo; a única chamada ao Railway foi o `railway whoami` pedido na tarefa (que nem conectou) e o `railway logout`. Nenhum valor de segredo aparece aqui.

Ordem seguida: primeiro o corte do acesso à produção, depois o ambiente local, depois as ferramentas e por último as permissões.

## Etapa 1: corte do acesso à produção

### Arquivos de ambiente encontrados

- `api/.env`: o ambiente de desenvolvimento. `DATABASE_URL` e `DATABASE_URL_TEST` em localhost; sem URL de produção. Não foi para a pasta de produção; foi renomeado para `api/.env.dev-anterior` (ignorado pelo git) para dar lugar ao `api/.env` da auditoria. Contém o ID público do cliente OAuth do Google e um número de teste do login por celular.
- `api/.env.example`, `app/.env.example`, `site/.env.example`: modelos versionados, sem valores reais.
- `api/.env.railway`: **produção** (todas as variáveis do Railway, com `DATABASE_URL` apontando para a referência do Postgres do Railway e URLs de `cabana.managerpix.com.br` e do domínio `.up.railway.app`). Movido.
- `app/.env.local`: **produção** (aponta o app para `api.taakidelivery.com.br`; não tem segredo, mas faria um app local falar com a produção). Movido.

Os dois foram movidos para `C:\taaki-segredos-producao\` mantendo a estrutura (`api\.env.railway` e `app\.env.local`), fora do repositório e fora do OneDrive. Conferido que saíram do projeto. A pasta teve a herança de permissões cortada: só o seu usuário do Windows e o SYSTEM têm acesso (o padrão de uma pasta na raiz do C: deixa outros usuários locais lerem).

Efeito colateral esperado: `api/test/env-railway.test.js` passa a ser pulado (ele só roda quando o arquivo existe).

### Railway CLI

- `railway whoami` falhou antes de responder (erro de TLS ao falar com o Railway), mas o arquivo local do CLI (`%USERPROFILE%\.railway\config.json`) tinha token de acesso e de renovação salvos.
- `railway logout` respondeu "Logged out successfully" e os dois tokens sumiram do arquivo (conferido). Ficaram só os ids dos 4 projetos vinculados, que não são credencial.
- Não dá para garantir que a sessão foi revogada no servidor do Railway (a conexão estava falhando). Ver "Precisa de você".

### URLs de produção escritas no código (não alterado; os scripts de ataque nunca devem usar esses caminhos)

Clientes e configuração:
- `app/eas.json:10`: `EXPO_PUBLIC_API_URL` = `https://api.taakidelivery.com.br` nos perfis do EAS.
- `app/src/lib/api.js:9`: `SERVIDOR_PADRAO` = `https://api.taakidelivery.com.br` (padrão do app quando a variável não vem).
- `app/.env.example:1`: comentário com o padrão.
- `pdv/src/main/index.js:28`: `SERVIDOR_PRODUCAO` = `https://api.taakidelivery.com.br` (sugestão na primeira tela do PDV).
- `pdv/src/renderer/src/telas/TelaConfiguracao.jsx:35`: placeholder com o mesmo endereço.
- `pdv/src/main/config.js:26`: mensagem de erro com o exemplo `https://cabana-boemia.up.railway.app`.
- `garcom/src/lib/api.js:3` e `garcom/vite.config.js:4`: só comentários (o app do garçom usa o host em que está aberto).
- `shared/src/cupom.js:34`: `MARCA` impressa no cupom (texto, não é chamada).

API (destinos de saída e hosts):
- `api/src/lib/dominios.js:13`: `HOSTS_TAAKI_PADRAO` (taakidelivery.com.br, www e api), usado quando `TAAKI_HOSTS` está vazio.
- `api/src/lib/estadoOauth.js:14` e `:16`: origem da retaguarda e retorno padrão do OAuth do Mercado Pago (`https://taakidelivery.com.br`, `/parceiro`).
- `api/src/lib/paginaPublica.js:44`: `ORIGEM_TAAKI_PADRAO`.
- `api/src/lib/mercadoPago.js:23` e `:24`: `https://auth.mercadopago.com.br/authorization` e `https://api.mercadopago.com`.
- `api/src/lib/comtele.js:25`: `https://api.comtele.com.br/messages/sms/send`.
- `api/src/lib/push.js:9`: `https://exp.host/--/api/v2/push/send`.
- Comentários: `api/src/app.js:159`, `api/src/routes/taaki.routes.js:85`, `api/src/services/loja.service.js:3`.

Testes e auditoria com esses domínios (usados como cabeçalho `Host` ou com o Mercado Pago falso; não chamam a rede): `api/auditoria/apoio.js`, `api/test/aceite-manual.test.js`, `cupom-lancamento.test.js`, `dominios.test.js`, `garcom-estatico.test.js`, `livro-razao.test.js`, `mercado-pago.test.js`, `pagamento-cartao.test.js`, `pagamento-estorno.test.js`, `pagamento-pix.test.js`, `app/test/anuncios-plataforma.test.js`, `api.test.js`, `tela-cheia.test.js`, `pdv/test/main.test.js`, `migracao.test.js`, `shared/test/cupom.test.js.snapshot`, `site/test/pwa.test.js`. Atenção: `api/auditoria/apoio.js` usa `https://api.taakidelivery.com.br/...` como `MP_REDIRECT_URI` simulado; um script de ataque que reaproveite `ENV_PRODUCAO_SIMULADA` herda esse valor (é só texto, mas convém trocar pelo local).

### Outras credenciais de produção alcançáveis na máquina

- **Sessões do PDV**: `%APPDATA%\PDV do Abatiá\` tem `config.json` apontando para `api.taakidelivery.com.br`, `sessao.bin` (refresh token de produção cifrado com DPAPI) e `Local State` (a chave). Qualquer processo rodando como o seu usuário do Windows decifra e usa essa sessão. `%APPDATA%\Cabana Boemia PDV\` tem o mesmo, apontando para `cabana.managerpix.com.br` (domínio desativado; a sessão deve estar morta, mas é do mesmo banco). Não mexi: é a instalação real do PDV.
- **EAS/Expo**: `%USERPROFILE%\.expo\state.json` tem sessão logada do Expo (dá acesso ao projeto no EAS, às variáveis de ambiente do EAS como `GOOGLE_SERVICES_JSON` e às credenciais de build e push).
- **GitHub**: o git usa o Git Credential Manager (`credential.helper = manager`), com acesso de push ao repositório. O `gh` não está instalado.
- **OneDrive**: o `api/.env.railway` ficou meses dentro da pasta sincronizada. Mover não apaga as cópias da nuvem: a lixeira e o histórico de versões do OneDrive ainda o guardam.
- **Logcat do aparelho**: `testes-aparelho/aceite-manual/logcat-m55.txt` contém uma chave de API do Google (padrão `AIza…`), provavelmente a chave do Firebase que vai dentro do app (pública por natureza, mas precisa de restrição por pacote). A pasta não estava no git; foi acrescentada ao `.gitignore` para não entrar por engano.
- Não encontrados: `~/.npmrc` com token, gcloud, firebase-tools, `.p8`, `.pem`, keystore, `google-services.json` ou `credentials*.json` no projeto.

## Etapa 2: ambiente local isolado

- **Docker não está instalado** (nem WSL). O Docker Desktop exige administrador: ver "Precisa de você".
- Para não parar as tarefas 9 a 12, usei o **PostgreSQL 18 nativo que já roda nesta máquina** (localhost:5432), com um usuário próprio `taaki_seguranca` (sem superusuário, com `CREATEDB` para os testes poderem recriar o banco) e dois bancos novos, `taaki_seguranca` e `taaki_seguranca_test`, separados do banco de desenvolvimento `restaurante`. O usuário foi criado com a credencial local de administrador que já estava no `api/.env` de dev, sem exibi-la. Quando o Docker existir, a troca é um comando (ver "Como subir e derrubar").
- `docker-compose.seguranca.yml` (raiz, versionado): Postgres 18 só em `127.0.0.1:5433`, banco e usuário `taaki_seguranca`. **A senha não está no arquivo**: vem do `.env.seguranca` (raiz, ignorado pelo git pela regra `.env.*`).
- `scripts/seguranca/gerar-env-local.mjs` (versionado): gera o `.env.seguranca` e o `api/.env` com valores só locais, sem imprimir nada, e nunca sobrescreve um `api/.env` existente (sem `--forcar` para; com `--forcar` renomeia o antigo para `api/.env.backup-<data>`). O `api/.env` gerado tem:
  - `DATABASE_URL` e `DATABASE_URL_TEST` em localhost; `NODE_ENV=development`; `RAILWAY_ENVIRONMENT_NAME` vazia.
  - Segredos JWT, `SMS_CODIGO_SECRET`, `TOKEN_ENCRYPTION_KEY`, `MP_STATE_SECRET`, `MP_WEBHOOK_SECRET`, `CAMPANHA_TELEFONE_SECRET` gerados na hora, aleatórios.
  - Telefone: `PHONE_VERIFIER=test` (o modo do código em que nenhum SMS é enviado), três números inventados com código fixo em `PHONE_TEST_NUMBERS`, `PHONE_REVISOR` vazio. `COMTELE_API_KEY` e `COMTELE_ROTA` vazias: a Comtele não foi configurada.
  - Mercado Pago: `PAGAMENTO_ONLINE_ATIVO=sim` com `MP_CLIENT_ID`/`MP_CLIENT_SECRET` falsos, `MP_REDIRECT_URI` em localhost e o `MP_WEBHOOK_SECRET` local (para assinar webhooks forjados com `assinarWebhook` de `api/auditoria/apoio.js`).
  - `TAAKI_HOSTS=localhost,127.0.0.1`, `CORS_ORIGINS` só com localhost 5173/5174/5175; Google, Apple, Maps e Expo vazios.
  - Conferido com `git check-ignore`: `api/.env`, `api/.env.dev-anterior` e `.env.seguranca` estão ignorados.
- Migrations: `prisma migrate deploy` aplicou todas no `taaki_seguranca` (com `CHECKPOINT_DISABLE=1`, para o Prisma não consultar o servidor de atualizações dele).
- `scripts/seguranca/seed-falso.mjs` (versionado): passa pela trava, sobe a API em processo numa porta aleatória de 127.0.0.1 com o **Mercado Pago e o Expo falsos** da auditoria e cria tudo pelos services e rotas reais:
  - ADMIN `admin@seguranca.invalid`.
  - Lojas `seg-plataforma` (entregadores do Taaki, Pix/cartão online com conta Mercado Pago falsa, aceite automático), `seg-propria` (motoboy próprio, salão pelo celular ligado) e `seg-manual` (aceite manual). Cada uma com cardápio (lanches com insumo, bebidas e cervejas marcadas como +18), área de entrega, caixa aberto, dono, atendente e garçom (`dono@<slug>.invalid` etc.).
  - 2 entregadores online, tabela de bairros do Taaki, 3 clientes com telefone verificado (os números do modo test) e endereço, cupom de lançamento ligado (7% até R$ 3,00, exige telefone verificado; entrou nas 3 primeiras compras), 3 anúncios no ar (WhatsApp, loja, só imagem; anunciante com o CPF de teste 111.444.777-35).
  - 13 pedidos: finalizado em dinheiro com o ciclo inteiro do entregador, Pix aprovado por webhook e aceito, cartão de crédito aprovado, Pix desistido (EXPIRADO), retirada cancelada pela loja, chamado esperando entregador, pedido do app em preparo e saindo para entrega, pedido do PDV no débito finalizado, comanda do salão aberta pelo garçom, recusado por produto em falta, aceito e um esperando o aceite. Por status: CONFIRMADO 4, FINALIZADO 2, CANCELADO 2, EXPIRADO 1, AGUARDANDO_ACEITE 1, EM_PREPARO 1, SAIU_ENTREGA 1, ABERTO 1.
  - As senhas locais estão no cabeçalho do script (são deste ambiente só). Rodar de novo recusa; `--resetar` apaga só o banco local e semeia de novo (testado).
  - Conexão Mercado Pago falsa sem refresh e sem validade, para a renovação diária da API nunca tentar o Mercado Pago real.
- `scripts/seguranca/trava-local.mjs` (versionado), a trava que todo script de ataque importa primeiro (ou `node --import`):
  - aborta com código 1 se `DATABASE_URL`, `DATABASE_URL_TEST` ou a URL base `TAAKI_SEG_BASE_URL` (padrão `http://localhost:3000`) não forem localhost/127.0.0.1/::1, ou se citarem um domínio de produção;
  - bloqueia, no processo, toda conexão para fora da máquina (`net`, `tls` e `fetch`), registrando no log "[trava-local] conexão bloqueada".
  - Testada: caso normal ok; banco remoto, base com o domínio de produção e base por IP externo abortam; `fetch`, `net` e `tls` para destinos reservados (`example.invalid`, `192.0.2.1`) bloqueados; localhost liberado.
- Teste de fumaça (`scripts/seguranca/fumaca.mjs`, versionado) com a API subida com a trava pré-carregada: saúde ok; código pedido pelo celular no modo test (200), código errado recusado (401), login com o código certo (Cliente Falso Um); cliente lista os próprios pedidos (3); login do dono (DONO) e lista dos pedidos da loja (5); login do ADMIN; entregador vê o chamado (1). No log da API: nenhuma linha de SMS, Mercado Pago, push ou mapas, e **nenhum bloqueio da trava** (ou seja, nenhuma tentativa de saída). A API foi encerrada depois, pelo PID dela.

## Etapa 3: ferramentas

- Plugins da Trail of Bits: os nove já estavam instalados e ativos (escopo do usuário): audit-context-building 2.0.2, fp-check 1.0.5, insecure-defaults 2.0.3, patching-bugs 0.5.1, post-patch-validation 0.2.2, sharp-edges 1.1.3, static-analysis 1.5.1, supply-chain-risk-auditor 2.0.4, variant-analysis 2.0.4. Nada a instalar.
- Semgrep 1.189.0: instalado com pipx no perfil do usuário (`python -m pip install --user pipx` e `pipx install semgrep`; Python 3.14), em `%USERPROFILE%\.local\bin`, já no PATH. O motor rodou no Windows com uma regra local (sem baixar regras, `--metrics=off`). As regras do registro (`--config auto`, `p/...`) são baixadas de semgrep.dev na hora do uso. WSL não está instalado; se o Semgrep nativo der problema com alguma regra, a alternativa é o WSL (exige administrador).
- CodeQL 2.27.6: pacote oficial `codeql-bundle-win64.tar.gz` (CLI e consultas padrão) do release `codeql-bundle-v2.27.6` de `github/codeql-action`, checksum SHA-256 conferido com o publicado, extraído em `C:\Users\sampa\ferramentas\codeql` (o arquivo baixado foi apagado depois). Acrescentado ao PATH do seu usuário (vale em terminais novos). Extrator de JavaScript presente.

## Etapa 4: permissões

### Projeto (`.claude/settings.json`, versionado)

- `defaultMode: "default"` e `disableBypassPermissionsMode: "disable"`.
- deny:
  - CLI do Railway (`railway`, `npx railway`, `npx @railway/cli`) e `git push`, em Bash e PowerShell;
  - qualquer comando Bash ou PowerShell cujo texto cite `taakidelivery.com.br`, `railway.app`, `railway.com`, `railway.internal`, `rlwy.net`, `mercadopago.com`, `comtele` ou `exp.host` (cobre curl, wget, node, npx com a URL na linha de comando);
  - WebFetch dos domínios do Taaki, do `.up.railway.app`, do Railway, do Mercado Pago, da Comtele e do Expo;
  - `Read` e `Edit` em `//c/taaki-segredos-producao/**` e qualquer comando que cite essa pasta.
- allow (para a fase local): `npm test`, `node --test`, `docker compose -f docker-compose.seguranca.yml …`, alguns comandos do prisma (`migrate deploy|status`, `generate`, `studio` e `CHECKPOINT_DISABLE=1 npx prisma …`), `semgrep`, `codeql` e `node scripts/seguranca/*` (inclusive `node --import …trava-local.mjs`). Leitura de arquivos do projeto não precisa de regra: já é liberada no diretório de trabalho.

O que a documentação diz e os limites reais (sem fingir que está travado):
- `disableBypassPermissionsMode` vale em **qualquer** arquivo de configuração, inclusive o do projeto, e tem precedência sobre `--dangerously-skip-permissions`. Mas o arquivo do projeto pode ser editado (por você, ou por uma sessão que ainda esteja em bypass). A trava que nenhuma configuração de usuário ou projeto desfaz é a **gerenciada**: `C:\Program Files\ClaudeCode\managed-settings.json`, que exige administrador (ver "Precisa de você").
- Regras de Bash casam com o **texto** do comando. Não pegam o mesmo programa chamado por outro caminho (`sh -c '…'`, caminho completo do executável), a URL montada numa variável, nem uma URL escrita dentro de um script. Por isso a trava local existe: ela bloqueia a rede dentro do processo Node, independente do texto do comando. Para bloqueio de rede no sistema, a documentação indica o sandbox do Claude Code.
- `Bash(*comtele*)` e `Bash(*railway.com*)` também bloqueiam um `grep comtele` no shell; para procurar no código, a ferramenta Grep continua funcionando.
- O allow do prisma com `CHECKPOINT_DISABLE=1 npx prisma …` aceita `--url`; um banco remoto por IP não seria barrado pela regra (os domínios de produção são). O `api/.env` só aponta para localhost.

### VS Code

Backup criado em `%APPDATA%\Code\User\settings.json.backup-2026-12-14-antes-seguranca`. No `%APPDATA%\Code\User\settings.json` mudaram duas chaves:
- `claudeCode.allowDangerouslySkipPermissions`: de `true` para `false`;
- `claudeCode.initialPermissionMode`: de `"bypassPermissions"` para `"default"`.
Não há `.vscode/` no projeto nem perfis do VS Code com essas chaves. O `~/.claude/settings.json` não tem `defaultMode` nem `skipDangerousModePermissionPrompt`.

### Commits (branch `seguranca/ambiente-local`, sem push)

- `83f57d1` ambiente local (compose, gerador do `api/.env`, fumaça, `.gitignore`).
- `8e94d66` seed falso.
- `07d5707` trava local.
- `4ecfc6d` permissões do projeto.
- Este relatório num commit de documentação.

Nenhum `.env` foi commitado (conferido no `git status` e com busca por padrões de chave nos arquivos novos).

## Como subir e derrubar o ambiente local

Hoje (Postgres nativo, porta 5432; o banco já existe e está semeado):
- Subir a API: `cd api` e `CHECKPOINT_DISABLE=1 node --env-file-if-exists=.env --import ../scripts/seguranca/trava-local.mjs src/server.js` (ou o mesmo com `npm`/PowerShell trocando a sintaxe da variável). Fica em `http://localhost:3000`.
- Derrubar a API: Ctrl+C no terminal dela.
- Conferir: `node scripts/seguranca/trava-local.mjs` (ambiente) e `node scripts/seguranca/fumaca.mjs` (com a API no ar).
- Semear do zero: `node scripts/seguranca/seed-falso.mjs --resetar`.
- O Postgres nativo é um serviço do Windows (não precisa subir).

Depois de instalar o Docker (porta 5433):
- `node scripts/seguranca/gerar-env-local.mjs --porta 5433 --forcar` (guarda o `api/.env` atual como backup e reaproveita a senha do `.env.seguranca`).
- `docker compose -f docker-compose.seguranca.yml --env-file .env.seguranca up -d`
- `cd api` e `CHECKPOINT_DISABLE=1 npx prisma migrate deploy`; depois, na raiz, `node scripts/seguranca/seed-falso.mjs`.
- Derrubar: `docker compose -f docker-compose.seguranca.yml --env-file .env.seguranca down` (com `-v` apaga os dados).
- O Postgres do compose só cria o `taaki_seguranca`. Crie o banco de testes uma vez com `docker compose -f docker-compose.seguranca.yml --env-file .env.seguranca exec banco createdb -U taaki_seguranca taaki_seguranca_test`.

Voltar ao desenvolvimento normal depois da auditoria: renomeie `api/.env` para `api/.env.seguranca-auditoria` e `api/.env.dev-anterior` de volta para `api/.env`.

Observação: com o `api/.env` da auditoria, o `npm test` usa o `taaki_seguranca_test` (recriado a cada arquivo de teste), não o `restaurante_test` de antes.

## Precisa de você

- **Instalar o Docker Desktop** (exige administrador). Sem ele o ambiente usa o Postgres nativo; o compose está pronto para quando houver Docker.
- **Configuração gerenciada para travar o bypass de verdade** (exige administrador): criar `C:\Program Files\ClaudeCode\managed-settings.json` com `{"permissions": {"disableBypassPermissionsMode": "disable"}}` (e, se quiser, os mesmos deny do projeto). Até lá, a trava do bypass é só a do projeto e a do VS Code, que podem ser editadas.
- **Railway**: entrar no painel (Account Settings › Tokens/Sessions) e revogar as sessões do CLI, porque o logout não conseguiu confirmar a revogação no servidor (a conexão estava falhando).
- **OneDrive**: esvaziar a lixeira do OneDrive (web e local) e ver o histórico de versões, porque cópias do `api/.env.railway` continuam na nuvem. Como o arquivo esteve sincronizado, vale considerar a rotação dos segredos de produção (JWT, `TOKEN_ENCRYPTION_KEY`, `MP_*`, `SMS_CODIGO_SECRET`, `COMTELE_API_KEY`, `CAMPANHA_TELEFONE_SECRET`); rotacionar os JWT derruba as sessões de todos.
- **Sessão do PDV desta máquina**: a pasta `%APPDATA%\PDV do Abatiá` tem uma sessão de produção que qualquer programa do seu usuário pode usar. Se este computador não é o do balcão, faça "Sair" no PDV (revoga o refresh). Avalie apagar `%APPDATA%\Cabana Boemia PDV` (sessão antiga).
- **Expo/EAS**: se a fase de ataques não precisar de build, `npx eas-cli logout` tira a sessão do Expo desta máquina.
- **Chave `AIza…` no logcat**: confirmar no Google Cloud que essa chave tem restrição por pacote e SHA-1 (ou trocá-la).
- **Credenciais de teste do Mercado Pago** (opcional): só se quiser testar com o sandbox real em vez do falso; hoje tudo usa o Mercado Pago falso.
- **Autorizar os ataques de carga** (DoS do Socket.IO, cota de SMS), só no ambiente local, como proposto no mapeamento.

Feche este chat do Claude Code e abra um novo (ou recarregue a janela do VS Code) para as novas permissões valerem. A próxima sessão deve abrir sem bypass.
