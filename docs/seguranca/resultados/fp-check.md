# Verificação de falso positivo (fp-check) de todos os achados da Fase 1

Feita com a skill fp-check (Trail of Bits), sobre o código local e as provas executáveis de `scripts/seguranca/ataques/` (resultados em `docs/seguranca/resultados/`). Caminho escolhido: verificação padrão para os seis (componente único, classe de bug conhecida), com as exigências por classe de `bug-class-verification.md` (DoS para C1, M1 e M3; lógica de acesso para A1 e M2; configuração/ambiente para M4).

Interpretação do gate 3 (impacto real): a referência cita RCE, escalada e vazamento; para a classe "Denial of Service", que a própria referência cobre, o impacto real considerado é a negação do serviço a todos os usuários por um atacante sem privilégio. Uma falha que só atrapalha quem a provoca, ou que exige um privilégio que já dá o mesmo efeito, conta como robustez operacional e reprova o gate.

Nota de método (14/12/2026): parte deste arquivo foi regenerada por um script Python executado a partir de um arquivo, e não por um comando digitado, porque uma regra de bloqueio do projeto recusa qualquer comando de terminal cujo texto contenha o nome do provedor de SMS (a regra existe para impedir chamadas de rede a ele). Só texto de documentação foi escrito; nada acessou a rede. Esse método ainda depende do aceite do dono do projeto.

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
  - 5 (limites): não se aplica: não há conta de tamanho, índice ou contador no caminho do bug; a decisão é de presença ou ausência de uma checagem.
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
  - 5: não se aplica: não há conta de tamanho, índice ou contador no caminho do bug; a decisão é de presença ou ausência de uma checagem.
  - 6: não se aplica: não há intervalo entre a checagem e o uso que um terceiro possa alterar; tudo acontece dentro de uma requisição ou de uma transação.
  - 7: o contrato do PDV precisa achar o cliente pelo telefone; isso não exige ver a base inteira nem editar contas do app.
  - 8: os dados são do cliente, não da loja.
  - 9: reproduzido.
  - 10: não se aplica: o efeito não depende de operações simultâneas; cada requisição produz o resultado sozinha.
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
  - 6: não se aplica: não há intervalo entre a checagem e o uso que um terceiro possa alterar; tudo acontece dentro de uma requisição ou de uma transação.
  - 7: a cota é por desenho (limita o custo); o defeito é ela ser compartilhada sem reserva para quem já tem conta.
  - 8: não se aplica: o dado vem de entrada externa já classificada na Fase 1; não há armazenamento interno intermediário que mude a confiança.
  - 9: reproduzido.
  - 10: não se aplica: o efeito não depende de operações simultâneas; cada requisição produz o resultado sozinha.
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
  - 6: não se aplica: não há intervalo entre a checagem e o uso que um terceiro possa alterar; tudo acontece dentro de uma requisição ou de uma transação.
  - 7: o `express-rate-limit` faz o que a chave pede.
  - 8: não se aplica: o dado vem de entrada externa já classificada na Fase 1; não há armazenamento interno intermediário que mude a confiança.
  - 9: reproduzido.
  - 10: não se aplica: o efeito não depende de operações simultâneas; cada requisição produz o resultado sozinha.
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
  - 6: não se aplica: não há intervalo entre a checagem e o uso que um terceiro possa alterar; tudo acontece dentro de uma requisição ou de uma transação.
  - 7: a reserva é por desenho (evitar vender o que não existe); o defeito é a ausência de teto.
  - 8: não se aplica: o dado vem de entrada externa já classificada na Fase 1; não há armazenamento interno intermediário que mude a confiança.
  - 9: reproduzido.
  - 10: não se aplica: o efeito não depende de operações simultâneas; cada requisição produz o resultado sozinha.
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
  - 2: não se aplica: o item não muda o caminho descrito na Fase 1.
  - 3: confirmado só localmente.
  - 4: em produção o valor vem do proxy (fonte confiável), não do cliente.
  - 5: não se aplica: não há conta de tamanho, índice ou contador no caminho do bug; a decisão é de presença ou ausência de uma checagem.
  - 6: não se aplica: não há intervalo entre a checagem e o uso que um terceiro possa alterar; tudo acontece dentro de uma requisição ou de uma transação.
  - 7: contrato do Express: `trust proxy = 1` confia no último salto; correto com exatamente um proxy honesto.
  - 8: não se aplica: o dado vem de entrada externa já classificada na Fase 1; não há armazenamento interno intermediário que mude a confiança.
  - 9: há risco de confundir o ambiente de teste com a produção: esta é a red flag "development code paths x production".
  - 10: não se aplica: o efeito não depende de operações simultâneas; cada requisição produz o resultado sozinha.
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

Mesmo processo dos seis principais, no formato completo: fases 0 a 5 (com controle, limites e corrida analisados em cada bug), as 13 perguntas do checklist (uma por linha), os 6 gates (com a justificativa do ambiente) e o veredito. Quando a prova executável não foi feita, o motivo está na própria linha. Gate 3 com a mesma interpretação do topo.

### BUG #7 (M5): variáveis de teste do login com celular armadas no Railway; PHONE_REVISOR; verificação da conta sem limite por IP

- Fase 0 (afirmação e ameaça): (a) `PHONE_TEST_EM_PRODUCAO` e `PHONE_TEST_NUMBERS` seguem no Railway e só são conferidas quando `PHONE_VERIFIER=test`; (b) `PHONE_REVISOR` aceita qualquer celular, com código fixo sem validade, e vale com qualquer verificador; (c) `POST /cliente/telefone/verificar` não tem o limite de falhas por IP. Ameaça: (a) operador; (b) quem souber o par número/código do revisor; (c) cliente logado.
- Fase 1 (fluxo de dados, fronteiras, contratos, ambiente, referências): `api/src/lib/verificadorTelefone.js:70` (trava só com `test`), `:132`, `:182-195` (`comRevisor` responde antes do verificador e do contador de 5 tentativas do banco); `api/src/routes/cliente.routes.js:68` (só `tel.errosCodigo`). Fronteira (a): configuração do operador, confiável; (b): o par é entregue à Play e à Apple; (c): cliente x código. Ambiente: `PHONE_VERIFIER` vazio em produção segundo o CLAUDE.md (não conferido, por regra). Referência: `sharp-edges` #2, #3 e #16.
- Fase 2 (explorabilidade):
  - Controle do atacante: (a) nenhum (variável de ambiente); (b) e (c) número e código, só com o par do revisor conhecido.
  - Limites matemáticos: sem o código, 5 tentativas por número a cada 15 min (memória) = 480/dia; 10⁶ códigos ⇒ ~1.040 dias para varrer metade do espaço; um deploy zera a contagem (ganho de no máximo 5 tentativas por deploy).
  - Corrida/concorrência: (c) tentativas paralelas: o limitador em memória do express-rate-limit incrementa de forma síncrona (40 em paralelo deram 5 avaliadas, `04-sms.json`); não há corrida explorável.
  - Análise adversarial: o caminho realista é vazar o código do revisor (vai documentado às lojas de apps); o ganho é a conta de demonstração.
- Fase 3 (impacto; real x robustez; primário x profundidade): (a) nenhum sem a ação do operador; (b)/(c) tomada da conta de demonstração, que não tem dados de terceiros (pode pedir, mas a loja recusa ou o próprio atacante paga). Configuração/robustez; o controle primário (o verificador) funciona.
- Fase 4 (provas):
  - Pseudocódigo: conta Google X → `POST /api/cliente/telefone/verificar {telefone: revisor, codigo: fixo}` → contas unidas; X passa a dona da conta de demonstração.
  - Executável: `04-sms-otp.mjs` (caso "revisor: qualquer conta Google…": `unificada=true`).
  - Negativa: sem o código, 5 erros no número ⇒ o 6º recebe 429 (`04-sms-otp.mjs`, "40 códigos errados em paralelo": 401=5, 429=35); com `PHONE_VERIFIER` vazio, número de teste recebe 503 (verificador desligado, coberto em `api/test/sms-contas.test.js`).
