-- Correções da auditoria pré-lançamento (só aditiva).

-- Chamado recusado por todos reabre sozinho: quantas vezes, a última e o bônus do entregador
-- (pago pelo Taaki; soma no ganho e na taxa bancada).
ALTER TABLE "ChamadoEntrega" ADD COLUMN "reaberturas" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ChamadoEntrega" ADD COLUMN "reabertoEm" TIMESTAMP(3);
ALTER TABLE "ChamadoEntrega" ADD COLUMN "bonusCentavos" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ChamadoEntrega" ADD CONSTRAINT "ChamadoEntrega_reabertura_check"
  CHECK ("reaberturas" >= 0 AND "bonusCentavos" >= 0 AND ("reaberturas" = 0) = ("reabertoEm" IS NULL));

-- Bônus por reabertura e o teto por pedido (centavos). A coluna "recusasSeguidasMax" passa a ser o
-- limite de recusas POR DIA (campo recusasPorDiaMax no Prisma; o nome da coluna fica).
ALTER TABLE "ConfiguracaoPlataforma" ADD COLUMN "bonusReaberturaCentavos" INTEGER NOT NULL DEFAULT 50;
ALTER TABLE "ConfiguracaoPlataforma" ADD COLUMN "bonusReaberturaTetoCentavos" INTEGER NOT NULL DEFAULT 100;
ALTER TABLE "ConfiguracaoPlataforma" ADD CONSTRAINT "ConfiguracaoPlataforma_bonus_check"
  CHECK ("bonusReaberturaCentavos" BETWEEN 0 AND 1000 AND "bonusReaberturaTetoCentavos" BETWEEN 0 AND 5000);

-- Pedido com entrega pelo Taaki entregue pela própria loja (botão do PDV, ADMIN ou finalizado sem
-- entregador do Taaki): a taxa fica com a loja.
ALTER TABLE "Pedido" ADD COLUMN "entregaPelaLojaEm" TIMESTAMP(3);

-- O crédito da taxa (pago online, entregue pela loja) também é único por pedido.
DROP INDEX "LancamentoLoja_pedido_tipo_automatico_key";
CREATE UNIQUE INDEX "LancamentoLoja_pedido_tipo_automatico_key" ON "LancamentoLoja"("pedidoId", "tipo")
  WHERE "tipo" IN ('TAXA_ENTREGA_DINHEIRO', 'TAXA_ENTREGA_COMPLEMENTO', 'CREDITO_CAMPANHA', 'CREDITO_TAXA_ENTREGA_LOJA');
