import type { Company, Row } from "../types";
import { netAmount } from "./accounts";
import { competenceLabel, dateInputValue } from "./dates";

export type ReportKind = "lancamentos" | "baixas" | "caixa";
type Cell = string | number | null;
export type Report = {
    title: string;
    context: string[];
    columns: { label: string; money?: boolean; nowrap?: boolean; contact?: "document" | "email" }[];
    rows: Cell[][];
    balances?: [string, number][];
};

export const reportMoney = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export const reportDate = (value: Row[string]) => dateInputValue(value).split("-").reverse().join("/");
const caption = (value: Row[string]) => String(value ?? "");
const amount = (value: Row[string]) => Number(value || 0);
const labels = (...names: string[]) => names.map(label => ({ label }));
const values = (...names: string[]) => names.map(label => ({ label, money: true }));

export function buildReport(kind: ReportKind, rows: Row[], companies: Company[], query: URLSearchParams, synthetic: boolean): Report {
    const companyName = (id: Row[string]) => companies.find(item => item.id === id)?.nome ?? "";
    const paymentLabel = (row: Row) => caption(row.forma_pagamento_descricao || row.forma_pagamento);
    const institutionLabel = (row: Row) => caption(row.instituicao || row.banco_descricao);
    const start = reportDate(query.get("data_inicial"));
    const end = reportDate(query.get("data_final"));
    const period = start && end ? `De ${start} a ${end}` : start ? `A partir de ${start}` : end ? `Até ${end}` : "Todas as datas";
    const context = [companies.map(item => item.nome).join(" · "), period];
    const search = query.get("busca");
    if (search) context.push(`Busca “${search}”`);
    context.push(`${rows.length} ${rows.length === 1 ? "registro" : "registros"}`);

    if (kind === "lancamentos") {
        const type = query.get("tipo");
        const paid = query.get("mostrar_pagos") !== "false";
        const open = query.get("mostrar_em_aberto") !== "false";
        if (paid !== open) context.push(paid ? "Somente contas quitadas" : "Somente contas em aberto");
        const statuses: Record<string, string> = { pago: "Quitada", pendente: "Pendente", parcial: "Parcial", cancelado: "Cancelada" };
        return {
            title: type === "pagar" ? "Listagem de Contas a Pagar" : type === "receber" ? "Listagem de Contas a Receber" : "Listagem de Contas",
            context,
            columns: [...labels("Empresa", "Tipo"), { label: "Vencimento", nowrap: true }, ...labels("Pessoa"),
                { label: "CPF/CNPJ", contact: "document", nowrap: true }, { label: "E-mail", contact: "email" },
                ...labels("Descrição"), { label: "Nº Parcela", nowrap: true }, { label: "Total Parcelas", nowrap: true },
                ...labels("Documento", "Instituição", "Plano de contas"), { label: "Competência", nowrap: true }, ...labels("Situação"), ...values("Valor líquido", "Saldo")],
            rows: rows.map(row => [companyName(row.empresa_id), row.tipo === "receber" ? "A receber" : "A pagar", reportDate(row.data_vencimento),
                caption(row.pessoa_nome), caption(row.pessoa_documento).replace(/[./\s-]/g, ""), caption(row.pessoa_email).trim(),
                caption(row.descricao), Number(row.numero_parcela ?? 1), Number(row.total_parcelas ?? 1),
                caption(row.num_doc), institutionLabel(row), caption(row.plano_conta_descricao), competenceLabel(row.competencia),
                statuses[caption(row.status)] || caption(row.status), netAmount(row), amount(row.saldo)]),
        };
    }

    if (kind === "baixas") return {
        title: "Listagem de Baixas",
        context,
        columns: [...labels("Empresa"), { label: "Data", nowrap: true }, ...labels("Tipo", "Pessoa", "Descrição", "Forma de pagamento", "Instituição"), ...values("Valor")],
        rows: rows.map(row => [companyName(row.empresa_id), reportDate(row.data_baixa), caption(row.natureza), caption(row.pessoa_nome),
            caption(row.descricao), paymentLabel(row), institutionLabel(row), amount(row.valor)]),
    };

    if (!synthetic) return {
        title: "Gestão de Caixa — analítico",
        context,
        columns: [...labels("Empresa"), { label: "Data", nowrap: true }, ...labels("Tipo", "Pessoa", "Descrição", "Forma de pagamento", "Instituição"), ...values("Movimento", "Saldo antes", "Saldo depois")],
        rows: rows.map(row => [companyName(row.empresa_id), reportDate(row.data), caption(row.tipo), caption(row.pessoa_nome), caption(row.descricao),
            paymentLabel(row), institutionLabel(row), amount(row.valor), amount(row.saldo_antes), amount(row.saldo_depois)]),
    };

    const groups = new Map<string, { labels: string[]; entries: number; exits: number }>();
    for (const row of rows) {
        const groupLabels = [companyName(row.empresa_id), institutionLabel(row) || "Sem instituição", paymentLabel(row) || "Sem forma"];
        const key = JSON.stringify([row.empresa_id, ...groupLabels.slice(1)]);
        const group = groups.get(key) ?? { labels: groupLabels, entries: 0, exits: 0 };
        const cents = Math.round(amount(row.valor) * 100);
        group.entries += Math.max(cents, 0);
        group.exits += Math.max(-cents, 0);
        groups.set(key, group);
    }
    return {
        title: "Gestão de Caixa — sintético por instituição e forma",
        context,
        columns: [...labels("Empresa", "Instituição", "Forma de pagamento"), ...values("Entradas", "Saídas", "Movimento líquido")],
        rows: [...groups.values()]
            .sort((a, b) => a.labels.join(" ").localeCompare(b.labels.join(" "), "pt-BR"))
            .map(group => [...group.labels, group.entries / 100, group.exits / 100, (group.entries - group.exits) / 100]),
    };
}

