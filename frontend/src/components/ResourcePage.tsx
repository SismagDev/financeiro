import { DateInput } from "./DateInput";
import { paymentColumns, paymentOption, planOption } from "../utils/combobox-options";
import "./ResourcePage.css";
import { createPortal } from "react-dom";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Pagination } from "./Pagination";
import { SearchInput } from "./SearchInput";
import { SettlementFilters } from "./SettlementFilters";
import { Combobox } from "./Combobox";
import { ContextHelp } from "./ContextHelp";
import { Icon } from "./Icon";
import { EmptyState } from "./EmptyState";
import { Status } from "./Status";
import type { Company, ListMeta, OptionLoader, Resource, Row } from "../types";
import { accountDueUrgency, netAmount } from "../utils/accounts";

type Filters = {
    planos: string[];
    formaPagamento: string;
    mostrarEmAberto: boolean;
    dataInicial: string;
    dataFinal: string;
    mostrarPagos: boolean;
    tipo: "todos" | "pagar" | "receber";
};
type DateFilters = Pick<Filters, "dataInicial" | "dataFinal" | "formaPagamento"> & { mostrarRecebimentos: boolean; mostrarPagamentos: boolean };

function formatDocument(value: Row[string]) {
    const text = String(value ?? "");
    if (!/^[\d.\-/\s]+$/.test(text)) return text || "—";
    const digits = text.replace(/\D/g, "");
    if (digits.length === 11) return digits.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
    if (digits.length === 14) return digits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
    return text;
}
type Props = {
    resource: Resource;
    companies: Company[];
    meta: ListMeta;
    sort: { key: string; direction: "asc" | "desc" };
    onSort: (key: string) => void;
    onPageChange: (page: number) => void;
    loadOptions?: OptionLoader;
    companyFilter?: ReactNode;
    reportAction?: ReactNode;
    visibleRows: Row[];
    loading: boolean;
    search: string;
    formatValue: (key: string, value: Row[string]) => string;
    onSearch: (value: string) => void;
    onCreate: (tipo?: "receber" | "pagar") => void;
    onDailyCash: () => void;
    onImportDailyCash?: () => void;
    onEdit: (row: Row) => void;
    onClone: (row: Row) => void;
    onDelete: (row: Row) => void;
    onSettle: (row: Row) => void;
    onQuickSettle: (row: Row, paymentForm: string) => Promise<boolean>;
    loadQuickSettlementOptions: (row: Row) => OptionLoader;
    busy: boolean;
    onShowSettlements: (row: Row) => void;
    hasSettlements: (row: Row) => boolean;
    lancamentoFilters?: Filters;
    onLancamentoFiltersChange?: (filters: Filters) => void;
    personFilters?: { mostrarClientes: boolean; mostrarFornecedores: boolean; mostrarInativos: boolean };
    onPersonFiltersChange?: (filters: { mostrarClientes: boolean; mostrarFornecedores: boolean; mostrarInativos: boolean }) => void;
    paymentForms: Row[];
    plans: Row[];
    planScope: string;
    dateFilters?: DateFilters;
    onDateFiltersChange?: (filters: DateFilters) => void;
};

