import { z } from 'zod';
import { validar } from '../lib/validar.js';
import * as versaoAppService from '../services/versaoApp.service.js';
import { BUILD_MAXIMO, MENSAGEM_ATUALIZACAO_MAX, MODOS_ATUALIZACAO, PLATAFORMAS_APP } from '@restaurante/shared/atualizacao';

const plataformaSchema = z.object({
  plataforma: z.enum(PLATAFORMAS_APP, { error: 'Informe a plataforma: android ou ios' }),
});

const build = z
  .number({ error: 'Use um número inteiro' })
  .int('Use um número inteiro')
  .min(1, 'Mínimo 1')
  .max(BUILD_MAXIMO, `Máximo ${BUILD_MAXIMO}`)
  .nullable();

const salvarSchema = z.object({
  modo: z.enum(MODOS_ATUALIZACAO, { error: 'Escolha o modo' }),
  buildMinimo: build,
  buildRecente: build,
  mensagem: z.string({ error: 'Use texto' }).max(MENSAGEM_ATUALIZACAO_MAX, `Use no máximo ${MENSAGEM_ATUALIZACAO_MAX} caracteres`).nullable().optional(),
  appStoreId: z.string({ error: 'Use só números' }).max(12, 'Use só os números do ID da App Store (6 a 12)').nullable().optional(),
});

/**
 * GET /publico/app/atualizacao?plataforma=android|ios (sem login): o controle de atualizações da
 * plataforma. `no-cache`: o app sempre confere (o ADMIN pode mudar o modo a qualquer hora).
 */
export async function paraApp(req, res) {
  const { plataforma } = validar(plataformaSchema, req.query);
  res.set('Cache-Control', 'no-cache');
  res.json(await versaoAppService.paraApp(plataforma));
}

/** ADMIN: GET /plataforma/versoes-app → { versoes: [android, ios] }. */
export async function listar(req, res) {
  res.json({ versoes: await versaoAppService.listar() });
}

/** ADMIN: PUT /plataforma/versoes-app/:plataforma (o cartão inteiro) → { versao }. */
export async function salvar(req, res) {
  const { plataforma } = validar(plataformaSchema, req.params);
  const dados = validar(salvarSchema, req.body);
  res.json({ versao: await versaoAppService.salvar(plataforma, dados, req.usuario.id) });
}
