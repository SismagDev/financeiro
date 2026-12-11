import type { PoolClient } from "pg";
import { randomUUID } from "node:crypto";
import { adjustmentSchema, liquidValue, validateLaunchAmounts, type SettlementAdjustments, type SettlementConfirmation } from "./launch-values";
import { isHistoricalRecord } from "../utils/access-import";

export type SettlementKind = "movimentacoes" | "recebimentos";
type SettlementConfig = { table: SettlementKind; launchType: "pagar" | "receber"; dateColumn: "data_movimentacao" | "data_recebimento" };

type SettlementInput = SettlementConfirmation & SettlementAdjustments & { id?: string; bancoId?: string; lancamentoId: string; formaPagamentoId: string; valor: number; data?: string };
type SettlementPatch = SettlementConfirmation & { bancoId?: string; formaPagamentoId?: string; valor?: number; data?: string };

export class SettlementError extends Error {
    constructor(message: string, readonly status = 400) { super(message); }
}

function configFor(table: SettlementKind): SettlementConfig {
    return table === "movimentacoes"
        ? { table, launchType: "pagar", dateColumn: "data_movimentacao" }
        : { table, launchType: "receber", dateColumn: "data_recebimento" };
}

async function findLaunch(client: PoolClient, empresaId: string, lancamentoId: string, config: SettlementConfig) {
    const result = await client.query<{ valor: string; desconto: string; acrescimo: string; tipo: "pagar" | "receber"; status: string }>(
        "SELECT valor, desconto, acrescimo, tipo, status FROM lancamentos WHERE empresa_id = $1 AND id = $2 FOR UPDATE",
        [empresaId, lancamentoId],
    );
    const lancamento = result.rows[0];
    if (!lancamento) throw new SettlementError("Lançamento não encontrado", 404);
    if (lancamento.tipo !== config.launchType) throw new SettlementError("O tipo do lançamento é incompatível com esta operação", 409);
    if (lancamento.status === "cancelado") throw new SettlementError("Não é possível dar baixa em um lançamento cancelado", 409);
    return lancamento;
}

async function validatePaymentForm(client: PoolClient, empresaId: string, formaPagamentoId: string, source?: "importacao", bancoId?: string) {
    const historical = isHistoricalRecord(empresaId, "formas_pagamento", formaPagamentoId);
    if (historical && source !== "importacao") throw new SettlementError("Forma de pagamento reservada à importação");
    const result = await client.query(
        `SELECT 1 FROM formas_pagamento WHERE empresa_id = $1 AND id = $2${historical ? "" : " AND ativo = TRUE"}${bancoId ? " AND banco_id = $3 AND EXISTS (SELECT 1 FROM bancos b WHERE b.empresa_id = $1 AND b.id = $3)" : ""}`,
        bancoId ? [empresaId, formaPagamentoId, bancoId] : [empresaId, formaPagamentoId],
    );
    if (!result.rowCount) throw new SettlementError(bancoId ? "Forma de pagamento não encontrada, inativa ou incompatível com o banco e a empresa" : "Forma de pagamento não encontrada ou inativa");
}

