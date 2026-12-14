# Verificação de falso positivo (fp-check) de todos os achados da Fase 1

Feita com a skill fp-check (Trail of Bits), sobre o código local e as provas executáveis de `scripts/seguranca/ataques/` (resultados em `docs/seguranca/resultados/`). Caminho escolhido: verificação padrão para os seis (componente único, classe de bug conhecida), com as exigências por classe de `bug-class-verification.md` (DoS para C1, M1 e M3; lógica de acesso para A1 e M2; configuração/ambiente para M4).

Interpretação do gate 3 (impacto real): a referência cita RCE, escalada e vazamento; para a classe "Denial of Service", que a própria referência cobre, o impacto real considerado é a negação do serviço a todos os usuários por um atacante sem privilégio. Uma falha que só atrapalha quem a provoca, ou que exige um privilégio que já dá o mesmo efeito, conta como robustez operacional e reprova o gate.

## BUG #1 (C1): DoS pré-autenticação no Socket.IO (engine.io 6.6.11, ws 8.21.3)

- Fase 0 (afirmação): um cliente anônimo manda um pedido de upgrade HTTP para um caminho que não é o do engine.io e reseta a conexão antes de 1 s; o `engine.io` < 6.6.12 registra o ouvinte de `error` do socket só dentro de um `setTimeout`, o `ECONNRESET` fica sem ouvinte e o Node encerra o processo. Variantes do mesmo pacote: corpo de polling em milhares de pedaços (sem o limite de pedaços, < 6.6.13) e, no `ws` < 8.23.0, pongs automáticos acumulados quando o cliente não lê. Modelo de ameaça: atacante remoto sem conta.
- Fase 1 (fluxo de dados): fronteira = a porta HTTP pública; o `engine.io` se pendura no evento `upgrade` do servidor HTTP da API (`api/src/lib/tempoReal.js:34`) para TODOS os caminhos, antes de qualquer middleware do Express e antes do `io.use` que confere o token (este só roda no pacote CONNECT). Contrato da API do Node: `'error'` sem ouvinte num `EventEmitter` lança e derruba o processo. Proteções do ambiente: proxy do Railway na frente (não confirmado como fecha a conexão com a API quando o cliente reseta); reinício automático do Railway (não confirmado). Referência cruzada: o aviso GHSA-v775-f652-7rv6 e o commit `f8e8746` descrevem exatamente esse caminho.
- Fase 2 (explorabilidade): controle do atacante total (método, cabeçalhos, caminho e o momento do RST). Limites matemáticos: não se aplica (não há conta de tamanho; o gatilho é de estado). Corrida: o RST precisa chegar antes do timeout de 1 s do engine.io; o script usa 10 ms, com folga. Análise adversarial: confiável (5 de 5 processos novos caíram, `15-fp-check.json`).
- Fase 3 (impacto): processo único serve API, retaguarda, garçom, landing e o tempo real dos PDVs; a queda tira tudo do ar para todas as lojas. Razão de recurso: ~80 bytes do atacante para o processo inteiro. O recurso volta só com o reinício do processo; repetido, mantém o serviço fora. É controle primário (não defesa em profundidade): não há outra camada entre o anônimo e o `upgrade`.
- Fase 4 (provas): pseudocódigo: `tcp = connect(api); tcp.write("GET / HTTP/1.1\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n"); sleep(10ms); tcp.reset()` ⇒ processo sai com "Unhandled 'error' event". Executável: `03-socketio.mjs` (B1 a B4) e `15-fp-check-provas.mjs` (5 de 5). Negativas: o mesmo upgrade sem o RST não derruba; upgrade no caminho do Socket.IO com RST não derruba (o handler do caminho certo trata o erro). Prova conferida duas vezes, em execuções separadas.
- Fase 5 (advogado do diabo, as 13 perguntas):
  - 1 (cadeia de validação): não há validação antes do `upgrade` do engine.io; o Express nem vê a requisição.
  - 1a (lógica condicional): alcançável sempre que o caminho não é `/api/socket.io` e chega um upgrade; não há condição que impeça.
  - 2 (programação defensiva): não há `process.on('uncaughtException')` nem ouvinte no `upgrade` (`server.js` não registra).
  - 3 (caminho de dados): confirmado por execução, não só por leitura.
  - 4 (origem dos dados): a rede, controlada pelo atacante.
  - 5 (limites): não se aplica.
  - 6 (TOCTOU): não se aplica; a janela de 1 s é do próprio engine.io e foi atingida em 5 de 5.
  - 7 (contrato da API/fronteira): o contrato do `EventEmitter` confirma o encerramento.
  - 8 (armazenamento interno x entrada externa): entrada externa.
  - 9 (padrão x vulnerabilidade): reproduzido, não inferido do padrão.
  - 10 (concorrência possível): não depende de concorrência.
  - 11 (impacto real x teórico): queda total do serviço, reproduzida.
  - 12 (defesa em profundidade x controle primário): primário.
  - 13 (aplicado com rigor): sim, com as provas negativas.
- Gates: 1 Processo PASSA (todas as fases com evidência); 2 Alcance PASSA (anônimo, porta pública, prova); 3 Impacto real PASSA (negação total do serviço); 4 Prova PASSA (positiva 5/5 e duas negativas); 5 Limites PASSA (não há limite que impeça; não aplicável numericamente); 6 Ambiente PASSA com ressalva (o proxy do Railway pode amortecer o GHSA-v775 e o GHSA-c8pq, mas não há evidência de que bloqueie; o GHSA-37g9 usa frames de WebSocket que o proxy repassa).
- Veredito: **BUG #1 TRUE POSITIVE** — DoS pré-autenticação no `engine.io` 6.6.11 e no `ws` 8.21.3 que derruba o processo único da API; correção por atualização de versão dentro da faixa.

