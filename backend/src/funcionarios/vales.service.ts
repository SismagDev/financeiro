import { rotuloForma } from "../formas_pagamento/rotulo";
import type { PoolClient } from "pg";
import { pool } from "../db";
import { listRecords, type ListQuery } from "../resources/list.service";
import { isHistoricalRecord } from "../utils/access-import";

export type DadosVale = {
    funcionario_id: string;
    forma_pagamento_id?: string | null;
    descricao: string;
    data_vale: string;
    valor: number;
};

export class ValeError extends Error {
    constructor(message: string, readonly status: number) { super(message); }
}

const listaVales = {
    table: "vales",
    fields: ["funcionario_nome", "descricao", "forma_pagamento", "data_vale", "valor", "baixado"],
    dateColumn: "data_vale",
    source: `SELECT v.id, v.empresa_id, v.funcionario_id, v.forma_pagamento_id, v.descricao, v.valor,
        (v.data_vale AT TIME ZONE 'UTC')::date AS data_vale, v.created_at, v.baixado_em,
        v.baixado_em IS NOT NULL AS baixado, f.nome AS funcionario_nome, f.ativo AS funcionario_ativo,
        ${rotuloForma("p")} AS forma_pagamento, p.ativo AS forma_ativa, b.descricao AS banco_descricao
        FROM vales v JOIN funcionarios f ON f.id = v.funcionario_id AND f.empresa_id = v.empresa_id
        LEFT JOIN formas_pagamento p ON p.id = v.forma_pagamento_id AND p.empresa_id = v.empresa_id
        LEFT JOIN bancos b ON b.id = p.banco_id AND b.empresa_id = p.empresa_id
        WHERE v.empresa_id = ANY($1::uuid[])`,
};

export function listarVales(query: ListQuery, empresas: string[], filtros: { funcionario_id?: string; baixado?: boolean }) {
    return listRecords(listaVales, query, empresas, filtros);
}

async function validarReferencias(client: PoolClient, empresa: string, dados: DadosVale, atual?: DadosVale) {
    if (dados.funcionario_id !== atual?.funcionario_id) {
        const funcionario = await client.query(
            "SELECT id FROM funcionarios WHERE empresa_id = $1 AND id = $2 AND ativo FOR SHARE", [empresa, dados.funcionario_id]);
        if (!funcionario.rowCount) throw new ValeError("Selecione um funcionário ativo desta empresa.", 400);
    }
    const forma = dados.forma_pagamento_id;
    if (forma && forma !== atual?.forma_pagamento_id) {
        if (isHistoricalRecord(empresa, "formas_pagamento", forma)) throw new ValeError("Selecione uma forma de pagamento ativa.", 400);
        const pagamento = await client.query(
            "SELECT id FROM formas_pagamento WHERE empresa_id = $1 AND id = $2 AND ativo FOR SHARE", [empresa, forma]);
        if (!pagamento.rowCount) throw new ValeError("Selecione uma forma de pagamento ativa desta empresa.", 400);
    }
}

export async function salvarVale(empresa: string, dados: DadosVale, id: string, novo: boolean) {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        let atual: (DadosVale & { baixado_em: Date | null }) | undefined;
        if (!novo) {
            const resultado = await client.query<DadosVale & { baixado_em: Date | null }>(
                "SELECT funcionario_id, forma_pagamento_id, baixado_em FROM vales WHERE empresa_id = $1 AND id = $2 FOR UPDATE", [empresa, id]);
            atual = resultado.rows[0];
            if (!atual) throw new ValeError("Vale não encontrado.", 404);
            if (atual.baixado_em) throw new ValeError("Reverta a baixa para editar este vale.", 409);
        }
        await validarReferencias(client, empresa, dados, atual);
        const valores = [empresa, dados.funcionario_id, dados.forma_pagamento_id ?? null, dados.descricao, dados.data_vale + "T00:00:00Z", dados.valor, id];
        const resultado = novo
            ? await client.query<{ id: string }>(`INSERT INTO vales (empresa_id, funcionario_id, forma_pagamento_id, descricao, data_vale, valor, id)
                VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (id) DO NOTHING RETURNING id`, valores)
            : await client.query<{ id: string }>(`UPDATE vales SET funcionario_id = $2, forma_pagamento_id = $3, descricao = $4, data_vale = $5, valor = $6
                WHERE empresa_id = $1 AND id = $7 RETURNING id`, valores);
        let salvo = resultado.rows[0];
        if (novo && !salvo) {
            const repetido = await client.query<{ id: string }>(`SELECT id FROM vales
                WHERE empresa_id = $1 AND funcionario_id = $2 AND forma_pagamento_id IS NOT DISTINCT FROM $3
                AND descricao = $4 AND data_vale = $5 AND valor = $6 AND id = $7`, valores);
            salvo = repetido.rows[0];
            if (!salvo) throw new ValeError("Identificador do vale já utilizado com outros dados.", 409);
        }
        await client.query("COMMIT");
        return salvo;
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

export async function definirBaixaVale(empresa: string, id: string, baixado: boolean) {
    const result = await pool.query<{ id: string }>(`UPDATE vales
        SET baixado_em = CASE WHEN $3 THEN COALESCE(baixado_em, CURRENT_TIMESTAMP) ELSE NULL END
        WHERE empresa_id = $1 AND id = $2 RETURNING id`, [empresa, id, baixado]);
    if (!result.rowCount) throw new ValeError("Vale não encontrado.", 404);
    return result.rows[0];
}