async function ensureValueFits(
    client: PoolClient,
    empresaId: string,
    lancamentoId: string,
    launch: { valor: string; desconto: string; acrescimo: string },
    value: number,
    config: SettlementConfig,
    ignoredId?: string,
    confirmation: SettlementConfirmation = {},
) {
    const result = await client.query<{ total: string }>(
        `SELECT COALESCE(SUM(valor), 0) + COALESCE(SUM(desconto), 0) - COALESCE(SUM(acrescimo), 0) AS total FROM ${config.table}
         WHERE empresa_id = $1 AND lancamento_id = $2 AND ($3::uuid IS NULL OR id <> $3)`,
        [empresaId, lancamentoId, ignoredId ?? null],
    );
    const total = Number(result.rows[0].total);
    const remainingCents = Math.max(0, Math.round(liquidValue(launch) * 100) - Math.round(total * 100));
    const extraCents = Math.max(0, Math.round(value * 100) - remainingCents);
    if (confirmation.acrescimo_confirmado !== undefined || confirmation.saldo_confirmado !== undefined) {
        if (confirmation.acrescimo_confirmado === undefined || confirmation.saldo_confirmado === undefined || extraCents <= 0 ||
            Math.round(confirmation.saldo_confirmado * 100) !== remainingCents || Math.round(confirmation.acrescimo_confirmado * 100) !== extraCents)
            throw new SettlementError("O saldo foi alterado. Confira e confirme novamente o acréscimo antes de dar baixa.", 409);
        const surcharge = (Math.round(Number(launch.acrescimo || 0) * 100) + extraCents) / 100;
        validateLaunchAmounts({ ...launch, acrescimo: surcharge });
        await client.query("UPDATE lancamentos SET acrescimo = $1 WHERE empresa_id = $2 AND id = $3", [surcharge.toFixed(2), empresaId, lancamentoId]);
    } else if (extraCents > 0) throw new SettlementError(`O valor informado é maior que o saldo de ${(remainingCents / 100).toFixed(2)}`, 409);
}

async function refreshLaunchStatus(client: PoolClient, empresaId: string, lancamentoId: string, config: SettlementConfig) {
    const launchResult = await client.query<{ valor: string; desconto: string; acrescimo: string; status: string }>(
        "SELECT valor, desconto, acrescimo, status FROM lancamentos WHERE empresa_id = $1 AND id = $2 FOR UPDATE",
        [empresaId, lancamentoId],
    );
    const launch = launchResult.rows[0];
    if (!launch || launch.status === "cancelado") return { status: launch?.status ?? "pendente", saldo: 0 };
    const sumResult = await client.query<{ total: string }>(
        `SELECT COALESCE(SUM(valor), 0) + COALESCE(SUM(desconto), 0) - COALESCE(SUM(acrescimo), 0) AS total FROM ${config.table} WHERE empresa_id = $1 AND lancamento_id = $2`,
        [empresaId, lancamentoId],
    );
    const total = Number(sumResult.rows[0].total);
    const value = liquidValue(launch);
    const status = total >= value - 0.005 ? "pago" : total > 0 ? "parcial" : "pendente";
    await client.query("UPDATE lancamentos SET status = $1 WHERE empresa_id = $2 AND id = $3", [status, empresaId, lancamentoId]);
    return { status, saldo: Math.max(0, Math.round((value - total) * 100) / 100) };
}

export async function createSettlement(client: PoolClient, empresaId: string, table: SettlementKind, input: SettlementInput, source?: "importacao") {
    const config = configFor(table);
    const launch = await findLaunch(client, empresaId, input.lancamentoId, config);
    await validatePaymentForm(client, empresaId, input.formaPagamentoId, source, input.bancoId);
    if (!Number.isFinite(input.valor) || input.valor <= 0) throw new SettlementError("Informe um valor de baixa positivo");
    const desconto = adjustmentSchema.parse(input.desconto ?? 0);
    const acrescimo = adjustmentSchema.parse(input.acrescimo ?? 0);
    // O caixa registra o valor efetivo; o saldo da conta é abatido pelo principal quitado.
    const principal = liquidValue({ valor: input.valor, desconto: acrescimo, acrescimo: desconto });
    if (principal <= 0 || desconto > principal) throw new SettlementError("Confira o valor do saldo e os ajustes da baixa");
    if ((desconto > 0 || acrescimo > 0) && (input.acrescimo_confirmado !== undefined || input.saldo_confirmado !== undefined))
        throw new SettlementError("Informe os ajustes da baixa sem a confirmação de acréscimo anterior");
    await ensureValueFits(client, empresaId, input.lancamentoId, launch, principal, config, undefined, input);
    const result = await client.query<{ id: string }>(
        `INSERT INTO ${config.table} (empresa_id, lancamento_id, forma_pagamento_id, valor, ${config.dateColumn}, desconto, acrescimo, id)
         VALUES ($1, $2, $3, $4, COALESCE($5::date, CURRENT_DATE), $6, $7, $8) ${input.id ? "ON CONFLICT (id, empresa_id) DO NOTHING" : ""} RETURNING id`,
        [empresaId, input.lancamentoId, input.formaPagamentoId, input.valor.toFixed(2), input.data ?? null, desconto.toFixed(2), acrescimo.toFixed(2), input.id ?? randomUUID()],
    );
    if (!result.rows[0]) throw new SettlementError("Baixa já registrada. Consulte o histórico da conta.", 409);
    const launchStatus = await refreshLaunchStatus(client, empresaId, input.lancamentoId, config);
    return { id: result.rows[0].id, ...launchStatus };
}

