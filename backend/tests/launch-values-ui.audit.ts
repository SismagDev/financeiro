// Opt-in: frontend local em execução; somente API simulada no navegador.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import { randomUUID } from "node:crypto";

async function run() {
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
    const company = randomUUID(), accountId = randomUUID(), formId = randomUUID(), historicalFormId = randomUUID();
    const due = new Date().toISOString().slice(0, 7) + "-28";
    const account = { id: accountId, empresa_id: company, numero: 1, descricao: "Conta com ajustes", tipo: "receber", valor: 100, desconto: 10, acrescimo: 5, saldo: 55, status: "parcial", quantidade_baixas: 1, data_vencimento: due, competencia: due.slice(0, 7) + "-01", grupo_parcelamento_id: randomUUID(), numero_parcela: 3, total_parcelas: 10 };
    const lastInstallment = { ...account, id: randomUUID(), numero: 2, numero_parcela: 10, descricao: "Última parcela" };
    const historical = { id: randomUUID(), empresa_id: company, lancamento_id: accountId, origem: "recebimentos", natureza: "Recebimento",
        forma_pagamento_id: historicalFormId, forma_pagamento_descricao: "Baixa histórica", valor: 40, data_recebimento: due, data_baixa: due };
    let saved: Record<string, unknown> | undefined;
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", async route => {
        const request = route.request(), url = new URL(request.url()), path = url.pathname;
        if (request.resourceType() === "document") return route.continue();
        const list = (data: object[]) => route.fulfill({ json: { data, meta: { total: data.length, pagina: 1, paginas: 1 } } });
        if (path === "/auth/me") return route.fulfill({ json: { data: { id: "audit", nome: "Teste", email: "audit@invalid", role: "comum" } } });
        if (path === "/empresas") return route.fulfill({ json: { data: [{ id: company, nome: "Empresa teste", perfil: "comum", licenca_status: "ativa" }] } });
        if ([accountId, lastInstallment.id].some(id => path === "/lancamentos/" + id) && request.method() === "PATCH") {
            saved = request.postDataJSON();
            const target = path.endsWith(accountId) ? account : lastInstallment;
            Object.assign(target, saved);
            target.saldo = target.valor - target.desconto + target.acrescimo - historical.valor;
            return route.fulfill({ json: { id: target.id } });
        }
        if (path === "/lancamentos" && url.searchParams.has("resumo")) return route.fulfill({ json: { data: {
            rows: [account], overdueRows: [], flowRows: [], overdue: 0, pagar: 0, receber: 55, totalPaid: 40,
        } } });
        if (path === "/lancamentos/" + accountId) return route.fulfill({ json: { data: account } });
        if (path === "/lancamentos/" + lastInstallment.id) return route.fulfill({ json: { data: lastInstallment } });
        if (path === "/lancamentos") return list([account, lastInstallment]);
        if (path === "/formas-pagamento") return list([{ id: formId, empresa_id: company, descricao: "Pix", tipo: "pix", ativo: true }]);
        if (path === "/recebimentos" || path === "/movimentacoes" && url.searchParams.has("unificadas")) return list([historical]);
        if (["/caixa", "/movimentacoes", "/pessoas", "/bancos", "/planos-contas"].includes(path)) return list([]);
        return route.continue();
    });
    const output = process.env.AUDIT_OUTPUT_DIR;
    try {
        await page.goto(process.env.AUDIT_FRONTEND_URL || "http://127.0.0.1:5174");
        await page.getByRole("button", { name: "Contas", exact: true }).click();
        const row = page.locator("tbody tr").filter({ hasText: "Conta com ajustes" });
        await row.waitFor();
        assert.match(await row.innerText(), /95,00/);
        assert.match(await row.innerText(), /55,00/);
        await row.getByTitle("Detalhes das baixas", { exact: true }).click();
        let dialog = page.getByRole("dialog");
        assert.match(await dialog.locator(".account-value-summary").innerText(), /Valor original[\s\S]*100,00[\s\S]*Desconto[\s\S]*10,00[\s\S]*Acréscimo[\s\S]*5,00[\s\S]*Valor líquido[\s\S]*95,00/);
        await dialog.getByText("Baixa histórica", { exact: true }).waitFor();
        assert.match(await dialog.locator("tbody").innerText(), /Baixa histórica/);
        assert.equal((await dialog.locator("tbody").innerText()).includes(historicalFormId.slice(0, 8)), false);
        if (output) { await mkdir(output, { recursive: true }); await page.screenshot({ path: output + "/detalhes-desktop.png", animations: "disabled" }); }
        await dialog.locator(".modal-head .icon-button").click();
        await row.click(); dialog = page.locator(".account-edit-modal");
        assert.equal(await dialog.locator('input[name="valor"]').inputValue(), "100");
        assert.equal(await dialog.locator('input[name="desconto"]').inputValue(), "10");
        const liquid = dialog.getByLabel("Valor líquido", { exact: true });
        assert.equal(Number(await liquid.inputValue()), 95);
        await liquid.fill("90");
        assert.equal(await dialog.locator('input[name="valor"]').inputValue(), "95");
        await page.setViewportSize({ width: 390, height: 844 });
        if (output) await page.screenshot({ path: output + "/edicao-mobile.png", animations: "disabled" });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
        const save = dialog.getByRole("button", { name: /Salvar alterações/ });
        const confirm = page.getByRole("dialog", { name: "Alterar valor das parcelas futuras?" });
        await save.click();
        assert.match(await confirm.innerText(), /95,00/);
        assert.equal(await confirm.evaluate(element => element.scrollWidth > element.clientWidth), false);
        await page.keyboard.press("Escape");
        await confirm.waitFor({ state: "hidden" });
        assert.equal(saved, undefined);
        await save.click();
        await confirm.getByRole("button", { name: "Salvar só esta" }).click();
        await dialog.waitFor({ state: "hidden" });
        assert.equal(saved?.valor, 95); assert.equal(saved?.desconto, 10); assert.equal(saved?.acrescimo, 5);
        assert.equal(saved?.atualizar_parcelas_futuras, undefined);
        await page.setViewportSize({ width: 1440, height: 1100 });
        await row.click();
        await save.click();
        await dialog.waitFor({ state: "hidden" });
        assert.equal(saved?.valor, 95); assert.equal(saved?.atualizar_parcelas_futuras, undefined);
        await row.click();
        await liquid.fill("115");
        await save.click();
        await confirm.getByRole("button", { name: "Alterar parcelas futuras" }).click();
        await dialog.waitFor({ state: "hidden" });
        assert.equal(saved?.valor, 120); assert.equal(saved?.atualizar_parcelas_futuras, true);
        await page.locator("tbody tr").filter({ hasText: "Última parcela" }).click();
        await liquid.fill("125");
        await save.click();
        await dialog.waitFor({ state: "hidden" });
        assert.equal(saved?.valor, 130); assert.equal(saved?.atualizar_parcelas_futuras, undefined);
        await page.getByRole("button", { name: "Baixas", exact: true }).click();
        await page.locator("tbody tr").filter({ hasText: "Baixa histórica" }).waitFor();
        assert.deepEqual(errors, []);
        console.log("PASS: valores, baixas, edição, confirmação das parcelas futuras e layout móvel.");
    } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