## BUG #2 (A1): base de clientes da plataforma aberta à equipe de qualquer loja

- Fase 0: um usuário DONO ou ATENDENTE (ou ADMIN com qualquer `X-Loja`) de qualquer loja lê e altera clientes que nunca compraram naquela loja, porque `Cliente` e `Endereco` não têm loja e as rotas `/api/equipe/clientes*` não restringem por relação. Modelo de ameaça: funcionário de uma loja parceira (privilégio baixo e legítimo) ou uma conta de loja comprometida.
- Fase 1: rotas em `api/src/routes/equipe.routes.js:78-82`, atrás de `autenticar` + `exigirPapel('DONO','ATENDENTE')` + `lojaDaEquipe`; `req.lojaId` chega aos services (`equipe.service.js:260`, `:275`, `:299`, `:315`, `:322`), mas os repositórios (`equipe.repository.js:37-58`) consultam `cliente` só por nome/telefone/id. O `lojaId` só serve para calcular a taxa do bairro na resposta. Fronteira de confiança: a loja X x os dados pessoais de clientes de outras lojas; a política de privacidade publicada diz que a loja recebe só os dados do pedido feito nela. Referência cruzada: todos os outros recursos de loja recusam id de outra loja (matriz e `13-ids-no-corpo.json`).
- Fase 2: controle do atacante: o termo da busca (2+ letras ou 3+ dígitos), o telefone do cadastro rápido e o id sequencial do cliente. Limites: até 10 por busca, sem limite de buscas; ids sequenciais enumeráveis de 1 a N. Corrida: não se aplica. Adversarial: um atendente percorre as combinações de 2 letras (676) e baixa a base com endereços.
- Fase 3: vazamento de dados pessoais (nome, telefone, e-mail, endereço com complemento e referência, observação interna) e alteração indevida (troca de telefone desfaz a verificação e tira o login pelo celular do cliente). É controle primário de autorização.
- Fase 4: pseudocódigo: `GET /api/equipe/clientes?busca=aa` (token do atendente da loja A) ⇒ clientes de outras lojas com endereços; `PUT /api/equipe/clientes/1 {nome, telefone}` ⇒ 200 num cliente que nunca comprou na loja A. Executáveis: `01-matriz.txt` (8 casos), `04-sms.json`, `13-ids-no-corpo.json`. Negativas: o mesmo atendente recebe 404 para pedido, comanda, produto, categoria, insumo e usuário de outra loja (matriz); `X-Loja` de outra loja dá 403.
- Fase 5:
  - 1: a única validação é papel + loja do usuário; nenhuma liga o cliente à loja.
  - 1a: alcançável para todo DONO/ATENDENTE ativo.
  - 2: não há checagem defensiva no service.
  - 3: confirmado por execução.
  - 4: entrada do funcionário (autenticado, mas de outra loja = não confiável para esses dados).
  - 5: não se aplica.
  - 6: não se aplica.
  - 7: o contrato do PDV precisa achar o cliente pelo telefone; isso não exige ver a base inteira nem editar contas do app.
  - 8: os dados são do cliente, não da loja.
  - 9: reproduzido.
  - 10: não se aplica.
  - 11: vazamento real de dados pessoais e alteração de conta.
  - 12: controle primário.
  - 13: aplicado, com variantes procuradas.
- Gates: 1 PASSA; 2 PASSA; 3 PASSA (vazamento e alteração); 4 PASSA; 5 PASSA (não aplicável numericamente; enumeração possível); 6 PASSA (nenhuma proteção do ambiente interfere: é a lógica da aplicação).
- Veredito: **BUG #2 TRUE POSITIVE** — autorização horizontal ausente nas rotas de clientes da equipe: leitura e alteração de dados pessoais de clientes de todas as lojas.

## BUG #3 (M1): cota global de SMS esgotável

- Fase 0: um anônimo pede códigos para números variados até a cota global (60/h, 300/dia) fechar; a partir daí o login e a verificação pelo celular param para todos.
- Fase 1: `POST /api/cliente/auth/telefone/enviar` e `/cliente/telefone/enviar`, com `porIp` (10/h), `reenvio` (60 s por número) e `porHora` (3/h por número) em memória (`limitarLogin.js:100`) e a reserva atômica no banco (`verificacaoSms.service.js`). Fronteira: internet x verificador. O ambiente (proxy) não altera: o ataque usa IPs reais.
- Fase 2: controle do atacante: o número (qualquer celular válido em formato) e a origem. Limites: hora = ⌈60/10⌉ = 6 IPs; dia: 1 IP faz 10×24 = 240 < 300, então 2 IPs fecham o dia em ⌈300/20⌉ = 15 h (6 IPs em 5 h). Corrida: não se aplica (reserva atômica). Adversarial: 6 IPs são baratos (celular, nuvem, VPN).
- Fase 3: negação do login pelo celular, da verificação do telefone e, com "Exigir telefone verificado" ligado, de todos os pedidos; SMS indesejado a terceiros. O login com Google/Apple continua. Controle primário de disponibilidade e custo.
- Fase 4: pseudocódigo: para i em 0..59: `POST enviar {telefone: n_i}` do IP ⌊i/10⌋ ⇒ cliente legítimo recebe 503. Executável: `04-sms.json`. Negativa: com 5 IPs (50 SMS) a cota não fecha e o legítimo recebe 200 (`15-fp-check.json`). Conferida.
- Fase 5:
  - 1: os limites existem e foram somados na conta acima.
  - 1a: alcançável sem login.
  - 2: o alerta `SMS_LIMITE` avisa o ADMIN, mas não reabre.
  - 3: confirmado.
  - 4: entrada externa.
  - 5: conta feita acima.
  - 6: não se aplica.
  - 7: a cota é por desenho (limita o custo); o defeito é ela ser compartilhada sem reserva para quem já tem conta.
  - 8: não se aplica.
  - 9: reproduzido.
  - 10: não se aplica.
  - 11: negação real do login por celular.
  - 12: a cota é controle primário de custo; o efeito colateral é a negação.
  - 13: aplicado.
