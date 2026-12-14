-- Auditoria de segurança (14/12/2026): limites de taxa de login e de SMS no banco (sobrevivem ao
-- deploy e valem para todas as instâncias) e o bloqueio do login da equipe por conta.

-- Contadores do express-rate-limit (janela fixa por chave; ver src/lib/limiteNoBanco.js).
CREATE TABLE "LimiteTaxa" (
    "chave" VARCHAR(200) NOT NULL,
    "contagem" INTEGER NOT NULL,
    "reiniciaEm" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "LimiteTaxa_pkey" PRIMARY KEY ("chave"),
    CONSTRAINT "LimiteTaxa_contagem_check" CHECK ("contagem" >= 0)
);
CREATE INDEX "LimiteTaxa_reiniciaEm_idx" ON "LimiteTaxa"("reiniciaEm");

-- Bloqueio por conta do login da equipe (temporário e progressivo; ver bloqueioLogin.service.js).
-- Por e-mail digitado (também os que não existem: a resposta não revela quais contas existem).
CREATE TABLE "TentativaLogin" (
    "email" VARCHAR(254) NOT NULL,
    "falhas" INTEGER NOT NULL DEFAULT 0,
    "nivel" INTEGER NOT NULL DEFAULT 0,
    "bloqueadoAte" TIMESTAMP(3),
    "ultimaFalhaEm" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TentativaLogin_pkey" PRIMARY KEY ("email"),
    CONSTRAINT "TentativaLogin_valores_check" CHECK ("falhas" >= 0 AND "nivel" >= 0)
);
