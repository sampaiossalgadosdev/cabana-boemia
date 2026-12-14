# Taaki Delivery: verificação e ataques (Fase 1)

Data: 14/12/2026. Branch `seguranca/correcoes`, criada de `seguranca/ambiente-local` (`391a4a6`). Commits só de scripts, testes e resultados (`3e9eae5` a `144ed0f`), sem push e sem merge. Nenhum código de produção foi alterado. Todos os ataques rodaram só no ambiente local: cada script importa a trava (`scripts/seguranca/trava-local.mjs`), que aborta se o banco ou a URL não forem locais e bloqueia qualquer conexão para fora da máquina. Nenhuma requisição foi feita a taakidelivery.com.br, Railway, Mercado Pago, Comtele, Expo, Google ou Apple. As únicas saídas de rede foram downloads de ferramentas e regras (registro do Semgrep, npm audit, leitura de três avisos de segurança no GitHub, `uv` pelo pip, e os metadados públicos do npm/OSV/Scorecard que o coletor da cadeia de suprimentos consulta). Nenhum valor de segredo aparece aqui.

## Fase 0: conferência

- Ambiente: Postgres nativo em localhost (bancos `taaki_seguranca` e `taaki_seguranca_test`), `api/.env` só local, seed falso (3 lojas, 13 pedidos, ADMIN, donos, atendentes, garçons, 2 entregadores, 3 clientes). A trava passa, a API sobe e o teste de fumaça deu 9/9.
- Ferramentas: Semgrep 1.189, CodeQL 2.27.6 (pelo caminho completo), plugins da Trail of Bits instalados. A skill `insecure-defaults:audit` **não rodou**: ela exige a ferramenta `Workflow`, que não existe nesta sessão (não é resultado limpo; o ângulo foi coberto à mão e pela `sharp-edges`). A `sharp-edges` rodou pelo agente dedicado. A `supply-chain-risk-auditor` rodou sem `gh` autenticado (critérios de repositório ficaram "não avaliáveis") e sem o lockfile no workspace `api` (avaliou as versões mais recentes e não as transitivas; o `npm audit` cobre as transitivas pelo lockfile).
- Suíte de base (com o `api/.env` da auditoria): API 929/934, PDV 241/241, retaguarda 121/121, site 63/63, shared 275/275, app 284/284, garçom 38/38, nenhum pulado. As 5 falhas da API vêm do ambiente, não do código: `TAAKI_HOSTS=localhost,127.0.0.1` faz o localhost virar host do Taaki (4 testes de `estaticos.test.js` esperam o site da Cabana em `/`) e `CONTATO_TITULAR_EMAIL` está preenchido (`dominios.test.js` espera vazio).

## O que foi feito

