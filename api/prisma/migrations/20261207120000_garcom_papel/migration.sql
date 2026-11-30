-- Papel GARCOM (app Taaki Garçom: só o salão pelo celular; não entra no PDV nem na retaguarda).
-- Migration própria: um valor novo de enum só pode ser usado depois do commit. Só aditiva.

-- AlterEnum
ALTER TYPE "Papel" ADD VALUE 'GARCOM';
