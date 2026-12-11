// Opt-in: frontend local; API inteiramente simulada, sem gravar no banco.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { chromium, type Locator, type Route } from "playwright";
import type { Row } from "../../frontend/src/types";
import { installmentPreview, netAmount } from "../../frontend/src/utils/accounts";

async function run() {
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, timezoneId: "America/Sao_Paulo" });
    const api = process.env.AUDIT_API_URL || "http://localhost:3000";
    page.setDefaultTimeout(10000);
    const companies = ["A", "B"].map(nome => ({ id: randomUUID(), nome: `Empresa ${nome}`, identificador: nome, perfil: "comum", licenca_status: "ativa" }));
    const company = companies[0].id, bank = randomUUID(), paymentForm = randomUUID();
    const plans = ["receber", "pagar", "ambos"].map(tipo => ({ id: randomUUID(), empresa_id: company, descricao: `Plano ${tipo}`, tipo }));
    const settlements: Row[] = [];
    const requestedYears: number[] = [];
    const accounts: Row[] = [{ id: randomUUID(), empresa_id: company, numero: 1, descricao: "Conta existente", tipo: "pagar", valor: 100, desconto: 0, acrescimo: 0, saldo: 100, status: "pendente", data_vencimento: "2026-10-30", competencia: "2026-10-01" }];
    const writes: { path: string; company: string; body: Row }[] = [];
    const errors: string[] = [];
    let failCreation = false;
    page.on("pageerror", error => errors.push(error.message));
    async function mockApi(route: Route) {
        const request = route.request(), url = new URL(request.url()), path = url.pathname;
        const scope = request.headers()["x-empresa-id"];
        const list = (data: Row[]) => route.fulfill({ json: { data, meta: { pagina: 1, paginas: 1, total: data.length, pagar: 100, receber: 0 } } });
        if (path === "/auth/me") return route.fulfill({ json: { data: { id: "create-audit", nome: "Auditoria", email: "audit@invalid", role: "comum" } } });
        if (path === "/empresas") return route.fulfill({ json: { data: companies } });
        if (path === "/bancos") return list([{ id: bank, empresa_id: scope, descricao: "Banco teste", ativo: true }]);
        if (path === "/formas-pagamento") return list([{ id: paymentForm, banco_id: bank, empresa_id: scope, descricao: "Pix", tipo: "pix", ativo: true }]);
        if (path === "/planos-contas" && request.method() === "GET") return list(plans.filter(row => !url.searchParams.get("tipo_conta") || row.tipo === "ambos" || row.tipo === url.searchParams.get("tipo_conta")));
        if (request.method() === "GET") {
            if (path === "/lancamentos" && url.searchParams.get("resumo")) {
                const year = Number(url.searchParams.get("ano") || new Date().getFullYear());
                if (url.searchParams.get("resumo") === "dashboard") requestedYears.push(year);
                return route.fulfill({ json: { data: { rows: accounts, flowRows: [{ data_fluxo: `${year}-01-01`, tipo: "receber", valor: year }], overdueRows: [], pagar: 100, receber: 0, totalPaid: year, overdue: 0 } } });
            }
            if (path.startsWith("/lancamentos/")) return route.fulfill({ json: { data: accounts.find(row => row.id === path.split("/").at(-1) && row.empresa_id === scope) } });
            return list(path === "/lancamentos" ? accounts.filter(row => row.empresa_id === scope) : path === "/movimentacoes" && url.searchParams.get("unificadas") ? settlements : []);
        }
        const body = request.postDataJSON() as Row;
        writes.push({ path, company: scope, body });
        if (path === "/planos-contas") {
            const id = randomUUID(); plans.push({ id, empresa_id: scope, descricao: String(body.descricao), tipo: String(body.tipo) });
            return route.fulfill({ status: 201, json: { id } });
        }
        if (path.startsWith("/planos-contas/")) {
            Object.assign(plans.find(row => row.id === path.split("/").at(-1))!, body);
            return route.fulfill({ json: { id: path.split("/").at(-1) } });
        }
        if (path === "/recebimentos" || path.startsWith("/recebimentos/")) {
            const editing = request.method() === "PATCH";
            const existing = editing ? settlements.find(row => row.id === path.split("/").at(-1))! : null;
            const account = accounts.find(row => row.id === (existing?.lancamento_id || body.lancamento_id))!;
            account.acrescimo = Number(account.acrescimo || 0) + Number(body.acrescimo_confirmado || 0);
            account.saldo = Number(account.saldo) + Number(body.acrescimo_confirmado || 0) + Number(existing?.valor || 0) - Number(body.valor);
            if (existing) Object.assign(existing, body);
            else settlements.push({ ...body, id: randomUUID(), empresa_id: scope, origem: "recebimentos", descricao: account.descricao, natureza: "Recebimento", forma_pagamento_descricao: "Pix", data_baixa: body.data_recebimento });
            return route.fulfill({ json: { id: existing?.id || settlements.at(-1)!.id } });
        }
        if (path === "/lancamentos" || path === "/lancamentos/parcelado") {
            if (failCreation) return route.fulfill({ status: 400, json: { message: "Falha simulada ao gravar" } });
            const count = Number(body.parcelas || 1);
            const preview = installmentPreview(body, count, String(body.modo_valor || "total"), String(body.data_vencimento), "out/2026", body.intervalos as unknown as number[] | undefined);
            const ids = preview.map(row => {
                const id = randomUUID();
                accounts.push({ ...body, ...row, id, numero: accounts.length + 1, empresa_id: scope, saldo: body.forma_pagamento_id ? 0 : netAmount(row), status: body.forma_pagamento_id ? "pago" : "pendente", numero_parcela: count > 1 ? row.numero : null, total_parcelas: count > 1 ? count : null });
                return id;
            });
            return route.fulfill({ status: 201, json: count > 1 ? { ids, parcelas: count } : { id: ids[0] } });
        }
        if (path.endsWith("/baixar")) {
            const account = accounts.find(row => row.id === path.split("/")[2] && row.empresa_id === scope)!;
            if (body.acrescimo_confirmado) { account.acrescimo = Number(account.acrescimo || 0) + Number(body.acrescimo_confirmado); account.saldo = Number(account.saldo) + Number(body.acrescimo_confirmado); }
            account.saldo = Number(account.saldo) - (Number(body.valor) + Number(body.desconto || 0) - Number(body.acrescimo || 0));
            account.status = account.saldo === 0 ? "pago" : "parcial";
            return route.fulfill({ status: 201, json: { id: account.id, saldo: account.saldo, status: "pago" } });
        }
        if (request.method() === "PATCH") Object.assign(accounts.find(row => row.id === path.split("/").at(-1))!, body);
        return route.fulfill({ json: { id: randomUUID() } });
    }
    await page.route(api + "/**", mockApi);
    const output = process.env.AUDIT_OUTPUT_DIR;
    async function screenshot(name: string) {
        if (output) { await mkdir(output, { recursive: true }); await page.screenshot({ path: `${output}/${name}.png`, animations: "disabled" }); }
    }
    async function fillAccount() {
        const dialog = page.getByRole("dialog");
        await dialog.getByRole("combobox", { name: "Descrição", exact: true }).fill("Nova conta teste");
        await dialog.locator('input[name="valor"]').fill("200");
        await dialog.locator('input[name="data_vencimento"]').fill("2026-10-30");
        await dialog.locator('textarea[name="observacoes"]').fill("Observação preservada");
        await dialog.locator('input[name="num_doc"]').fill("DOC-123");
    }
    async function selectPayment(dialog: Locator) {
        await dialog.getByRole("combobox", { name: "Banco", exact: true }).click();
        await page.getByRole("option", { name: "Banco teste", exact: true }).click();
        await dialog.getByRole("combobox", { name: "Forma de pagamento", exact: true }).click();
        await page.getByRole("option", { name: "Pix", exact: true }).click();
    }
    try {
        await page.goto((process.env.AUDIT_FRONTEND_URL || "http://127.0.0.1:5175") + "/lancamentos");
        await page.getByRole("button", { name: "Receber", exact: true }).click();
        let dialog = page.getByRole("dialog");
        await dialog.getByRole("heading", { name: "Nova Conta a Receber", exact: true }).waitFor();
        assert.equal(await dialog.locator('input[name="tipo"]').inputValue(), "receber");
        assert.equal(await dialog.getByRole("combobox", { name: "Tipo", exact: true }).count(), 0);
        const today = await page.evaluate(() => { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; });
        assert.equal(await dialog.locator('input[name="data_vencimento"]').inputValue(), today);
        assert.ok((await dialog.locator('input[name="competencia"]').inputValue()).endsWith(today.slice(0, 4)));
        await dialog.getByRole("combobox", { name: "Plano de contas", exact: true }).click();
        await page.getByRole("option", { name: "Plano receber", exact: true }).waitFor();
        assert.equal(await page.getByRole("option", { name: "Plano pagar", exact: true }).count(), 0);
        await page.getByRole("option", { name: "Plano ambos", exact: true }).click();
        await fillAccount();
        await dialog.locator('input[name="parcelas"]').fill("12");
        assert.equal(await dialog.locator(".installment-preview tbody tr").count(), 12);
        assert.equal(await dialog.locator(".installment-preview tbody tr").first().locator("td").first().innerText(), "out/2026");
        assert.equal(await dialog.getByLabel("Vencimento da parcela 1", { exact: true }).inputValue(), "2026-10-30");
        assert.equal(await dialog.getByLabel("Valor da parcela 1", { exact: true }).inputValue(), "16.67");
        assert.equal(await dialog.getByLabel("Valor da parcela 12", { exact: true }).inputValue(), "16.66");
        await screenshot("criacao-desktop");
        assert.equal(await dialog.evaluate(element => element.scrollHeight > element.clientHeight + 1), false, "desktop sem rolagem do formulário");
        const main = await dialog.locator(".account-create-main").boundingBox(), side = await dialog.locator(".account-installment-panel").boundingBox();
        assert.ok(side!.x > main!.x + main!.width);
        await screenshot("criacao-desktop");
        await page.setViewportSize({ width: 1366, height: 768 });
        await screenshot("criacao-desktop-1366");
        assert.equal(await dialog.evaluate(element => element.scrollHeight > element.clientHeight + 1), false, "desktop 1366x768 sem rolagem do formulário");
        await screenshot("criacao-desktop-1366");
        for (const width of [320, 390, 820]) {
            await page.setViewportSize({ width, height: 844 });
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `sem overflow da página em ${width}px`);
            assert.equal(await dialog.evaluate(element => element.scrollWidth > element.clientWidth + 1), false, `sem overflow do formulário em ${width}px`);
            await dialog.getByRole("button", { name: "Gravar + Baixa", exact: true }).scrollIntoViewIfNeeded();
            await dialog.evaluate(element => { element.scrollTop = element.scrollHeight; });
            await screenshot(`criacao-${width}`);
        }
        await page.setViewportSize({ width: 1440, height: 900 });
        await dialog.getByRole("radio", { name: "Informar valor de cada parcela", exact: true }).check();
        assert.equal(await dialog.getByLabel("Valor da parcela 1", { exact: true }).inputValue(), "200");
        await dialog.getByRole("radio", { name: "Informar valor total", exact: true }).check();
        await dialog.locator('input[name="parcelas"]').fill("3");
        await dialog.locator('input[name="detalhar_parcelamento"]').check();
        await dialog.locator('input[name="intervalos"]').fill("15, 30, 45");
        assert.equal(await dialog.getByLabel("Vencimento da parcela 1", { exact: true }).inputValue(), "2026-11-14");
        await dialog.locator('input[name="intervalos"]').fill("15, 30");
        assert.equal(await dialog.locator(".installment-preview tbody tr").count(), 0);
        await dialog.locator('input[name="detalhar_parcelamento"]').uncheck();
        await dialog.getByLabel("Valor da parcela 1", { exact: true }).fill("60");
        assert.equal(Number(await dialog.locator('input[name="valor"]').inputValue()), 193.33);
        assert.match(await dialog.locator('input[name="parcelas_personalizadas"]').inputValue(), /"valor":60/);
        await dialog.locator('input[name="parcelas"]').fill("1");
        await page.getByRole("dialog", { name: "Regerar parcelas?" }).getByRole("button", { name: "Regerar parcelas", exact: true }).click();
        assert.equal(Number(await dialog.getByLabel("Valor da parcela 1", { exact: true }).inputValue()), 200);
        failCreation = true;
        await dialog.getByRole("button", { name: "Gravar + Baixa", exact: true }).click();
        await page.getByRole("status").filter({ hasText: "Falha simulada" }).waitFor();
        assert.equal(await dialog.locator('input[name="valor"]').inputValue(), "200");
        assert.equal(await dialog.getByRole("heading", { name: "Nova Conta a Receber", exact: true }).count(), 1);
        failCreation = false;
        await dialog.getByRole("button", { name: "Gravar + Baixa", exact: true }).click();
        await dialog.getByRole("heading", { name: "Registrar recebimento", exact: true }).waitFor();
        assert.equal(writes.at(-1)!.body.tipo, "receber");
        assert.equal(writes.at(-1)!.body.forma_pagamento_id, undefined);
        await selectPayment(dialog);
        await dialog.getByRole("button", { name: /Confirmar baixa/ }).click();
        await dialog.waitFor({ state: "hidden" });
        assert.equal(writes.at(-1)!.path, `/lancamentos/${accounts.at(-1)!.id}/baixar`);
        assert.equal(writes.at(-1)!.company, company);
        await page.getByRole("button", { name: "Pagar", exact: true }).click();
        dialog = page.getByRole("dialog");
        await dialog.getByRole("heading", { name: "Nova Conta a Pagar", exact: true }).waitFor();
        await fillAccount();
        await dialog.getByRole("button", { name: "Gravar", exact: true }).click();
        await dialog.waitFor({ state: "hidden" });
        assert.equal(writes.at(-1)!.body.tipo, "pagar");
        assert.equal(writes.at(-1)!.body.num_doc, "DOC-123");
        assert.equal(writes.at(-1)!.body.observacoes, "Observação preservada");
        assert.equal(accounts.at(-1)!.saldo, 200, "Gravar cria a conta em aberto");
        await page.getByRole("button", { name: "Pagar", exact: true }).click();
        dialog = page.getByRole("dialog");
        await fillAccount();
        await dialog.getByRole("button", { name: "Gravar + Baixa", exact: true }).click();
        await dialog.getByRole("heading", { name: "Registrar pagamento", exact: true }).waitFor();
        const beforeCancelling = writes.length;
        await dialog.getByRole("button", { name: "Cancelar", exact: true }).click();
        await dialog.waitFor({ state: "hidden" });
        assert.equal(writes.length, beforeCancelling);
        assert.equal(accounts.at(-1)!.saldo, 200);
        await page.getByRole("button", { name: "Receber", exact: true }).click();
        dialog = page.getByRole("dialog");
        await fillAccount();
        await dialog.locator('input[name="parcelas"]').fill("3");
        const nextIndex = accounts.length;
        await dialog.getByRole("button", { name: "Gravar + Baixa", exact: true }).click();
        await dialog.getByRole("heading", { name: "Registrar recebimento", exact: true }).waitFor();
        assert.equal(accounts.length, nextIndex + 3);
        assert.equal(await dialog.locator('input[name="valor"]').inputValue(), "66.67");
        assert.equal(writes.at(-1)!.path, "/lancamentos/parcelado");
        await selectPayment(dialog);
        await dialog.getByRole("button", { name: /Confirmar baixa/ }).click();
        await dialog.waitFor({ state: "hidden" });
        assert.equal(writes.at(-1)!.path, `/lancamentos/${accounts[nextIndex].id}/baixar`);
        assert.equal(accounts[nextIndex + 1].saldo, 66.67);
        await page.getByRole("button", { name: "Pagar", exact: true }).click();
        dialog = page.getByRole("dialog");
        await fillAccount();
        await dialog.locator('input[name="parcelas"]').fill("3");
        await dialog.getByRole("button", { name: "Gravar", exact: true }).click();
        await dialog.waitFor({ state: "hidden" });
        assert.equal(writes.at(-1)!.path, "/lancamentos/parcelado");
        assert.equal(writes.at(-1)!.body.tipo, "pagar");
        await page.getByRole("button", { name: "Visão geral", exact: true }).click();
        const yearInput = page.getByRole("spinbutton", { name: "Ano das baixas", exact: true });
        await yearInput.waitFor();
        assert.equal(await yearInput.inputValue(), String(new Date().getFullYear()));
        const yearResponse = page.waitForResponse(response => response.url().includes("resumo=dashboard") && response.url().includes("ano=2025"));
        await yearInput.fill("2025");
        await yearResponse;
        await page.waitForFunction(() => localStorage.getItem("fluxo-dashboard-year") === "2025");
        assert.ok(requestedYears.includes(2025));
        await yearInput.press("Tab");
        await screenshot("dashboard-ano-2025");
        await page.reload();
        await page.waitForFunction(() => (document.querySelector('input[aria-label="Ano das baixas"]') as HTMLInputElement)?.value === "2025");
        await page.evaluate(() => localStorage.setItem("fluxo-dashboard-year", "invalid"));
        await page.reload();
        await page.waitForFunction(() => (document.querySelector('input[aria-label="Ano das baixas"]') as HTMLInputElement)?.value === String(new Date().getFullYear()));
        await page.locator(".page-heading").getByRole("button", { name: "Nova conta", exact: true }).click();
        dialog = page.getByRole("dialog");
        await dialog.getByRole("heading", { name: "Nova Conta", exact: true }).waitFor();
        await dialog.getByRole("combobox", { name: "Tipo", exact: true }).waitFor();
        assert.equal(await dialog.getByRole("combobox", { name: "Tipo", exact: true }).isVisible(), true);
        await dialog.getByRole("combobox", { name: "Plano de contas", exact: true }).click();
        await page.getByRole("option", { name: "Plano receber", exact: true }).click();
        await dialog.getByRole("combobox", { name: "Tipo", exact: true }).click();
        await page.getByRole("option", { name: "A pagar", exact: true }).click();
        assert.equal(await dialog.locator('input[name="plano_conta_id"]').inputValue(), "");
        await dialog.getByRole("combobox", { name: "Plano de contas", exact: true }).click();
        await page.getByRole("option", { name: "Plano pagar", exact: true }).waitFor();
        assert.equal(await page.getByRole("option", { name: "Plano receber", exact: true }).count(), 0);
        await page.getByRole("option", { name: "Plano ambos", exact: true }).click();
        await dialog.getByRole("button", { name: "Cancelar", exact: true }).click();
        await page.getByRole("button", { name: "Descartar e fechar", exact: true }).click();
        await page.getByRole("button", { name: "Contas", exact: true }).click();
        await page.locator("tbody tr").filter({ hasText: "Conta existente" }).click();
        dialog = page.getByRole("dialog");
        assert.equal(await dialog.locator('input[name="tipo"]').inputValue(), "pagar");
        assert.equal(await dialog.locator(".account-create-layout").count(), 0);
        assert.equal(await dialog.getByRole("button", { name: /Salvar alterações/ }).isVisible(), true);
        assert.equal(await dialog.getByRole("button", { name: "Gravar + Baixa", exact: true }).count(), 0);
        assert.equal(await dialog.locator('input[name="data_vencimento"]').inputValue(), "2026-10-30");
        assert.equal(await dialog.locator('input[name="competencia"]').inputValue(), "out/2026");
        assert.equal(await dialog.locator(".account-edit-layout").count(), 1);
        assert.equal(await dialog.evaluate(element => element.scrollHeight > element.clientHeight + 1), false, "edição compacta no desktop");
        await screenshot("edicao-desktop");
        await page.setViewportSize({ width: 390, height: 844 });
        assert.equal(await dialog.evaluate(element => element.scrollWidth > element.clientWidth + 1), false);
        await dialog.evaluate(element => { element.scrollTop = element.scrollHeight; });
        await screenshot("edicao-mobile");
        await page.setViewportSize({ width: 1440, height: 900 });
        await dialog.locator('textarea[name="observacoes"]').fill("Edição preservada");
        await dialog.getByRole("button", { name: /Salvar alterações/ }).click();
        await dialog.waitFor({ state: "hidden" });
        assert.equal(writes.at(-1)!.body.observacoes, "Edição preservada");
        assert.equal(writes.at(-1)!.body.parcelas, undefined);
        // Em São Paulo ainda é dia 10, apesar de já ser dia 11 em UTC.
        await page.clock.setFixedTime(new Date("2026-10-11T02:59:00Z"));
        await page.locator("tbody tr").filter({ hasText: "Conta existente" }).getByTitle("Registrar pagamento", { exact: true }).click();
        const settlementDialog = page.locator(".modal-backdrop .modal-card");
        assert.equal(await settlementDialog.getByLabel("Data", { exact: true }).inputValue(), "2026-10-10");
        await settlementDialog.getByLabel("Valor do saldo a baixar", { exact: true }).fill("110");
        await selectPayment(settlementDialog);
        await settlementDialog.getByRole("status").filter({ hasText: "Acréscimo automático" }).waitFor();
        assert.equal(Number(await settlementDialog.locator('input[name="acrescimo"]').inputValue()), 10);
        const confirmation = page.locator(".message-box");
        await settlementDialog.getByRole("button", { name: /Confirmar baixa/ }).click();
        await settlementDialog.waitFor({ state: "hidden" });
        assert.equal(writes.at(-1)!.body.acrescimo, 10);
        assert.equal(writes.at(-1)!.body.valor, 110);
        assert.equal(writes.at(-1)!.body.data, "2026-10-10");
        assert.equal(accounts[0].saldo, 0);
        const genericId = randomUUID();
        accounts.push({ id: genericId, empresa_id: company, descricao: "Conta baixa por cadastro", tipo: "receber", valor: 100, saldo: 80, status: "parcial", data_vencimento: "2026-10-30", competencia: "2026-10-01" });
        await page.getByRole("button", { name: "Baixas", exact: true }).click();
        await page.getByRole("button", { name: "Nova baixa", exact: true }).click();
        let genericDialog = page.locator(".modal-backdrop .modal-card");
        const dateField = genericDialog.getByLabel("Data", { exact: true });
        assert.equal(await dateField.inputValue(), "2026-10-10");
        await genericDialog.getByRole("button", { name: "Cancelar", exact: true }).click();
        await page.clock.setFixedTime(new Date("2026-11-01T02:59:00Z"));
        await page.getByRole("button", { name: "Nova baixa", exact: true }).click();
        assert.equal(await dateField.inputValue(), "2026-10-31");
        await page.clock.setFixedTime(new Date("2026-11-01T03:01:00Z"));
        assert.equal(await dateField.inputValue(), "2026-10-31", "O formulário já aberto mantém a data da abertura");
        await genericDialog.getByRole("button", { name: "Cancelar", exact: true }).click();
        await page.getByRole("button", { name: "Nova baixa", exact: true }).click();
        assert.equal(await dateField.inputValue(), "2026-11-01");
        await dateField.fill("2026-10-28");
        await genericDialog.getByRole("combobox", { name: "Cliente ou descrição da conta", exact: true }).click();
        await page.getByRole("option", { name: "Conta baixa por cadastro · Recebimento", exact: true }).click();
        await selectPayment(genericDialog);
        await genericDialog.locator('input[name="valor"]').fill("90");
        const beforeExtra = writes.length;
        await genericDialog.getByRole("button", { name: /Cadastrar/ }).click();
        await confirmation.getByRole("button", { name: "Cancelar", exact: true }).click();
        assert.equal(writes.length, beforeExtra);
        await genericDialog.getByRole("button", { name: /Cadastrar/ }).click();
        await confirmation.getByRole("button", { name: "Adicionar acréscimo e dar baixa", exact: true }).click();
        await genericDialog.waitFor({ state: "hidden" });
        assert.equal(writes.at(-1)!.path, "/recebimentos");
        assert.equal(writes.at(-1)!.body.acrescimo_confirmado, 10);
        assert.equal(writes.at(-1)!.body.saldo_confirmado, 80);
        assert.equal(writes.at(-1)!.body.data_recebimento, "2026-10-28", "A data escolhida é enviada no cadastro");
        await page.locator("tbody tr").filter({ hasText: "Conta baixa por cadastro" }).click();
        genericDialog = page.locator(".modal-backdrop .modal-card");
        assert.equal(await dateField.inputValue(), "2026-10-28", "A edição mantém a data registrada");
        await genericDialog.locator('input[name="valor"]').fill("95");
        await genericDialog.getByRole("button", { name: /Salvar alterações/ }).click();
        await confirmation.getByRole("button", { name: "Adicionar acréscimo e dar baixa", exact: true }).click();
        await genericDialog.waitFor({ state: "hidden" });
        assert.equal(writes.at(-1)!.body.acrescimo_confirmado, 5);
        assert.equal(writes.at(-1)!.body.saldo_confirmado, 90);
        assert.equal(writes.at(-1)!.body.data_recebimento, "2026-10-28");
        await page.getByRole("button", { name: "Planos de contas", exact: true }).click();
        await page.getByRole("button", { name: "Novo plano de contas", exact: true }).click();
        genericDialog = page.locator(".modal-backdrop .modal-card");
        await genericDialog.getByRole("combobox", { name: "Classificação", exact: true }).waitFor();
        assert.equal(await genericDialog.locator('input[name="tipo"]').inputValue(), "ambos");
        await genericDialog.locator('input[name="descricao"]').fill("Plano criado");
        await genericDialog.getByRole("combobox", { name: "Classificação", exact: true }).click();
        await page.getByRole("option", { name: "Receber", exact: true }).click();
        await genericDialog.getByRole("button", { name: /Cadastrar/ }).click();
        await genericDialog.waitFor({ state: "hidden" });
        assert.equal(writes.at(-1)!.body.tipo, "receber");
        await page.locator("tbody tr").filter({ hasText: "Plano criado" }).click();
        await genericDialog.getByRole("combobox", { name: "Classificação", exact: true }).click();
        await page.getByRole("option", { name: "Pagar", exact: true }).click();
        await genericDialog.getByRole("button", { name: /Salvar alterações/ }).click();
        await genericDialog.waitFor({ state: "hidden" });
        assert.equal(writes.at(-1)!.body.tipo, "pagar");
        // Sessão Chromium com touch emulado; continua usando a API simulada.
        const touch = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: "America/Sao_Paulo" });
        const touchPage = await touch.newPage();
        await touchPage.route(api + "/**", mockApi);
        await touchPage.goto((process.env.AUDIT_FRONTEND_URL || "http://127.0.0.1:5175") + "/lancamentos");
        await touchPage.getByRole("button", { name: "Pagar", exact: true }).tap();
        await touchPage.getByRole("heading", { name: "Nova Conta a Pagar", exact: true }).waitFor();
        assert.equal(await touchPage.evaluate(() => navigator.maxTouchPoints > 0), true);
        assert.equal(await touchPage.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        await touch.close();
        assert.deepEqual(errors, []);
        console.log("PASS: criação, datas locais, planos por tipo, troca de tipo, prévia, edição compacta, confirmação/recusa do acréscimo, ano persistido/inválido e desktop/mobile/touch emulado.");
    } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
