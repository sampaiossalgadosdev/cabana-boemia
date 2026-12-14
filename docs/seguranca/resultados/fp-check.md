# Verificação de falso positivo (fp-check) dos seis achados principais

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

## Resumo

- Contagem: 5 TRUE POSITIVES, 1 FALSE POSITIVE.
- TRUE POSITIVES: #1 DoS pré-autenticação do Socket.IO (engine.io/ws); #2 base de clientes aberta à equipe de qualquer loja; #3 cota global de SMS esgotável; #4 login de parceiro sem limite por conta nem global por IP; #5 estoque preso por Pix não pago.
- FALSE POSITIVE: #6 `X-Forwarded-For` forjável: só provado sem proxy; em produção a proteção do ambiente (proxy do Railway como último salto) deve impedir, até prova em contrário.
- Cadeias: #6 reprovado tira o "um computador só" das cadeias com #3 e #4; os dois continuam viáveis com IPs reais (6 para o SMS; K para o login). #2 + a enumeração de telefones (B2) permanece: descobrir quem tem conta e, pela equipe de qualquer loja, obter nome e endereços.