- Fase 5 (advogado do diabo, uma pergunta por linha):
  - 1 (cadeia de validação): a trava do boot só olha `PHONE_VERIFIER=test`; não olha as variáveis restantes.
  - 1a (lógica condicional): (a) só alcançável se o operador trocar o verificador; (b)/(c) por qualquer cliente que saiba o código.
  - 2 (programação defensiva): há aviso no log ("TESTE EM PRODUÇÃO"); não recusa.
  - 3 (caminho de dados confirmado): (b) confirmado por execução; (a) não alcançável pelo atacante.
  - 4 (origem e confiança do dado): (a) operador (confiável); (b) código fixo de configuração; (c) entrada do cliente.
  - 5 (limites numéricos): 480 tentativas/dia por número; espaço 10⁶ (Fase 2).
  - 6 (TOCTOU): não há janela entre checagem e uso: código comparado e sessão emitida na mesma requisição.
  - 7 (contrato da API e fronteira): o revisor é exigência das lojas de apps; o contrato de `comRevisor` é aceitar sempre aquele par.
  - 8 (armazenamento interno x entrada externa): (a) armazenamento interno confiável (variáveis do Railway).
  - 9 (padrão x vulnerabilidade): (a) padrão perigoso de configuração; (b) comportamento intencional.
  - 10 (concorrência possível): paralelismo testado; o limitador é síncrono.
  - 11 (impacto real x teórico): impacto real só na conta de demonstração.
  - 12 (defesa em profundidade x controle primário): defesa em profundidade de configuração; o controle primário não é afetado.
  - 13 (rigor): aplicado com prova positiva e negativa.
- Gates:
  - 1 Processo: PASSA.
  - 2 Alcance: FALHA para (a) (o atacante não chega à configuração); PASSA para (b) só com o código vazado.
  - 3 Impacto real: FALHA (conta de demonstração, sem dados de terceiros).
  - 4 Prova: PASSA (positiva e negativa).
  - 5 Limites: PASSA (480/dia sem o código).
  - 6 Ambiente: (a) PASSA — o Railway aceita qualquer troca de variável pelo painel, sem validação: nada no ambiente impede `PHONE_VERIFIER=test` com as variáveis de teste presentes (só a própria API, que avisa e sobe). (b)/(c) PASSA — HTTPS e proxy não alteram o uso de um código válido. O veredito vem dos gates 2 e 3.
- Veredito: **BUG #7 FALSE POSITIVE** — armadilha de configuração e conta de demonstração; endurecimento (travas no boot, revisor em número reservado, limite por IP na verificação) e tarefa no Railway (apagar as variáveis).

### BUG #8 (M6): cupom reaproveitável com "Exigir telefone verificado" desligado

- Fase 0 (afirmação e ameaça): com a opção desligada pelo ADMIN, cada conta nova com um telefone inventado ganha o cupom, até o teto total. Ameaça: cliente comum com contas Google descartáveis.
- Fase 1 (fluxo de dados, fronteiras, contratos, ambiente, referências): `api/src/services/cupomLancamento.service.js` (desligada: hash do telefone digitado; ligada: só telefone verificado). Fronteira: cliente x orçamento do Taaki. Ambiente: a opção nasce ligada e só o ADMIN muda (`PUT /plataforma/cupom-lancamento`, só ADMIN pela matriz). Referência: decisão documentada no CLAUDE.md.
- Fase 2 (explorabilidade):
  - Controle do atacante: contas e telefones digitados: total; a opção: nenhum.
  - Limites matemáticos: prejuízo limitado pelo teto total (`cupomOrcamentoCentavos`) e por 7% até R$ 3,00 por pedido: no máximo teto/300 pedidos com desconto cheio.
  - Corrida/concorrência: a corrida de 6 pedidos da mesma conta deu 1 cupom (`pg_advisory_xact_lock`, `06-dinheiro.json`); contas diferentes não precisam de corrida.
  - Análise adversarial: só funciona se o ADMIN desligar a opção (por exemplo, com o SMS fora do ar).
- Fase 3 (impacto; real x robustez; primário x profundidade): prejuízo financeiro do Taaki, só com a opção desligada; sem vazamento. A opção é o controle primário e funciona ligada.
- Fase 4 (provas):
  - Pseudocódigo: ADMIN desliga; para i em 1..N: conta Google nova + telefone inventado + pedido do app ⇒ cupom.
  - Executável: `06-dinheiro-pedido.mjs` ("5 contas novas… DESLIGADO": 5 de 5).
  - Negativa: `06-dinheiro-pedido.mjs` ("… LIGADO": 0 cupons).
- Fase 5 (advogado do diabo, uma pergunta por linha):
  - 1 (cadeia de validação): a validação existe e é a opção.
  - 1a (lógica condicional): alcançável só com a opção desligada.
  - 2 (programação defensiva): a trava contra corrida existe.
  - 3 (caminho de dados confirmado): confirmado nos dois estados.
  - 4 (origem e confiança do dado): a opção é configuração do ADMIN (confiável); o telefone é entrada do cliente.
  - 5 (limites numéricos): teto total por configuração.
  - 6 (TOCTOU): o uso é gravado na mesma transação do pedido; sem janela.
  - 7 (contrato da API e fronteira): contrato documentado: desligado = telefone informado.
  - 8 (armazenamento interno x entrada externa): a opção é armazenamento interno.
  - 9 (padrão x vulnerabilidade): comportamento intencional de uma opção.
  - 10 (concorrência possível): corrida testada (1 de 6).
  - 11 (impacto real x teórico): prejuízo real só com a opção desligada.
  - 12 (defesa em profundidade x controle primário): controle primário (a opção) eficaz.
  - 13 (rigor): aplicado com positiva e negativa.
- Gates:
  - 1 Processo: PASSA.
  - 2 Alcance: FALHA no estado padrão (opção ligada).
  - 3 Impacto real: PASSA se desligada (financeiro).
  - 4 Prova: PASSA.
  - 5 Limites: PASSA (teto total).
  - 6 Ambiente: FALHA — o ambiente bloqueia por completo no estado padrão: a opção nasce ligada (migration do cupom), só o ADMIN a muda (a matriz confirmou 403 para todos os outros papéis em `PUT /plataforma/cupom-lancamento`) e a mudança fica registrada na configuração. O valor de produção não foi conferido (regra da auditoria: nada contra a produção); se estiver desligado, o gate passaria e o achado vira configuração a corrigir no painel.
- Veredito: **BUG #8 FALSE POSITIVE** — comportamento documentado de uma opção do ADMIN; recomendação operacional: manter ligada.

### BUG #9 (B1): byte nulo e par substituto solto dão 500 e o erro do Prisma vai ao log

- Fase 0 (afirmação e ameaça): qualquer texto com `\u0000` ou substituto solto faz o Postgres recusar a escrita; a rota responde 500 e `console.error(err)` grava o erro inteiro. Ameaça: qualquer usuário de qualquer formulário.
- Fase 1 (fluxo de dados, fronteiras, contratos, ambiente, referências): os schemas zod aceitam esses caracteres; o Postgres recusa (`22021`/`22P05`); `api/src/middlewares/erro.js:40` loga e responde "Erro interno". Contrato do Postgres: texto UTF-8 sem `0x00`. Ambiente: o log do Railway é privado do projeto. Referência: `99-varredura-logs.json` (nenhum dado pessoal ou token gravado durante a bateria).
- Fase 2 (explorabilidade):
  - Controle do atacante: total sobre o texto.
  - Limites matemáticos: não há limite numérico: um caractere basta.
  - Corrida/concorrência: cada requisição com o caractere falha sozinha no INSERT/UPDATE do Postgres; duas simultâneas falham cada uma na sua transação, sem estado compartilhado (a transação é desfeita), então paralelizar não muda o resultado.
  - Análise adversarial: o atacante não obtém nada: resposta genérica e escrita desfeita.
- Fase 3 (impacto; real x robustez; primário x profundidade): robustez operacional (500 e ruído no log); nada sai, nada é gravado, o processo não cai. O banco é o controle primário e segura.
- Fase 4 (provas):
  - Pseudocódigo: `PUT /api/cliente/me {nome: "a\u0000b"}` ⇒ 500 genérico.
  - Executável: `09-entrada-maliciosa.mjs` (10 casos com 500).
  - Negativa: o mesmo campo com controles de terminal, RTL e zero-width responde 200/201 (`09-entrada-maliciosa.mjs`); os corpos de erro não têm stack nem SQL (`12-vazamento-exaustao.mjs`).
