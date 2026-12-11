// Validação visual direcionada: API simulada, nenhuma escrita real.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
async function run() {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    const base = process.env.AUDIT_FRONTEND_URL || "http://127.0.0.1:5188";
    const company = "11111111-1111-4111-8111-111111111111";
    const pages = [["/", "Visão geral"], ["/caixa", "Gestão de caixa"], ["/lancamentos", "Contas"],
        ["/pessoas", "Pessoas"], ["/funcionarios", "Funcionários"], ["/bancos", "Bancos"],
        ["/formas-pagamento", "Formas de pagamento"], ["/planos-contas", "Planos de contas"],
        ["/tipos-caixa-diario", "Tipos de caixa diário"], ["/baixas", "Baixas"], ["/vales", "Vales"],
        ["/conciliacao", "Conciliação Financeira"]];
    let admin = false;
    const rows = ["pendente", "pago"].map((status, index) => ({ id: `conta-${index}`, empresa_id: company, numero: index + 1, descricao: "Descrição longa da conta com documento e vencimento", pessoa_id: `22222222-2222-4222-8222-22222222222${index}`, pessoa_nome: index ? null : "Cliente para conferir largura", plano_conta_descricao: "Serviços e manutenção", tipo: "receber", valor: 100, saldo: index ? 0 : 100, status, data_vencimento: "2026-11-11", data_ultima_baixa: index ? "2026-11-11" : null, quantidade_baixas: index, num_doc: "DOC-123456" }));
    const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin === new URL(base).origin) return route.continue();
        if (url.pathname === "/auth/me") return route.fulfill({ json: { data: { id: "audit", email: "audit@invalid", role: admin ? "admin" : "comum" } } });
        if (url.pathname === "/empresas") return route.fulfill({ json: { data: [{ id: company, nome: "Empresa teste", perfil: "comum", licenca_status: "ativa" }] } });
        if (url.searchParams.has("resumo")) return route.fulfill({ json: { data: { overdue: 0, automaticOverdue: 0, overdueRows: [], rows, flowRows: [], pagar: 0, receber: 100, totalPaid: 100 } } });
        if (url.pathname === "/conciliacao/dados") return route.fulfill({ json: {
            bancos: [], formas: [], planos: [], locais: [], adquirentes: [], ultima_operacao: null,
            config: { dias_tolerancia: 3, tolerancia_centavos: 1, confirmar_lote: false, mapeamentos: {}, contratos: [] },
        } });
        if (url.pathname === "/conciliacao/") return route.fulfill({ json: {
            movimentos: [], financeiros: [], sugestoes: {}, indicadores: { total: 0, conciliados: 0, pendentes: 0, pendente_centavos: "0", revisao: 0 },
        } });
        if (url.pathname.startsWith("/conciliacao/")) return route.fulfill({ json: url.pathname.endsWith("/resumo") ? {} : [] });
        const generic = { id: "cadastro", empresa_id: company, nome: "Cadastro com nome longo para conferir a rolagem horizontal", descricao: "Cadastro de conferência", documento: "12345678901", celular: "11999999999", endereco: "Endereço para conferir a rolagem", responsavel_nome: "Responsável do cadastro", cliente: true, fornecedor: true, ativo: url.pathname !== "/formas-pagamento" };
        return route.fulfill({ json: { data: url.pathname === "/lancamentos" ? rows : url.pathname.startsWith("/admin") || ["/caixa", "/movimentacoes", "/vales"].includes(url.pathname) ? [] : [generic], meta: { total: 2, pagina: 1, paginas: 1 }, saldo_atual: 0 } });
    });
    const output = process.env.AUDIT_OUTPUT;
    if (output) await mkdir(output, { recursive: true });
    const menu = page.locator("#main-navigation");
    const menuIcon = (name: string) =>
        menu.getByRole("button", { name, exact: true, includeHidden: true }).locator("svg").innerHTML();
    try {
        for (const width of [1920, 390]) {
            await page.setViewportSize({ width, height: width === 390 ? 844 : 1080 });
            for (const [path, title] of pages) {
                await page.goto(base + path);
                await page.locator(".page-content").waitFor();
                await page.waitForFunction(() => !document.querySelector(".table-loading, .full-loader"));
                assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, path);
                const heading = page.locator(".page-heading h1");
                await heading.waitFor();
                assert.equal(await heading.locator("svg").innerHTML(), await menuIcon(title), `${title}: mesmo ícone no cabeçalho e no menu`);
                if (path === "/") {
                    const people = page.locator(".recent-panel tbody td:nth-child(2)");
                    await people.first().waitFor({ state: "attached" });
                    assert.deepEqual(await people.allTextContents(), ["Cliente para conferir largura", "—"], "Pessoa usa o nome já presente no resumo");
                    for (const [shortcut, destination] of [["Nova conta", "Contas"], ["Cadastrar pessoa", "Pessoas"],
                        ["Ver gestão de caixa", "Gestão de caixa"], ["Registrar baixa", "Baixas"]]) {
                        const icon = page.locator(".quick-link").filter({ hasText: shortcut }).locator("svg");
                        assert.equal(await icon.innerHTML(), await menuIcon(destination), `${shortcut}: mesmo ícone do menu`);
                    }
                    const newAccount = page.locator(".page-heading").getByRole("button", { name: "Nova conta", exact: true });
                    assert.equal(await newAccount.locator("svg").innerHTML(), await menuIcon("Contas"));
                    if (output) await page.locator(".quick-panel").screenshot({ path: `${output}/atalhos-${width}.png` });
                    if (width === 390) await page.getByRole("button", { name: "Abrir navegação", exact: true }).click();
                    const baixas = page.getByRole("button", { name: "Baixas", exact: true });
                    await baixas.waitFor();
                    const items = await page.locator("#main-navigation .nav-item").evaluateAll(buttons =>
                        buttons.map(button => ({ label: button.getAttribute("aria-label"), icon: button.querySelector("svg")?.innerHTML })));
                    const icons = new Map<string, string | null>();
                    for (const item of items) {
                        assert.ok(item.icon, `Ícone ausente em ${item.label}`);
                        assert.ok(!icons.has(item.icon), `Ícone repetido em ${icons.get(item.icon)} e ${item.label}`);
                        icons.set(item.icon, item.label);
                    }
                    const icon = await baixas.locator("svg").innerHTML();
                    await baixas.click();
                    const heading = page.getByRole("heading", { name: "Baixas", exact: true });
                    await heading.waitFor();
                    assert.equal(await heading.locator("svg").innerHTML(), icon);
                    if (width === 390) await page.getByRole("button", { name: "Fechar navegação", exact: true }).waitFor({ state: "hidden" });
                }
                if (width === 1920) {
                    const ratio = await page.evaluate(() => document.querySelector(".page-content")!.getBoundingClientRect().width / document.querySelector(".main-area")!.getBoundingClientRect().width);
                    assert.ok(ratio > .99, `${path}: largura global ${ratio}`);
                }
                if (path === "/lancamentos") {
                    const label = page.locator(".balance-cell small").filter({ hasText: "Quitação:" });
                    await label.scrollIntoViewIfNeeded();
                    assert.match(await label.innerText(), /Quitação: 11\/11\/2026/);
                    assert.equal(await label.evaluate(el => el.scrollWidth > el.clientWidth + 1), false, "data sem corte horizontal");
                    if (width === 1920) {
                        const buttons = await page.locator(".launch-actions > .settle-row-button").evaluateAll(elements => elements.map(el => el.getBoundingClientRect().left));
                        assert.ok(Math.abs(buttons[0] - buttons[1]) < 1, "Baixa e Detalhes começam na mesma posição");
                    }
                    if (output) await page.screenshot({ path: `${output}/quitacao-${width}.png` });
                    const row = page.locator(".resource-lancamentos tbody tr").first();
                    const actions = row.getByRole("button", { name: /^Ações da conta:/ });
                    if (width === 390) await actions.click();
                    const settle = width === 390 ? page.getByRole("menuitem", { name: "Registrar recebimento", exact: true })
                        : row.getByTitle("Registrar recebimento", { exact: true });
                    const settlementIcon = await menuIcon("Baixas");
                    assert.equal(await settle.locator("svg").innerHTML(), settlementIcon);
                    await settle.click();
                    const editor = page.getByRole("dialog", { name: "Cadastro", exact: true });
                    assert.equal(await editor.getByRole("button", { name: "Confirmar baixa", exact: true }).locator("svg").innerHTML(), settlementIcon);
                    await editor.getByRole("button", { name: "Cancelar", exact: true }).click();

                    await row.locator(".account-description-text").click();
                    assert.equal(await editor.getByRole("button", { name: "Dar baixa", exact: true }).locator("svg").innerHTML(), settlementIcon);
                    assert.notEqual(await editor.getByRole("button", { name: "Salvar alterações", exact: true }).locator("svg").innerHTML(), settlementIcon);
                    await editor.getByRole("button", { name: "Cancelar", exact: true }).click();

                    if (width === 390) await actions.click();
                    else await row.hover();
                    const remove = width === 390 ? page.getByRole("menuitem", { name: "Excluir conta", exact: true })
                        : row.getByRole("button", { name: "Excluir registro", exact: true });
                    const deleteIcon = await remove.locator("svg").innerHTML();
                    await remove.click();
                    const confirmation = page.getByRole("dialog", { name: "Excluir registro", exact: true });
                    assert.equal(await confirmation.getByRole("button", { name: "Excluir registro", exact: true }).locator("svg").innerHTML(), deleteIcon);
                    await confirmation.getByRole("button", { name: "Cancelar", exact: true }).click();
                }
                if (!["/", "/caixa", "/lancamentos", "/vales", "/conciliacao"].includes(path)) {
                    const trash = page.locator(".resource-table:not(.resource-lancamentos) tbody .row-delete").first();
                    if (await trash.count()) {
                        await page.locator(".resource-table tbody tr").first().hover();
                        const wrap = page.locator(".list-panel .table-wrap");
                        for (const end of [false, true]) {
                            await wrap.evaluate((el, end) => { el.scrollLeft = end ? el.scrollWidth : 0; }, end);
                            const bounds = await wrap.boundingBox(), button = await trash.boundingBox();
                            assert.ok(bounds && button && button.x >= bounds.x && button.x + button.width <= bounds.x + bounds.width + 1, `${path}: lixeira na borda visível`);
                        }
                        const appearance = await page.locator("td.delete-actions").first().evaluate(el => {
                            const button = el.querySelector("button")!;
                            const cell = el.getBoundingClientRect(), icon = button.getBoundingClientRect();
                            return { width: cell.width, left: icon.left - cell.left, right: cell.right - icon.right,
                                background: getComputedStyle(el).backgroundColor,
                                siblingBackground: getComputedStyle(el.parentElement!.querySelector("td")!).backgroundColor };
                        });
                        assert.ok(appearance.width <= 45 && appearance.width >= 44, `reserva compacta: ${appearance.width}`);
                        assert.ok(Math.abs(appearance.left - appearance.right) < 1, "padding simétrico");
                        assert.equal(appearance.background, appearance.siblingBackground, "fundo acompanha o hover da linha");
                        await page.mouse.move(2, 2);
                        await trash.focus();
                        const focused = await trash.evaluate(el => [getComputedStyle(el.parentElement!).backgroundColor, getComputedStyle(el.closest("tr")!.querySelector("td")!).backgroundColor]);
                        assert.equal(focused[0], focused[1], "fundo acompanha o foco da linha");
                    }
                    await page.locator(".list-heading .button-primary").click();
                    const dialog = page.getByRole("dialog"); await dialog.locator(".form-grid").waitFor();
                    assert.equal(await dialog.evaluate(el => el.scrollWidth > el.clientWidth + 1), false);
                    await dialog.getByRole("button", { name: "Cancelar", exact: true }).click();
                }
            }
        }
        admin = true;
        for (const width of [1920, 390]) {
            await page.setViewportSize({ width, height: 1080 }); await page.reload();
            await page.locator(".admin-page").waitFor();
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        }
        assert.deepEqual(errors, []);
        console.log("OK: ícones dos 12 cabeçalhos e atalhos conferidos no desktop/celular, largura global, formulários, quitação e área administrativa.");
    } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
