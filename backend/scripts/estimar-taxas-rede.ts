// Uso: tsx scripts/estimar-taxas-rede.ts UUID_DA_EMPRESA [--aplicar]
// Por padrão, apenas simula. Reprocessa o anexo com o mesmo importador das vendas novas.
import { z } from 'zod';
import { pool } from '../src/db';
import { importarCartoes, avisoRateioRede } from '../src/conciliacao/importadores';

async function executar() {
    const empresa=z.string().uuid().parse(process.argv[2]);
    const aplicar=process.argv[3]==='--aplicar';
    const client=await pool.connect();
    try {
        await client.query(aplicar?'BEGIN':'BEGIN READ ONLY');
        if(aplicar) await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 17))',[empresa]);
        const pendentes=await client.query(`SELECT c.id,c.anexo_id,c.identidade,c.estabelecimento,c.assinatura,
                c.bruto_centavos,c.liquido_centavos,c.taxas_centavos
            FROM conciliacao_cartoes c JOIN conciliacao_anexos a ON a.empresa_id=c.empresa_id AND a.id=c.anexo_id
            WHERE c.empresa_id=$1 AND a.formato='rede' AND c.status='aprovada' AND c.revisao
                AND c.mdr_centavos=0 AND c.antecipacao_centavos=0 AND COALESCE(c.outras_centavos,0)=0
                AND c.taxas_centavos>0 AND c.nao_discriminada_centavos=c.taxas_centavos
                AND c.alertas=jsonb_build_array('Taxas não discriminadas/inconsistentes: '||c.taxas_centavos||' centavos')
                AND NOT EXISTS(SELECT 1 FROM conciliacao_vinculos v WHERE v.empresa_id=c.empresa_id AND v.cartao_id=c.id)
                AND NOT EXISTS(SELECT 1 FROM conciliacao_taxas t WHERE t.empresa_id=c.empresa_id AND t.cartao_id=c.id)
            ORDER BY c.anexo_id,c.id ${aplicar?'FOR UPDATE OF c':''}`,[empresa]);
        let quantidade=0;
        for(const anexo of new Set(pendentes.rows.map(r=>r.anexo_id))) {
            const {conteudo,metadados}=(await client.query('SELECT conteudo,metadados FROM conciliacao_anexos WHERE empresa_id=$1 AND id=$2',[empresa,anexo])).rows[0];
            const {cartoes}=importarCartoes(conteudo,metadados.mapeamento,'rede');
            const estimados=new Map(cartoes.filter(c=>c.alertas.includes(avisoRateioRede))
                .map(c=>[JSON.stringify([c.estabelecimento,c.identidade,c.assinatura]),c]));
            for(const r of pendentes.rows.filter(row=>row.anexo_id===anexo)) {
                const venda=estimados.get(JSON.stringify([r.estabelecimento,r.identidade,r.assinatura]));
                if(!venda || venda.bruto_centavos!==Number(r.bruto_centavos) || venda.liquido_centavos!==Number(r.liquido_centavos)
                    || venda.taxas_centavos!==Number(r.taxas_centavos)) continue;
                if(aplicar) await client.query(`UPDATE conciliacao_cartoes SET mdr_centavos=$3,antecipacao_centavos=$4,
                    nao_discriminada_centavos=0,alertas=$5,revisao=false WHERE empresa_id=$1 AND id=$2`,
                    [empresa,r.id,venda.mdr_centavos,venda.antecipacao_centavos,JSON.stringify(venda.alertas)]);
                quantidade++;
            }
        }
        await client.query(aplicar?'COMMIT':'ROLLBACK');
        console.log(aplicar?'Vendas atualizadas':'Vendas elegíveis',quantidade);
    } catch(e) {
        await client.query('ROLLBACK');
        throw e;
    } finally { client.release(); }
}
executar().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>pool.end());
