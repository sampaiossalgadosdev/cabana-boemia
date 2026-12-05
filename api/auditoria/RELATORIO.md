# Auditoria pré-lançamento do Taaki (05/12/2026)

Branch `audit/pre-lancamento`, criada da `main` (`d1ac989`). Nenhum código de produto alterado. Tudo no banco de TESTE (zerado no fim); produção só leitura (`/api/health` e os nomes das variáveis do Railway).

## Veredito

Não pronto para 11/12 sem corrigir dois achados críticos de operação: o offline automático derruba entregadores no meio de uma entrega e, com todos offline, o app recusa todo pedido com entrega; e um chamado recusado por todos fica preso para sempre (e, se a loja finalizar por conta, ela é cobrada da taxa do Taaki). O dinheiro em si bateu centavo a centavo em todos os testes.

## Achados (do mais grave ao menos grave)

1. CRÍTICO: entregador ocupado fica offline sozinho e o app trava. Reproduzir: `auditoria/offline-ocupado.test.js`. Dois entregadores com Retirei feito (indo ao cliente), um chamado novo espera 15 min: os dois ficam offline (`SEM_ACEITE`), a vitrine diz `entregadoresDisponiveis: false` e o próximo pedido do app dá `422 SEM_ENTREGADORES`. Deveria: quem está no meio de uma entrega não deveria contar no "chamado disponível" nem ser derrubado. Correção proposta: em `recalcularDisponiveis`/`verificarSemAceite`, ignorar o entregador com chamado aceito e retirado sem Entregue/Não atendeu (ou contar o "disponível desde" só depois que ele termina).
2. CRÍTICO: chamado recusado por todos fica sem saída. Reproduzir: `chamado-entrega.test.js` C3. Depois que todos os online recusam, o pedido some para todos, um novo "Pronto" não traz de volta (as recusas ficam) e só há o alerta. Se a loja finaliza sozinha, o fechamento semanal lança `TAXA_ENTREGA_DINHEIRO` de R$ 6,00 contra a loja, por uma entrega que o Taaki não fez. Deveria: haver como reabrir o chamado e não cobrar a taxa sem entrega pelo Taaki. Correção proposta: o "Pronto" repetido (ou um botão do ADMIN) apaga as recusas e reavisa; recusas expiram após alguns minutos; finalizar pedido `PLATAFORMA` sem chamado `ACEITO` não gera `TAXA_ENTREGA_DINHEIRO` (ou pergunta).
3. IMPORTANTE: push do chamado novo vai para quem tem dinheiro pendente (C5): o alarme toca para quem não pode aceitar. Correção: filtrar `notificarNovo` com o mesmo conjunto de `contarDisponiveis` (`comDinheiroPendente`).
4. IMPORTANTE: o alerta "todos recusaram" não sai quando o único online que não recusou está com dinheiro pendente (C5): o ADMIN só fica sabendo aos 15 min. Correção: `alertarSeTodosRecusaram` desconsidera quem tem dinheiro pendente.
5. IMPORTANTE: corrida aceite × cancelamento pela loja (`corridas.test.js`): 21 de 40 rodadas com aceite 200 e cancelamento 200; o entregador recebe nome, telefone e endereço do cliente, o pedido cancela, sem ocorrência `CANCELADO_APOS_ACEITE` e sem o aviso `entrega:cancelada`/push (o pedido só some no próximo recarregar). Sem perda de dinheiro (ganho zero). Correção: `SELECT … FOR UPDATE` no `ChamadoEntrega` em `cancelarNaTransacao` antes de ler o chamado (ordem pedido → chamado, a mesma do `travarParaEntrega`).
6. MENOR: push "Pedido cancelado" (sem alarme) sai no canal `chamados` do Android (alarme, ignora o Não perturbe). O comentário de `notificarEntregador` diz que só o com alarme deveria ir nesse canal. Correção: canal próprio para avisos (precisa do app criar o canal: decidir antes do build do versionCode 5).
7. MENOR: telefone no log de acesso do Railway: `GET /api/equipe/clientes?busca=<telefone>` (PDV) e `/api/plataforma/clientes?busca=<telefone>` (ADMIN) saem inteiros no log `combined`. Correção: `urlParaLog` tirar a query dessas rotas (ou de todo `busca=`).

## Onde está o resto

Resultados de cada área em `auditoria/resultados/*.json`, textos das comandas em `auditoria/resultados/cupons/`, capturas em `auditoria/resultados/capturas/`. O relatório completo (testado, só leitura, não testável, vale atenção e a lista de testes manuais) está na mensagem da sessão de auditoria.