- Análise estática: Semgrep (`p/javascript`, `p/typescript`, `p/nodejs`, `p/nodejsscan`, `p/jwt`, `p/secrets`, `p/owasp-top-ten`, `p/react`, `p/xss`; o pacote `p/express` não existe no registro) em 634 arquivos de api, pdv, retaguarda, garcom, app e shared: 25 resultados, todos falsos positivos depois de ler o código (ReDoS em regex ancoradas e lineares, redirecionamentos com destino do ambiente ou do `state` assinado, AES-GCM com a tag conferida antes, respostas de imagem com `nosniff`). CodeQL `javascript-security-extended` em 381 arquivos: 6 resultados, todos falsos positivos (os uploads conferem `Buffer.isBuffer`, o filtro dinâmico do Agora passa por `z.enum`, o "ReDoS polinomial" de `soHost` mede 0,05 ms com 16 mil caracteres).
- `npm audit`: 26 avisos. No runtime da API só `engine.io` 6.6.11 e `ws` 8.21.3 (via `socket.io` 4.8.4). `node-forge` não está no runtime da API (vem do CLI do Expo); `tar`, `cross-spawn`, `vite`, `esbuild`, `terser` e a cadeia do `electron-builder` são só de build/dev.
- Ataques dinâmicos: 14 scripts em `scripts/seguranca/ataques/`, mais o executor `rodar-todos.mjs`. A bateria inteira roda em uns 5 minutos e grava cada resultado em `docs/seguranca/resultados/`. A matriz de autorização testou 275 rotas de `/api` com 10 identidades e 6 variantes de `X-Loja` (3.055 chamadas, com corpos válidos para que a checagem de dono não seja mascarada pela validação).
- Itens que passaram sem achado (para não serem refeitos): nenhuma identidade sem permissão passou em nenhuma rota e nenhum id de outra loja ou de outro cliente foi aceito fora do achado A1 (2.546 casos corretos, com 401, 403 ou 404); tokens forjados (alg none, HS384, assinatura adulterada, aud trocado, vencido) recusados; corte de sessões, reuso de refresh e corrida de refresh corretos; salas e eventos do Socket.IO corretos; o banco segura as 5 tentativas do código SMS mesmo sem os limites de memória; preço, quantidades, ids de outra loja (no caminho e no corpo), pizza, opção, maioridade, origem, loja fechada, área, insumo pendente, cupom em corrida e estorno disparado 3 vezes corretos; aceite duplo, cancelamento x aceite, passos fora de ordem e aceite x prazo coerentes; webhook sem/errada/vencida/de outro `data.id` recusado; nenhuma poluição de protótipo em 148 rotas e na query; nenhum XSS refletido nas páginas da API; CSP das SPAs sem `unsafe-inline`; nenhum comando ESC/POS chegou à impressora TCP falsa; CORS só reflete as origens da lista; corpos de erro sem stack nem SQL; a API não escreveu tokens, senhas, telefones nem endereços nos logs durante toda a bateria.

## Achados (do mais grave para o menos grave)

A verificação formal de falso positivo (fp-check: fases 1 a 5, as 13 perguntas, os 6 gates e o veredito) dos seis achados principais está em `docs/seguranca/resultados/fp-check.md`, com as provas positivas e negativas em `scripts/seguranca/ataques/15-fp-check-provas.mjs`. O mesmo arquivo traz o fp-check completo dos outros 13 achados (M5, M6, B1 a B11, com o B7 separado em dois). Resultado geral: 7 TRUE POSITIVES (C1, A1, M1, M2, M3, B2 e o B7 da imagem de anúncio) e 13 FALSE POSITIVES como vulnerabilidade (M4, M5, M6, B1, B3, B4, B5, B6, o B7 do EXIF, B8, B9, B10, B11). Os falsos positivos continuam no plano como endurecimento ou configuração, porque são baratos e alguns ficam graves combinados com outro problema (o B5, por exemplo).

### C1. Qualquer pessoa, sem login, derruba a API com uma requisição (Socket.IO)

- Gravidade: crítica. Antes do lançamento.
- Como explorar: abrir uma conexão TCP, mandar `GET / HTTP/1.1` com `Connection: Upgrade` e `Upgrade: websocket` e resetar a conexão 10 ms depois. O `engine.io` 6.6.11 não trata o erro e o processo inteiro cai (API, retaguarda, garçom, site e tempo real dos PDVs, porque é um processo só). Repetido, mantém tudo fora do ar. Mais dois DoS do mesmo pacote e do `ws`: corpo de polling em milhares de pedaços (memória) e pings sem ler os pongs (falta de memória).
- Prova: `03-socketio.mjs`, contra uma API filha local com 256 MB: GHSA-v775-f652-7rv6 "PROCESSO MORREU (código 1): Unhandled 'error' event"; GHSA-c8pq-854x-25q2 8 POSTs chegaram a ~247 MB em 4 s (todos 200, sem o 413 da versão corrigida); GHSA-37g9-w4hg-h9qr 638 mil pings em 15 s mataram o processo por falta de memória. Também: 2.000 conexões anônimas abertas de um IP sem autenticar (o engine.io aceita antes do middleware do token).
- Onde: dependência `engine.io` 6.6.11 e `ws` 8.21.3 (`npm ls`: `@restaurante/api › socket.io@4.8.4 › engine.io@6.6.11 › ws@8.21.3`); o Socket.IO é montado em `api/src/lib/tempoReal.js:34`.
- fp-check: verdadeiro positivo (reproduzido). Em produção há o proxy do Railway na frente: o GHSA-c8pq costuma ser amortecido por proxies (o aviso diz isso); o GHSA-37g9 usa frames de WebSocket que o proxy repassa (provável que funcione); o GHSA-v775 depende de como o proxy fecha a conexão com a API quando o cliente reseta (não confirmado). Como a correção é uma atualização sem troca de major, não vale a pena descobrir em produção.
- Correção: atualizar `engine.io` para 6.6.13 ou mais e `ws` para 8.23.0 ou mais (o `socket.io` 4.8.4 aceita pela faixa; `npm update` no workspace `api` e conferir o lockfile). Opcional: limite de conexões por IP e `transports: ['websocket']` para o PDV/garçom.

