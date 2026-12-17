import { useLayoutEffect, useRef } from 'react';
import { Logo, useLoja } from './Logo.jsx';
import { observarAltura } from '../lib/medida.js';
import { MenuPdv } from './MenuPdv.jsx';
import { IconeBicicleta, IconeMesa, IconeSair } from './Icones.jsx';

export function BarraSuperior({ aba, aoTrocarAba, statusConexao, usuario, aoSair, saindo, caixa, aoAbrirCaixa, aoTrocarLoja, aoAtualizarEstoque }) {
  const loja = useLoja();
  // Altura real da barra (a logo com o nome embaixo passa do --altura-barra): o novo pedido desconta.
  const barra = useRef(null);
  useLayoutEffect(() => observarAltura(barra.current, '--altura-barra-medida'), []);
  return (
    <header className="barra" ref={barra}>
      {/* ☰: tempo estimado, estoque, caixa, conexão e impressora (avisa quando algo precisa de atenção). */}
      <MenuPdv statusConexao={statusConexao} caixa={caixa} aoAbrirCaixa={aoAbrirCaixa} aoAtualizarEstoque={aoAtualizarEstoque} />
      <div className={`barra__loja ${loja?.logoDataUrl ? 'barra__loja--com-nome' : ''}`}>
        <div className="barra__marca">
          <Logo className="barra__logo" />
          {/* Com logo, o nome vem embaixo (sem logo, o nome em texto já está no lugar dela). */}
          {loja?.logoDataUrl && <span className="barra__nome-loja">{loja.nome}</span>}
        </div>
        {aoTrocarLoja && (
          <button type="button" className="botao botao--contorno botao--pequeno" onClick={aoTrocarLoja} title="Trabalhar em outra loja">
            Trocar loja
          </button>
        )}
      </div>

      <nav className="barra__abas" aria-label="Área">
        <button
          type="button"
          className={`aba ${aba === 'salao' ? 'aba--ativa' : ''}`}
          aria-pressed={aba === 'salao'}
          onClick={() => aoTrocarAba('salao')}
        >
          <IconeMesa /> Salão
        </button>
        <button
          type="button"
          className={`aba ${aba === 'delivery' ? 'aba--ativa' : ''}`}
          aria-pressed={aba === 'delivery'}
          onClick={() => aoTrocarAba('delivery')}
        >
          <IconeBicicleta /> Delivery
        </button>
      </nav>

      <div className="barra__direita">
        <span className="barra__usuario" title={usuario.email}>
          {usuario.nome}
        </span>
        <button type="button" className="botao botao--contorno" onClick={aoSair} disabled={saindo}>
          <IconeSair /> Sair
        </button>
      </div>
    </header>
  );
}
