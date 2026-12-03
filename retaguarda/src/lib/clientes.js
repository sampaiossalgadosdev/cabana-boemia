/** Tela "Clientes" do ADMIN: textos e validações. Puro (testado). */
import { formatarTelefone } from '@restaurante/shared/telefone';

/** "Google · Apple · Celular" (como a conta entra). */
export function comoEntra(c) {
  const lista = [];
  if (c.google) lista.push('Google');
  if (c.apple) lista.push('Apple');
  if (c.telefone && c.telefoneVerificado) lista.push('Celular');
  return lista.length ? lista.join(' · ') : 'Sem login (cadastro do PDV ou do site)';
}

/** Telefone com a situação: "(43) 99999-0001 · verificado" | "· não verificado" | "Sem telefone". */
export function textoDoTelefone(c) {
  if (!c.telefone) return 'Sem telefone';
  return `${formatarTelefone(c.telefone)} · ${c.telefoneVerificado ? 'verificado' : 'não verificado'}`;
}

/** Só a conta com telefone pode ser desvinculada. */
export const podeDesvincular = (c) => Boolean(c.telefone);

/** Motivo do desvínculo: 3 a 300 caracteres. Devolve a mensagem de erro ou null. */
export function erroDoMotivo(motivo) {
  const t = String(motivo ?? '').trim();
  if (t.length < 3) return 'Informe o motivo (ex.: número reciclado pela operadora).';
  if (t.length > 300) return 'No máximo 300 caracteres.';
  return null;
}

/** Texto da confirmação do desvínculo. */
export function textoDoDesvinculo(c) {
  return (
    `A conta de ${c.nome || c.email || 'cliente sem nome'} perde o telefone ${formatarTelefone(c.telefone)} e a verificação, ` +
    'e todas as sessões dela caem (app e site). O cupom e a campanha deste número continuam gastos e a marca ' +
    '"só pagamento online" do número continua. Quem tiver o número agora entra com ele numa conta nova.'
  );
}
