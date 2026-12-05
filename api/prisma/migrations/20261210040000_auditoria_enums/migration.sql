-- Correções da auditoria pré-lançamento: só os valores novos dos enums (precisam de commit antes do uso).
-- Pedido com entrega pelo Taaki que a loja entregou com o motoboy dela (o chamado sai dos entregadores).
ALTER TYPE "TipoOcorrenciaEntrega" ADD VALUE 'ENTREGA_PELA_LOJA';
-- Crédito da loja: taxa de entrega paga online (foi para o Taaki no split) de um pedido que a loja entregou.
ALTER TYPE "TipoLancamentoLoja" ADD VALUE 'CREDITO_TAXA_ENTREGA_LOJA';