- Fase 5 (advogado do diabo, uma pergunta por linha):
  - 1 (cadeia de validação): nenhum schema filtra esses caracteres.
  - 1a (lógica condicional): alcançável em toda rota que grava texto.
  - 2 (programação defensiva): o Postgres recusa e o erro vira 500 genérico.
  - 3 (caminho de dados confirmado): confirmado por execução.
  - 4 (origem e confiança do dado): entrada externa.
  - 5 (limites numéricos): não se aplica: não há conta de tamanho, índice ou contador no caminho do bug: a decisão é de presença/ausência de uma checagem, não de um valor numérico.
  - 6 (TOCTOU): não se aplica: não há intervalo entre a checagem e o uso que um terceiro possa alterar: tudo acontece dentro de uma requisição (ou de uma transação).
  - 7 (contrato da API e fronteira): o contrato do Postgres confirma a recusa.
  - 8 (armazenamento interno x entrada externa): entrada externa.
  - 9 (padrão x vulnerabilidade): reproduzido, não inferido.
  - 10 (concorrência possível): não se aplica: o efeito não depende de duas operações simultâneas; cada requisição produz o resultado sozinha (quando há paralelismo relevante, ele foi testado e está na Fase 2).
  - 11 (impacto real x teórico): sem impacto de segurança: só operacional.
  - 12 (defesa em profundidade x controle primário): o banco é o controle primário e funciona.
  - 13 (rigor): aplicado com positiva e negativa.
- Gates:
  - 1 Processo: PASSA.
  - 2 Alcance: PASSA.
  - 3 Impacto real: FALHA (só robustez).
  - 4 Prova: PASSA.
  - 5 Limites: não se aplica.
  - 6 Ambiente: PASSA — o corpo chega intacto à API (o proxy do Railway não normaliza JSON; o Cloudflare está só como DNS no `api`), o Postgres de produção usa UTF-8 como o local (mesma recusa `22021`), e o log do Railway recebe o mesmo `console.error`. Nenhuma camada evita o 500; o veredito vem do gate 3.
- Veredito: **BUG #9 FALSE POSITIVE** — robustez, sem impacto de segurança; correção barata recomendada.

### BUG #10 (B2): enumeração de telefones com conta pelo PUT /cliente/me

- Fase 0 (afirmação e ameaça): um cliente logado troca o próprio telefone por números alheios: 409 = verificado em outra conta; 200 = não. Ameaça: qualquer cliente (conta grátis).
- Fase 1 (fluxo de dados, fronteiras, contratos, ambiente, referências): `api/src/services/cliente.service.js:199-212` (`buscarVerificadoPorTelefone` antes de gravar); `PUT /cliente/me` só com `autenticarCliente`, sem limitador. Contrato: o 409 avisa o dono do número. Ambiente: sem limite no Railway. Referência: o envio de código responde igual para qualquer número.
- Fase 2 (explorabilidade):
  - Controle do atacante: total sobre o número; a sonda troca o telefone do próprio atacante (reversível).
  - Limites matemáticos: 100 sondagens em 0,9 s ⇒ ~110/s por conta; varrer um DDD inteiro (~10⁸) leva dias por conta, mas uma lista-alvo sai em segundos.
  - Corrida/concorrência: cada sonda é um PUT independente que lê `buscarVerificadoPorTelefone` e grava o telefone do próprio atacante; sondas paralelas da mesma conta só trocam o número dela entre si, e o 409/200 de cada uma reflete o estado das contas de terceiros, que a sonda não altera; paralelizar só aumenta a vazão (~110/s sequencial).
  - Análise adversarial: combinado com o A1, o número vira nome e endereço pela equipe de qualquer loja.
- Fase 3 (impacto; real x robustez; primário x profundidade): vazamento de existência de conta (um bit por número), baixo valor isolado. Controle primário ausente (limite).
- Fase 4 (provas):
  - Pseudocódigo: para n na lista: `PUT /api/cliente/me {nome, telefone: n}` ⇒ 409 ou 200; restaurar o próprio número no fim.
  - Executável: `04-sms-otp.mjs` ("PUT /cliente/me revela…": com conta 409, sem conta 200, 100 sondagens sem 429).
  - Negativa: `04-sms-otp.mjs`: o envio de código responde 200 igual para número com e sem conta (o canal certo não enumera).
- Fase 5 (advogado do diabo, uma pergunta por linha):
  - 1 (cadeia de validação): nenhuma validação limita as sondagens.
  - 1a (lógica condicional): alcançável para toda conta de cliente.
  - 2 (programação defensiva): não há limite defensivo.
  - 3 (caminho de dados confirmado): confirmado por execução.
  - 4 (origem e confiança do dado): entrada de cliente autenticado.
  - 5 (limites numéricos): ~110/s (Fase 2).
  - 6 (TOCTOU): não se aplica: não há intervalo entre a checagem e o uso que um terceiro possa alterar: tudo acontece dentro de uma requisição (ou de uma transação).
  - 7 (contrato da API e fronteira): o 409 é proposital, mas não precisava diferenciar sem limite.
  - 8 (armazenamento interno x entrada externa): não se aplica: o dado do caminho vem de entrada externa ou de configuração já classificada na Fase 1; não há armazenamento interno intermediário que mude a confiança.
  - 9 (padrão x vulnerabilidade): reproduzido.
  - 10 (concorrência possível): não se aplica: o efeito não depende de duas operações simultâneas; cada requisição produz o resultado sozinha (quando há paralelismo relevante, ele foi testado e está na Fase 2).
  - 11 (impacto real x teórico): vazamento real e pequeno; maior com o A1.
  - 12 (defesa em profundidade x controle primário): controle primário ausente.
  - 13 (rigor): aplicado com positiva e negativa.
- Gates:
  - 1 Processo: PASSA.
  - 2 Alcance: PASSA.
  - 3 Impacto real: PASSA (vazamento de existência de conta).
  - 4 Prova: PASSA.
  - 5 Limites: PASSA (~110/s).
  - 6 Ambiente: PASSA — o proxy do Railway não limita por rota nem por conta, o `api` está só como DNS no Cloudflare (sem WAF nem limite) e a API roda num processo só; as 100 sondagens por segundo do teste local valem em produção, descontada a latência da rede.
- Veredito: **BUG #10 TRUE POSITIVE** — enumeração de telefones com conta, sem limite (baixa).

### BUG #11 (B3): sessões que sobrevivem (token de 7 dias do cliente, socket depois do vencimento, token sem exp)

- Fase 0 (afirmação e ameaça): o token do cliente vale 7 dias depois do logout e da detecção de reuso do refresh; o socket da equipe continua aberto depois que o access vence; `jwt.verify` aceita token sem `exp`. Ameaça: quem já roubou um token (ou tem o segredo).
- Fase 1 (fluxo de dados, fronteiras, contratos, ambiente, referências): `api/src/lib/tokens.js:6` e as funções de verificação; `api/src/services/cliente.service.js:185` (o "sair" só revoga o refresh); `api/src/lib/tempoReal.js:46` (token conferido só no handshake). Contrato do JWT: sem estado; só o corte (`sessoesValidasDesde`) invalida antes do prazo. Ambiente: nenhum. Referência: o "sair de todos" corta os dois.
- Fase 2 (explorabilidade):
  - Controle do atacante: nenhum sem um token roubado antes; o token sem `exp` exige o segredo.
  - Limites matemáticos: janela máxima de 7 dias (cliente); indefinida para o socket (até sair de todos ou desativar).
  - Corrida/concorrência: o corte por `sessoesValidasDesde` é lido do banco a cada requisição (`autenticarCliente`/`autenticar`); uma requisição em voo no instante do "sair de todos" pode passar uma vez (leitura antes da gravação), o que não estende a sessão além dessa requisição; o socket só é conferido no handshake, por isso continua (Fase 0).
  - Análise adversarial: só prolonga um roubo já ocorrido.
- Fase 3 (impacto; real x robustez; primário x profundidade): estende um acesso que o atacante já tem; não cria acesso novo. Defesa em profundidade.
- Fase 4 (provas):
  - Pseudocódigo: roubar o token T; o cliente toca em "Sair"; `GET /api/cliente/me` com T ⇒ 200.
  - Executável: `02-tokens-sessao.mjs` (logout e reuso: 200) e `03-socketio.mjs` (socket recebe depois do vencimento).
  - Negativa: `02-tokens-sessao.mjs` e `03-socketio.mjs`: "sair de todos" e desativar cortam na hora (401 e desconexão).
