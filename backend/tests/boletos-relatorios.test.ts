import assert from "node:assert/strict";
import { test } from "node:test";
import { lerBoleto } from "../../frontend/src/utils/boleto";
import { buildReport, reportCsv } from "../../frontend/src/utils/reports";

test("boleto de cobrança valida a linha e o código de barras, com os dois ciclos de vencimento", () => {
    const linha = "03399.77779 29900.000000 04751.101017 1 10000000002990";
    const esperado = { banco: "033", valor: 29.9, vencimentos: ["2025-02-22", "2000-07-03"] };
    assert.deepEqual(lerBoleto(linha), esperado);
    assert.deepEqual(lerBoleto("03391100000000029909777729900000000475110101"), esperado);
    assert.throws(() => lerBoleto(linha.replace("77779", "77778")), /Código inválido/);
    assert.throws(() => lerBoleto(linha.replace("101017 1", "101017 2")), /Código inválido/);
    assert.throws(() => lerBoleto("texto " + linha), /somente os números/);
});

test("arrecadação valida os blocos e a barra em módulo 10 ou 11 e distingue valor de referência", () => {
    const esperado = { banco: null, valor: 12.34, vencimentos: [] };
    assert.deepEqual(lerBoleto("836100000006 123401234562 789012345672 890123456786"), esperado);
    assert.deepEqual(lerBoleto("838000000009 123401234563 789012345675 890123456785"), esperado);
    assert.deepEqual(lerBoleto("837900000006 123401234562 789012345672 890123456786"), { ...esperado, valor: null });
    assert.throws(() => lerBoleto("838000000009 123401234563 789012345675 890123456786"), /Código inválido/);
});

test("relatório sintético preserva empresa, entradas e saídas e o CSV trata texto e centavos", () => {
    const empresas = [{ id: "a", nome: "Loja", perfil: "comum" }, { id: "b", nome: "Loja", perfil: "comum" }];
    const comum = { instituicao: "Banco", forma_pagamento: "Pix" };
    const rows = [
        { ...comum, empresa_id: "a", valor: 0.2 },
        { ...comum, empresa_id: "a", valor: -0.1 },
        { ...comum, empresa_id: "b", valor: 100 },
    ];
    const caixa = buildReport("caixa", rows, empresas, new URLSearchParams("data_inicial=2026-01-01"), true);
    assert.deepEqual(caixa.rows, [["Loja", "Banco", "Pix", 0.2, 0.1, 0.1], ["Loja", "Banco", "Pix", 100, 0, 100]]);
    const contas = buildReport("lancamentos", [{ empresa_id: "a", tipo: "pagar", valor: "10.99", desconto: "0.01", saldo: "2.47",
        descricao: ' =1+1; "texto"', data_vencimento: "2026-09-15T00:00:00.000Z" }], empresas.slice(0, 1), new URLSearchParams({ tipo: "pagar" }), false);
    assert.equal(contas.title, "Listagem de Contas a Pagar");
    assert.match(reportCsv(contas), /"15\/09\/2026"/);
    assert.match(reportCsv(contas), /"' =1\+1; ""texto"""/);
    assert.ok(reportCsv(contas).endsWith('"10,98";"2,47"'));
});

test("relatórios imprimem os nomes das referências e deixam vazias as que não têm descrição", () => {
    const query = new URLSearchParams();
    const ids = { empresa_id: "id-empresa", pessoa_id: "id-pessoa", banco_id: "id-banco", forma_pagamento_id: "id-forma" };
    const named = { ...ids, pessoa_nome: "Lúcia Santos", banco_descricao: "Banco São Jorge", forma_pagamento_descricao: "Cartão débito" };
    for (const kind of ["lancamentos", "baixas", "caixa"] as const) {
        const report = buildReport(kind, [named, ids], [], query, false);
        const cell = (row: number, label: string) => report.rows[row][report.columns.findIndex(column => column.label === label)];
        assert.equal(cell(0, "Pessoa"), "Lúcia Santos");
        assert.equal(cell(0, "Instituição"), "Banco São Jorge");
        assert.equal(cell(1, "Empresa"), "");
        assert.equal(cell(1, "Pessoa"), "");
        assert.equal(cell(1, "Instituição"), "");
        if (kind !== "lancamentos") {
            assert.equal(cell(0, "Forma de pagamento"), "Cartão débito");
            assert.equal(cell(1, "Forma de pagamento"), "");
        }
        for (const id of Object.values(ids)) assert.ok(!reportCsv(report).includes(id));
    }
    const cash = buildReport("caixa", [{ ...named, instituicao: "Caixa físico", valor: 12 }], [], query, true);
    assert.deepEqual(cash.rows[0].slice(1, 3), ["Caixa físico", "Cartão débito"]);
});
