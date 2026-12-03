-- Verificação por SMS (Comtele): só os valores novos dos enums (precisam de commit antes do uso).
-- O cliente saiu de todos os aparelhos (registro de acesso).
ALTER TYPE "EventoAcesso" ADD VALUE 'SAIR_TODOS';
-- Limite global de SMS de verificação atingido (alerta para o ADMIN).
ALTER TYPE "TipoAlerta" ADD VALUE 'SMS_LIMITE';