export function ResourcePage({
    resource,
    companies,
    meta, sort, onSort, onPageChange, loadOptions,
    companyFilter,
    reportAction,
    visibleRows,
    loading,
    search,
    formatValue,
    onSearch,
    onCreate,
    onDailyCash,
    onImportDailyCash,
    onEdit,
    onClone,
    onDelete,
    onSettle,
    onQuickSettle,
    loadQuickSettlementOptions,
    busy,
    onShowSettlements,
    hasSettlements,
    lancamentoFilters,
    onLancamentoFiltersChange,
    personFilters,
    onPersonFiltersChange,
    paymentForms,
    plans,
    planScope,
    dateFilters,
    onDateFiltersChange,
}: Props) {
    const [summaryExpanded, setSummaryExpanded] = useState(() => {
        try { return localStorage.getItem("fluxo-account-summary-expanded") === "true"; } catch { return false; }
    });
    useEffect(() => {
        if (resource.key !== "lancamentos") return;
        try { localStorage.setItem("fluxo-account-summary-expanded", String(summaryExpanded)); } catch { /* Mantém a escolha durante a sessão. */ }
    }, [resource.key, summaryExpanded]);
    const [quickSettlement, setQuickSettlement] = useState<{ row: Row; paymentForm: string } | null>(null);
    const quickRoot = useRef<HTMLDivElement>(null);
    const tableWrap = useRef<HTMLDivElement>(null);
    const submitting = useRef(false);
    const quickAccount = quickSettlement?.row;
    const [actionMenu, setActionMenu] = useState<{ row: Row; top: number; left: number; anchor: DOMRect } | null>(null);
    const actionPopup = useRef<HTMLDivElement>(null);
    const actionTrigger = useRef<HTMLButtonElement | null>(null);
    const [mobileActionPosition, setMobileActionPosition] = useState({ top: 8, left: 8 });
    useEffect(() => {
        if (!actionMenu) return;
        actionPopup.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
        const close = (event: Event) => {
            if (event.target instanceof Node && (actionPopup.current?.contains(event.target) || actionTrigger.current?.contains(event.target))) return;
            setActionMenu(null);
        };
        const dismiss = () => setActionMenu(null);
        const closeOnScroll = () => {
            // Um evento de rolagem pendente pode chegar depois de o menu já ter aberto.
            const current = actionTrigger.current?.getBoundingClientRect();
            if (current?.left !== actionMenu.anchor.left || current?.top !== actionMenu.anchor.top) dismiss();
        };
        document.addEventListener("pointerdown", close, true);
        document.addEventListener("focusin", close);
        window.addEventListener("resize", dismiss);
        window.addEventListener("scroll", closeOnScroll, true);
        return () => {
            document.removeEventListener("pointerdown", close, true);
            document.removeEventListener("focusin", close);
            window.removeEventListener("resize", dismiss);
            window.removeEventListener("scroll", closeOnScroll, true);
        };
    }, [actionMenu]);
    function openActionMenu(row: Row, button: HTMLButtonElement) {
        if (actionMenu?.row.id === row.id && actionMenu?.row.empresa_id === row.empresa_id) { setActionMenu(null); return; }
        const rect = button.getBoundingClientRect();
        const zoom = Number(getComputedStyle(document.documentElement).getPropertyValue("--app-zoom")) || 1;
        const position = { left: Math.max(8, Math.min(rect.right - 220, window.innerWidth - 228)) / zoom,
            top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 260)) / zoom };
        actionTrigger.current = button;
        setQuickSettlement(null);
        setMobileActionPosition(position);
        setActionMenu({ row, ...position, anchor: rect });
    }
    const quickOptions = useMemo(() => quickAccount ? loadQuickSettlementOptions(quickAccount) : undefined,
        [quickAccount, loadQuickSettlementOptions]);
    useLayoutEffect(() => {
        if (quickAccount && tableWrap.current) tableWrap.current.scrollLeft = tableWrap.current.scrollWidth;
    }, [quickAccount]);
    useEffect(() => {
        if (!quickSettlement) return;
        const outside = (event: Event) => {
            if (event.target instanceof Node && !quickRoot.current?.contains(event.target)) setQuickSettlement(null);
        };
        // Fecha no clique para não mover o botão de outra linha entre pointerdown e pointerup.
        document.addEventListener("click", outside, true);
        document.addEventListener("keydown", outside, true);
        return () => {
            document.removeEventListener("click", outside, true);
            document.removeEventListener("keydown", outside, true);
        };
    }, [quickSettlement]);
    async function confirmQuickSettlement() {
        if (!quickSettlement?.paymentForm || busy || submitting.current) return;
        submitting.current = true;
        try {
            if (await onQuickSettle(quickSettlement.row, quickSettlement.paymentForm)) {
                setQuickSettlement(current => current === quickSettlement ? null : current);
            }
        } finally { submitting.current = false; }
    }
    const columns: [string, string][] = ["lancamentos", "baixas", "pessoas", "bancos"].includes(resource.key)
        ? [["empresa_identificador", "Empresa"], ...resource.columns.filter(([key]) => resource.key !== "lancamentos" || key !== "tipo")] : resource.columns;
    const showSettlement = resource.key === "lancamentos";
    const [selection, setSelection] = useState<Map<string, { company: string; cents: number; receiving: boolean }> | null>(null);
    const selectedCompany = selection?.values().next().value?.company;
    const selectedTotals = useMemo(() => {
        let pagar = 0, receber = 0;
        selection?.forEach(({ cents, receiving }) => {
            if (receiving) receber += cents;
            else pagar += cents;
        });
        return { pagar, receber, saldo: receber - pagar };
    }, [selection]);
    const balanceColor = selectedTotals.saldo > 0 ? "var(--income)" : selectedTotals.saldo < 0 ? "var(--expense)" : "var(--ink)";
    const selectionCount = selection?.size === 1 ? "1 conta selecionada" : `${selection?.size ?? 0} contas selecionadas`;
    function toggleAccount(row: Row) {
        const company = String(row.empresa_id);
        if (!selection || (selectedCompany && selectedCompany !== company)) return;
        const next = new Map(selection);
        const id = String(row.id);
        if (!next.delete(id)) {
            next.set(id, { company, cents: Math.round(Number(row.valor) * 100), receiving: row.tipo === "receber" });
        }
        setSelection(next);
    }
    const hasFilters = Boolean((personFilters && (!personFilters.mostrarClientes || !personFilters.mostrarFornecedores)) || search || dateFilters?.dataInicial || dateFilters?.dataFinal || dateFilters?.formaPagamento ||
        (dateFilters && (!dateFilters.mostrarRecebimentos || !dateFilters.mostrarPagamentos)) ||
        (lancamentoFilters && (lancamentoFilters.planos.length || lancamentoFilters.dataInicial || lancamentoFilters.dataFinal || lancamentoFilters.formaPagamento ||
            lancamentoFilters.tipo !== "todos" || !lancamentoFilters.mostrarPagos || !lancamentoFilters.mostrarEmAberto)));
    const paginated = true;
    const page = meta.pagina;
    const pageCount = meta.paginas;
    const totals = { pagar: Number(meta.pagar || 0), receber: Number(meta.receber || 0) };
    const sortable = ["lancamentos", "baixas", "pessoas"].includes(resource.key);
    const columnClass = (key: string) => [
        ["valor", "saldo"].includes(key) ? "align-right" : "",
        key === "numero" ? "account-number" : "",
        showSettlement && key === "descricao" ? "account-description-cell" : "",
        showSettlement && key === "tipo" ? "account-type-cell" : "",
        resource.key === "pessoas" && key === "endereco" ? "person-address-cell" : "",
        resource.key === "pessoas" && key === "responsavel_nome" ? "person-contact-cell" : "",
        resource.key === "pessoas" && ["documento", "responsavel_cpf"].includes(key) ? "person-document-cell" : "",
        ["numero", "empresa_identificador", "num_doc", "tipo", "natureza", "competencia", "documento", "celular", "responsavel_cpf", "valor", "saldo", "status", "cliente", "fornecedor"].includes(key) || key.startsWith("data_") ? "nowrap-cell" : "",
        ["nome", "descricao", "razao_social", "endereco", "pessoa_id", "observacoes"].includes(key) ? "text-cell" : "",
        resource.key === "pessoas" && ["cliente", "fornecedor"].includes(key) ? "person-role-cell" : "",
        (showSettlement && ["competencia", "plano_conta_id"].includes(key)) ||
        (resource.key === "pessoas" && ["razao_social", "endereco", "responsavel_nome", "responsavel_cpf", "observacoes"].includes(key)) ? "mobile-secondary" : "",
    ].filter(Boolean).join(" ");
    const changeSort = onSort;
    const headingHelp = showSettlement
        ? <><strong>Baixa</strong> permite informar o valor pago ou recebido. <strong>Baixa rápida</strong> quita o saldo inteiro. <strong>Clonar conta</strong> abre uma cópia para revisar antes de gravar.</>
        : resource.key === "baixas"
            ? <>Consulte os pagamentos e recebimentos registrados. Excluir uma baixa devolve ao saldo da conta o valor quitado por ela.</>
            : null;
    return (
        <>
            <div className="page-heading list-heading">
                <div>
                    {headingHelp
                        ? <ContextHelp key={resource.key} as="h1" title={resource.title} icon={<Icon name={resource.icon} size={25} />}>{headingHelp}</ContextHelp>
                        : <h1><Icon name={resource.icon} size={25} />{resource.title}</h1>}
                    {companyFilter}
                </div>
                {showSettlement ? <div className="account-create-buttons">
                    {reportAction}
                    {onImportDailyCash && <button className="button button-secondary" onClick={onImportDailyCash}><Icon name="arrowDown" size={18} /> Importar caixa diário</button>}
                    <button className="button daily-cash-button" onClick={onDailyCash}><Icon name="wallet" size={18} /> Caixa Diário</button>
                    <button className="button account-receive-button" onClick={() => onCreate("receber")}><Icon name="arrowDown" size={18} /> Receber</button>
                    <button className="button account-pay-button" onClick={() => onCreate("pagar")}><Icon name="arrowUp" size={18} /> Pagar</button>
                </div> : <div className="account-create-buttons">
                    {reportAction}
                    <button className="button button-primary" onClick={() => onCreate()}>
                        <Icon name={resource.key === "baixas" ? "document" : "plus"} size={18} /> {["baixas", "pessoas", "formas"].includes(resource.key) ? "Nova" : "Novo"} {resource.singular}
                    </button>
                </div>}
            </div>
            <section className="panel list-panel">
                <div className={`list-toolbar ${personFilters ? "people-toolbar" : ""}`}>
                    <div className="list-count">
                        <b>{meta.total}</b> {meta.total === 1 ? "registro" : "registros"}
                    </div>
                    {showSettlement && (selection ? (
                        <div className="account-sum-tools">
                            <div role="status">
                                <Icon name="sum" size={18} />
                                <span>{selectionCount}{selectedCompany && companies.length > 1 && ` · ${companies.find(c => c.id === selectedCompany)?.nome}`}</span>
                                <strong style={{ color: balanceColor }}>Saldo {formatValue("valor", selectedTotals.saldo / 100)}</strong>
                            </div>
                            <button className="button button-secondary" disabled={!selection.size} onClick={() => setSelection(new Map())}>Limpar seleção</button>
                            <button className="button button-secondary" onClick={() => setSelection(null)}><Icon name="close" size={16} /> Encerrar soma</button>
                        </div>
                    ) : (
                        <button className="account-sum-start" onClick={() => setSelection(new Map())}><Icon name="sum" size={16} /> Somar contas</button>
                    ))}
                    {!dateFilters && !showSettlement && <label className="search-box">
                        <SearchInput value={search} onChange={onSearch}
                            placeholder={showSettlement ? "Cliente ou descrição" : resource.key === "pessoas" ? "Nome, CPF ou celular" : "Buscar registros..."}
                            aria-label={showSettlement ? "Buscar cliente ou descrição" : resource.key === "pessoas" ? "Buscar nome, CPF ou celular" : "Buscar registros"} />
                    </label>}
                    {!showSettlement && !personFilters && !dateFilters && <button className="filter-button" onClick={() => onSearch("")}>
                        <Icon name="close" size={16} /> Limpar busca
                    </button>}
                </div>
                    {personFilters && onPersonFiltersChange && <div className="filter-toggles people-role-filters">
                        <label className="paid-filter"><input type="checkbox" checked={personFilters.mostrarClientes}
                            onChange={event => onPersonFiltersChange({ ...personFilters, mostrarClientes: event.target.checked })} /> Mostrar clientes</label>
                        <label className="paid-filter"><input type="checkbox" checked={personFilters.mostrarFornecedores}
                            onChange={event => onPersonFiltersChange({ ...personFilters, mostrarFornecedores: event.target.checked })} /> Mostrar fornecedores</label>
                        <label className="paid-filter"><input type="checkbox" checked={personFilters.mostrarInativos}
                            onChange={event => onPersonFiltersChange({ ...personFilters, mostrarInativos: event.target.checked })} /> Mostrar inativos</label>
                    </div>}
                {personFilters && Number(meta.sem_vinculo) > 0 && <p className="legacy-people-note" role="status">
                    Há {meta.sem_vinculo} pessoa(s) antiga(s) sem vínculo. Com os dois filtros marcados, edite esses cadastros para indicar cliente ou fornecedor.
                </p>}
                {dateFilters && onDateFiltersChange && <SettlementFilters search={search} onSearch={onSearch}
                    filters={dateFilters} onChange={filters => onDateFiltersChange({ ...dateFilters, ...filters })} paymentForms={paymentForms} loadOptions={loadOptions} />}
                {dateFilters && onDateFiltersChange && <div className="filter-toggles settlement-type-filters">
                        <label className="paid-filter"><input type="checkbox" checked={dateFilters.mostrarRecebimentos}
                            onChange={event => onDateFiltersChange({ ...dateFilters, mostrarRecebimentos: event.target.checked })} /> Mostrar recebimentos</label>
                        <label className="paid-filter"><input type="checkbox" checked={dateFilters.mostrarPagamentos}
                            onChange={event => onDateFiltersChange({ ...dateFilters, mostrarPagamentos: event.target.checked })} /> Mostrar pagamentos</label>
                        <button type="button" className="filter-button reset-settlement-filters" onClick={() => {
                            onSearch("");
                            onDateFiltersChange({ dataInicial: "", dataFinal: "", formaPagamento: "", mostrarRecebimentos: true, mostrarPagamentos: true });
                        }}><Icon name="filterClear" size={16} /> Limpar filtros</button>
                </div>}
                {showSettlement && lancamentoFilters && onLancamentoFiltersChange && (
                    <div className="launch-filters">
                        <div className="launch-filters-fields inline-filters">
                            <label className="filter-search">Cliente ou descrição
                                <SearchInput value={search} onChange={onSearch} placeholder="Cliente ou descrição" aria-label="Buscar cliente ou descrição" />
                            </label>
                            <label><span className="icon-label"><Icon name="filter" size={14} /> Forma de pagamento</span>
                                <Combobox columns={paymentColumns} source="formas" loadOptions={loadOptions} label="Filtrar por forma de pagamento" placeholder="Todas" emptyLabel="Todas as formas" value={lancamentoFilters.formaPagamento}
                                    options={paymentForms.map(item => paymentOption(item))}
                                    onChange={formaPagamento => onLancamentoFiltersChange({ ...lancamentoFilters, formaPagamento })} />
                            </label>
                            <label className="plan-filter">Plano de contas
                                <Combobox key={planScope + lancamentoFilters.tipo} label="Filtrar por plano de contas"
                                    placeholder="Todos" emptyLabel="Todos os planos"
                                    source={lancamentoFilters.tipo === "todos" ? "planos" : `planos:${lancamentoFilters.tipo}`}
                                    loadOptions={loadOptions}
                                    options={[["sem", "Sem plano de contas"], ...plans.map(row => planOption(row, planScope.includes(",")))]}
                                    multiple={{ values: lancamentoFilters.planos, onChange: planos => onLancamentoFiltersChange({ ...lancamentoFilters, planos }) }} />
                            </label>
                            <label>Tipo
                                <Combobox label="Tipo de conta" required value={lancamentoFilters.tipo}
                                    options={[["pagar", "A pagar"], ["receber", "A receber"], ["todos", "Todos"]]}
                                    onChange={value => {
                                        const tipo = (value || "todos") as Filters["tipo"];
                                        const planos = lancamentoFilters.planos.filter(id => id === "sem" || tipo === "todos" ||
                                            plans.some(plan => plan.id === id && (plan.tipo === "ambos" || plan.tipo === tipo)));
                                        onLancamentoFiltersChange({ ...lancamentoFilters, tipo, planos });
                                    }} />
                            </label>
                            <label>
                                Data inicial
                                <DateInput
                                    value={lancamentoFilters.dataInicial}
                                    onChange={(event) =>
                                        onLancamentoFiltersChange({
                                            ...lancamentoFilters,
                                            dataInicial: event.target.value,
                                        })
                                    }
                                />
                            </label>
                            <label>
                                Data final
                                <DateInput
                                    value={lancamentoFilters.dataFinal}
                                    onChange={(event) =>
                                        onLancamentoFiltersChange({
                                            ...lancamentoFilters,
                                            dataFinal: event.target.value,
                                        })
                                    }
                                />
                            </label>
                        </div>
                        <div className="filter-toggles">
                            <label className="paid-filter"><input type="checkbox" checked={lancamentoFilters.mostrarEmAberto}
                                onChange={event => onLancamentoFiltersChange({ ...lancamentoFilters, mostrarEmAberto: event.target.checked })} /> Mostrar em aberto</label>
                            <label className="paid-filter">
                                <input
                                    type="checkbox"
                                    checked={lancamentoFilters.mostrarPagos}
                                    onChange={(event) =>
                                        onLancamentoFiltersChange({
                                            ...lancamentoFilters,
                                            mostrarPagos: event.target.checked,
                                        })
                                    }
                                />{" "}
                                Mostrar pagos
                            </label>
                            <button type="button" className="filter-button reset-settlement-filters" onClick={() => {
                                onSearch("");
                                onLancamentoFiltersChange({ planos: [], formaPagamento: "", tipo: "todos", dataInicial: "", dataFinal: "", mostrarEmAberto: true, mostrarPagos: true });
                            }}><Icon name="filterClear" size={16} /> Limpar filtros</button>
                        </div>
                    </div>
                )}
                <div className="table-wrap" ref={tableWrap}>
                    <table className={`data-table resource-table resource-${resource.key}`}>
                        <thead>
                            <tr>
                                {selection && <th className="sum-check" aria-label="Selecionar para soma" />}
                                {columns.map(([key, label]) => (
                                    <th key={key} className={columnClass(key)}
                                        aria-sort={sortable && sort.key === key ? sort.direction === "asc" ? "ascending" : "descending" : undefined}>
                                        {sortable ? (
                                            <button
                                                className={`sort-button ${sort.key === key ? "active" : ""}`}
                                                onClick={() => changeSort(key)}
                                            >
                                                {label}
                                                {sort.key === key && (
                                                    <span>{sort.direction === "asc" ? " ↑" : " ↓"}</span>
                                                )}
                                            </button>
                                        ) : (
                                            label
                                        )}
                                    </th>
                                ))}
                                <th className="action-head" aria-label="Ações" />
                            </tr>
                        </thead>
                        <tbody>
                            {visibleRows.map((row, index) => {
                                const otherCompany = !!selectedCompany && selectedCompany !== String(row.empresa_id);
                                const checked = !otherCompany && selection?.has(String(row.id));
                                const urgency = showSettlement ? accountDueUrgency(row, companies.find(company => company.id === row.empresa_id)) : null;
                                return (
                                <tr
                                    className={
                                        showSettlement
                                            ? row.tipo === "receber"
                                                ? `income-row ${urgency ? "due-" + urgency.level : ""}`
                                                : `expense-row ${urgency ? "due-" + urgency.level : ""}`
                                            : resource.key === "baixas"
                                              ? row.origem === "recebimentos" ? "income-row" : "expense-row"
                                              : resource.key === "formas" && row.ativo === false ? "inactive-payment-form" : ""
                                    }
                                    data-summed={checked || undefined}
                                    key={String(row.empresa_id) + String(row.origem || "") + String(row.id || index)}
                                    tabIndex={0}
                                    aria-label={`Editar ${resource.singular}: ${row.numero || row.nome || row.descricao || "registro"}`}
                                    onClick={() => onEdit(row)}
                                    onKeyDown={event => {
                                        if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); onEdit(row); }
                                    }}
                                >
                                    {selection && <td className="sum-check" onClick={event => event.stopPropagation()}>
                                        <label title={otherCompany ? "Limpe a seleção para somar contas de outra empresa" : `Valor original: ${formatValue("valor", row.valor)}`}>
                                            <input type="checkbox" checked={checked} disabled={otherCompany}
                                                aria-label={`Somar conta ${row.numero} · ${row.descricao} · ${formatValue("valor", row.valor)}`}
                                                onChange={() => toggleAccount(row)} />
                                        </label>
                                    </td>}
                                    {columns.map(([key, label]) => (
                                        <td key={key} data-label={label} className={`${columnClass(key)} ${showSettlement ? "account-col-" + key : ""}`}>
                                            {key === "data_vencimento" && showSettlement && urgency ? (
                                                <div className="account-due-date"><span>{formatValue(key, row[key])}</span><small className="due-label">{urgency.label}</small></div>
                                            ) : key === "descricao" && showSettlement ? (
                                                <div className="account-description">
                                                    <span className="account-description-text" title={formatValue(key, row[key])}>{formatValue(key, row[key])}</span>
                                                    {Number(row.total_parcelas) > 1 && (
                                                        <small className="installment-tag">
                                                            Parcela {row.numero_parcela}/{row.total_parcelas}
                                                        </small>
                                                    )}
                                                    {row.num_doc && <small className="installment-tag document-tag" title={`Num DOC: ${row.num_doc}`}>Doc {row.num_doc}</small>}
                                                </div>
                                            ) : key === "saldo" && showSettlement ? (
                                                <div className="balance-cell">{row.status === "pago" || row.status === "cancelado" ? <Status value={row.status} /> : <b>{formatValue(key, row[key])}</b>}
                                                    <small>{row.status === "cancelado" ? "Conta cancelada" : row.data_ultima_baixa ? (row.status === "pago" ? "Quitação: " : "Última baixa: ") + formatValue("data_ultima_baixa", row.data_ultima_baixa) : "Sem pagamento"}</small>
                                                </div>
                                            ) : key === "pessoa_id" && row.pessoa_nome ? (<span>{row.pessoa_nome}</span>
                                            ) : key === "plano_conta_id" && row.plano_conta_descricao ? (<span>{row.plano_conta_descricao}</span>
                                            ) : key === "banco_id" && row.banco_descricao ? (<span>{row.banco_descricao}</span>
                                            ) : key === "forma_pagamento_id" && row.forma_pagamento_descricao ? (
                                                <span>{row.forma_pagamento_descricao}</span>
                                            ) : resource.key === "pessoas" && key === "nome" && row.ativo === false ? (
                                                <span title={String(row.nome)}><Status value="false" /> {row.nome}</span>
                                            ) : resource.key === "pessoas" && ["documento", "responsavel_cpf"].includes(key) ? (
                                                <span title={formatDocument(row[key])}>{formatDocument(row[key])}</span>
                                            ) : key === "observacoes" ? (
                                                <span className="notes-preview" title={String(row.observacoes || "")}>{formatValue(key, row[key])}</span>
                                            ) : resource.key === "pessoas" && (key === "cliente" || key === "fornecedor") ? (
                                                <span className={row[key] ? "role-indicator role-yes" : "role-indicator role-no"} role="img" aria-label={row[key] ? "Sim" : "Não"} title={row[key] ? "Sim" : "Não"}><Icon name={row[key] ? "check" : "close"} size={17} /></span>
                                            ) : key === "status" ? (
                                                <Status value={row[key]} />
                                            ) : key === "tipo" && resource.key === "planos" ? (
                                                <span>{row.tipo === "receber" ? "Receber" : row.tipo === "pagar" ? "Pagar" : "Receber/Pagar"}</span>
                                            ) : key === "tipo" &&
                                              (row.tipo === "pagar" || row.tipo === "receber") ? (
                                                <span
                                                    className={`type-label ${row.tipo === "receber" ? "type-income" : "type-expense"}`}
                                                    role={showSettlement ? "img" : undefined}
                                                    aria-label={showSettlement ? row.tipo === "receber" ? "A receber" : "A pagar" : undefined}
                                                    title={showSettlement ? row.tipo === "receber" ? "A receber" : "A pagar" : undefined}
                                                >
                                                    {showSettlement ? <Icon name={row.tipo === "receber" ? "arrowDown" : "arrowUp"} size={18} /> : formatValue(key, row[key])}
                                                </span>
                                            ) : (
                                                <span title={resource.key === "pessoas" ? formatValue(key, row[key]) : undefined} className={key === "valor" ? "amount-cell" + (showSettlement ? " account-total" : "") : ""}>
                                                    {formatValue(key, showSettlement && key === "valor" ? netAmount(row) : row[key])}
                                                </span>
                                            )}
                                        </td>
                                    ))}
                                    <td className={`row-actions delete-actions ${showSettlement ? "launch-actions" : ""}`} onClick={event => event.stopPropagation()}>
                                        {showSettlement && <button type="button" className="mobile-action-toggle" aria-label={`Ações da conta: ${row.descricao}`} aria-haspopup="menu"
                                            aria-expanded={actionMenu?.row.id === row.id && actionMenu?.row.empresa_id === row.empresa_id}
                                            onClick={event => openActionMenu(row, event.currentTarget)}><Icon name="menu" size={20} /></button>}
                                        {showSettlement && !hasSettlements(row) && Number(row.saldo) > 0 &&
                                            row.status !== "pago" &&
                                            row.status !== "cancelado" && (
                                                <button
                                                    className="settle-row-button"
                                                    title={
                                                        row.tipo === "receber"
                                                            ? "Registrar recebimento"
                                                            : "Registrar pagamento"
                                                    }
                                                    onClick={() => onSettle(row)}
                                                >
                                                    <Icon name="document" size={16} />
                                                    <span>Baixa</span>
                                                </button>
                                            )}
                                        {showSettlement && hasSettlements(row) && (
                                            <button className="settle-row-button" title="Detalhes das baixas" onClick={() => onShowSettlements(row)}>
                                                <Icon name="card" size={16} /><span>Detalhes</span>
                                            </button>
                                        )}
                                        {showSettlement && Number(row.saldo) > 0 && row.status !== "pago" && row.status !== "cancelado" && (
                                            quickSettlement && quickSettlement.row.id === row.id && quickSettlement.row.empresa_id === row.empresa_id ?
                                                <div className="quick-settlement" ref={quickRoot} key={String(row.id)} style={{ "--quick-top": `${mobileActionPosition.top}px`, "--quick-left": `${mobileActionPosition.left}px` } as import("react").CSSProperties}>
                                                    <Combobox label="Forma de pagamento da baixa rápida" required disabled={busy}
                                                        value={quickSettlement.paymentForm} columns={paymentColumns} source="formasAtivas"
                                                        loadOptions={quickOptions}
                                                        options={paymentForms.filter(item => item.ativo !== false && item.empresa_id === row.empresa_id)
                                                            .map(item => paymentOption(item))}
                                                        onChange={paymentForm => setQuickSettlement(current => current ? { ...current, paymentForm } : null)} />
                                                    <button type="button" className="quick-settlement-confirm" title="Confirmar baixa rápida" aria-label="Confirmar baixa rápida"
                                                        disabled={busy || !quickSettlement.paymentForm} onClick={() => void confirmQuickSettlement()}><Icon name="document" size={18} /></button>
                                                    <button type="button" title="Cancelar baixa rápida" aria-label="Cancelar baixa rápida"
                                                        onClick={() => setQuickSettlement(null)}><Icon name="close" size={18} /></button>
                                                </div> :
                                                <button type="button" className="quick-settlement-button" title="Baixa rápida" aria-label="Baixa rápida" disabled={busy}
                                                    onClick={() => setQuickSettlement({ row, paymentForm: "" })}><Icon name="bolt" size={18} /></button>
                                        )}
                                        {showSettlement && <button type="button" className="clone-row-button" title="Clonar conta" aria-label={`Clonar conta: ${row.descricao}`} disabled={busy}
                                            onClick={() => onClone(row)}><Icon name="copy" size={17} /></button>}
                                        {!(showSettlement && quickAccount?.id === row.id && quickAccount?.empresa_id === row.empresa_id) && <button className="row-delete" aria-label="Excluir registro" title="Excluir" onClick={() => onDelete(row)}>
                                            <Icon name="trash" size={16} />
                                        </button>}
                                    </td>
                                </tr>
                            ); })}
                        </tbody>
                    </table>
                    {loading ? (
                        <div className="table-loading" role="status">
                            <span className="spinner" /> Carregando registros...
                        </div>
                    ) : (
                        !visibleRows.length && (
                            <EmptyState
                                title={
                                    hasFilters
                                        ? "Nenhum resultado"
                                        : `Ainda não há ${resource.title.toLowerCase()}`
                                }
                                text={
                                    hasFilters
                                        ? "Tente ajustar os filtros ou buscar por outro termo."
                                        : "Adicione seu primeiro registro para manter tudo organizado."
                                }
                                action={hasFilters ? undefined : `${showSettlement || ["baixas", "pessoas", "formas"].includes(resource.key) ? "Nova" : "Novo"} ${resource.singular}`}
                                onAction={onCreate}
                            />
                        )
                    )}
                </div>
                {paginated && (
                    <Pagination total={meta.total} page={page} pageCount={pageCount} onPageChange={onPageChange} />
                )}
            </section>
            {actionMenu && createPortal(<div ref={actionPopup} className="mobile-account-menu" role="menu" aria-label="Ações da conta"
                style={{ top: actionMenu.top, left: actionMenu.left }} onKeyDown={event => {
                    if (event.key === "Escape") { event.preventDefault(); setActionMenu(null); actionTrigger.current?.focus(); }
                    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
                        event.preventDefault();
                        const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
                        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
                        buttons[event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (event.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length]?.focus();
                    }
                }}>
                {[
                    ...(hasSettlements(actionMenu.row) ? [{ icon: "card", label: "Detalhes das baixas", run: () => onShowSettlements(actionMenu.row) }] :
                        Number(actionMenu.row.saldo) > 0 && !["pago", "cancelado"].includes(String(actionMenu.row.status)) ? [{ icon: "document", label: actionMenu.row.tipo === "receber" ? "Registrar recebimento" : "Registrar pagamento", run: () => onSettle(actionMenu.row) }] : []),
                    ...(Number(actionMenu.row.saldo) > 0 && !["pago", "cancelado"].includes(String(actionMenu.row.status)) ? [{ icon: "bolt", label: "Baixa rápida", run: () => setQuickSettlement({ row: actionMenu.row, paymentForm: "" }) }] : []),
                    { icon: "copy", label: "Clonar conta", run: () => onClone(actionMenu.row) },
                    { icon: "trash", label: "Excluir conta", run: () => onDelete(actionMenu.row) },
                ].map(action => <button key={action.label} type="button" role="menuitem" disabled={busy} onClick={() => {
                    setActionMenu(null); actionTrigger.current?.focus(); action.run();
                }}><Icon name={action.icon} size={18} />{action.label}</button>)}
            </div>, document.body)}
            {selection && (
                <section className="account-sum-summary" aria-label="Soma das contas selecionadas">
                    <div><strong>Soma das contas selecionadas</strong><small>{selectionCount} · Valores originais</small></div>
                    <div><small>Total selecionado a pagar</small><b style={{ color: "var(--expense)" }}>{formatValue("valor", selectedTotals.pagar / 100)}</b></div>
                    <div><small>Total selecionado a receber</small><b style={{ color: "var(--income)" }}>{formatValue("valor", selectedTotals.receber / 100)}</b></div>
                    <div><small>Saldo final</small><b style={{ color: balanceColor }}>{formatValue("valor", selectedTotals.saldo / 100)}</b></div>
                </section>
            )}
            {showSettlement && (
                <section className="launch-summary">
                    <span>Resumo das contas filtradas</span>
                    <div className="launch-summary-balances">
                        <div>
                            <small>Saldo a pagar</small>
                            <b>{formatValue("valor", totals.pagar)}</b>
                        </div>
                        <div>
                            <small>Saldo a receber</small>
                            <b>{formatValue("valor", totals.receber)}</b>
                        </div>
                    </div>
                    <details className="launch-summary-details" open={summaryExpanded} onToggle={event => setSummaryExpanded(event.currentTarget.open)}>
                        <summary><span className="summary-expand">Expandir totais</span><span className="summary-collapse">Recolher totais</span></summary>
                        <div className="launch-summary-expanded">
                            <div>
                                <small>Pago + a pagar</small>
                                <b>{formatValue("valor", Number(meta.pago || 0) + totals.pagar)}</b>
                            </div>
                            <div>
                                <small>Recebido + a receber</small>
                                <b>{formatValue("valor", Number(meta.recebido || 0) + totals.receber)}</b>
                            </div>
                        </div>
                    </details>
                </section>
            )}
        </>
    );
}
