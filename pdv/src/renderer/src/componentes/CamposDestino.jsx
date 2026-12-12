/**
 * Campos de uma impressora da loja (principal ou ilha): USB (nome no Windows) ou rede
 * (IP e porta, padrão 9100), largura, tabela, guilhotina e, só na principal, o QR do mapa.
 * `travado`: só leitura (atendente; só o dono muda).
 */
export function CamposDestino({ id, form, impressoras, mudar, travado, comQr = false }) {
  // Nome salvo que não aparece mais no Windows continua na lista (para ver o que estava).
  const opcoes = form.nomeWindows && !impressoras.includes(form.nomeWindows) ? [form.nomeWindows, ...impressoras] : impressoras;
  return (
    <fieldset className="destino__campos" disabled={travado}>
      <div className="painel__linha">
        {[['USB', 'USB (instalada no Windows)'], ['REDE', 'Rede (IP)']].map(([v, rotulo]) => (
          <label key={v} className={`opcao ${form.tipo === v ? 'opcao--marcada' : ''}`}>
            <input type="radio" name={`tipo-${id}`} checked={form.tipo === v} onChange={() => mudar('tipo', v)} />
            {rotulo}
          </label>
        ))}
      </div>

      {form.tipo === 'USB' ? (
        <label className="campo">
          <span>Impressora instalada no Windows</span>
          <select value={form.nomeWindows} onChange={(e) => mudar('nomeWindows', e.target.value)}>
            <option value="">Escolha…</option>
            {opcoes.map((nome) => (
              <option key={nome} value={nome}>{nome}</option>
            ))}
          </select>
        </label>
      ) : (
        <div className="destino__rede">
          <label className="campo">
            <span>IP da impressora</span>
            <input value={form.ip} inputMode="decimal" placeholder="192.168.0.50" maxLength={15}
              onChange={(e) => mudar('ip', e.target.value.replace(/[^\d.]/g, ''))} />
          </label>
          <label className="campo destino__porta">
            <span>Porta</span>
            <input value={form.porta ?? ''} inputMode="numeric" placeholder="9100" maxLength={5}
              onChange={(e) => mudar('porta', e.target.value.replace(/\D/g, ''))} />
          </label>
        </div>
      )}

      <div className="painel__linha">
        <label className="campo">
          <span>Largura do papel</span>
          <select value={form.largura} onChange={(e) => mudar('largura', Number(e.target.value))}>
            <option value={48}>80 mm (48 colunas)</option>
            <option value={32}>58 mm (32 colunas)</option>
          </select>
        </label>
        <label className="campo">
          <span>Tabela de caracteres</span>
          <select value={form.tabela} onChange={(e) => mudar('tabela', e.target.value)}>
            <option value="cp860">cp860 (português)</option>
            <option value="cp850">cp850 (multilíngue)</option>
            <option value="cp437">cp437 (básica: ç e é saem, ã sai sem til)</option>
            <option value="ascii">Sem acentos (se os acentos saírem errados)</option>
          </select>
        </label>
        <label className="opcao opcao--caixa">
          <input type="checkbox" checked={form.guilhotina} onChange={(e) => mudar('guilhotina', e.target.checked)} />
          Cortar o papel (guilhotina)
        </label>
        {comQr && (
          <label className="opcao opcao--caixa">
            <input type="checkbox" checked={form.qrMapa !== false} onChange={(e) => mudar('qrMapa', e.target.checked)} />
            QR code do mapa no cupom de entrega
          </label>
        )}
      </div>
    </fieldset>
  );
}
