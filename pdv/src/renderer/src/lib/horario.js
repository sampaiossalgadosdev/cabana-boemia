/**
 * Menu ☰: a loja aberta/fechada e os botões "Fechar loja agora" / "Abrir loja agora".
 * A API decide tudo (`GET /equipe/loja/horario`); aqui só os textos.
 */
import { formatarHora } from './formatar.js';

const diaCivil = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
const diaSemana = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long' });

/** "hoje às 19:00", "amanhã às 11:00", "quinta-feira às 19:00". */
export function quando(iso, agora = new Date()) {
  const d = new Date(iso);
  const hoje = diaCivil.format(agora);
  const amanha = diaCivil.format(new Date(agora.getTime() + 24 * 3600_000));
  const dia = diaCivil.format(d);
  const prefixo = dia === hoje ? 'hoje' : dia === amanha ? 'amanhã' : diaSemana.format(d);
  return `${prefixo} às ${formatarHora(d)}`;
}

/**
 * O que o menu mostra: `{ aberta, titulo, detalhe, acao, desfazer }`.
 * `acao` = `{ tipo: 'FECHAR' | 'ABRIR', rotulo, confirmacao }` ou `{ tipo: null, motivo }`.
 * `desfazer` = rótulo do "voltar ao horário normal" (só aberta antes da hora) ou null.
 */
export function telaDoHorario(h, agora = new Date()) {
  if (!h) return null;
  const por = h.ajuste?.por ? ` por ${h.ajuste.por.nome}` : '';
  const em = h.ajuste?.em ? ` às ${formatarHora(h.ajuste.em)}` : '';

  if (h.aberta) {
    const ate = h.fimEm ? formatarHora(h.fimEm) : null;
    const detalhe = h.antecipada && h.ajuste
      ? `Aberta antes da hora${por}${em} (normalmente abre às ${formatarHora(h.ajuste.ate)})`
      : ate ? `Turno ${h.turno.nome} até ${ate}` : `Turno ${h.turno.nome}`;
    return {
      aberta: true,
      titulo: 'Loja aberta',
      detalhe,
      acao: {
        tipo: 'FECHAR',
        rotulo: 'Fechar loja agora',
        confirmacao: `Fechar a loja até ${ate ?? 'o fim do turno'}? Os pedidos do app e do site param até lá; o PDV continua lançando. Depois volta ao horário normal.`,
      },
      desfazer: h.antecipada ? 'Desfazer (voltar ao horário normal)' : null,
    };
  }

  let detalhe;
  if (h.ajuste?.tipo === 'FECHADA') detalhe = `Fechada até ${formatarHora(h.ajuste.ate)}${por ? ` (fechada${por}${em})` : ''}`;
  else if (h.proximaAbertura) detalhe = `Abre ${quando(h.proximaAbertura.em, agora)} (${h.proximaAbertura.turno.nome})`;
  else detalhe = 'Sem horário de abertura cadastrado';

  if (!h.abrir) return { aberta: false, titulo: 'Loja fechada', detalhe, acao: { tipo: null, motivo: h.motivoSemAbrir }, desfazer: null };
  const confirmacao = h.abrir.tipo === 'REABRIR'
    ? `Reabrir a loja agora no turno ${h.abrir.turno.nome}? Os pedidos do app e do site voltam na hora.`
    : `Abrir agora o turno ${h.abrir.turno.nome}? Normalmente ele abre às ${formatarHora(h.abrir.normalEm)}; a partir daí segue o horário normal.`;
  return {
    aberta: false,
    titulo: 'Loja fechada',
    detalhe,
    acao: { tipo: 'ABRIR', rotulo: 'Abrir loja agora', confirmacao },
    desfazer: null,
  };
}