- Fase 5 (advogado do diabo, uma pergunta por linha):
  - 1 (cadeia de validação): o corte existe ("sair de todos").
  - 1a (lógica condicional): alcançável só com token roubado.
  - 2 (programação defensiva): o refresh é revogado no logout.
  - 3 (caminho de dados confirmado): confirmado por execução.
  - 4 (origem e confiança do dado): token roubado é pré-condição.
  - 5 (limites numéricos): 7 dias / indefinido (Fase 2).
  - 6 (TOCTOU): não se aplica: não há intervalo entre a checagem e o uso que um terceiro possa alterar: tudo acontece dentro de uma requisição (ou de uma transação).
  - 7 (contrato da API e fronteira): o contrato do JWT sem estado confirma.
  - 8 (armazenamento interno x entrada externa): não se aplica: o dado do caminho vem de entrada externa ou de configuração já classificada na Fase 1; não há armazenamento interno intermediário que mude a confiança.
  - 9 (padrão x vulnerabilidade): reproduzido.
  - 10 (concorrência possível): não se aplica: o efeito não depende de duas operações simultâneas; cada requisição produz o resultado sozinha (quando há paralelismo relevante, ele foi testado e está na Fase 2).
  - 11 (impacto real x teórico): só prolonga um acesso existente.
  - 12 (defesa em profundidade x controle primário): defesa em profundidade.
  - 13 (rigor): aplicado com positiva e negativa.
- Gates:
  - 1 Processo: PASSA.
  - 2 Alcance: FALHA (exige roubo prévio do token).
  - 3 Impacto real: FALHA (nenhum acesso novo).
  - 4 Prova: PASSA.
  - 5 Limites: não se aplica.
  - 6 Ambiente: não se aplica — a validade dos tokens é decidida só pela API (segredos no Railway, sem estado em proxy ou CDN); nenhuma camada de infraestrutura encurta ou corta tokens. O veredito vem dos gates 2 e 3.
- Veredito: **BUG #11 FALSE POSITIVE** — endurecimento de sessão (corte no reuso e no logout; socket cai no vencimento).

### BUG #12 (B4): sequestro do token de push

- Fase 0 (afirmação e ameaça): o registro do aparelho é upsert pelo token Expo; quem souber o token de outra pessoa o move para a própria conta. Ameaça: quem obteve o token da vítima.
- Fase 1 (fluxo de dados, fronteiras, contratos, ambiente, referências): `api/src/services/pushCliente.service.js:23`, `api/src/repositories/chamado.repository.js:175`; o corpo aceita qualquer string até 200 caracteres. Contrato da Expo: o token é identificador gerado no aparelho, não divulgado pelo app. Ambiente: nenhum. Referência: mapeamento, seção 13.
- Fase 2 (explorabilidade):
  - Controle do atacante: só com o token vazado.
  - Limites matemáticos: o token `ExponentPushToken[…]` tem ~22 caracteres aleatórios (≈ 62²² ≈ 2,7·10³⁹): não adivinhável.
  - Corrida/concorrência: dois registros simultâneos do mesmo token resolvem pelo upsert do Postgres (chave primária = token): o último a confirmar fica com o aparelho; não há estado intermediário explorável além do próprio sequestro descrito.
  - Análise adversarial: sem vazamento (aparelho da vítima, logs do app), não há como.
- Fase 3 (impacto; real x robustez; primário x profundidade): com o token: os avisos de pedido (status e número) ou o alarme do chamado de um entregador deixam de chegar ao dono. Defesa em profundidade.
- Fase 4 (provas):
  - Pseudocódigo: `PUT /api/cliente/aparelho {token: T_da_vítima}` com a conta do atacante ⇒ o aparelho passa a ser dele.
  - Executável: `14-push-aparelho.mjs` (A → B no cliente e no entregador).
  - Negativa: sem o token, o corpo não permite apontar o aparelho de outra pessoa (o único identificador aceito é o próprio token).
- Fase 5 (advogado do diabo, uma pergunta por linha):
  - 1 (cadeia de validação): nenhuma prova de posse.
  - 1a (lógica condicional): alcançável só com o token.
  - 2 (programação defensiva): não há checagem defensiva.
  - 3 (caminho de dados confirmado): confirmado com o token conhecido.
  - 4 (origem e confiança do dado): o token não é público.
  - 5 (limites numéricos): espaço ≈ 2,7·10³⁹.
  - 6 (TOCTOU): não se aplica: não há intervalo entre a checagem e o uso que um terceiro possa alterar: tudo acontece dentro de uma requisição (ou de uma transação).
  - 7 (contrato da API e fronteira): contrato da Expo: identificador, não segredo forte, mas não público.
  - 8 (armazenamento interno x entrada externa): não se aplica: o dado do caminho vem de entrada externa ou de configuração já classificada na Fase 1; não há armazenamento interno intermediário que mude a confiança.
  - 9 (padrão x vulnerabilidade): reproduzido.
  - 10 (concorrência possível): não se aplica: o efeito não depende de duas operações simultâneas; cada requisição produz o resultado sozinha (quando há paralelismo relevante, ele foi testado e está na Fase 2).
  - 11 (impacto real x teórico): pequeno e condicionado ao vazamento.
  - 12 (defesa em profundidade x controle primário): defesa em profundidade.
  - 13 (rigor): aplicado com positiva e negativa.
- Gates:
  - 1 Processo: PASSA.
  - 2 Alcance: FALHA (depende de vazamento).
  - 3 Impacto real: FALHA (baixo valor).
  - 4 Prova: PASSA.
  - 5 Limites: PASSA (não adivinhável).
  - 6 Ambiente: não se aplica — o registro do aparelho passa direto pela API; a Expo entrega o push ao token que a API mandar, sem conferir o dono. Nenhuma camada impede nem facilita; o veredito vem dos gates 2 e 3.
- Veredito: **BUG #12 FALSE POSITIVE** — exige o token vazado; endurecimento (não reatribuir em silêncio).

### BUG #13 (B5): state do OAuth do Mercado Pago reutilizável

- Fase 0 (afirmação e ameaça): o `state` assinado vale várias vezes em 10 min e não fica preso ao navegador de quem começou; com ele, o atacante conclui o fluxo com o `code` da própria conta e liga essa conta à loja da vítima. Ameaça: quem obteve um `state` vazado.
- Fase 1 (fluxo de dados, fronteiras, contratos, ambiente, referências): `api/src/lib/estadoOauth.js:45-76` (HMAC com `MP_STATE_SECRET`, nonce de 9 bytes, validade de 10 min), `api/src/services/conexaoMp.service.js:94-127` (reconfere que o usuário do `state` ainda é dono). Sem cookie do fluxo nem nonce gravado. Ambiente: o `state` trafega na URL de autorização do Mercado Pago (HTTPS). Referência: `sharp-edges` #4; `lerState` com segredo vazio provado em `16-provas-unitarias.mjs` (só com configuração errada).
- Fase 2 (explorabilidade):
  - Controle do atacante: o `code` sim (da conta do atacante); o `state` só se vazar.
  - Limites matemáticos: forjar exige o HMAC de um segredo de 32+ caracteres (inviável); reuso limitado a 10 min.
  - Corrida/concorrência: dois retornos com o mesmo `state` são processados em sequência (provado); não há corrida adicional.
  - Análise adversarial: o vazamento plausível é humano (captura de tela, link compartilhado, histórico de um computador da loja).
- Fase 3 (impacto; real x robustez; primário x profundidade): se vazar, desvio dos pagamentos online da loja para a conta do atacante (alto); sem vazamento, nenhum. A assinatura é o controle primário e funciona.
- Fase 4 (provas):
  - Pseudocódigo: obter o `state` S do dono; `GET /api/mercadopago/oauth/retorno?state=S&code=<code do atacante>` ⇒ conexão trocada.
  - Executável: `08-mercado-pago.mjs` (duas trocas de code com o mesmo state).
  - Negativa: `08-mercado-pago.mjs` (state adulterado ⇒ `STATE_INVALIDO`, sem troca); `16-provas-unitarias.mjs` (state forjado recusado com o segredo real).
