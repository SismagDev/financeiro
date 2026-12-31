import { DateInput } from "./components/DateInput";
import { useMessageBox } from "./hooks/useMessageBox";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { AccountSettlements } from "./components/AccountSettlements";
import { SettlementForm } from "./components/SettlementForm";
import { DailyCashForm, type DailyCashValues } from "./components/DailyCashForm";
import { DailyCashImport, type DailyCashImportHandle } from "./components/DailyCashImport";
import { CompanySelect } from "./components/CompanySelect";
import { ReportButton } from "./components/ReportButton";
import { companyRows, toggleCompany } from "./utils/companies";
import { netAmount, remainingAmount, settlementPrincipal } from "./utils/accounts";
import { accountFormSnapshot, cloneAccountValues } from "./utils/account-form";
import { accountColumns, accountOption, bankColumns, bankOption, paymentColumns, paymentLabel, paymentOption, planOption } from "./utils/combobox-options";
import { useModalScrollLock } from "./hooks/useModalScrollLock";
import { Icon, IconLabel } from "./components/Icon";
import { baixasResource, pageFromPath, pagePaths, resources } from "./data/resources";
import type { Company, ListMeta, OptionLoader, Row, User } from "./types";
import "./App.css";
import "./theme.css";
import { competenceDate, competenceLabel, localDateInputValue, savedDashboardYear } from "./utils/dates";

import { notifyExpiredSession, SESSION_CHANGE } from "./utils/session";

const API = import.meta.env.VITE_API_URL || "http://localhost:3000";
const EMPTY_ROWS: Row[] = [];
type Toast = { message: string; type: "success" | "error" };
const loadDashboard = () => import("./pages/DashboardPage").then(({ DashboardPage }) => ({ default: DashboardPage }));
const loadCash = () => import("./pages/CashPage").then(({ CashPage }) => ({ default: CashPage }));
const loadResource = () => import("./components/ResourcePage").then(({ ResourcePage }) => ({ default: ResourcePage }));
const DashboardPage = lazy(loadDashboard);
const CashPage = lazy(loadCash);
const ResourcePage = lazy(loadResource);
const ReconciliationPage = lazy(() => import('./pages/ReconciliationPage').then(m => ({ default: m.ReconciliationPage })));
const ValesPage = lazy(() => import("./pages/ValesPage").then(({ ValesPage }) => ({ default: ValesPage })));
function preloadPage(page: string) {
    const load = page === "dashboard" ? loadDashboard : page === "caixa" ? loadCash : loadResource;
    void load().catch(() => { /* A navegação poderá tentar carregar novamente. */ });
}
const RecordFormFields = lazy(() =>
    import("./components/RecordFormFields").then(({ RecordFormFields }) => ({ default: RecordFormFields })),
);

const AdminPage = lazy(() => import("./pages/AdminPage").then(({ AdminPage }) => ({ default: AdminPage })));

async function api(path: string, options: RequestInit = {}, empresaId?: string) {
    const headers = new Headers(options.headers);
    if (options.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    if (empresaId) headers.set("x-empresa-id", empresaId);
    const response = await fetch(`${API}${path}`, { ...options, headers, credentials: "include", cache: "no-store" });
    if (!path.startsWith("/auth/")) notifyExpiredSession(response);
    const body = response.status === 204 ? null : await response.json().catch(() => null);
    if (!response.ok) throw Object.assign(new Error(body?.message || "Não foi possível concluir a solicitação."), { status: response.status });
    return body;
}

function AuthScreen({ onLogin }: { onLogin: (user: User) => void }) {
    const [revealPassword, setRevealPassword] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy) return;
        setBusy(true);
        setError("");
        const data = Object.fromEntries(new FormData(event.currentTarget));
        try {
            const result = await api("/auth/login", {
                method: "POST",
                body: JSON.stringify({ email: data.email, password: data.password }),
            });
            onLogin(result.data);
        } catch (e) {
            setError(e instanceof TypeError ? "Sem conexão com o servidor. Verifique a conexão e tente novamente."
                : e instanceof Error ? e.message : "Não foi possível entrar.");
        } finally {
            setBusy(false);
        }
    }
    return (
        <main className="auth-shell">
            <section className="auth-art">
                <div className="brand brand-light">
                    <span className="brand-mark">
                        <Icon name="fluxo" size={32} />
                    </span>
                    <span>
                        Fluxo<span className="brand-dot">.</span>
                    </span>
                </div>
                <div className="art-copy">
                    <span className="eyebrow">GESTÃO FINANCEIRA</span>
                    <h1>
                        Seu negócio
                        <br />
                        em equilíbrio.
                    </h1>
                    <p>Uma visão clara das entradas, saídas e decisões do dia a dia.</p>
                </div>
                <svg className="auth-signature" viewBox="0 0 600 190" fill="none" aria-hidden="true">
                    {Array.from({ length: 16 }, (_, index) => (
                        <path key={index} d="M-120 142H110Q145 142 170 117L214 73Q240 47 276 47H360Q396 47 422 21L472 -29H640"
                            transform={`translate(${index * 6} ${index * 5})`} />
                    ))}
                </svg>
                <div className="art-footer">
                    <span>Controle simples, rotina mais leve.</span>
                </div>
            </section>
            <section className="auth-form-side">
                <div className="auth-mobile-brand brand">
                    <span className="brand-mark">
                        <Icon name="fluxo" size={32} />
                    </span>
                    <span>
                        Fluxo<span className="brand-dot">.</span>
                    </span>
                </div>
                <form className="auth-card" onSubmit={submit}>
                    <span className="eyebrow muted">BEM-VINDO AO FLUXO</span>
                    <h2>Acesse sua conta</h2>
                    <p className="auth-subtitle">Entre para acompanhar as finanças da sua empresa.</p>
                    <label>
                        E-mail
                        <input
                            name="email"
                            type="email"
                            autoComplete="email"
                            placeholder="voce@empresa.com.br"
                            required
                        />
                    </label>
                    <label>
                        Senha
                        <span className="password-field"><input
                            name="password"
                            type={revealPassword ? "text" : "password"}
                            autoComplete="current-password"
                            required
                        /><button type="button" className="password-toggle" aria-label={revealPassword ? "Ocultar senha" : "Revelar senha"} aria-pressed={revealPassword} onClick={() => setRevealPassword(!revealPassword)}><Icon name={revealPassword ? "eyeOff" : "eye"} /></button></span>
                    </label>
                    {error && <div className="inline-error" role="alert">{error}</div>}
                    <button className="button button-primary auth-submit" disabled={busy}>
                        {busy && <span className="spinner" />}
                        {busy ? "Aguarde..." : "Entrar"}
                        <span className="button-arrow" aria-hidden="true">→</span>
                    </button>
                    <p className="auth-switch">Para obter acesso, fale com o administrador.</p>
                </form>
                <span className="auth-copyright">© 2026 Fluxo Financeiro</span>
            </section>
        </main>
    );
}