- Gates: 1 PASSA; 2 PASSA; 3 PASSA (negação a todos por anônimo); 4 PASSA (positiva e negativa); 5 PASSA (6 IPs/h, 2 IPs/dia); 6 PASSA (não depende do proxy).
- Veredito: **BUG #3 TRUE POSITIVE** — esgotamento da cota global de SMS por um anônimo com poucos IPs, negando o login e a verificação pelo celular.

## BUG #4 (M2): login de parceiro sem limite por conta nem global por IP

- Fase 0: o limite de `POST /api/auth/login` é por IP + e-mail (10 falhas/15 min, memória); com vários IPs a mesma conta (inclusive o ADMIN) recebe tentativas sem fim, e de um IP a mesma senha é testada em todas as contas.
- Fase 1: `limitarLogin.js:8-30` (`keyGenerator` = IP|e-mail); `auth.service.js:53` compara com bcrypt (custo 12) e o hash fictício. Fronteira: internet x contas da equipe. Ambiente: zera a cada deploy (memória).
- Fase 2: controle: e-mail, senha e origem. Limites: por conta, 10 × K tentativas a cada 15 min com K IPs; por IP, 10 × E contas. O bcrypt 12 custa ~250 ms por núcleo e limita a vazão total, não por conta. Adversarial: senhas fracas ou reutilizadas caem; o ADMIN controla estornos e dados de clientes.
- Fase 3: tomada de conta (escalada até ADMIN) se a senha for fraca; sem senha fraca, o efeito prático é limitado. É o controle primário contra força bruta (o 2FA seria a defesa em profundidade, e não existe).
- Fase 4: pseudocódigo: para i em 1..N: `POST /api/auth/login {admin, senha_i}` com IP_i ⇒ todas avaliadas. Executável: `05-login.json` (30/30 e 40/40). Negativa: mesmo IP e mesmo e-mail param no 11º erro (`15-fp-check.json`): o controle existe, só a chave é estreita.
- Fase 5:
  - 1: a única defesa é o limitador.
  - 1a: alcançável sem login.
  - 2: não há bloqueio por conta.
  - 3: confirmado (com XFF localmente; em produção com IPs reais o efeito é o mesmo).
  - 4: entrada externa.
  - 5: conta acima.
  - 6: não se aplica.
  - 7: o `express-rate-limit` faz o que a chave pede.
  - 8: não se aplica.
  - 9: reproduzido.
  - 10: não se aplica.
  - 11: o impacto depende da força das senhas (não confirmado em produção).
  - 12: controle primário fraco; o 2FA ausente seria a segunda camada.
  - 13: aplicado; a suspeita de enumeração por tempo foi descartada (499 x 488 ms).
- Gates: 1 PASSA; 2 PASSA; 3 PASSA condicionalmente (tomada de conta com senha fraca; sem isso, não há impacto direto); 4 PASSA; 5 PASSA (vazão limitada pelo bcrypt e pelos IPs, não pelo app); 6 PASSA (o proxy não muda: IPs reais bastam).
- Veredito: **BUG #4 TRUE POSITIVE** — força bruta distribuída e password spraying contra as contas da equipe (ADMIN incluso) sem bloqueio por conta; gravidade média porque depende de senha fraca.

## BUG #5 (M3): estoque preso por pedidos Pix não pagos

- Fase 0: um cliente cria pedidos Pix e não paga; cada um baixa o estoque por 15 min; sem limite de pendentes, ele esgota o insumo e o produto some para todos; repetindo a cada 15 min, mantém o produto fora.
- Fase 1: `POST /api/cliente/pedidos` com `pagamentoOnline: 'PIX'` (`pedido.service.js:1211`): baixa atômica antes do pagamento; a rotina de 1 min expira e devolve. Fronteira: cliente autenticado (conta Google + telefone) x estoque da loja. Ambiente: o pagamento online está ligado em produção (CLAUDE.md).
- Fase 2: controle: itens e quantidades (até 50 linhas × 20 unidades = 1.000 por pedido); contas Google são grátis. Limites: estoque S cai a 0 com ⌈S/1000⌉ pedidos; no teste 4 pedidos levaram 400 de 495. Corrida: não se aplica. Adversarial: repetível sem custo (o Pix nunca é pago).
- Fase 3: negação da venda de um produto (ou da loja inteira) para todos os clientes; sem vazamento. Recurso recuperável (volta em 15 min), por isso o ataque precisa repetir. Controle primário ausente (limite de pendentes).
- Fase 4: pseudocódigo: `loop a cada 15 min: POST /cliente/pedidos {PIX, 50×20 do produto}` ⇒ produto "Acabou". Executável: `06-dinheiro.json`. Negativa: o estoque volta (500 → 400 → 500) quando o Pix expira (`15-fp-check.json`).
- Fase 5:
  - 1: a validação de estoque existe; a falha é a ausência de limite de pendentes.
  - 1a: alcançável para qualquer cliente com telefone na conta e e-mail.
  - 2: não há limite.
  - 3: confirmado.
  - 4: entrada do cliente (não confiável).
  - 5: conta acima.
  - 6: não se aplica.
  - 7: a reserva é por desenho (evitar vender o que não existe); o defeito é a ausência de teto.
  - 8: não se aplica.
  - 9: reproduzido.
  - 10: não se aplica.
  - 11: negação real de vendas.
  - 12: controle primário ausente.
  - 13: aplicado, com a prova negativa da devolução.
