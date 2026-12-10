// Auditoria opt-in, sem screenshots/traces. Requer o frontend local em execução.
// node --import tsx tests/company-modals.audit.ts
import assert from "node:assert/strict";
import { chromium, type Locator } from "playwright";
import { randomUUID } from "node:crypto";
import { resources, baixasResource } from "../../frontend/src/data/resources";
import type { Resource, Row } from "../../frontend/src/types";

async function run() {
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(6000);
    const companies = ["A", "B"].map(nome => ({ id: randomUUID(), nome: `Empresa ${nome}`, perfil: "comum", licenca_status: "ativa", identificador: nome }));
    const [a, b] = companies;
    const rows: Record<string, Row[]> = Object.fromEntries(resources.map(resource => [resource.endpoint, []]));
    const due = new Date().toISOString().slice(0, 7) + "-28";
    const ref: Record<string, Record<string, string>> = {};
    for (const company of companies) {
        const ids = Object.fromEntries(["pessoa", "banco", "forma", "plano", "pagar", "receber", "recebimento", "pagamento", "semBaixa"].map(key => [key, randomUUID()]));
        ref[company.id] = ids;
        const push = (endpoint: string, row: Row) => rows[endpoint]!.push({ empresa_id: company.id, created_at: due, ...row });
        push("/pessoas", { id: ids.pessoa, nome: `${company.identificador} pessoa`, cliente: true, fornecedor: false });
        push("/bancos", { id: ids.banco, descricao: `${company.identificador} banco`, ativo: true });
        push("/formas-pagamento", { id: ids.forma, descricao: `${company.identificador} forma`, tipo: "pix", banco_id: ids.banco, ativo: true });
        push("/planos-contas", { id: ids.plano, descricao: `${company.identificador} plano` });
        for (const tipo of ["pagar", "receber"]) push("/lancamentos", { id: ids[tipo], descricao: `${company.identificador} ${tipo}`, tipo, valor: 1000, saldo: 990, status: "parcial", quantidade_baixas: 1, numero: tipo === "pagar" ? 1 : 2, data_vencimento: due, competencia: due.slice(0, 7) + "-01", pessoa_id: ids.pessoa, plano_conta_id: ids.plano });
        push("/lancamentos", { id: ids.semBaixa, descricao: `${company.identificador} sem baixa`, tipo: "pagar", valor: 1000, saldo: 1000, status: "pendente", quantidade_baixas: 0, numero: 3, data_vencimento: due, competencia: due.slice(0, 7) + "-01" });
        for (const [table, id, accountId, description, nature] of [
            ["movimentacoes", ids.pagamento, ids.pagar, "pagar", "Pagamento"],
            ["recebimentos", ids.recebimento, ids.receber, "receber", "Recebimento"],
        ]) push("/" + table, { id, lancamento_id: accountId, banco_id: ids.banco, forma_pagamento_id: ids.forma,
            valor: 10, origem: table, natureza: nature, descricao: `${company.identificador} ${description}`, data_baixa: due });
    }
    const writes: { method: string; endpoint: string; empresa: string; body: Row }[] = [];
    const errors: string[] = [];
    const failures: { scenario: string; error: string }[] = [];
    let passed = 0;
    page.on("pageerror", error => errors.push(error.message));
    const base = process.env.AUDIT_FRONTEND_URL || "http://127.0.0.1:5173";
    try {
        await page.route("**/*", async route => {
            const request = route.request();
            const url = new URL(request.url());
            if (request.resourceType() === "document") return route.continue();
            if (url.pathname === "/auth/me") return route.fulfill({ json: { data: { id: "company-modal-audit", nome: "Auditoria", email: "audit@invalid", role: "comum" } } });
            if (url.pathname === "/empresas") return route.fulfill({ json: { data: companies } });
            const list = (data: Row[]) => route.fulfill({ json: { data, meta: { pagina: 1, paginas: 1, total: data.length } } });
            if (url.pathname === "/caixa") return list([]);
            if (url.pathname === "/lancamentos" && url.searchParams.has("resumo")) return route.fulfill({ json: {
                data: { rows: [], flowRows: [], overdueRows: [], overdue: 0, receber: 0, pagar: 0, totalPaid: 0 },
            } });
            const endpoint = Object.keys(rows).find(path => url.pathname === path || url.pathname.startsWith(path + "/"));
            if (!endpoint) return route.continue();
            const empresa = request.headers()["x-empresa-id"]!;
            if (!companies.some(company => company.id === empresa)) return route.fulfill({ status: 403, json: { message: "Empresa inválida" } });
            if (request.method() === "GET") {
                const scope = url.searchParams.get("empresas")?.split(",") ?? [empresa];
                const availableRows = url.searchParams.has("unificadas") ? [...rows["/movimentacoes"], ...rows["/recebimentos"]] : rows[endpoint]!;
                const items = availableRows.filter(row => scope.includes(String(row.empresa_id)));
                if (url.pathname !== endpoint) return route.fulfill({ json: { data: items.find(row => row.id === url.pathname.split("/").at(-1)) } });
                const bank = url.searchParams.get("banco_id"), account = url.searchParams.get("lancamento_id"), search = url.searchParams.get("busca");
                return list(items.filter(row => (!bank || row.banco_id === bank) && (!account || row.lancamento_id === account)
                    && (!search || String(row.nome || row.descricao || "").toLowerCase().includes(search.toLowerCase()))));
            }
            const body: Row = request.postDataJSON();
            writes.push({ endpoint: url.pathname, method: request.method(), empresa, body });
            for (const [field, path] of [["pessoa_id", "/pessoas"], ["banco_id", "/bancos"], ["plano_conta_id", "/planos-contas"], ["forma_pagamento_id", "/formas-pagamento"], ["lancamento_id", "/lancamentos"]]) {
                if (body[field] && !rows[path!]!.some(row => row.id === body[field] && row.empresa_id === empresa)) return route.fulfill({ status: 400, json: { message: "Referência de outra empresa" } });
            }
            if (request.method() === "PATCH") {
                const id = url.pathname.split("/").at(-1);
                const row = rows[endpoint]!.find(item => item.id === id && item.empresa_id === empresa);
                if (!row) return route.fulfill({ status: 404, json: { message: "Registro de outra empresa" } });
                Object.assign(row, body);
                return route.fulfill({ json: { id } });
            }
            if (url.pathname.endsWith("/baixar")) return route.fulfill({ status: 201, json: { id: url.pathname.split("/")[2] } });
            const id = randomUUID();
            rows[endpoint]!.push({ ...body, id, empresa_id: empresa, numero: 99, status: "pendente", created_at: new Date().toISOString() });
            return route.fulfill({ json: { id, ...(url.pathname.endsWith("parcelado") ? { ids: [id], parcelas: 2 } : {}) } });
        });
        async function choose(dialog: Locator, label: string, option: string) {
            await dialog.getByRole("combobox", { name: label, exact: true }).click();
            await page.getByRole("option", { name: option, exact: true }).click();
        }
        async function navigate(title: string) {
            await page.getByRole("button", { name: title, exact: true }).click();
            await page.locator(".page-heading h1").waitFor();
            await page.locator(".table-loading").waitFor({ state: "hidden" });
        }
        async function create(resource: Resource) {
            const heading = page.locator(".page-heading");
            if (resource.key === "lancamentos") await heading.getByRole("button", { name: "Pagar", exact: true }).click();
            else await heading.locator(".button-primary").click();
            return page.getByRole("dialog");
        }
        async function scenario(name: string, action: () => Promise<void>) {
            if (process.env.AUDIT_SCENARIOS && !name.includes(process.env.AUDIT_SCENARIOS)) return;
            try { await action(); passed++; }
            catch (error) { failures.push({ scenario: name, error: error instanceof Error ? error.message : String(error) }); }
            finally {
                const close = page.locator(".modal-backdrop .modal-head .icon-button:visible");
                while (await close.count()) {
                    await close.last().click();
                    const discard = page.getByRole("button", { name: "Descartar e fechar", exact: true });
                    if (await discard.isVisible()) await discard.click();
                }
            }
        }
        async function submit(dialog: Locator, expectedCompany: string, method: string) {
            const before = writes.length;
            await dialog.locator(".modal-actions").last().locator("button.button-primary").click();
            await dialog.waitFor({ state: "hidden" });
            assert.equal(writes.length, before + 1);
            assert.equal(writes.at(-1)!.empresa, expectedCompany);
            assert.equal(writes.at(-1)!.method, method);
        }
        async function fill(resource: Resource, dialog: Locator, company = b!) {
            if (resource.key === "pessoas") {
                await dialog.locator('input[name="nome"]').fill("Pessoa nova");
                await dialog.locator(".role-choice").first().click();
            } else if (resource.key === "lancamentos") {
                await dialog.getByRole("combobox", { name: "Descrição", exact: true }).fill("Conta nova");
                await dialog.locator('input[name="valor"]').fill("20");
                await dialog.locator('input[name="data_vencimento"]').fill(due);
                await choose(dialog, "Cliente", `${company.identificador} pessoa`);
                await choose(dialog, "Plano de contas", `${company.identificador} plano`);
            } else if (resource.key === "baixas") {
                const combo = dialog.getByRole("combobox", { name: "Cliente ou descrição da conta", exact: true });
                await combo.click();
                await page.getByRole("option").filter({ hasText: `${company.identificador} pagar` }).first().click();
                await choose(dialog, "Banco", `${company.identificador} banco`);
                await choose(dialog, "Forma de pagamento", `${company.identificador} forma`);
                await dialog.locator('input[name="valor"]').fill("1");
            } else {
                await dialog.locator('input[name="descricao"]').fill("Registro novo");
                if (resource.key === "formas") {
                    await choose(dialog, "Tipo", "Pix");
                    await choose(dialog, "Instituição", `${company.identificador} banco`);
                }
            }
        }
        await page.goto(base);
        await page.locator(".page-heading").getByRole("button", { name: "Nova conta", exact: true }).waitFor();
        await page.locator(".company-switch").click();
        await page.getByRole("checkbox", { name: "Empresa B", exact: true }).check();
        await page.locator(".company-switch").click();
        const accounts = resources.find(resource => resource.key === "lancamentos")!;
        const audited = [...resources.filter(resource => ["pessoas", "formas", "bancos", "planos", "lancamentos"].includes(resource.key)), baixasResource];
        for (const resource of audited) {
            await navigate(resource.title);
            await scenario(`${resource.title}: criação escolhe B com filtro em B e opções A/B`, async () => {
                await page.getByLabel("Filtrar por empresa").selectOption(b!.id);
                const dialog = await create(resource);
                const select = dialog.getByLabel("Empresa do cadastro");
                assert.equal(await select.inputValue(), b!.id, "Cadastro deve iniciar na empresa filtrada");
                assert.deepEqual(await select.locator("option").evaluateAll(options => options.map(option => (option as HTMLOptionElement).value)), [a!.id, b!.id]);
                await fill(resource, dialog);
                await submit(dialog, b!.id, "POST");
            });
            for (const filter of ["", a!.id]) await scenario(`${resource.title}: edição de B preserva origem com filtro ${filter ? "A alterado com modal aberto" : "Todas marcadas"}`, async () => {
                await page.getByLabel("Filtrar por empresa").selectOption("");
                const text = resource.key === "pessoas" ? "B pessoa" : resource.key === "bancos" ? "B banco" : resource.key === "formas" ? "B forma" : resource.key === "planos" ? "B plano" : "B pagar";
                await page.locator(".resource-table tbody tr").filter({ hasText: text }).first().click();
                const dialog = page.getByRole("dialog");
                assert.equal(await dialog.getByLabel("Empresa do cadastro").count(), 0, "Edição não deve permitir transferir o registro");
                if (filter) await page.getByLabel("Filtrar por empresa").evaluate((select, value) => { (select as HTMLSelectElement).value = value; select.dispatchEvent(new Event("change", { bubbles: true })); }, filter);
                await submit(dialog, b!.id, "PATCH");
            });
        }
        await navigate("Baixas");
        await scenario("Complementar: criação de recebimento usa B", async () => {
            const dialog = await create(baixasResource);
            await dialog.getByLabel("Empresa do cadastro").selectOption(b!.id);
            await dialog.getByRole("combobox", { name: "Cliente ou descrição da conta", exact: true }).click();
            await page.getByRole("option").filter({ hasText: "B receber" }).first().click();
            await choose(dialog, "Banco", "B banco");
            await choose(dialog, "Forma de pagamento", "B forma");
            await dialog.locator('input[name="valor"]').fill("1");
            await submit(dialog, b!.id, "POST");
            assert.equal(writes.at(-1)!.endpoint, "/recebimentos");
        });
        await scenario("Complementar: edição de recebimento preserva B com filtro A", async () => {
            await page.getByLabel("Filtrar por empresa").selectOption("");
            await page.locator(".resource-table tbody tr").filter({ hasText: "B receber" }).first().click();
            const dialog = page.getByRole("dialog");
            await page.getByLabel("Filtrar por empresa").evaluate((select, value) => { (select as HTMLSelectElement).value = value; select.dispatchEvent(new Event("change", { bubbles: true })); }, a!.id);
            await submit(dialog, b!.id, "PATCH");
            assert.ok(writes.at(-1)!.endpoint.startsWith("/recebimentos/"));
        });
        await navigate("Contas");
        for (const overlay of [false, true]) await scenario(`Complementar: baixa ${overlay ? "sobre detalhes" : "direta"} da conta usa B`, async () => {
            await page.getByLabel("Filtrar por empresa").selectOption("");
            const row = page.locator(".resource-table tbody tr").filter({ hasText: overlay ? "B pagar" : "B sem baixa" }).first();
            await row.locator(".settle-row-button").click();
            if (overlay) await page.getByRole("dialog").getByRole("button", { name: "Dar baixa", exact: true }).click();
            const dialog = overlay ? page.getByRole("dialog", { name: "Registrar baixa", exact: true }) : page.getByRole("dialog").last();
            await choose(dialog, "Banco", "B banco");
            await dialog.getByRole("combobox", { name: "Forma de pagamento", exact: true }).click();
            assert.equal(await page.getByRole("option", { name: "A forma", exact: true }).count(), 0);
            await page.getByRole("option", { name: "B forma", exact: true }).click();
            await dialog.getByLabel("Valor do saldo a baixar", { exact: true }).fill("1");
            await submit(dialog, b!.id, "POST");
            assert.equal(writes.at(-1)!.endpoint, `/lancamentos/${ref[b!.id]![overlay ? "pagar" : "semBaixa"]}/baixar`);
        });
        await navigate("Contas");
        await page.getByLabel("Filtrar por empresa").selectOption("");
        await scenario("Contas: troca A→B limpa cliente, descrição e plano", async () => {
            const dialog = await create(accounts);
            for (const [label, option] of [["Cliente", "A pessoa"], ["Plano de contas", "A plano"]]) await choose(dialog, label!, option!);
            await dialog.getByRole("combobox", { name: "Descrição", exact: true }).fill("Descrição A");
            await dialog.getByLabel("Empresa do cadastro").selectOption(b!.id);
            for (const name of ["Cliente", "Descrição", "Plano de contas"]) assert.equal(await dialog.getByRole("combobox", { name, exact: true }).inputValue(), "");
            for (const [label, expected, forbidden] of [["Cliente", "B pessoa", "A pessoa"], ["Plano de contas", "B plano", "A plano"], ["Descrição", "B pagar", "A pagar"]]) {
                await dialog.getByRole("combobox", { name: label!, exact: true }).click();
                const option = page.getByRole("option", { name: expected, exact: true });
                await option.waitFor();
                assert.equal(await page.getByRole("option", { name: forbidden, exact: true }).count(), 0);
                await option.click();
            }
        });
        await scenario("Contas: cadastro rápido de cliente usa empresa B", async () => {
            const dialog = await create(accounts);
            await dialog.getByLabel("Empresa do cadastro").selectOption(b!.id);
            await dialog.getByRole("combobox", { name: "Cliente", exact: true }).fill("Cliente inline novo");
            await dialog.getByRole("button", { name: "Adicionar cliente", exact: true }).click();
            const clientEditor = page.getByRole("dialog", { name: "Cadastrar cliente", exact: true });
            await clientEditor.getByRole("button", { name: "Salvar cliente", exact: true }).click();
            await clientEditor.waitFor({ state: "hidden" });
            assert.equal(writes.at(-1)!.empresa, b!.id);
            assert.equal(writes.at(-1)!.endpoint, "/pessoas");
        });
        // Os estados de visibilidade/habilitação são exercitados em cada formulário.
        await page.locator(".company-switch").click();
        await page.getByRole("checkbox", { name: "Empresa A", exact: true }).uncheck();
        await page.locator(".company-switch").click();
        for (const resource of audited) {
            await navigate(resource.title);
            await scenario(`${resource.title}: somente B marcada desabilita e grava em B`, async () => {
                const dialog = await create(resource);
                assert.ok(await dialog.getByLabel("Empresa do cadastro").isDisabled());
                assert.equal(await dialog.getByLabel("Empresa do cadastro").inputValue(), b!.id);
                await fill(resource, dialog);
                await submit(dialog, b!.id, "POST");
            });
        }
        companies.splice(0, 1);
        await page.reload();
        await page.locator(".page-heading h1").waitFor();
        for (const resource of audited) {
            await navigate(resource.title);
            await scenario(`${resource.title}: uma vinculada oculta e grava em B`, async () => {
                assert.ok(await page.getByLabel("Filtrar por empresa").isDisabled());
                const dialog = await create(resource);
                assert.equal(await dialog.getByLabel("Empresa do cadastro").count(), 0);
                await fill(resource, dialog);
                await submit(dialog, b!.id, "POST");
            });
        }
        if (errors.length) failures.push({ scenario: "erros JavaScript", error: errors.join("; ") });
        console.log(JSON.stringify({ mode: "frontend real e API simulada, sem capturas", passed, failed: failures.length, failures }, null, 2));
        if (failures.length) process.exitCode = 1;
    } finally { await browser.close(); }
}
run().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
