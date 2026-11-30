-- Receber por item (salão): valores de enum, num commit à parte (o Postgres exige o commit antes do uso).

-- CreateEnum
CREATE TYPE "TicketContaSalao" AS ENUM ('SEMPRE', 'NUNCA', 'PERGUNTAR');

-- AlterEnum
ALTER TYPE "TipoTrabalhoImpressao" ADD VALUE 'PRE_CONTA';
