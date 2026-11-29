-- Layouts de impressão: aviso "CANCELADO" na ilha para itens removidos depois de enviados à cozinha.
-- Só o valor do enum (fica numa migration à parte: o valor novo precisa de commit antes do uso).
ALTER TYPE "TipoTrabalhoImpressao" ADD VALUE 'CANCELAMENTO_ITEM';