- Gates: 1 PASSA; 2 PASSA; 3 PASSA (negação de vendas a todos, sem privilégio especial); 4 PASSA; 5 PASSA (⌈S/1000⌉ pedidos); 6 PASSA (nada do ambiente interfere).
- Veredito: **BUG #5 TRUE POSITIVE** — negação de venda por retenção de estoque com pedidos Pix não pagos, sem limite de pendentes por cliente.

## BUG #6 (M4): IP do cliente forjável pelo X-Forwarded-For (`trust proxy = 1`)

- Fase 0: com `trust proxy = 1`, o Express usa o último valor do `X-Forwarded-For`; se o cliente conseguir pôr esse valor, contorna todos os limites por IP.
- Fase 1: `api/src/app.js:108`. Localmente (sem proxy) o último valor é o do cliente. Em produção o último salto é o proxy do Railway, que deve acrescentar o IP real no fim: nesse caso o valor usado é o certo. Proteção do ambiente: o proxy do Railway (não testado, por regra) e, se ligado, o do Cloudflare (que mudaria o problema para "todos com o IP do Cloudflare").
- Fase 2: controle do atacante local: total; em produção: não demonstrado.
- Fase 3: se valesse em produção, anularia os limites por IP (M1, M2, `/excluir-conta`, denúncias). Defesa em profundidade dos limites, não controle primário.
- Fase 4: pseudocódigo: `POST enviar` com `X-Forwarded-For: <IP novo>` a cada envio ⇒ 12 de 12 passam o limite de 10. Executável: `04-sms.json` (local). Negativa: sem o cabeçalho, o 11º envio do mesmo IP dá 429 (`04-sms.json`, "10 de 12").
- Fase 5:
  - 1: a validação depende do proxy, que não existe no ambiente local.
  - 1a: o caminho é alcançável, mas o valor só é controlável sem proxy honesto.
  - 2: não se aplica.
  - 3: confirmado só localmente.
  - 4: em produção o valor vem do proxy (fonte confiável), não do cliente.
  - 5: não se aplica.
  - 6: não se aplica.
  - 7: contrato do Express: `trust proxy = 1` confia no último salto; correto com exatamente um proxy honesto.
  - 8: não se aplica.
  - 9: há risco de confundir o ambiente de teste com a produção: esta é a red flag "development code paths x production".
  - 10: não se aplica.
  - 11: impacto em produção teórico até a conferência.
  - 12: defesa em profundidade.
  - 13: aplicado.
- Gates: 1 PASSA; 2 FALHA em produção (alcance só demonstrado sem proxy); 3 PASSA se alcançável; 4 PASSA localmente; 5 não se aplica; 6 FALHA (a proteção do ambiente, o proxy do Railway, provavelmente bloqueia; não há evidência do contrário).
- Veredito: **BUG #6 FALSE POSITIVE** (como vulnerabilidade de produção) — o forjamento só foi provado sem proxy; com o proxy do Railway como único salto, o valor usado é o do proxy. Fica como item de configuração a conferir (Cloudflare laranja muda o número de saltos) e como endurecimento (`TRUST_PROXY` por variável), não como achado.

## Resumo dos seis principais

- Contagem: 5 TRUE POSITIVES, 1 FALSE POSITIVE.
- TRUE POSITIVES: #1 DoS pré-autenticação do Socket.IO (engine.io/ws); #2 base de clientes aberta à equipe de qualquer loja; #3 cota global de SMS esgotável; #4 login de parceiro sem limite por conta nem global por IP; #5 estoque preso por Pix não pago.
- FALSE POSITIVE: #6 `X-Forwarded-For` forjável: só provado sem proxy; em produção a proteção do ambiente (proxy do Railway como último salto) deve impedir, até prova em contrário.
- Cadeias: #6 reprovado tira o "um computador só" das cadeias com #3 e #4; os dois continuam viáveis com IPs reais (6 para o SMS; K para o login). #2 + a enumeração de telefones (B2) permanece: descobrir quem tem conta e, pela equipe de qualquer loja, obter nome e endereços.

## Os demais achados (M5, M6, B1 a B11)

Mesmo processo, em formato compacto: cada bug com as fases 0 a 5, as 13 perguntas do checklist (respondidas em grupo quando a resposta é a mesma: "n/a" = não se aplica à classe), os 6 gates e o veredito. Gate 3 com a mesma interpretação do topo.

### BUG #7 (M5): variáveis de teste do login com celular armadas no Railway; PHONE_REVISOR; verificação sem limite por IP

