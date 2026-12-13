-- AlterTable
ALTER TABLE "Categoria" ADD COLUMN     "alcoolica" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Pedido" ADD COLUMN     "maioridadeDeclaradaEm" TIMESTAMP(3),
ADD COLUMN     "temBebidaAlcoolica" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "GrupoEscolha" (
    "id" SERIAL NOT NULL,
    "produtoId" INTEGER NOT NULL,
    "titulo" VARCHAR(30) NOT NULL,
    "minimo" INTEGER NOT NULL,
    "maximo" INTEGER NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "ordem" INTEGER NOT NULL DEFAULT 0,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GrupoEscolha_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OpcaoEscolha" (
    "id" SERIAL NOT NULL,
    "grupoId" INTEGER NOT NULL,
    "nome" VARCHAR(40) NOT NULL,
    "precoCentavos" INTEGER NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "ordem" INTEGER NOT NULL DEFAULT 0,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OpcaoEscolha_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ItemPedidoEscolha" (
    "id" SERIAL NOT NULL,
    "itemPedidoId" INTEGER NOT NULL,
    "opcaoEscolhaId" INTEGER NOT NULL,
    "grupoTituloSnapshot" VARCHAR(30) NOT NULL,
    "nomeSnapshot" VARCHAR(40) NOT NULL,
    "precoCentavos" INTEGER NOT NULL,
    "ordem" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ItemPedidoEscolha_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GrupoEscolha_produtoId_titulo_key" ON "GrupoEscolha"("produtoId", "titulo");

-- CreateIndex
CREATE UNIQUE INDEX "OpcaoEscolha_grupoId_nome_key" ON "OpcaoEscolha"("grupoId", "nome");

-- CreateIndex
CREATE INDEX "ItemPedidoEscolha_opcaoEscolhaId_idx" ON "ItemPedidoEscolha"("opcaoEscolhaId");

-- CreateIndex
CREATE UNIQUE INDEX "ItemPedidoEscolha_itemPedidoId_opcaoEscolhaId_key" ON "ItemPedidoEscolha"("itemPedidoId", "opcaoEscolhaId");

-- AddForeignKey
ALTER TABLE "GrupoEscolha" ADD CONSTRAINT "GrupoEscolha_produtoId_fkey" FOREIGN KEY ("produtoId") REFERENCES "Produto"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpcaoEscolha" ADD CONSTRAINT "OpcaoEscolha_grupoId_fkey" FOREIGN KEY ("grupoId") REFERENCES "GrupoEscolha"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItemPedidoEscolha" ADD CONSTRAINT "ItemPedidoEscolha_itemPedidoId_fkey" FOREIGN KEY ("itemPedidoId") REFERENCES "ItemPedido"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItemPedidoEscolha" ADD CONSTRAINT "ItemPedidoEscolha_opcaoEscolhaId_fkey" FOREIGN KEY ("opcaoEscolhaId") REFERENCES "OpcaoEscolha"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Regras (o Prisma não declara CHECK)
ALTER TABLE "GrupoEscolha" ADD CONSTRAINT "GrupoEscolha_titulo_check" CHECK (btrim("titulo") <> '');
ALTER TABLE "GrupoEscolha" ADD CONSTRAINT "GrupoEscolha_regra_check"
  CHECK ("minimo" >= 0 AND "maximo" >= 1 AND "maximo" <= 15 AND "minimo" <= "maximo");
ALTER TABLE "OpcaoEscolha" ADD CONSTRAINT "OpcaoEscolha_nome_check" CHECK (btrim("nome") <> '');
ALTER TABLE "OpcaoEscolha" ADD CONSTRAINT "OpcaoEscolha_preco_check" CHECK ("precoCentavos" >= 0);
ALTER TABLE "ItemPedidoEscolha" ADD CONSTRAINT "ItemPedidoEscolha_preco_check" CHECK ("precoCentavos" >= 0);
-- A declaração de maioridade só existe em pedido com bebida alcoólica.
ALTER TABLE "Pedido" ADD CONSTRAINT "Pedido_maioridade_check"
  CHECK ("maioridadeDeclaradaEm" IS NULL OR "temBebidaAlcoolica");
