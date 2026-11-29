-- Adicionais (bacon extra, ovo, queijo…) por loja, ligados aos produtos, com snapshot de nome
-- e preço no item do pedido. Quantidade do adicional é POR UNIDADE do item. Não baixam estoque.
-- Só aditiva: pedido antigo não tem adicionais.
-- CreateTable
CREATE TABLE "Adicional" (
    "id" SERIAL NOT NULL,
    "lojaId" INTEGER NOT NULL,
    "nome" VARCHAR(60) NOT NULL,
    "precoCentavos" INTEGER NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "ordem" INTEGER NOT NULL DEFAULT 0,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Adicional_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProdutoAdicional" (
    "produtoId" INTEGER NOT NULL,
    "adicionalId" INTEGER NOT NULL,

    CONSTRAINT "ProdutoAdicional_pkey" PRIMARY KEY ("produtoId","adicionalId")
);

-- CreateTable
CREATE TABLE "ItemPedidoAdicional" (
    "id" SERIAL NOT NULL,
    "itemPedidoId" INTEGER NOT NULL,
    "adicionalId" INTEGER NOT NULL,
    "nomeSnapshot" VARCHAR(60) NOT NULL,
    "precoUnitarioCentavos" INTEGER NOT NULL,
    "quantidade" INTEGER NOT NULL,

    CONSTRAINT "ItemPedidoAdicional_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Adicional_lojaId_nome_key" ON "Adicional"("lojaId", "nome");

-- CreateIndex
CREATE INDEX "ProdutoAdicional_adicionalId_idx" ON "ProdutoAdicional"("adicionalId");

-- CreateIndex
CREATE INDEX "ItemPedidoAdicional_adicionalId_idx" ON "ItemPedidoAdicional"("adicionalId");

-- CreateIndex
CREATE UNIQUE INDEX "ItemPedidoAdicional_itemPedidoId_adicionalId_key" ON "ItemPedidoAdicional"("itemPedidoId", "adicionalId");

-- AddForeignKey
ALTER TABLE "Adicional" ADD CONSTRAINT "Adicional_lojaId_fkey" FOREIGN KEY ("lojaId") REFERENCES "Loja"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProdutoAdicional" ADD CONSTRAINT "ProdutoAdicional_produtoId_fkey" FOREIGN KEY ("produtoId") REFERENCES "Produto"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProdutoAdicional" ADD CONSTRAINT "ProdutoAdicional_adicionalId_fkey" FOREIGN KEY ("adicionalId") REFERENCES "Adicional"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItemPedidoAdicional" ADD CONSTRAINT "ItemPedidoAdicional_itemPedidoId_fkey" FOREIGN KEY ("itemPedidoId") REFERENCES "ItemPedido"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItemPedidoAdicional" ADD CONSTRAINT "ItemPedidoAdicional_adicionalId_fkey" FOREIGN KEY ("adicionalId") REFERENCES "Adicional"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Regras que o Prisma não declara.
ALTER TABLE "Adicional" ADD CONSTRAINT "Adicional_preco_check" CHECK ("precoCentavos" >= 0);
ALTER TABLE "Adicional" ADD CONSTRAINT "Adicional_nome_check" CHECK (length(btrim("nome")) > 0);
ALTER TABLE "ItemPedidoAdicional" ADD CONSTRAINT "ItemPedidoAdicional_preco_check" CHECK ("precoUnitarioCentavos" >= 0);
ALTER TABLE "ItemPedidoAdicional" ADD CONSTRAINT "ItemPedidoAdicional_quantidade_check" CHECK ("quantidade" BETWEEN 1 AND 10);
