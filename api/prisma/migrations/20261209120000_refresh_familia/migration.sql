-- Sessões da equipe por família (cada login) e o sucessor de cada refresh trocado. Só aditiva.
-- Reuso de refresh passa a derrubar só a família (o aparelho), não todas as sessões do usuário, e
-- reuso até 2 min depois da troca com o sucessor ainda não usado (resposta perdida) é aceito.
-- gen_random_uuid() é sorteado linha a linha: cada sessão já existente vira uma família própria.

-- AlterTable
ALTER TABLE "RefreshToken" ADD COLUMN     "familiaId" UUID NOT NULL DEFAULT gen_random_uuid(),
ADD COLUMN     "substituidoPorId" INTEGER;

-- CreateIndex
CREATE INDEX "RefreshToken_familiaId_idx" ON "RefreshToken"("familiaId");
