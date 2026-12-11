import { useState } from "react";
import { lerBoleto, type Boleto } from "../utils/boleto";
import { reportDate, reportMoney } from "../utils/reports";

export function BoletoReader({ onApply }: { onApply: (valor: number | null, vencimento: string) => Promise<boolean> }) {
    const [codigo, setCodigo] = useState("");
    const [leitura, setLeitura] = useState<Boleto | null>(null);
    const [vencimento, setVencimento] = useState("");
    const [erro, setErro] = useState("");
    const [aplicado, setAplicado] = useState(false);

    function analisar() {
        setErro("");
        setAplicado(false);
        try { setLeitura(lerBoleto(codigo)); }
        catch (failure) {
            setLeitura(null);
            setErro(failure instanceof Error ? failure.message : "Não foi possível ler o código.");
        }
    }

    return <details className="boleto-reader value-adjustments full-field">
        <summary>Ler linha digitável ou código de barras</summary>
        <div className="record-form">
            <label className="form-field">Linha digitável ou código de barras
                <input type="text" inputMode="numeric" autoComplete="off" maxLength={100} value={codigo}
                    onChange={event => { setCodigo(event.target.value); setLeitura(null); setVencimento(""); setErro(""); setAplicado(false); }}
                    onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); if (codigo.trim()) analisar(); } }} />
            </label>
            <div className="account-create-buttons">
                <button type="button" className="button button-secondary" disabled={!codigo.trim()} onClick={analisar}>Ler boleto</button>
            </div>
            {erro && <p role="alert" className="inline-error">{erro}</p>}
            {leitura && <>
                <p className="field-hint" role="status">
                    {leitura.banco ? `Banco ${leitura.banco}` : "Documento de arrecadação"} · {leitura.valor === null ? "Valor a informar" : reportMoney(leitura.valor)}
                </p>
                {leitura.vencimentos.length > 0 && <label className="form-field">Vencimento impresso no boleto
                    <select value={vencimento} onChange={event => { setVencimento(event.target.value); setAplicado(false); }}>
                        <option value="">Selecione a data impressa</option>
                        {leitura.vencimentos.map(data => <option key={data} value={data}>{reportDate(data)}</option>)}
                    </select>
                </label>}
                <div className="account-create-buttons">
                    <button type="button" className="button button-secondary" disabled={aplicado || (leitura.vencimentos.length ? !vencimento : leitura.valor === null)}
                        onClick={async () => { if (await onApply(leitura.valor, vencimento)) setAplicado(true); }}>Usar dados na conta</button>
                </div>
                {aplicado && <p className="field-hint" role="status">Dados preenchidos. Revise a conta antes de gravar.</p>}
            </>}
        </div>
    </details>;
}
