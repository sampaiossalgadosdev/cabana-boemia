-- Tabela de caracteres "cp437" (a básica) para a impressora que ignora a troca de tabela
-- (ESC t), como a Knup de 58 mm: o PDV manda a cp437 e tira só os acentos que ela não tem
-- (ç e é saem; ã e õ saem sem o til).
ALTER TABLE "ImpressoraLoja" DROP CONSTRAINT "ImpressoraLoja_tabela";
ALTER TABLE "ImpressoraLoja" ADD CONSTRAINT "ImpressoraLoja_tabela" CHECK ("tabela" IN ('cp860', 'cp850', 'cp437', 'ascii'));
