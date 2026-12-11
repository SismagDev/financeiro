import { paymentColumns, paymentOption } from "../utils/combobox-options";
import { DateInput } from "../components/DateInput";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Combobox } from "../components/Combobox";
import { CompanySelect } from "../components/CompanySelect";
import { ContextHelp } from "../components/ContextHelp";
import { Icon, IconLabel } from "../components/Icon";
import { Pagination } from "../components/Pagination";
import { SearchInput } from "../components/SearchInput";
import { useMessageBox } from "../hooks/useMessageBox";
import type { Company, ListMeta, OptionLoader, Row } from "../types";
import { dateInputValue, localDateInputValue } from "../utils/dates";
import { printReport, reportDate, reportMoney } from "../utils/reports";
import "./ValesPage.css";

type Props = {
    companies: Company[];
    employees: Row[];
    request: (path: string, options: RequestInit, company: string) => Promise<{ data: Row[]; meta: ListMeta }>;
    loadOptions: (source: string, query: string, page: number, companies: string[]) => ReturnType<OptionLoader>;
    onEmployees: () => void;
};

const filtrosIniciais = { busca: "", funcionario: "", inicio: "", fim: "", estado: "" };
const errorText = (error: unknown) => error instanceof Error ? error.message : "Não foi possível concluir a operação.";
const optionsFor = (rows: Row[], id: string, name: string): [string, string][] =>
    [...new Map(rows.filter(row => row[id]).map(row => [String(row[id]), String(row[name])]))];

