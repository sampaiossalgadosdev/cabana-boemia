-- Entregadores do Taaki, Etapa 5: cupom de lançamento (no lugar da campanha de frete grátis da
-- primeira compra, que continua no código e desligada). Só aditiva.
-- Desconto sobre os produtos (sem a taxa), só na primeira compra pelo app, uma vez por telefone
-- (HMAC) e uma vez por conta. O desconto é pago pelo Taaki fora do sistema (mensalidade da loja):
-- nenhum lançamento no livro-razão.

-- AlterTable
ALTER TABLE "ConfiguracaoPlataforma" ADD COLUMN     "cupomAtivo" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "cupomExigirVerificado" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "cupomFim" TIMESTAMP(3),
ADD COLUMN     "cupomInicio" TIMESTAMP(3),
ADD COLUMN     "cupomOrcamentoCentavos" INTEGER,
ADD COLUMN     "cupomPercentual" INTEGER NOT NULL DEFAULT 7,
ADD COLUMN     "cupomTetoCentavos" INTEGER NOT NULL DEFAULT 300;

-- AlterTable
ALTER TABLE "Pedido" ADD COLUMN     "cupomLancamentoCentavos" INTEGER,
ADD COLUMN     "cupomPercentual" INTEGER,
ADD COLUMN     "cupomTetoCentavos" INTEGER;

-- CreateTable
CREATE TABLE "UsoCupomLancamento" (
    "id" SERIAL NOT NULL,
    "telefoneHash" VARCHAR(64) NOT NULL,
    "clienteId" INTEGER,
    "pedidoId" INTEGER NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UsoCupomLancamento_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "UsoCupomLancamento_telefoneHash_key" ON "UsoCupomLancamento"("telefoneHash");

-- CreateIndex
CREATE UNIQUE INDEX "UsoCupomLancamento_clienteId_key" ON "UsoCupomLancamento"("clienteId");

-- CreateIndex
CREATE UNIQUE INDEX "UsoCupomLancamento_pedidoId_key" ON "UsoCupomLancamento"("pedidoId");

-- AddForeignKey
ALTER TABLE "UsoCupomLancamento" ADD CONSTRAINT "UsoCupomLancamento_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "Cliente"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UsoCupomLancamento" ADD CONSTRAINT "UsoCupomLancamento_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "Pedido"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Configuração: faixas e período coerente.
ALTER TABLE "ConfiguracaoPlataforma" ADD CONSTRAINT "ConfiguracaoPlataforma_cupom_check"
  CHECK ("cupomPercentual" BETWEEN 1 AND 50
     AND "cupomTetoCentavos" BETWEEN 1 AND 5000
     AND ("cupomOrcamentoCentavos" IS NULL OR "cupomOrcamentoCentavos" > 0)
     AND ("cupomInicio" IS NULL OR "cupomFim" IS NULL OR "cupomFim" > "cupomInicio")
     AND (NOT "cupomAtivo" OR ("cupomInicio" IS NOT NULL AND "cupomFim" IS NOT NULL)));

-- Pedido: os três juntos; a parte do cupom dentro do desconto total.
ALTER TABLE "Pedido" ADD CONSTRAINT "Pedido_cupom_lancamento_check"
  CHECK (("cupomLancamentoCentavos" IS NULL AND "cupomPercentual" IS NULL AND "cupomTetoCentavos" IS NULL)
      OR ("cupomLancamentoCentavos" IS NOT NULL AND "cupomPercentual" IS NOT NULL AND "cupomTetoCentavos" IS NOT NULL
          AND "cupomLancamentoCentavos" > 0
          AND "cupomLancamentoCentavos" <= "descontoCentavos"
          AND "cupomPercentual" BETWEEN 1 AND 50
          AND "cupomTetoCentavos" > 0));

-- Relatório do cupom por período.
CREATE INDEX "Pedido_cupom_lancamento_idx" ON "Pedido"("criadoEm") WHERE "cupomLancamentoCentavos" IS NOT NULL;
