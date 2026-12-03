-- Entregadores do Taaki (Etapa 3: entrega e exceções): Retirei, Cheguei, Entregue, cliente não
-- atendeu, dinheiro pendente, refação (pedido perdido), valores para o fechamento diário dos
-- entregadores (Etapa 4), cliente marcado (só pagamento online) e as ocorrências para o ADMIN.
-- Só aditiva.

-- CreateEnum
CREATE TYPE "TipoOcorrenciaEntrega" AS ENUM ('CLIENTE_NAO_ATENDEU', 'CANCELADO_APOS_ACEITE', 'PEDIDO_PERDIDO');


-- AlterTable
ALTER TABLE "ChamadoEntrega" ADD COLUMN     "chegouEm" TIMESTAMP(3),
ADD COLUMN     "descontoPerdaCentavos" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "dinheiroCentavos" INTEGER,
ADD COLUMN     "dinheiroLiberadoEm" TIMESTAMP(3),
ADD COLUMN     "dinheiroLiberadoPorId" INTEGER,
ADD COLUMN     "dinheiroRecebidoEm" TIMESTAMP(3),
ADD COLUMN     "dinheiroRecebidoPorId" INTEGER,
ADD COLUMN     "entregueEm" TIMESTAMP(3),
ADD COLUMN     "entreguePorId" INTEGER,
ADD COLUMN     "ganhoEntregadorCentavos" INTEGER,
ADD COLUMN     "naoAtendidoEm" TIMESTAMP(3),
ADD COLUMN     "refacaoDesde" TIMESTAMP(3),
ADD COLUMN     "refacaoProntaEm" TIMESTAMP(3),
ADD COLUMN     "refacoes" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "taxaPagaPeloTaakiCentavos" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Cliente" ADD COLUMN     "somenteOnline" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "somenteOnlineEm" TIMESTAMP(3),
ADD COLUMN     "somenteOnlinePedidoId" INTEGER;

-- AlterTable
ALTER TABLE "Pedido" ADD COLUMN     "canceladoPeloCliente" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "devolvidoPorId" INTEGER,
ADD COLUMN     "naoEntregueEm" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "TrabalhoImpressao" ADD COLUMN     "refacao" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "OcorrenciaEntrega" (
    "id" SERIAL NOT NULL,
    "tipo" "TipoOcorrenciaEntrega" NOT NULL,
    "pedidoId" INTEGER NOT NULL,
    "lojaId" INTEGER NOT NULL,
    "entregadorId" INTEGER,
    "valorCentavos" INTEGER,
    "detalhe" VARCHAR(200),
    "registradoPorId" INTEGER,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OcorrenciaEntrega_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OcorrenciaEntrega_criadoEm_idx" ON "OcorrenciaEntrega"("criadoEm");

-- CreateIndex
CREATE INDEX "OcorrenciaEntrega_pedidoId_idx" ON "OcorrenciaEntrega"("pedidoId");

-- CreateIndex
CREATE INDEX "OcorrenciaEntrega_lojaId_idx" ON "OcorrenciaEntrega"("lojaId");

-- CreateIndex
CREATE INDEX "OcorrenciaEntrega_entregadorId_idx" ON "OcorrenciaEntrega"("entregadorId");

-- AddForeignKey
ALTER TABLE "Pedido" ADD CONSTRAINT "Pedido_devolvidoPorId_fkey" FOREIGN KEY ("devolvidoPorId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChamadoEntrega" ADD CONSTRAINT "ChamadoEntrega_entreguePorId_fkey" FOREIGN KEY ("entreguePorId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChamadoEntrega" ADD CONSTRAINT "ChamadoEntrega_dinheiroRecebidoPorId_fkey" FOREIGN KEY ("dinheiroRecebidoPorId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChamadoEntrega" ADD CONSTRAINT "ChamadoEntrega_dinheiroLiberadoPorId_fkey" FOREIGN KEY ("dinheiroLiberadoPorId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OcorrenciaEntrega" ADD CONSTRAINT "OcorrenciaEntrega_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "Pedido"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OcorrenciaEntrega" ADD CONSTRAINT "OcorrenciaEntrega_lojaId_fkey" FOREIGN KEY ("lojaId") REFERENCES "Loja"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OcorrenciaEntrega" ADD CONSTRAINT "OcorrenciaEntrega_entregadorId_fkey" FOREIGN KEY ("entregadorId") REFERENCES "Entregador"("usuarioId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OcorrenciaEntrega" ADD CONSTRAINT "OcorrenciaEntrega_registradoPorId_fkey" FOREIGN KEY ("registradoPorId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- CHECKs da entrega (ordem dos passos e valores).
ALTER TABLE "ChamadoEntrega" ADD CONSTRAINT "ChamadoEntrega_entrega_check"
  CHECK (("chegouEm" IS NULL OR "retiradoEm" IS NOT NULL)
     AND ("naoAtendidoEm" IS NULL OR "chegouEm" IS NOT NULL)
     AND ("entregueEm" IS NULL OR "retiradoEm" IS NOT NULL)
     AND ("entregueEm" IS NULL OR "naoAtendidoEm" IS NULL)
     AND ("entreguePorId" IS NULL OR "entregueEm" IS NOT NULL)
     AND ("refacaoDesde" IS NULL OR "retiradoEm" IS NULL)
     AND ("refacaoProntaEm" IS NULL OR "refacaoDesde" IS NOT NULL)
     AND "refacoes" >= 0);
ALTER TABLE "ChamadoEntrega" ADD CONSTRAINT "ChamadoEntrega_dinheiro_check"
  CHECK (("dinheiroCentavos" IS NULL OR ("dinheiroCentavos" >= 0 AND "entregueEm" IS NOT NULL))
     AND (("dinheiroRecebidoEm" IS NULL) = ("dinheiroRecebidoPorId" IS NULL))
     AND (("dinheiroLiberadoEm" IS NULL) = ("dinheiroLiberadoPorId" IS NULL))
     AND ("dinheiroRecebidoEm" IS NULL OR "dinheiroCentavos" IS NOT NULL)
     AND ("dinheiroLiberadoEm" IS NULL OR "dinheiroCentavos" IS NOT NULL));
ALTER TABLE "ChamadoEntrega" ADD CONSTRAINT "ChamadoEntrega_valores_check"
  CHECK (("ganhoEntregadorCentavos" IS NULL OR "ganhoEntregadorCentavos" >= 0)
     AND "taxaPagaPeloTaakiCentavos" >= 0
     AND "descontoPerdaCentavos" >= 0);
ALTER TABLE "Pedido" ADD CONSTRAINT "Pedido_nao_entregue_check"
  CHECK ("devolvidoPorId" IS NULL OR "naoEntregueEm" IS NOT NULL);
ALTER TABLE "Cliente" ADD CONSTRAINT "Cliente_somente_online_check"
  CHECK ("somenteOnline" = ("somenteOnlineEm" IS NOT NULL));
ALTER TABLE "OcorrenciaEntrega" ADD CONSTRAINT "OcorrenciaEntrega_valor_check"
  CHECK ("valorCentavos" IS NULL OR "valorCentavos" >= 0);
