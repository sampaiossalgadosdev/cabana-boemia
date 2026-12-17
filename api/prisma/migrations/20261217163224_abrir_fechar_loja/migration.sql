-- AlterTable
ALTER TABLE "Loja" ADD COLUMN     "abertaAte" TIMESTAMP(3),
ADD COLUMN     "abertaTurnoId" INTEGER,
ADD COLUMN     "ajusteHorarioEm" TIMESTAMP(3),
ADD COLUMN     "ajusteHorarioPorId" INTEGER,
ADD COLUMN     "fechadaAte" TIMESTAMP(3);

-- AddForeignKey
ALTER TABLE "Loja" ADD CONSTRAINT "Loja_abertaTurnoId_fkey" FOREIGN KEY ("abertaTurnoId") REFERENCES "Turno"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Loja" ADD CONSTRAINT "Loja_ajusteHorarioPorId_fkey" FOREIGN KEY ("ajusteHorarioPorId") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Nunca fechada e aberta ao mesmo tempo; o turno aberto só com a hora em que vence (o turno pode
-- ser excluído depois: o FK vira NULL e o ajuste passa a ser ignorado); ajuste sempre com a data.
ALTER TABLE "Loja" ADD CONSTRAINT "Loja_ajuste_horario_check" CHECK (
  NOT ("fechadaAte" IS NOT NULL AND "abertaAte" IS NOT NULL)
  AND ("abertaTurnoId" IS NULL OR "abertaAte" IS NOT NULL)
  AND (("fechadaAte" IS NULL AND "abertaAte" IS NULL) OR "ajusteHorarioEm" IS NOT NULL)
);