export function ValesPage({ companies, employees, request, loadOptions, onEmployees }: Props) {
    const [filtros, setFiltros] = useState(filtrosIniciais);
    const [page, setPage] = useState(1);
    const [revision, setRevision] = useState(0);
    const [result, setResult] = useState<{ path: string; rows: Row[]; meta: ListMeta } | null>(null);
    const [failure, setFailure] = useState<{ path: string; text: string } | null>(null);
    const [notice, setNotice] = useState("");
    const [busy, setBusy] = useState(false);
    const [selected, setSelected] = useState<Row | null>(null);
    const [createId, setCreateId] = useState("");
    const [editorFields, setEditorFields] = useState({ version: 0, date: "" });
    const [formCompany, setFormCompany] = useState(companies[0]?.id || "");
    const [employee, setEmployee] = useState("");
    const [payment, setPayment] = useState("");
    const [formError, setFormError] = useState("");
    const editor = useRef<HTMLDialogElement>(null);
    const title = useId();
    const { ask, messageBox } = useMessageBox();
    const scope = companies.map(company => company.id).join(",");
    const params = new URLSearchParams({ empresas: scope, pagina: String(page), tamanho: "50", ordem: "data_vale", direcao: "desc" });
    if (filtros.busca) params.set("busca", filtros.busca);
    if (filtros.funcionario) params.set("funcionario_id", filtros.funcionario);
    if (filtros.inicio) params.set("data_inicial", filtros.inicio);
    if (filtros.fim) params.set("data_final", filtros.fim);
    if (filtros.estado) params.set("baixado", filtros.estado);
    const path = "/vales?" + params;
    const rows = result?.path === path ? result.rows : [];
    const listError = failure?.path === path ? failure.text : "";
    const currentCompany = companies[0]?.id;
    const employeeOptions = optionsFor(employees, "id", "nome");
    const loadFilters: OptionLoader = useCallback((source, query, page) => loadOptions(source, query, page, scope.split(",")), [loadOptions, scope]);
    const loadForm: OptionLoader = useCallback((source, query, page) => loadOptions(source, query, page, [formCompany]), [loadOptions, formCompany]);

    useEffect(() => {
        if (!currentCompany) return;
        const controller = new AbortController();
        void request(path, { signal: controller.signal }, currentCompany)
            .then(({ data, meta }) => {
                if (controller.signal.aborted) return;
                setFailure(null);
                setResult({ rows: data, meta, path });
            }, error => {
                if (!controller.signal.aborted) setFailure({ path, text: errorText(error) });
            });
        return () => controller.abort();
    }, [currentCompany, path, revision, request]);

    function changeFilters(next: typeof filtrosIniciais) { setFiltros(next); setPage(1); }

    function edit(row: Row | null) {
        setFormError("");
        setSelected(row);
        if (!row) setCreateId(crypto.randomUUID());
        setFormCompany(String(row?.empresa_id ?? currentCompany ?? ""));
        setEmployee(String(row?.funcionario_id ?? ""));
        setPayment(String(row?.forma_pagamento_id ?? ""));
        const date = row ? dateInputValue(row.data_vale) : localDateInputValue();
        setEditorFields(current => ({ version: current.version + 1, date }));
        editor.current?.showModal();
    }

    async function closeEditor() {
        if (busy) return;
        const changed = employee !== String(selected?.funcionario_id ?? "")
            || payment !== String(selected?.forma_pagamento_id ?? "")
            || formCompany !== String(selected?.empresa_id ?? currentCompany ?? "")
            || [...(editor.current?.querySelectorAll<HTMLInputElement>("input[name]") ?? [])]
                .some(input => input.value !== input.defaultValue);
        if (changed && !await ask({
            title: "Descartar alterações?",
            message: "As alterações deste vale ainda não foram salvas.",
            confirmLabel: "Descartar e fechar",
            confirmIcon: "close",
            danger: true,
        })) return;
        editor.current?.close();
    }

    async function save(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy) return;
        setBusy(true);
        setFormError("");
        const fields = new FormData(event.currentTarget);
        try {
            await request(selected ? "/vales/" + selected.id : "/vales", {
                method: selected ? "PATCH" : "POST",
                body: JSON.stringify({ ...(!selected ? { id: createId } : {}), funcionario_id: employee, forma_pagamento_id: payment || null,
                    descricao: fields.get("descricao"), data_vale: fields.get("data_vale"), valor: Number(fields.get("valor")) }),
            }, formCompany);
            editor.current?.close();
            setNotice(selected ? "Vale atualizado." : "Vale registrado.");
            setRevision(value => value + 1);
        } catch (error) { setFormError(errorText(error)); }
        finally { setBusy(false); }
    }

    async function changeStatus(row: Row) {
        const baixado = !row.baixado;
        const title = baixado ? "Dar baixa no vale" : "Reverter baixa do vale";
        if (busy || !await ask({ title, confirmLabel: baixado ? "Dar baixa" : "Reverter baixa", confirmIcon: baixado ? "document" : "undo",
            message: `${row.funcionario_nome} · ${reportMoney(Number(row.valor))}. ${baixado ? "Confirme o acerto do vale." : "O vale voltará a ficar pendente."}` })) return;
        setBusy(true);
        setNotice("");
        try {
            await request("/vales/" + row.id, { method: "PATCH", body: JSON.stringify({ baixado }) }, String(row.empresa_id));
            setResult(previous => previous?.path === path ? { ...previous, rows: previous.rows.map(item => item.id === row.id ? { ...item, baixado } : item) } : previous);
            setRevision(value => value + 1);
            setNotice(baixado ? "Baixa registrada." : "Baixa revertida.");
        } catch (error) { setNotice(errorText(error)); }
        finally { setBusy(false); }
    }

    function receipt(row: Row) {
        printReport({
            title: "Comprovante de vale",
            context: [companies.find(company => company.id === row.empresa_id)?.nome ?? "", "Registro " + row.id],
            columns: [{ label: "Funcionário" }, { label: "Data", nowrap: true }, { label: "Descrição" }, { label: "Forma de pagamento" }, { label: "Situação" }, { label: "Valor", money: true }],
            rows: [[String(row.funcionario_nome), reportDate(row.data_vale), String(row.descricao), String(row.forma_pagamento || ""),
                row.baixado ? "Baixado" : "Pendente", Number(row.valor)]],
        }, true);
    }

    return <>
        <div className="page-heading list-heading">
            <div>
                <ContextHelp as="h1" title="Vales" icon={<Icon name="ticket" size={25} />}>
                    <strong>Dar baixa</strong> marca o vale como acertado. <strong>Reverter baixa</strong> volta a deixá-lo pendente.
                </ContextHelp>
                <p>Acompanhe os adiantamentos dos funcionários.</p>
            </div>
            <div className="account-create-buttons">
                <button className="button button-secondary" onClick={onEmployees}><Icon name="badge" /> Funcionários</button>
                <button className="button button-primary" disabled={busy || !currentCompany} onClick={() => edit(null)}><Icon name="plus" /> Novo vale</button>
            </div>
        </div>
        {notice && <p role="status" className="field-hint">{notice}</p>}
        <section className="panel list-panel">
            <div className="list-toolbar">
                <label className="search-box">
                    <SearchInput value={filtros.busca} onChange={busca => changeFilters({ ...filtros, busca })} placeholder="Funcionário ou descrição" aria-label="Buscar vales" />
                </label>
            </div>
            <div className="list-toolbar">
                <label className="form-field"><span className="icon-label"><Icon name="filter" size={14} /> Funcionário</span>
                    <Combobox label="Filtrar por funcionário" source="funcionarios" loadOptions={loadFilters} options={employeeOptions}
                        value={filtros.funcionario} onChange={funcionario => changeFilters({ ...filtros, funcionario })} emptyLabel="Todos" placeholder="Todos" />
                </label>
                <label className="form-field">Data inicial<DateInput value={filtros.inicio} onChange={event => changeFilters({ ...filtros, inicio: event.target.value })} /></label>
                <label className="form-field">Data final<DateInput value={filtros.fim} onChange={event => changeFilters({ ...filtros, fim: event.target.value })} /></label>
                <label className="form-field">Situação
                    <select value={filtros.estado} onChange={event => changeFilters({ ...filtros, estado: event.target.value })}>
                        <option value="">Todos</option><option value="false">Pendentes</option><option value="true">Baixados</option>
                    </select>
                </label>
                <button type="button" className="button button-secondary" onClick={() => changeFilters(filtrosIniciais)}><Icon name="filterClear" size={16} /> Limpar filtros</button>
            </div>
            {listError ? <p role="alert" className="inline-error">{listError} <button type="button" className="text-button" onClick={() => setRevision(value => value + 1)}>Tentar novamente</button></p> : currentCompany && result?.path !== path
                ? <p className="table-loading" role="status">Carregando vales…</p> : <>
                <div className="table-wrap"><table className="data-table vales-table">
                    <thead><tr><th>Data</th><th>Funcionário</th>{companies.length > 1 && <th>Empresa</th>}<th>Descrição</th><th>Forma de pagamento</th>
                        <th className="align-right">Valor</th><th>Situação</th><th>Ações</th></tr></thead>
                    <tbody>{rows.map(row => <tr key={String(row.id)}>
                        <td className="vale-date">{reportDate(row.data_vale)}</td><td><b>{String(row.funcionario_nome)}</b></td>
                        {companies.length > 1 && <td>{companies.find(company => company.id === row.empresa_id)?.nome}</td>}
                        <td>{String(row.descricao)}</td><td><span className="vale-mobile-label">Forma de pagamento </span>{String(row.forma_pagamento || "—")}</td>
                        <td className="align-right vale-amount">{reportMoney(Number(row.valor))}</td>
                        <td><span className={"status-pill " + (row.baixado ? "status-pago" : "status-pendente")}>{row.baixado ? "Baixado" : "Pendente"}</span></td>
                        <td><div className="account-create-buttons">
                            {!row.baixado && <button className="button button-quiet" disabled={busy} onClick={() => edit(row)}><Icon name="edit" size={16} /> Editar</button>}
                            <button className="button button-quiet" disabled={busy} onClick={() => void changeStatus(row)}>
                                <Icon name={row.baixado ? "undo" : "document"} size={16} /> {row.baixado ? "Reverter baixa" : "Dar baixa"}
                            </button>
                            <button className="button button-quiet" onClick={() => receipt(row)}><Icon name="printer" size={16} /> Comprovante</button>
                        </div></td>
                    </tr>)}</tbody>
                </table></div>
                {!rows.length && <div className="empty-state"><h3>Nenhum vale encontrado</h3><p>Cadastre um vale ou ajuste os filtros.</p></div>}
                {result?.path === path && <Pagination total={result.meta.total} page={result.meta.pagina} pageCount={result.meta.paginas} onPageChange={setPage} />}
            </>}
        </section>
        <dialog ref={editor} aria-labelledby={title} className="modal-card message-box"
            onCancel={event => { event.preventDefault(); void closeEditor(); }}>
            <div className="modal-head"><h2 id={title}><IconLabel name="ticket" size={20}>{selected ? "Editar vale" : "Novo vale"}</IconLabel></h2>
                <button type="button" className="icon-button" aria-label="Fechar cadastro" disabled={busy} onClick={() => void closeEditor()}><Icon name="close" /></button>
            </div>
            <form className="record-form" onSubmit={save}>
                <div className="form-grid" key={editorFields.version}>
                    <CompanySelect companies={companies} visible={companies.length > 1} form value={formCompany} disabled={busy || Boolean(selected)}
                        onChange={id => { setFormCompany(id); setEmployee(""); setPayment(""); }} />
                    <label className="form-field full-field"><IconLabel name="badge">Funcionário</IconLabel>
                        <Combobox key={"employee:" + formCompany} label="Funcionário do vale" source="funcionariosAtivos" loadOptions={loadForm} required
                            value={employee} onChange={setEmployee} disabled={busy} options={selected ? optionsFor([selected], "funcionario_id", "funcionario_nome") : []} />
                    </label>
                    <label className="form-field full-field"><IconLabel name="document">Descrição</IconLabel><input name="descricao" defaultValue={String(selected?.descricao || "")} maxLength={200} required /></label>
                    <label className="form-field"><IconLabel name="calendar">Data</IconLabel><DateInput name="data_vale" defaultValue={editorFields.date} required /></label>
                    <label className="form-field"><IconLabel name="wallet">Valor</IconLabel><input name="valor" type="number" step="0.01" min="0.01" max="9999999999.99" defaultValue={String(selected?.valor || "")} required /></label>
                    <label className="form-field full-field"><IconLabel name="card">Forma de pagamento</IconLabel>
                        <Combobox key={"payment:" + formCompany} label="Forma de pagamento do vale" columns={paymentColumns} source="formasAtivas" loadOptions={loadForm}
                            value={payment} onChange={setPayment} disabled={busy} options={selected?.forma_pagamento_id ? [paymentOption({ id: selected.forma_pagamento_id, descricao: selected.forma_pagamento, banco_descricao: selected.banco_descricao })] : []} />
                    </label>
                </div>
                {formError && <p className="inline-error" role="alert">{formError}</p>}
                <div className="modal-actions">
                    <button type="button" className="button button-secondary" disabled={busy} onClick={() => void closeEditor()}><Icon name="close" size={16} /> Cancelar</button>
                    <button type="submit" className="button button-primary" disabled={busy || !employee}>
                        {busy ? "Salvando…" : <><Icon name="save" size={16} /> Salvar vale</>}
                    </button>
                </div>
            </form>
        </dialog>
        {messageBox}
    </>;
}