- Fase 0: (a) `PHONE_TEST_EM_PRODUCAO=sim` e `PHONE_TEST_NUMBERS` seguem no Railway e só são conferidas com `PHONE_VERIFIER=test`; (b) o `PHONE_REVISOR` aceita qualquer celular e um código fixo sem validade; (c) `POST /cliente/telefone/verificar` não tem o limite de falhas por IP. Ameaça: (a) só quem altera o Railway; (b) quem souber o código do revisor; (c) um cliente logado.
- Fase 1: `api/src/lib/verificadorTelefone.js:70`, `:132`, `:182-195`; `api/src/routes/cliente.routes.js:68`. Fronteira: (a) é configuração do operador (confiável), não entrada do atacante; (b) o código vai documentado à Play e à Apple; (c) a rota tem o limite de 5 erros por número (memória) e o contador de 5 tentativas por código no banco, que o revisor não usa. Ambiente: hoje `PHONE_VERIFIER` está vazio no Railway segundo o CLAUDE.md (não conferido por regra).
- Fase 2: (a) o atacante não controla as variáveis; (b) controla o número e o código só se souber o par; limites: 5 tentativas a cada 15 min por número → 480/dia → ~2.083 dias para varrer 10⁶ códigos; (c) idem (b), só contra o revisor. Corrida: n/a.
- Fase 3: (a) nenhum impacto sem a ação do operador; (b) e (c) tomada da conta de demonstração (sem dados reais de cliente; pode fazer pedidos reais, mas paga ou é recusada pela loja).
- Fase 4: pseudocódigo (b): conta Google qualquer → `POST /cliente/telefone/verificar {telefone: revisor, codigo: fixo}` → contas unidas. Executável: `04-sms.json` (unificada=true). Negativa (a): com `PHONE_VERIFIER` vazio o login pelo celular responde 503 para qualquer número de teste (conferido no CLAUDE.md e no `fumaca.mjs` com o modo test só no ambiente local); negativa (c): o código errado do revisor para no 6º erro (limite por número, `04-sms.json`).
- Fase 5 (13 perguntas): 1/1a a validação de (a) é a trava do boot, que só olha `test`; 2 há aviso no log, não recusa; 3 (b) confirmado, (a) não alcançável pelo atacante; 4 (a) fonte confiável (operador); 5 conta acima; 6 n/a; 7 contrato: o revisor é exigência das lojas de apps; 8 (a) é armazenamento interno confiável; 9 (a) é padrão perigoso, não vulnerabilidade; 10 n/a; 11 impacto real só na conta de demonstração; 12 defesa em profundidade; 13 aplicado.
- Gates: 1 PASSA; 2 FALHA para (a) (o atacante não alcança a configuração) e PASSA para (b) só com o código vazado; 3 FALHA (a conta tomada é a de demonstração, sem dados de terceiros); 4 PASSA; 5 PASSA; 6 n/a.
- Veredito: **BUG #7 FALSE POSITIVE** — armadilha de configuração e conta de demonstração sem dados de terceiros; fica como endurecimento (travas no boot, revisor num número reservado, limite por IP) e como tarefa no Railway (apagar as variáveis).

### BUG #8 (M6): cupom reaproveitável com "Exigir telefone verificado" desligado

- Fase 0: com a opção desligada pelo ADMIN, contas novas com telefones inventados ganham o cupom (até o teto total). Ameaça: cliente comum.
- Fase 1: `api/src/services/cupomLancamento.service.js` (por desenho: desligado, o telefone é só digitado). Proteção do ambiente: a opção, que nasce ligada e só o ADMIN muda.
- Fase 2: controle do atacante: contas e telefones; limite: o teto total do cupom; corrida: n/a (trava `pg_advisory_xact_lock`, `06-dinheiro.json`: corrida de 6 deu 1 cupom).
- Fase 3: prejuízo financeiro do Taaki até o teto, só com a opção desligada.
- Fase 4: executável `06-dinheiro.json` (5 de 5 ganharam com a opção desligada). Negativa: com a opção ligada, 0 (mesmo arquivo).
- Fase 5: 1-1a a validação existe e é a opção; 2 n/a; 3 confirmado só com a opção desligada; 4 configuração do ADMIN (confiável); 5 limite = teto; 6 n/a; 7 contrato documentado no CLAUDE.md; 8 configuração interna; 9 n/a; 10 corrida tratada; 11 impacto real só com a opção desligada; 12 a opção é o controle primário e funciona; 13 aplicado.
- Gates: 1 PASSA; 2 FALHA com a configuração padrão (ligada); 3 PASSA se desligada; 4 PASSA; 5 PASSA; 6 FALHA (a opção ligada bloqueia totalmente).
- Veredito: **BUG #8 FALSE POSITIVE** — comportamento documentado de uma opção do ADMIN; recomendação operacional: manter ligada.

### BUG #9 (B1): byte nulo e par substituto solto dão 500 e o erro do Prisma vai ao log

- Fase 0: qualquer texto com `\u0000` ou substituto solto faz o Postgres recusar, a rota responde 500 e o `console.error(err)` grava o erro inteiro.
- Fase 1: zod aceita esses caracteres; `api/src/middlewares/erro.js:40`. A resposta ao cliente é genérica ("Erro interno"). O log contém só a mensagem do Postgres (`22021 ... 0x00`), sem valores (`09-entrada-erros-log.txt`, varredura `99-varredura-logs.json`).
- Fase 2: controle total do texto; limites n/a; corrida n/a.
- Fase 3: nenhuma informação chega ao atacante; nada é gravado; o processo não cai. Robustez operacional (ruído de log e 500 nas métricas).
- Fase 4: `09-entrada.json` (10 casos). Negativa: o mesmo campo com controles de terminal, RTL e zero-width responde 200/201 (mesmo arquivo).
- Fase 5: 1-1a validação ausente para esses caracteres; 2 o Postgres é a defesa e funciona (nada gravado); 3 confirmado; 4 entrada externa; 5-6 n/a; 7 contrato do Postgres: recusa `0x00` em texto; 8 n/a; 9 reproduzido; 10 n/a; 11 só operacional; 12 o banco é o controle e segura; 13 aplicado.
- Gates: 1 PASSA; 2 PASSA; 3 FALHA (só robustez, sem vazamento nem dano); 4 PASSA; 5 n/a; 6 n/a.
- Veredito: **BUG #9 FALSE POSITIVE** — robustez (500 e log), sem impacto de segurança; correção barata recomendada.

### BUG #10 (B2): enumeração de telefones com conta pelo PUT /cliente/me

