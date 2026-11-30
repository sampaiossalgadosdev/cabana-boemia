-- Salão pelo celular (app Taaki Garçom). Só aditiva; itens existentes ficam com origem PDV e
-- "quem lançou" nulo (sem preenchimento retroativo).

-- CreateEnum
CREATE TYPE "OrigemLancamento" AS ENUM ('PDV', 'GARCOM');

-- CreateEnum
CREATE TYPE "TipoEnvioGarcom" AS ENUM ('ABRIR_COMANDA', 'LANCAR_ITENS');

-- AlterTable
ALTER TABLE "ItemPedido" ADD COLUMN     "envioGarcomId" UUID,
ADD COLUMN     "lancadoPorId" INTEGER,
ADD COLUMN     "origemLancamento" "OrigemLancamento" NOT NULL DEFAULT 'PDV';

-- AlterTable
ALTER TABLE "Loja" ADD COLUMN     "salaoCelularAtivo" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "EnvioGarcom" (
    "id" UUID NOT NULL,
    "lojaId" INTEGER NOT NULL,
    "usuarioId" INTEGER NOT NULL,
    "tipo" "TipoEnvioGarcom" NOT NULL,
    "pedidoId" INTEGER,
    "resultado" JSONB,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EnvioGarcom_pkey" PRIMARY KEY ("id")
);

-- Item do app do garçom sempre com o envio; o do PDV nunca.
ALTER TABLE "ItemPedido" ADD CONSTRAINT "ItemPedido_origem_envio" CHECK (
  ("origemLancamento" = 'GARCOM') = ("envioGarcomId" IS NOT NULL));

-- Abrir comanda sempre aponta a comanda criada.
ALTER TABLE "EnvioGarcom" ADD CONSTRAINT "EnvioGarcom_abrir_com_pedido" CHECK (
  "tipo" <> 'ABRIR_COMANDA' OR "pedidoId" IS NOT NULL);

-- CreateIndex
CREATE INDEX "EnvioGarcom_pedidoId_idx" ON "EnvioGarcom"("pedidoId");

-- CreateIndex
CREATE INDEX "ItemPedido_envioGarcomId_idx" ON "ItemPedido"("envioGarcomId");

-- AddForeignKey
ALTER TABLE "ItemPedido" ADD CONSTRAINT "ItemPedido_lancadoPorId_fkey" FOREIGN KEY ("lancadoPorId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItemPedido" ADD CONSTRAINT "ItemPedido_envioGarcomId_fkey" FOREIGN KEY ("envioGarcomId") REFERENCES "EnvioGarcom"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvioGarcom" ADD CONSTRAINT "EnvioGarcom_lojaId_fkey" FOREIGN KEY ("lojaId") REFERENCES "Loja"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvioGarcom" ADD CONSTRAINT "EnvioGarcom_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvioGarcom" ADD CONSTRAINT "EnvioGarcom_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "Pedido"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
