-- Taxa de entrega por turno (só aditiva): a taxa do bairro da área num turno da loja
-- (ex.: grátis na cidade no almoço). Sem linha = a taxa da área de entrega.

-- CreateTable
CREATE TABLE "TaxaTurno" (
    "turnoId" INTEGER NOT NULL,
    "lojaId" INTEGER NOT NULL,
    "bairroId" INTEGER NOT NULL,
    "taxaCentavos" INTEGER NOT NULL,

    CONSTRAINT "TaxaTurno_pkey" PRIMARY KEY ("turnoId","bairroId"),
    CONSTRAINT "TaxaTurno_taxa_check" CHECK ("taxaCentavos" >= 0)
);

-- CreateIndex
CREATE INDEX "TaxaTurno_lojaId_bairroId_idx" ON "TaxaTurno"("lojaId", "bairroId");

-- AddForeignKey
ALTER TABLE "TaxaTurno" ADD CONSTRAINT "TaxaTurno_turnoId_fkey" FOREIGN KEY ("turnoId") REFERENCES "Turno"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaxaTurno" ADD CONSTRAINT "TaxaTurno_lojaId_bairroId_fkey" FOREIGN KEY ("lojaId", "bairroId") REFERENCES "AreaEntrega"("lojaId", "bairroId") ON DELETE CASCADE ON UPDATE CASCADE;