- Fase 0: um cliente logado troca o próprio telefone por números alheios; 409 = o número está verificado em outra conta, 200 = não está. Sem limite (100 sondagens em 0,9 s).
- Fase 1: `api/src/services/cliente.service.js:199-212`; rota `PUT /cliente/me` só com `autenticarCliente`. Fronteira: cliente x existência de contas de terceiros. Ambiente: nenhum limite.
- Fase 2: controle total do número; conta de cliente é grátis; 100 sondagens/s; corrida n/a. Efeito colateral: a sonda troca o telefone do atacante (ele volta depois).
- Fase 3: revela se um número tem conta verificada no Taaki (um bit por número). Somado ao A1, vira nome e endereço.
- Fase 4: `04-sms.json` (409 x 200, 100 sondagens sem 429). Negativa: o envio de código (`/telefone/enviar`) responde igual para qualquer número (não enumera; `04-sms.json`).
- Fase 5: 1-1a nenhuma validação limita; 2 n/a; 3 confirmado; 4 entrada externa; 5 n/a; 6 n/a; 7 o 409 é proposital (avisar o próprio dono do número); 8 n/a; 9 reproduzido; 10 n/a; 11 vazamento real, de baixo valor isolado; 12 controle primário ausente (limite); 13 aplicado.
- Gates: 1 PASSA; 2 PASSA; 3 PASSA (vazamento de existência de conta); 4 PASSA; 5 PASSA; 6 PASSA.
- Veredito: **BUG #10 TRUE POSITIVE** — enumeração de telefones com conta, sem limite (baixa).

### BUG #11 (B3): sessões que sobrevivem (token de 7 dias do cliente, socket depois do vencimento, token sem exp)

- Fase 0: o token do cliente vale 7 dias mesmo depois do logout e da detecção de reuso do refresh; o socket da equipe continua aberto depois que o access vence; `jwt.verify` aceita token sem `exp`.
- Fase 1: `api/src/lib/tokens.js:6`, `api/src/services/cliente.service.js:185`, `api/src/lib/tempoReal.js:46`. Pré-condição de todos: o atacante já tem um token válido (roubado) ou o segredo.
- Fase 2: controle: só com o token já em mãos; limites: 7 dias; corrida n/a.
- Fase 3: estende o uso de um token já roubado; não cria acesso novo. Defesa em profundidade.
- Fase 4: `02-tokens.json`, `03-socket.json`. Negativa: "sair de todos" corta o token do cliente e o da equipe na hora (mesmos arquivos).
- Fase 5: 1-1a o corte existe ("sair de todos"); 2 o refresh é revogado; 3 confirmado; 4 token roubado é pré-condição; 5 n/a; 6 n/a; 7 contrato do JWT: sem estado, só o corte o invalida; 8 n/a; 9 reproduzido; 10 n/a; 11 extensão de um acesso que o atacante já tem; 12 defesa em profundidade; 13 aplicado.
- Gates: 1 PASSA; 2 FALHA (exige um token roubado antes); 3 FALHA (nenhum acesso novo); 4 PASSA; 5 n/a; 6 n/a.
- Veredito: **BUG #11 FALSE POSITIVE** — endurecimento de sessão (cortar no reuso e no logout), não vulnerabilidade sozinha.

### BUG #12 (B4): sequestro do token de push

- Fase 0: o registro do aparelho é upsert pelo token; quem souber o token Expo de outra pessoa passa a recebê-lo.
- Fase 1: `api/src/services/pushCliente.service.js:23`, `api/src/repositories/chamado.repository.js:175`. Entrada: o token (até 200 caracteres). O token Expo tem ~22 caracteres aleatórios e só existe no aparelho da vítima e nos serviços da Expo.
- Fase 2: controle só se o token vazar (não é adivinhável: espaço de busca da ordem de 62²²); corrida n/a.
- Fase 3: com o token, o atacante recebe os avisos de pedido da vítima (status, sem dados pessoais além do número do pedido) ou cala o alarme do chamado de um entregador.
- Fase 4: `14-push.json` (A → B nos dois casos). Negativa: sem saber o token, não há como apontar o aparelho de outra pessoa (o corpo só aceita o token).
- Fase 5: 1-1a nenhuma prova de posse; 2 n/a; 3 confirmado com token conhecido; 4 o token não é público; 5 espaço de busca acima; 6 n/a; 7 contrato da Expo: token é identificador, não segredo forte; 8 n/a; 9 reproduzido; 10 n/a; 11 impacto pequeno e condicionado; 12 defesa em profundidade; 13 aplicado.
- Gates: 1 PASSA; 2 FALHA (depende de vazamento do token); 3 FALHA (impacto de baixo valor); 4 PASSA; 5 PASSA (não adivinhável); 6 n/a.
- Veredito: **BUG #12 FALSE POSITIVE** — exige o token vazado; endurecimento recomendado (não reatribuir em silêncio).

### BUG #13 (B5): state do OAuth do Mercado Pago reutilizável

- Fase 0: o `state` assinado vale várias vezes em 10 min e não fica preso ao navegador de quem começou; com um `state` vazado, o atacante conclui o fluxo com o `code` da conta Mercado Pago dele e liga a conta dele à loja da vítima.
- Fase 1: `api/src/lib/estadoOauth.js:45-76`, `api/src/services/conexaoMp.service.js:94-127`. O `state` vai na URL de autorização do Mercado Pago (domínio do Mercado Pago) e volta no retorno; o retorno confere que o usuário do `state` ainda é dono. Não há cookie do fluxo.
- Fase 2: controle: o `code` (do atacante) sim; o `state` só se vazar (assinado com HMAC de segredo de 32+ caracteres: não forjável; nonce de 9 bytes). Corrida: n/a.
- Fase 3: se vazar, desvio dos pagamentos online da loja para a conta do atacante (impacto alto); sem vazamento, nada.
- Fase 4: `08-mercadopago.json` (duas trocas de code com o mesmo state). Negativa: `state` adulterado → `STATE_INVALIDO`, sem troca de code (mesmo arquivo).
- Fase 5: 1-1a a assinatura e a validade são conferidas; 2 o dono é reconferido; 3 confirmado o reuso, não o vazamento; 4 o `state` não é entrada controlável; 5 n/a; 6 n/a; 7 contrato OAuth: o `state` deveria ser de uso único e preso à sessão; 8 n/a; 9 reproduzido o reuso; 10 n/a; 11 impacto alto, mas condicionado; 12 defesa em profundidade (a assinatura é o controle primário e funciona); 13 aplicado.
- Gates: 1 PASSA; 2 FALHA (sem um vazamento do `state`, o atacante não alcança); 3 PASSA se alcançado; 4 PASSA; 5 PASSA (não forjável); 6 n/a.
- Veredito: **BUG #13 FALSE POSITIVE** — depende de outro vazamento; endurecimento de prioridade média (nonce de uso único e cookie do fluxo), pelo impacto se combinado.