function App({ logout }: { logout: () => void }) {
    useModalScrollLock();
    const [user, setUser] = useState<User | null>(null);
    const [authChecked, setAuthChecked] = useState(false);
    const authRequested = useRef(false);
    const [companies, setCompanies] = useState<Company[]>([]);
    const [company, setCompany] = useState<Company | null>(null);
    const [selectedCompanyIds, setSelectedCompanyIds] = useState<string[]>([]);
    const [companyFilter, setCompanyFilter] = useState("");
    const [formCompany, setFormCompany] = useState("");
    const [loadError, setLoadError] = useState("");
    const loadVersion = useRef(0);
    const formVersion = useRef(0);
    const submissionIds = useRef(new Map<string, string>());
    function submissionId(endpoint: string, companyId: string) {
        const key = companyId + endpoint;
        const id = submissionIds.current.get(key) ?? crypto.randomUUID();
        submissionIds.current.set(key, id);
        return id;
    }
    const selectedCompanies = useMemo(() => companies.filter(item => selectedCompanyIds.includes(item.id)), [companies, selectedCompanyIds]);
    const activeCompanyId = useRef<string | null>(null);
    const [page, setPage] = useState(() => pageFromPath(window.location.pathname));
    const [loadedCompanyId, setLoadedCompanyId] = useState<string | null>(null);
    const warningMemory = useRef<Record<string, string>>({});

    const [lookups, setLookups] = useState<Record<string, Row[]>>({});
    const dashboardData = useMemo(() => companyRows(lookups, selectedCompanyIds, companyFilter), [lookups, selectedCompanyIds, companyFilter]);

    const [listResult, setListResult] = useState<{ key: string; data: Row[]; meta: ListMeta; balance: number } | null>(null);
    const [summary, setSummary] = useState<{ scope: string; rows: Row[]; flowRows: Row[]; overdueRows: Row[]; pagar: number; receber: number; totalPaid: number; overdue: number } | null>(null);
    const [dashboardYear, setDashboardYear] = useState(() => {
        try { return savedDashboardYear(localStorage.getItem("fluxo-dashboard-year")); } catch { return new Date().getFullYear(); }
    });
    useEffect(() => {
        try { localStorage.setItem("fluxo-dashboard-year", String(dashboardYear)); } catch { /* Mantém a escolha durante a sessão. */ }
    }, [dashboardYear]);
    const [alerts, setAlerts] = useState<{ scope: string; overdue: number; automaticOverdue?: number; overdueRows: Row[] } | null>(null);
    const alertVersion = useRef(0);
    const requestController = useRef<AbortController | null>(null);
    const [pagination, setPagination] = useState({ key: "", page: 1 });
    const [sorting, setSorting] = useState<{ page: string; key: string; direction: "asc" | "desc" }>({ page: "", key: "", direction: "asc" });
    const [detailsRevision, setDetailsRevision] = useState(0);
    const [cashInitial, setCashInitial] = useState(0);
    const [cashFilters, setCashFilters] = useState({ dataInicial: "", dataFinal: "", banco: "", formaPagamento: "", natureza: "ambos" });
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [modal, setModalState] = useState<"create" | "edit" | "company" | "company-edit" | "settle" | "details" | "daily-cash" | "cash-import" | null>(null);
    const [selectedRow, setSelectedRow] = useState<Row | null>(null);
    const [pendingSettlements, setPendingSettlements] = useState<Row[]>([]);
    const [editedAmounts, setEditedAmounts] = useState<Row | null>(null);
    const accountForm = useRef<HTMLFormElement | null>(null);
    const initialAccountForm = useRef<string | null>(null);
    const closingModal = useRef(false);
    const cashImport = useRef<DailyCashImportHandle>(null);
    const [createAccountType, setCreateAccountType] = useState<"receber" | "pagar" | undefined>(undefined);
    function setModal(next: typeof modal, tipo?: "receber" | "pagar") {
        submissionIds.current.clear();
        formVersion.current++;
        initialAccountForm.current = null; accountForm.current = null;
        setPendingSettlements([]); setEditedAmounts(null);
        if (next === "create" || next === "daily-cash") { setFormCompany(companyFilter || selectedCompanies[0]?.id || ""); setSelectedRow(null); setCreateAccountType(tipo); }
        if (next === "company-edit") { setFormCompany(companyFilter || company?.id || ""); setSelectedRow(null); }
        setCreatedSettlementAccount(null);
        setModalState(next);
    }
    const formCompanyId = modal !== "create" && selectedRow ? String(selectedRow.empresa_id || "") : formCompany || selectedCompanies[0]?.id || "";
    const settingsCompany = companies.find(item => item.id === formCompanyId) || company;
    function changeFormCompany(id: string) {
        formVersion.current++;
        setFormCompany(id);
        if (modal === "create" && selectedRow) setSelectedRow({ ...selectedRow, empresa_id: id,
            pessoa_id: null, pessoa_nome: null, plano_conta_id: null, plano_conta_descricao: null, banco_id: null, banco_descricao: null });
    }
    const initializeAccountForm = useCallback((form: HTMLFormElement) => {
        accountForm.current = form;
        initialAccountForm.current ??= accountFormSnapshot(form, formCompanyId);
    }, [formCompanyId]);
    const formLookups = useMemo(() => {
        const data = companyRows(lookups, selectedCompanyIds, formCompanyId);
        if (selectedRow && selectedRow.empresa_id === formCompanyId) for (const [key, idField, labelField] of [["pessoas", "pessoa_id", "pessoa_nome"], ["planos", "plano_conta_id", "plano_conta_descricao"], ["bancos", "banco_id", "banco_descricao"], ["formas", "forma_pagamento_id", "forma_pagamento_descricao"], ["lancamentos", "lancamento_id", "descricao"]]) {
            if (selectedRow[idField] && selectedRow[labelField] && !(data[key] || []).some(row => row.id === selectedRow[idField]))
                data[key] = [...(data[key] || []), { id: selectedRow[idField], nome: selectedRow[labelField], descricao: selectedRow[labelField], empresa_id: formCompanyId, ...(key === "formas" ? { banco_id: selectedRow.banco_id, banco_descricao: selectedRow.banco_descricao } : {}) }];
        }
        return data;
    }, [lookups, selectedCompanyIds, formCompanyId, selectedRow]);
    const [search, setSearch] = useState("");
    const currentMonth = new Date();
    const initialPeriod = {
        dataInicial: localDateInputValue(new Date(currentMonth.getFullYear(), currentMonth.getMonth(), 1)),
        dataFinal: localDateInputValue(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 0)),
    };
    const [settlementFilters, setSettlementFilters] = useState({
        ...initialPeriod, formaPagamento: "", mostrarRecebimentos: true, mostrarPagamentos: true,
    });
    const [personFilters, setPersonFilters] = useState({ mostrarClientes: true, mostrarFornecedores: true, mostrarInativos: false });
    const [settlementOverlay, setSettlementOverlay] = useState(false);
    const [createdSettlementAccount, setCreatedSettlementAccount] = useState<Row | null>(null);
    const [zoom, setZoom] = useState(() => { try { const value = Number(localStorage.getItem("fluxo-zoom")); return [80,90,100,110,120].includes(value) ? value : 100; } catch { return 100; } });
    useEffect(() => {
        document.documentElement.style.setProperty("--app-zoom", String(zoom / 100));
        try { localStorage.setItem("fluxo-zoom", String(zoom)); } catch { /* Mantém o zoom da sessão sem armazenamento. */ }
        return () => { document.documentElement.style.removeProperty("--app-zoom"); };
    }, [zoom]);
    const fullscreenAvailable = document.fullscreenEnabled
        && typeof document.documentElement.requestFullscreen === "function"
        && typeof document.exitFullscreen === "function";
    const [isFullscreen, setIsFullscreen] = useState(() => Boolean(document.fullscreenElement));
    const fullscreenLabel = isFullscreen ? "Sair da tela cheia" : "Tela cheia";
    useEffect(() => {
        if (!fullscreenAvailable) return;
        const updateFullscreen = () => setIsFullscreen(Boolean(document.fullscreenElement));
        document.addEventListener("fullscreenchange", updateFullscreen);
        return () => document.removeEventListener("fullscreenchange", updateFullscreen);
    }, [fullscreenAvailable]);
    const [lancamentoFilters, setLancamentoFilters] = useState<{
        planos: string[];
        formaPagamento: string;
        mostrarEmAberto: boolean;
        dataInicial: string;
        dataFinal: string;
        mostrarPagos: boolean;
        tipo: "todos" | "pagar" | "receber";
    }>(() => ({
        ...initialPeriod,
        planos: [],
        formaPagamento: "",
        mostrarEmAberto: true,
        mostrarPagos: false,
        tipo: "todos",
    }));
    useEffect(() => {
        if (!modal) return;
        const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const frame = window.requestAnimationFrame(() => {
            const dialog = document.querySelector<HTMLElement>(settlementOverlay ? ".settlement-overlay [role=dialog]" : ".modal-backdrop [role=dialog]");
            dialog?.querySelector<HTMLElement>("button:not([disabled]), input:not([disabled]):not([type=hidden])")?.focus();
        });
        return () => { window.cancelAnimationFrame(frame); if (previous?.isConnected) previous.focus(); };
    }, [modal, settlementOverlay]);
    const [toast, setToast] = useState<Toast | null>(null);
    const [mobileNav, setMobileNav] = useState(false);
    const [companyMenu, setCompanyMenu] = useState(false);
    const [notificationsOpen, setNotificationsOpen] = useState(false);
    const { ask, messageBox } = useMessageBox();

    const warningDay = warningDateFormatter.format(new Date());
    const scopeIds = useMemo(() => selectedCompanies.filter(item => item.licenca_status !== "vencida" && (!companyFilter || item.id === companyFilter)).map(item => item.id), [selectedCompanies, companyFilter]);
    const scopeKey = scopeIds.join(",");
    const dashboardScopeKey = `${scopeKey}:${dashboardYear}`;
    const overdueRows = alerts?.scope === scopeKey ? alerts.overdueRows : EMPTY_ROWS;
    const overdue = alerts?.scope === scopeKey ? Number(alerts.overdue) : 0;
    const automaticOverdue = alerts?.scope === scopeKey ? Number(alerts.automaticOverdue ?? 0) : 0;
    useEffect(() => {
        if (!user || !company || loadedCompanyId !== scopeKey.split(",")[0] || !automaticOverdue || modal || company.licenca_status === "vencida") return;
        const key = "fluxo-overdue-warning:" + user.id + ":" + scopeKey;
        const frame = window.requestAnimationFrame(() => {
            if (activeCompanyId.current !== company.id || warningMemory.current[key] === warningDay) return;
            let last = warningMemory.current[key];
            try { last = localStorage.getItem(key) || last; } catch { /* Mantém o controle em memória se o armazenamento estiver bloqueado. */ }
            if (last === warningDay) { warningMemory.current[key] = warningDay; return; }
            setNotificationsOpen(true);
            warningMemory.current[key] = warningDay;
            try { localStorage.setItem(key, warningDay); } catch { /* A abertura manual permanece disponível. */ }
        });
        return () => window.cancelAnimationFrame(frame);
    }, [user, company, scopeKey, loadedCompanyId, automaticOverdue, warningDay, modal]);
    useEffect(() => {
        if (!companyMenu && !notificationsOpen) return;
        const outside = (event: PointerEvent) => {
            const target = event.target;
            if (!(target instanceof Element)) return;
            if (!target.closest(".company-switch, .company-dropdown")) setCompanyMenu(false);
            if (!target.closest(".notification-anchor")) setNotificationsOpen(false);
        };
        const escape = (event: KeyboardEvent) => {
            if (event.key === "Escape") { setCompanyMenu(false); setNotificationsOpen(false); }
        };
        document.addEventListener("pointerdown", outside, true);
        document.addEventListener("keydown", escape);
        return () => { document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", escape); };
    }, [companyMenu, notificationsOpen]);

    function navigate(next: string) {
        if (next === "caixa") setPagination({ key: "", page: 1 });
        if (next === "movimentacoes" || next === "recebimentos") next = "baixas";
        preloadPage(next);
        const path = pagePaths[next] || "/";
        if (window.location.pathname !== path) window.history.pushState({}, "", path);
        setPage(pagePaths[next] ? next : "dashboard");
    }

    useEffect(() => {
        const onPopState = () => { const next = pageFromPath(window.location.pathname); if (next === "caixa") setPagination({ key: "", page: 1 }); setPage(next); };
        window.addEventListener("popstate", onPopState);
        if (!pagePaths[page]) window.history.replaceState({}, "", "/");
        return () => window.removeEventListener("popstate", onPopState);
    }, [page]);

    const loadCompanies = useCallback(async (userId?: string) => {
        const result = await api("/empresas");
        const list: Company[] = result.data || [];
        setCompanies(list);
        let saved: string[] = [];
        try { saved = JSON.parse(localStorage.getItem("fluxo-companies:" + (userId || "")) || "[]"); } catch { /* Usa a primeira empresa se a preferência estiver inválida. */ }
        const selected = list.filter(item => Array.isArray(saved) && saved.includes(item.id));
        const chosen = selected[0] || list[0] || null;
        setSelectedCompanyIds(selected.length ? selected.map(item => item.id) : chosen ? [chosen.id] : []);
        setCompanyFilter("");
        setLancamentoFilters(current => ({ ...current, planos: [] }));
        activeCompanyId.current = chosen?.id ?? null;
        setCompany(chosen);
        if (chosen) localStorage.setItem("fluxo-company", chosen.id);
        else localStorage.removeItem("fluxo-company");
        setLoading(false);
        return chosen;
    }, []);

    useEffect(() => {
        if (authRequested.current) return;
        authRequested.current = true;
        api("/auth/me")
            .then((result) => {                setUser(result.data);
                setAuthChecked(true);
                if (result.data.role === "admin") { setLoading(false); return; }
                return loadCompanies(result.data.id);
            })
            .catch(() => {
                setUser(null);
                setLoading(false);
                setAuthChecked(true);
            });
    }, [loadCompanies]);

    const resource = page === "baixas" ? baixasResource : resources.find(item => item.key === page);
    const modalIcon = modal === "settle" || modal === "details" ? baixasResource.icon
        : modal === "daily-cash" ? "wallet" : modal === "cash-import" ? "document"
        : modal === "company-edit" ? "edit" : modal === "company" ? "plus" : resource?.icon;
    const dateFilters = page === "baixas" ? settlementFilters : undefined;
    const invalidSettlementPeriod = Boolean(dateFilters?.dataInicial && dateFilters.dataFinal && dateFilters.dataInicial > dateFilters.dataFinal);
    const sort = sorting.page === page ? sorting : { key: page === "lancamentos" ? "data_vencimento" : page === "baixas" ? "data_baixa" : page === "caixa" ? "data_baixa" : "created_at", direction: page === "lancamentos" || page === "caixa" ? "asc" as const : "desc" as const };
    const filterKey = JSON.stringify([page, scopeKey, search, page === "lancamentos" ? lancamentoFilters : null, dateFilters, page === "pessoas" ? personFilters : null, page === "caixa" ? cashFilters : null, sort.key, sort.direction, page === "dashboard" ? dashboardYear : null]);
    const requestedPage = pagination.key === filterKey ? pagination.page : 1;
    const pageQuery = useMemo(() => {
        const params = new URLSearchParams({ empresas: scopeKey, pagina: String(requestedPage), tamanho: "50", ordem: sort.key, direcao: sort.direction });
        if (page !== "caixa" && search.trim()) params.set("busca", search.trim());
        if (page === "lancamentos") {
            params.set("mostrar_em_aberto", String(lancamentoFilters.mostrarEmAberto));
            params.set("mostrar_pagos", String(lancamentoFilters.mostrarPagos));
            if (lancamentoFilters.tipo !== "todos") params.set("tipo", lancamentoFilters.tipo);
            if (lancamentoFilters.planos.length) params.set("planos", lancamentoFilters.planos.join(","));
            if (lancamentoFilters.formaPagamento) params.set("forma_pagamento_id", lancamentoFilters.formaPagamento);
            if (lancamentoFilters.dataInicial) params.set("data_inicial", lancamentoFilters.dataInicial);
            if (lancamentoFilters.dataFinal) params.set("data_final", lancamentoFilters.dataFinal);
        }
        if (page === "baixas") {
            params.set("unificadas", "true");
            params.set("mostrar_recebimentos", String(settlementFilters.mostrarRecebimentos));
            params.set("mostrar_pagamentos", String(settlementFilters.mostrarPagamentos));
            if (settlementFilters.formaPagamento) params.set("forma_pagamento_id", settlementFilters.formaPagamento);
            if (settlementFilters.dataInicial) params.set("data_inicial", settlementFilters.dataInicial);
            if (settlementFilters.dataFinal) params.set("data_final", settlementFilters.dataFinal);
        }
        if (page === "caixa") {
            if (pagination.key !== filterKey) params.set("ultima_pagina", "true");
            if (cashFilters.dataInicial) params.set("data_inicial", cashFilters.dataInicial);
            if (cashFilters.dataFinal) params.set("data_final", cashFilters.dataFinal);
            if (cashFilters.banco) params.set("banco_id", cashFilters.banco);
            if (cashFilters.formaPagamento) params.set("forma_pagamento_id", cashFilters.formaPagamento);
            params.set("mostrar_recebimentos", String(cashFilters.natureza !== "saidas"));
            params.set("mostrar_pagamentos", String(cashFilters.natureza !== "entradas"));
        }
        if (page === "pessoas") {
            params.set("mostrar_clientes", String(personFilters.mostrarClientes));
            params.set("mostrar_fornecedores", String(personFilters.mostrarFornecedores));
            if (!personFilters.mostrarInativos) params.set("ativo", "true");
        }
        const endpoint = page === "dashboard" ? "/lancamentos" : page === "caixa" ? "/caixa" : page === "baixas" ? "/movimentacoes" : resource?.endpoint;
        return page === "dashboard" ? `/lancamentos?resumo=dashboard&empresas=${scopeKey}&ano=${dashboardYear}` : endpoint ? endpoint + "?" + params : "";
    }, [page, scopeKey, requestedPage, sort.key, sort.direction, search, lancamentoFilters, settlementFilters, personFilters, resource?.endpoint, dashboardYear, cashFilters, pagination.key, filterKey]);
    const fetchResources = useCallback(async () => {
        const version = ++loadVersion.current;
        requestController.current?.abort();
        const controller = new AbortController();
        requestController.current = controller;
        if (!scopeKey || !pageQuery) { setListResult(null); setLoadError(""); setLoading(false); return; }
        setLoading(true); setLoadError("");
        try {
            const result = await api(pageQuery, { signal: controller.signal }, scopeKey.split(",")[0]);
            if (version !== loadVersion.current) return;
            if (page === "dashboard") { setSummary({ scope: dashboardScopeKey, ...result.data }); setAlerts({ scope: scopeKey, overdue: Number(result.data.overdue), automaticOverdue: Number(result.data.automaticOverdue || 0), overdueRows: result.data.overdueRows }); }
            else setListResult({ key: filterKey, data: result.data, meta: result.meta, balance: Number(result.saldo_atual || 0) });
            setLoadedCompanyId(scopeKey.split(",")[0]);
        } catch (error) {
            if (version !== loadVersion.current || controller.signal.aborted) return;
            setListResult(null);
            setLoadError(error instanceof Error ? error.message : "Não foi possível carregar os dados.");
        } finally { if (version === loadVersion.current) setLoading(false); }
    }, [pageQuery, scopeKey, filterKey, page, dashboardScopeKey]);
    useEffect(() => {
        const version = loadVersion;
        const timer = window.setTimeout(() => { void fetchResources(); }, 200);
        return () => { window.clearTimeout(timer); version.current++; requestController.current?.abort(); };
    }, [fetchResources]);
    const fetchAlerts = useCallback(async () => {
        const version = ++alertVersion.current;
        if (!scopeKey) return;
        try {
            const result = await api("/lancamentos?resumo=alertas&empresas=" + scopeKey, {}, scopeKey.split(",")[0]);
            if (version === alertVersion.current) { setAlerts({ scope: scopeKey, ...result.data }); setLoadedCompanyId(scopeKey.split(",")[0]); }
        } catch { if (version === alertVersion.current) setAlerts(null); }
    }, [scopeKey]);
    useEffect(() => {
        if (page === "dashboard" || alerts?.scope === scopeKey) return;
        const version = alertVersion;
        const timer = window.setTimeout(() => { void fetchAlerts(); }, 200);
        return () => { window.clearTimeout(timer); version.current++; };
    }, [page, scopeKey, alerts?.scope, fetchAlerts]);
    const currentRows = listResult?.key === filterKey ? listResult.data : EMPTY_ROWS;
    const filteredRows = currentRows;
    const listMeta = listResult?.key === filterKey ? listResult.meta : { total: 0, pagina: 1, paginas: 1 };
    const cashRows = useMemo(() => currentRows.map(row => ({ ...row, saldo_antes: cashInitial + Number(row.saldo_antes), saldo_depois: cashInitial + Number(row.saldo_depois) })), [currentRows, cashInitial]);

    const fetchOptions = useCallback(async (source: string, query: string, nextPage: number, ids: string[], version: number) => {
        const descriptions = source === "descricoes" || source.startsWith("descricoes:");
        const key = source === "funcionariosAtivos" ? "funcionarios" : source.startsWith("planos:") ? "planos" : source === "formasAtivas" || source.startsWith("formasBanco:") ? "formas" : descriptions ? "lancamentos" : source;
        const endpoint = resources.find(item => item.key === key)?.endpoint;
        if (!endpoint || !ids.length) return { options: [], hasMore: false };
        const params = new URLSearchParams({ pagina: String(nextPage), tamanho: "50", empresas: ids.join(","), busca: query, opcoes: descriptions ? "descricoes" : "true" });
        if (source === "pessoas" || source === "formasAtivas" || source === "funcionariosAtivos" || source.startsWith("formasBanco:")) params.set("ativo", "true");
        if (source.startsWith("formasBanco:")) params.set("banco_id", source.slice("formasBanco:".length));
        if (source.startsWith("planos:")) params.set("tipo_conta", source.split(":")[1]);
        if (source.startsWith("descricoes:")) params.set("plano_conta_id", source.slice("descricoes:".length));
        const result = await api(endpoint + "?" + params, {}, ids[0]);
        if (version !== formVersion.current) throw new Error("A empresa ou o formulário foi alterado.");
        setLookups(previous => ({ ...previous, [key]: Array.from(new Map([...(previous[key] || []), ...result.data].map(row => [String(row.empresa_id) + ":" + row.id, row])).values()) }));
        const rows: Row[] = result.data;
        const hasMore = result.meta.pagina < result.meta.paginas;
        if (source === "lancamentos") return { options: rows.map(row => accountOption(row)), columns: accountColumns, hasMore };
        if (key === "bancos") return { options: rows.map(bankOption), columns: bankColumns, hasMore };
        if (key === "formas") return { options: rows.map(row => paymentOption(row)), columns: paymentColumns, hasMore };
        if (key === "planos") return { options: rows.map(row => planOption(row, ids.length > 1)), hasMore };
        const options: [string, string][] = rows.map(row => [String(descriptions ? String(row.descricao).trim() : row.id), String(row.nome || row.descricao || "Sem descrição")]);
        return { options, hasMore };
    }, []);
    const loadFormOptions: OptionLoader = useCallback((source, query, nextPage) => fetchOptions(source, query, nextPage, formCompanyId ? [formCompanyId] : [], formVersion.current), [fetchOptions, formCompanyId]);
    const loadFilterOptions: OptionLoader = useCallback(async (source, query, nextPage) => {
        const result = await fetchOptions(source, query, nextPage, scopeKey ? scopeKey.split(",") : [], formVersion.current);
        if ((source === "planos" || source.startsWith("planos:")) && nextPage === 1 && "sem plano de contas".includes(query.trim().toLowerCase())) {
            result.options.unshift(["sem", "Sem plano de contas"]);
        }
        return result;
    }, [fetchOptions, scopeKey]);
    const loadValeOptions = useCallback((source: string, query: string, nextPage: number, ids: string[]) =>
        fetchOptions(source, query, nextPage, ids, formVersion.current), [fetchOptions]);
    const loadQuickSettlementOptions = useCallback((row: Row): OptionLoader => (source, query, nextPage) =>
        fetchOptions(source, query, nextPage, [String(row.empresa_id)], formVersion.current), [fetchOptions]);
    const detailAccountId = selectedRow?.id, detailCompanyId = selectedRow?.empresa_id, detailType = selectedRow?.tipo;
    const loadAccountSettlements = useCallback(async (filters: { dataInicial: string; dataFinal: string; formaPagamento: string }, nextPage: number) => {
        if (!detailAccountId) return { data: EMPTY_ROWS, meta: { total: 0, pagina: 1, paginas: 1 } };
        const params = new URLSearchParams({ lancamento_id: String(detailAccountId), pagina: String(nextPage), tamanho: "50", ordem: "data_baixa", direcao: "desc" });
        if (filters.formaPagamento) params.set("forma_pagamento_id", filters.formaPagamento);
        if (!(filters.dataInicial && filters.dataFinal && filters.dataInicial > filters.dataFinal)) {
            if (filters.dataInicial) params.set("data_inicial", filters.dataInicial);
            if (filters.dataFinal) params.set("data_final", filters.dataFinal);
        }
        const key = detailType === "receber" ? "recebimentos" : "movimentacoes";
        const result = await api("/" + key + "?" + params, {}, String(detailCompanyId));
        return result as { data: Row[]; meta: ListMeta };
    }, [detailAccountId, detailCompanyId, detailType]);
    const notify = (message: string, type: Toast["type"] = "success") => {
        setToast({ message, type });
        window.setTimeout(() => setToast(null), 3200);
    };

    async function toggleFullscreen() {
        try {
            if (document.fullscreenElement) await document.exitFullscreen();
            else await document.documentElement.requestFullscreen();
        } catch {
            notify("Não foi possível alternar a tela cheia.", "error");
        }
    }

    async function onLogin(nextUser: User) {
        broadcastSessionChange();
        setUser(nextUser);
        setAuthChecked(true);
        if (nextUser.role === "admin") { setLoading(false); return; }
        setLoading(true);
        try {
            await loadCompanies(nextUser.id);
        } catch {
            setCompanies([]);
            activeCompanyId.current = null;
            setCompany(null);
        }
        setLoading(false);
    }
    function changeCompany(next: Company) {
        const ids = toggleCompany(selectedCompanyIds, next.id);
        if (ids === selectedCompanyIds) return;
        loadVersion.current++; formVersion.current++;
        if (page === "caixa") setPagination({ key: "", page: 1 });
        setSelectedCompanyIds(ids); setLookups({}); setLoading(true);
        const first = companies.find(item => ids.includes(item.id)) || null;
        activeCompanyId.current = first?.id || null;
        setCompany(first);
        setLoadedCompanyId(null); setNotificationsOpen(false);
        setModal(null); setSelectedRow(null); setSettlementOverlay(false);
        if (companyFilter && !ids.includes(companyFilter)) setCompanyFilter("");
        setLancamentoFilters(current => ({ ...current, formaPagamento: "", planos: [] }));
        setSettlementFilters(current => ({ ...current, formaPagamento: "" }));
        setCashFilters(current => ({ ...current, banco: "", formaPagamento: "" }));
        localStorage.setItem("fluxo-companies:" + user?.id, JSON.stringify(ids));
    }

    function changeCompanyFilter(id: string) {
        if (page === "caixa") setPagination({ key: "", page: 1 });
        setCompanyFilter(id);
        setLancamentoFilters(current => ({ ...current, formaPagamento: "", planos: [] }));
        setSettlementFilters(current => ({ ...current, formaPagamento: "" }));
    }

    async function openNotifiedAccount(row: Row) {
        setNotificationsOpen(false);
        const version = ++formVersion.current;
        try {
            const result = await api(`/lancamentos/${row.id}`, {}, String(row.empresa_id));
            if (version !== formVersion.current) return;
            navigate("lancamentos");
            setSelectedRow(result.data);
            setModal("edit");
        } catch (error) {
            if (version === formVersion.current) notify(error instanceof Error ? error.message : "Não foi possível localizar a conta.", "error");
        }
    }

    async function cloneAccount(row: Row) {
        const version = ++formVersion.current;
        try {
            const result = await api(`/lancamentos/${row.id}`, {}, String(row.empresa_id));
            if (version !== formVersion.current) return;
            const values = cloneAccountValues(result.data);
            if (values.banco_id) {
                try {
                    const bank = await api(`/bancos/${values.banco_id}`, {}, String(row.empresa_id));
                    values.banco_descricao = bank.data.descricao;
                } catch (error) {
                    if (!(error instanceof Error && "status" in error && error.status === 404)) throw error;
                    values.banco_id = null; values.banco_descricao = null;
                }
            }
            if (version !== formVersion.current) return;
            setModal("create", result.data.tipo);
            setFormCompany(String(result.data.empresa_id));
            setSelectedRow(values);
        } catch (error) {
            if (version === formVersion.current) notify(error instanceof Error ? error.message : "Não foi possível clonar a conta.", "error");
        }
    }

    async function confirmSettlementExtra(accountId: string, empresaId: string, value: number, previousValue = 0): Promise<Row | null> {
        const version = formVersion.current;
        const result = await api(`/lancamentos/${accountId}`, {}, empresaId);
        if (version !== formVersion.current) return null;
        const balanceCents = Math.round(remainingAmount(result.data, {}) * 100) + Math.round(previousValue * 100);
        const extraCents = Math.round(value * 100) - balanceCents;
        if (extraCents <= 0) return {};
        const formatted = (extraCents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
        if (!(await ask({ title: "Confirmar acréscimo", message: `O valor da baixa supera o saldo em ${formatted}. Deseja adicionar esse acréscimo somente a esta conta/parcela e registrar a baixa?`, confirmLabel: "Adicionar acréscimo e dar baixa", confirmIcon: "document" })) || version !== formVersion.current) return null;
        return { acrescimo_confirmado: extraCents / 100, saldo_confirmado: balanceCents / 100 };
    }

    const savingRecord = useRef(false);
    async function saveRecord(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!company || !resource || busy || savingRecord.current) return;
        savingRecord.current = true;
        setBusy(true);
        const form = new FormData(event.currentTarget);
        const keepAccount = modal === "create" && resource.key === "lancamentos" && form.get("manter_dados_conta") === "on";
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        const openSettlement = modal === "create" && resource.key === "lancamentos" && submitter instanceof HTMLButtonElement && submitter.value === "gravar-baixa";
        const version = formVersion.current;
        const payload: Row = {};
        if (resource.key === "lancamentos") {
            payload.desconto = Number(form.get("desconto") || 0);
            payload.acrescimo = Number(form.get("acrescimo") || 0);
        }
        for (const field of resource.fields) {
            const value = form.get(field.name);
            if (field.name === "ativo" && modal === "create") continue;
            if (field.type === "checkbox") payload[field.name] = value === "on";
            else if (["observacoes", "razao_social", "endereco", "responsavel_nome", "responsavel_cpf", "email", "num_doc", "agencia", "conta", "cpf", "contato"].includes(field.name)) payload[field.name] = String(value || "").trim() || null;
            else if (resource.key === "formas" && field.name === "descricao") payload.descricao = String(value || "").trim() || null;
            else if (field.name === "competencia" && typeof value === "string") payload[field.name] = competenceDate(value);
            else if ((field.name === "plano_conta_id" || field.name === "pessoa_id") && value === "" && modal === "edit") payload[field.name] = null;
            else if (typeof value === "string" && value !== "")
                payload[field.name] = field.type === "number" ? Number(value) : value;
        }
        try {
            const editing = modal === "edit" && selectedRow?.id;
            const parcelas = Number(payload.parcelas || 1);
            const modoValor = String(form.get("modo_valor") || "total");
            const customInstallments = !editing && resource.key === "lancamentos" && form.get("parcelas_personalizadas")
                ? JSON.parse(String(form.get("parcelas_personalizadas"))) as { valor: number; data_vencimento: string }[] : undefined;
            const detalharParcelamento = form.get("detalhar_parcelamento") === "on";
            const intervalos = String(form.get("intervalos") || "")
                .split(",")
                .map((item) => Number(item.trim()))
                .filter((item) => Number.isInteger(item) && item > 0);
            delete payload.parcelas;
            if (editing && resource.key === "lancamentos" && selectedRow.grupo_parcelamento_id &&
                Number(selectedRow.numero_parcela) > 0 && Number(selectedRow.numero_parcela) < Number(selectedRow.total_parcelas) &&
                typeof payload.valor === "number" && payload.valor !== Number(selectedRow.valor)) {
                const propagate = await ask({
                    title: "Alterar valor das parcelas futuras?",
                    message: `Deseja aplicar o valor de ${currency(payload.valor)} também às parcelas seguintes em aberto?`,
                    alternativeLabel: "Salvar só esta",
                    confirmLabel: "Alterar parcelas futuras",
                });
                if (propagate === null || version !== formVersion.current) return;
                if (propagate) payload.atualizar_parcelas_futuras = true;
            }
            let settlementEndpoint = "";
            if (resource.key === "baixas") {
                payload.banco_id = String(form.get("banco_id") || "");
                const account = (lookups.lancamentos || []).find(item => item.id === payload.lancamento_id);
                const origin = editing ? selectedRow.origem : account?.tipo === "receber" ? "recebimentos" : "movimentacoes";
                if (!editing && !account) throw new Error("Selecione a conta para registrar a baixa.");
                if (origin !== "recebimentos" && origin !== "movimentacoes") throw new Error("Tipo de baixa inválido.");
                settlementEndpoint = "/" + origin;
                if (payload.data_baixa) payload[origin === "recebimentos" ? "data_recebimento" : "data_movimentacao"] = payload.data_baixa;
                delete payload.data_baixa;
                if (editing) delete payload.lancamento_id;
                const confirmation = await confirmSettlementExtra(String(editing ? selectedRow.lancamento_id : payload.lancamento_id), formCompanyId,
                    settlementPrincipal({ ...(editing ? selectedRow : {}), valor: payload.valor ?? selectedRow?.valor }), editing ? settlementPrincipal(selectedRow) : 0);
                if (!confirmation) return;
                Object.assign(payload, confirmation);
            }
            const endpoint =
                !editing && resource.key === "lancamentos" && parcelas > 1
                    ? "/lancamentos/parcelado"
                    : `${settlementEndpoint || resource.endpoint}${editing ? `/${selectedRow.id}` : ""}`;
            const submissionEndpoint = resource.key === "lancamentos" ? resource.endpoint : endpoint;
            if (!editing && (resource.key === "lancamentos" || resource.key === "baixas")) payload.id = submissionId(submissionEndpoint, formCompanyId);
            const result = await api(
                endpoint,
                {
                    method: editing ? "PATCH" : "POST",
                    body: JSON.stringify({
                        ...payload,
                        ...(editing && resource.key === "lancamentos" && pendingSettlements.length ? { baixas_pendentes: pendingSettlements.map(row => ({
                            id: row.id, banco_id: row.banco_id, forma_pagamento_id: row.forma_pagamento_id, valor: row.valor, data: row.data, desconto: row.desconto, acrescimo: row.acrescimo,
                        })) } : {}),
                        ...(customInstallments ? { parcelas_personalizadas: customInstallments } : {}),
                        ...(!editing && resource.key === "lancamentos" && parcelas > 1
                            ? {
                                  parcelas,
                                  modo_valor: modoValor,
                                  ...(detalharParcelamento ? { intervalos } : {}),
                              }
                            : {}),
                    }),
                },
                formCompanyId,
            );
            if (version !== formVersion.current) return;
            submissionIds.current.delete(formCompanyId + submissionEndpoint);
            if (editing && resource.key === "formas") setLookups(previous => ({ ...previous, formas: (previous.formas || []).map(row =>
                row.id === selectedRow.id && row.empresa_id === formCompanyId ? { ...row, ...payload, banco_descricao: formLookups.bancos?.find(bank => bank.id === (payload.banco_id || row.banco_id))?.descricao || selectedRow.banco_descricao } : row) }));
            notify(
                editing
                    ? "Alterações salvas."
                    : parcelas > 1 && resource.key === "lancamentos"
                      ? `${parcelas} parcelas criadas.`
                      : `${resource.singular[0].toUpperCase()}${resource.singular.slice(1)} cadastrado${resource.key === "pessoas" ? "a" : ""}.`,
            );
            if (!keepAccount) { setModal(null); setSelectedRow(null); }
            else if (accountForm.current) initialAccountForm.current = accountFormSnapshot(accountForm.current, formCompanyId);
            if (openSettlement) {
                const settlementVersion = formVersion.current;
                try {
                    const createdId = parcelas > 1 ? result.ids[0] : result.id;
                    const saved = await api(`/lancamentos/${createdId}`, {}, formCompanyId);
                    if (settlementVersion !== formVersion.current) return;
                    if (keepAccount) { setCreatedSettlementAccount(saved.data); setSettlementOverlay(true); }
                    else { setSelectedRow(saved.data); setModal("settle"); }
                } catch (error) {
                    notify(`Conta gravada, mas não foi possível abrir a baixa. ${error instanceof Error ? error.message : "Tente pela listagem de Contas."}`, "error");
                }
            }
            await reloadCurrent();
        } catch (e) {
            notify(e instanceof Error ? e.message : "Não foi possível salvar.", "error");
        } finally {
            savingRecord.current = false;
            setBusy(false);
        }
    }


    async function saveDailyCash(values: DailyCashValues) {
        if (busy || !formCompanyId) return;
        const version = formVersion.current;
        setBusy(true);
        try {
            await api("/lancamentos/caixa-diario", { method: "POST", body: JSON.stringify({ ...values, id: submissionId("/lancamentos/caixa-diario", formCompanyId) }) }, formCompanyId);
            if (version !== formVersion.current) return;
            setModal(null); setSelectedRow(null);
            notify("Caixa Diário e baixas gravados.");
            await reloadCurrent();
        } catch (error) { notify(error instanceof Error ? error.message : "Não foi possível gravar o Caixa Diário.", "error"); }
        finally { setBusy(false); }
    }

    async function registerLaunchSettlement(account: Row, values: { banco_id?: string; forma_pagamento_id: string; valor: number; data: string; desconto: number; acrescimo: number }) {
        const endpoint = `/lancamentos/${account.id}/baixar`;
        const companyId = String(account.empresa_id);
        await api(endpoint, { method: "POST", body: JSON.stringify({ ...values, id: submissionId(endpoint, companyId) }) }, companyId);
        submissionIds.current.delete(companyId + endpoint);
        await reloadCurrent();
    }

    async function quickSettleLaunch(row: Row, paymentForm: string) {
        if (!company || busy || !paymentForm) return false;
        setBusy(true);
        try {
            await registerLaunchSettlement(row, { forma_pagamento_id: paymentForm, valor: remainingAmount(row, dashboardData),
                data: localDateInputValue(), desconto: 0, acrescimo: 0 });
            if (activeCompanyId.current === company.id) notify("Baixa registrada e status atualizado.");
            return true;
        } catch (error) {
            notify(error instanceof Error ? error.message : "Não foi possível registrar a baixa.", "error");
            return false;
        } finally { setBusy(false); }
    }

    async function settleLaunch(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const settlementAccount = createdSettlementAccount || selectedRow;
        if (!company || !settlementAccount || busy) return;
        const values = Object.fromEntries(new FormData(event.currentTarget));
        if (modal === "edit" && resource?.key === "lancamentos") {
            const amount = Number(values.valor), discount = Number(values.desconto || 0), surcharge = Number(values.acrescimo || 0);
            const principal = settlementPrincipal({ valor: amount, desconto: discount, acrescimo: surcharge });
            if (!Number.isFinite(amount) || amount <= 0 || principal <= 0 || principal > remainingAmount(editAccount!, dashboardData) + 0.005) {
                notify("Confira o valor e o saldo disponível para a baixa.", "error"); return;
            }
            setPendingSettlements(rows => [...rows, { id: crypto.randomUUID(), pendente: true, banco_id: String(values.banco_id), forma_pagamento_id: String(values.forma_pagamento_id),
                forma_pagamento_descricao: paymentLabel(formLookups.formas?.find(row => row.id === values.forma_pagamento_id)),
                valor: amount, desconto: discount, acrescimo: surcharge, data: String(values.data), data_recebimento: String(values.data) }]);
            setSettlementOverlay(false);
            return;
        }
        setBusy(true);
        try {
            await registerLaunchSettlement(settlementAccount, {
                banco_id: String(values.banco_id), forma_pagamento_id: String(values.forma_pagamento_id), valor: Number(values.valor), data: String(values.data),
                desconto: Number(values.desconto || 0), acrescimo: Number(values.acrescimo || 0),
            });
            if (activeCompanyId.current !== company.id) return;
            if (settlementOverlay) { setSettlementOverlay(false); setCreatedSettlementAccount(null); }
            else { setModal(null); setSelectedRow(null); }
            notify("Baixa registrada e status atualizado.");
        } catch (e) {
            notify(e instanceof Error ? e.message : "Não foi possível registrar a baixa.", "error");
        } finally {
            setBusy(false);
        }
    }

    async function removeSettlement(row: Row) {
        if (row.pendente) { setPendingSettlements(rows => rows.filter(item => item.id !== row.id)); return; }
        if (!company || !selectedRow || busy || !(await ask({ title: "Excluir baixa", message: "Remover esta baixa? O saldo da conta será atualizado.", confirmLabel: "Excluir baixa", confirmIcon: "trash", danger: true }))) return;
        if (activeCompanyId.current !== company.id) return;
        const key = selectedRow.tipo === "receber" ? "recebimentos" : "movimentacoes";
        setBusy(true);
        try {
            await api(`/${key}/${row.id}`, { method: "DELETE" }, String(selectedRow.empresa_id));
            if (activeCompanyId.current !== company.id) return;

            await reloadCurrent();
            notify("Baixa removida e saldo atualizado.");
        } catch (e) {
            notify(e instanceof Error ? e.message : "Não foi possível remover a baixa.", "error");
        } finally { setBusy(false); }
    }

    async function reloadCurrent() {
        setDetailsRevision(value => value + 1);
        const version = formVersion.current;
        await Promise.all([fetchResources(), ["lancamentos", "baixas", "caixa"].includes(page) ? fetchAlerts() : Promise.resolve(),
            selectedRow && page === "lancamentos" && (modal === "details" || modal === "edit" || settlementOverlay)
                ? api("/lancamentos/" + selectedRow.id, {}, String(selectedRow.empresa_id)).then(result => { if (version === formVersion.current) setSelectedRow(result.data); })
                : Promise.resolve()]);
    }

    async function createPerson(values: Row): Promise<Row> {
        if (!company) throw new Error("Selecione uma empresa.");
        const version = formVersion.current;
        const result = await api("/pessoas", { method: "POST", body: JSON.stringify(values) }, formCompanyId);
        if (version !== formVersion.current) throw new Error("A empresa selecionada foi alterada.");
        const row = { ...values, id: result.id, empresa_id: formCompanyId, empresa_identificador: companies.find(item => item.id === formCompanyId)?.identificador ?? null };
        setLookups(current => ({ ...current, pessoas: [...(current.pessoas || []), row] }));
        return row;
    }

    async function removeRow(row: Row) {
        if (!company || !resource || !(await ask({ title: "Excluir registro", message: `Excluir este registro de ${resource.singular}?`, confirmLabel: "Excluir registro", confirmIcon: "trash", danger: true })))
            return;
        if (activeCompanyId.current !== company.id) return;
        try {
            await api(`${resource.key === "baixas" ? "/" + row.origem : resource.endpoint}/${row.id}`, { method: "DELETE" }, String(row.empresa_id));
            notify("Registro excluído.");
            await reloadCurrent();
        } catch (e) {
            notify(e instanceof Error ? e.message : "Não foi possível excluir.", "error");
        }
    }

    async function updateCompany(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!settingsCompany || busy) return;
        setBusy(true);
        const values = Object.fromEntries(new FormData(event.currentTarget));
        const target = settingsCompany;
        const reconciliationStart = values.data_inicio_conciliacao || null;
        try {
            await api(`/empresas/${target.id}`, {
                method: "PATCH",
                body: JSON.stringify({ nome: values.nome, caixa_data_inicio: values.caixa_data_inicio || null,
                    ...(reconciliationStart !== (target.data_inicio_conciliacao ?? null) ? { data_inicio_conciliacao: reconciliationStart } : {}),
                    contas_modo_valor: values.contas_modo_valor, vencimento_dias_urgente: Number(values.vencimento_dias_urgente),
                    vencimento_dias_atencao: Number(values.vencimento_dias_atencao), avisar_contas_vencidas: values.avisar_contas_vencidas === "on",
                    ...(user?.role === "admin" ? { cnpj: values.cnpj || null } : {}) }),
            }, target.id);
            const result = await api("/empresas");
            const updated: Company[] = result.data || [];
            setCompanies(updated);
            setCompany(current => updated.find(item => item.id === current?.id) || current);
            if (page === "caixa" && (values.caixa_data_inicio || null) !== (target.caixa_data_inicio || null)) await fetchResources();
            if ((values.avisar_contas_vencidas === "on") !== (target.avisar_contas_vencidas !== false)) await fetchAlerts();
            setModal(null);
            notify("Dados da empresa atualizados.");
        } catch (e) {
            notify(e instanceof Error ? e.message : "Não foi possível atualizar a empresa.", "error");
        } finally {
            setBusy(false);
        }
    }
    if (!authChecked)
        return (
            <div className="full-loader" role="status" aria-label="Carregando">
                <span className="spinner spinner-large" />
                <span>Verificando acesso...</span>
            </div>
        );
    if (!user) return <AuthScreen onLogin={onLogin} />;
    if (user.role === "admin") return <Suspense fallback={<div className="full-loader" role="status" aria-label="Carregando"><span className="spinner spinner-large" /></div>}><AdminPage user={user} request={api} onLogout={logout} /></Suspense>;
    if (loading && !companies.length)
        return (
            <div className="full-loader" role="status" aria-label="Carregando">
                <span className="spinner spinner-large" />
                <span>Preparando seu espaço...</span>
            </div>
        );
    if (!company)
        return (
            <main className="onboarding">
                <div className="onboarding-logo"><span className="brand-mark"><Icon name="fluxo" size={32} /></span><b>Fluxo<span className="brand-dot">.</span></b></div>
                <div className="onboarding-card"><div className="onboarding-icon"><Icon name="bank" size={26} /></div><span className="eyebrow muted">ACESSO PENDENTE</span><h1>Você ainda não possui<br />uma empresa vinculada.</h1><p>Peça a um administrador para vincular seu usuário a uma empresa.</p><button className="text-button" onClick={logout}>Sair da conta</button></div>
            </main>
        );
    const companyFilterControl = <CompanySelect companies={selectedCompanies} visible={companies.length > 0} value={companyFilter} onChange={changeCompanyFilter} />;
    const currentAccount = createdSettlementAccount || selectedRow && currentRows.find(row => row.id === selectedRow.id && row.empresa_id === selectedRow.empresa_id) || selectedRow;
    const editBalance = currentAccount ? Math.max(0, Math.round(((editedAmounts ? netAmount(editedAmounts) : netAmount(currentAccount)) -
        (netAmount(currentAccount) - remainingAmount(currentAccount, dashboardData)) - pendingSettlements.reduce((sum, row) => sum + settlementPrincipal(row), 0)) * 100) / 100) : 0;
    const editAccount = currentAccount ? { ...currentAccount, saldo: editBalance,
        status: currentAccount.status === "cancelado" ? "cancelado" : editBalance <= 0 ? "pago" : "pendente" } : null;
    async function requestCloseModal() {
        if (busy || closingModal.current || settlementOverlay) return;
        if (modal === "cash-import" && cashImport.current?.closeManual()) return;
        const changed = resource?.key === "lancamentos" && (modal === "create" || modal === "edit") &&
            (pendingSettlements.length > 0 || (accountForm.current && initialAccountForm.current !== null && accountFormSnapshot(accountForm.current, formCompanyId) !== initialAccountForm.current));
        const version = formVersion.current;
        closingModal.current = true;
        try {
            if (changed && !(await ask({ title: "Descartar alterações?", message: "Existem alterações pendentes. Deseja descartá-las e fechar? As baixas pendentes também serão descartadas.", confirmLabel: "Descartar e fechar", confirmIcon: "close", danger: true }))) return;
            if (version === formVersion.current) { setModal(null); setSelectedRow(null); }
        } finally { closingModal.current = false; }
    }
    const nav = [
        { key: "dashboard", title: "Visão geral", icon: "grid", section: "INÍCIO" },
        { key: "lancamentos", title: "Contas", icon: "arrows", section: "FINANCEIRO" },
        { key: "pessoas", title: "Pessoas", icon: "users", section: "CADASTROS" },
        { key: "funcionarios", title: "Funcionários", icon: "badge", section: "CADASTROS" },
        { key: "caixa", title: "Gestão de caixa", icon: "wallet", section: "FINANCEIRO" },
        { key: "conciliacao", title: "Conciliação Financeira", icon: "check", section: "FINANCEIRO" },
        { key: "formas", title: "Formas de pagamento", icon: "card", section: "CADASTROS" },
        { key: "bancos", title: "Bancos", icon: "bank", section: "CADASTROS" },
        { key: "planos", title: "Planos de contas", icon: "list", section: "CADASTROS" },
        { key: "tiposCaixa", title: "Tipos de caixa diário", icon: "calendar", section: "CADASTROS" },
        { key: "baixas", title: "Baixas", icon: baixasResource.icon, section: "FINANCEIRO" },
        { key: "vales", title: "Vales", icon: "ticket", section: "FINANCEIRO" },
    ];
    const grouped = ["INÍCIO", "FINANCEIRO", "CADASTROS"];
    const visibleRows = summary?.scope === dashboardScopeKey ? summary.rows : EMPTY_ROWS;
    const cashIn = summary?.scope === dashboardScopeKey ? Number(summary.receber) : 0;
    const cashOut = summary?.scope === dashboardScopeKey ? Number(summary.pagar) : 0;
    const flowRows = summary?.scope === dashboardScopeKey ? summary.flowRows : EMPTY_ROWS;
    const totalPaid = summary?.scope === dashboardScopeKey ? Number(summary.totalPaid) : 0;
    const scopeCompanies = selectedCompanies.filter(item => scopeIds.includes(item.id));
    const reportAction = page === "lancamentos" || page === "baixas" || page === "caixa"
        ? <ReportButton key={filterKey} kind={page} path={pageQuery} companies={scopeCompanies} initial={cashInitial} disabled={invalidSettlementPeriod} request={api} />
        : undefined;

    function displayValue(key: string, value: Row[string]) {
        if (key === "competencia") return competenceLabel(value) || "—";
        if (key === "ativo" && page === "funcionarios") return value ? "Ativo" : "Inativo";
        if (value === null || value === undefined || value === "") return "—";
        if (key.endsWith("_id")) {
            const source =
                key === "plano_conta_id"
                    ? "planos"
                    : key === "pessoa_id"
                    ? "pessoas"
                    : key === "banco_id"
                      ? "bancos"
                      : key === "lancamento_id"
                        ? "lancamentos"
                        : "formas";
            const record = [...(formLookups[source] || []), ...(lookups[source] || [])].find((item) => item.id === value);
            if (source === "formas") return paymentLabel(record);
            return String(record?.nome || record?.descricao || "—");
        }
        if (key === "valor" || key === "saldo") return currency(Number(value));
        if (key.startsWith("data_")) return date(value);
        if (typeof value === "boolean") return value ? "Sim" : "Não";
        if (key === "tipo" && page === "formas") return paymentLabel({ tipo: value });
        if (key === "tipo")
            return (
                (
                    {
                        receber: "A receber",
                        pagar: "A pagar",
                        bancaria: "Bancária",
                        caixa: "Caixa",
                        dinheiro: "Dinheiro",
                        pix: "Pix",
                        debito: "Débito",
                        credito: "Crédito",
                        transferencia: "Transferência",
                        outro: "Outro",
                    } as Record<string, string>
                )[String(value)] || String(value)
            );
        return String(value);
    }

    const accountPersonName = currentAccount?.pessoa_nome || displayValue("pessoa_id", currentAccount?.pessoa_id);

    return (
        <>
            <div className="app-shell">
                <aside inert={Boolean(modal)} id="main-navigation" className={`sidebar ${mobileNav ? "sidebar-open" : ""} ${companyMenu ? "company-menu-open" : ""}`}>
                    <div className="sidebar-brand">
                        <span className="brand-mark">
                            <Icon name="fluxo" size={32} />
                        </span>
                        <span>
                            Fluxo<span className="brand-dot">.</span>
                        </span>
                        <button className="mobile-close" aria-label="Fechar menu" onClick={() => setMobileNav(false)}>
                            <Icon name="close" />
                        </button>
                    </div>
                    <button className="company-switch" aria-expanded={companyMenu} aria-label={"Selecionar empresa: " + company.nome} onClick={() => setCompanyMenu(!companyMenu)}>
                        <span className="company-avatar">{company.nome.slice(0, 1).toUpperCase()}</span>
                        <span className="company-info">
                            <b>{selectedCompanies.length > 1 ? `${selectedCompanies.length} empresas` : company.nome}</b>
                            <small>{company.perfil === "admin" ? "Plano essencial" : "Empresa"}</small>
                        </span>
                        <Icon name="chevron" size={16} />
                    </button>
                    {companyMenu && (
                        <div className="company-dropdown">
                            <p className="company-selection-hint">Marque as empresas que deseja visualizar. Mantenha ao menos uma selecionada.</p>
                            {companies.map(item => <label key={item.id} className="company-option">
                                <input type="checkbox" checked={selectedCompanyIds.includes(item.id)}
                                    disabled={selectedCompanyIds.length === 1 && selectedCompanyIds.includes(item.id)}
                                    onChange={() => changeCompany(item)} />
                                <span>{item.nome}{item.licenca_status === "vencida" && <small> · Licença vencida</small>}</span>
                            </label>)}
                           <button className="add-company" onClick={() => { setModal("company-edit"); setCompanyMenu(false); setMobileNav(false); }}><Icon name="edit" size={16} /> Configurações da empresa</button>
                        </div>
                    )}
                    <nav className="nav-scroll">
                        {grouped.map((section) => (
                            <div className="nav-group" key={section}>
                                <span className="nav-label">{section}</span>
                                {nav
                                    .filter((item) => item.section === section)
                                    .map((item) => (
                                        <button
                                            key={item.key}
                                            aria-label={item.title} title={item.title}
                                            aria-current={page === item.key ? "page" : undefined}
                                            className={`nav-item ${page === item.key ? "active" : ""}`}
                                            onMouseEnter={() => preloadPage(item.key)}
                                            onFocus={() => preloadPage(item.key)}
                                            onClick={() => {
                                                navigate(item.key);
                                                setSearch("");
                                                setMobileNav(false);
                                            }}
                                        >
                                            <Icon name={item.icon} />
                                            <span>{item.title}</span>
                                            {item.key === "lancamentos" && overdue > 0 && (
                                                <i className="nav-count">{overdue}</i>
                                            )}
                                        </button>
                                    ))}
                            </div>
                        ))}
                    </nav>
                    <div className="sidebar-bottom">
                        {/*Em desenvolvimento, por isso hidden*/}
                        <div className="help-card">
                            <span className="help-graphic">✳</span>
                            <b>Precisa de uma mão?</b>
                            <small>Veja como organizar suas finanças.</small>
                            <button onClick={() => notify("Central de ajuda em breve.")}>
                                Acessar ajuda <span>↗</span>
                            </button>
                        </div>

                        <div className="profile-button">
                            <span className="user-avatar">
                                {(user.nome || user.email).slice(0, 1).toUpperCase()}
                            </span>
                            <span className="profile-info">
                                <b>{user.nome || user.email.split("@")[0]}</b>
                                <small>{user.email}</small>
                            </span>
                            <button className="logout-button" title="Sair" onClick={logout}>
                                <Icon name="logout" size={17} />
                            </button>
                        </div>
                    </div>
                </aside>
                {mobileNav && (
                    <button
                        className="nav-scrim"
                        onClick={() => setMobileNav(false)}
                        aria-label="Fechar navegação"
                    />
                )}
                <main className={`main-area ${["pessoas", "funcionarios", "planos", "bancos", "formas", "tiposCaixa"].includes(page) ? "bounded-list-area" : ""}`} inert={Boolean(modal)}>
                    <header className="topbar">
                        <div className="topbar-left">
                            <button
                                className="mobile-menu"
                                aria-label="Abrir navegação"
                                aria-expanded={mobileNav} aria-controls="main-navigation"
                                onClick={() => setMobileNav(true)}
                            >
                                <Icon name="menu" />
                            </button>
                            <div className="breadcrumbs">
                                <span>Fluxo</span>
                                <span className="crumb-sep">/</span>
                                <b>{nav.find(item => item.key === page)?.title || "Visão geral"}</b>
                            </div>
                        </div>
                        <div className="topbar-actions">
                            {page !== 'conciliacao' && companyFilterControl}
                            <div className="zoom-controls" role="group" aria-label="Zoom da interface">
                                <button type="button" aria-label="Diminuir zoom" title="Diminuir zoom" disabled={zoom <= 80} onClick={() => setZoom(value => Math.max(80, value - 10))}>−</button>
                                <output aria-live="polite">{zoom}%</output>
                                <button type="button" aria-label="Aumentar zoom" title="Aumentar zoom" disabled={zoom >= 120} onClick={() => setZoom(value => Math.min(120, value + 10))}>+</button>
                            </div>
                            {fullscreenAvailable && (
                                <button type="button" className="icon-button fullscreen-toggle" aria-label={fullscreenLabel}
                                    title={fullscreenLabel} onClick={() => void toggleFullscreen()}>
                                    <Icon name={isFullscreen ? "minimize" : "maximize"} />
                                </button>
                            )}
                            <span className="today-label">
                                <Icon name="calendar" size={16} />
                                {date(localDateInputValue())}
                            </span>
                            <div className="notification-anchor">
                                <button
                                    className="icon-button notification"
                                    title="Notificações"
                                    aria-expanded={notificationsOpen}
                                    onClick={() => setNotificationsOpen(!notificationsOpen)}
                                >
                                    <Icon name="bell" />
                                    {overdue > 0 && <i />}
                                </button>
                                {notificationsOpen && (
                                    <section className="notification-popover">
                                        <div className="notification-title">
                                            <b>Notificações</b>
                                            <button
                                                aria-label="Fechar notificações"
                                                onClick={() => setNotificationsOpen(false)}
                                            >
                                                <Icon name="close" size={16} />
                                            </button>
                                        </div>
                                        {overdueRows.length ? (
                                            <>
                                                <p className="notification-caption">
                                                    Contas vencidas que precisam de atenção
                                                </p>
                                                {overdueRows.slice(0, 5).map((item) => (
                                                    <button
                                                        className="notification-item"
                                                        key={String(item.empresa_id) + ":" + String(item.id)}
                                                        onClick={() => void openNotifiedAccount(item)}
                                                    >
                                                        <span
                                                            className={`notification-symbol ${item.tipo === "receber" ? "income-symbol" : "expense-symbol"}`}
                                                        >
                                                            <Icon
                                                                name={
                                                                    item.tipo === "receber"
                                                                        ? "arrowDown"
                                                                        : "arrowUp"
                                                                }
                                                                size={15}
                                                            />
                                                        </span>
                                                        <span>
                                                            <b>{String(item.descricao)}</b>
                                                            <small>
                                                                {item.tipo === "receber"
                                                                    ? "A receber"
                                                                    : "A pagar"}{" "}
                                                                · venceu em {date(item.data_vencimento)}
                                                            </small>
                                                        </span>
                                                        <span className="notification-value">
                                                            {currency(remainingAmount(item, dashboardData))}
                                                        </span>
                                                    </button>
                                                ))}
                                            </>
                                        ) : (
                                            <div className="notification-empty">
                                                <span>
                                                    <Icon name="check" />
                                                </span>
                                                <b>Tudo em dia</b>
                                                <small>Você não tem contas vencidas.</small>
                                            </div>
                                        )}
                                    </section>
                                )}
                            </div>
                            <span className="topbar-divider" />
                            <span className="topbar-user">
                                {(user.nome || user.email).slice(0, 1).toUpperCase()}
                            </span>
                        </div>
                    </header>
                    <div className={`page-content page-${page}`}>
                        {selectedCompanies.some(item => item.licenca_status === "vencida") && !selectedCompanies.every(item => item.licenca_status === "vencida") && <div className="inline-error" role="status">Dados indisponíveis por licença vencida: {selectedCompanies.filter(item => item.licenca_status === "vencida").map(item => item.nome).join(", ")}.</div>}
                        {loadError && <div className="inline-error" role="alert">{loadError} <button type="button" className="text-button" onClick={() => void reloadCurrent()}>Tentar novamente</button></div>}
                        <Suspense fallback={<section className="panel page-loading" role="status"><span className="spinner" /><span>Carregando página...</span></section>}>
                        {selectedCompanies.every(item => item.licenca_status === "vencida") ? (
                            <section className="panel license-expired"><span className="eyebrow muted">LICENÇA VENCIDA</span><h2>Esta empresa está com a licença expirada.</h2><p>Solicite a renovação a um administrador para voltar a utilizar os recursos financeiros.</p></section>
                        ) : page === "dashboard" ? (
                            <DashboardPage
                                year={dashboardYear}
                                onYearChange={setDashboardYear}
                                user={user}
                                rows={visibleRows}
                                flowRows={flowRows}
                                cashIn={cashIn}
                                cashOut={cashOut}
                                totalPaid={totalPaid}
                                overdue={overdue}
                                formatValue={displayValue}
                                navigationIcons={Object.fromEntries(nav.map(({ key, icon }) => [key, icon]))}
                                onNavigate={navigate}
                                onCreate={(key, tipo) => {
                                    navigate(key);
                                    setModal("create", tipo);
                                }}
                            />
                        ) : page === "conciliacao" ? (
                            <ReconciliationPage key={selectedCompanyIds.join(',')} companies={companies} selectedCompanyIds={selectedCompanyIds}/>
                        ) : page === "vales" ? (
                            <ValesPage key={scopeKey} companies={scopeCompanies} employees={dashboardData.funcionarios || EMPTY_ROWS} request={api} loadOptions={loadValeOptions} onEmployees={() => navigate("funcionarios")} />
                        ) : page === "caixa" ? (
                            <CashPage
                                key={selectedCompanyIds.join(",") + ":" + companyFilter}
                                rows={cashRows as never}
                                filters={cashFilters} onFiltersChange={values => { setCashFilters(values); setPagination({ key: "", page: 1 }); }} loadOptions={loadFilterOptions} lookups={dashboardData}
                                initial={cashInitial}
                                previous={Number(listMeta.saldo_anterior || 0)} sort={sort}
                                onSort={key => setSorting({ page, key, direction: key === "data_baixa" ? "asc" : sort.key === key && sort.direction === "asc" ? "desc" : "asc" })}
                                meta={listMeta}
                                balance={cashInitial + (listResult?.key === filterKey ? listResult.balance : 0)}
                                onPageChange={next => setPagination({ key: filterKey, page: next })}
                                onInitialChange={setCashInitial}
                                onRefresh={reloadCurrent}
                                reportAction={reportAction}
                            />
                        ) : resource ? (
                            <ResourcePage
                                key={(resource.key === "lancamentos" ? selectedCompanyIds.join(",") : company.id) + resource.key}
                                resource={resource}
                                reportAction={reportAction}
                                companies={companies}
                                meta={listMeta}
                                sort={sort}
                                onSort={key => setSorting({ page, key, direction: sort.key === key && sort.direction === "asc" ? "desc" : "asc" })}
                                onPageChange={next => setPagination({ key: filterKey, page: next })}
                                loadOptions={loadFilterOptions}
                                onDailyCash={() => setModal("daily-cash")}
                                onImportDailyCash={["admin", "contador", "comum"].includes(user.role) ? () => setModal("cash-import") : undefined}
                                loadQuickSettlementOptions={loadQuickSettlementOptions}
                                onQuickSettle={quickSettleLaunch}
                                busy={busy}
                                visibleRows={filteredRows}
                                loading={Boolean(scopeKey) && (loading || (!loadError && listResult?.key !== filterKey))}
                                search={search}
                                formatValue={displayValue}
                                onSearch={setSearch}
                                dateFilters={dateFilters}
                                onDateFiltersChange={page === "baixas" ? setSettlementFilters : undefined}
                                personFilters={page === "pessoas" ? personFilters : undefined}
                                onPersonFiltersChange={page === "pessoas" ? setPersonFilters : undefined}
                                paymentForms={dashboardData.formas || []}
                                plans={dashboardData.planos || []}
                                planScope={scopeKey}
                                onCreate={tipo => {
                                    setSelectedRow(null);
                                    setModal("create", tipo);
                                }}
                                onEdit={(row) => {
                                    setSelectedRow(row);
                                    setModal("edit");
                                }}
                                onDelete={removeRow}
                                onClone={cloneAccount}
                                lancamentoFilters={page === "lancamentos" ? lancamentoFilters : undefined}
                                onLancamentoFiltersChange={
                                    page === "lancamentos" ? setLancamentoFilters : undefined
                                }
                                onShowSettlements={(row) => { setSelectedRow(row); setModal("details"); }}
                                hasSettlements={row => Number(row.quantidade_baixas || 0) > 0}
                                onSettle={(row) => {
                                    setSelectedRow(row);
                                    setModal("settle");
                                }}
                            />
                        ) : null}
                        </Suspense>
                    </div>
                </main>

                {modal && (
                    <div
                        className="modal-backdrop"
                        inert={settlementOverlay}
                        onMouseDown={(event) => {
                            if (event.target === event.currentTarget) void requestCloseModal();
                        }}
                        onKeyDown={event => { if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector("dialog[open]")) { event.preventDefault(); void requestCloseModal(); } }}
                    >
                        <section className={`modal-card ${modal === "daily-cash" ? "account-new-modal daily-cash-modal" : modal === "cash-import" ? "cash-import-modal" : ""} ${modal === "settle" ? "settlement-modal" : ""} ${modal === "details" ? "account-modal" : ""} ${(modal === "create" || modal === "edit") && resource?.key === "lancamentos" ? modal === "edit" ? `account-new-modal account-edit-modal account-edit-${currentAccount?.tipo}` : "account-new-modal" : ""}`} role="dialog" aria-modal="true" aria-label={modal === "cash-import" ? "Importar caixa diário" : modal === "daily-cash" ? "Caixa Diário" : modal === "details" ? "Detalhes das baixas" : "Cadastro"}>
                            <div className="modal-head">
                                <div>
                                    <h2><IconLabel name={modalIcon} size={20}>
                                        {modal === "cash-import" ? "Importar caixa diário" : modal === "daily-cash" ? "Caixa Diário" : modal === "company"
                                            ? "Cadastre sua empresa"
                                            : modal === "company-edit"
                                              ? "Configurações da empresa"
                                              : modal === "details"
                                              ? "Detalhes das baixas"
                                              : modal === "settle"
                                              ? selectedRow?.tipo === "receber"
                                                  ? "Registrar recebimento"
                                                  : "Registrar pagamento"
                                              : modal === "edit"
                                                ? `Editar ${resource?.singular}${resource?.key === "lancamentos" && currentAccount?.numero ? " nº " + currentAccount.numero : ""}`
                                                : resource?.key === "lancamentos" ? `Nova Conta${createAccountType === "receber" ? " a Receber" : createAccountType === "pagar" ? " a Pagar" : ""}`
                                                : `${["baixas", "pessoas", "formas"].includes(resource?.key || "") ? "Nova" : "Novo"} ${resource?.singular}`}
                                    </IconLabel></h2>
                                </div>
                                {(modal === "daily-cash" || modal === "create" && resource?.key === "lancamentos") && <CompanySelect companies={selectedCompanies} visible={companies.length > 1}
                                    value={formCompanyId} onChange={changeFormCompany} disabled={busy} form />}
                                <button className="icon-button" aria-label="Fechar cadastro" onClick={() => void requestCloseModal()}>
                                    <Icon name="close" />
                                </button>
                            </div>
                            <Suspense fallback={<div className="table-loading" role="status"><span className="spinner" /> Carregando...</div>}>
                            {modal === "cash-import" ? <DailyCashImport ref={cashImport} companies={companies} companyId={company.id} request={api} busy={busy} onBusy={setBusy} onChanged={reloadCurrent} /> : modal === "daily-cash" ? <div className="daily-cash-content"><DailyCashForm key={formCompanyId} lookups={formLookups} loadOptions={loadFormOptions} busy={busy} onSave={saveDailyCash} onCancel={() => void requestCloseModal()} /></div> : modal === "details" && currentAccount ? (
                                <div className="record-form">
                                    <p><b>{accountPersonName !== "—" && <>{accountPersonName} · </>}{String(currentAccount.descricao)}</b></p>
                                    <AccountSettlements reloadKey={detailsRevision} loadOptions={loadFormOptions} loadSettlements={loadAccountSettlements} account={currentAccount} data={dashboardData} busy={busy} formatValue={displayValue}
                                        onRemove={removeSettlement} onSettle={() => setSettlementOverlay(true)} />
                                </div>
                            ) : modal === "company-edit" && settingsCompany ? (
                                <form key={settingsCompany.id} onSubmit={updateCompany} className="record-form company-settings-form">
                                    <CompanySelect companies={selectedCompanies} visible={companies.length > 1} value={settingsCompany.id}
                                        onChange={id => { formVersion.current++; setFormCompany(id); }} disabled={busy} form />
                                    <label className="form-field full-field">
                                        Nome da empresa
                                        <input
                                            name="nome"
                                            placeholder="Ex.: Aurora Studio"
                                            minLength={2}
                                            maxLength={200}
                                            required
                                            defaultValue={settingsCompany.nome}
                                            autoFocus
                                        />
                                    </label>{user?.role === "admin" && <label className="form-field full-field"><IconLabel name="document">CPF/CNPJ</IconLabel> <span className="optional-label">Opcional</span><input name="cnpj" inputMode="numeric" maxLength={14} placeholder="Somente números" pattern="[0-9]{11}([0-9]{3})?" defaultValue={settingsCompany.cnpj || ""} /></label>}
                                    <label className="form-field full-field">
                                        <IconLabel name="calendar">Início da contabilização do caixa</IconLabel> <span className="optional-label">Opcional</span>
                                        <DateInput name="caixa_data_inicio" defaultValue={settingsCompany.caixa_data_inicio || ""} />
                                        <small>O caixa considera somente baixas nesta data ou posteriores. Em branco, considera todo o histórico.</small>
                                    </label>
                                    <label className="form-field full-field">
                                        <IconLabel name="calendar">Data inicial da conciliação</IconLabel> <span className="optional-label">Opcional</span>
                                        <DateInput name="data_inicio_conciliacao" defaultValue={settingsCompany.data_inicio_conciliacao || ""} />
                                        <small>Limita os Registros do Financeiro e suas sugestões na conciliação bancária. O extrato pode ser de qualquer ano. Em branco, o período da conciliação define quais registros aparecem.</small>
                                    </label>
                                    <label className="form-field full-field"><IconLabel name="wallet">Valor inicial no cadastro de contas</IconLabel>
                                        <select name="contas_modo_valor" defaultValue={settingsCompany.contas_modo_valor || "total"}>
                                            <option value="total">Valor total da operação</option><option value="parcela">Valor de cada parcela</option>
                                        </select>
                                        <small>Preferência para novas contas. Pode ser alterada em cada cadastro.</small>
                                    </label>
                                    <fieldset className="company-due-settings"><legend>Destaques de vencimento</legend>
                                        <p>Somente contas em aberto. Vencidas e vencendo hoje sempre recebem o destaque forte.</p>
                                        <div className="form-grid">
                                            <label className="form-field">Forte: até (dias)
                                                <input type="number" name="vencimento_dias_urgente" required min="0" max="364" step="1" defaultValue={settingsCompany.vencimento_dias_urgente ?? 1}
                                                    onChange={event => { const next = event.currentTarget.form?.elements.namedItem("vencimento_dias_atencao") as HTMLInputElement | null; if (next) next.min = String(Number(event.target.value) + 1); }} />
                                            </label>
                                            <label className="form-field">Intermediário: até (dias)
                                                <input type="number" name="vencimento_dias_atencao" required min={(settingsCompany.vencimento_dias_urgente ?? 1) + 1} max="365" step="1" defaultValue={settingsCompany.vencimento_dias_atencao ?? 7} />
                                            </label>
                                        </div>
                                        <small>O segundo limite deve ser maior que o primeiro. Após ele, a conta mantém a cor normal.</small>
                                    </fieldset>
                                    <label className="detail-toggle company-overdue-setting"><input type="checkbox" name="avisar_contas_vencidas" defaultChecked={settingsCompany.avisar_contas_vencidas !== false} /> Abrir o aviso de contas vencidas uma vez ao dia</label>
                                    <div className="modal-actions">
                                        <button
                                            type="button"
                                            className="button button-quiet"
                                            onClick={() => void requestCloseModal()}
                                        >
                                            <Icon name="close" size={16} /> Cancelar
                                        </button>
                                        <button className="button button-primary" disabled={busy}>
                                            {busy ? <span className="spinner" /> : <Icon name="save" size={16} />} Salvar alterações
                                        </button>
                                    </div>
                                </form>
                            ) : modal === "settle" && currentAccount ? (
                                <SettlementForm banks={formLookups.bancos || []} loadOptions={loadFormOptions} account={currentAccount} paymentForms={formLookups.formas || []} remaining={remainingAmount(currentAccount, dashboardData)}
                                    busy={busy} formatValue={displayValue} onSubmit={settleLaunch} onCancel={() => void requestCloseModal()} />
                            ) : (
                                <div className={modal === "edit" && resource?.key === "lancamentos" ? "account-edit-layout" : undefined}>
                                <form onSubmit={saveRecord} className="record-form">
                            {modal === "create" && resource?.key === "lancamentos" && selectedRow && <p className="field-hint clone-notice">
                                Cópia independente, sem baixas. {selectedRow.pessoa_ativa === false && "A pessoa da conta original está inativa e não foi copiada. "}Revise os dados e o vencimento antes de gravar.
                            </p>}
                                    {modal === "create" && resource?.key !== "lancamentos" && <CompanySelect companies={selectedCompanies} visible={companies.length > 1}
                                        value={formCompanyId} onChange={changeFormCompany} disabled={busy} form />}
                                    {resource && (
                                        <RecordFormFields
                                            key={String(selectedRow?.id || resource.key) + modal}
                                            fields={resource.fields}
                                            onCreatePerson={createPerson}
                                            loadOptions={loadFormOptions}
                                            selectedRow={selectedRow}
                                            lookups={formLookups}
                                            companyId={formCompanyId}
                                            initialValueMode={companies.find(item => item.id === formCompanyId)?.contas_modo_valor || "total"}
                                            editing={modal === "edit"}
                                            fixedType={modal === "create" ? createAccountType : undefined}
                                            onReady={resource.key === "lancamentos" ? initializeAccountForm : undefined}
                                            onValueChange={resource.key === "lancamentos" ? setEditedAmounts : undefined}
                                        />
                                    )}
                                    <div className="modal-actions">
                                        <button
                                            type="button"
                                            className="button button-quiet"
                                            onClick={() => void requestCloseModal()}
                                        >
                                            <Icon name="close" size={16} /> Cancelar
                                        </button>
                                        <button
                                            className="button button-primary"
                                            disabled={busy}
                                        >
                                            {busy ? <span className="spinner" /> : <Icon name="save" size={16} />}
                                            {modal === "edit" ? "Salvar alterações" : resource?.key === "lancamentos" ? "Gravar" : "Cadastrar"}
                                        </button>
                                        {modal === "create" && resource?.key === "lancamentos" && <button type="submit" name="acao" value="gravar-baixa" className="button button-secondary" disabled={busy} title="Grava a conta e abre a baixa. No parcelamento, abre a primeira parcela.">
                                            <Icon name="save" size={16} /> Gravar + Baixa
                                        </button>}
                                    </div>
                                </form>
                                {modal === "edit" && resource?.key === "lancamentos" && editAccount &&
                                    <AccountSettlements compact drafts={pendingSettlements} reloadKey={detailsRevision} loadOptions={loadFormOptions} loadSettlements={loadAccountSettlements} account={editAccount} data={dashboardData} busy={busy} formatValue={displayValue}
                                        onRemove={removeSettlement} onSettle={() => setSettlementOverlay(true)} />}
                                </div>
                            )}
                            </Suspense>
                        </section>
                    </div>
                )}
                {settlementOverlay && currentAccount && <div className="modal-backdrop settlement-overlay" onMouseDown={event => {
                    if (event.target === event.currentTarget && !busy) setSettlementOverlay(false);
                }} onKeyDown={event => { if (event.key === "Escape" && !event.defaultPrevented && !busy && !document.querySelector("dialog[open]")) { event.preventDefault(); setSettlementOverlay(false); } }}>
                    <section className="modal-card settlement-modal" role="dialog" aria-modal="true" aria-label="Registrar baixa">
                        <div className="modal-head"><h2><IconLabel name={baixasResource.icon} size={20}>{currentAccount.tipo === "receber" ? "Registrar recebimento" : "Registrar pagamento"}</IconLabel></h2>
                            <button type="button" className="icon-button" aria-label="Fechar baixa" autoFocus disabled={busy} onClick={() => setSettlementOverlay(false)}><Icon name="close" /></button>
                        </div>
                        <SettlementForm banks={formLookups.bancos || []} loadOptions={loadFormOptions} account={currentAccount} paymentForms={formLookups.formas || []} remaining={remainingAmount(modal === "edit" && editAccount ? editAccount : currentAccount, dashboardData)}
                            busy={busy} formatValue={displayValue} onSubmit={settleLaunch} onCancel={() => setSettlementOverlay(false)} />
                    </section>
                </div>}
                {messageBox}
                {toast && (
                    <div className={`toast toast-${toast.type}`} role="status">
                        <span className="toast-check">
                            {toast.type === "success" ? <Icon name="check" size={15} /> : "!"}
                        </span>
                        {toast.message}
                        <button onClick={() => setToast(null)}>
                            <Icon name="close" size={16} />
                        </button>
                    </div>
                )}
            </div>
        </>
    );
}