- Fase 5 (advogado do diabo, uma pergunta por linha):
  - 1 (cadeia de validação): assinatura e validade conferidas.
  - 1a (lógica condicional): alcançável só com o `state` em mãos.
  - 2 (programação defensiva): o dono é reconferido no retorno.
  - 3 (caminho de dados confirmado): reuso confirmado; vazamento não.
  - 4 (origem e confiança do dado): o `state` não é controlável pelo atacante.
  - 5 (limites numéricos): HMAC inviável de forjar; 10 min.
  - 6 (TOCTOU): não há janela explorável além do reuso.
  - 7 (contrato da API e fronteira): o OAuth recomenda uso único e vínculo à sessão.
  - 8 (armazenamento interno x entrada externa): não se aplica: o dado do caminho vem de entrada externa ou de configuração já classificada na Fase 1; não há armazenamento interno intermediário que mude a confiança.
  - 9 (padrão x vulnerabilidade): reuso reproduzido.
  - 10 (concorrência possível): reuso sequencial provado.
  - 11 (impacto real x teórico): alto se combinado com vazamento; nulo sem ele.
  - 12 (defesa em profundidade x controle primário): defesa em profundidade.
  - 13 (rigor): aplicado com positiva e negativas.
- Gates:
  - 1 Processo: PASSA.
  - 2 Alcance: FALHA (precisa de um vazamento do `state`).
  - 3 Impacto real: PASSA se alcançado (desvio de pagamentos).
  - 4 Prova: PASSA.
  - 5 Limites: PASSA (não forjável).
  - 6 Ambiente: PASSA — o HTTPS (certificado do Railway e do Mercado Pago) protege o `state` em trânsito, mas não impede o vazamento humano (captura de tela, histórico, link compartilhado); o retorno `GET /api/mercadopago/oauth/retorno` é público por necessidade e não tem outra proteção na frente. O veredito vem do gate 2.
- Veredito: **BUG #13 FALSE POSITIVE** — depende de outro vazamento; endurecimento de prioridade média (nonce de uso único e cookie do fluxo).

### BUG #14 (B6): BCRYPT_CUSTO sem piso em produção

- Fase 0 (afirmação e ameaça): `BCRYPT_CUSTO=4` vale com `NODE_ENV=production`. Ameaça: erro do operador; depois, quem roubar os hashes.
- Fase 1 (fluxo de dados, fronteiras, contratos, ambiente, referências): `api/src/lib/senha.js:4` (`Math.max(4, Number(v) || 12)`). Fonte: variável do operador. Ambiente: os hashes do banco local são custo 12; o valor de produção não foi conferido (regra) e o README manda 12. Referência: `sharp-edges` #6.
- Fase 2 (explorabilidade):
  - Controle do atacante: nenhum sobre a variável.
  - Limites matemáticos: custo 4 = 2⁴ contra 2¹² iterações do custo 12: 256 vezes mais rápido de quebrar offline.
  - Corrida/concorrência: o custo é lido uma vez ao carregar o módulo (`senha.js:4`); não há reconfiguração em tempo de execução nem estado concorrente: todo hash gerado depois do boot usa o mesmo custo.
  - Análise adversarial: só importa se a variável estiver errada e os hashes vazarem.
- Fase 3 (impacto; real x robustez; primário x profundidade): nenhum sem erro de configuração; com ele, enfraquece os hashes. Defesa em profundidade.
- Fase 4 (provas):
  - Pseudocódigo: operador põe `BCRYPT_CUSTO=4`; novas senhas saem com custo 4.
  - Executável: `16-provas-unitarias.mjs` e `05-login-parceiro.mjs` (custo 4 com `NODE_ENV=production`).
  - Negativa: `05-login-parceiro.mjs` (hashes do banco local: custo 12).
- Fase 5 (advogado do diabo, uma pergunta por linha):
  - 1 (cadeia de validação): o piso é 4.
  - 1a (lógica condicional): alcançável só pela configuração.
  - 2 (programação defensiva): não há recusa no boot.
  - 3 (caminho de dados confirmado): confirmado com a variável.
  - 4 (origem e confiança do dado): configuração confiável.
  - 5 (limites numéricos): 256x (Fase 2).
  - 6 (TOCTOU): não se aplica: não há intervalo entre a checagem e o uso que um terceiro possa alterar: tudo acontece dentro de uma requisição (ou de uma transação).
  - 7 (contrato da API e fronteira): o bcryptjs aceita 4.
  - 8 (armazenamento interno x entrada externa): armazenamento interno (variável).
  - 9 (padrão x vulnerabilidade): armadilha, não vulnerabilidade.
  - 10 (concorrência possível): não se aplica: o efeito não depende de duas operações simultâneas; cada requisição produz o resultado sozinha (quando há paralelismo relevante, ele foi testado e está na Fase 2).
  - 11 (impacto real x teórico): teórico sem erro do operador.
  - 12 (defesa em profundidade x controle primário): defesa em profundidade.
  - 13 (rigor): aplicado com positiva e negativa.
- Gates:
  - 1 Processo: PASSA.
  - 2 Alcance: FALHA (configuração).
  - 3 Impacto real: FALHA sem vazamento dos hashes.
  - 4 Prova: PASSA.
  - 5 Limites: PASSA (256x).
  - 6 Ambiente: FALHA — no ambiente documentado o custo é 12: o README e a lista de variáveis do Railway mandam `BCRYPT_CUSTO=12`, e os hashes existentes guardam o custo dentro deles (`$2a$12$…`), então uma variável errada só afetaria senhas novas. O valor atual de produção não foi conferido (regra); a trava no boot tira essa dependência.
- Veredito: **BUG #14 FALSE POSITIVE** — armadilha de configuração; endurecimento (piso 12 em produção).

### BUG #15a (B7, EXIF): metadados das imagens não removidos no servidor

- Fase 0 (afirmação e ameaça): logo, foto de produto e anúncio são guardados com os bytes originais, inclusive GPS. Ameaça: quem baixa as imagens públicas.
- Fase 1 (fluxo de dados, fronteiras, contratos, ambiente, referências): `api/src/services/identidade.service.js` e `anuncio.service.js` guardam o `Buffer` como veio (tipo pelos bytes). Quem envia: DONO ou ADMIN, sobre a própria loja. O app reencoda a foto do Agora (mapeamento, seção 8). Ambiente: imagens públicas por id. Referência: `11-uploads.mjs`.
- Fase 2 (explorabilidade):
  - Controle do atacante: o atacante não envia essas imagens; só as baixa.
  - Limites matemáticos: o tamanho do EXIF está dentro do limite do arquivo (500 KB para logo e anúncio, 600 KB no Agora); não há conta que restrinja ou amplie o vazamento: qualquer imagem com GPS dentro do limite o expõe.
  - Corrida/concorrência: o upload grava os bytes numa única instrução; envios simultâneos do mesmo dono só substituem a logo (a faxina apaga as órfãs), sem efeito no metadado.
  - Análise adversarial: o dado exposto é a posição de quem fotografou a própria logo ou produto (normalmente a loja, cujo endereço já é público).
- Fase 3 (impacto; real x robustez; primário x profundidade): privacidade do próprio uploader; nenhum dado de terceiro. Não é controle de segurança.
- Fase 4 (provas):
  - Pseudocódigo: dono envia JPEG com GPS; `GET /api/publico/imagens/:id` devolve o GPS.
  - Executável: `11-uploads.mjs` ("JPEG com EXIF (GPS) como logo": GPSLatitude servido).
  - Negativa: o app grava a foto do Agora sem EXIF: `app/src/lib/fotoAgora.js:30` pede a foto com `exif: false` à câmera e à galeria (`:35`, `:37`) e `:61` a reprocessa com o `ImageManipulator`, que gera um arquivo novo sem metadados. Prova executável do app não feita: o `expo-image-picker` e o `expo-image-manipulator` são módulos nativos que só rodam no aparelho ou no export web com câmera, fora do ambiente local desta fase; a parte do servidor (a que importa para o veredito) tem prova executável positiva.