### A1. A equipe de qualquer loja lê e altera a base de clientes inteira da plataforma

- Gravidade: alta. Antes do lançamento.
- Como explorar: um atendente de qualquer loja chama `GET /api/equipe/clientes?busca=aa` e recebe nome, e-mail, telefone, observação interna e todos os endereços (com complemento e referência) de clientes de todas as lojas, 10 por busca, sem limite de buscas. `POST /api/equipe/clientes` com um telefone qualquer devolve no 409 o cadastro completo do dono do número (consulta "quem é este celular"). `PUT /api/equipe/clientes/:id` troca nome, telefone e e-mail de clientes que nunca compraram ali; trocar o telefone desfaz a verificação e o cliente perde o login pelo celular. `POST/PUT .../enderecos` grava endereço em qualquer cliente. `POST /api/equipe/pedidos` com o id sequencial de qualquer cliente cria um pedido e devolve o endereço dele.
- Prova: matriz (`01-matriz.txt`, 8 casos ACHADO: atendente e dono da loja A alteraram "Cliente Falso Um", que nunca comprou na loja A, para "Nome trocado pelo ataque" com outro telefone; o dono da loja B gravou endereço no cliente do balcão da loja A); `04-sms.json` (409 com o cadastro completo e a busca devolvendo clientes de outra loja); `13-ids-no-corpo.json` (pedido do PDV para um cliente qualquer só pelo id).
- Onde: `api/src/routes/equipe.routes.js:78-82`; `api/src/services/equipe.service.js:260` (`buscarClientes`), `:275` (`criarCliente`), `:299` (`atualizarCliente`), `:315` e `:322` (endereços); `api/src/repositories/equipe.repository.js:37-58` (o `where` nunca usa a loja). O `lojaId` chega ao service, mas só serve para mostrar a taxa do bairro.
- fp-check: verdadeiro positivo, conferido no código e por três scripts. Variantes procuradas (`variant-analysis`): `Usuario` é conferido por loja no service; `ImagemCatalogo` é global e só leitura por desenho; categorias, turnos, insumos, adicionais, ilhas, lote, estoque, informes, cardápio do dia, comandas e a chave de idempotência recusam ids de outra loja no corpo (`13-ids-no-corpo.json`, 13 de 14 corretos). A única variante é o pedido do PDV por id de cliente (mesma raiz).
- Correção proposta (depende da sua decisão, ver perguntas): a loja só enxerga e edita clientes que já têm pedido nela (relação via `Pedido.lojaId`), a busca por nome só nesses, e um cliente novo para a loja só aparece com o telefone completo digitado (11 dígitos); o 409 do cadastro não devolve dados de quem não é cliente da loja; a edição de nome/telefone/e-mail de conta do app (Google, Apple, celular) fica só com o próprio cliente; a loja edita só a observação interna e os endereços que ela mesma criou.

### M1. Um atacante esgota a cota de SMS e ninguém mais entra pelo celular

