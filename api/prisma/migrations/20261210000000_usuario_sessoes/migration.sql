-- Sair de todos os aparelhos e troca de senha da equipe: access token emitido antes deste instante
-- deixa de valer na hora (além dos refresh revogados). Só aditiva.
ALTER TABLE "Usuario" ADD COLUMN "sessoesValidasDesde" TIMESTAMP(3);
