-- Aceite manual dos pedidos do cliente (app e site), por loja. Só aditiva: toda loja fica no
-- aceite automático (como sempre) e nenhum pedido existente muda.

CREATE TYPE "AceitePedidos" AS ENUM ('AUTOMATICO', 'MANUAL');
CREATE TYPE "MotivoRecusa" AS ENUM ('PRODUTO_EM_FALTA', 'LOJA_FECHANDO', 'OUTRO', 'SEM_RESPOSTA');

ALTER TABLE "Loja" ADD COLUMN "aceitePedidos" "AceitePedidos" NOT NULL DEFAULT 'AUTOMATICO';

ALTER TABLE "Pedido" ADD COLUMN "aceiteManual" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "aceiteAte" TIMESTAMP(3),
ADD COLUMN "recusadoEm" TIMESTAMP(3),
ADD COLUMN "motivoRecusa" "MotivoRecusa";

-- O prazo só existe no pedido de aceite manual; o pedido aguardando aceite sempre tem o prazo.
ALTER TABLE "Pedido" ADD CONSTRAINT "Pedido_aceite_manual_check"
  CHECK ("aceiteAte" IS NULL OR "aceiteManual");
ALTER TABLE "Pedido" ADD CONSTRAINT "Pedido_aguardando_aceite_check"
  CHECK ("status" <> 'AGUARDANDO_ACEITE' OR ("aceiteManual" AND "aceiteAte" IS NOT NULL));
-- Recusa: data e motivo juntos, só em pedido de aceite manual e cancelado.
ALTER TABLE "Pedido" ADD CONSTRAINT "Pedido_recusa_check"
  CHECK (("recusadoEm" IS NULL) = ("motivoRecusa" IS NULL)
    AND ("recusadoEm" IS NULL OR ("aceiteManual" AND "status" = 'CANCELADO')));

-- Rotina do prazo (a cada 30 s): só os que aguardam aceite.
CREATE INDEX "Pedido_aguardando_aceite_idx" ON "Pedido"("aceiteAte") WHERE "status" = 'AGUARDANDO_ACEITE';

-- Aparelho do cliente para push (aceite, recusa e prazo).
CREATE TABLE "DispositivoPushCliente" (
    "token" VARCHAR(200) NOT NULL,
    "clienteId" INTEGER NOT NULL,
    "plataforma" VARCHAR(10) NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DispositivoPushCliente_pkey" PRIMARY KEY ("token")
);
CREATE INDEX "DispositivoPushCliente_clienteId_idx" ON "DispositivoPushCliente"("clienteId");
ALTER TABLE "DispositivoPushCliente" ADD CONSTRAINT "DispositivoPushCliente_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "Cliente"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DispositivoPushCliente" ADD CONSTRAINT "DispositivoPushCliente_plataforma_check"
  CHECK ("plataforma" IN ('android', 'ios'));