- Gravidade: média. Antes do lançamento (mitigação simples).
- Como explorar: pedir códigos para números inventados (válidos no formato). O limite é de 10 códigos por IP por hora e 3 por número, e a cota global é 60 por hora e 300 por dia. Com 6 IPs a hora inteira fica bloqueada; com 2 IPs, a cota do dia cai em 15 horas. Depois disso o login pelo celular, a verificação do telefone e (se "Exigir telefone verificado" for ligado) os pedidos param para todos; o atacante ainda manda SMS para estranhos.
- Prova: `04-sms.json`: 60 SMS com 6 IPs, depois o cliente legítimo recebeu 503 `SMS_INDISPONIVEL` e o alerta `SMS_LIMITE` foi criado.
- Onde: `api/src/middlewares/limitarLogin.js:100` (`criarLimitadoresTelefone`), cota em `api/src/services/verificacaoSms.service.js`.
- fp-check: verdadeiro positivo (disponibilidade). O custo é limitado pela cota (por desenho); o dano é a negação do login.
- Correção: limite por IP menor (ex.: 3 por hora) e por prefixo/DDD; cota de reserva para números que já têm conta verificada (o login de quem já é cliente não depende da cota dos números novos); limites persistidos no banco em vez da memória.

### M2. Senha do ADMIN e dos donos pode ser testada sem bloqueio por conta

- Gravidade: média. Antes do lançamento (o limite); o 2FA pode ficar para depois.
- Como explorar: o limite do login é por IP + e-mail (10 falhas em 15 min) e só na memória. Trocando de IP a cada tentativa, a mesma conta recebe tentativas sem fim; de um IP só, a mesma senha é testada em todos os e-mails (password spraying). O ADMIN controla estornos, dados de clientes e o Pix dos entregadores e não tem segundo fator.
- Prova: `05-login.json`: 30 de 30 senhas erradas avaliadas no ADMIN com um `X-Forwarded-For` por tentativa; 40 de 40 tentativas em 5 contas do mesmo IP sem 429. A diferença de tempo entre e-mail existente e inexistente foi falso positivo (medida intercalada: 499 ms x 488 ms, `05b-tempo-login.json`).
- Onde: `api/src/middlewares/limitarLogin.js:8-30`.
- fp-check: verdadeiro positivo (falta de controle). A explorabilidade depende de senhas fracas; o bcrypt 12 limita a velocidade a algumas tentativas por segundo por núcleo do servidor.
- Correção: limite por conta (todas as origens, com espera progressiva) e por IP (todas as contas), persistidos no banco; aviso ao ADMIN quando uma conta passa de N falhas; 2FA (TOTP) para o ADMIN.

### M3. Um cliente prende o estoque de uma loja com pedidos Pix que nunca paga

- Gravidade: média. Antes do lançamento (o pagamento online está ligado em produção).
- Como explorar: cada pedido Pix nasce aguardando pagamento e já baixa o estoque por 15 minutos; não há limite de pedidos pendentes por cliente e cada pedido aceita 50 linhas de 20 unidades. Uma conta cria pedidos até o insumo acabar e repete a cada 15 minutos: o produto mostra "Acabou" para todos.
- Prova: `06-dinheiro.json`: 4 pedidos Pix de uma conta levaram o pão da loja B de 495 para 95; o 5º já recebeu "Acabou: X-Falso".
- Onde: `api/src/services/pedido.service.js:1211` (status `AGUARDANDO_PAGAMENTO` com a baixa feita antes), sem contagem de pendentes em nenhum service.
- fp-check: verdadeiro positivo.
- Correção: no máximo 1 ou 2 pedidos aguardando pagamento por cliente (e por telefone); limite de unidades por pedido do app; opcional, reservar o estoque só por 5 minutos.

### M4. O IP do cliente pode ser forjado se o proxy repassar o X-Forwarded-For (a conferir em produção)

