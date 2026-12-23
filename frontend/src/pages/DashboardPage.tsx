import type { CSSProperties, ReactNode } from "react";
import { ContextHelp } from "../components/ContextHelp";
import { EmptyState } from "../components/EmptyState";
import { Icon } from "../components/Icon";
import { Status } from "../components/Status";
import type { Row, User } from "../types";
import { netAmount } from "../utils/accounts";

type Props = {
    year: number;
    onYearChange: (year: number) => void;
    user: User;
    companyFilter?: ReactNode;
    rows: Row[];
    flowRows: Row[];
    cashIn: number;
    cashOut: number;
    totalPaid: number;
    overdue: number;
    formatValue: (key: string, value: Row[string]) => string;
    navigationIcons: Record<string, string>;
    onNavigate: (page: string) => void;
    onCreate: (page: string, tipo?: "receber" | "pagar") => void;
};

function currency(value: number) {
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
        Number.isFinite(value) ? value : 0,
    );
}

export function DashboardPage({
    year, onYearChange,
    companyFilter,
    user,
    rows,
    flowRows,
    cashIn,
    cashOut,
    totalPaid,
    overdue,
    formatValue,
    navigationIcons,
    onNavigate,
    onCreate,
}: Props) {
    const monthlyFlow = Object.values(
        flowRows.reduce<Record<string, { key: string; income: number; outcome: number }>>((result, item) => {
            const key = String(item.data_fluxo || "").slice(0, 7);
            if (!/^\d{4}-\d{2}$/.test(key)) return result;
            const bucket = result[key] || { key, income: 0, outcome: 0 };
            if (item.tipo === "receber") bucket.income += Number(item.valor || 0);
            else bucket.outcome += Number(item.valor || 0);
            result[key] = bucket;
            return result;
        }, {}),
    )
        .sort((first, second) => first.key.localeCompare(second.key))
        .map((item) => ({
            ...item,
            label: new Intl.DateTimeFormat("pt-BR", { month: "short", year: "2-digit" })
                .format(new Date(`${item.key}-01T12:00:00`))
                .replace(".", ""),
        }));
    const chartMaximum = Math.max(...monthlyFlow.flatMap((item) => [item.income, item.outcome]), 1);

    return (
        <>
            <div className="page-heading">
                <div>
                    <h1>
                        <Icon name={navigationIcons.dashboard} size={25} /> Olá, {user.nome?.split(" ")[0] || "tudo bem"}
                    </h1>
                    <p>Resumo financeiro da empresa</p>
                    {companyFilter}
                </div>
                <div className="dashboard-year-filter">
                    <ContextHelp as="div" title="Ano das baixas" control={
                        <label>Ano das baixas <input aria-label="Ano das baixas" type="number" min="1000" max="9998" step="1" value={year}
                            onChange={event => { const next = Number(event.target.value); if (Number.isInteger(next) && next >= 1000 && next <= 9998) onYearChange(next); }} /></label>
                    }>
                        O ano filtra o movimentado e o fluxo pela data da baixa. Valores em aberto, vencidos e últimas contas mantêm a referência atual.
                    </ContextHelp>
                </div>
                <button className="button button-primary" onClick={() => onCreate("lancamentos")}>
                    <Icon name={navigationIcons.lancamentos} size={18} /> Nova conta
                </button>
            </div>

            <section className="summary-grid">
                <article className="summary-card summary-main">
                    <div className="summary-top">
                        <span>Saldo previsto</span>
                        <span className="summary-icon">
                            <Icon name="wallet" />
                        </span>
                    </div>
                    <strong>{currency(cashIn - cashOut)}</strong>
                    <div className="summary-foot">
                        <span className="summary-trend">
                            <Icon name="check" size={14} /> Atualizado agora
                        </span>
                        <span>Em aberto</span>
                    </div>
                </article>
                <button type="button" className="summary-card" onClick={() => onCreate("lancamentos", "receber")}>
                    <span className="summary-top">
                        <span>A receber</span>
                        <span className="summary-icon icon-green">
                            <Icon name="arrowDown" />
                        </span>
                    </span>
                    <strong>{currency(cashIn)}</strong>
                    <span className="summary-foot">
                        <span className="summary-note">Valores em aberto</span>
                    </span>
                    <span className="mini-progress">
                        <i
                            className="progress-green"
                            style={{
                                width: `${cashIn + cashOut ? Math.min(100, (cashIn / (cashIn + cashOut)) * 100) : 0}%`,
                            }}
                        />
                    </span>
                </button>
                <button type="button" className="summary-card" onClick={() => onCreate("lancamentos", "pagar")}>
                    <span className="summary-top">
                        <span>A pagar</span>
                        <span className="summary-icon icon-peach">
                            <Icon name="arrowUp" />
                        </span>
                    </span>
                    <strong>{currency(cashOut)}</strong>
                    <span className="summary-foot">
                        <span className={overdue ? "summary-warning" : "summary-note"}>
                            {overdue ? `${overdue} vencido${overdue > 1 ? "s" : ""}` : "Nenhum vencido"}
                        </span>
                    </span>
                    <span className="mini-progress">
                        <i
                            className="progress-peach"
                            style={{
                                width: `${cashIn + cashOut ? Math.min(100, (cashOut / (cashIn + cashOut)) * 100) : 0}%`,
                            }}
                        />
                    </span>
                </button>
                <button type="button" className="summary-card" onClick={() => onNavigate("caixa")}>
                    <span className="summary-top">
                        <span>Movimentado</span>
                        <span className="summary-icon">
                            <Icon name="arrows" />
                        </span>
                    </span>
                    <strong>{currency(totalPaid)}</strong>
                    <span className="summary-foot">
                        <span className="summary-note">Baixas em {year}</span>
                    </span>
                </button>
            </section>

            <section className="dashboard-panels">
                <article className="panel chart-panel">
                    <div className="panel-heading">
                        <div>
                            <h2>Fluxo financeiro</h2>
                            <p>Dados registrados por data da baixa em {year}</p>
                        </div>
                        {monthlyFlow.length > 0 && <div className="chart-legend">
                            <span><i className="legend-in" /> Entradas</span>
                            <span><i className="legend-out" /> Saídas</span>
                        </div>}
                    </div>
                    {monthlyFlow.length ? (
                        <div className="chart-area">
                            <div className="chart-y">
                                {[1, 0.75, 0.5, 0.25, 0].map((ratio) => (
                                    <span key={ratio}>{currency(chartMaximum * ratio)}</span>
                                ))}
                            </div>
                            <div className="chart-content">
                                <div className="chart-plot" style={{ "--flow-months": monthlyFlow.length } as CSSProperties}>
                                    <div className="chart-grid">
                                        {Array.from({ length: 5 }, (_, index) => (
                                            <i key={index} />
                                        ))}
                                    </div>
                                    <div className="bars">
                                        {monthlyFlow.map((month) => (
                                            <div className="bar-group" key={month.key} tabIndex={0} role="img"
                                                aria-label={`${month.label}, entradas ${currency(month.income)}, saídas ${currency(month.outcome)}`}>
                                                <div className="chart-readout" aria-hidden="true">
                                                    <b>{month.label}</b>
                                                    <span>Entradas {currency(month.income)}</span>
                                                    <span>Saídas {currency(month.outcome)}</span>
                                                </div>
                                                <div className="bar-pair">
                                                    <i
                                                        className="bar-in"
                                                        style={{
                                                            height: `${(month.income / chartMaximum) * 100}%`,
                                                        }}
                                                    />
                                                    <i
                                                        className="bar-out"
                                                        style={{
                                                            height: `${(month.outcome / chartMaximum) * 100}%`,
                                                        }}
                                                    />
                                                </div>
                                                <span>{month.label.slice(0, 3)}</span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        </div>
                    ) : (
                        <EmptyState
                            title="Sem fluxo financeiro registrado"
                            text="O gráfico será exibido quando houver movimentações ou recebimentos."
                        />
                    )}
                </article>
                <article className="panel quick-panel">
                    <div className="panel-heading">
                        <div>
                            <h2>Acesso rápido</h2>
                            <p>O que você quer fazer?</p>
                        </div>
                    </div>
                    <div className="quick-list">
                        {[
                            ["lancamentos", "Nova conta", "Registre uma entrada ou saída"],
                            ["pessoas", "Cadastrar pessoa", "Cliente ou fornecedor"],
                            ["caixa", "Ver gestão de caixa", "Acompanhe seu saldo em ordem"],
                            ["baixas", "Registrar baixa", "Dê baixa em um valor"],
                        ].map(([key, title, detail]) => (
                            <button
                                key={key}
                                className="quick-link"
                                onClick={() => (key === "caixa" ? onNavigate(key) : onCreate(key))}
                            >
                                <span className="quick-icon">
                                    <Icon name={navigationIcons[key]} />
                                </span>
                                <span>
                                    <b>{title}</b>
                                    <small>{detail}</small>
                                </span>
                                <span className="quick-arrow" aria-hidden="true">→</span>
                            </button>
                        ))}
                    </div>
                </article>
            </section>

            <section className="panel recent-panel">
                <div className="panel-heading">
                    <div>
                        <h2>Últimas contas</h2>
                        <p>Movimentações recentes da empresa</p>
                    </div>
                    <button className="link-button" onClick={() => onNavigate("lancamentos")}>
                        Ver todos <Icon name="arrowRight" size={16} />
                    </button>
                </div>
                <div className="table-wrap">
                    <table>
                        <thead>
                            <tr>
                                <th>Descrição</th>
                                <th>Pessoa</th>
                                <th>Vencimento</th>
                                <th>Tipo</th>
                                <th>Status</th>
                                <th className="align-right">Valor</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.slice(0, 5).map((row, index) => (
                                <tr
                                    className={row.tipo === "receber" ? "income-row" : "expense-row"}
                                    key={String(row.id || index)}
                                >
                                    <td>
                                        <span className="row-symbol">
                                            <Icon
                                                name={row.tipo === "receber" ? "arrowDown" : "arrowUp"}
                                                size={15}
                                            />
                                        </span>
                                        <b>{String(row.descricao || "Conta")}</b>
                                        {Number(row.total_parcelas) > 1 && (
                                            <small className="installment-tag">
                                                Parcela {row.numero_parcela}/{row.total_parcelas}
                                            </small>
                                        )}
                                    </td>
                                    <td>{row.pessoa_nome || formatValue("pessoa_id", row.pessoa_id)}</td>
                                    <td>{formatValue("data_vencimento", row.data_vencimento)}</td>
                                    <td>
                                        <span
                                            className={`type-label ${row.tipo === "receber" ? "type-income" : "type-expense"}`}
                                        >
                                            {formatValue("tipo", row.tipo)}
                                        </span>
                                    </td>
                                    <td>
                                        <Status value={row.status} />
                                    </td>
                                    <td className="align-right amount-cell">
                                        {currency(netAmount(row))}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    {!rows.length && (
                        <EmptyState
                            title="Seu fluxo começa aqui"
                            text="Cadastre a primeira conta para acompanhar o movimento financeiro."
                            action="Criar conta"
                            onAction={() => onCreate("lancamentos")}
                        />
                    )}
                </div>
            </section>
        </>
    );
}
