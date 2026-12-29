import { rotuloForma } from "../formas_pagamento/rotulo";
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { pool } from '../db';
import { createLaunches } from '../lancamentos/lancamentos.service';
import { createSettlement, SettlementError } from '../lancamentos/settlement.service';
import { hash, avisoRateioRede, importarOfx, importarCsvBanco, importarCartoes, redeColunas, normalizar, prazoNormalizado, prazoOriginal } from './importadores';
import type { ContaBancaria, MovimentoImportado, CartaoImportado } from './importadores';
import { bandeirasRedePadrao, settingsSchema, type BandeirasRede, type ImportInput, type ListInput, type automaticLinkSchema, type allocationSchema, type quickSchema, type transferSchema, type feeSchema, type localSchema, type acquirerSchema, type cardReviewSchema } from './conciliacao.schemas';
import { previsao, codigosModalidadeRede, sugerir, sugerirCartoes, type Candidato, type RecebivelCandidato } from './correspondencias';
import type { z } from 'zod';

const error = (message: string, status = 409): never => { throw new SettlementError(message, status); };
async function transacao<T>(empresa: string, fn: (client: PoolClient) => Promise<T>) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query("SET LOCAL TIME ZONE 'UTC'");
        // Ordem única por empresa reduz deadlocks e serializa importação, alocação e estorno.
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 17))', [empresa]);
        const value = await fn(client); await client.query('COMMIT'); return value;
    } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
}
async function auditar(client: PoolClient, empresa: string, usuario: string, operacao: string, dados: unknown) {
    await client.query('INSERT INTO conciliacao_auditoria(empresa_id,usuario_id,operacao,dados) VALUES($1,$2,$3,$4)', [empresa,usuario,operacao,JSON.stringify(dados)]);
}
async function configurar(client: PoolClient, empresa: string) {
    const r = await client.query('SELECT dados FROM conciliacao_config WHERE empresa_id=$1', [empresa]);
    return settingsSchema.parse(r.rows[0]?.dados ?? {});
}
async function referencia(client: PoolClient, empresa: string, tabela: 'bancos' | 'conciliacao_adquirentes' | 'conciliacao_locais', id: string) {
    const r = await client.query(`SELECT * FROM ${tabela} WHERE empresa_id=$1 AND id=$2 FOR SHARE`, [empresa,id]);
    if (!r.rows[0]) error('Referência não encontrada nesta empresa',404);
    return r.rows[0];
}
// Lê também cabeçalhos anteriores ao mapeamento, sem regravar as vendas.
const anexoCartao = 'JOIN conciliacao_anexos i ON i.empresa_id=c.empresa_id AND i.id=c.anexo_id';
const prazoSql = `COALESCE(c.dados->>(i.metadados->'mapeamento'->'colunas'->>'prazo'),
    (SELECT valor FROM jsonb_each_text(c.dados) p(chave,valor)
     WHERE lower(regexp_replace(trim(chave),'[[:space:]]+',' ','g')) =
        lower(regexp_replace(trim(COALESCE(i.metadados->'mapeamento'->'colunas'->>'prazo',
            CASE WHEN i.formato='rede' THEN 'Prazo de recebimento' END)),'[[:space:]]+',' ','g')) LIMIT 1),'')`;

export async function importar(empresa: string, usuario: string, input: ImportInput) {
    return transacao(empresa, async client => {
        const bytes = Buffer.from(input.arquivo,'base64');
        const fileHash = hash(bytes);
        const bank = input.banco_id ? await referencia(client,empresa,'bancos',input.banco_id) as ContaBancaria : null;
        if (input.adquirente_id) await referencia(client,empresa,'conciliacao_adquirentes',input.adquirente_id);
        const mapping = input.formato === 'rede' ? { delimitador: ';', decimal: ',' as const, data_formato: 'br' as const, colunas: redeColunas, ...input.mapeamento } : input.mapeamento;
        if (input.formato !== 'ofx' && !mapping) error('Informe o mapeamento CSV',400);
        const parsed = bank ? input.formato === 'ofx' ? importarOfx(bytes,bank) : importarCsvBanco(bytes,bank,mapping!) : importarCartoes(bytes,mapping!,input.formato === 'rede' ? 'rede' : undefined);
        const records = 'movimentos' in parsed ? parsed.movimentos : parsed.cartoes;
        const table = bank ? 'conciliacao_movimentos' : 'conciliacao_cartoes';
        const scopeField = bank ? 'banco_id' : 'adquirente_id', scopeId = input.banco_id ?? input.adquirente_id;
        const existing = await client.query(`SELECT c.identidade,c.assinatura${bank ? '' : ',c.estabelecimento,c.parcelas,'+prazoSql+' AS prazo'}
            FROM ${table} c ${bank?'':anexoCartao} WHERE c.empresa_id=$1 AND c.${scopeField}=$2 AND c.identidade=ANY($3::text[])`, [empresa,scopeId,records.map(r=>r.identidade)]);
        const comparar = (assinatura: string, parcelas?: number | null, prazo = '') => {
            const prazoComparavel = prazoNormalizado(prazo);
            const prazoRede = input.formato === 'rede' && prazoComparavel === 'no dia seguinte' ? '1 dia util' : prazoComparavel;
            return JSON.stringify([assinatura, parcelas, prazoRede]);
        };
        const map = new Map(existing.rows.map(r=>[`${r.estabelecimento ?? ''}:${r.identidade}`,comparar(r.assinatura,r.parcelas,r.prazo)]));
        const seen = new Map<string,string>();
        const sameFile=(await client.query('SELECT 1 FROM conciliacao_anexos WHERE empresa_id=$1 AND hash=$2 AND banco_id IS NOT DISTINCT FROM $3::uuid AND adquirente_id IS NOT DISTINCT FROM $4::uuid',[empresa,fileHash,input.banco_id??null,input.adquirente_id??null])).rowCount;
        const report = records.map((r,index) => {
            const linha = 'linhas' in parsed ? parsed.linhas[index] : index + 1;
            const key = `${'estabelecimento' in r ? r.estabelecimento : ''}:${r.identidade}`, previous = map.get(key) ?? seen.get(key);
            const coluna=mapping?.colunas.prazo;
            const assinatura='dados' in r ? comparar(r.assinatura,r.parcelas,coluna ? prazoOriginal(r.dados,coluna):'') : comparar(r.assinatura);
            seen.set(key,assinatura);
            let status = previous ? previous === assinatura ? 'existente' : 'conflito' : 'novo';
            if(r.identidade.startsWith('sem-id:') && previous===assinatura && !sameFile) {
                const resolution=input.resolucoes?.[String(linha)];
                status=resolution??'ambiguo';
                if(resolution==='novo') r={...r,identidade:`manual:${fileHash}:${linha}`};
            }
            return { linha, status, registro:r };
        });
        const repeated = (await client.query('SELECT id FROM conciliacao_anexos WHERE empresa_id=$1 AND categoria=$2 AND hash=$3 AND banco_id IS NOT DISTINCT FROM $4::uuid AND adquirente_id IS NOT DISTINCT FROM $5::uuid', [empresa,input.categoria,fileHash,input.banco_id ?? null,input.adquirente_id ?? null])).rows[0];
        // O digest inclui cadastro atual, parser e conflitos: alteração entre prévia e confirmação exige nova revisão.
        const previaHash = hash(JSON.stringify([fileHash,bank,mapping,report]));
        const preview = { hash:fileHash, previa_hash:previaHash, arquivo_existente:!!repeated, registros:report, novos:report.filter(r=>r.status==='novo').length,
            existentes:report.filter(r=>r.status==='existente').length, conflitos:report.filter(r=>r.status==='conflito'||r.status==='ambiguo').length, metadados:parsed.metadados, alertas:parsed.alertas };
        if (!input.confirmar) return preview;
        if (!input.previa_hash || input.previa_hash !== previaHash) error('A prévia mudou. Revise o arquivo novamente');
        if (preview.conflitos) error('Existem identificadores com conteúdo divergente. Nenhum registro foi sobrescrito ou importado; revise o arquivo');
        if (repeated) return { ...preview, anexo_id:repeated.id, novos:0 };
        const anexo = randomUUID();
        await client.query(`INSERT INTO conciliacao_anexos(id,empresa_id,usuario_id,categoria,banco_id,adquirente_id,nome,hash,conteudo,formato,metadados,registros,novos,existentes)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [anexo,empresa,usuario,input.categoria,input.banco_id ?? null,input.adquirente_id ?? null,input.nome,fileHash,bytes,input.formato,JSON.stringify({...parsed.metadados,alertas:parsed.alertas}),report.length,preview.novos,preview.existentes]);
        for (const item of report.filter(r=>r.status==='novo')) {
            if (bank) {
                const r = item.registro as MovimentoImportado;
                await client.query(`INSERT INTO conciliacao_movimentos(empresa_id,banco_id,anexo_id,identidade,assinatura,data,data_original,timestamp_original,valor_centavos,descricao,name_original,memo_original,descricao_normalizada,bruto,revisao)
                    VALUES($1,$2,$3,$4,$5,$6::date,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
                [empresa,input.banco_id,anexo,r.identidade,r.assinatura,r.data,r.data_original,r.timestamp_original,r.valor_centavos,r.descricao,r.name_original,r.memo_original,r.descricao_normalizada,JSON.stringify(r.bruto),r.revisao]);
            } else {
                const r = item.registro as CartaoImportado;
                const keys = ['estabelecimento','identidade','assinatura','data','prevista','status','bruto_centavos','liquido_centavos','mdr_centavos','antecipacao_centavos','outras_centavos','taxas_centavos','nao_discriminada_centavos','bandeira','modalidade','parcelas','dados','alertas','revisao'] as const;
                await client.query(`INSERT INTO conciliacao_cartoes(empresa_id,adquirente_id,anexo_id,${keys.join(',')}) VALUES($1,$2,$3,${keys.map((_,i)=>'$'+(i+4)).join(',')})`, [empresa,input.adquirente_id,anexo,...keys.map(k=>['dados','alertas'].includes(k) ? JSON.stringify(r[k]) : r[k])]);
            }
        }
        await auditar(client,empresa,usuario,'importar',{anexo_id:anexo,hash:fileHash,novos:preview.novos,existentes:preview.existentes});
        return {...preview,anexo_id:anexo};
    });
}

