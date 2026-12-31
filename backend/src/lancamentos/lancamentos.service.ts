import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "../db";
import { createSettlement, SettlementError } from "./settlement.service";
import { customInstallmentsSchema, liquidValue, validateLaunchAmounts } from "./launch-values";
import { isHistoricalRecord } from "../utils/access-import";

export type LaunchInput = {
    id?: string;
    observacoes?: string | null;
    num_doc?: string | null;
    descricao: string; valor: number; tipo: "pagar" | "receber";
    desconto?: number; acrescimo?: number;
    data_vencimento: string; competencia?: string;
    pessoa_id?: string | null; banco_id?: string | null; plano_conta_id?: string | null;
    status?: "pendente" | "parcial" | "pago" | "cancelado";
    parcelas?: number; modo_valor?: "total" | "parcela"; intervalos?: number[];
    parcelas_personalizadas?: { valor: number; data_vencimento: string }[];
    forma_pagamento_id?: string;
    tipo_caixa_diario_id?: string;
};

export function installmentCompetence(value: string, index = 0) {
    const [year, month] = value.split("-").map(Number);
    const date = new Date(0);
    date.setUTCFullYear(year!, month! - 1 + index, 1);
    return date.toISOString().slice(0, 10);
}

export async function validateLaunchPerson(client: PoolClient, empresaId: string, pessoaId: string) {
    const result = await client.query<{ ativo: boolean }>(
        "SELECT ativo FROM pessoas WHERE empresa_id = $1 AND id = $2 FOR SHARE", [empresaId, pessoaId]);
    if (!result.rowCount) throw new SettlementError("Uma referência não existe ou pertence a outra empresa");
    if (!result.rows[0]!.ativo) throw new SettlementError("Pessoa inativa. Reative o cadastro ou selecione outra pessoa para a conta.");
}

export async function createLaunches(empresaId: string, input: LaunchInput, transactionClient?: PoolClient, importId?: string) {
    const client = transactionClient ?? await pool.connect();
    try {
        if (!transactionClient) await client.query("BEGIN");
        validateLaunchAmounts(input);
        if (isHistoricalRecord(empresaId, "formas_pagamento", input.forma_pagamento_id))
            throw new SettlementError("Forma de pagamento reservada à importação");
        if (input.status === "parcial")
            throw new SettlementError("Registre a baixa para definir a situação de pagamento da conta.");
        const parcelas = input.parcelas ?? 1;
        const personalizadas = input.parcelas_personalizadas ? customInstallmentsSchema.parse(input.parcelas_personalizadas) : undefined;
        if (personalizadas && personalizadas.length !== parcelas)
            throw new SettlementError("Informe valor e vencimento para todas as parcelas");
        if (importId && parcelas !== 1) throw new SettlementError("O ID de importação exige uma conta única");
        if (input.intervalos && input.intervalos.length !== parcelas)
            throw new SettlementError("Informe um vencimento em dias para cada parcela");
        for (const [field, table] of [["pessoa_id", "pessoas"], ["banco_id", "bancos"], ["plano_conta_id", "planos_contas"]] as const) {
            if (!input[field]) continue;
            if (isHistoricalRecord(empresaId, table, input[field]) && !(transactionClient && importId))
                throw new SettlementError("Cadastro reservado à importação");
            if (field === "pessoa_id") {
                await validateLaunchPerson(client, empresaId, input[field]);
                continue;
            }
            const result = await client.query(`SELECT 1 FROM ${table} WHERE empresa_id = $1 AND id = $2${field === "plano_conta_id" ? " AND tipo IN ('ambos', $3) FOR SHARE" : ""}`,
                field === "plano_conta_id" ? [empresaId, input[field], input.tipo] : [empresaId, input[field]]);
            if (!result.rowCount) throw new SettlementError("Uma referência não existe ou pertence a outra empresa" + (field === "plano_conta_id" ? ", ou o plano é incompatível com o tipo da conta" : ""));
        }
        const totalCentavos = personalizadas ? personalizadas.reduce((sum, parcela) => sum + Math.round(parcela.valor * 100), 0)
            : Math.round(input.valor * (input.modo_valor === "parcela" ? parcelas : 1) * 100);
        const base = Math.floor(totalCentavos / parcelas);
        const split = (value: number) => {
            const cents = Math.round(value * (input.modo_valor === "parcela" ? parcelas : 1) * 100);
            return (index: number) => (Math.floor(cents / parcelas) + (index < cents % parcelas ? 1 : 0)) / 100;
        };
        const discountAt = split(input.desconto ?? 0), surchargeAt = split(input.acrescimo ?? 0);
        if (base < 1) throw new SettlementError("O valor é muito baixo para esse número de parcelas");
        const grupoId = parcelas > 1 ? randomUUID() : null;
        const dataBase = new Date(`${input.data_vencimento}T00:00:00Z`);
        const ids: string[] = [];
        for (let index = 0; index < parcelas; index++) {
            const personalizada = personalizadas?.[index];
            const due = personalizada ? new Date(`${personalizada.data_vencimento}T00:00:00Z`) : new Date(dataBase);
            if (!personalizada) due.setUTCDate(due.getUTCDate() + (input.intervalos ? input.intervalos[index]! : index * 30));
            const amount = personalizada?.valor ?? (base + (index < totalCentavos % parcelas ? 1 : 0)) / 100;
            const desconto = discountAt(index), acrescimo = surchargeAt(index);
            const net = liquidValue(validateLaunchAmounts({ valor: amount, desconto, acrescimo }));
            if (input.status === "pago" && !input.forma_pagamento_id && net > 0)
                throw new SettlementError("Registre a baixa para marcar a conta como paga.");
            const result = await client.query<{ id: string }>(
                `INSERT INTO lancamentos
                    (empresa_id, descricao, valor, tipo, data_vencimento, pessoa_id, banco_id,
                     grupo_parcelamento_id, numero_parcela, total_parcelas, competencia, plano_conta_id, status, observacoes, num_doc, desconto, acrescimo, id, tipo_caixa_diario_id)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19) ${index === 0 && input.id ? "ON CONFLICT (id, empresa_id) DO NOTHING" : ""} RETURNING id`,
                [empresaId, input.descricao, amount.toFixed(2), input.tipo, due.toISOString().slice(0, 10),
                    input.pessoa_id ?? null, input.banco_id ?? null, grupoId, grupoId ? index + 1 : null, grupoId ? parcelas : null,
                    `${installmentCompetence(input.competencia ?? input.data_vencimento, index)}T00:00:00Z`,
                    input.plano_conta_id ?? null, input.status === "cancelado" ? "cancelado" : net === 0 ? "pago" : "pendente",
                    input.observacoes ?? null, input.num_doc ?? null, desconto.toFixed(2), acrescimo.toFixed(2), importId ?? (index === 0 ? input.id : undefined) ?? randomUUID(), input.tipo_caixa_diario_id ?? null],
            );
            if (!result.rows[0]) throw new SettlementError("Conta já registrada. Consulte a listagem antes de continuar.", 409);
            const id = result.rows[0].id;
            ids.push(id);
            if (input.forma_pagamento_id && net > 0) await createSettlement(client, empresaId,
                input.tipo === "receber" ? "recebimentos" : "movimentacoes",
                { lancamentoId: id, formaPagamentoId: input.forma_pagamento_id, valor: net });
        }
        if (!transactionClient) await client.query("COMMIT");
        return parcelas > 1 ? { grupo_parcelamento_id: grupoId, parcelas, ids } : { id: ids[0] };
    } catch (error) {
        if (!transactionClient) await client.query("ROLLBACK");
        throw error;
    } finally { if (!transactionClient) client.release(); }
}

