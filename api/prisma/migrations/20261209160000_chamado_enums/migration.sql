-- Entregadores do Taaki (Etapa 2: chamado): alerta do chamado sem aceite. Só o valor de enum
-- (ADD VALUE precisa de commit antes de ser usado; a tabela do chamado vem na migration seguinte).
ALTER TYPE "TipoAlerta" ADD VALUE 'CHAMADO_SEM_ACEITE';
