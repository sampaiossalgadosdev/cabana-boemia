-- Cupons: o ADMIN escolhe, cupom a cupom, se é preciso o celular confirmado para pegar (padrão: sim).
-- Desligado, basta estar logado; o código do celular do resgate fica vazio quando a conta não tem celular
-- (a regra "uma vez por conta" continua pelo único cupom + conta). Só aditiva.

-- AlterTable
ALTER TABLE "Cupom" ADD COLUMN     "exigirCelularVerificado" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "CupomCliente" ALTER COLUMN "telefoneHash" DROP NOT NULL;