export type PendingSettlement = { id: string; banco_id?: string; forma_pagamento_id: string; valor: number; data: string; desconto?: number; acrescimo?: number };

type LaunchAmounts = { valor: string; desconto: string; acrescimo: string; status: string };

async function editedBalance(client: PoolClient, empresaId: string, id: string, previous: LaunchAmounts, changes: Parameters<typeof validateLaunchAmounts>[0]) {
    const net = liquidValue(validateLaunchAmounts(changes));
    const sums = await client.query<{ total: string }>(
        `SELECT COALESCE(SUM(valor), 0) AS total FROM (
            SELECT valor + desconto - acrescimo AS valor FROM recebimentos WHERE empresa_id = $1 AND lancamento_id = $2
            UNION ALL SELECT valor + desconto - acrescimo FROM movimentacoes WHERE empresa_id = $1 AND lancamento_id = $2
         ) baixas`, [empresaId, id]);
    const settled = Number(sums.rows[0].total);
    if (settled - net > 0.009) throw new SettlementError("O valor líquido não pode ser menor que o total já baixado", 409);
    const status = previous.status === "cancelado" || net === liquidValue(previous) ? previous.status
        : settled >= net - 0.005 ? "pago" : settled > 0 ? "parcial" : "pendente";
    return { settled, status };
}