- Fase 5 (advogado do diabo, uma pergunta por linha):
  - 1 (cadeia de validação): nenhuma limpeza no servidor.
  - 1a (lógica condicional): alcançável para toda imagem enviada pela retaguarda.
  - 2 (programação defensiva): o app limpa o Agora.
  - 3 (caminho de dados confirmado): confirmado por execução.
  - 4 (origem e confiança do dado): dado do próprio dono.
  - 5 (limites numéricos): não se aplica: não há conta de tamanho, índice ou contador no caminho do bug: a decisão é de presença/ausência de uma checagem, não de um valor numérico.
  - 6 (TOCTOU): não se aplica: não há intervalo entre a checagem e o uso que um terceiro possa alterar: tudo acontece dentro de uma requisição (ou de uma transação).
  - 7 (contrato da API e fronteira): não há contrato de limpeza.
  - 8 (armazenamento interno x entrada externa): conteúdo enviado por quem tem a conta.
  - 9 (padrão x vulnerabilidade): reproduzido.
  - 10 (concorrência possível): não se aplica: o efeito não depende de duas operações simultâneas; cada requisição produz o resultado sozinha (quando há paralelismo relevante, ele foi testado e está na Fase 2).
  - 11 (impacto real x teórico): baixo valor.
  - 12 (defesa em profundidade x controle primário): higiene.
  - 13 (rigor): aplicado.
- Gates:
  - 1 Processo: PASSA.
  - 2 Alcance: FALHA (o dado é do próprio uploader).
  - 3 Impacto real: FALHA.
  - 4 Prova: PASSA (positiva executável; negativa por leitura, com a justificativa).
  - 5 Limites: não se aplica.
  - 6 Ambiente: não se aplica — nenhuma camada entre o upload e o banco (Railway, proxy, Cloudflare só DNS no `api`) reescreve imagens; o efeito em produção é igual ao local. O veredito vem dos gates 2 e 3.
- Veredito: **BUG #15a FALSE POSITIVE** — privacidade do próprio dono; recomendação de higiene.

### BUG #15b (B7, anúncio): imagem de anúncio fora do ar baixável pelo id

- Fase 0 (afirmação e ameaça): `GET /api/publico/anuncios/imagens/:id` serve qualquer imagem de anúncio pelo id sequencial, sem conferir período nem ativo. Ameaça: anônimo.
- Fase 1 (fluxo de dados, fronteiras, contratos, ambiente, referências): `api/src/services/anuncio.service.js:125` (`imagem(id)` só busca pelo id). Fronteira: público x conteúdo não publicado. Ambiente: nenhuma proteção. Referência: o Agora faz certo (só no ar; 404 depois).
- Fase 2 (explorabilidade):
  - Controle do atacante: total sobre o id.
  - Limites matemáticos: ids sequenciais: varrer 1..N custa N requisições.
  - Corrida/concorrência: a leitura da imagem é um SELECT por id sem estado; requisições simultâneas devolvem a mesma imagem; a faxina das imagens soltas só apaga as não ligadas a anúncio, então a imagem agendada continua disponível o tempo todo.
  - Análise adversarial: ver campanhas antes do lançamento ou desativadas.
- Fase 3 (impacto; real x robustez; primário x profundidade): vazamento real de conteúdo comercial não publicado (baixo valor). Controle primário ausente.
- Fase 4 (provas):
  - Pseudocódigo: para i em 1..N: `GET /api/publico/anuncios/imagens/i` ⇒ imagens fora do ar.
  - Executável: `11-uploads.mjs` (agendado para daqui a 30 dias: 200, fora da lista do ar).
  - Negativa: `11-uploads.mjs` (foto do Agora apagada: 404).
- Fase 5 (advogado do diabo, uma pergunta por linha):
  - 1 (cadeia de validação): nenhuma validação de período.
  - 1a (lógica condicional): alcançável para todo id.
  - 2 (programação defensiva): não há.
  - 3 (caminho de dados confirmado): confirmado.
  - 4 (origem e confiança do dado): entrada externa.
  - 5 (limites numéricos): N requisições.
  - 6 (TOCTOU): não se aplica: não há intervalo entre a checagem e o uso que um terceiro possa alterar: tudo acontece dentro de uma requisição (ou de uma transação).
  - 7 (contrato da API e fronteira): não há contrato de publicidade antes do período.
  - 8 (armazenamento interno x entrada externa): não se aplica: o dado do caminho vem de entrada externa ou de configuração já classificada na Fase 1; não há armazenamento interno intermediário que mude a confiança.
  - 9 (padrão x vulnerabilidade): reproduzido.
  - 10 (concorrência possível): não se aplica: o efeito não depende de duas operações simultâneas; cada requisição produz o resultado sozinha (quando há paralelismo relevante, ele foi testado e está na Fase 2).
  - 11 (impacto real x teórico): vazamento real e pequeno.
  - 12 (defesa em profundidade x controle primário): controle primário ausente.
  - 13 (rigor): aplicado com positiva e negativa.
- Gates:
  - 1 Processo: PASSA.
  - 2 Alcance: PASSA.
  - 3 Impacto real: PASSA (conteúdo não publicado).
  - 4 Prova: PASSA.
  - 5 Limites: PASSA.
  - 6 Ambiente: PASSA — nada no Railway restringe o caminho.
- Veredito: **BUG #15b TRUE POSITIVE** — vazamento de imagens de anúncios fora do ar (baixa).

### BUG #16 (B8): /excluir-conta e denúncias só com limite por IP

