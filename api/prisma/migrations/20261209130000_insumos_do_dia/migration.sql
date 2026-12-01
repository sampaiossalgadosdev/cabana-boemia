-- Insumos do dia: "Informar todo dia", registro de cada informe e o WhatsApp do dono da loja. Só aditiva.

-- CreateEnum
CREATE TYPE "TipoInformeInsumo" AS ENUM ('SUBSTITUIR', 'SOMAR');

-- AlterTable
ALTER TABLE "Insumo" ADD COLUMN     "informarTodoDia" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Loja" ADD COLUMN     "whatsappDono" VARCHAR(13) NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "InformeInsumo" (
    "id" SERIAL NOT NULL,
    "lojaId" INTEGER NOT NULL,
    "insumoId" INTEGER NOT NULL,
    "dataRef" DATE NOT NULL,
    "tipo" "TipoInformeInsumo" NOT NULL,
    "quantidade" INTEGER NOT NULL,
    "estoqueAntes" INTEGER NOT NULL,
    "estoqueDepois" INTEGER NOT NULL,
    "usuarioId" INTEGER,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InformeInsumo_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InformeInsumo_lojaId_dataRef_insumoId_idx" ON "InformeInsumo"("lojaId", "dataRef", "insumoId");

-- CreateIndex
CREATE INDEX "InformeInsumo_insumoId_idx" ON "InformeInsumo"("insumoId");

-- AddForeignKey
ALTER TABLE "InformeInsumo" ADD CONSTRAINT "InformeInsumo_lojaId_fkey" FOREIGN KEY ("lojaId") REFERENCES "Loja"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InformeInsumo" ADD CONSTRAINT "InformeInsumo_insumoId_fkey" FOREIGN KEY ("insumoId") REFERENCES "Insumo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InformeInsumo" ADD CONSTRAINT "InformeInsumo_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Informe: quantidade >= 0 e o estoque depois coerente com o tipo (SUBSTITUIR = a quantidade;
-- SOMAR = antes + quantidade). Estoque nunca negativo.
ALTER TABLE "InformeInsumo" ADD CONSTRAINT "InformeInsumo_quantidade_check" CHECK ("quantidade" >= 0);
ALTER TABLE "InformeInsumo" ADD CONSTRAINT "InformeInsumo_estoques_check" CHECK (
  "estoqueAntes" >= 0 AND (
    ("tipo" = 'SUBSTITUIR' AND "estoqueDepois" = "quantidade") OR
    ("tipo" = 'SOMAR' AND "estoqueDepois" = "estoqueAntes" + "quantidade")
  )
);

-- WhatsApp do dono: vazio ou só dígitos com o 55 (DDD + 8 ou 9 dígitos), como o da loja normalizado.
ALTER TABLE "Loja" ADD CONSTRAINT "Loja_whatsappDono_check" CHECK ("whatsappDono" = '' OR "whatsappDono" ~ '^55[0-9]{10,11}$');