- Gravidade: rebaixado a item de configuração (fp-check: FALSE POSITIVE como vulnerabilidade de produção). Conferir antes do lançamento.
- Como explorar: com `trust proxy = 1`, o Express usa o último valor do `X-Forwarded-For`. Localmente (sem proxy) o cliente escreve esse valor e todos os limites por IP deixam de valer (SMS, login, `/excluir-conta`, denúncias, métricas). Em produção, se o proxy do Railway acrescentar o IP real no fim, está certo; se o Cloudflare (proxy laranja) entrar na frente, `req.ip` vira o IP do Cloudflare e todos os clientes dividem os mesmos contadores (um bloqueia o outro) e o registro do Marco Civil guarda o IP errado.
- Prova: `04-sms.json` (12 de 12 envios com XFF diferente passaram o limite de 10), `05-login.json`, `12-vazamento.json` (30 solicitações de exclusão anônimas).
- Onde: `api/src/app.js:108`.
- fp-check: FALSE POSITIVE em produção (gates 2 e 6): o forjamento só foi provado sem proxy; com o proxy do Railway como único salto, o valor usado é o do proxy. Vira endurecimento (`TRUST_PROXY` por variável) e conferência do Cloudflare. M1 e M2 continuam valendo com IPs reais (6 IPs para o SMS; K IPs para o login).
- Correção: ler o número de saltos (ou as faixas do proxy) de uma variável `TRUST_PROXY` validada; registrar no log o `req.ip` de uma requisição de teste a cada deploy. Ver a pergunta sobre o Cloudflare.

### M5. Variáveis de teste do login com celular continuam armadas no Railway

- Gravidade: média (configuração). Antes do lançamento.
- Como explorar: segundo o CLAUDE.md, `PHONE_TEST_EM_PRODUCAO=sim` e `PHONE_TEST_NUMBERS` ficaram no Railway. A trava de produção só confere isso quando `PHONE_VERIFIER=test`; basta alguém trocar o verificador para `test` "para testar rapidinho" e os números da lista entram com código fixo, sem erro no deploy. Além disso, `PHONE_REVISOR` aceita qualquer celular (inclusive o de um cliente real) e vale com qualquer verificador, com código fixo que não expira; quem souber o código de revisor também "toma" a conta de demonstração com uma conta Google (a fusão de contas aceita).
- Prova: leitura (`sharp-edges`) e `04-sms.json` (revisor entra sem SMS; uma conta Google com o código do revisor ficou com a conta dele, `unificada=true`).
- Onde: `api/src/lib/verificadorTelefone.js:70`, `:132`, `:182-195`; a verificação da conta logada também não tem o limite de falhas por IP (`api/src/routes/cliente.routes.js:68`).
- fp-check: FALSE POSITIVE como vulnerabilidade (gates 2 e 3: o atacante não alcança a configuração e a conta tomada é a de demonstração, sem dados de terceiros). Fica como endurecimento e tarefa no Railway.
- Correção: no Railway, apagar `PHONE_TEST_EM_PRODUCAO` e `PHONE_TEST_NUMBERS`; no código, recusar subir em produção com essas variáveis presentes; aceitar o revisor só num número reservado; pôr o limite por IP na rota de verificar.

### M6. Cupom de lançamento reaproveitável com "Exigir telefone verificado" desligado

- Gravidade: média (configuração).
- Como explorar: com a opção desligada, o telefone do cupom é só digitado: cada conta Google nova com um número inventado ganha o cupom, até o teto total.
- Prova: `06-dinheiro.json`: 5 de 5 contas novas com telefones inventados ganharam; com a opção ligada, 0.
- Onde: `api/src/services/cupomLancamento.service.js` (por desenho).
- fp-check: FALSE POSITIVE (gates 2 e 6: com a opção ligada, que é o padrão, não acontece). Recomendação operacional.
- Correção: nenhuma no código; manter "Exigir telefone verificado" ligado no cupom (o que depende do SMS funcionando, M1).

### Baixos

