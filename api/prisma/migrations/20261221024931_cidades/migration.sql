-- Cidades (lote das cidades, 2026-12-20). Antes, a cidade vizinha era um "bairro" marcado como outra
-- cidade ("Ribeirão do Pinhal", "Santa Amelia - Aldeia"). Agora a cidade é cadastro próprio, com os
-- bairros dela e a taxa padrão do Taaki; toda loja entrega em todos os bairros da cidade dela e das
-- cidades que ligar; a taxa é a da loja (AreaEntrega) ou, sem ela, a do Taaki.
--
-- Dados: nenhum id muda, nenhum endereço é tocado (o endereço aponta para o mesmo bairro). Todos os
-- bairros de hoje vão para a sede (Abatiá), menos as entradas de outra cidade, que viram um bairro da
-- cidade delas: "Ribeirão do Pinhal" = Centro de Ribeirão do Pinhal; "Santa Amelia - Aldeia" = Aldeia
-- de Santa Amelia. As taxas (da loja e do Taaki) ficam como estão.

-- ───────── Cidade ─────────
CREATE TABLE "Cidade" (
    "id" SERIAL NOT NULL,
    "nome" VARCHAR(80) NOT NULL,
    "uf" CHAR(2) NOT NULL DEFAULT 'PR',
    "sede" BOOLEAN NOT NULL DEFAULT false,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "taxaTaakiPadraoCentavos" INTEGER,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Cidade_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Cidade_nome_check" CHECK (length(btrim("nome")) > 0),
    CONSTRAINT "Cidade_uf_check" CHECK ("uf" ~ '^[A-Z]{2}$'),
    CONSTRAINT "Cidade_taxa_taaki_check" CHECK ("taxaTaakiPadraoCentavos" IS NULL OR ("taxaTaakiPadraoCentavos" >= 0 AND "taxaTaakiPadraoCentavos" <= 100000)),
    -- A sede está sempre ativa (é a cidade de quem não tem cidade escolhida).
    CONSTRAINT "Cidade_sede_ativa_check" CHECK (NOT "sede" OR "ativo")
);
CREATE UNIQUE INDEX "Cidade_nome_key" ON "Cidade"("nome");
-- Uma sede só.
CREATE UNIQUE INDEX "Cidade_uma_sede" ON "Cidade"("sede") WHERE "sede";

-- A sede, com a taxa padrão do Taaki que era da plataforma.
INSERT INTO "Cidade" ("nome", "uf", "sede", "taxaTaakiPadraoCentavos")
VALUES ('Abatiá', 'PR', true, (SELECT "taxaTaakiPadraoCentavos" FROM "ConfiguracaoPlataforma" WHERE "id" = 1));

-- ───────── Cidade da loja (null = a sede) ─────────
ALTER TABLE "Loja" ADD COLUMN "cidadeId" INTEGER;
ALTER TABLE "Loja" ADD CONSTRAINT "Loja_cidadeId_fkey" FOREIGN KEY ("cidadeId") REFERENCES "Cidade"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ───────── Bairros nas cidades ─────────
ALTER TABLE "Bairro" ADD COLUMN "cidadeId" INTEGER;
UPDATE "Bairro" SET "cidadeId" = (SELECT "id" FROM "Cidade" WHERE "sede")
WHERE NOT "outraCidade" OR "lojaId" IS NOT NULL;

-- O nome passa a ser único por cidade (o Centro de Ribeirão do Pinhal e o de Santa Amelia).
DROP INDEX "Bairro_nome_cidade_key";

-- Entradas de outra cidade: "Cidade - Bairro" vira o bairro daquela cidade; só "Cidade" vira o Centro.
DO $$
DECLARE
  b RECORD;
  pos INT;
  nome_cidade TEXT;
  nome_bairro TEXT;
  nome_final TEXT;
  cid INT;
  n INT;
