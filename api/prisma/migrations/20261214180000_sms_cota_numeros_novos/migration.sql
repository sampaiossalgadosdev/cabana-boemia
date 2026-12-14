-- Auditoria de segurança (M1, 14/12/2026): o contador global de SMS ganha a cota dos números novos
-- (sem conta verificada): o período vai com o sufixo "|n" ("2026-12-14T10|n").
ALTER TABLE "UsoSms" ALTER COLUMN "periodo" TYPE VARCHAR(20);
ALTER TABLE "UsoSms" DROP CONSTRAINT "UsoSms_periodo_check";
ALTER TABLE "UsoSms" ADD CONSTRAINT "UsoSms_periodo_check"
  CHECK ("periodo" ~ '^\d{4}-\d{2}-\d{2}(T\d{2})?(\|n)?$');