export async function updateSettlement(client: PoolClient, empresaId: string, table: SettlementKind, id: string, input: SettlementPatch) {
    const config = configFor(table);
    const existingResult = await client.query<{ lancamento_id: string; forma_pagamento_id: string; valor: string; desconto: string; acrescimo: string; data: string }>(
        `SELECT lancamento_id, forma_pagamento_id, valor, desconto, acrescimo, ${config.dateColumn}::text AS data
         FROM ${config.table} WHERE empresa_id = $1 AND id = $2 FOR UPDATE`,
        [empresaId, id],
    );
    const existing = existingResult.rows[0];
    if (!existing) throw new SettlementError("Registro não encontrado", 404);
    if (isHistoricalRecord(empresaId, "formas_pagamento", existing.forma_pagamento_id))
        throw new SettlementError("Baixa histórica reservada à importação", 409);
    const launch = await findLaunch(client, empresaId, existing.lancamento_id, config);
    const value = input.valor ?? Number(existing.valor);
    const paymentFormId = input.formaPagamentoId ?? existing.forma_pagamento_id;
    await validatePaymentForm(client, empresaId, paymentFormId, undefined, input.bancoId);
    if (!Number.isFinite(value) || value <= 0) throw new SettlementError("Informe um valor de baixa positivo");
    const principal = liquidValue({ valor: value, desconto: existing.acrescimo, acrescimo: existing.desconto });
    if (principal <= 0 || Number(existing.desconto || 0) > principal) throw new SettlementError("Confira o valor e os ajustes originais desta baixa");
    await ensureValueFits(client, empresaId, existing.lancamento_id, launch, principal, config, id, input);
    const result = await client.query<{ id: string }>(
        `UPDATE ${config.table} SET forma_pagamento_id = $1, valor = $2, ${config.dateColumn} = COALESCE($3::date, ${config.dateColumn})
         WHERE empresa_id = $4 AND id = $5 RETURNING id`,
        [paymentFormId, value.toFixed(2), input.data ?? null, empresaId, id],
    );
    await refreshLaunchStatus(client, empresaId, existing.lancamento_id, config);
    return result.rows[0].id;
}

export async function deleteSettlement(client: PoolClient, empresaId: string, table: SettlementKind, id: string) {
    const config = configFor(table);
    const existingResult = await client.query<{ lancamento_id: string }>(
        `SELECT lancamento_id FROM ${config.table} WHERE empresa_id = $1 AND id = $2 FOR UPDATE`,
        [empresaId, id],
    );
    const existing = existingResult.rows[0];
    if (!existing) throw new SettlementError("Registro não encontrado", 404);
    const result = await client.query<{ id: string }>(
        `DELETE FROM ${config.table} WHERE empresa_id = $1 AND id = $2 RETURNING id`,
        [empresaId, id],
    );
    await refreshLaunchStatus(client, empresaId, existing.lancamento_id, config);
    return result.rows[0].id;
}




