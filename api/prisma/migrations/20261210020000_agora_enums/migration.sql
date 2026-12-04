-- Agora (stories das lojas): denúncia de um cliente vira alerta para o ADMIN. Só o valor do enum
-- (precisa de commit antes de ser usado; a tabela vem na migration seguinte).
ALTER TYPE "TipoAlerta" ADD VALUE 'AGORA_DENUNCIADO';