export async function dadosIniciais(empresa: string) {
    const client = await pool.connect();
    try {
        const config = await configurar(client,empresa);
        const result = await client.query(`SELECT
            (SELECT COALESCE(json_agg(b ORDER BY descricao,agencia,conta),'[]') FROM bancos b WHERE empresa_id=$1 AND ativo) bancos,
            (SELECT COALESCE(json_agg(f ORDER BY descricao),'[]') FROM formas_pagamento f WHERE empresa_id=$1 AND ativo) formas,
            (SELECT COALESCE(json_agg(p ORDER BY descricao),'[]') FROM planos_contas p WHERE empresa_id=$1) planos,
            (SELECT COALESCE(json_agg(a ORDER BY nome),'[]') FROM conciliacao_adquirentes a WHERE empresa_id=$1) adquirentes,
            (SELECT COALESCE(json_agg(l ORDER BY nome),'[]') FROM conciliacao_locais l WHERE empresa_id=$1) locais,
            (SELECT MAX(created_at) FROM conciliacao_auditoria WHERE empresa_id=$1) ultima_operacao`,[empresa]);
        return {...result.rows[0],config};
    } finally {client.release();}
}
// Temporário: reative aqui para incluir caixas na listagem, sugestões e lote do extrato.
const incluirCaixaDiario = false;
const filtroCaixa = incluirCaixaDiario ? 'TRUE' : 'l.tipo_caixa_diario_id IS NULL';
const financialSql = `SELECT s.id,s.empresa_id,s.lancamento_id,s.origem,s.tipo,s.data,s.valor_centavos,s.descricao,s.forma_pagamento,s.banco_id,l.data_vencimento::text AS vencimento,
    s.valor_centavos-COALESCE((SELECT SUM(v.valor_centavos) FROM conciliacao_vinculos v WHERE v.empresa_id=s.empresa_id AND v.desfeito_em IS NULL AND (v.movimentacao_id=s.id OR v.recebimento_id=s.id)),0) AS disponivel
    FROM (
        SELECT m.id,m.empresa_id,m.lancamento_id,'movimentacoes'::text origem,'pagar'::text tipo,m.data_movimentacao::text data,round(m.valor*100)::bigint valor_centavos,l.descricao,${rotuloForma("fp")} forma_pagamento,fp.banco_id
        FROM movimentacoes m JOIN lancamentos l ON l.empresa_id=m.empresa_id AND l.id=m.lancamento_id JOIN formas_pagamento fp ON fp.empresa_id=m.empresa_id AND fp.id=m.forma_pagamento_id
        WHERE m.empresa_id=$1 AND m.natureza_financeira='normal'
        UNION ALL
        SELECT r.id,r.empresa_id,r.lancamento_id,'recebimentos','receber',r.data_recebimento::text,round(r.valor*100)::bigint,l.descricao,${rotuloForma("fp")},fp.banco_id
        FROM recebimentos r JOIN lancamentos l ON l.empresa_id=r.empresa_id AND l.id=r.lancamento_id JOIN formas_pagamento fp ON fp.empresa_id=r.empresa_id AND fp.id=r.forma_pagamento_id
        WHERE r.empresa_id=$1 AND r.natureza_financeira='normal' AND NOT EXISTS(SELECT 1 FROM conciliacao_origens o WHERE o.empresa_id=r.empresa_id AND o.recebimento_id=r.id)) s JOIN lancamentos l ON l.empresa_id=s.empresa_id AND l.id=s.lancamento_id
    WHERE ${filtroCaixa}
    UNION ALL SELECT l.id,l.empresa_id,l.id,'lancamentos',l.tipo,l.data_vencimento::text,round((l.valor-l.desconto+l.acrescimo-COALESCE(s.total,0))*100)::bigint,l.descricao,NULL,l.banco_id,l.data_vencimento::text,
       round((l.valor-l.desconto+l.acrescimo-COALESCE(s.total,0))*100)::bigint
       FROM lancamentos l LEFT JOIN LATERAL(SELECT SUM(valor+desconto-acrescimo) total FROM (
         SELECT valor,desconto,acrescimo FROM movimentacoes WHERE empresa_id=l.empresa_id AND lancamento_id=l.id
         UNION ALL SELECT valor,desconto,acrescimo FROM recebimentos WHERE empresa_id=l.empresa_id AND lancamento_id=l.id) x) s ON true
       WHERE l.empresa_id=$1 AND ${filtroCaixa} AND l.status IN ('pendente','parcial')`;
const extratoRedePadrao = String.raw`\mRECEBIMENTO[[:space:]]+REDE\M`;
const extratoRedeHistoricos = String.raw`${extratoRedePadrao}|\mRECEBIMENTOS[[:space:]]+REDECARD\M`;
const extratoRedeFiltrosSql = String.raw`
    ($6::text[] IS NULL OR COALESCE(substring(upper(descricao) from '${extratoRedePadrao}[[:space:]-]+([A-Z0-9]+)')=ANY($6),false))
    AND ($7::text IS NULL OR descricao ~* $7)
    AND ($8::text IS NULL OR COALESCE(regexp_replace(COALESCE(
        substring(upper(descricao) from '\mESTAB(?:ELECIMENTO)?[. :#-]*([0-9]+)\M'),
        substring(upper(descricao) from '\m(?:AT|DB|CD)[ -]*([0-9]+)\M')
    ),'^0+(?=[0-9])','')=$8,false))`;

function parametrosExtratoRede(q: ListInput, bandeiras: BandeirasRede) {
    const bandeira = normalizar(q.bandeira ?? '').replace(/[^a-z0-9]/g,'').toUpperCase();
    const siglas = !q.bandeira ? null : bandeirasRedePadrao.mastercard.includes(bandeira) ? bandeiras.mastercard
        : bandeirasRedePadrao.visa.includes(bandeira) ? bandeiras.visa : [bandeira];
    const modalidade = normalizar(q.modalidade ?? '').split(/[^a-z]+/,1)[0];
    const codigo = !q.modalidade ? null : modalidade === 'credito' || modalidade === 'debito'
        ? String.raw`\m${codigosModalidadeRede[modalidade]}\M` : '(?!)';
    return [siglas,codigo,q.estabelecimento?.replace(/^0+(?=\d)/,'')??null];
}

const buscaPorValor = (coluna: 'valor_centavos' | 'disponivel' | 'c.liquido_centavos', parametro: '$4' | '$5' = '$5') =>
    `CASE WHEN ${parametro} ~ '^-?[0-9]+([.,][0-9]{1,2})?$'
        THEN abs(${coluna})=abs(replace(${parametro},',','.')::numeric)*100 ELSE false END`;

