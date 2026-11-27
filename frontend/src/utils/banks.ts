export function bankAccountLabel(bank:{descricao?:unknown;agencia?:unknown;conta?:unknown}) {
    const name=String(bank.descricao||'Banco');
    return bank.agencia||bank.conta?`${name} · Ag. ${bank.agencia||'—'} · Conta ${bank.conta||'—'}`:name;
}