const warningDateFormatter = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" });

function currency(value: number) {
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
        Number.isFinite(value) ? value : 0,
    );
}
function date(value: Row[string]) {
    if (!value) return "—";
    const raw = String(value);
    const day = raw.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
    const parsed = new Date(day ? `${day}T12:00:00` : raw);
    return Number.isNaN(parsed.getTime()) ? raw : new Intl.DateTimeFormat("pt-BR").format(parsed);
}

function broadcastSessionChange() {
    try {
        localStorage.setItem(SESSION_CHANGE, String(performance.timeOrigin + performance.now()));
    } catch { /* A sessão continua válida nesta aba quando o armazenamento está bloqueado. */ }
}

export default function SessionApp() {
    const [revision, setRevision] = useState(0);
    const [logoutError, setLogoutError] = useState("");
    const loggingOut = useRef(false);

    useEffect(() => {
        function reset() {
            setLogoutError("");
            setRevision(value => value + 1);
        }
        function sync(event: StorageEvent) {
            if (event.key === SESSION_CHANGE) reset();
        }
        window.addEventListener(SESSION_CHANGE, reset);
        window.addEventListener("storage", sync);
        return () => {
            window.removeEventListener(SESSION_CHANGE, reset);
            window.removeEventListener("storage", sync);
        };
    }, []);

    async function logout() {
        if (loggingOut.current) return;
        loggingOut.current = true;
        setLogoutError("");
        try {
            await api("/auth/logout", { method: "POST" });
        } catch (error) {
            if (!(error instanceof Error) || !("status" in error) || error.status !== 401) {
                setLogoutError("Não foi possível encerrar a sessão. Verifique a conexão e tente novamente.");
                return;
            }
        } finally { loggingOut.current = false; }
        broadcastSessionChange();
        window.dispatchEvent(new Event(SESSION_CHANGE));
    }

    return <>
        <App key={revision} logout={() => void logout()} />
        {logoutError && <div className="toast toast-error" role="alert">
            {logoutError}
            <button type="button" aria-label="Dispensar aviso" onClick={() => setLogoutError("")}><Icon name="close" size={16} /></button>
        </div>}
    </>;
}