export async function updateLaunch(empresaId: string, id: string, input: Partial<LaunchInput> & {
    baixas_pendentes?: PendingSettlement[];
    atualizar_parcelas_futuras?: boolean;
}) {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const found = await client.query<LaunchAmounts & {
            tipo: "pagar" | "receber"; plano_conta_id: string | null; pessoa_id: string | null;
            grupo_parcelamento_id: string | null; numero_parcela: number | null; total_parcelas: number | null;
        }>(
            `SELECT valor, desconto, acrescimo, tipo, status, plano_conta_id, pessoa_id, grupo_parcelamento_id, numero_parcela, total_parcelas
             FROM lancamentos WHERE empresa_id = $1 AND id = $2 FOR UPDATE`, [empresaId, id]);
        const previous = found.rows[0];
        if (!previous) throw new SettlementError("Registro não encontrado", 404);
        const { settled, status } = await editedBalance(client, empresaId, id, previous, { ...previous, ...input });
        if (settled > 0 && input.tipo && input.tipo !== previous.tipo) throw new SettlementError("Remova as baixas antes de alterar o tipo da conta", 409);
        for (const [field, table] of [["pessoa_id", "pessoas"], ["banco_id", "bancos"], ["plano_conta_id", "planos_contas"]] as const) {
            if (!input[field]) continue;
            if (isHistoricalRecord(empresaId, table, input[field])) throw new SettlementError("Cadastro reservado à importação");
            if (field === "pessoa_id") {
                if (input[field].toLowerCase() !== previous.pessoa_id) await validateLaunchPerson(client, empresaId, input[field]);
                continue;
            }
            if (field === "plano_conta_id") continue;
            if (!(await client.query(`SELECT 1 FROM ${table} WHERE empresa_id = $1 AND id = $2`, [empresaId, input[field]])).rowCount)
                throw new SettlementError("Uma referência não existe ou pertence a outra empresa");
        }
        const plan = input.plano_conta_id === undefined ? previous.plano_conta_id : input.plano_conta_id;
        if (plan && (input.plano_conta_id !== undefined || input.tipo && input.tipo !== previous.tipo)) {
            const valid = await client.query("SELECT 1 FROM planos_contas WHERE empresa_id = $1 AND id = $2 AND tipo IN ('ambos', $3) FOR SHARE",
                [empresaId, plan, input.tipo ?? previous.tipo]);
            if (!valid.rowCount) throw new SettlementError("Plano de contas inexistente ou incompatível com o tipo da conta");
        }
        const { baixas_pendentes = [], atualizar_parcelas_futuras, ...fields } = input;
        const entries = Object.entries(fields).filter(([, value]) => value !== undefined);
        entries.push(["status", status]);
        const values: unknown[] = entries.map(([, value]) => value);
        values.push(empresaId, id);
        await client.query(`UPDATE lancamentos SET ${entries.map(([field], index) => `${field} = $${index + 1}`).join(", ")}
            WHERE empresa_id = $${values.length - 1} AND id = $${values.length}`, values);
        const table = (input.tipo ?? previous.tipo) === "receber" ? "recebimentos" : "movimentacoes";
        const dateColumn = table === "recebimentos" ? "data_recebimento" : "data_movimentacao";
        for (const baixa of baixas_pendentes) {
            // O UUID da baixa permite repetir a mesma gravação após perda da resposta, sem duplicá-la.
            const existing = await client.query<{ lancamento_id: string; forma_pagamento_id: string; valor: string; desconto: string; acrescimo: string; data: string }>(
                `SELECT lancamento_id, forma_pagamento_id, valor, desconto, acrescimo, ${dateColumn}::date::text AS data FROM ${table} WHERE empresa_id = $1 AND id = $2`, [empresaId, baixa.id]);
            const saved = existing.rows[0];
            if (saved) {
                if (saved.lancamento_id !== id || saved.forma_pagamento_id !== baixa.forma_pagamento_id || saved.data !== baixa.data ||
                    ["valor", "desconto", "acrescimo"].some(key => Math.round(Number(saved[key as "valor" | "desconto" | "acrescimo"]) * 100) !== Math.round(Number(baixa[key as "valor" | "desconto" | "acrescimo"] ?? 0) * 100)))
                    throw new SettlementError("Uma baixa desta tentativa já foi gravada com outros dados. Reabra a conta para conferir.", 409);
                continue;
            }
            await createSettlement(client, empresaId, table, { id: baixa.id, lancamentoId: id, formaPagamentoId: baixa.forma_pagamento_id,
                bancoId: baixa.banco_id, valor: baixa.valor, data: baixa.data, desconto: baixa.desconto, acrescimo: baixa.acrescimo });
        }
        if (atualizar_parcelas_futuras && input.valor !== undefined && input.valor !== Number(previous.valor) &&
            previous.grupo_parcelamento_id && previous.numero_parcela && previous.total_parcelas &&
            previous.numero_parcela < previous.total_parcelas) {
            const future = await client.query<LaunchAmounts & { id: string }>(
                `SELECT id, valor, desconto, acrescimo, status FROM lancamentos
                 WHERE empresa_id = $1 AND grupo_parcelamento_id = $2 AND numero_parcela > $3
                   AND status IN ('pendente', 'parcial') AND valor <> $4
                 ORDER BY numero_parcela, id FOR UPDATE`,
                [empresaId, previous.grupo_parcelamento_id, previous.numero_parcela, input.valor]);
            for (const installment of future.rows) {
                const { status } = await editedBalance(client, empresaId, installment.id, installment, { ...installment, valor: input.valor });
                await client.query("UPDATE lancamentos SET valor = $1, status = $2 WHERE empresa_id = $3 AND id = $4",
                    [input.valor, status, empresaId, installment.id]);
            }
        }
        await client.query("COMMIT");
        return { id };
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
}