### BUG #14 (B6): BCRYPT_CUSTO sem piso em produção

- Fase 0: `BCRYPT_CUSTO=4` vale com `NODE_ENV=production`.
- Fase 1: `api/src/lib/senha.js:4`. Fonte: variável do operador. Hashes atuais: custo 12 (`05-login.json`).
- Fase 2: o atacante não controla a variável. Fase 3: nenhum impacto sem erro do operador. Fase 4: `05-login.json` (custo 4 aceito); negativa: os hashes do banco são 12 (mesmo arquivo).
- Fase 5: 1-1a o piso é 4; 2 n/a; 3 confirmado só com a variável; 4 configuração confiável; 5 n/a; 6 n/a; 7 contrato do bcryptjs: aceita 4; 8 armazenamento interno; 9 armadilha, não vulnerabilidade; 10 n/a; 11 teórico; 12 n/a; 13 aplicado.
- Gates: 2 FALHA; 3 FALHA; 6 FALHA (a configuração padrão é 12). Demais PASSAM.
- Veredito: **BUG #14 FALSE POSITIVE** — armadilha de configuração; endurecimento (piso 12 em produção).

### BUG #15a (B7, EXIF): metadados das imagens não removidos no servidor

- Fase 0/1: logo, foto de produto e anúncio são guardados com os bytes originais (`api/src/services/identidade.service.js`, `anuncio.service.js`); quem envia é o dono ou o ADMIN, sobre a própria loja; o Agora já sai limpo do app.
- Fase 2: o atacante não controla o que o dono envia. Fase 3: expõe a localização de quem tirou a foto da logo/produto (normalmente a própria loja, cujo endereço já é público). Fase 4: `11-uploads.json` (GPSLatitude servido); negativa: a foto do Agora enviada pelo app não tem EXIF (reencodada; leitura do `app/src/lib/fotoAgora.js` registrada no mapeamento).
- Fase 5: 1-1a nenhuma limpeza no servidor; 2 o app limpa o Agora; 3 confirmado; 4 dado do próprio dono; 5-6 n/a; 7 n/a; 8 conteúdo enviado por quem tem a conta; 9 reproduzido; 10 n/a; 11 baixo valor; 12 defesa em profundidade; 13 aplicado.
- Gates: 2 FALHA (o dado é do próprio uploader); 3 FALHA. Demais PASSAM.
- Veredito: **BUG #15a FALSE POSITIVE** — privacidade do próprio dono; recomendação de higiene.

### BUG #15b (B7, anúncio): imagem de anúncio agendado baixável pelo id

- Fase 0/1: `GET /api/publico/anuncios/imagens/:id` (`api/src/services/anuncio.service.js:125`) serve qualquer imagem de anúncio pelo id sequencial, sem conferir o período nem se está ativo.
- Fase 2: controle total do id (sequencial, enumerável); sem login. Fase 3: vazamento de peça publicitária antes do lançamento ou de anúncio desativado (informação comercial de terceiros, baixo valor).
- Fase 4: `11-uploads.json` (200 para o agendado que não aparece na lista do ar). Negativa: a foto do Agora apagada responde 404 (mesmo arquivo), o que mostra que o padrão certo existe em outra rota.
- Fase 5: 1-1a sem validação de período; 2 n/a; 3 confirmado; 4 entrada externa; 5 ids sequenciais; 6 n/a; 7 n/a; 8 n/a; 9 reproduzido; 10 n/a; 11 vazamento real e pequeno; 12 controle primário ausente; 13 aplicado.
- Gates: todos PASSAM (gate 3 por ser vazamento de conteúdo não publicado).
- Veredito: **BUG #15b TRUE POSITIVE** — vazamento de imagens de anúncios fora do ar (baixa).

### BUG #16 (B8): /excluir-conta e denúncias só com limite por IP

- Fase 0/1: `api/src/routes/exclusao.routes.js:87-102` (5 por IP/hora, campo-isca) e o limite de denúncias (10 por IP/hora). Com muitos IPs, a tabela cresce.
- Fase 2: controle do atacante com K IPs: 5K solicitações/hora. Fase 3: trabalho manual do ADMIN e crescimento de tabela; nenhuma conta é apagada sem o ADMIN conferir. Fase 4: `12-vazamento.json` (30 com XFF, local); negativa: do mesmo IP, a 6ª é recusada (comportamento do limitador).
- Fase 5: 1-1a limitador por IP; 2 campo-isca; 3 confirmado; 4 entrada externa; 5 5K/h; 6 n/a; 7 n/a; 8 n/a; 9 reproduzido; 10 n/a; 11 só operacional; 12 o ADMIN é o controle primário da exclusão; 13 aplicado.
- Gates: 3 FALHA (operacional). Demais PASSAM.
- Veredito: **BUG #16 FALSE POSITIVE** — robustez operacional; limite global recomendado.

### BUG #17 (B9): PDV com http:// para qualquer host, sem fuses e confiando no servidor