export async function listar(empresa: string, q: ListInput, transaction?: PoolClient) {
    const banks = q.bancos === undefined ? null : q.bancos === '' ? [] : q.bancos.split(',');
    if (banks?.some(b=>! /^[0-9a-f-]{36}$/i.test(b))) error('Filtro de bancos inválido',400);
    const client = transaction ?? await pool.connect();
    try {
        const config = await configurar(client,empresa), offset = (q.pagina-1)*50;
        const params = [empresa,q.de ?? null,q.ate ?? null,banks,q.busca,q.status];
        const cartoes = q.modo === 'cartoes';
        const textoBanco = `($5='' OR descricao ILIKE '%'||$5||'%' OR valor_centavos::text=$5 OR (abs(valor_centavos)::numeric/100)::text=replace($5,',','.'))`;
        const textoExtrato = q.busca_extrato === undefined ? textoBanco
            : `(${textoBanco} OR ${buscaPorValor('valor_centavos')})`;
        const textoFinanceiro = q.busca_financeiro === undefined ? textoBanco
            : `(${textoBanco} OR ${buscaPorValor('valor_centavos')} OR ${buscaPorValor('disponivel')})`;
        const textoCartoes = `(${textoExtrato}
            OR EXISTS(SELECT 1 FROM conciliacao_adquirentes a WHERE a.empresa_id=$1 AND filtered.banco_id=ANY(a.bancos_destino) AND a.nome ILIKE '%'||$5||'%'))`;
        const correspondeAoFiltro = cartoes ? textoCartoes+' AND '+extratoRedeFiltrosSql : textoExtrato;
        const paramsExtrato = [...params.slice(0,4),q.busca_extrato ?? q.busca,
            ...(cartoes ? parametrosExtratoRede(q,config.bandeiras_rede) : [])];
        const statusParam = '$'+(paramsExtrato.length+1);
        // As datas dos arquivos representam dias civis gravados à meia-noite UTC.
        const periodo = `($2::date IS NULL OR data>=($2::date::timestamp AT TIME ZONE 'UTC'))
            AND ($3::date IS NULL OR data<(($3::date+1)::timestamp AT TIME ZONE 'UTC'))`;
        const bancosSql = '($4::uuid[] IS NULL OR banco_id=ANY($4::uuid[]))';
        const tipoFinanceiro = cartoes ? undefined : q.financeiro_tipo;
        const sentidoExtrato = tipoFinanceiro === 'receber' ? 'AND m.valor_centavos>0'
            : tipoFinanceiro === 'pagar' ? 'AND m.valor_centavos<0' : '';
        const bankSql = `WITH base AS(SELECT m.*,abs(valor_centavos)-COALESCE((SELECT SUM(valor_centavos) FROM conciliacao_vinculos v WHERE v.empresa_id=m.empresa_id AND v.movimento_id=m.id AND v.desfeito_em IS NULL),0) disponivel
            FROM conciliacao_movimentos m WHERE m.empresa_id=$1 ${cartoes ? `AND m.valor_centavos>0 AND m.descricao ~* '${extratoRedeHistoricos}'` : sentidoExtrato}), filtered AS(SELECT * FROM base WHERE ${periodo} AND ${bancosSql})`;
        const stats = (await client.query(`${bankSql} SELECT COUNT(*)::int total,COUNT(*) FILTER(WHERE disponivel=0)::int conciliados,
            COUNT(*) FILTER(WHERE disponivel>0 AND ignorado_motivo IS NULL)::int pendentes,COALESCE(SUM(disponivel) FILTER(WHERE disponivel>0 AND ignorado_motivo IS NULL),0)::text pendente_centavos,
            COUNT(*) FILTER(WHERE revisao)::int revisao FROM filtered WHERE ${correspondeAoFiltro}`,paramsExtrato)).rows[0];
        const movimentos = (await client.query(`${bankSql} SELECT id,empresa_id,banco_id,data,valor_centavos,descricao,revisao,ignorado_motivo,disponivel,
            (${correspondeAoFiltro}) visivel FROM filtered
            WHERE (${statusParam}='todos' OR (${statusParam}='pendentes' AND disponivel>0 AND ignorado_motivo IS NULL) OR (${statusParam}='conciliados' AND disponivel=0))
            ORDER BY data,id`,[...paramsExtrato,q.status])).rows;
        // A busca por texto restringe a exibição, não a disputa pelo mesmo lançamento.
        const movimentosVisiveis = movimentos.filter(m=>m.visivel);
        const periodoFinanceiro = q.modo === 'cartoes' ? null : (await client.query<{de: string | null; ate: string | null}>(`
            WITH periodo AS (
                SELECT COALESCE($2::date,MIN((data AT TIME ZONE 'UTC')::date)) inicio, COALESCE($3::date,MAX((data AT TIME ZONE 'UTC')::date)) fim
                FROM conciliacao_movimentos
                WHERE $5='automatico' AND empresa_id=$1 AND ($4::uuid[] IS NULL OR banco_id=ANY($4::uuid[]))
                    AND ${periodo}
            )
            SELECT GREATEST($6::date, CASE WHEN $5='personalizado' THEN $7::date
                ELSE (date_trunc('month',inicio::timestamp)-interval '1 month')::date END)::text de,
                (CASE WHEN $5='personalizado' THEN $8::date
                ELSE (date_trunc('month',fim::timestamp)+interval '1 month')::date END)::text ate
            FROM periodo WHERE $5='personalizado' OR (inicio IS NOT NULL AND fim IS NOT NULL)`,
            [...params.slice(0,4),q.financeiro_periodo,config.data_inicio_conciliacao ?? null,q.financeiro_de ?? null,q.financeiro_ate ?? null])).rows[0] ?? null;
        const financeiros = periodoFinanceiro ? (await client.query(`WITH base AS(${financialSql}) SELECT * FROM base WHERE
            ($2::date IS NULL OR data::date >= $2::date) AND ($3::date IS NULL OR data::date <= $3::date) AND ${bancosSql} AND ${textoFinanceiro}
            AND ($6='todos' OR ($6='pendentes' AND disponivel>0) OR ($6='conciliados' AND disponivel=0))
            AND ($7::text IS NULL OR tipo=$7)
            ORDER BY data::date DESC,id,origem LIMIT 50 OFFSET ${offset}`,
            [empresa,periodoFinanceiro.de,periodoFinanceiro.ate,banks,q.busca_financeiro ?? q.busca,q.status,tipoFinanceiro ?? null])).rows : [];
        // A classificação de confiança considera candidatos fora da página visível e do texto buscado.
        const candidates=q.modo !== 'cartoes' && movimentos.length?(await client.query(`WITH base AS(${financialSql}) SELECT * FROM base WHERE disponivel>0 AND banco_id=ANY($2::uuid[])
            AND disponivel=ANY($3::bigint[]) AND data::date BETWEEN $4::date-$6::int AND $5::date+$6::int
            AND ($7::date IS NULL OR data::date >= $7::date) LIMIT 5001`,[empresa,[...new Set(movimentos.map(m=>m.banco_id))],movimentos.map(m=>m.disponivel),new Date(movimentos[0].data).toISOString().slice(0,10),new Date(movimentos[movimentos.length-1].data).toISOString().slice(0,10),config.dias_tolerancia,config.data_inicio_conciliacao ?? null])).rows:[];
        const rejected=(await client.query('SELECT movimento_id,alvo_id,origem FROM conciliacao_rejeicoes WHERE empresa_id=$1 AND movimento_id=ANY($2::uuid[])',[empresa,movimentos.map(m=>m.id)])).rows;
        const porValor = new Map<string,Candidato[]>();
        for(const f of candidates) {
            const chave=f.banco_id+':'+f.disponivel;
            if(!porValor.has(chave)) porValor.set(chave,[]);
            porValor.get(chave)!.push({...f,valor_centavos:Number(f.disponivel)});
        }
        const descricoes=[...new Set(movimentos.filter(m=>porValor.has(m.banco_id+':'+m.disponivel)).map(m=>m.descricao))];
        const historico=new Map<string,string>();
        if(descricoes.length) {
            const grupos=await client.query(`SELECT m.banco_id,m.descricao,sign(m.valor_centavos) sentido,min(l.descricao) financeiro
                FROM conciliacao_movimentos m JOIN conciliacao_vinculos v ON v.empresa_id=m.empresa_id AND v.movimento_id=m.id
                LEFT JOIN movimentacoes a ON a.empresa_id=v.empresa_id AND a.id=v.movimentacao_id
                LEFT JOIN recebimentos r ON r.empresa_id=v.empresa_id AND r.id=v.recebimento_id
                JOIN lancamentos l ON l.empresa_id=v.empresa_id AND l.id=COALESCE(a.lancamento_id,r.lancamento_id)
                WHERE m.empresa_id=$1 AND m.descricao=ANY($2::text[]) AND v.desfeito_em IS NULL AND ${filtroCaixa}
                GROUP BY m.banco_id,m.descricao,sign(m.valor_centavos)
                HAVING count(DISTINCT m.id)>=3 AND count(DISTINCT l.descricao)=1
                    AND bool_and(v.valor_centavos=abs(m.valor_centavos))`,[empresa,descricoes]);
            for(const g of grupos.rows) historico.set(g.banco_id+':'+g.sentido+':'+g.descricao,g.financeiro);
        }
        const suggestions: Record<string, ReturnType<typeof sugerir>> = {};
        const prioridades = new Map<string,{pontos:number; empate:boolean}>();
        for(const m of movimentos) {
            const opcoes=porValor.get(m.banco_id+':'+m.disponivel);
            const lista=opcoes?sugerir({...m,valor_centavos:Number(m.disponivel)*(Number(m.valor_centavos)>0?1:-1),
                data:new Date(m.data).toISOString()},opcoes,config.dias_tolerancia,
                historico.get(m.banco_id+':'+Math.sign(Number(m.valor_centavos))+':'+m.descricao))
                .filter(s=>!rejected.some(r=>r.movimento_id===m.id&&r.alvo_id===s.id&&r.origem===s.origem)):[];
            suggestions[m.id]=lista;
            if(m.revisao || m.ignorado_motivo) continue;
            for(const s of lista) {
                if(s.pontos!==lista[0].pontos) break;
                const chave=s.origem+':'+s.id;
                const atual=prioridades.get(chave);
                if(!atual || s.pontos>atual.pontos) prioridades.set(chave,{pontos:s.pontos,empate:false});
                else if(s.pontos===atual.pontos) atual.empate=true;
            }
        }
        for(const lista of Object.values(suggestions)) for(const s of lista) {
            const melhor=prioridades.get(s.origem+':'+s.id);
            if(candidates.length>5000) s.confianca='Ambígua';
            else if(melhor && s.pontos<melhor.pontos) {
                s.confianca='Menor pontuação';
                s.motivos.push('Outro movimento tem maior pontuação para este lançamento.');
            } else if(melhor?.empate) {
                s.confianca='Ambígua';
                s.motivos.push('Outro movimento tem a mesma pontuação para este lançamento.');
            }
        }
        const cardPool = q.modo === 'cartoes' && movimentos.length ? (await client.query(`SELECT c.id,c.empresa_id,c.adquirente_id,a.nome adquirente,a.bancos_destino,
            c.estabelecimento,c.data,c.prevista,c.bandeira,c.modalidade,c.revisao,c.status,c.parcelas,
            c.liquido_centavos,c.antecipacao_centavos,v.movimentos_vinculados,${prazoSql} AS prazo,
            COALESCE(c.nao_discriminada_centavos,0) <> 0 AS taxa_nao_discriminada,
            NULLIF(NULLIF(btrim(c.dados->>(i.metadados->'mapeamento'->'colunas'->>'lote')),''),'-') lote,
            c.liquido_centavos-COALESCE(v.alocado,0) disponivel
            FROM conciliacao_cartoes c JOIN conciliacao_adquirentes a ON a.empresa_id=c.empresa_id AND a.id=c.adquirente_id
            JOIN conciliacao_anexos i ON i.empresa_id=c.empresa_id AND i.id=c.anexo_id
            LEFT JOIN LATERAL(SELECT SUM(valor_centavos) alocado,array_agg(movimento_id ORDER BY movimento_id) movimentos_vinculados FROM conciliacao_vinculos WHERE empresa_id=c.empresa_id AND cartao_id=c.id AND desfeito_em IS NULL) v ON true
            WHERE c.empresa_id=$1 AND a.bancos_destino && $2::uuid[] AND c.status='aprovada' AND NOT c.revisao AND c.liquido_centavos>COALESCE(v.alocado,0)
                AND ((c.prevista AT TIME ZONE 'UTC')::date BETWEEN $3::date-$5::int AND $4::date+$5::int
                    OR (c.prevista IS NULL AND (c.data AT TIME ZONE 'UTC')::date<=$4::date AND (
                        (c.data AT TIME ZONE 'UTC')::date>=$3::date-$5::int-5
                        -- Margem para fins de semana e feriados. O calendário exato é aplicado em sugerirCartoes.
                        OR (c.data AT TIME ZONE 'UTC')::date>=$3::date-$5::int-5-2*substring(trim(${prazoSql})
                            from '(?i)^(?:at[eé][[:space:]]+)?([0-9]{1,4})[[:space:]]+dias?[[:space:]]+(?:[uú]til|[uú]teis)$')::int))
                    OR ((c.data AT TIME ZONE 'UTC')::date<=$4::date AND trim(${prazoSql}) ~ '^31[[:space:]]'))
            ORDER BY c.data,c.id LIMIT 5001`,[empresa,[...new Set(movimentos.map(m=>m.banco_id))],new Date(movimentos[0].data).toISOString().slice(0,10),
                new Date(movimentos[movimentos.length-1].data).toISOString().slice(0,10),config.dias_tolerancia])).rows : [];
        const diagnostico={limitada:false};
        const sugestoesCartoes = sugerirCartoes(movimentos.map(m=>({...m,data:new Date(m.data).toISOString(),valor_centavos:Number(m.valor_centavos),disponivel:Number(m.disponivel)})),
            cardPool.map((c):RecebivelCandidato=>({...c,data:new Date(c.data).toISOString(),prevista:c.prevista?new Date(c.prevista).toISOString():null,
                liquido_centavos:Number(c.liquido_centavos),antecipacao_centavos:Number(c.antecipacao_centavos),disponivel:Number(c.disponivel)})),config.dias_tolerancia,cardPool.length>5000,config.bandeiras_rede,diagnostico);
        const lote = q.previa_cartoes && cartoes ? movimentosVisiveis.flatMap(m => {
            const melhor = sugestoesCartoes[m.id]?.[0];
            if (!melhor || melhor.manual || melhor.pontos < 80 || melhor.busca_limitada || melhor.confianca === 'Ambígua' || melhor.confianca === 'Menor pontuação') return [];
            if (melhor.cartoes.some(c => c.taxa_nao_discriminada || !cartaoAtendeFiltros(c,q))) return [];
            return [{movimento_id: String(m.id), descricao: String(m.descricao), data: new Date(m.data).toISOString(), sugestao: melhor}];
        }) : undefined;
        // Filtra grupos inteiros sem recalcular a confiança com um conjunto menor de candidatos.
        for (const id of Object.keys(sugestoesCartoes)) {
            sugestoesCartoes[id] = sugestoesCartoes[id].filter(s => s.cartoes.every(c => cartaoAtendeFiltros(c,q)));
        }
        const movimentosOrdenados = [...movimentosVisiveis].sort((a,b) => new Date(b.data).getTime()-new Date(a.data).getTime() || a.id.localeCompare(b.id));
        const pagina = movimentosOrdenados.slice(offset,offset+50);
        const idsPagina = new Set(pagina.map(m=>m.id));
        // Os campos brutos ficam restritos aos cinquenta registros retornados, preservando o contrato da API.
        const dadosPagina = pagina.length ? (await client.query(`${bankSql} SELECT * FROM filtered WHERE id=ANY($6::uuid[]) AND $5::text IS NOT NULL ORDER BY array_position($6::uuid[],id)`,[...params.slice(0,5),pagina.map(m=>m.id)])).rows : [];
        const registrosSugeridos = new Map(candidates.map(c=>[c.origem+':'+c.id,c]));
        const previaBanco = q.previa_banco && !cartoes;
        if (previaBanco && candidates.length > 5000) error('Refine o período ou a conta bancária para conferir todas as sugestões do lote.',400);
        const pares = previaBanco ? movimentosVisiveis.flatMap(m => {
            const [melhor,segunda] = suggestions[m.id];
            if (m.revisao || m.ignorado_motivo || !melhor || melhor.manual || melhor.pontos < 80 ||
                melhor.pontos === segunda?.pontos || melhor.origem === 'lancamentos') return [];
            const chave = melhor.origem+':'+melhor.id;
            const prioridade=prioridades.get(chave);
            if(!prioridade || prioridade.empate || prioridade.pontos!==melhor.pontos) return [];
            const baixa = registrosSugeridos.get(chave);
            const valor = Number(m.disponivel);
            if (!baixa || !Number.isSafeInteger(valor) || valor <= 0 || Number(baixa.disponivel) !== valor) return [];
            return [{
                chave, movimento_id:String(m.id), descricao:String(m.descricao), data:new Date(m.data).toISOString(),
                banco_id:String(m.banco_id), valor_centavos:Number(m.valor_centavos),
                sugestao:{id:melhor.id, origem:melhor.origem, pontos:melhor.pontos, descricao:String(baixa.descricao),
                    tipo:String(baixa.tipo), data:String(baixa.data).slice(0,10), disponivel:valor},
            }];
        }) : [];
        const loteBanco = previaBanco ? pares : undefined;
        const filtrosCartoes = q.modo === 'cartoes' && !q.previa_cartoes ? (await client.query(`SELECT
            array_remove(array_agg(DISTINCT NULLIF(btrim(modalidade),'') ORDER BY NULLIF(btrim(modalidade),'')),NULL) modalidade,
            array_remove(array_agg(DISTINCT NULLIF(btrim(bandeira),'') ORDER BY NULLIF(btrim(bandeira),'')),NULL) bandeira,
            array_remove(array_agg(DISTINCT NULLIF(btrim(estabelecimento),'') ORDER BY NULLIF(btrim(estabelecimento),'')),NULL) estabelecimento
            FROM conciliacao_cartoes c ${anexoCartao} WHERE c.empresa_id=$1 AND ${cartaoVisivelSql}`,[empresa])).rows[0] : undefined;
        return {lote, loteBanco, busca_limitada:diagnostico.limitada, movimentos:dadosPagina,financeiros,periodo_financeiro:periodoFinanceiro,filtros_cartoes:filtrosCartoes,sugestoes:Object.fromEntries(Object.entries(suggestions).filter(([id])=>idsPagina.has(id))
            .map(([id,items])=>[id,items.map((s,index)=>({...s,...(index<3?{registro:registrosSugeridos.get(s.origem+':'+s.id)}:{})}))])),
            sugestoes_cartoes:Object.fromEntries(Object.entries(sugestoesCartoes).filter(([id])=>idsPagina.has(id))),indicadores:stats,pagina:q.pagina,limite:50};
    } finally {if (!transaction) client.release();}
}
export async function vincular(empresa: string, usuario: string, input: z.infer<typeof allocationSchema>[] | z.infer<typeof automaticLinkSchema>, revisaoCartoes?:ListInput) {
    return transacao(empresa,async client=>{
        let alocacoes: z.infer<typeof allocationSchema>[];
        if (Array.isArray(input)) {
            alocacoes = input;
            if (revisaoCartoes) {
                const atual=await listar(empresa,{...revisaoCartoes,previa_cartoes:undefined,previa_banco:undefined},client);
                for(const id of new Set(input.map(a=>a.movimento_id))) {
                    const grupo=input.filter(a=>a.movimento_id===id);
                    const confere=atual.sugestoes_cartoes[id]?.some(s=>s.cartoes.length===grupo.length &&
                        s.cartoes.every(c=>grupo.some(a=>a.cartao_id===c.id && a.valor_centavos===c.disponivel)));
                    if(!confere) error('A composição do depósito mudou. Atualize e revise a sugestão.');
                }
            }
        } else {
            const banco = input.filtros.modo === 'banco';
            const resultado = await listar(empresa,{...input.filtros,previa_cartoes:banco?undefined:'1',previa_banco:banco?'1':undefined},client);
            const lote = resultado.loteBanco ?? resultado.lote;
            if (!lote || hash(JSON.stringify(lote)) !== input.previa) return error(banco ? 'As sugestões mudaram.' : 'As sugestões mudaram. Reabra o lote para conferir os vínculos.');
            alocacoes = lote.filter(item => item.sugestao.pontos >= input.minimo)
                .flatMap<z.infer<typeof allocationSchema>>(({movimento_id,sugestao}) => {
                    if ('cartoes' in sugestao) return sugestao.cartoes.map(c => ({
                        movimento_id, cartao_id:c.id, valor_centavos:c.disponivel,
                    }));
                    return [{movimento_id, valor_centavos:sugestao.disponivel,
                        ...(sugestao.origem === 'recebimentos' ? {recebimento_id:sugestao.id} : {movimentacao_id:sugestao.id})}];
                });
            if (!alocacoes.length) return error('Nenhum vínculo elegível.');
        }
        const paresCartoes=alocacoes.filter(a=>a.cartao_id);
        if (paresCartoes.length) {
            const chaves=paresCartoes.map(a=>a.movimento_id+':'+a.cartao_id);
            if(new Set(chaves).size!==chaves.length) error('Vínculo de cartão repetido.');
            const invalido=await client.query(`SELECT 1 FROM unnest($2::uuid[],$3::uuid[]) AS p(movimento,cartao)
                JOIN conciliacao_cartoes c ON c.empresa_id=$1 AND c.id=p.cartao ${anexoCartao}
                WHERE lower(trim(${prazoSql}))='cancelado' OR EXISTS (
                    SELECT 1 FROM conciliacao_vinculos v WHERE v.empresa_id=$1 AND v.movimento_id=p.movimento
                    AND v.cartao_id=p.cartao AND v.desfeito_em IS NULL) LIMIT 1`,
                [empresa,paresCartoes.map(a=>a.movimento_id),paresCartoes.map(a=>a.cartao_id)]);
            if(invalido.rowCount) error('Venda com prazo cancelado ou já vinculada a este depósito.');
        }
        const cartoes = new Set<string>();
        for(const a of alocacoes) {
            const link=await inserirVinculo(client,empresa,usuario,a);
            if(a.cartao_id) {
                const card=(await client.query<{adquirente_id:string;nome:string;transito_id:string|null}>(`SELECT c.adquirente_id,a.nome,l.id transito_id
                    FROM conciliacao_cartoes c JOIN conciliacao_adquirentes a ON a.empresa_id=c.empresa_id AND a.id=c.adquirente_id
                    LEFT JOIN conciliacao_locais l ON l.empresa_id=c.empresa_id AND l.adquirente_id=c.adquirente_id AND l.tipo='adquirente'
                    WHERE c.empresa_id=$1 AND c.id=$2`,[empresa,a.cartao_id])).rows[0];
                const origem = card.transito_id ?? await garantirTransito(client,empresa,card.adquirente_id,card.nome);
                const m=(await client.query('SELECT banco_id,data FROM conciliacao_movimentos WHERE empresa_id=$1 AND id=$2',[empresa,a.movimento_id])).rows[0];
                let destino=(await client.query('SELECT id FROM conciliacao_locais WHERE empresa_id=$1 AND banco_id=$2',[empresa,m.banco_id])).rows[0];
                if(!destino) destino=(await client.query("INSERT INTO conciliacao_locais(empresa_id,nome,tipo,banco_id) SELECT empresa_id,descricao||' · '||agencia||'/'||conta,'banco',id FROM bancos WHERE empresa_id=$1 AND id=$2 RETURNING id",[empresa,m.banco_id])).rows[0];
                const t=(await client.query(`INSERT INTO conciliacao_transferencias(empresa_id,origem_id,destino_id,valor_centavos,saida,entrada,historico,usuario_id) VALUES($1,$2,$3,$4,$5,$5,'Repasse da adquirente',$6) RETURNING id`,[empresa,origem,destino.id,a.valor_centavos,m.data,usuario])).rows[0];
                await client.query('INSERT INTO conciliacao_repasses(empresa_id,vinculo_id,transferencia_id) VALUES($1,$2,$3)',[empresa,link.id,t.id]);
                cartoes.add(a.cartao_id);
            }
        }
        if (cartoes.size) {
            const { rows: pendentes } = await client.query<{ id: string; retencao_comprovada: boolean }>(`
                SELECT c.id, COALESCE(c.bruto_centavos-c.liquido_centavos=c.taxas_centavos,false) retencao_comprovada
                FROM conciliacao_cartoes c
                WHERE c.empresa_id=$1 AND c.id=ANY($2::uuid[]) AND c.taxas_centavos > (
                    SELECT COALESCE(SUM(t.valor_centavos),0) FROM conciliacao_taxas t
                    WHERE t.empresa_id=c.empresa_id AND t.cartao_id=c.id
                ) AND c.liquido_centavos <= (
                    SELECT COALESCE(SUM(v.valor_centavos),0) FROM conciliacao_vinculos v
                    WHERE v.empresa_id=c.empresa_id AND v.cartao_id=c.id AND v.desfeito_em IS NULL
                )`, [empresa, [...cartoes]]);
            if (pendentes.length) {
                const { plano_taxas_id } = await configurar(client, empresa);
                if (!plano_taxas_id) return error('Escolha o plano de despesas em Configurações → Contabilização automática de taxas antes de vincular este repasse.');
                if (pendentes.some(c => !c.retencao_comprovada)) error('Confira o valor bruto, o líquido e as taxas no relatório antes de vincular este repasse.');
                await registrarTaxas(client, empresa, usuario, {
                    cartoes: pendentes.map(c => c.id), plano_conta_id: plano_taxas_id,
                    retencao_confirmada: true, agrupamento: 'diario',
                });
            }
        }
        await auditar(client,empresa,usuario,'vincular',alocacoes); return {quantidade:alocacoes.length};
    });
}
async function inserirVinculo(client: PoolClient,empresa: string,usuario: string,a: z.infer<typeof allocationSchema>) {
    return (await client.query(`INSERT INTO conciliacao_vinculos(empresa_id,usuario_id,movimento_id,valor_centavos,movimentacao_id,recebimento_id,cartao_id,transferencia_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,[empresa,usuario,a.movimento_id,a.valor_centavos,a.movimentacao_id ?? null,a.recebimento_id ?? null,a.cartao_id ?? null,a.transferencia_id ?? null])).rows[0] as {id:string};
}
export async function lancar(empresa: string,usuario: string,input:z.infer<typeof quickSchema>) {
    return transacao(empresa,async client=>{
        const m = (await client.query(`SELECT m.*,abs(valor_centavos)-COALESCE((SELECT SUM(valor_centavos) FROM conciliacao_vinculos WHERE empresa_id=m.empresa_id AND movimento_id=m.id AND desfeito_em IS NULL),0) disponivel
            FROM conciliacao_movimentos m WHERE empresa_id=$1 AND id=$2 FOR UPDATE`,[empresa,input.movimento_id])).rows[0];
        if (!m || Number(m.disponivel)<=0 || m.ignorado_motivo) error('Movimento indisponível ou já conciliado');
        const value = input.valor_centavos ?? Number(m.disponivel);
        if(value>Number(m.disponivel)) error('Valor acima do saldo bancário disponível');
        const tipo = Number(m.valor_centavos)>0?'receber':'pagar';
        if(input.lancamento_id) {
            const l=(await client.query('SELECT banco_id FROM lancamentos WHERE empresa_id=$1 AND id=$2 FOR UPDATE',[empresa,input.lancamento_id])).rows[0];
            if(!l || (l.banco_id && l.banco_id!==m.banco_id)) error('Conta pendente incompatível com o banco selecionado');
        }
        const created = input.lancamento_id ? {id:input.lancamento_id} : await createLaunches(empresa,{descricao:input.descricao,valor:value/100,tipo,
            data_vencimento:input.vencimento,banco_id:m.banco_id,plano_conta_id:input.plano_conta_id,pessoa_id:input.pessoa_id,num_doc:input.num_doc,observacoes:input.observacoes},client);
        const table=tipo==='receber'?'recebimentos':'movimentacoes';
        const baixa=await createSettlement(client,empresa,table,{lancamentoId:created.id!,bancoId:m.banco_id,formaPagamentoId:input.forma_pagamento_id,valor:value/100,data:new Date(m.data).toISOString().slice(0,10)});
        await inserirVinculo(client,empresa,usuario,{movimento_id:m.id,valor_centavos:value,...(tipo==='receber'?{recebimento_id:baixa.id}:{movimentacao_id:baixa.id})});
        await auditar(client,empresa,usuario,'lancar_e_conciliar',{input,lancamento_id:created.id,baixa_id:baixa.id,criada:!input.lancamento_id});
        return {lancamento_id:created.id,baixa_id:baixa.id};
    });
}
export async function desfazer(empresa:string,usuario:string,id:string,motivo:string) {
    return transacao(empresa,async client=>{
        const old=(await client.query('SELECT * FROM conciliacao_vinculos WHERE empresa_id=$1 AND id=$2 AND desfeito_em IS NULL FOR UPDATE',[empresa,id])).rows[0];
        if(!old) error('Vínculo não encontrado',404);
        await client.query('UPDATE conciliacao_vinculos SET desfeito_em=now(),motivo=$3 WHERE empresa_id=$1 AND id=$2',[empresa,id,motivo]);
        await client.query(`UPDATE conciliacao_transferencias SET estornada_em=now() WHERE empresa_id=$1 AND id IN(SELECT transferencia_id FROM conciliacao_repasses WHERE empresa_id=$1 AND vinculo_id=$2)`,[empresa,id]);
        await auditar(client,empresa,usuario,'desfazer_vinculo',{antes:old,motivo}); return {id};
    });
}
export async function revisar(empresa:string,usuario:string,id:string,motivo:string,ignorar:boolean) {
    return transacao(empresa,async client=>{
        const old=(await client.query('SELECT * FROM conciliacao_movimentos WHERE empresa_id=$1 AND id=$2 FOR UPDATE',[empresa,id])).rows[0];
        if(!old) error('Movimento não encontrado',404);
        if(ignorar && (await client.query('SELECT 1 FROM conciliacao_vinculos WHERE empresa_id=$1 AND movimento_id=$2 AND desfeito_em IS NULL',[empresa,id])).rowCount) error('Desfaça os vínculos antes de ignorar');
        await client.query('UPDATE conciliacao_movimentos SET revisao=false,ignorado_motivo=$3 WHERE empresa_id=$1 AND id=$2',[empresa,id,ignorar?motivo:null]);
        await auditar(client,empresa,usuario,ignorar?'ignorar':'revisar',{antes:old,motivo}); return {id};
    });
}
export async function transferir(empresa:string,usuario:string,input:z.infer<typeof transferSchema>) {
    return transacao(empresa,async client=>{
        const origem=await referencia(client,empresa,'conciliacao_locais',input.origem_id); await referencia(client,empresa,'conciliacao_locais',input.destino_id);
        if(origem.tipo==='fisico') {
            if(origem.abertura_centavos===null || input.saida<new Date(origem.abertura_data).toISOString().slice(0,10)) error('Confira a abertura do caixa físico antes de transferir recursos');
            const saldo=(await calcularRecursos(client,empresa,input.saida)).find(r=>r.id===origem.id);
            if(!saldo||Number(saldo.saldo_centavos)<input.valor_centavos) error('Saldo físico controlado insuficiente para este depósito');
            const future=(await client.query(`WITH eventos AS(
                SELECT r.data_recebimento::text data,round(r.valor*100)::bigint valor FROM conciliacao_origens o JOIN recebimentos r ON r.empresa_id=o.empresa_id AND r.id=o.recebimento_id WHERE o.empresa_id=$1 AND o.local_id=$2
                UNION ALL SELECT saida::date::text,-valor_centavos FROM conciliacao_transferencias WHERE empresa_id=$1 AND origem_id=$2 AND estornada_em IS NULL
                UNION ALL SELECT entrada::date::text,valor_centavos FROM conciliacao_transferencias WHERE empresa_id=$1 AND destino_id=$2 AND entrada IS NOT NULL AND estornada_em IS NULL
                UNION ALL SELECT $3::text,-$4::bigint), dias AS(SELECT data,SUM(valor) valor FROM eventos WHERE data>=$5::date::text GROUP BY data),
                saldos AS(SELECT $6::bigint+SUM(valor) OVER(ORDER BY data) saldo FROM dias)
                SELECT MIN(saldo) minimo FROM saldos`,[empresa,origem.id,input.saida,input.valor_centavos,origem.abertura_data,origem.abertura_centavos])).rows[0];
            if(Number(future.minimo)<0)error('Este depósito deixaria o caixa físico negativo em uma data posterior. Confira as movimentações já registradas.');
        }
        const id=randomUUID();
        await client.query(`INSERT INTO conciliacao_transferencias(id,empresa_id,origem_id,destino_id,valor_centavos,saida,entrada,historico,usuario_id)
            VALUES($1,$2,$3,$4,$5,$6::date,$7::date,$8,$9)`,[id,empresa,input.origem_id,input.destino_id,input.valor_centavos,input.saida,input.entrada ?? null,input.historico,usuario]);
        for(const m of input.movimentos) await inserirVinculo(client,empresa,usuario,{movimento_id:m,transferencia_id:id,valor_centavos:input.valor_centavos});
        await auditar(client,empresa,usuario,'transferir',{id,...input}); return {id};
    });
}
async function garantirTransito(client:PoolClient,empresa:string,adquirente:string,nome:string,abertura?:z.infer<typeof acquirerSchema>['abertura']) {
    const result = await client.query<{id:string}>(`INSERT INTO conciliacao_locais(empresa_id,adquirente_id,nome,tipo,abertura_centavos,abertura_data)
        VALUES($1,$2,$3,'adquirente',$4,$5::date)
        ON CONFLICT (empresa_id,adquirente_id) WHERE tipo='adquirente' DO UPDATE SET
            abertura_centavos=CASE WHEN $6 THEN excluded.abertura_centavos ELSE conciliacao_locais.abertura_centavos END,
            abertura_data=CASE WHEN $6 THEN excluded.abertura_data ELSE conciliacao_locais.abertura_data END
        RETURNING id`,[empresa,adquirente,`Trânsito ${nome}`,abertura?.valor_centavos??null,abertura?.data??null,abertura!==undefined]);
    return result.rows[0].id;
}
export async function salvarAdquirente(empresa:string,usuario:string,input:z.infer<typeof acquirerSchema>,id?:string) {
    return transacao(empresa,async client=>{
        for(const bank of input.bancos_destino) await referencia(client,empresa,'bancos',bank);
        if(id) await referencia(client,empresa,'conciliacao_adquirentes',id);
        const result=await client.query<{id:string}>(`INSERT INTO conciliacao_adquirentes(empresa_id,id,nome,bancos_destino,estabelecimentos) VALUES($1,$2,$3,$4,$5)
            ON CONFLICT(empresa_id,id) DO UPDATE SET nome=excluded.nome,bancos_destino=excluded.bancos_destino,estabelecimentos=excluded.estabelecimentos RETURNING id`,[empresa,id??randomUUID(),input.nome,input.bancos_destino,JSON.stringify(input.estabelecimentos)]);
        const adquirente = result.rows[0];
        await garantirTransito(client,empresa,adquirente.id,input.nome,input.abertura);
        await auditar(client,empresa,usuario,'adquirente',input);return adquirente;
    });
}
export async function salvarLocal(empresa:string,usuario:string,input:z.infer<typeof localSchema>) {
    return transacao(empresa,async client=>{
        if(input.tipo==='fisico' && (input.abertura_centavos??0)<0)error('A abertura conferida do caixa físico não pode ser negativa');
        if(input.banco_id) await referencia(client,empresa,'bancos',input.banco_id);
        if(input.adquirente_id) await referencia(client,empresa,'conciliacao_adquirentes',input.adquirente_id);
        const r=await client.query(`INSERT INTO conciliacao_locais(empresa_id,nome,tipo,banco_id,adquirente_id,abertura_centavos,abertura_data) VALUES($1,$2,$3,$4,$5,$6,$7::date) RETURNING id`,
            [empresa,input.nome,input.tipo,input.banco_id??null,input.adquirente_id??null,input.abertura_centavos??null,input.abertura_data??null]);
        await auditar(client,empresa,usuario,'local',input);return r.rows[0];
    });
}
export async function salvarConfig(empresa:string,usuario:string,input:z.infer<typeof settingsSchema>) {
    return transacao(empresa,async client=>{
        for(const c of input.contratos) await referencia(client,empresa,'conciliacao_adquirentes',c.adquirente_id);
        if (input.plano_taxas_id) {
            const plano = await client.query("SELECT 1 FROM planos_contas WHERE empresa_id=$1 AND id=$2 AND tipo IN ('pagar','ambos')", [empresa,input.plano_taxas_id]);
            if (!plano.rowCount) error('Selecione um plano de despesas desta empresa.');
        }
        const old=await configurar(client,empresa);
        const result = await client.query<{dados: z.infer<typeof settingsSchema>}>(`INSERT INTO conciliacao_config(empresa_id,dados) VALUES($1,$2)
            ON CONFLICT(empresa_id) DO UPDATE SET dados=CASE
                WHEN excluded.dados ? 'data_inicio_conciliacao' OR NOT (conciliacao_config.dados ? 'data_inicio_conciliacao') THEN excluded.dados
                ELSE excluded.dados || jsonb_build_object('data_inicio_conciliacao',conciliacao_config.dados->'data_inicio_conciliacao')
            END,updated_at=now() RETURNING dados`,[empresa,JSON.stringify(input)]);
        const updated = result.rows[0].dados;
        await auditar(client,empresa,usuario,'configuracao',{antes:old,depois:updated});return updated;
    });
}
export async function contabilizarTaxas(empresa:string,usuario:string,input:z.infer<typeof feeSchema>) {
    return transacao(empresa,client=>registrarTaxas(client,empresa,usuario,input));
}
async function registrarTaxas(client:PoolClient,empresa:string,usuario:string,input:z.infer<typeof feeSchema>) {
    const cards=(await client.query('SELECT * FROM conciliacao_cartoes WHERE empresa_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE',[empresa,[...new Set(input.cartoes)]])).rows;
    if(cards.length!==new Set(input.cartoes).size) error('Uma venda não pertence à empresa');
    const groups=new Map<string,{descricao:string;data:string;plano:string;centavos:number;items:{id:string;categoria:string;valor:number}[]}>();
    for(const c of cards) {
        if(c.status!=='aprovada' || c.revisao || Number(c.taxas_centavos)<0) error('Taxas em revisão ou venda não aprovada: não é possível contabilizar');
        const date=new Date(c.data).toISOString().slice(0,10);
        const amounts:Record<string,number>={mdr:Number(c.mdr_centavos??0),antecipacao:Number(c.antecipacao_centavos??0),outras:Number(c.outras_centavos??0),nao_discriminada:Number(c.nao_discriminada_centavos??0)};
        if(Object.values(amounts).reduce((a,b)=>a+b,0)!==Number(c.taxas_centavos)) error('Taxas não discriminadas: revise o relatório antes de contabilizar');
        for(const [categoria,valor] of Object.entries(amounts)) {
            if(valor<=0) continue;
            if((await client.query('SELECT 1 FROM conciliacao_taxas WHERE empresa_id=$1 AND cartao_id=$2 AND categoria=$3',[empresa,c.id,categoria])).rowCount) continue;
            const plano=input.planos?.[categoria as keyof NonNullable<typeof input.planos>]??input.plano_conta_id;
            const period=input.agrupamento==='mensal'?date.slice(0,7)+'-01':date;
            const key=[period,c.adquirente_id,c.estabelecimento,c.bandeira,c.modalidade,categoria,plano].join('|');
            let g=groups.get(key);if(!g) {g={descricao:`${categoria.toUpperCase()} — ${c.estabelecimento} — ${c.bandeira??''} ${c.modalidade??''} — ${period}`,data:period,plano,centavos:0,items:[]};groups.set(key,g);}
            g.centavos+=valor;g.items.push({id:c.id,categoria,valor});
        }
    }
    let form:string|undefined;
    if(input.retencao_confirmada && groups.size) {
        form=(await client.query("SELECT id FROM formas_pagamento WHERE empresa_id=$1 AND descricao='Retenção pela adquirente' AND banco_id IS NULL AND ativo ORDER BY created_at LIMIT 1 FOR SHARE",[empresa])).rows[0]?.id;
        if(!form) form=(await client.query("INSERT INTO formas_pagamento(id,empresa_id,descricao,tipo) VALUES($1,$2,'Retenção pela adquirente','outro') RETURNING id",[randomUUID(),empresa])).rows[0].id;
    }
    for(const g of groups.values()) {
        const launch=await createLaunches(empresa,{descricao:g.descricao.slice(0,250),valor:g.centavos/100,tipo:'pagar',data_vencimento:g.data,plano_conta_id:g.plano,observacoes:'Taxas da adquirente. Receita bruta permanece no Caixa Diário.'},client);
        const baixa=form ? await createSettlement(client,empresa,'movimentacoes',{lancamentoId:launch.id!,formaPagamentoId:form,valor:g.centavos/100,data:g.data}) : null;
        if(baixa) await client.query("UPDATE movimentacoes SET natureza_financeira='retencao' WHERE empresa_id=$1 AND id=$2",[empresa,baixa.id]);
        for(const item of g.items) await client.query('INSERT INTO conciliacao_taxas(empresa_id,cartao_id,categoria,valor_centavos,lancamento_id,movimentacao_id) VALUES($1,$2,$3,$4,$5,$6)',[empresa,item.id,item.categoria,item.valor,launch.id,baixa?.id??null]);
    }
    await auditar(client,empresa,usuario,'contabilizar_taxas',{...input,grupos:groups.size});return {contas_criadas:groups.size};
}
function cartaoAtendeFiltros(card: RecebivelCandidato, q: ListInput) {
    const tipo=card.modalidade?.trim().toLowerCase().replaceAll('é','e');
    const filtro=q.modalidade?.toLowerCase().replaceAll('é','e');
    const modalidade=tipo==='credito' ? (/^31\s+dias?\b/i.test(card.prazo?.trim()??'')?'credito com juros':'credito sem juros') : tipo;
    return (!filtro || tipo===filtro || modalidade===filtro)
        && (!q.bandeira || card.bandeira?.trim() === q.bandeira)
        && (!q.estabelecimento || card.estabelecimento.trim() === q.estabelecimento);
}

// Aplica a regra do importador aos arquivos antigos sem alterar o histórico.
const cartaoVisivelSql = `NOT (
    c.bruto_centavos IS NOT DISTINCT FROM 0 AND c.status <> 'chargeback'
    AND COALESCE(c.liquido_centavos,0)=0 AND COALESCE(c.taxas_centavos,0)=0
    AND COALESCE(c.mdr_centavos,0)=0 AND COALESCE(c.antecipacao_centavos,0)=0 AND COALESCE(c.outras_centavos,0)=0
    AND (c.status='cancelada' OR lower(trim(${prazoSql}))='cancelado')
    AND NOT EXISTS (SELECT 1 FROM conciliacao_taxas t WHERE t.empresa_id=c.empresa_id AND t.cartao_id=c.id)
    AND NOT EXISTS (SELECT 1 FROM conciliacao_vinculos v WHERE v.empresa_id=c.empresa_id AND v.cartao_id=c.id AND v.desfeito_em IS NULL)
)`;
const filtrosCartoesSql = (buscaRecebiveis = false) => `c.empresa_id=$1 AND ${cartaoVisivelSql} AND ($2::date IS NULL OR c.data>=($2::date::timestamp AT TIME ZONE 'UTC')) AND ($3::date IS NULL OR c.data<(($3::date+1)::timestamp AT TIME ZONE 'UTC'))
    AND ($4='' OR a.nome ILIKE '%'||$4||'%' OR c.estabelecimento ILIKE '%'||$4||'%' OR c.dados::text ILIKE '%'||$4||'%' OR (c.liquido_centavos::numeric/100)::text=replace($4,',','.')
        ${buscaRecebiveis ? `OR ${buscaPorValor('c.liquido_centavos','$4')}` : ''})
    AND ($5::uuid[] IS NULL OR a.bancos_destino && $5::uuid[])
    AND ($6='todos' OR ($6='pendentes' AND c.status<>'cancelada' AND (c.status<>'aprovada' OR c.liquido_centavos IS NULL OR COALESCE(v.alocado,0)<c.liquido_centavos))
        OR ($6='conciliados' AND c.status='aprovada' AND NOT c.revisao AND COALESCE(v.alocado,0)>=c.liquido_centavos))
    AND ($7::text IS NULL OR translate(lower(btrim(c.modalidade)),'é','e')=$7
        OR (translate(lower(btrim(c.modalidade)),'é','e')='credito'
            AND $7=CASE WHEN trim(${prazoSql}) ~* '^31[[:space:]]+dias?([^[:alnum:]_]|$)'
                THEN 'credito com juros' ELSE 'credito sem juros' END))
    AND ($8::text IS NULL OR btrim(c.bandeira)=$8)
    AND ($9::text IS NULL OR btrim(c.estabelecimento)=$9)`;

function parametrosCartoes(empresa: string, q: ListInput) {
    return [empresa,q.de??null,q.ate??null,q.busca,q.bancos===undefined?null:q.bancos?q.bancos.split(','):[],q.status,
        q.modalidade?.toLowerCase().replaceAll('é','e')??null,q.bandeira??null,q.estabelecimento??null];
}

export async function listarCartoes(empresa:string,q:ListInput) {
    const client=await pool.connect();try{
        const config=await configurar(client,empresa);
        const rows=(await client.query(`SELECT c.*,${prazoSql} AS prazo,a.nome adquirente,a.bancos_destino,COALESCE(v.alocado,0)::text alocado,COALESCE(t.valor,0)::text taxas_contabilizadas
            FROM conciliacao_cartoes c ${anexoCartao} JOIN conciliacao_adquirentes a ON a.empresa_id=c.empresa_id AND a.id=c.adquirente_id
            LEFT JOIN LATERAL(SELECT SUM(valor_centavos) alocado FROM conciliacao_vinculos WHERE empresa_id=c.empresa_id AND cartao_id=c.id AND desfeito_em IS NULL) v ON true
            LEFT JOIN LATERAL(SELECT SUM(valor_centavos) valor FROM conciliacao_taxas WHERE empresa_id=c.empresa_id AND cartao_id=c.id) t ON true
            WHERE ${filtrosCartoesSql(q.busca_recebiveis !== undefined)}
            ORDER BY c.data DESC,c.id LIMIT 50 OFFSET $10`,[...parametrosCartoes(empresa,{...q,busca:q.busca_recebiveis ?? q.busca}),(q.pagina-1)*50])).rows;
        return rows.map(c=>{
            const date=new Date(c.data).toISOString().slice(0,10);
            const contracts=config.contratos.filter(t=>t.adquirente_id===c.adquirente_id && (!t.estabelecimento||t.estabelecimento===c.estabelecimento) && normalizar(t.bandeira)===normalizar(c.bandeira??'') && normalizar(t.modalidade)===normalizar(c.modalidade??'') && (c.parcelas??1)>=t.parcelas_min && (c.parcelas??1)<=t.parcelas_max && date>=t.inicio && date<=t.fim);
            const contrato=contracts.length===1?contracts[0]:null;
            const esperado=contrato && c.bruto_centavos!==null?Math.round(Number(c.bruto_centavos)*contrato.mdr_percentual/100):null;
            const estimada=c.status==='aprovada'&&!c.prevista?previsao(date,c.prazo,c.parcelas,Number(c.liquido_centavos),Number(c.alocado)):null;
            if(c.status==='aprovada' && prazoNormalizado(c.prazo)==='cancelado' && !c.revisao) {
                c.revisao=true;
                c.alertas.push('Prazo cancelado em venda aprovada. Confira o status com a adquirente.');
            }
            return {...c,estimada,conferencia_contratual:esperado===null||c.alertas.includes(avisoRateioRede)?'Não verificada':Math.abs(esperado-Number(c.mdr_centavos))<=config.tolerancia_centavos?'Confere':'Divergente',mdr_esperado:esperado,
                situacao:c.revisao?'Em revisão':c.status!=='aprovada'?c.status:Number(c.alocado)>=Number(c.liquido_centavos)?'Conciliado':Number(c.alocado)>0?'Parcialmente recebido':!c.prevista&&!estimada?'Data não identificada':new Date(c.prevista??estimada)<new Date(new Date().toISOString().slice(0,10))?'Atrasado':'Aguardando depósito'};
        });
    }finally{client.release();}
}
export async function resumoCartoes(empresa:string,q:ListInput) {
    return (await pool.query(`SELECT COUNT(*)::int registros,
        COALESCE(SUM(c.bruto_centavos) FILTER(WHERE c.status='aprovada'),0)::text bruto,
        COALESCE(SUM(c.liquido_centavos) FILTER(WHERE c.status='aprovada'),0)::text liquido,
        COALESCE(SUM(c.taxas_centavos) FILTER(WHERE c.status='aprovada'),0)::text taxas,
        COALESCE(SUM(t.total),0)::text taxas_contabilizadas,
        COUNT(*) FILTER(WHERE c.revisao)::int divergencias,
        COUNT(*) FILTER(WHERE c.status='aprovada' AND COALESCE(v.alocado,0)<c.liquido_centavos)::int aguardando_deposito,
        COALESCE(SUM(v.alocado),0)::text observado_conciliado
        FROM conciliacao_cartoes c ${anexoCartao} JOIN conciliacao_adquirentes a ON a.empresa_id=c.empresa_id AND a.id=c.adquirente_id
        LEFT JOIN LATERAL(SELECT SUM(valor_centavos) total FROM conciliacao_taxas WHERE empresa_id=c.empresa_id AND cartao_id=c.id) t ON true
        LEFT JOIN LATERAL(SELECT SUM(valor_centavos) alocado FROM conciliacao_vinculos WHERE empresa_id=c.empresa_id AND cartao_id=c.id AND desfeito_em IS NULL) v ON true
        WHERE ${filtrosCartoesSql()}`,parametrosCartoes(empresa,q))).rows[0];
}
export async function historico(empresa:string,pagina:number,q?:ListInput) {
    return (await pool.query(`SELECT v.*,m.descricao,m.valor_centavos movimento_centavos FROM conciliacao_vinculos v JOIN conciliacao_movimentos m ON m.empresa_id=v.empresa_id AND m.id=v.movimento_id
        WHERE v.empresa_id=$1 AND ($3::date IS NULL OR m.data>=($3::date::timestamp AT TIME ZONE 'UTC')) AND ($4::date IS NULL OR m.data<(($4::date+1)::timestamp AT TIME ZONE 'UTC'))
          AND ($5::uuid[] IS NULL OR m.banco_id=ANY($5::uuid[])) AND ($6='' OR m.descricao ILIKE '%'||$6||'%')
        ORDER BY v.created_at DESC,v.id LIMIT 50 OFFSET $2`,[empresa,(pagina-1)*50,q?.de??null,q?.ate??null,q?.bancos===undefined?null:q.bancos?q.bancos.split(','):[],q?.busca??''])).rows;
}
export async function auditoria(empresa:string,pagina:number) {
    return (await pool.query('SELECT * FROM conciliacao_auditoria WHERE empresa_id=$1 ORDER BY created_at DESC,id LIMIT 50 OFFSET $2',[empresa,(pagina-1)*50])).rows;
}
export async function anexos(empresa:string) {
    return (await pool.query(`SELECT a.id,a.nome,a.categoria,a.formato,a.created_at,a.arquivado_em,a.usuario_id,u.nome usuario_nome,a.registros,a.novos,a.existentes,a.metadados,b.descricao banco,b.agencia,b.conta,c.nome adquirente
        FROM conciliacao_anexos a LEFT JOIN bancos b ON b.empresa_id=a.empresa_id AND b.id=a.banco_id LEFT JOIN conciliacao_adquirentes c ON c.empresa_id=a.empresa_id AND c.id=a.adquirente_id
        LEFT JOIN users u ON u.id=a.usuario_id
        WHERE a.empresa_id=$1 ORDER BY a.created_at DESC LIMIT 200`,[empresa])).rows;
}
export async function arquivo(empresa:string,id:string) {
    const r=(await pool.query('SELECT nome,conteudo,formato FROM conciliacao_anexos WHERE empresa_id=$1 AND id=$2',[empresa,id])).rows[0];
    if(!r) error('Anexo não encontrado',404); return r;
}
export async function arquivar(empresa:string,usuario:string,id:string,motivo:string) {
    return transacao(empresa,async client=>{
        const r=await client.query('UPDATE conciliacao_anexos SET arquivado_em=now() WHERE empresa_id=$1 AND id=$2 RETURNING id',[empresa,id]);
        if(!r.rowCount) error('Anexo não encontrado',404);
        await auditar(client,empresa,usuario,'arquivar_anexo',{id,motivo,politica:'Conteúdo e vínculos preservados para auditoria'});return {id};
    });
}

export async function classificarOrigem(empresa:string,usuario:string,recebimento:string,local:string) {
    return transacao(empresa,async client=>{
        const l=await referencia(client,empresa,'conciliacao_locais',local);
        if(l.tipo==='banco') error('Use a forma de pagamento para identificar recebimentos bancários');
        const r=(await client.query("SELECT * FROM recebimentos WHERE empresa_id=$1 AND id=$2 AND natureza_financeira='normal' FOR UPDATE",[empresa,recebimento])).rows[0];
        if(!r) error('Recebimento não encontrado',404);
        if((await client.query('SELECT 1 FROM conciliacao_vinculos WHERE empresa_id=$1 AND recebimento_id=$2 AND desfeito_em IS NULL',[empresa,recebimento])).rowCount) error('Desfaça os vínculos bancários antes de classificar a origem');
        await client.query('INSERT INTO conciliacao_origens(empresa_id,recebimento_id,local_id,usuario_id) VALUES($1,$2,$3,$4)',[empresa,recebimento,local,usuario]);
        await auditar(client,empresa,usuario,'classificar_origem',{recebimento_id:recebimento,local_id:local,valor:r.valor});return {recebimento_id:recebimento};
    });
}
export async function recursos(empresa:string) {
    const client=await pool.connect();try{return await calcularRecursos(client,empresa);}finally{client.release();}
}
async function calcularRecursos(client:PoolClient,empresa:string,ate?:string) {
    return (await client.query(`WITH eventos AS(
        SELECT o.local_id,r.data_recebimento::timestamp AT TIME ZONE 'UTC' data,round(r.valor*100)::bigint valor FROM conciliacao_origens o
          JOIN recebimentos r ON r.empresa_id=o.empresa_id AND r.id=o.recebimento_id WHERE o.empresa_id=$1
        UNION ALL SELECT local.id,r.data_recebimento::timestamp AT TIME ZONE 'UTC',round(r.valor*100)::bigint FROM recebimentos r
          JOIN formas_pagamento f ON f.empresa_id=r.empresa_id AND f.id=r.forma_pagamento_id
          JOIN conciliacao_locais local ON local.empresa_id=r.empresa_id AND local.banco_id=f.banco_id
          WHERE r.empresa_id=$1 AND r.natureza_financeira='normal' AND NOT EXISTS(SELECT 1 FROM conciliacao_origens o WHERE o.empresa_id=r.empresa_id AND o.recebimento_id=r.id)
        UNION ALL SELECT local.id,m.data_movimentacao::timestamp AT TIME ZONE 'UTC',-round(m.valor*100)::bigint FROM movimentacoes m
          JOIN formas_pagamento f ON f.empresa_id=m.empresa_id AND f.id=m.forma_pagamento_id JOIN conciliacao_locais local ON local.empresa_id=m.empresa_id AND local.banco_id=f.banco_id
          WHERE m.empresa_id=$1 AND m.natureza_financeira='normal'
        UNION ALL SELECT l.id,m.data_movimentacao::timestamp AT TIME ZONE 'UTC',-t.valor_centavos FROM conciliacao_taxas t
          JOIN conciliacao_cartoes c ON c.empresa_id=t.empresa_id AND c.id=t.cartao_id JOIN movimentacoes m ON m.empresa_id=t.empresa_id AND m.id=t.movimentacao_id
          JOIN conciliacao_locais l ON l.empresa_id=c.empresa_id AND l.adquirente_id=c.adquirente_id WHERE t.empresa_id=$1
        UNION ALL SELECT origem_id,saida,-valor_centavos FROM conciliacao_transferencias WHERE empresa_id=$1 AND estornada_em IS NULL
        UNION ALL SELECT destino_id,entrada,valor_centavos FROM conciliacao_transferencias WHERE empresa_id=$1 AND entrada IS NOT NULL AND estornada_em IS NULL
    ) SELECT l.*,COALESCE(SUM(e.valor),0)::text movimento_centavos,CASE WHEN l.abertura_centavos IS NULL THEN NULL ELSE l.abertura_centavos+COALESCE(SUM(e.valor),0) END::text saldo_centavos
        FROM conciliacao_locais l LEFT JOIN eventos e ON e.local_id=l.id AND (l.abertura_data IS NULL OR e.data>=l.abertura_data) AND ($2::date IS NULL OR e.data<$2::date+1)
        WHERE l.empresa_id=$1 GROUP BY l.empresa_id,l.id ORDER BY l.nome`,[empresa,ate??null])).rows;
}
export async function listarTransferencias(empresa:string) {
    return (await pool.query(`SELECT t.*,o.nome origem,d.nome destino FROM conciliacao_transferencias t JOIN conciliacao_locais o ON o.empresa_id=t.empresa_id AND o.id=t.origem_id
        JOIN conciliacao_locais d ON d.empresa_id=t.empresa_id AND d.id=t.destino_id WHERE t.empresa_id=$1 ORDER BY t.created_at DESC LIMIT 200`,[empresa])).rows;
}
export async function confirmarEntrada(empresa:string,usuario:string,id:string,data:string) {
    return transacao(empresa,async client=>{
        const t=(await client.query('UPDATE conciliacao_transferencias SET entrada=$3::date WHERE empresa_id=$1 AND id=$2 AND entrada IS NULL RETURNING *',[empresa,id,data])).rows[0];
        if(!t) error('Transferência não encontrada ou já recebida');
        await auditar(client,empresa,usuario,'confirmar_entrada',{id,data});return {id};
    });
}
export async function origensDisponiveis(empresa:string,busca:string) {
    return (await pool.query(`SELECT r.id,r.valor,r.data_recebimento::text data,l.descricao FROM recebimentos r JOIN lancamentos l ON l.empresa_id=r.empresa_id AND l.id=r.lancamento_id
        WHERE r.empresa_id=$1 AND r.natureza_financeira='normal' AND l.descricao ILIKE '%'||$2||'%'
        AND NOT EXISTS(SELECT 1 FROM conciliacao_origens o WHERE o.empresa_id=r.empresa_id AND o.recebimento_id=r.id)
        AND NOT EXISTS(SELECT 1 FROM conciliacao_vinculos v WHERE v.empresa_id=r.empresa_id AND v.recebimento_id=r.id AND v.desfeito_em IS NULL)
        ORDER BY r.data_recebimento DESC,r.id LIMIT 100`,[empresa,busca])).rows;
}
export async function revisarCartao(empresa:string,usuario:string,id:string,input:z.infer<typeof cardReviewSchema>) {
    return transacao(empresa,async client=>{
        const old=(await client.query('SELECT * FROM conciliacao_cartoes WHERE empresa_id=$1 AND id=$2 FOR UPDATE',[empresa,id])).rows[0];
        if(!old)error('Venda não encontrada',404);
        if((await client.query('SELECT 1 FROM conciliacao_taxas WHERE empresa_id=$1 AND cartao_id=$2 UNION ALL SELECT 1 FROM conciliacao_vinculos WHERE empresa_id=$1 AND cartao_id=$2 AND desfeito_em IS NULL',[empresa,id])).rowCount)error('Venda já contabilizada ou conciliada. Revisão de valores exige desfazer as operações dependentes.');
        const {motivo,...changes}=input;
        const updated={...old,...changes};
        const bruto=updated.bruto_centavos===null?null:Number(updated.bruto_centavos),liquido=updated.liquido_centavos===null?null:Number(updated.liquido_centavos),taxas=updated.taxas_centavos===null?null:Number(updated.taxas_centavos);
        const naoDiscriminada=taxas===null?null:taxas-Number(updated.mdr_centavos??0)-Number(updated.antecipacao_centavos??0)-Number(updated.outras_centavos??0);
        if(bruto===null||liquido===null||taxas===null||bruto-taxas!==liquido||naoDiscriminada===null||naoDiscriminada<0)error('Confira bruto, líquido e componentes das taxas. A revisão não pode ocultar diferenças.');
        if(old.status!=='aprovada')error('Cancelamentos, chargebacks e status desconhecidos exigem relatório de ajustes; não podem virar vendas aprovadas pela revisão.');
        const fields=Object.entries(changes),values:unknown[]=[empresa,id,...fields.map(([,v])=>v),naoDiscriminada];
        await client.query(`UPDATE conciliacao_cartoes SET ${fields.map(([k],i)=>`${k}=$${i+3},`).join('')} nao_discriminada_centavos=$${values.length},revisao=false WHERE empresa_id=$1 AND id=$2`,values);
        await auditar(client,empresa,usuario,'revisar_cartao',{antes:old,alteracoes:changes,motivo,nao_discriminada_centavos:naoDiscriminada});return{id};
    });
}
export async function rejeitarSugestao(empresa:string,usuario:string,movimento:string,alvo:string,origem:string) {
    return transacao(empresa,async client=>{
        const m=(await client.query('SELECT id FROM conciliacao_movimentos WHERE empresa_id=$1 AND id=$2',[empresa,movimento])).rows[0];
        if(!m)error('Movimento não encontrado',404);
        await client.query('INSERT INTO conciliacao_rejeicoes(empresa_id,movimento_id,alvo_id,origem,usuario_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[empresa,movimento,alvo,origem,usuario]);
        await auditar(client,empresa,usuario,'rejeitar_sugestao',{movimento,alvo,origem});return{movimento};
    });
}
