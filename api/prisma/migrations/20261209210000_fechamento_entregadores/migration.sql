-- Entregadores do Taaki, Etapa 4: fechamento diário (03:00 a 03:00 de Brasília) com o Pix manual.
-- Livro do entregador (gravado no evento), fechamento por entregador e dia, e o percentual do
-- entregador guardado no pedido. Só aditiva; cria os lançamentos do que já aconteceu.

-- CreateEnum
CREATE TYPE "TipoLancamentoEntregador" AS ENUM ('GANHO', 'PERDA');

-- CreateEnum
CREATE TYPE "StatusFechamentoEntregador" AS ENUM ('AGUARDANDO_PAGAMENTO', 'PAGO', 'SEM_PAGAMENTO');

-- Percentual do entregador na taxa que valia na criação (só com entregador da plataforma).
ALTER TABLE "Pedido" ADD COLUMN "percentualEntregador" INTEGER;
ALTER TABLE "Pedido" ADD CONSTRAINT "Pedido_percentual_entregador_check"
  CHECK ("percentualEntregador" IS NULL
     OR ("percentualEntregador" BETWEEN 0 AND 100 AND "valorEntregadorCentavos" IS NOT NULL));
-- Pedidos antigos: deduzido pelos valores gravados (taxa zero = sem como saber).
UPDATE "Pedido"
   SET "percentualEntregador" = ROUND("valorEntregadorCentavos" * 100.0 / ("valorEntregadorCentavos" + "valorPlataformaEntregaCentavos"))
 WHERE "valorEntregadorCentavos" IS NOT NULL
   AND "valorPlataformaEntregaCentavos" IS NOT NULL
   AND "valorEntregadorCentavos" + "valorPlataformaEntregaCentavos" > 0;

