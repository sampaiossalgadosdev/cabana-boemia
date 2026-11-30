-- Layouts de impressão (ordem de produção, ticket de entrega, envio do salão à cozinha). Só aditiva.
-- Todo item que já existe conta como enviado à cozinha (enviadoCozinhaEm = criadoEm): nenhuma comanda
-- aberta no dia do deploy despeja papel na cozinha no primeiro "Enviar à cozinha".

-- AlterTable
ALTER TABLE "ItemPedido" ADD COLUMN     "enviadoCozinhaEm" TIMESTAMP(3);
UPDATE "ItemPedido" SET "enviadoCozinhaEm" = "criadoEm";

-- AlterTable
ALTER TABLE "Loja" ADD COLUMN     "imprimirOrdemProducao" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "TrabalhoImpressao" ADD COLUMN     "adicional" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "usuarioId" INTEGER;

-- "ADICIONAL" só em documento de ilha.
ALTER TABLE "TrabalhoImpressao" ADD CONSTRAINT "TrabalhoImpressao_adicional_ilha" CHECK (NOT "adicional" OR "ilhaId" IS NOT NULL);

-- CreateTable
CREATE TABLE "ItemTrabalhoImpressao" (
    "trabalhoId" INTEGER NOT NULL,
    "itemPedidoId" INTEGER NOT NULL,

    CONSTRAINT "ItemTrabalhoImpressao_pkey" PRIMARY KEY ("trabalhoId","itemPedidoId")
);

-- CreateIndex
CREATE INDEX "ItemTrabalhoImpressao_itemPedidoId_idx" ON "ItemTrabalhoImpressao"("itemPedidoId");

-- AddForeignKey
ALTER TABLE "TrabalhoImpressao" ADD CONSTRAINT "TrabalhoImpressao_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItemTrabalhoImpressao" ADD CONSTRAINT "ItemTrabalhoImpressao_trabalhoId_fkey" FOREIGN KEY ("trabalhoId") REFERENCES "TrabalhoImpressao"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItemTrabalhoImpressao" ADD CONSTRAINT "ItemTrabalhoImpressao_itemPedidoId_fkey" FOREIGN KEY ("itemPedidoId") REFERENCES "ItemPedido"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