- B1 (fp-check: FALSE POSITIVE, só robustez). Byte nulo e par substituto solto derrubam a rota com 500 e mandam o erro inteiro do Prisma ao log. `PUT /cliente/me`, endereços, comanda, cliente do PDV, categoria, link de anúncio (qualquer texto). Prova `09-entrada.json` (10 casos). Onde: zod sem filtro de caracteres; `api/src/middlewares/erro.js:40` loga o erro completo. Correção: rejeitar `\u0000` e substitutos soltos em todo texto (400) e logar só tipo e código do erro. Pode ir antes do lançamento (barato).
- B2 (fp-check: TRUE POSITIVE, baixa). Enumeração de telefones com conta: `PUT /cliente/me` responde 409 para número verificado em outra conta e 200 para os outros, sem limite (100 sondagens em 0,9 s). Prova `04-sms.json`. Onde: `api/src/services/cliente.service.js:199`. Correção: limite por cliente na troca de telefone; mesma resposta e verificação por SMS para trocar o número.
- B3 (fp-check: FALSE POSITIVE, exige um token já roubado; endurecimento). Sessão do cliente: o token de 7 dias continua valendo depois do logout e depois que o reuso do refresh (sinal de roubo) é detectado; o socket da equipe continua aberto depois que o access vence; `jwt.verify` aceita token sem `exp` (só com o segredo). Prova `02-tokens.json`, `03-socket.json`. Onde: `api/src/lib/tokens.js:6`, `api/src/services/cliente.service.js:185`, `api/src/lib/tempoReal.js:46`. Correção: no reuso, gravar o corte (`sessoesValidasDesde`); token do app mais curto com o refresh que já existe; `maxAge` no verify; desconectar o socket no vencimento.
- B4 (fp-check: FALSE POSITIVE, exige o token vazado; endurecimento). Sequestro do token de push: o registro do aparelho é upsert pelo token, então quem souber o token Expo de outra pessoa passa a receber os avisos dela (cliente) ou cala o alarme do chamado (entregador). Prova `14-push.json`. Onde: `api/src/services/pushCliente.service.js:23`, `api/src/repositories/chamado.repository.js:175`. Correção: não mover um token já ligado a outra conta sem a prova do aparelho (ou apagar e não reatribuir em silêncio).
- B5 (fp-check: FALSE POSITIVE, exige o state vazado; endurecimento de prioridade média pelo impacto combinado). O `state` do OAuth do Mercado Pago vale várias vezes em 10 minutos e não fica preso ao navegador de quem começou. Prova `08-mercadopago.json` (duas trocas de code com o mesmo state). Onde: `api/src/lib/estadoOauth.js:57`. Correção: nonce de uso único no banco e cookie do fluxo.
- B6 (fp-check: FALSE POSITIVE, configuração). `BCRYPT_CUSTO=4` vale em produção; valor negativo vira 4 sem aviso. Prova `05-login.json`. Onde: `api/src/lib/senha.js:4`. Correção: em produção, recusar subir com custo menor que 12.
- B7 (fp-check: a imagem do anúncio fora do ar é TRUE POSITIVE, baixa; o EXIF é FALSE POSITIVE, dado do próprio dono). Imagens: EXIF/GPS não é removido no servidor (logo, foto de produto, anúncio; o app já limpa o Agora) e a imagem de um anúncio agendado (fora do ar) é baixável pelo id sequencial. Prova `11-uploads.json`. Onde: `api/src/services/identidade.service.js`, `api/src/services/anuncio.service.js:125`. Correção: reescrever a imagem sem metadados (exige biblioteca de imagem, ver perguntas) e servir a do anúncio só no período.
- B8 (fp-check: FALSE POSITIVE, operacional). `/excluir-conta` e as denúncias do Agora só têm limite por IP (spam com IPs variados ou XFF). Prova `12-vazamento.json`. Correção: limite global por hora e campo-isca já existente.
- B9 (fp-check: FALSE POSITIVE, pré-condições locais ou do operador; endurecimento do PDV). PDV: aceita `http://` para qualquer host (o login trafegaria sem criptografia), não tem fuses do Electron (RunAsNode ligado) e um servidor falso consegue mandar o PDV abrir TCP para qualquer IP:porta da rede da loja (configuração de impressora de rede). A janela está bem fechada (sandbox, contextIsolation, CSP, navegação e popups negados, `openExternal` só com regex ancoradas). Onde: `pdv/src/main/config.js:28`, `pdv/electron-builder.yml`. Correção: `http:` só para localhost e redes privadas; fuses `RunAsNode` e `EnableNodeOptionsEnvironmentVariable` desligados. Exige PDV novo (pode ficar para depois do lançamento).
- B10 (fp-check: FALSE POSITIVE, sem caminho alcançável hoje; endurecimento barato). Armadilhas para código futuro (`sharp-edges`): `lojaDoUsuario` aceita qualquer `X-Loja` para qualquer papel sem loja, não só o ADMIN (hoje nenhuma rota deixa o ENTREGADOR chegar lá); `MP_WEBHOOK_SECRET` e `MP_STATE_SECRET` sem tamanho mínimo e podendo repetir outros segredos; `lerState` aceita segredo vazio; `ehProducao` compara o texto exato de `NODE_ENV`; `limit: NaN` desliga o rate limit; cifra dos tokens do Mercado Pago sem AAD; `exigirPapel('DONO')` deixa o ADMIN passar sem estar escrito. Onde: `api/src/services/loja.service.js:53`, `api/src/lib/pagamentoOnline.js`, `api/src/lib/estadoOauth.js`, `api/src/lib/verificadorTelefone.js:48`, `api/src/lib/cifra.js`, `api/src/middlewares/exigirPapel.js`. Correção: endurecer cada um (as do `lojaDoUsuario` e dos segredos são de uma linha).
- B11 (fp-check: FALSE POSITIVE, sem efeito). Webhook do Mercado Pago: `type`, `action`, `user_id` e o `id` do corpo não são assinados e a deduplicação usa o `id` do corpo; reenviar uma notificação válida com outro `id` dentro de 10 minutos só gera consultas extras ao Mercado Pago (20 reenvios = 20 consultas, sem efeito no pedido). Prova `08-mercadopago.json`. Correção: deduplicar por `x-request-id` + `data.id`.

