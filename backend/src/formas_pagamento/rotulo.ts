export function rotuloForma(alias: "fp" | "p" | "t") {
    return `COALESCE(NULLIF(btrim(${alias}.descricao), ''), CASE ${alias}.tipo
        WHEN 'credito' THEN 'Cartão de crédito' WHEN 'debito' THEN 'Cartão de débito'
        WHEN 'transferencia' THEN 'Transferência' ELSE initcap(${alias}.tipo) END)`;
}
