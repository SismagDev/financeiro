import { DateInput } from "./DateInput";
import { useState, type FormEvent } from "react";
import { BankPaymentFields } from "./BankPaymentFields";
import { Icon, IconLabel } from "./Icon";
import type { OptionLoader, Row } from "../types";
import { liquidSettlementValue } from "../utils/accounts";
import { localDateInputValue } from "../utils/dates";

type Props = {
    account: Row; banks: Row[]; paymentForms: Row[]; remaining: number; busy: boolean;
    formatValue: (key: string, value: Row[string]) => string;
    onSubmit: (event: FormEvent<HTMLFormElement>) => void; onCancel: () => void;
    loadOptions?: OptionLoader;
};
export function SettlementForm({ account, banks, paymentForms, remaining, busy, formatValue, onSubmit, onCancel, loadOptions }: Props) {
    const [base, setBase] = useState(remaining.toFixed(2));
    const [date] = useState(localDateInputValue);
    const [modifier, setModifier] = useState("none");
    const [modifierValue, setModifierValue] = useState("0");
    const discount = modifier === "desconto" ? modifierValue : "0";
    const automaticSurcharge = Math.max(0, Math.round(Number(base) * 100) - Math.round(remaining * 100)) / 100;
    const surcharge = liquidSettlementValue(automaticSurcharge, 0, modifier === "acrescimo" ? Number(modifierValue) : 0);
    const principal = Math.min(Number(base), remaining);
    const finalValue = liquidSettlementValue(principal, Number(discount), surcharge);
    const invalid = !Number.isFinite(finalValue) || principal <= 0 || Number(discount) > principal || finalValue <= 0;
    return <form onSubmit={onSubmit} className="record-form settlement-form">
        <div className={"settle-summary " + (account.tipo === "receber" ? "income-settle" : "expense-settle")}>
            <span title={String(account.descricao)}>{account.tipo === "receber" ? "Recebimento" : "Pagamento"} · {String(account.descricao)}</span>
            <b>Saldo em aberto: {formatValue("valor", remaining)}</b>
        </div>
        <div className="form-grid">
            <BankPaymentFields banks={banks} paymentForms={paymentForms} loadOptions={loadOptions} disabled={busy} />
            <label className="form-field"><IconLabel name="wallet">Valor do saldo a baixar</IconLabel>
                <input type="number" min="0.01" step="0.01" required value={base} onChange={event => setBase(event.target.value)} />
            </label>
            <label className="form-field"><IconLabel name="calendar">Data</IconLabel>
                <DateInput name="data" defaultValue={date} />
            </label>
            {modifier === "none" ? <button type="button" className="text-button" disabled={busy} onClick={() => setModifier("desconto")}>Acrescentar modificador</button> : <>
                <label className="form-field"><IconLabel name="arrows">Modificador</IconLabel>
                    <select aria-label="Modificador" value={modifier} onChange={event => { setModifier(event.target.value); setModifierValue("0"); }}>
                        <option value="acrescimo">Acréscimo</option><option value="desconto">Desconto</option><option value="none">Remover modificador</option>
                    </select>
                </label>
                <label className="form-field"><IconLabel name="wallet">Valor do modificador</IconLabel>
                    <input type="number" min="0" max={modifier === "desconto" ? principal : undefined} step="0.01" required value={modifierValue} onChange={event => setModifierValue(event.target.value)} />
                </label>
            </>}
        </div>
        <input name="valor" type="hidden" value={finalValue.toFixed(2)} />
        <input name="desconto" type="hidden" value={discount} />
        <input name="acrescimo" type="hidden" value={surcharge} />
        {automaticSurcharge > 0 && <p className="field-hint" role="status">O valor informado supera o saldo. Acréscimo automático de {formatValue("valor", automaticSurcharge)} incluído nesta baixa.</p>}
        {invalid && <p className="field-hint" role="alert">Informe uma parte válida do saldo, desconto até esse valor e valor efetivo maior que zero.</p>}
        <div className="modal-actions">
            <button type="button" className="button button-quiet" disabled={busy} onClick={onCancel}><Icon name="close" size={16} /> Cancelar</button>
            <button className="button button-primary" disabled={busy || remaining <= 0 || invalid}>
                {busy ? <span className="spinner" /> : <Icon name="document" size={16} />} Confirmar baixa
            </button>
        </div>
    </form>;
}