### Falsos positivos descartados

- Semgrep: 25 (regex lineares, redirects com destino confiável, AES-GCM com tag conferida, respostas de imagem, `Math.random` em scripts de teste).
- CodeQL: 6 (confusão de tipo em uploads que conferem `Buffer.isBuffer`, acesso dinâmico depois de `z.enum`, ReDoS de `soHost` que mede 0,05 ms).
- Matriz: `PATCH /retaguarda/bairros/1` (o bairro "Centro" é da cidade e está na área das duas lojas: editou a própria área); os 409 do aceite/recusa do chamado (por desenho); o 422 `ILHA_INVALIDA` (é a checagem de dono com outro código).
- Diferença de tempo no login (ruído da máquina).
- Links de anúncio `https` com aspas (o app só abre no navegador; não é HTML).

### Cadeias de ataque

- M4 + M1/M2/B8: se o proxy repassar o `X-Forwarded-For`, um único computador derruba o SMS de todos, testa senhas sem limite e enche as tabelas de solicitações.
- A1 + B2: o cliente descobre quais números têm conta; a equipe de qualquer loja transforma o número em nome, e-mail e endereços.
- C1 sozinho já tira tudo do ar.

## Plano de correção (ordem de execução, um commit por assunto)

1. Dependências do runtime da API: `engine.io` ≥ 6.6.13 e `ws` ≥ 8.23.0 (C1), sem troca de major; o ataque 03 vira teste.
2. Clientes no PDV (A1), conforme a regra que você escolher; os casos da matriz e do 13 viram testes.
3. Pedidos aguardando pagamento: limite por cliente e por telefone (M3).
4. Login de parceiro: limite por conta e por IP no banco, piso do BCRYPT em produção (M2, B6).
5. SMS: limites por IP e por DDD, cota reservada para quem já tem conta, limite por IP na verificação da conta logada (M1, parte de M5).
6. Travas de configuração: recusar subir com `PHONE_TEST_*` em produção, revisor só no número reservado, segredos com mínimo e distintos, `lojaDoUsuario` só para o ADMIN, `ehProducao` normalizado, limites validados (M5, B10).
7. Entrada: rejeitar byte nulo e substitutos soltos; log do erro sem o objeto inteiro (B1).
8. `trust proxy` por variável validada (M4), depois da sua conferência do Cloudflare.
9. Sessão do cliente: corte no reuso do refresh e no logout; socket cai no vencimento (B3).
10. Telefone: limite e resposta uniforme na troca (B2); push sem reatribuição silenciosa (B4).
11. OAuth do Mercado Pago com nonce de uso único (B5); deduplicação do webhook (B11).
12. Imagens: anúncio só no período; EXIF, se você aprovar a dependência (B7). Limite global no `/excluir-conta` e nas denúncias (B8).
13. PDV (`http` só na rede local, fuses): só se der para reinstalar o PDV junto; senão fica para depois (B9).