- Fase 0/1: `pdv/src/main/config.js:28` aceita `http:` para qualquer host; sem fuses no `pdv/electron-builder.yml`; a configuração de impressora de rede vem do servidor. Pré-condições: alguém digitar um endereço `http://` público (operador), ter acesso local à conta do Windows (que já decifra a sessão DPAPI) ou controlar o servidor que o PDV usa.
- Fase 2: nenhuma das três é controlável por um atacante remoto sem outro passo. Fase 3: com as pré-condições, roubo de login em rede aberta; execução local (que o usuário do Windows já tem); TCP para a rede da loja só com bytes de cupom.
- Fase 4: leitura do código (`ipc.js:356-367`, `index.js:190-224`); negativa: as URLs externas só abrem com as regex ancoradas e a janela nega navegação e popups (leitura).
- Fase 5: 1-1a validação só do esquema; 2 sandbox, contextIsolation e CSP corretos; 3 não reproduzido em execução (Electron não aberto nesta fase); 4 configuração do operador; 5-6 n/a; 7 contrato do Electron: RunAsNode exige acesso local; 8 configuração interna; 9 padrão de risco, não vulnerabilidade; 10 n/a; 11 teórico; 12 defesa em profundidade; 13 aplicado.
- Gates: 2 FALHA; 3 FALHA; 4 FALHA para a parte do TCP (sem prova executável). Demais PASSAM.
- Veredito: **BUG #17 FALSE POSITIVE** — endurecimento do PDV, para uma versão futura.

### BUG #18 (B10): armadilhas para código futuro (sharp-edges)

- Fase 0/1: `lojaDoUsuario` aceita qualquer `X-Loja` para papel sem loja (`api/src/services/loja.service.js:53`); segredos do Mercado Pago sem mínimo; `lerState` aceita segredo vazio; `ehProducao` com texto exato; `limit: NaN`; cifra sem AAD; `exigirPapel('DONO')` deixando o ADMIN.
- Fase 2: nenhuma alcançável hoje: toda rota com `lojaDaEquipe` tem `exigirPapel` que exclui o ENTREGADOR (matriz: 0 casos), os segredos são do operador, a conferência de configuração roda antes do `lerState`, os limites vêm do código. Fase 3: nenhum hoje.
- Fase 4: provas pela matriz (entregador recebe 403 em todas as rotas de loja, `01-matriz.json`) e pela leitura. Sem prova executável positiva (não há caminho atual); a negativa é a própria matriz.
- Fase 5: 1-1a as rotas atuais validam antes; 2 sim; 3 sem caminho; 4 fontes confiáveis; 5-6 n/a; 7 contratos documentados no `sharp-edges`; 8 configuração interna; 9 padrões, não vulnerabilidades; 10 n/a; 11 teórico; 12 armadilhas de defesa em profundidade; 13 aplicado.
- Gates: 2 FALHA; 3 FALHA; 4 FALHA (sem caminho para provar).
- Veredito: **BUG #18 FALSE POSITIVE** — armadilhas; endurecimento barato recomendado (principalmente `lojaDoUsuario` só para o ADMIN).

### BUG #19 (B11): webhook com corpo não assinado e deduplicação pelo id do corpo

- Fase 0/1: `api/src/services/pagamento.service.js:1294-1338`: `type`, `action`, `user_id` e `corpo.id` fora da assinatura; deduplicação pelo `corpo.id`. Pré-condição: uma notificação válida capturada (10 min).
- Fase 2: com a captura, o atacante reenvia com outro `id`; a API reconsulta o pagamento no Mercado Pago e concilia (idempotente); o "desvinculado" exige 401/403 do Mercado Pago. Fase 3: só consultas extras; nenhum efeito no pedido, na conexão nem em alertas.
- Fase 4: `08-mercadopago.json` (20 reenvios = 20 consultas, status, impressões e número do dia iguais; "deauthorized" forjado não desconecta; `user_id` desconhecido ignorado). Negativa: assinatura errada, vencida ou de outro `data.id` = 401 (mesmo arquivo).
- Fase 5: 1-1a a assinatura cobre o `data.id`, que é o que importa; 2 reconsulta no Mercado Pago; 3 confirmado sem efeito; 4 entrada capturada; 5 janela de 10 min; 6 n/a; 7 contrato do Mercado Pago: só o manifesto é assinado; 8 n/a; 9 reproduzido; 10 n/a; 11 sem impacto; 12 a reconsulta é o controle primário e funciona; 13 aplicado.
- Gates: 3 FALHA (sem impacto). Demais PASSAM.
- Veredito: **BUG #19 FALSE POSITIVE** — sem efeito; deduplicar por `x-request-id` + `data.id` é higiene.

## Resumo geral

- Contagem: 7 TRUE POSITIVES, 13 FALSE POSITIVES (contando 15a e 15b separados).
- TRUE POSITIVES: #1 DoS pré-autenticação do Socket.IO (crítica); #2 base de clientes aberta à equipe de qualquer loja (alta); #3 cota de SMS esgotável (média); #4 login sem limite por conta (média); #5 estoque preso por Pix (média); #10 enumeração de telefones (baixa); #15b imagem de anúncio fora do ar (baixa).
- FALSE POSITIVES (ficam como endurecimento ou configuração, não como vulnerabilidade): #6 X-Forwarded-For só sem proxy; #7 variáveis de teste e revisor (configuração e conta de demonstração); #8 cupom com a opção desligada (configuração); #9 byte nulo (robustez); #11 sessões que sobrevivem (exige token roubado); #12 push (exige token vazado); #13 state do OAuth (exige vazamento); #14 bcrypt (configuração); #15a EXIF (dado do próprio dono); #16 spam de solicitações (operacional); #17 PDV (pré-condições locais ou do operador); #18 armadilhas sem caminho; #19 webhook sem efeito.
- Cadeias reavaliadas: #13 + um vazamento do `state` (ex.: captura de tela ou histórico compartilhado) seria grave: por isso ele sobe na ordem do endurecimento. #2 + #10 continua: descobrir quem tem conta e obter os dados pela equipe de qualquer loja.
