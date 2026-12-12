import { useEffect, useId, useRef, useState } from "react";
import type { Company, Row } from "../types";
import { buildReport, downloadReport, formatReportCell, printReport, reportMoney, type ReportKind } from "../utils/reports";
import { Icon } from "./Icon";
import "./ReportButton.css";

type Result = {
    data: Row[];
    meta: { total: number; limite_relatorio: number };
    saldo_inicial?: number;
    saldo_anterior?: number;
    saldo_atual?: number;
};
type Props = {
    kind: ReportKind;
    path: string;
    companies: Company[];
    initial?: number;
    disabled?: boolean;
    request: (path: string, options: RequestInit, company: string) => Promise<Result>;
};

export function ReportButton({ kind, path, companies, initial = 0, disabled, request }: Props) {
    const titleId = useId();
    const dialog = useRef<HTMLDialogElement>(null);
    const controller = useRef<AbortController | null>(null);
    const [result, setResult] = useState<Result | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [synthetic, setSynthetic] = useState(false);
    const [endpoint, filters] = path.split("?");
    const params = new URLSearchParams(filters);

    useEffect(() => () => controller.current?.abort(), []);

    async function open() {
        dialog.current?.showModal();
        const active = new AbortController();
        controller.current?.abort();
        controller.current = active;
        params.delete("pagina");
        params.delete("tamanho");
        params.delete("ultima_pagina");
        params.set("relatorio", "true");
        if (kind === "caixa") params.set("saldo_inicial", String(initial));
        setError("");
        setResult(null);
        setLoading(true);
        try {
            const response = await request(endpoint + "?" + params, { signal: active.signal }, companies[0].id);
            if (active.signal.aborted) return;
            const { total, limite_relatorio: limit } = response.meta;
            if (total > limit) {
                setError(`${total.toLocaleString("pt-BR")} registros encontrados. O limite por relatório é de ${limit.toLocaleString("pt-BR")} registros. Reduza o período ou refine os filtros e tente novamente.`);
            } else setResult(response);
        } catch (failure) {
            if (!active.signal.aborted) setError(failure instanceof Error ? failure.message : "Não foi possível carregar o relatório.");
        } finally {
            if (!active.signal.aborted) setLoading(false);
        }
    }

    const report = result ? buildReport(kind, result.data, companies, params, synthetic) : null;
    if (report && kind === "caixa") {
        report.balances = [
            ["Saldo inicial", Number(result?.saldo_inicial || 0) + Number(result?.saldo_anterior || 0)],
            ["Saldo final", Number(result?.saldo_atual || 0)],
        ];
        report.context.push(...report.balances.map(([label, value]) => `${label} ${reportMoney(value)}`));
    }

    return <>
        <button type="button" className="button button-secondary" disabled={disabled || !companies.length} onClick={() => void open()}>
            <Icon name="document" size={18} /> Relatório
        </button>
        <dialog className="modal-card report-dialog" ref={dialog} aria-labelledby={titleId} onClose={() => controller.current?.abort()}>
            <div className="modal-head">
                <h2 id={titleId}>{report?.title || "Relatório da listagem"}</h2>
                <button type="button" className="icon-button" aria-label="Fechar relatório" onClick={() => dialog.current?.close()}><Icon name="close" /></button>
            </div>
            {kind === "caixa" && <label className="form-field report-format">Formato
                <select value={synthetic ? "sintetico" : "analitico"} onChange={event => setSynthetic(event.target.value === "sintetico")}>
                    <option value="analitico">Analítico por movimento</option>
                    <option value="sintetico">Sintético por instituição e forma</option>
                </select>
            </label>}
            {loading && <p role="status">Carregando relatório…</p>}
            {error && <p className="inline-error" role="alert">{error}</p>}
            {report && <>
                <p className="muted">{report.context.join(" · ")}</p>
                {report.rows.length ? <>
                    <div className="table-wrap report-preview">
                        <table className="data-table">
                            <thead><tr>{report.columns.map(column => <th key={column.label} className={column.money ? "align-right" : undefined}>{column.label}</th>)}</tr></thead>
                            <tbody>{report.rows.slice(0, 20).map((row, rowIndex) => <tr key={rowIndex}>{row.map((value, index) =>
                                <td key={index} data-label={report.columns[index].label} className={report.columns[index].money ? "align-right report-nowrap" : report.columns[index].nowrap ? "report-nowrap" : undefined}>{formatReportCell(value, report.columns[index].money)}</td>)}</tr>)}</tbody>
                        </table>
                    </div>
                    {report.rows.length > 20 && <p className="muted">Prévia das primeiras 20 linhas. A impressão e o CSV incluem as {report.rows.length} linhas.</p>}
                    <div className="modal-actions">
                        <button type="button" className="button button-secondary" onClick={() => downloadReport(report, `relatorio-${kind}${synthetic ? "-sintetico" : ""}.csv`)}><Icon name="download" size={16} /> Baixar CSV</button>
                        <button type="button" className="button button-primary" onClick={() => printReport(report)}><Icon name="printer" size={16} /> Imprimir / PDF</button>
                    </div>
                </> : <p>Nenhum registro corresponde aos filtros.</p>}
            </>}
        </dialog>
    </>;
}
