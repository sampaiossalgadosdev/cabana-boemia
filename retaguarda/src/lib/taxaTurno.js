/**
 * Taxa de entrega por turno (tela "Frete por bairro/cidade"): cada bairro da loja pode ter outra taxa
 * num turno (ex.: grátis na cidade no almoço). Em branco = a taxa normal do bairro.
 * Funções puras (testadas em test/taxaTurno.test.js).
 */
import { formatarReais } from './dinheiro.js';

// null = o bairro ainda sem valor (sem taxa da loja e sem a do Taaki).
const textoTaxa = (centavos) => (centavos == null ? 'Sem valor' : centavos ? formatarReais(centavos) : 'Grátis');

/** Formulário de um turno: `{ [bairroId]: centavos | null }` (null = segue a taxa padrão). */
export function formularioDoTurno(bairros, turnoId) {
  return Object.fromEntries(bairros.map((b) => [b.id, b.taxasPorTurno?.find((t) => t.turnoId === turnoId)?.taxaCentavos ?? null]));
}

/** Corpo do PUT: só os bairros com taxa própria no turno. */
export function taxasParaApi(formulario) {
  return Object.entries(formulario)
    .filter(([, centavos]) => centavos != null)
    .map(([bairroId, taxaCentavos]) => ({
      bairroId: Number(bairroId),
      taxaCentavos,
    }));
}

/** O formulário mudou em relação ao que está gravado? */
export function mudouOTurno(bairros, turnoId, formulario) {
  const gravado = formularioDoTurno(bairros, turnoId);
  return Object.keys(gravado).some((id) => (gravado[id] ?? null) !== (formulario[id] ?? null));
}

/** Todos os bairros com a mesma taxa no turno (ex.: 0 = "Grátis em todos"). */
export const todosCom = (bairros, centavos) => Object.fromEntries(bairros.map((b) => [b.id, centavos]));

/**
 * Resumo do bairro na tabela principal: `["Almoço: Grátis"]` para cada turno com taxa própria
 * (na ordem dos turnos dados; turno que não existe mais é ignorado).
 */
export function resumoPorTurno(bairro, turnos) {
  const nomes = new Map(turnos.map((t) => [t.id, t.nome]));
  return turnos
    .map((t) => bairro.taxasPorTurno?.find((x) => x.turnoId === t.id))
    .filter((t) => t && nomes.has(t.turnoId))
    .map((t) => `${nomes.get(t.turnoId)}: ${textoTaxa(t.taxaCentavos)}`);
}

/** Texto da taxa padrão no campo vazio ("Padrão: R$ 5,00"). */
export const textoPadrao = (centavos) => `Padrão: ${textoTaxa(centavos)}`;
