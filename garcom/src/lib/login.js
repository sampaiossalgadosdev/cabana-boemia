/**
 * Mensagens do login do app do garçom (puras, testadas). A conta bloqueada por senhas erradas
 * (15 min, depois 30, 60, até 2 h; auditoria de segurança de 14/12/2026) vem com o tempo que falta
 * em detalhes.segundos.
 */

/** 45 → "45 segundos"; 900 → "15 minutos"; 3600 → "1 hora"; 5400 → "1 hora e 30 minutos". */
export function tempoDeEspera(segundos) {
  const s = Math.max(1, Math.ceil(Number(segundos) || 0));
  if (s < 60) return `${s} segundo${s === 1 ? '' : 's'}`;
  const total = Math.ceil(s / 60);
  if (total < 60) return `${total} minuto${total === 1 ? '' : 's'}`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  const horas = `${h} hora${h === 1 ? '' : 's'}`;
  return m ? `${horas} e ${m} minuto${m === 1 ? '' : 's'}` : horas;
}

/** Erro do login → texto da tela. */
export function mensagemDoLogin(err) {
  if (err?.status === 401) return 'Email ou senha inválidos.';
  if (err?.codigo === 'CONTA_BLOQUEADA') {
    const segundos = Number(err.detalhes?.segundos);
    return segundos > 0
      ? `Muitas senhas erradas nesta conta. Tente de novo em ${tempoDeEspera(segundos)}.`
      : 'Muitas senhas erradas nesta conta. Aguarde alguns minutos e tente de novo.';
  }
  return err?.message || 'Não foi possível entrar. Tente de novo.';
}