Para cada item: o script de ataque vira teste automático que falha antes e passa depois, a suíte inteira roda e há revisão antes do próximo.

## Perguntas que dependem de você

- Base de clientes no PDV (A1). Proposta mais segura sem quebrar o atendimento por telefone: (a) a busca por nome e por trecho de telefone mostra só clientes que já têm pedido na loja; (b) cliente que ainda não comprou ali só aparece com o telefone completo (11 dígitos) digitado, e aí a loja vê só nome e os endereços que ela mesma cadastrou (não os do app); (c) a loja não edita nome, telefone nem e-mail de conta do app (Google, Apple, celular), só a observação interna e os endereços que ela criou; (d) o 409 do cadastro rápido diz só "já existe cliente com este telefone" e seleciona o cliente sem devolver os dados de quem não é cliente da loja; (e) pedido do PDV só para cliente visível para a loja. Aceita assim, ou prefere outra regra?
- Bloqueio por conta e 2FA: aplico já o bloqueio por conta (ex.: 10 falhas = espera de 15 min, crescente) para todos os papéis? 2FA (TOTP no celular) para o ADMIN antes do lançamento, ou depois? E para o dono?
- PHONE_REVISOR: manter (a Play e a Apple precisam), limitar a um número reservado e a uma conta de demonstração marcada, ou desligar depois da aprovação das lojas?
- Rate limits em memória: aceitar por enquanto (processo único no Railway, zeram a cada deploy) ou persistir no Postgres (os de login e de SMS primeiro)?
- Exclusão de conta: apagar ou anonimizar `Pedido.observacao` e `ItemPedido.observacao` (texto livre que pode ter nome, telefone e referência)?
- trust proxy e Cloudflare: no painel do Cloudflare, em DNS, veja se os registros `taakidelivery.com.br` (raiz), `www` e `api` estão com a nuvem laranja (Proxied) ou cinza (DNS only). Com `api` cinza (como diz o CLAUDE.md) o valor 1 está certo para `api.taakidelivery.com.br`; se a raiz ou o `www` estiverem laranja, o app do garçom e a retaguarda acessados por eles contam o IP do Cloudflare. Me diga o estado de cada um.
- EXIF das imagens (B7): posso acrescentar uma biblioteca de imagem ao runtime da API (ex.: `sharp`, binária) para regravar sem metadados, ou prefere só documentar (o app do dono já limpa o Agora)?
- PDV: dá para reinstalar o PDV nas lojas junto com o deploy desta correção (B9), ou deixo o PDV para depois do lançamento?
- C1 e a atualização de dependência: confirmo que posso atualizar só `engine.io`/`ws` (patch dentro da faixa do `socket.io` 4.8.4)?

A Fase 2 só começa com a sua aprovação deste plano.
