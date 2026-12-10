export type Boleto = {
    banco: string | null;
    valor: number | null;
    vencimentos: string[];
};

function modulo10(digits: string) {
    const sum = [...digits].reverse().reduce((total, digit, index) => {
        const product = Number(digit) * (index % 2 === 0 ? 2 : 1);
        return total + (product > 9 ? product - 9 : product);
    }, 0);
    return (10 - sum % 10) % 10;
}

function restoModulo11(digits: string) {
    return [...digits].reverse().reduce((sum, digit, index) => sum + Number(digit) * (2 + index % 8), 0) % 11;
}

function vencimento(base: string, days: number) {
    const day = new Date(base + "T00:00:00Z");
    day.setUTCDate(day.getUTCDate() + days);
    return day.toISOString().slice(0, 10);
}

function cobranca(barras: string): Boleto | null {
    if (barras[3] !== "9" || barras.startsWith("000")) return null;
    const raw = 11 - restoModulo11(barras.slice(0, 4) + barras.slice(5));
    if (Number(barras[4]) !== (raw >= 10 ? 1 : raw)) return null;

    const fator = Number(barras.slice(5, 9));
    const valor = Number(barras.slice(9, 19)) / 100;
    // Os fatores de 1000 a 9999 se repetem após 22/02/2025.
    const vencimentos = fator >= 1000
        ? [vencimento("2025-02-22", fator - 1000), vencimento("1997-10-07", fator)]
        : [];
    return { banco: barras.slice(0, 3), valor: valor || null, vencimentos };
}

function arrecadacao(digits: string): Boleto | null {
    if (!/^8[1-79][6789]/.test(digits)) return null;
    const tipoValor = digits[2];
    const dv = (data: string) => {
        if (tipoValor === "6" || tipoValor === "7") return modulo10(data);
        const resto = restoModulo11(data);
        return resto < 2 ? 0 : resto === 10 ? 1 : 11 - resto;
    };
    const parts = digits.length === 48 ? digits.match(/.{12}/g)! : [];
    if (parts.some(part => dv(part.slice(0, 11)) !== Number(part[11]))) return null;
    const barras = parts.length ? parts.map(part => part.slice(0, 11)).join("") : digits;
    if (dv(barras.slice(0, 3) + barras.slice(4)) !== Number(barras[3])) return null;
    const valor = tipoValor === "6" || tipoValor === "8" ? Number(barras.slice(4, 15)) / 100 : null;
    return { banco: null, valor: valor || null, vencimentos: [] };
}

export function lerBoleto(value: string): Boleto {
    if (!/^[0-9.\s-]+$/.test(value)) throw new Error("Informe somente os números da linha digitável ou do código de barras.");
    const digits = value.replace(/\D/g, "");
    let result: Boleto | null = null;
    if (digits.length === 47) {
        const campos = [digits.slice(0, 10), digits.slice(10, 21), digits.slice(21, 32)];
        if (campos.every(campo => modulo10(campo.slice(0, -1)) === Number(campo.at(-1)))) {
            result = cobranca(digits.slice(0, 4) + digits[32] + digits.slice(33) +
                campos[0].slice(4, -1) + campos[1].slice(0, -1) + campos[2].slice(0, -1));
        }
    } else if (digits.length === 48) result = arrecadacao(digits);
    else if (digits.length === 44) {
        const boleto = cobranca(digits);
        const conta = arrecadacao(digits);
        if (boleto && conta) throw new Error("O código admite dois formatos. Informe a linha digitável completa.");
        result = boleto ?? conta;
    } else throw new Error("Use 47 ou 48 dígitos na linha digitável, ou 44 no código de barras.");
    if (!result) throw new Error("Código inválido. Confira os dígitos no documento.");
    return result;
}
