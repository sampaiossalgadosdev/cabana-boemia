-- Pizza por tamanho, meio a meio e bordas. Só aditiva: produto e item antigos ficam sem pizza.
-- Tamanhos e bordas são da loja; o preço da pizza é o do tamanho (salgada e doce iguais) e o da
-- borda também vem do tamanho. O item do pedido guarda o snapshot do tamanho, da borda e dos sabores.

-- CreateEnum
CREATE TYPE "TipoPizza" AS ENUM ('SALGADA', 'DOCE', 'MONTAR');

-- AlterTable
ALTER TABLE "Produto" ADD COLUMN "pizza" "TipoPizza";

-- AlterTable
ALTER TABLE "ItemPedido" ADD COLUMN     "bordaNomeSnapshot" VARCHAR(60),
ADD COLUMN     "bordaPizzaId" INTEGER,
ADD COLUMN     "bordaPrecoCentavos" INTEGER,
ADD COLUMN     "fatiasSnapshot" INTEGER,
ADD COLUMN     "tamanhoNomeSnapshot" VARCHAR(40),
ADD COLUMN     "tamanhoPizzaId" INTEGER;

-- CreateTable
CREATE TABLE "TamanhoPizza" (
    "id" SERIAL NOT NULL,
    "lojaId" INTEGER NOT NULL,
    "nome" VARCHAR(40) NOT NULL,
    "precoCentavos" INTEGER NOT NULL,
    "fatias" INTEGER NOT NULL,
    "maxSabores" INTEGER NOT NULL,
    "bordaPrecoCentavos" INTEGER NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "ordem" INTEGER NOT NULL DEFAULT 0,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TamanhoPizza_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BordaPizza" (
    "id" SERIAL NOT NULL,
    "lojaId" INTEGER NOT NULL,
    "nome" VARCHAR(60) NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "ordem" INTEGER NOT NULL DEFAULT 0,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BordaPizza_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ItemPedidoSabor" (
    "id" SERIAL NOT NULL,
    "itemPedidoId" INTEGER NOT NULL,
    "produtoId" INTEGER NOT NULL,
    "nomeSnapshot" TEXT NOT NULL,
    "ordem" INTEGER NOT NULL,

    CONSTRAINT "ItemPedidoSabor_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TamanhoPizza_lojaId_nome_key" ON "TamanhoPizza"("lojaId", "nome");

-- CreateIndex
CREATE UNIQUE INDEX "BordaPizza_lojaId_nome_key" ON "BordaPizza"("lojaId", "nome");

-- CreateIndex
CREATE INDEX "ItemPedidoSabor_produtoId_idx" ON "ItemPedidoSabor"("produtoId");

-- CreateIndex
CREATE UNIQUE INDEX "ItemPedidoSabor_itemPedidoId_ordem_key" ON "ItemPedidoSabor"("itemPedidoId", "ordem");

-- CreateIndex
CREATE UNIQUE INDEX "ItemPedidoSabor_itemPedidoId_produtoId_key" ON "ItemPedidoSabor"("itemPedidoId", "produtoId");

-- CreateIndex
CREATE INDEX "ItemPedido_tamanhoPizzaId_idx" ON "ItemPedido"("tamanhoPizzaId");

-- CreateIndex
CREATE INDEX "ItemPedido_bordaPizzaId_idx" ON "ItemPedido"("bordaPizzaId");

-- AddForeignKey
ALTER TABLE "ItemPedido" ADD CONSTRAINT "ItemPedido_tamanhoPizzaId_fkey" FOREIGN KEY ("tamanhoPizzaId") REFERENCES "TamanhoPizza"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItemPedido" ADD CONSTRAINT "ItemPedido_bordaPizzaId_fkey" FOREIGN KEY ("bordaPizzaId") REFERENCES "BordaPizza"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TamanhoPizza" ADD CONSTRAINT "TamanhoPizza_lojaId_fkey" FOREIGN KEY ("lojaId") REFERENCES "Loja"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BordaPizza" ADD CONSTRAINT "BordaPizza_lojaId_fkey" FOREIGN KEY ("lojaId") REFERENCES "Loja"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItemPedidoSabor" ADD CONSTRAINT "ItemPedidoSabor_itemPedidoId_fkey" FOREIGN KEY ("itemPedidoId") REFERENCES "ItemPedido"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItemPedidoSabor" ADD CONSTRAINT "ItemPedidoSabor_produtoId_fkey" FOREIGN KEY ("produtoId") REFERENCES "Produto"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ───── Regras que o Prisma não declara ─────

-- Tamanho: preço > 0, fatias de 1 a 64, de 1 a 6 sabores, borda >= 0, nome não vazio.
ALTER TABLE "TamanhoPizza" ADD CONSTRAINT "TamanhoPizza_valores_check" CHECK (
  "precoCentavos" > 0 AND "fatias" BETWEEN 1 AND 64 AND "maxSabores" BETWEEN 1 AND 6
  AND "bordaPrecoCentavos" >= 0 AND length(btrim("nome")) > 0
);
ALTER TABLE "BordaPizza" ADD CONSTRAINT "BordaPizza_nome_check" CHECK (length(btrim("nome")) > 0);

-- Produto de pizza: por unidade e sem estoque próprio (o preço é o do tamanho).
ALTER TABLE "Produto" ADD CONSTRAINT "Produto_pizza_check" CHECK (
  "pizza" IS NULL OR ("tipoPreco" = 'UNIDADE' AND "controlaEstoque" = false)
);

-- Um só "Monte sua pizza" por loja.
CREATE UNIQUE INDEX "Produto_um_montar" ON "Produto"("lojaId") WHERE "pizza" = 'MONTAR';

-- Item: tamanho tudo ou nada (sem peso), borda tudo ou nada e só com tamanho.
ALTER TABLE "ItemPedido" ADD CONSTRAINT "ItemPedido_pizza_check" CHECK (
  (
    ("tamanhoPizzaId" IS NULL AND "tamanhoNomeSnapshot" IS NULL AND "fatiasSnapshot" IS NULL)
    OR ("tamanhoPizzaId" IS NOT NULL AND "tamanhoNomeSnapshot" IS NOT NULL AND "fatiasSnapshot" IS NOT NULL
        AND "pesoGramas" IS NULL)
  )
  AND (
    ("bordaPizzaId" IS NULL AND "bordaNomeSnapshot" IS NULL AND "bordaPrecoCentavos" IS NULL)
    OR ("bordaPizzaId" IS NOT NULL AND "bordaNomeSnapshot" IS NOT NULL AND "bordaPrecoCentavos" >= 0
        AND "tamanhoPizzaId" IS NOT NULL)
  )
);
