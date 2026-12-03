# Rascunho: política de privacidade do app com a verificação do celular por SMS

**RASCUNHO para revisão jurídica.** Nada disto está na página `/privacidade-app` nem mudou a versão dos documentos (`DOCUMENTOS_APP.versao`). Quando aprovado, entra na página e a versão muda (todos aceitam de novo no app).

## O que muda

- O celular passa a ser confirmado por um código de 6 números enviado por SMS. Ele serve para entrar no app com o celular, para confirmar o celular de quem entrou com Google ou Apple e, quando o Taaki liga a exigência, para poder fazer pedidos pelo app e pelo site.
- O SMS é enviado pela **Comtele** (empresa brasileira de envio de SMS). Ela recebe **só o número do celular e o texto da mensagem** com o código. Não recebe nome, e-mail, endereço nem pedidos.
- O código é gerado pelo Taaki e guardado só em forma embaralhada (HMAC), por no máximo 10 minutos. Depois de usado ou vencido, é apagado.
- **Uma pessoa, uma conta:** se o celular confirmado já é de outra conta (a pessoa entrou antes pelo celular), as duas contas viram uma só. Os endereços, os pedidos e as preferências passam para a conta que já tinha o número, e a outra conta é apagada.
- O número também é usado, só em forma embaralhada (HMAC), para:
  - o cupom de lançamento e a campanha valerem uma vez por número;
  - a marca "só pagamento online" depois de uma entrega em que o cliente não atendeu. A marca acompanha o número, e qualquer conta que confirmar esse número fica com ela até o Taaki desmarcar.
- **Desvincular o telefone:** se a operadora repassar o número para outra pessoa, o Taaki pode tirar o número de uma conta. Fica registrado quem fez, quando e o motivo, e as sessões daquela conta são encerradas.
- **Sair de todos os aparelhos:** no Perfil do app, o cliente encerra a conta em todos os celulares e no site.

## Texto proposto

Seção "Dados que coletamos", no item do telefone:

> **Celular.** Usamos o seu celular para você entrar no app, para confirmar que o número é seu (com um código enviado por SMS) e para a loja falar com você sobre o pedido. Para fazer pedidos pelo app ou pelo site, podemos pedir que você confirme o celular. Se o mesmo número já estiver confirmado em outra conta sua, as duas contas viram uma só.

Seção "Com quem compartilhamos":

> **Envio do SMS.** O código de confirmação é enviado pela Comtele, empresa brasileira de envio de SMS, que recebe apenas o número do seu celular e a mensagem com o código. O código vale por 10 minutos e não guardamos o código em texto.

Seção "Por quanto tempo guardamos":

> O código de confirmação é apagado depois de usado ou em até 1 dia depois de vencer. O registro de quando o Taaki desvinculou um número de uma conta (número reciclado pela operadora) é guardado com o número, a data e o motivo.

## Pontos para o jurídico

- Papel da Comtele na LGPD (operadora do Taaki) e o contrato ou os termos de uso dela sobre o tratamento e o sigilo dos números.
- Base legal da confirmação do celular: execução do contrato e prevenção à fraude (art. 7º, V e IX; segurança do titular, art. 46).
- **Fusão de contas:** informar o titular antes de unir as contas. Hoje o app e o site mostram "Esta conta foi unida à que já usava este número" depois. Ver se precisa de um aviso antes ou de uma confirmação.
- **Marca "só pagamento online" pelo número:** ela passa para quem confirmar o número depois, inclusive outra pessoa se o número for reciclado. O ADMIN desmarca à mão. Avaliar a transparência (texto na política) e o direito de revisão (art. 20).
- **Registro do desvínculo:** hoje guarda o número completo, sem prazo de exclusão. Definir o prazo.
- O número em forma embaralhada (HMAC) do cupom, da campanha e da marca continua depois da exclusão da conta. Já é assim no cupom e na campanha.
