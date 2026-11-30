-- Presença do agente de impressão da loja (aviso "PDV da loja desconectado" no app do garçom). Só aditiva.

-- AlterTable
ALTER TABLE "Loja" ADD COLUMN     "agenteVistoEm" TIMESTAMP(3);
