-- AlterTable
ALTER TABLE "ItemPedido" ADD COLUMN     "opcaoNomeSnapshot" VARCHAR(40),
ADD COLUMN     "opcaoProdutoId" INTEGER;

-- AlterTable
ALTER TABLE "Produto" ADD COLUMN     "tituloOpcoes" VARCHAR(30);

-- CreateTable
CREATE TABLE "OpcaoProduto" (
    "id" SERIAL NOT NULL,
    "produtoId" INTEGER NOT NULL,
    "nome" VARCHAR(40) NOT NULL,
    "precoCentavos" INTEGER NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "ordem" INTEGER NOT NULL DEFAULT 0,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OpcaoProduto_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OpcaoProduto_produtoId_nome_key" ON "OpcaoProduto"("produtoId", "nome");

-- AddForeignKey
ALTER TABLE "OpcaoProduto" ADD CONSTRAINT "OpcaoProduto_produtoId_fkey" FOREIGN KEY ("produtoId") REFERENCES "Produto"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItemPedido" ADD CONSTRAINT "ItemPedido_opcaoProdutoId_fkey" FOREIGN KEY ("opcaoProdutoId") REFERENCES "OpcaoProduto"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Opções do produto (escolha obrigatória com preço por opção).
ALTER TABLE "OpcaoProduto" ADD CONSTRAINT "OpcaoProduto_preco_check" CHECK ("precoCentavos" > 0);
ALTER TABLE "OpcaoProduto" ADD CONSTRAINT "OpcaoProduto_nome_check" CHECK (btrim("nome") <> '');
-- Título só em produto por unidade e que não é pizza; nunca em branco.
ALTER TABLE "Produto" ADD CONSTRAINT "Produto_opcoes_check"
  CHECK ("tituloOpcoes" IS NULL OR (btrim("tituloOpcoes") <> '' AND "pizza" IS NULL AND "tipoPreco" = 'UNIDADE'));
-- Item: a opção e o snapshot do nome dela juntos (ou nenhum).
ALTER TABLE "ItemPedido" ADD CONSTRAINT "ItemPedido_opcao_check"
  CHECK (("opcaoProdutoId" IS NULL) = ("opcaoNomeSnapshot" IS NULL));
CREATE INDEX "ItemPedido_opcaoProdutoId_idx" ON "ItemPedido"("opcaoProdutoId");
