-- Cupons da plataforma (aba "Cupons" do app; retaguarda › Cupons do ADMIN). Só aditiva.
-- O ADMIN cria o cupom (valor fixo ou porcentagem sobre os produtos, pedido mínimo, período e a
-- quantidade de resgates); o cliente resgata pelo código e usa num pedido de qualquer loja. Pago
-- pelo Taaki fora do sistema: nenhum lançamento no livro-razão.

-- CreateEnum
CREATE TYPE "TipoCupom" AS ENUM ('VALOR', 'PERCENTUAL');

-- AlterTable
ALTER TABLE "Pedido" ADD COLUMN     "cupomCentavos" INTEGER,
ADD COLUMN     "cupomCodigo" VARCHAR(20),
ADD COLUMN     "cupomId" INTEGER;

-- CreateTable
CREATE TABLE "Cupom" (
    "id" SERIAL NOT NULL,
    "codigo" VARCHAR(20) NOT NULL,
    "descricao" VARCHAR(80),
    "tipo" "TipoCupom" NOT NULL,
    "valorCentavos" INTEGER,
    "percentual" INTEGER,
    "tetoCentavos" INTEGER,
    "minimoCentavos" INTEGER NOT NULL DEFAULT 0,
    "quantidade" INTEGER NOT NULL,
    "inicio" TIMESTAMP(3) NOT NULL,
    "fim" TIMESTAMP(3) NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "criadoPorId" INTEGER,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Cupom_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CupomCliente" (
    "id" SERIAL NOT NULL,
    "cupomId" INTEGER NOT NULL,
    "clienteId" INTEGER,
    "telefoneHash" VARCHAR(64) NOT NULL,
    "resgatadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "pedidoId" INTEGER,
    "usadoEm" TIMESTAMP(3),

    CONSTRAINT "CupomCliente_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Cupom_codigo_key" ON "Cupom"("codigo");

-- CreateIndex
CREATE UNIQUE INDEX "CupomCliente_pedidoId_key" ON "CupomCliente"("pedidoId");

-- CreateIndex
CREATE INDEX "CupomCliente_clienteId_idx" ON "CupomCliente"("clienteId");

-- CreateIndex
CREATE UNIQUE INDEX "CupomCliente_cupomId_telefoneHash_key" ON "CupomCliente"("cupomId", "telefoneHash");

-- CreateIndex
CREATE UNIQUE INDEX "CupomCliente_cupomId_clienteId_key" ON "CupomCliente"("cupomId", "clienteId");

-- AddForeignKey
ALTER TABLE "Pedido" ADD CONSTRAINT "Pedido_cupomId_fkey" FOREIGN KEY ("cupomId") REFERENCES "Cupom"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Cupom" ADD CONSTRAINT "Cupom_criadoPorId_fkey" FOREIGN KEY ("criadoPorId") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CupomCliente" ADD CONSTRAINT "CupomCliente_cupomId_fkey" FOREIGN KEY ("cupomId") REFERENCES "Cupom"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CupomCliente" ADD CONSTRAINT "CupomCliente_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "Cliente"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CupomCliente" ADD CONSTRAINT "CupomCliente_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "Pedido"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Cupom: código, valor ou porcentagem (cada um com os seus campos), faixas e período.
ALTER TABLE "Cupom" ADD CONSTRAINT "Cupom_regras_check"
  CHECK ("codigo" ~ '^[A-Z0-9]{3,20}$'
     AND (("tipo" = 'VALOR' AND "valorCentavos" BETWEEN 1 AND 100000 AND "percentual" IS NULL AND "tetoCentavos" IS NULL)
       OR ("tipo" = 'PERCENTUAL' AND "percentual" BETWEEN 1 AND 100 AND "valorCentavos" IS NULL
           AND ("tetoCentavos" IS NULL OR "tetoCentavos" BETWEEN 1 AND 100000)))
     AND "minimoCentavos" BETWEEN 0 AND 1000000
     AND "quantidade" BETWEEN 1 AND 100000
     AND "fim" > "inicio");

-- Resgate: o pedido e a data de uso juntos.
ALTER TABLE "CupomCliente" ADD CONSTRAINT "CupomCliente_uso_check"
  CHECK (("pedidoId" IS NULL) = ("usadoEm" IS NULL));

-- Pedido: os três juntos, a parte do cupom dentro do desconto total, nunca com o cupom de lançamento.
ALTER TABLE "Pedido" ADD CONSTRAINT "Pedido_cupom_check"
  CHECK (("cupomId" IS NULL AND "cupomCodigo" IS NULL AND "cupomCentavos" IS NULL)
      OR ("cupomId" IS NOT NULL AND "cupomCodigo" IS NOT NULL AND "cupomCentavos" IS NOT NULL
          AND "cupomCentavos" > 0 AND "cupomCentavos" <= "descontoCentavos"
          AND "cupomLancamentoCentavos" IS NULL));

-- Relatório do ADMIN (pedidos com cupom).
CREATE INDEX "Pedido_cupom_idx" ON "Pedido"("cupomId", "criadoEm") WHERE "cupomId" IS NOT NULL;
