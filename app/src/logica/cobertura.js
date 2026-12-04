/**
 * "Tela coberta": camadas que cobrem a tela inteira (área do entregador, aceite
 * dos termos, "Como podemos te chamar?", "Confirme seu celular") avisam
 * enquanto estão abertas. O carrossel de anúncios por baixo não gira nem conta
 * exibição nesse tempo. Sem React Native: testado no Node.
 */
export function criarCobertura() {
  let abertas = 0;
  const ouvintes = new Set();
  const avisar = () => ouvintes.forEach((f) => f());
  return {
    /** Uma camada abriu; devolve a função que a fecha (chamar mais de uma vez não conta de novo). */
    cobrir() {
      abertas += 1;
      avisar();
      let fechou = false;
      return () => {
        if (fechou) return;
        fechou = true;
        abertas -= 1;
        avisar();
      };
    },
    coberta: () => abertas > 0,
    assinar(f) {
      ouvintes.add(f);
      return () => ouvintes.delete(f);
    },
  };
}
