-- Entregadores do Taaki (Etapa 2: chamado): o chamado de cada pedido de entrega de loja
-- PLATAFORMA (nasce no "Pronto" do PDV), as recusas (o pedido some só para quem recusou) e os
-- aparelhos que recebem push. Só aditiva.

-- CreateEnum
CREATE TYPE "StatusChamado" AS ENUM ('DISPONIVEL', 'ACEITO', 'ENCERRADO');

-- CreateTable
CREATE TABLE "ChamadoEntrega" (
    "pedidoId" INTEGER NOT NULL,
    "lojaId" INTEGER NOT NULL,
    "bairroNome" VARCHAR(80) NOT NULL,
    "status" "StatusChamado" NOT NULL DEFAULT 'DISPONIVEL',
    "disponivelDesde" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "chamadoPorId" INTEGER,
    "entregadorId" INTEGER,
    "aceitoEm" TIMESTAMP(3),
    "retiradoEm" TIMESTAMP(3),
    "encerradoEm" TIMESTAMP(3),
    "alertadoEm" TIMESTAMP(3),

    CONSTRAINT "ChamadoEntrega_pkey" PRIMARY KEY ("pedidoId")
);

-- CreateTable
CREATE TABLE "RecusaChamado" (
    "pedidoId" INTEGER NOT NULL,
    "entregadorId" INTEGER NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecusaChamado_pkey" PRIMARY KEY ("pedidoId","entregadorId")
);

-- CreateTable
CREATE TABLE "DispositivoPush" (
    "token" VARCHAR(200) NOT NULL,
    "usuarioId" INTEGER NOT NULL,
    "plataforma" VARCHAR(10) NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DispositivoPush_pkey" PRIMARY KEY ("token")
);

-- CreateIndex
CREATE INDEX "ChamadoEntrega_status_disponivelDesde_idx" ON "ChamadoEntrega"("status", "disponivelDesde");

-- CreateIndex
CREATE INDEX "ChamadoEntrega_entregadorId_status_idx" ON "ChamadoEntrega"("entregadorId", "status");

-- CreateIndex
CREATE INDEX "ChamadoEntrega_lojaId_idx" ON "ChamadoEntrega"("lojaId");

-- CreateIndex
CREATE INDEX "RecusaChamado_entregadorId_idx" ON "RecusaChamado"("entregadorId");

-- CreateIndex
CREATE INDEX "DispositivoPush_usuarioId_idx" ON "DispositivoPush"("usuarioId");

-- AddForeignKey
ALTER TABLE "ChamadoEntrega" ADD CONSTRAINT "ChamadoEntrega_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "Pedido"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChamadoEntrega" ADD CONSTRAINT "ChamadoEntrega_lojaId_fkey" FOREIGN KEY ("lojaId") REFERENCES "Loja"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChamadoEntrega" ADD CONSTRAINT "ChamadoEntrega_chamadoPorId_fkey" FOREIGN KEY ("chamadoPorId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChamadoEntrega" ADD CONSTRAINT "ChamadoEntrega_entregadorId_fkey" FOREIGN KEY ("entregadorId") REFERENCES "Entregador"("usuarioId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecusaChamado" ADD CONSTRAINT "RecusaChamado_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "ChamadoEntrega"("pedidoId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecusaChamado" ADD CONSTRAINT "RecusaChamado_entregadorId_fkey" FOREIGN KEY ("entregadorId") REFERENCES "Entregador"("usuarioId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DispositivoPush" ADD CONSTRAINT "DispositivoPush_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CHECKs do chamado: aceito sempre com entregador e data (e só com eles); disponível nunca com
-- entregador; encerrado = encerradoEm preenchido; retirada só depois do aceite.
ALTER TABLE "ChamadoEntrega" ADD CONSTRAINT "ChamadoEntrega_aceite_check"
  CHECK (("entregadorId" IS NULL) = ("aceitoEm" IS NULL));
ALTER TABLE "ChamadoEntrega" ADD CONSTRAINT "ChamadoEntrega_status_check"
  CHECK (("status" <> 'DISPONIVEL' OR "entregadorId" IS NULL) AND ("status" <> 'ACEITO' OR "entregadorId" IS NOT NULL));
ALTER TABLE "ChamadoEntrega" ADD CONSTRAINT "ChamadoEntrega_encerrado_check"
  CHECK (("status" = 'ENCERRADO') = ("encerradoEm" IS NOT NULL));
ALTER TABLE "ChamadoEntrega" ADD CONSTRAINT "ChamadoEntrega_retirada_check"
  CHECK ("retiradoEm" IS NULL OR "aceitoEm" IS NOT NULL);
ALTER TABLE "DispositivoPush" ADD CONSTRAINT "DispositivoPush_plataforma_check"
  CHECK ("plataforma" IN ('android', 'ios'));