export function formatReportCell(value: Cell, { money, contact }: Report["columns"][number]) {
    if (contact && !value) return "";
    return typeof value === "number" && money ? reportMoney(value) : value === "" || value === null ? "—" : String(value);
}

export function reportCsv(report: Report) {
    function quote(value: Cell, index: number) {
        const content = typeof value === "number"
            ? value.toLocaleString("pt-BR", { useGrouping: false, maximumFractionDigits: 2 })
            : value ?? "";
        // O Excel remove zeros mesmo entre aspas. Só permita constantes de texto compostas por dígitos.
        if (report.columns[index]?.contact === "document" && /^(?:\d{11}|\d{14})$/.test(content)) {
            return `"=""${content}"""`;
        }
        const safe = typeof value === "string" && /^(?:[\t\r\n]|\s*[=+@-])/.test(content) ? "'" + content : content;
        return '"' + safe.replaceAll('"', '""') + '"';
    }
    const balances = report.balances ? [[], ...report.balances] : [];
    return [report.columns.map(column => column.label), ...report.rows, ...balances]
        .map(row => row.map(quote).join(";")).join("\r\n");
}

export function downloadReport(report: Report, filename: string) {
    const url = URL.createObjectURL(new Blob(["\uFEFF", reportCsv(report)], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function printReport(report: Report, receipt = false) {
    const frame = document.createElement("iframe");
    frame.title = report.title;
    frame.style.cssText = "position:fixed;width:0;height:0;border:0";
    (document.querySelector("dialog:modal") || document.body).append(frame);
    const target = frame.contentDocument;
    const printable = frame.contentWindow;
    if (!target || !printable) {
        frame.remove();
        throw new Error("Não foi possível abrir a impressão.");
    }
    target.title = report.title;
    const style = target.createElement("style");
    style.textContent = `@page { size: ${receipt ? "A4" : "A4 landscape"}; margin: 12mm }
        body { font: 11px/1.4 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; color: #17373d; font-variant-numeric: tabular-nums }
        h1, th, strong, b { font-weight: 600 }
        h1 { font-size: 19px; border-bottom: 2px solid #06766d; padding-bottom: 6px; margin: 0 }
        p { color: #3c595e } th { background: #edf4f4; color: #0e3d44; overflow-wrap: normal }
        table { font: inherit; color: inherit; font-variant-numeric: tabular-nums; border-collapse: collapse; width: 100%; margin-top: 16px }
        th, td { border-bottom: 1px solid #b9c4c4; padding: 5px; text-align: left }
        td { overflow-wrap: anywhere }
        thead { display: table-header-group } tr { break-inside: avoid }
        .nowrap { white-space: nowrap }
        .money { text-align: right; white-space: nowrap }
        .signature { margin-top: 46px; border-top: 1px solid; padding-top: 6px; width: 65mm }`;
    if (report.columns.some(column => column.contact)) {
        style.textContent += `body { margin: 0 } table { font-size: 10px }
            th, td { padding: 4px 3px } .email { width: 13% }`;
    }
    target.head.append(style);
    const title = target.createElement("h1");
    title.textContent = report.title;
    const context = target.createElement("p");
    context.textContent = report.context.filter(Boolean).join(" | ");
    const table = target.createElement("table");
    const header = table.createTHead().insertRow();
    for (const column of report.columns) {
        const cell = target.createElement("th");
        cell.textContent = column.label;
        if (column.money) cell.className = "money";
        else if (column.contact === "email") cell.className = "email";
        header.append(cell);
    }
    const body = table.createTBody();
    for (const row of report.rows) {
        const element = body.insertRow();
        row.forEach((value, index) => {
            const cell = element.insertCell();
            const { money, nowrap } = report.columns[index];
            cell.textContent = formatReportCell(value, report.columns[index]);
            if (money) cell.className = "money";
            else if (nowrap) cell.className = "nowrap";
        });
    }
    target.body.append(title, context, table);
    if (receipt) {
        const signature = target.createElement("p");
        signature.textContent = "Assinatura do funcionário";
        signature.className = "signature";
        target.body.append(signature);
    }
    printable.addEventListener("afterprint", () => frame.remove(), { once: true });
    window.setTimeout(() => { printable.focus(); printable.print(); }, 0);
}
