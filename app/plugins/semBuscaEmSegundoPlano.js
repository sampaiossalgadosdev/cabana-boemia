// iOS: o expo-task-manager sempre põe "fetch" (busca em segundo plano) no UIBackgroundModes do
// Info.plist. O app não usa isso no iPhone: a única tarefa em segundo plano (apagar a notificação
// do chamado que outro entregador aceitou) só é registrada no Android (lib/notificacoes.js), e não
// há expo-background-fetch. Modo declarado sem uso é motivo de pergunta na revisão da App Store.
// Puro (o objeto do Info.plist); usado pelo app.config.js.

export const MODOS_SEM_USO_NO_IOS = ['fetch'];

/** Tira do UIBackgroundModes os modos sem uso (e a chave, se ficar vazia); o resto fica. */
export function tirarModosSemUso(infoPlist, modos = MODOS_SEM_USO_NO_IOS) {
  if (!Array.isArray(infoPlist.UIBackgroundModes)) return infoPlist;
  const restantes = infoPlist.UIBackgroundModes.filter((m) => !modos.includes(m));
  if (restantes.length) infoPlist.UIBackgroundModes = restantes;
  else delete infoPlist.UIBackgroundModes;
  return infoPlist;
}
