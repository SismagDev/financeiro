import { useState } from "react";
import type { OptionLoader, Row } from "../types";
import { Combobox } from "./Combobox";
import { IconLabel } from "./Icon";
import { bankColumns, bankOption, paymentColumns, paymentOption } from "../utils/combobox-options";

export type BankPayment = { banco_id: string; forma_pagamento_id: string };
type Props = {
    banks: Row[]; paymentForms: Row[]; loadOptions?: OptionLoader; initial?: Partial<BankPayment>;
    value?: BankPayment; onChange?: (value: BankPayment) => void; required?: boolean; disabled?: boolean;
};

export function BankPaymentFields({ banks, paymentForms, loadOptions, initial, value, onChange, required = true, disabled = false }: Props) {
    const [selection, setSelection] = useState<BankPayment>({ banco_id: initial?.banco_id || "", forma_pagamento_id: initial?.forma_pagamento_id || "" });
    const current = value ?? selection;
    function change(next: BankPayment) { setSelection(next); onChange?.(next); }
    return <>
        <label className="form-field full-field"><IconLabel name="bank">Banco</IconLabel>
            <Combobox name="banco_id" label="Banco" required={required} disabled={disabled} source="bancos" loadOptions={loadOptions}
                value={current.banco_id} onChange={banco_id => change({ banco_id, forma_pagamento_id: "" })}
                columns={bankColumns} options={banks.map(bankOption)} />
        </label>
        <label className="form-field full-field"><IconLabel name="card">Forma de pagamento</IconLabel>
            <Combobox key={current.banco_id} name="forma_pagamento_id" label="Forma de pagamento" required={required} disabled={disabled || !current.banco_id}
                placeholder={current.banco_id ? "Selecione uma opção" : "Selecione o banco primeiro"}
                source={current.banco_id ? `formasBanco:${current.banco_id}` : undefined} loadOptions={loadOptions}
                value={current.forma_pagamento_id} onChange={forma_pagamento_id => change({ ...current, forma_pagamento_id })}
                columns={paymentColumns} options={paymentForms.filter(row => row.id === current.forma_pagamento_id || (row.banco_id === current.banco_id && row.ativo !== false))
                    .map(row => paymentOption(row, String(banks.find(bank => bank.id === row.banco_id)?.descricao || "")))} />
        </label>
    </>;
}