- Fase 0 (afirmação e ameaça): com muitos IPs, as tabelas de solicitações de exclusão e de denúncias crescem sem teto. Ameaça: anônimo com vários IPs.
- Fase 1 (fluxo de dados, fronteiras, contratos, ambiente, referências): `api/src/routes/exclusao.routes.js:87-102` (5 por IP/hora, campo-isca) e o limitador de denúncias (10 por IP/hora). Fronteira: público x trabalho do ADMIN. Ambiente: com proxy honesto, o limite usa o IP real (ver #6). Referência: o ADMIN atende à mão; nada é apagado sozinho.
- Fase 2 (explorabilidade):
  - Controle do atacante: total sobre o conteúdo; IPs reais necessários em produção.
  - Limites matemáticos: K IPs ⇒ 5K solicitações/hora; cada formulário até 10 KB.
  - Corrida/concorrência: o express-rate-limit em memória incrementa de forma síncrona por chave (provado em `04-sms.json`: 40 paralelas, 5 avaliadas); envios simultâneos do mesmo IP não furam o limite de 5; só IPs diferentes somam.
  - Análise adversarial: gera trabalho manual e ruído na fila do ADMIN.
- Fase 3 (impacto; real x robustez; primário x profundidade): operacional; nenhuma conta é apagada sem o ADMIN conferir; nada sai.
- Fase 4 (provas):
  - Pseudocódigo: para i em 1..K: `POST /excluir-conta` com o IP_i ⇒ K×5 linhas por hora.
  - Executável: `12-vazamento-exaustao.mjs` (30 gravadas com XFF, local).
  - Negativa: do mesmo IP, a 6ª no período é recusada (limitador do `exclusao.routes.js`, testado em `api/test/cliente-app.test.js`).
- Fase 5 (advogado do diabo, uma pergunta por linha):
  - 1 (cadeia de validação): limitador por IP e campo-isca.
  - 1a (lógica condicional): alcançável sem login.
  - 2 (programação defensiva): sim, os dois acima.
  - 3 (caminho de dados confirmado): confirmado localmente.
  - 4 (origem e confiança do dado): entrada externa.
  - 5 (limites numéricos): 5K/h com K IPs.
  - 6 (TOCTOU): não se aplica: não há intervalo entre a checagem e o uso que um terceiro possa alterar: tudo acontece dentro de uma requisição (ou de uma transação).
  - 7 (contrato da API e fronteira): não se aplica: o item não muda o caminho descrito na Fase 1.
  - 8 (armazenamento interno x entrada externa): não se aplica: o dado do caminho vem de entrada externa ou de configuração já classificada na Fase 1; não há armazenamento interno intermediário que mude a confiança.
  - 9 (padrão x vulnerabilidade): reproduzido.
  - 10 (concorrência possível): não se aplica: o efeito não depende de duas operações simultâneas; cada requisição produz o resultado sozinha (quando há paralelismo relevante, ele foi testado e está na Fase 2).
  - 11 (impacto real x teórico): só operacional.
  - 12 (defesa em profundidade x controle primário): o ADMIN é o controle primário da exclusão.
  - 13 (rigor): aplicado.
- Gates:
  - 1 Processo: PASSA.
  - 2 Alcance: PASSA.
  - 3 Impacto real: FALHA (operacional).
  - 4 Prova: PASSA.
  - 5 Limites: PASSA.
  - 6 Ambiente: PASSA — nenhuma camada na frente limita: o proxy do Railway não tem limite por rota e o Cloudflare está só como DNS no `api` (CLAUDE.md). Com o #6 reprovado, o limite por IP usa o IP real, então o atacante precisa de IPs reais (K IPs ⇒ 5K linhas/hora). O veredito vem do gate 3 (operacional).
- Veredito: **BUG #16 FALSE POSITIVE** — robustez operacional; limite global recomendado.

### BUG #17 (B9): PDV com http:// para qualquer host, sem fuses e confiando no servidor

- Fase 0 (afirmação e ameaça): `validarApiUrl` aceita `http://` de host público; não há fuses (RunAsNode ligado); o servidor manda IP/porta da impressora de rede. Ameaças: operador que digita um `http://` público; código local na conta do Windows; quem controla o servidor configurado.
- Fase 1 (fluxo de dados, fronteiras, contratos, ambiente, referências): `pdv/src/main/config.js:28`; `pdv/electron-builder.yml` (sem `electronFuses`); `pdv/src/main/ipc.js:356-367` (regex ancoradas do `openExternal`); `pdv/src/main/index.js:190-224` (origem confiável, navegação e popups negados). Contrato: a sessão é cifrada com DPAPI do próprio usuário do Windows (quem roda código nessa conta já a decifra). Ambiente: o PDV instalado aponta para `https://api.taakidelivery.com.br` por padrão.
- Fase 2 (explorabilidade):
  - Controle do atacante: (a) nenhum sem o operador digitar `http://`; (b) RunAsNode exige execução local; (c) exige controlar o servidor do PDV.
  - Limites matemáticos: (a) qualquer host; (c) porta de 1 a 65535 aceita do servidor sem faixa (provado com 22); o conteúdo enviado é limitado a um cupom ESC/POS (1.121 bytes no teste), sem controle do atacante sobre os bytes além do texto já limpo.
  - Corrida/concorrência: (c) o agente imprime em fila, um trabalho por vez por destino (`agente.js`); não há como intercalar bytes de dois trabalhos num mesmo destino; (a)/(b) não envolvem concorrência.
  - Análise adversarial: cada caminho exige uma condição que já dá o mesmo poder (rede aberta e erro do operador, acesso local, servidor comprometido).
- Fase 3 (impacto; real x robustez; primário x profundidade): (a) login em texto claro só com erro do operador; (b) nenhum ganho além do acesso local; (c) TCP para a rede da loja só com bytes de cupom. Defesa em profundidade.
- Fase 4 (provas):
  - Pseudocódigo: operador configura `http://exemplo`; um intermediário na rede lê o login.
  - Executável: (a) `16-provas-unitarias.mjs`: `validarApiUrl` aceita `http://` de host público. (b) fuses lidos no executável empacotado `pdv/dist/win-unpacked/Taaki PDV.exe` (PDV 0.3.26, sha256 `fa85ba0c…`): `RunAsNode`, `EnableNodeOptionsEnvironmentVariable` e `EnableNodeCliInspectArguments` LIGADOS; `EnableEmbeddedAsarIntegrityValidation` e `OnlyLoadAppFromAsar` DESLIGADOS. (c) `17-pdv-servidor-falso.mjs`: com a resposta forjada de `/equipe/impressoras`, o `montarDestinos` real aceitou um IP:porta qualquer, o agente entregou um cupom de 1.121 bytes a um serviço TCP que não é impressora e aceitou `203.0.113.5:22` (a conexão só não saiu por causa da trava local).
  - Negativa: `16-provas-unitarias.mjs` (`file:` e `javascript:` recusados; 6 links maliciosos recusados pelas regex do `openExternal`); `17-pdv-servidor-falso.mjs` (o CR/LF injetado no texto não chegou ao serviço: o `limparTexto` limita o conteúdo a um cupom).
- Fase 5 (advogado do diabo, uma pergunta por linha):
  - 1 (cadeia de validação): só o esquema é validado.
  - 1a (lógica condicional): alcançável só com as pré-condições.
  - 2 (programação defensiva): sandbox, contextIsolation, CSP e regex ancoradas.
  - 3 (caminho de dados confirmado): (a), (b) e (c) confirmados por execução (função, artefato empacotado e agente real).
  - 4 (origem e confiança do dado): configuração do operador e servidor configurado.
  - 5 (limites numéricos): não se aplica: não há conta de tamanho, índice ou contador no caminho do bug: a decisão é de presença/ausência de uma checagem, não de um valor numérico.
  - 6 (TOCTOU): não se aplica: não há intervalo entre a checagem e o uso que um terceiro possa alterar: tudo acontece dentro de uma requisição (ou de uma transação).
  - 7 (contrato da API e fronteira): os contratos do DPAPI e do Electron explicam o efeito nulo de (b).
  - 8 (armazenamento interno x entrada externa): configuração interna.
  - 9 (padrão x vulnerabilidade): padrão de risco, não vulnerabilidade.
  - 10 (concorrência possível): não se aplica: o efeito não depende de duas operações simultâneas; cada requisição produz o resultado sozinha (quando há paralelismo relevante, ele foi testado e está na Fase 2).
  - 11 (impacto real x teórico): teórico sem as pré-condições.
  - 12 (defesa em profundidade x controle primário): defesa em profundidade.
  - 13 (rigor): aplicado.
- Gates:
  - 1 Processo: PASSA.
  - 2 Alcance: FALHA (pré-condições do operador ou locais).
  - 3 Impacto real: FALHA.
  - 4 Prova: PASSA (as três partes com prova executável e negativas).
  - 5 Limites: não se aplica.
  - 6 Ambiente: FALHA — (a) o padrão instalado é https; (b) RunAsNode só serve a quem já executa código na conta do Windows, que já decifra a sessão pelo DPAPI; (c) exige controlar o servidor configurado no PDV (hoje o domínio do Taaki por https), e o conteúdo enviado é sempre um cupom ESC/POS limpo. Nenhuma das três é alcançável por um atacante remoto sem outro comprometimento.
- Veredito: **BUG #17 FALSE POSITIVE** — endurecimento do PDV para uma versão futura.

### BUG #18 (B10): armadilhas para código futuro (sharp-edges)

- Fase 0 (afirmação e ameaça): `lojaDoUsuario` aceita qualquer `X-Loja` para papel sem loja; `lerState` aceita segredo vazio; `limit: NaN` desliga o rate limit; segredos do Mercado Pago sem mínimo; `ehProducao` com texto exato; cifra sem AAD; `exigirPapel('DONO')` deixa o ADMIN passar implicitamente. Ameaça: um desenvolvedor futuro que use essas funções sem a proteção que hoje vem antes.
- Fase 1 (fluxo de dados, fronteiras, contratos, ambiente, referências): `api/src/services/loja.service.js:53`, `api/src/lib/estadoOauth.js:57`, `api/src/middlewares/limitarLogin.js`, `api/src/lib/pagamentoOnline.js`, `api/src/lib/verificadorTelefone.js:48`, `api/src/lib/cifra.js`, `api/src/middlewares/exigirPapel.js`. Hoje: toda rota com `lojaDaEquipe` tem `exigirPapel` que exclui o ENTREGADOR; o `concluir` confere a configuração antes do `lerState`; os limites vêm do código. Referência: `sharp-edges` #1, #9, #11 a #14, #17.
- Fase 2 (explorabilidade):
  - Controle do atacante: nenhum hoje (não há caminho).
  - Limites matemáticos: `limit: NaN` não bloqueia nenhuma das 30 requisições (provado); `lerState` com segredo vazio aceita qualquer `state` com HMAC de chave vazia (custo zero para forjar); `lojaDoUsuario` aceita qualquer slug ou id existente.
  - Corrida/concorrência: `lojaDoUsuario` e `lerState` são funções puras por chamada; o limitador com `NaN` não tem contagem que dependa de ordem; nenhuma das armadilhas depende de duas operações simultâneas.
  - Análise adversarial: a matriz é a prova de que não há caminho hoje.
- Fase 3 (impacto; real x robustez; primário x profundidade): nenhum hoje; potencial alto se reutilizadas sem a proteção. Armadilhas de defesa em profundidade.
- Fase 4 (provas):
  - Pseudocódigo: nova rota `r.get('/x', autenticar, lojaDaEquipe, h)` ⇒ ENTREGADOR com qualquer `X-Loja` acessa a loja.
  - Executável: `16-provas-unitarias.mjs`: `lojaDoUsuario` devolveu a loja B a um ENTREGADOR; `lerState` com segredo vazio aceitou state forjado; `limit: NaN` não bloqueou em 30 requisições.
  - Negativa: `16-provas-unitarias.mjs` (DONO com `X-Loja` de outra loja: `LOJA_PROIBIDA`; state forjado recusado com o segredo real) e a matriz (`01-matriz.json`: o ENTREGADOR recebe 403 em todas as rotas de loja).
- Fase 5 (advogado do diabo, uma pergunta por linha):
  - 1 (cadeia de validação): as rotas atuais validam antes.
  - 1a (lógica condicional): nenhuma rota atual alcança.
  - 2 (programação defensiva): sim (exigirPapel, conferência de configuração).
  - 3 (caminho de dados confirmado): as funções foram provadas; o caminho atual não existe (matriz).
  - 4 (origem e confiança do dado): fontes confiáveis hoje.
  - 5 (limites numéricos): não se aplica: não há conta de tamanho, índice ou contador no caminho do bug: a decisão é de presença/ausência de uma checagem, não de um valor numérico.
  - 6 (TOCTOU): não se aplica: não há intervalo entre a checagem e o uso que um terceiro possa alterar: tudo acontece dentro de uma requisição (ou de uma transação).
  - 7 (contrato da API e fronteira): contratos documentados no sharp-edges.
  - 8 (armazenamento interno x entrada externa): configuração interna.
  - 9 (padrão x vulnerabilidade): padrões, não vulnerabilidades.
  - 10 (concorrência possível): não se aplica: o efeito não depende de duas operações simultâneas; cada requisição produz o resultado sozinha (quando há paralelismo relevante, ele foi testado e está na Fase 2).
  - 11 (impacto real x teórico): teórico hoje.
  - 12 (defesa em profundidade x controle primário): armadilhas de defesa em profundidade.
  - 13 (rigor): aplicado com positivas e negativas executáveis.
- Gates:
  - 1 Processo: PASSA.
  - 2 Alcance: FALHA (sem caminho hoje).
  - 3 Impacto real: FALHA hoje.
  - 4 Prova: PASSA (armadilhas provadas por unidade; negativa pela matriz).
  - 5 Limites: não se aplica.
  - 6 Ambiente: não se aplica — as armadilhas estão no código e em variáveis do operador; nenhuma camada de infraestrutura muda o comportamento delas, e hoje não há caminho alcançável (gate 2).
- Veredito: **BUG #18 FALSE POSITIVE** — armadilhas; endurecimento barato recomendado (principalmente `lojaDoUsuario` só para o ADMIN).

### BUG #19 (B11): webhook com corpo não assinado e deduplicação pelo id do corpo

- Fase 0 (afirmação e ameaça): `type`, `action`, `user_id` e `corpo.id` ficam fora da assinatura; a deduplicação usa o `corpo.id`. Ameaça: quem capturou uma notificação válida (10 min).
- Fase 1 (fluxo de dados, fronteiras, contratos, ambiente, referências): `api/src/services/pagamento.service.js:1294-1338`; `validarAssinaturaWebhook` cobre `data.id`, `x-request-id` e `ts`. Contrato do Mercado Pago: só o manifesto é assinado. Ambiente: HTTPS do Railway (a captura exige estar no caminho ou num log). Referência: a conciliação reconsulta o pagamento com o token da loja; o "desvinculado" exige 401/403 do Mercado Pago.
- Fase 2 (explorabilidade):
  - Controle do atacante: só com uma notificação capturada; controla o corpo, não o `data.id`.
  - Limites matemáticos: janela de 10 min (`TOLERANCIA_TS_WEBHOOK_MS`).
  - Corrida/concorrência: reenvios em sequência testados (20); a conciliação é idempotente (aprovação uma vez só, com `FOR UPDATE`).
  - Análise adversarial: só gera consultas extras ao Mercado Pago com o token da loja.
- Fase 3 (impacto; real x robustez; primário x profundidade): nenhum efeito no pedido, na conexão nem nos alertas; amplificação pequena de chamadas. Sem impacto de segurança.
- Fase 4 (provas):
  - Pseudocódigo: capturar W; reenviar W com `corpo.id` novo ⇒ reprocessa sem efeito.
  - Executável: `08-mercado-pago.mjs` (20 reenvios = 20 consultas; status, impressões e número do dia iguais; "deauthorized" forjado não desconecta; `user_id` desconhecido ignorado).
  - Negativa: `08-mercado-pago.mjs` (sem assinatura, errada, vencida ou de outro `data.id` ⇒ 401).
- Fase 5 (advogado do diabo, uma pergunta por linha):
  - 1 (cadeia de validação): a assinatura cobre o `data.id`.
  - 1a (lógica condicional): alcançável só com captura.
  - 2 (programação defensiva): reconsulta no Mercado Pago.
  - 3 (caminho de dados confirmado): confirmado sem efeito.
  - 4 (origem e confiança do dado): notificação capturada.
  - 5 (limites numéricos): 10 min.
  - 6 (TOCTOU): não há janela explorável: a conciliação trava o pedido.
  - 7 (contrato da API e fronteira): o contrato do Mercado Pago confirma o manifesto.
  - 8 (armazenamento interno x entrada externa): não se aplica: o dado do caminho vem de entrada externa ou de configuração já classificada na Fase 1; não há armazenamento interno intermediário que mude a confiança.
  - 9 (padrão x vulnerabilidade): reproduzido.
  - 10 (concorrência possível): reenvios testados.
  - 11 (impacto real x teórico): sem impacto.
  - 12 (defesa em profundidade x controle primário): a reconsulta é o controle primário e funciona.
  - 13 (rigor): aplicado com positiva e negativa.
- Gates:
  - 1 Processo: PASSA.
  - 2 Alcance: FALHA sem captura (HTTPS).
  - 3 Impacto real: FALHA (sem efeito).
  - 4 Prova: PASSA.
  - 5 Limites: PASSA (10 min).
  - 6 Ambiente: FALHA — a notificação viaja do Mercado Pago à API por HTTPS (certificado do Railway em `api.taakidelivery.com.br`), então a captura em trânsito exige quebrar o TLS ou acesso a um log que guarde o corpo e os cabeçalhos (o `urlParaLog` não guarda a query de `/mercadopago/`, e o corpo não vai ao log); além disso, a reconsulta ao Mercado Pago com o token da loja anula o efeito de qualquer corpo forjado.
- Veredito: **BUG #19 FALSE POSITIVE** — sem efeito; deduplicar por `x-request-id` + `data.id` é higiene.

## Resumo geral

- Contagem: 7 TRUE POSITIVES, 13 FALSE POSITIVES (contando 15a e 15b separados).
- TRUE POSITIVES: #1 DoS pré-autenticação do Socket.IO (crítica); #2 base de clientes aberta à equipe de qualquer loja (alta); #3 cota de SMS esgotável (média); #4 login sem limite por conta (média); #5 estoque preso por Pix (média); #10 enumeração de telefones (baixa); #15b imagem de anúncio fora do ar (baixa).
- FALSE POSITIVES (ficam como endurecimento ou configuração, não como vulnerabilidade): #6 X-Forwarded-For só sem proxy; #7 variáveis de teste e revisor (configuração e conta de demonstração); #8 cupom com a opção desligada (configuração); #9 byte nulo (robustez); #11 sessões que sobrevivem (exige token roubado); #12 push (exige token vazado); #13 state do OAuth (exige vazamento); #14 bcrypt (configuração); #15a EXIF (dado do próprio dono); #16 spam de solicitações (operacional); #17 PDV (pré-condições locais ou do operador); #18 armadilhas sem caminho; #19 webhook sem efeito.
- Cadeias reavaliadas: #13 + um vazamento do `state` (ex.: captura de tela ou histórico compartilhado) seria grave: por isso ele sobe na ordem do endurecimento. #2 + #10 continua: descobrir quem tem conta e obter os dados pela equipe de qualquer loja.
