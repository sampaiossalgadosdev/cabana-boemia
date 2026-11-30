-- Tabela de caracteres "Sem acentos" (valor "ascii") para a impressora que não imprime os
-- acentos certos com cp860 nem cp850: o PDV tira os acentos e manda a tabela básica.
ALTER TABLE "ImpressoraLoja" DROP CONSTRAINT "ImpressoraLoja_tabela";
ALTER TABLE "ImpressoraLoja" ADD CONSTRAINT "ImpressoraLoja_tabela" CHECK ("tabela" IN ('cp860', 'cp850', 'ascii'));