BEGIN
  FOR b IN SELECT "id", "nome" FROM "Bairro" WHERE "cidadeId" IS NULL ORDER BY "id" LOOP
    pos := strpos(b."nome", ' - ');
    IF pos > 0 THEN
      nome_cidade := btrim(left(b."nome", pos - 1));
      nome_bairro := btrim(substr(b."nome", pos + 3));
    ELSE
      nome_cidade := btrim(b."nome");
      nome_bairro := 'Centro';
    END IF;
    IF nome_cidade = '' THEN nome_cidade := btrim(b."nome"); END IF;
    IF nome_bairro = '' THEN nome_bairro := 'Centro'; END IF;
    -- Mesma cidade sem diferenciar acento, maiúsculas e espaços.
    SELECT "id" INTO cid FROM "Cidade"
    WHERE btrim(regexp_replace(lower(translate("nome", 'ÁÀÂÃÄÅáàâãäåÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñÝýÿ', 'AAAAAAaaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNnYyy')), '\s+', ' ', 'g'))
        = btrim(regexp_replace(lower(translate(nome_cidade, 'ÁÀÂÃÄÅáàâãäåÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñÝýÿ', 'AAAAAAaaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNnYyy')), '\s+', ' ', 'g'))
    ORDER BY "id" LIMIT 1;
    IF cid IS NULL THEN
      INSERT INTO "Cidade" ("nome") VALUES (left(nome_cidade, 80)) RETURNING "id" INTO cid;
    END IF;
    nome_final := nome_bairro;
    n := 1;
    WHILE EXISTS (SELECT 1 FROM "Bairro" WHERE "cidadeId" = cid AND "lojaId" IS NULL AND "nome" = nome_final) LOOP
      n := n + 1;
      nome_final := nome_bairro || ' ' || n;
    END LOOP;
    UPDATE "Bairro" SET "cidadeId" = cid, "nome" = nome_final WHERE "id" = b."id";
  END LOOP;
END $$;

ALTER TABLE "Bairro" ALTER COLUMN "cidadeId" SET NOT NULL;
ALTER TABLE "Bairro" ADD CONSTRAINT "Bairro_cidadeId_fkey" FOREIGN KEY ("cidadeId") REFERENCES "Cidade"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "Bairro_cidade_nome_key" ON "Bairro"("cidadeId", "nome") WHERE "lojaId" IS NULL;
-- Cópia de compatibilidade: fora da sede = outra cidade.
UPDATE "Bairro" SET "outraCidade" = ("cidadeId" <> (SELECT "id" FROM "Cidade" WHERE "sede"));

-- ───────── Outras cidades ligadas pela loja ─────────
CREATE TABLE "LojaCidade" (
    "lojaId" INTEGER NOT NULL,
    "cidadeId" INTEGER NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LojaCidade_pkey" PRIMARY KEY ("lojaId", "cidadeId")
);
CREATE INDEX "LojaCidade_cidadeId_idx" ON "LojaCidade"("cidadeId");
ALTER TABLE "LojaCidade" ADD CONSTRAINT "LojaCidade_lojaId_fkey" FOREIGN KEY ("lojaId") REFERENCES "Loja"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LojaCidade" ADD CONSTRAINT "LojaCidade_cidadeId_fkey" FOREIGN KEY ("cidadeId") REFERENCES "Cidade"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Motoboy próprio e híbrida: as outras cidades em que a loja já entregava (área ativa num bairro dela).
INSERT INTO "LojaCidade" ("lojaId", "cidadeId")
SELECT DISTINCT a."lojaId", b."cidadeId"
FROM "AreaEntrega" a
JOIN "Bairro" b ON b."id" = a."bairroId"
JOIN "Loja" l ON l."id" = a."lojaId"
WHERE a."ativo" AND b."lojaId" IS NULL AND l."modoEntrega" <> 'PLATAFORMA'
  AND b."cidadeId" <> (SELECT "id" FROM "Cidade" WHERE "sede");

-- Entregador do Taaki: as outras cidades em que o Taaki entregava (exceção ativa num bairro ativo).
INSERT INTO "LojaCidade" ("lojaId", "cidadeId")
SELECT DISTINCT l."id", b."cidadeId"
FROM "Loja" l
CROSS JOIN "Bairro" b
JOIN "TaxaBairroTaaki" t ON t."bairroId" = b."id"
WHERE l."modoEntrega" = 'PLATAFORMA' AND t."ativo" AND b."ativo" AND b."lojaId" IS NULL
  AND b."cidadeId" <> (SELECT "id" FROM "Cidade" WHERE "sede")
ON CONFLICT DO NOTHING;

-- ───────── Bairro não se desliga mais na loja ─────────
-- (só os locais da loja têm o "ativo"; nos bairros do ADMIN a loja entrega sempre)
UPDATE "AreaEntrega" a SET "ativo" = true
FROM "Bairro" b
WHERE b."id" = a."bairroId" AND b."lojaId" IS NULL AND NOT a."ativo";

-- ───────── Taxa por turno sem depender da área ─────────
-- (o bairro sem valor próprio da loja, que segue o Taaki, também pode ter taxa num turno)
ALTER TABLE "TaxaTurno" DROP CONSTRAINT "TaxaTurno_lojaId_bairroId_fkey";
ALTER TABLE "TaxaTurno" ADD CONSTRAINT "TaxaTurno_bairroId_fkey" FOREIGN KEY ("bairroId") REFERENCES "Bairro"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ───────── Bairro do pedido ─────────
ALTER TABLE "Pedido" ADD COLUMN "bairroId" INTEGER;
