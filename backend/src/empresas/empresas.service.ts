import { pool } from "../db";

export async function updateCompanySettings(id: string, settings: {
    nome: string; cnpj?: string | null; caixa_data_inicio?: string | null;
    data_inicio_conciliacao?: string | null;
    contas_modo_valor?: "total" | "parcela"; vencimento_dias_urgente?: number;
    vencimento_dias_atencao?: number; avisar_contas_vencidas?: boolean;
}) {
    const values: unknown[] = [settings.nome];
    const fields = ["nome = $1"];
    if (settings.cnpj !== undefined) {
        values.push(settings.cnpj);
        fields.push(`cnpj = $${values.length}`);
    }
    if (settings.caixa_data_inicio !== undefined) {
        values.push(settings.caixa_data_inicio ? `${settings.caixa_data_inicio}T00:00:00Z` : null);
        fields.push(`caixa_data_inicio = $${values.length}::timestamptz`);
    }
    for (const field of ["contas_modo_valor", "vencimento_dias_urgente", "vencimento_dias_atencao", "avisar_contas_vencidas"] as const) {
        if (settings[field] !== undefined) {
            values.push(settings[field]);
            fields.push(`${field} = $${values.length}`);
        }
    }
    values.push(id);
    const update = `UPDATE empresas SET ${fields.join(", ")} WHERE id = $${values.length} RETURNING id`;
    if (settings.data_inicio_conciliacao === undefined) return pool.query(update, values);

    values.push(settings.data_inicio_conciliacao);
    return pool.query(`WITH empresa AS (${update}), conciliacao AS (
        INSERT INTO conciliacao_config (empresa_id, dados)
        SELECT id, jsonb_build_object('data_inicio_conciliacao', $${values.length}::text) FROM empresa
        ON CONFLICT (empresa_id) DO UPDATE SET dados = conciliacao_config.dados || excluded.dados, updated_at = now()
    ) SELECT id FROM empresa`, values);
}