-- CreateTable
CREATE TABLE "LancamentoEntregador" (
    "id" SERIAL NOT NULL,
    "entregadorId" INTEGER NOT NULL,
    "pedidoId" INTEGER NOT NULL,
    "lojaId" INTEGER NOT NULL,
    "tipo" "TipoLancamentoEntregador" NOT NULL,
    "valorCentavos" INTEGER NOT NULL,
    "ocorrenciaId" INTEGER,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fechamentoId" INTEGER,

    CONSTRAINT "LancamentoEntregador_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FechamentoEntregador" (
    "id" SERIAL NOT NULL,
    "entregadorId" INTEGER NOT NULL,
    "dia" DATE NOT NULL,
    "quantidadeEntregas" INTEGER NOT NULL,
    "brutoCentavos" INTEGER NOT NULL,
    "descontosCentavos" INTEGER NOT NULL,
    "saldoAnteriorCentavos" INTEGER NOT NULL,
    "saldoCentavos" INTEGER NOT NULL,
    "status" "StatusFechamentoEntregador" NOT NULL,
    "pagoEm" TIMESTAMP(3),
    "pagoPorId" INTEGER,
    "observacao" VARCHAR(300),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FechamentoEntregador_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LancamentoEntregador_ocorrenciaId_key" ON "LancamentoEntregador"("ocorrenciaId");

-- CreateIndex
CREATE INDEX "LancamentoEntregador_entregadorId_fechamentoId_idx" ON "LancamentoEntregador"("entregadorId", "fechamentoId");

-- CreateIndex
CREATE INDEX "LancamentoEntregador_criadoEm_idx" ON "LancamentoEntregador"("criadoEm");

-- CreateIndex
CREATE INDEX "LancamentoEntregador_fechamentoId_idx" ON "LancamentoEntregador"("fechamentoId");

-- CreateIndex
CREATE INDEX "FechamentoEntregador_dia_idx" ON "FechamentoEntregador"("dia");

-- CreateIndex
CREATE INDEX "FechamentoEntregador_status_idx" ON "FechamentoEntregador"("status");

-- CreateIndex
CREATE UNIQUE INDEX "FechamentoEntregador_entregadorId_dia_key" ON "FechamentoEntregador"("entregadorId", "dia");

-- AddForeignKey
ALTER TABLE "LancamentoEntregador" ADD CONSTRAINT "LancamentoEntregador_entregadorId_fkey" FOREIGN KEY ("entregadorId") REFERENCES "Entregador"("usuarioId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LancamentoEntregador" ADD CONSTRAINT "LancamentoEntregador_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "Pedido"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LancamentoEntregador" ADD CONSTRAINT "LancamentoEntregador_ocorrenciaId_fkey" FOREIGN KEY ("ocorrenciaId") REFERENCES "OcorrenciaEntrega"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LancamentoEntregador" ADD CONSTRAINT "LancamentoEntregador_fechamentoId_fkey" FOREIGN KEY ("fechamentoId") REFERENCES "FechamentoEntregador"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FechamentoEntregador" ADD CONSTRAINT "FechamentoEntregador_entregadorId_fkey" FOREIGN KEY ("entregadorId") REFERENCES "Entregador"("usuarioId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FechamentoEntregador" ADD CONSTRAINT "FechamentoEntregador_pagoPorId_fkey" FOREIGN KEY ("pagoPorId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- GANHO: valor >= 0, sem ocorrência, um por pedido. PERDA: valor < 0, sempre com a ocorrência.
ALTER TABLE "LancamentoEntregador" ADD CONSTRAINT "LancamentoEntregador_tipo_check"
  CHECK (("tipo" = 'GANHO' AND "valorCentavos" >= 0 AND "ocorrenciaId" IS NULL)
      OR ("tipo" = 'PERDA' AND "valorCentavos" < 0 AND "ocorrenciaId" IS NOT NULL));
CREATE UNIQUE INDEX "LancamentoEntregador_ganho_pedido_key" ON "LancamentoEntregador"("pedidoId")
  WHERE "tipo" = 'GANHO';

-- Fechamento: saldo = bruto - descontos + anterior (o negativo do último); sem pagamento = saldo
-- zero ou negativo; pago = data e quem.
ALTER TABLE "FechamentoEntregador" ADD CONSTRAINT "FechamentoEntregador_valores_check"
  CHECK ("quantidadeEntregas" >= 0 AND "brutoCentavos" >= 0 AND "descontosCentavos" >= 0
     AND "saldoAnteriorCentavos" <= 0
     AND "saldoCentavos" = "brutoCentavos" - "descontosCentavos" + "saldoAnteriorCentavos"
     AND (("status" = 'SEM_PAGAMENTO') = ("saldoCentavos" <= 0))
     AND (("status" = 'PAGO') = ("pagoEm" IS NOT NULL))
     AND (("pagoEm" IS NULL) = ("pagoPorId" IS NULL)));

-- Lançamento: só inserção; o único campo que muda é o fechamento, uma vez (de nulo para um).
CREATE FUNCTION "lancamento_entregador_imutavel"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Lançamento % do entregador não pode ser apagado', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."entregadorId" IS DISTINCT FROM OLD."entregadorId"
     OR NEW."pedidoId" IS DISTINCT FROM OLD."pedidoId"
     OR NEW."lojaId" IS DISTINCT FROM OLD."lojaId"
     OR NEW."tipo" IS DISTINCT FROM OLD."tipo"
     OR NEW."valorCentavos" IS DISTINCT FROM OLD."valorCentavos"
     OR NEW."ocorrenciaId" IS DISTINCT FROM OLD."ocorrenciaId"
     OR NEW."criadoEm" IS DISTINCT FROM OLD."criadoEm"
     OR (OLD."fechamentoId" IS NOT NULL AND NEW."fechamentoId" IS DISTINCT FROM OLD."fechamentoId") THEN
    RAISE EXCEPTION 'Lançamento % do entregador não pode ser alterado', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "LancamentoEntregador_imutavel"
  BEFORE UPDATE OR DELETE ON "LancamentoEntregador"
  FOR EACH ROW EXECUTE FUNCTION "lancamento_entregador_imutavel"();

-- Fechamento: não se apaga; os valores nunca mudam; só AGUARDANDO_PAGAMENTO -> PAGO (e o pago não muda mais).
CREATE FUNCTION "fechamento_entregador_imutavel"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Fechamento % do entregador não pode ser apagado', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."entregadorId" IS DISTINCT FROM OLD."entregadorId"
     OR NEW."dia" IS DISTINCT FROM OLD."dia"
     OR NEW."quantidadeEntregas" IS DISTINCT FROM OLD."quantidadeEntregas"
     OR NEW."brutoCentavos" IS DISTINCT FROM OLD."brutoCentavos"
     OR NEW."descontosCentavos" IS DISTINCT FROM OLD."descontosCentavos"
     OR NEW."saldoAnteriorCentavos" IS DISTINCT FROM OLD."saldoAnteriorCentavos"
     OR NEW."saldoCentavos" IS DISTINCT FROM OLD."saldoCentavos"
     OR NEW."criadoEm" IS DISTINCT FROM OLD."criadoEm"
     OR (OLD."status" <> 'AGUARDANDO_PAGAMENTO' AND (NEW."status" IS DISTINCT FROM OLD."status"
         OR NEW."pagoEm" IS DISTINCT FROM OLD."pagoEm"
         OR NEW."pagoPorId" IS DISTINCT FROM OLD."pagoPorId"
         OR NEW."observacao" IS DISTINCT FROM OLD."observacao")) THEN
    RAISE EXCEPTION 'Fechamento % do entregador não pode ser alterado', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "FechamentoEntregador_imutavel"
  BEFORE UPDATE OR DELETE ON "FechamentoEntregador"
  FOR EACH ROW EXECUTE FUNCTION "fechamento_entregador_imutavel"();

-- Lançamentos do que já aconteceu (Etapa 3): o ganho no "Entregue"/"Cliente não atendeu" e cada perda.
INSERT INTO "LancamentoEntregador" ("entregadorId", "pedidoId", "lojaId", "tipo", "valorCentavos", "criadoEm")
SELECT c."entregadorId", c."pedidoId", c."lojaId", 'GANHO', c."ganhoEntregadorCentavos",
       COALESCE(c."entregueEm", c."naoAtendidoEm")
  FROM "ChamadoEntrega" c
 WHERE c."entregadorId" IS NOT NULL
   AND c."ganhoEntregadorCentavos" IS NOT NULL
   AND COALESCE(c."entregueEm", c."naoAtendidoEm") IS NOT NULL
 ORDER BY COALESCE(c."entregueEm", c."naoAtendidoEm"), c."pedidoId";

INSERT INTO "LancamentoEntregador" ("entregadorId", "pedidoId", "lojaId", "tipo", "valorCentavos", "ocorrenciaId", "criadoEm")
SELECT o."entregadorId", o."pedidoId", o."lojaId", 'PERDA', -o."valorCentavos", o."id", o."criadoEm"
  FROM "OcorrenciaEntrega" o
 WHERE o."tipo" = 'PEDIDO_PERDIDO' AND o."entregadorId" IS NOT NULL AND o."valorCentavos" > 0
 ORDER BY o."criadoEm", o."id";
