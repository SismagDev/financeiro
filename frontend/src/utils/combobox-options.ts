import type { ComboboxColumn, ComboboxOption, Row } from "../types";
import { bankAccountLabel } from "./banks";

export const accountColumns: ComboboxColumn[] = [
    { label: "Cliente", weight: 1.25 }, { label: "Descrição", weight: 1.8 }, { label: "Tipo", weight: 1 },
];
export const bankColumns: ComboboxColumn[] = [
    { label: "Banco", weight: 2 }, { label: "Agência", weight: 1 }, { label: "Conta", weight: 1.25 },
];
export const paymentColumns: ComboboxColumn[] = [
    { label: "Filial", weight: 1 }, { label: "Banco", weight: 1.2 }, { label: "Forma de pagamento", weight: 2 },
];

export function optionWithColumns(value: string, cells: string[], label = cells.filter(Boolean).join(" · ")): ComboboxOption {
    return [value, label, cells];
}

export function accountOption(row: Row, personName = row.pessoa_nome): ComboboxOption {
    return optionWithColumns(String(row.id), [
        String(personName || ""), String(row.descricao || ""), row.tipo === "receber" ? "Recebimento" : "Pagamento",
    ]);
}

export function bankOption(row: Row): ComboboxOption {
    return optionWithColumns(String(row.id), [
        String(row.descricao || "Banco"), String(row.agencia || ""), String(row.conta || ""),
    ], bankAccountLabel(row));
}

export function paymentOption(row: Row, companyName?: string, bankName?: string): ComboboxOption {
    const label = String(row.descricao || "Sem descrição");
    return optionWithColumns(String(row.id), [
        String(row.empresa_identificador || companyName || ""), String(row.banco_descricao || bankName || "Sem banco"), label,
    ], label);
}
