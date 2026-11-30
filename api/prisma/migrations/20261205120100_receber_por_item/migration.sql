-- Receber por item no salão: recebimentos parciais (uma forma e um valor cada), divisão de uma unidade
-- em partes e a opção do ticket da conta. Só aditiva. Cada comanda já finalizada ganha UM recebimento
-- (forma, total e caixa dela): caixa e relatório continuam com os mesmos números.

-- AlterTable
ALTER TABLE "ItemPedido" ADD COLUMN     "recebimentoId" INTEGER;

-- AlterTable
ALTER TABLE "Loja" ADD COLUMN     "ticketContaSalao" "TicketContaSalao" NOT NULL DEFAULT 'PERGUNTAR';

-- CreateTable
CREATE TABLE "Recebimento" (
    "id" SERIAL NOT NULL,
    "lojaId" INTEGER NOT NULL,
    "pedidoId" INTEGER NOT NULL,
    "caixaId" INTEGER NOT NULL,
    "formaPagamento" "FormaPagamento" NOT NULL,
    "valorCentavos" INTEGER NOT NULL,
    "trocoParaCentavos" INTEGER,
    "usuarioId" INTEGER,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "desfeitoEm" TIMESTAMP(3),
    "desfeitoPorId" INTEGER,

    CONSTRAINT "Recebimento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ParteItem" (
    "id" SERIAL NOT NULL,
    "itemPedidoId" INTEGER NOT NULL,
    "numero" INTEGER NOT NULL,
    "partes" INTEGER NOT NULL,
    "valorCentavos" INTEGER NOT NULL,
    "recebimentoId" INTEGER,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ParteItem_pkey" PRIMARY KEY ("id")
);

-- Valor positivo; troco só em dinheiro e maior que o valor; desfeito = data e quem, juntos.
ALTER TABLE "Recebimento" ADD CONSTRAINT "Recebimento_valor_positivo" CHECK ("valorCentavos" > 0);
ALTER TABLE "Recebimento" ADD CONSTRAINT "Recebimento_troco" CHECK (
  "trocoParaCentavos" IS NULL OR ("formaPagamento" = 'DINHEIRO' AND "trocoParaCentavos" > "valorCentavos"));
ALTER TABLE "Recebimento" ADD CONSTRAINT "Recebimento_desfeito" CHECK (("desfeitoEm" IS NULL) = ("desfeitoPorId" IS NULL));

-- Parte de 1 centavo ou mais; numero entre 1 e partes; de 2 a 20 partes.
ALTER TABLE "ParteItem" ADD CONSTRAINT "ParteItem_valor" CHECK ("valorCentavos" >= 1);
ALTER TABLE "ParteItem" ADD CONSTRAINT "ParteItem_numero" CHECK ("numero" BETWEEN 1 AND "partes");
ALTER TABLE "ParteItem" ADD CONSTRAINT "ParteItem_partes" CHECK ("partes" BETWEEN 2 AND 20);

-- CreateIndex
CREATE INDEX "Recebimento_pedidoId_idx" ON "Recebimento"("pedidoId");

-- CreateIndex
CREATE INDEX "Recebimento_caixaId_idx" ON "Recebimento"("caixaId");

-- CreateIndex
CREATE INDEX "ParteItem_recebimentoId_idx" ON "ParteItem"("recebimentoId");

-- CreateIndex
CREATE UNIQUE INDEX "ParteItem_itemPedidoId_numero_key" ON "ParteItem"("itemPedidoId", "numero");

-- CreateIndex
CREATE INDEX "ItemPedido_recebimentoId_idx" ON "ItemPedido"("recebimentoId");

-- AddForeignKey
ALTER TABLE "ItemPedido" ADD CONSTRAINT "ItemPedido_recebimentoId_fkey" FOREIGN KEY ("recebimentoId") REFERENCES "Recebimento"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recebimento" ADD CONSTRAINT "Recebimento_lojaId_fkey" FOREIGN KEY ("lojaId") REFERENCES "Loja"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recebimento" ADD CONSTRAINT "Recebimento_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "Pedido"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recebimento" ADD CONSTRAINT "Recebimento_caixaId_fkey" FOREIGN KEY ("caixaId") REFERENCES "Caixa"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recebimento" ADD CONSTRAINT "Recebimento_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recebimento" ADD CONSTRAINT "Recebimento_desfeitoPorId_fkey" FOREIGN KEY ("desfeitoPorId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ParteItem" ADD CONSTRAINT "ParteItem_itemPedidoId_fkey" FOREIGN KEY ("itemPedidoId") REFERENCES "ItemPedido"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ParteItem" ADD CONSTRAINT "ParteItem_recebimentoId_fkey" FOREIGN KEY ("recebimentoId") REFERENCES "Recebimento"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Comandas já finalizadas: um recebimento com a forma, o total e o caixa da finalização (sem vínculo
-- com os itens). Comanda antiga sem caixa ou de valor zero fica sem (caixa e relatório usam o pedido).
INSERT INTO "Recebimento" ("lojaId", "pedidoId", "caixaId", "formaPagamento", "valorCentavos", "criadoEm")
SELECT "lojaId", "id", "caixaId", "formaPagamento", "totalCentavos", COALESCE("finalizadoEm", "atualizadoEm")
FROM "Pedido"
WHERE "canal" = 'SALAO' AND "status" = 'FINALIZADO' AND "caixaId" IS NOT NULL
  AND "formaPagamento" IS NOT NULL AND "totalCentavos" > 0;
