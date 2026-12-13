/** Schemas zod compartilhados entre o site (cliente) e a equipe (PDV). */
import { z } from 'zod';
import { normalizarTelefone, MENSAGEM_TELEFONE_INVALIDO } from '@restaurante/shared/telefone';
import { MINIMO_COMPLEMENTO } from '@restaurante/shared/endereco';

/** Celular brasileiro (DDD + 9 dígitos); sai só com números. */
export const telefone = z.string({ error: MENSAGEM_TELEFONE_INVALIDO }).transform((v, ctx) => {
  const n = normalizarTelefone(v);
  if (!n) {
    ctx.addIssue({ code: 'custom', message: MENSAGEM_TELEFONE_INVALIDO });
    return z.NEVER;
  }
  return n;
});

/** Texto opcional: vazio ou ausente vira null. */
export const opcional = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

export const enderecoSchema = z.object({
  rua: z.string({ error: 'Informe a rua' }).trim().min(1, 'Informe a rua').max(120),
  numero: z.string({ error: 'Informe o número' }).trim().min(1, 'Informe o número').max(20),
  complemento: opcional(120),
  referencia: opcional(200),
  bairroId: z.number({ error: 'Escolha o bairro' }).int().positive(),
  principal: z.boolean().optional(),
  // Pino no mapa (opcional): os dois juntos (conferido no service). Ausente no PUT = não mexe,
  // a não ser que rua, número ou bairro mudem (aí o pino antigo é apagado); null = apaga.
  latitude: z.number({ error: 'Posição inválida' }).min(-90).max(90).nullish(),
  longitude: z.number({ error: 'Posição inválida' }).min(-180).max(180).nullish(),
});

/**
 * Endereço do cliente (app e site): complemento e referência obrigatórios, 2 a 120/200 caracteres
 * (o PDV continua com o `enderecoSchema`, opcionais).
 */
const textoObrigatorio = (max, mensagem) =>
  z.string({ error: mensagem }).trim().min(MINIMO_COMPLEMENTO, mensagem).max(max);
export const enderecoClienteSchema = enderecoSchema.extend({
  complemento: textoObrigatorio(120, 'Informe o complemento (pelo menos 2 letras)'),
  referencia: textoObrigatorio(200, 'Informe um ponto de referência (pelo menos 2 letras)'),
});

export const idSchema = z.object({ id: z.coerce.number().int().positive() });

/**
 * Adicionais escolhidos num item: id e quantidade POR UNIDADE do item (1 a 10),
 * até 20 diferentes, sem repetir. Preço ou nome vindos do corpo são descartados
 * pelo zod (o preço sai do banco). Ausente = sem adicionais.
 */
export const adicionaisSchema = z
  .array(
    z.object({
      adicionalId: z.number({ error: 'Adicional inválido' }).int().positive(),
      quantidade: z.number({ error: 'Quantidade do adicional inválida' }).int().min(1).max(10),
    }),
    { error: 'Adicionais inválidos' },
  )
  .max(20, 'No máximo 20 adicionais por item')
  .refine((l) => new Set(l.map((a) => a.adicionalId)).size === l.length, 'Adicional repetido no mesmo item');

/**
 * Pizza do item: tamanho, sabores (ids dos produtos, na ordem; sem eles, o sabor do card) e a
 * borda. Repetição, máximo do tamanho e mistura doce/salgado são conferidos no service (422).
 */
export const pizzaSchema = z.object(
  {
    tamanhoId: z.number({ error: 'Escolha o tamanho da pizza' }).int().positive(),
    sabores: z.array(z.number({ error: 'Sabor inválido' }).int().positive(), { error: 'Sabores inválidos' }).max(6, 'No máximo 6 sabores').optional(),
    bordaId: z.number({ error: 'Borda inválida' }).int().positive().nullable().optional(),
  },
  { error: 'Pizza inválida' },
);

/**
 * Item de pedido. Só produtoId, quantidade, observação e adicionais (id e
 * quantidade): qualquer outro campo (ex.: precoCentavos) é descartado pelo zod
 * e o preço sai do banco.
 */
/** Opção escolhida do produto (ex.: Jarra): obrigatória quando o produto tem opções (service). */
export const opcaoIdSchema = z.number({ error: 'Opção inválida' }).int().positive().nullish();

/** Outras escolhas marcadas (ids das opções; mínimo, máximo e acréscimo conferidos no service). */
export const escolhasSchema = z.array(z.number({ error: 'Escolha inválida' }).int().positive()).max(75, 'Escolhas demais').optional();

export const itemPedidoSchema = z.object({
  produtoId: z.number({ error: 'Item inválido' }).int().positive(),
  quantidade: z.number({ error: 'Quantidade inválida' }).int().min(1).max(20),
  observacao: opcional(140),
  adicionais: adicionaisSchema.optional(),
  pizza: pizzaSchema.optional(),
  opcaoId: opcaoIdSchema,
  escolhas: escolhasSchema,
});

/** Troco só faz sentido em dinheiro (o "maior que o total" é conferido no service). */
export function trocoSoEmDinheiro(d, ctx) {
  if (d.trocoParaCentavos != null && d.formaPagamento !== 'DINHEIRO') {
    ctx.addIssue({ code: 'custom', path: ['trocoParaCentavos'], message: 'Troco só para pagamento em dinheiro' });
  }
}

/** Estoque de insumo informado (inteiro >= 0; a unidade do insumo fica para outro lote). */
export const quantidadeInsumo = z
  .number({ error: 'Informe a quantidade' })
  .int('Use um número inteiro')
  .min(0, 'A quantidade não pode ser negativa')
  .max(1_000_000, 'Quantidade grande demais');

/**
 * Informe dos insumos do dia (PDV e retaguarda): vários de uma vez, sem repetir. O tipo é
 * obrigatório e sem padrão: SUBSTITUIR (contagem) ou SOMAR (chegou mais).
 */
export const informesSchema = z.object({
  informes: z
    .array(
      z.object({
        insumoId: z.number({ error: 'Insumo inválido' }).int().positive(),
        tipo: z.enum(['SUBSTITUIR', 'SOMAR'], { error: 'Escolha substituir ou somar' }),
        quantidade: quantidadeInsumo,
      }),
      { error: 'Informe os insumos' },
    )
    .min(1, 'Informe ao menos um insumo')
    .max(50, 'No máximo 50 insumos por vez')
    .refine((l) => new Set(l.map((i) => i.insumoId)).size === l.length, 'Insumo repetido'),
});
