// Integração real em schema exclusivo, sem lançamentos em empresas de produção.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { pool } from '../src/db';
import * as service from '../src/conciliacao/conciliacao.service';
import { createLaunches } from '../src/lancamentos/lancamentos.service';
import { createSettlement } from '../src/lancamentos/settlement.service';
import { listRecords, dashboardSummary } from '../src/resources/list.service';
import { listSchema, settingsSchema } from '../src/conciliacao/conciliacao.schemas';
import { updateCompanySettings } from '../src/empresas/empresas.service';
import { hash } from '../src/conciliacao/importadores';
import { fixtureOfx } from './fixtures/conciliacao';

async function run(){
    const name='audit_conc_'+randomUUID().replace(/-/g,'');
    const admin=await pool.connect(), originalConnect=pool.connect,originalQuery=pool.query;
    const isolated=new pg.Pool({connectionString:process.env.DATABASE_URL,options:`-c search_path=${name} -c timezone=UTC`,max:8});
    try{
        await admin.query(`CREATE SCHEMA ${name}`);
        await admin.query(`SET search_path TO ${name}`);
        for(const table of ['empresas','bancos','formas_pagamento','planos_contas','pessoas','lancamentos','movimentacoes','recebimentos','tipos_caixa_diario'])
            await admin.query(`CREATE TABLE ${name}.${table} (LIKE public.${table} INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
        await admin.query(`CREATE SEQUENCE ${name}.audit_numero`);
        await admin.query(`ALTER TABLE ${name}.lancamentos ALTER COLUMN numero SET DEFAULT nextval('${name}.audit_numero')`);
        const indexes=(await admin.query("SELECT indexname FROM pg_indexes WHERE schemaname=$1 AND tablename='bancos' AND indexdef LIKE '%lower(btrim(descricao))%'",[name])).rows;
        for(const idx of indexes) await admin.query(`ALTER INDEX ${name}."${idx.indexname}" RENAME TO bancos_empresa_nome_unique`);
        const migration=await readFile('migrations/017_conciliacao.sql','utf8');
        // Índices antigos são resolvidos somente no schema de testes.
        await admin.query(migration);await admin.query(migration);
        pool.connect=isolated.connect.bind(isolated) as typeof pool.connect;
        pool.query=isolated.query.bind(isolated) as typeof pool.query;
        const e=randomUUID(),e2=randomUUID(),user=randomUUID(),bank=randomUUID(),bank2=randomUUID(),form=randomUUID(),plan=randomUUID();
        await pool.query("INSERT INTO empresas(id,nome) VALUES($1,'Empresa sintética A'),($2,'Empresa sintética B')",[e,e2]);
        await pool.query("INSERT INTO bancos(id,empresa_id,descricao,agencia,conta) VALUES($1,$2,'Itaú','4840','273082'),($3,$2,'Itaú','1234','567890')",[bank,e,bank2]);
        await pool.query("INSERT INTO formas_pagamento(id,empresa_id,descricao,tipo,banco_id) VALUES($1,$2,'Pix','pix',$3)",[form,e,bank]);
        await pool.query("INSERT INTO planos_contas(id,empresa_id,descricao,tipo) VALUES($1,$2,'Despesas','pagar')",[plan,e]);
        const input={categoria:'banco' as const,banco_id:bank,nome:'itau.ofx',formato:'ofx' as const,arquivo:Buffer.from(fixtureOfx()).toString('base64'),confirmar:false};
        const preview=await service.importar(e,user,input);assert.equal(preview.novos,1);
        assert.equal((await pool.query('SELECT COUNT(*)::int n FROM conciliacao_movimentos')).rows[0].n,0,'prévia não escreve');
        const confirmed=await service.importar(e,user,{...input,confirmar:true,previa_hash:preview.previa_hash});assert.equal(confirmed.novos,1);
        const again=await service.importar(e,user,input);assert.equal(again.existentes,1);await service.importar(e,user,{...input,confirmar:true,previa_hash:again.previa_hash});
        const m=(await pool.query('SELECT * FROM conciliacao_movimentos')).rows[0];
        await assert.rejects(service.arquivo(e2,'anexo_id' in confirmed?String(confirmed.anexo_id):randomUUID()),/Anexo não encontrado/);
        const conflicting={...input,arquivo:Buffer.from(fixtureOfx('gasolina','-51.00')).toString('base64')};
        const conflictPreview=await service.importar(e,user,conflicting);assert.equal(conflictPreview.conflitos,1);
        await assert.rejects(service.importar(e,user,{...conflicting,confirmar:true,previa_hash:conflictPreview.previa_hash}),/conteúdo divergente/);
        const noId={...input,arquivo:Buffer.from(fixtureOfx('','-2.00','4840273082','Sem identificador')).toString('base64')};
        const noIdPreview=await service.importar(e,user,noId);await service.importar(e,user,{...noId,confirmar:true,previa_hash:noIdPreview.previa_hash});
        const overlapped={...noId,arquivo:Buffer.from(fixtureOfx('','-2.00','4840273082','Sem identificador')+'\n').toString('base64')};
        assert.equal((await service.importar(e,user,overlapped)).registros[0].status,'ambiguo');
        const resolved={...overlapped,resolucoes:{'1':'novo' as const}},resolvedPreview=await service.importar(e,user,resolved);
        await service.importar(e,user,{...resolved,confirmar:true,previa_hash:resolvedPreview.previa_hash});
        assert.equal((await pool.query("SELECT COUNT(*)::int n FROM conciliacao_movimentos WHERE descricao='Sem identificador'")).rows[0].n,2,'duas movimentações legítimas sem ID preservadas após revisão');
        // As linhas sem identidade comprovada não entram nas etapas seguintes deste cenário.
        for(const r of (await pool.query("SELECT id FROM conciliacao_movimentos WHERE descricao='Sem identificador'")).rows)
            await service.revisar(e,user,r.id,'Isolamento das linhas do cenário de ambiguidades',true);
        await assert.rejects(service.importar(e2,user,input),/Referência não encontrada/);
        const c=await pool.connect();let launch:string,baixa:string;
        try{await c.query('BEGIN');launch=(await createLaunches(e,{descricao:'Gasolina',tipo:'pagar',valor:50,data_vencimento:'2026-10-10',banco_id:bank},c)).id!;
            baixa=(await createSettlement(c,e,'movimentacoes',{lancamentoId:launch,formaPagamentoId:form,bancoId:bank,valor:50,data:'2026-10-10'})).id;await c.query('COMMIT');}finally{c.release();}
        const q=listSchema.parse({});
        await pool.query(`INSERT INTO conciliacao_movimentos(empresa_id,banco_id,anexo_id,identidade,assinatura,data,data_original,valor_centavos,descricao,descricao_normalizada,bruto)
            SELECT $1,$2,$3,'ordem-banco:'||n,'fixture-ordenacao-'||n,CASE WHEN n<=25 THEN '2026-10-01'::timestamptz ELSE '2026-10-02'::timestamptz END,
            CASE WHEN n<=25 THEN '20261001' ELSE '20261002' END,-1,'Sem correspondência '||n,'sem correspondencia','{}'::jsonb FROM generate_series(1,51) n`,[e,bank,m.anexo_id]);
        const listed=await service.listar(e,q);assert.equal(listed.sugestoes[m.id][0].confianca,'Alta confiança');
        assert.equal(listed.sugestoes[m.id][0].registro.id,baixa,'sugestão inclui o registro financeiro para exibir sem navegar de página');
        assert.equal(listed.movimentos[0].id,m.id,'sugestão posterior em data sobe antes de 51 movimentos antigos sem vínculo');
        const secondPage=await service.listar(e,{...q,pagina:2});
        const ordered=[...listed.movimentos,...secondPage.movimentos];
        assert.equal(ordered.length,52);assert.equal(new Set(ordered.map(r=>r.id)).size,52,'paginação não duplica nem omite movimentos');
        const dates=ordered.slice(1).map(r=>new Date(r.data).toISOString());assert.deepEqual(dates,[...dates].sort(),'grupo sem sugestões mantém data crescente');
        await pool.query("UPDATE conciliacao_movimentos SET ignorado_motivo='Fixture de ordenação concluída' WHERE empresa_id=$1 AND identidade LIKE 'ordem-banco:%'",[e]);
        const alloc={movimento_id:m.id,movimentacao_id:baixa,valor_centavos:5000};
        const results=await Promise.allSettled([service.vincular(e,user,[alloc]),service.vincular(e,user,[alloc])]);
        assert.equal(results.filter(r=>r.status==='fulfilled').length,1,'só uma alocação concorrente vence');
        assert.equal((await service.listar(e,q)).movimentos.length,0);
        const link=(await service.historico(e,1))[0];await service.desfazer(e,user,link.id,'Teste de reversão auditada');
        assert.equal((await service.listar(e,q)).movimentos.length,1);assert.equal((await pool.query('SELECT COUNT(*)::int n FROM movimentacoes')).rows[0].n,1);
        await service.vincular(e,user,[{...alloc,valor_centavos:1000}]);
        assert.equal(Number((await service.listar(e,q)).movimentos[0].disponivel),4000,'alocação parcial mantém restante');
        await service.vincular(e,user,[{...alloc,valor_centavos:4000}]);
        await assert.rejects(pool.query('UPDATE movimentacoes SET valor=49 WHERE empresa_id=$1 AND id=$2',[e,baixa]),/Baixa conciliada/);
        await assert.rejects(pool.query('UPDATE formas_pagamento SET banco_id=$3 WHERE empresa_id=$1 AND id=$2',[e,form,bank2]),/conciliações/);
        // Lançamento ausente transacional, idempotência por saldo e baixa na data do extrato.
        const tariff={...input,arquivo:Buffer.from(fixtureOfx('tarifa','-10.00','4840273082','Tarifa')).toString('base64')};
        const tp=await service.importar(e,user,tariff);await service.importar(e,user,{...tariff,confirmar:true,previa_hash:tp.previa_hash});
        const tm=(await pool.query("SELECT id FROM conciliacao_movimentos WHERE identidade='id:tarifa'")).rows[0];
        const quick={movimento_id:tm.id,descricao:'Tarifa bancária',vencimento:'2026-11-18',forma_pagamento_id:form,plano_conta_id:plan};
        const created=await service.lancar(e,user,quick);assert.equal((await pool.query('SELECT data_movimentacao::text data FROM movimentacoes WHERE id=$1',[created.baixa_id])).rows[0].data,'2026-10-10');
        await assert.rejects(service.lancar(e,user,quick),/indisponível|conciliado/);
        // Taxa retida 3,00 não gera saída bancária; receita não é criada pelo cartão.
        const a=await service.salvarAdquirente(e,user,{nome:'Mercado Pago genérico',bancos_destino:[bank],estabelecimentos:['loja']});
        const loadTransit=async(adquirente:string)=>(await pool.query(`SELECT id,nome,abertura_centavos,abertura_data::date::text abertura_data
            FROM conciliacao_locais WHERE empresa_id=$1 AND adquirente_id=$2`,[e,adquirente])).rows;
        const [automaticTransit]=await loadTransit(a.id);
        assert.equal(automaticTransit.nome,'Trânsito Mercado Pago genérico');
        assert.equal(automaticTransit.abertura_centavos,null,'sem abertura inventada');
        const acquirerInput={nome:'Mercado Pago genérico',bancos_destino:[bank],estabelecimentos:['loja']};
        await service.salvarAdquirente(e,user,{...acquirerInput,abertura:{valor_centavos:0,data:'2026-10-01'}},a.id);
        await service.salvarAdquirente(e,user,acquirerInput,a.id);
        assert.deepEqual(await loadTransit(a.id),[{...automaticTransit,abertura_centavos:'0',abertura_data:'2026-10-01'}]);
        const csv=Buffer.from('data;status;bruto;liquido;mdr;taxas;id;loja\n08/10/2026;aprovada;100,00;97,00;3,00;3,00;v1;loja').toString('base64');
        const cardInput={categoria:'cartao' as const,adquirente_id:a.id,nome:'mp.csv',formato:'csv' as const,arquivo:csv,confirmar:false,mapeamento:{decimal:',' as const,data_formato:'br' as const,colunas:{data:'data',status:'status',bruto:'bruto',liquido:'liquido',mdr:'mdr',taxas:'taxas',identificador:'id',estabelecimento:'loja'}}};
        const cp=await service.importar(e,user,cardInput);await service.importar(e,user,{...cardInput,confirmar:true,previa_hash:cp.previa_hash});
        const card=(await service.listarCartoes(e,q))[0];assert.equal(card.revisao,false);
        const acquirerSearch={...q,modo:'cartoes' as const,busca:'Mercado Pago genérico'};
        assert.equal((await service.listarCartoes(e,acquirerSearch)).length,1,'busca considera nome da adquirente ausente no conteúdo do CSV');
        assert.equal((await service.resumoCartoes(e,acquirerSearch)).registros,1,'indicadores usam a mesma busca por adquirente');
        const before=(await pool.query("SELECT COUNT(*)::int n FROM lancamentos WHERE tipo='receber'")).rows[0].n;
        assert.equal((await service.contabilizarTaxas(e,user,{cartoes:[card.id],plano_conta_id:plan,retencao_confirmada:true,agrupamento:'diario'})).contas_criadas,1);
        assert.equal((await service.contabilizarTaxas(e,user,{cartoes:[card.id],plano_conta_id:plan,retencao_confirmada:true,agrupamento:'diario'})).contas_criadas,0);
        assert.equal((await pool.query("SELECT COUNT(*)::int n FROM lancamentos WHERE tipo='receber'")).rows[0].n,before);
        const cash=await listRecords({table:'caixa',fields:[]},{},[e],{banco_id:bank});assert.equal(cash.data.some((r:{descricao:string})=>r.descricao.startsWith('MDR')),false);
        assert.equal((await dashboardSummary([e],'2026-11-18')).data.pagar,0);
        const transit=automaticTransit;
        const cc=await pool.connect();let receipt:string;
        try{await cc.query('BEGIN');const revenue=await createLaunches(e,{descricao:'Caixa Diário bruto',tipo:'receber',valor:100,data_vencimento:'2026-10-10'},cc);
            receipt=(await createSettlement(cc,e,'recebimentos',{lancamentoId:revenue.id!,formaPagamentoId:form,bancoId:bank,valor:100,data:'2026-10-10'})).id;await cc.query('COMMIT');}finally{cc.release();}
        await service.classificarOrigem(e,user,receipt,transit.id);
        const deposit={...input,arquivo:Buffer.from(fixtureOfx('deposito','97.00','4840273082','Repasse')).toString('base64')};
        const dp=await service.importar(e,user,deposit);await service.importar(e,user,{...deposit,confirmar:true,previa_hash:dp.previa_hash});
        const dm=(await pool.query("SELECT id FROM conciliacao_movimentos WHERE identidade='id:deposito'")).rows[0];
        const beforeSuggestions=(await pool.query('SELECT (SELECT COUNT(*) FROM conciliacao_vinculos) vinculos,(SELECT COUNT(*) FROM conciliacao_transferencias) transferencias')).rows[0];
        const cardListing=await service.listar(e,acquirerSearch);
        assert.ok(!cardListing.movimentos.some(m=>m.id===dm.id),'aba de cartões esconde depósito sem RECEBIMENTO REDE');
        assert.ok((await service.listar(e,{...q,busca:'Repasse'})).movimentos.some(m=>m.id===dm.id),'conciliação bancária mantém o depósito genérico');
        assert.deepEqual((await pool.query('SELECT (SELECT COUNT(*) FROM conciliacao_vinculos) vinculos,(SELECT COUNT(*) FROM conciliacao_transferencias) transferencias')).rows[0],beforeSuggestions,'sugerir não grava vínculos nem repasses');
        assert.equal((await service.listar(e2,acquirerSearch)).movimentos.length,0,'sugestões não atravessam empresas');
        await service.vincular(e,user,[{movimento_id:dm.id,cartao_id:card.id,valor_centavos:9700}]);
        assert.equal(Number((await service.recursos(e)).find(r=>r.id===transit.id).saldo_centavos),0,'100 bruto - 3 retenção - 97 repasse = 0');
        assert.equal((await service.listarCartoes(e,{...q,status:'conciliados'}))[0].situacao,'Conciliado');
        assert.equal((await service.resumoCartoes(e,{...q,status:'todos'})).observado_conciliado,'9700');
        const bankCash=await listRecords({table:'caixa',fields:[]},{},[e],{banco_id:bank});
        assert.equal(bankCash.data.some((r:{descricao:string})=>r.descricao==='Caixa Diário bruto'),false,'bruto não infla saldo bancário');
        assert.equal(bankCash.data.filter((r:{descricao:string})=>r.descricao==='Repasse da adquirente').length,1);
        const allCash=await listRecords({table:'caixa',fields:[]},{},[e]);
        assert.equal(Number(allCash.meta.movimento),37,'Gestão global inclui retenção virtual e transferências de resultado zero: 100 - 3 - 50 - 10');
        const repasseLink=(await service.historico(e,1)).find(h=>h.cartao_id===card.id);
        await service.desfazer(e,user,repasseLink.id,'Repasse desfeito para revisão');
        assert.equal(Number((await service.recursos(e)).find(r=>r.id===transit.id).saldo_centavos),9700,'estorno reabre trânsito sem apagar receita/taxa');
        const bankLocal=(await service.dadosIniciais(e)).locais.find((l:{banco_id:string})=>l.banco_id===bank);
        const physical=await service.salvarLocal(e,user,{nome:'Caixa físico conferido',tipo:'fisico',abertura_centavos:30000,abertura_data:'2026-10-01'});
        await service.transferir(e,user,{origem_id:physical.id,destino_id:bankLocal.id,valor_centavos:30000,saida:'2026-10-11',entrada:'2026-10-11',historico:'Depósito físico',movimentos:[]});
        assert.equal(Number((await service.recursos(e)).find(r=>r.id===physical.id).saldo_centavos),0);
        await assert.rejects(service.transferir(e,user,{origem_id:physical.id,destino_id:bankLocal.id,valor_centavos:1,saida:'2026-10-11',historico:'Não há saldo',movimentos:[]}),/insuficiente/);
        const concurrent={...input,arquivo:Buffer.from(fixtureOfx('concorrente','1.00')).toString('base64')};
        const concurrentPreview=await service.importar(e,user,concurrent);
        const races=await Promise.allSettled([service.importar(e,user,{...concurrent,confirmar:true,previa_hash:concurrentPreview.previa_hash}),service.importar(e,user,{...concurrent,confirmar:true,previa_hash:concurrentPreview.previa_hash})]);
        assert.equal(races.filter(r=>r.status==='fulfilled').length,1);
        assert.equal((await pool.query("SELECT COUNT(*)::int n FROM conciliacao_movimentos WHERE identidade='id:concorrente'")).rows[0].n,1);
        // Adquirente Rede: grupo cujas vendas estão além da primeira página.
        const rede=(await pool.query<{id:string}>(`INSERT INTO conciliacao_adquirentes(empresa_id,nome,bancos_destino,estabelecimentos)
            VALUES($1,'Rede',$2,'["75443708"]') RETURNING id`,[e,[bank]])).rows[0];
        const groupCsv=['data;status;bruto;liquido;mdr;taxas;id;loja;prevista;bandeira;modalidade',
            ...Array.from({length:50},(_,i)=>`01/09/2026;aprovada;200,00;200,00;0,00;0,00;filler-${i};75443708;13/10/2026;Mastercard;Crédito`),
            ...['50,00','30,00','17,00'].map((v,i)=>`10/10/2026;aprovada;${['51,00','31,00','18,00'][i]};${v};1,00;1,00;grupo-${i};75443708;13/10/2026;Visa;Crédito`)].join('\n');
        const groupInput={...cardInput,adquirente_id:rede.id,arquivo:Buffer.from(groupCsv).toString('base64'),mapeamento:{...cardInput.mapeamento,colunas:{...cardInput.mapeamento.colunas,prevista:'prevista',bandeira:'bandeira',modalidade:'modalidade'}}};
        const groupPreview=await service.importar(e,user,groupInput);await service.importar(e,user,{...groupInput,confirmar:true,previa_hash:groupPreview.previa_hash});
        const firstPage=await service.listarCartoes(e,{...q,busca:'Rede',modo:'cartoes'});assert.equal(firstPage.length,50);
        const groupedDeposit={...input,arquivo:Buffer.from(fixtureOfx('grupo-rede','97.00','4840273082','RECEBIMENTO REDE VISA CD0075443708').replace('20261010120000','20261013120000')).toString('base64')};
        const groupedPreview=await service.importar(e,user,groupedDeposit);await service.importar(e,user,{...groupedDeposit,confirmar:true,previa_hash:groupedPreview.previa_hash});
        const groupQuery={...q,modo:'cartoes' as const,busca:'Rede',de:'2026-10-13',ate:'2026-10-13'};
        const groups=await service.listar(e,groupQuery),groupMovement=groups.movimentos.find(m=>m.identidade==='id:grupo-rede')!;
        const suggestion=groups.sugestoes_cartoes[groupMovement.id][0];
        assert.equal(suggestion.cartoes.length,3);assert.equal(suggestion.valor_centavos,9700);
        const cardFilters={modalidade:'Crédito',bandeira:'Visa',estabelecimento:'75443708'};
        const filteredQuery=listSchema.parse({...q,modo:'cartoes',...cardFilters});
        assert.equal((await service.listarCartoes(e,filteredQuery)).length,3,'filtros consideram vendas além da primeira página');
        assert.equal((await service.resumoCartoes(e,filteredQuery)).liquido,'9700');
        assert.deepEqual(groups.filtros_cartoes.bandeira,['Mastercard','Visa']);
        const filteredSuggestions=await service.listar(e,{...groupQuery,...cardFilters});
        assert.deepEqual(filteredSuggestions.sugestoes_cartoes[groupMovement.id],[suggestion]);
        assert.equal((await service.listar(e,{...groupQuery,modalidade:'Débito'})).movimentos.length,0);
        const excluded={...groupQuery,...cardFilters,bandeira:'Mastercard'};
        const excludedListing=await service.listar(e,excluded);
        assert.equal(excludedListing.movimentos.length,0);
        assert.equal(excludedListing.indicadores.total,0);
        assert.deepEqual((await service.listar(e,{...excluded,previa_cartoes:'1'})).lote,[]);
        assert.ok(suggestion.cartoes.every(c=>!firstPage.some(p=>p.id===c.id)),'candidatos fora da página continuam revisáveis na sugestão');
        await pool.query(`INSERT INTO conciliacao_movimentos(empresa_id,banco_id,anexo_id,identidade,assinatura,data,data_original,valor_centavos,descricao,descricao_normalizada,bruto)
            SELECT $1,$2,$3,'ordem-cartoes:'||n,'fixture-cartoes-'||n,'2026-09-01'::timestamptz,'20260901',1,'RECEBIMENTO REDE sem vínculo '||n,'recebimento rede sem vinculo','{}'::jsonb FROM generate_series(1,51) n`,[e,bank,m.anexo_id]);
        const cardOrderQuery={...q,modo:'cartoes' as const,busca:'Rede'};
        const cardPage=await service.listar(e,cardOrderQuery),cardPage2=await service.listar(e,{...cardOrderQuery,pagina:2});
        assert.ok(cardPage.movimentos.some(row=>row.id===groupMovement.id),'sugestão de cartão aparece na primeira página antes dos 51 créditos anteriores');
        const cardOrder=[...cardPage.movimentos,...cardPage2.movimentos],allCardSuggestions={...cardPage.sugestoes_cartoes,...cardPage2.sugestoes_cartoes};
        const priority=cardOrder.map(row=>!!allCardSuggestions[row.id]?.length);
        assert.deepEqual(priority,[...priority].sort((a,b)=>Number(b)-Number(a)),'cartões agrupam sugestões antes das pendências sem correspondência');
        for(const hasSuggestion of [true,false]){
            const group=cardOrder.filter(row=>!!allCardSuggestions[row.id]?.length===hasSuggestion);
            const score=(id:string)=>Math.max(0,...(allCardSuggestions[id]||[]).map(s=>s.pontos));
            const expected=[...group].sort((a,b)=>score(b.id)-score(a.id)||new Date(a.data).getTime()-new Date(b.data).getTime()||a.id.localeCompare(b.id));
            assert.deepEqual(group.map(row=>row.id),expected.map(row=>row.id),'pontuação decrescente com data e ID como desempates');
        }
        const cardAllocations = suggestion.cartoes.map(c=>({movimento_id:groupMovement.id,cartao_id:c.id,valor_centavos:c.disponivel}));
        await assert.rejects(service.vincular(e,user,cardAllocations),/Escolha o plano de despesas/);
        assert.equal((await service.listar(e,groupQuery)).movimentos.length,1,'repasse sem plano é revertido');
        await service.salvarConfig(e,user,settingsSchema.parse({plano_taxas_id:plan}));
        const batchQuery={...groupQuery,...cardFilters};
        const {lote}=await service.listar(e,{...batchQuery,previa_cartoes:'1'});
        assert.equal(lote?.length,1);
        const batch={filtros:batchQuery,minimo:90,previa:hash(JSON.stringify(lote))};
        await assert.rejects(service.vincular(e,user,{...batch,minimo:suggestion.pontos+1}),/Nenhum vínculo/);
        await service.vincular(e,user,batch);
        await assert.rejects(service.vincular(e,user,batch),/sugestões mudaram/);
        assert.equal((await loadTransit(rede.id)).length,1,'o primeiro repasse cria um único trânsito para o cadastro antigo');
        assert.equal((await service.listar(e,groupQuery)).movimentos.length,0,'confirmar composição remove depósito das pendências');
        const cardIds = cardAllocations.map(a=>a.cartao_id);
        const fees = (await pool.query(`SELECT t.valor_centavos,m.natureza_financeira,l.banco_id,l.plano_conta_id
            FROM conciliacao_taxas t JOIN movimentacoes m ON m.empresa_id=t.empresa_id AND m.id=t.movimentacao_id
            JOIN lancamentos l ON l.empresa_id=t.empresa_id AND l.id=t.lancamento_id
            WHERE t.empresa_id=$1 AND t.cartao_id=ANY($2::uuid[])`,[e,cardIds])).rows;
        assert.equal(fees.length,3);
        assert.ok(fees.every(f=>Number(f.valor_centavos)===100&&f.natureza_financeira==='retencao'&&f.banco_id===null&&f.plano_conta_id===plan));
        assert.equal((await service.contabilizarTaxas(e,user,{cartoes:cardIds,plano_conta_id:plan,retencao_confirmada:true,agrupamento:'diario'})).contas_criadas,0);
        const periodClient=await pool.connect();
        try {
            await periodClient.query('BEGIN');
            for(const [name,due] of [['Aberta antiga','2018-01-01'],['Início incluso','2026-09-01'],['Fim incluso','2026-11-01'],['Após o fim','2026-11-02']]) {
                await createLaunches(e,{descricao:`Período teste ${name}`,tipo:'pagar',valor:11,data_vencimento:due,banco_id:bank},periodClient);
            }
            const paid=await createLaunches(e,{descricao:'Período teste Paga em 2026',tipo:'pagar',valor:11,data_vencimento:'2018-01-01',banco_id:bank},periodClient);
            await createSettlement(periodClient,e,'movimentacoes',{lancamentoId:paid.id!,formaPagamentoId:form,bancoId:bank,valor:11,data:'2026-10-10'});
            await periodClient.query('COMMIT');
        } finally {periodClient.release();}
        const automaticQuery=listSchema.parse({bancos:bank,busca:'Período teste'});
        const automatic=await service.listar(e,automaticQuery);
        assert.deepEqual(automatic.periodo_financeiro,{de:'2026-08-01',ate:'2026-11-01'},'busca textual não estreita a janela dos extratos do banco');
        assert.deepEqual(automatic.financeiros.map(f=>f.descricao),['Período teste Fim incluso','Período teste Paga em 2026','Período teste Início incluso']);
        assert.equal(automatic.financeiros[1].vencimento,'2018-01-01','baixa de 2026 preserva o vencimento de 2018');
        const custom=listSchema.parse({...automaticQuery,financeiro_periodo:'personalizado',financeiro_de:'2018-01-01',financeiro_ate:'2026-10-31'});
        assert.ok((await service.listar(e,custom)).financeiros.some(f=>f.descricao==='Período teste Aberta antiga'));
        const bankPeriod=listSchema.parse({bancos:bank,de:'2026-10-01',ate:'2026-10-31',status:'todos'});
        const beforeLimit=await service.listar(e,bankPeriod);
        assert.deepEqual(beforeLimit.periodo_financeiro,{de:'2026-09-01',ate:'2026-11-01'});
        await service.salvarConfig(e,user,settingsSchema.parse({plano_taxas_id:plan,data_inicio_conciliacao:'2026-09-01'}));
        assert.equal((await service.dadosIniciais(e)).config.data_inicio_conciliacao,'2026-09-01');
        await updateCompanySettings(e,{nome:'Empresa sintética A',caixa_data_inicio:'2026-10-01',data_inicio_conciliacao:'2026-11-01'});
        assert.equal((await service.dadosIniciais(e)).config.plano_taxas_id,plan,'alterar a data na empresa preserva as outras configurações');
        const afterLimit=await service.listar(e,bankPeriod);
        assert.equal(afterLimit.indicadores.total,beforeLimit.indicadores.total,'limite do Financeiro não corta o extrato');
        assert.ok(afterLimit.financeiros.every(f=>f.data>='2026-11-01'));
        assert.equal((await service.listar(e,custom)).financeiros.length,0,'período personalizado respeita a data inicial');
        assert.equal((await service.dadosIniciais(e2)).config.data_inicio_conciliacao,undefined);
        await service.salvarConfig(e,user,settingsSchema.parse({plano_taxas_id:plan}));
        assert.equal((await service.dadosIniciais(e)).config.data_inicio_conciliacao,'2026-11-01','clientes anteriores preservam a data inicial');
        await updateCompanySettings(e,{nome:'Empresa sintética A',data_inicio_conciliacao:null});
        assert.equal((await service.dadosIniciais(e)).config.data_inicio_conciliacao,null);
        assert.ok((await service.listar(e,custom)).financeiros.some(f=>f.descricao==='Período teste Aberta antiga'));
        const batchClient=await pool.connect();
        try {
            await batchClient.query('BEGIN');
            for(let i=1;i<=55;i++){
                const valor=200+i;
                const tipo=i===1?'receber':'pagar';
                const conta=await createLaunches(e,{descricao:'Água mensal '+i,tipo,valor,data_vencimento:'2026-10-15',banco_id:bank},batchClient);
                if(i!==55) await createSettlement(batchClient,e,tipo==='pagar'?'movimentacoes':'recebimentos',
                    {lancamentoId:conta.id!,formaPagamentoId:form,bancoId:bank,valor,data:'2026-10-15'});
            }
            await batchClient.query(`INSERT INTO conciliacao_movimentos(empresa_id,banco_id,anexo_id,identidade,assinatura,data,data_original,valor_centavos,descricao,descricao_normalizada,bruto)
                SELECT $1,$2,$3,'lote:'||n,'lote-'||n,'2026-10-15','20261015',
                    CASE WHEN n=1 THEN 20100 WHEN n=56 THEN -25300 WHEN n=57 THEN -25400 ELSE -(200+n)*100 END,
                    CASE WHEN n=56 THEN 'TesteLote débito' ELSE 'TesteLote Água '||n END,'teste','{}'
                FROM generate_series(1,57) n`,[e,bank,m.anexo_id]);
            await batchClient.query('COMMIT');
        } finally {batchClient.release();}
        const filtros=listSchema.parse({busca:'TesteLote',bancos:bank,pagina:2});
        const previewBank=async()=> (await service.listar(e,{...filtros,previa_banco:'1'})).loteBanco!;
        const pares=await previewBank();
        assert.equal(pares.length,53,'duas páginas, empate, baixa disputada e conta pendente');
        assert.ok(pares.every(p=>p.sugestao.pontos===100));
        const pedido={filtros,minimo:90,previa:hash(JSON.stringify(pares))};
        await service.vincular(e,user,[{movimento_id:pares[0].movimento_id,valor_centavos:pares[0].sugestao.disponivel,
            ...(pares[0].sugestao.origem==='recebimentos'?{recebimento_id:pares[0].sugestao.id}:{movimentacao_id:pares[0].sugestao.id})}]);
        await assert.rejects(service.vincular(e,user,pedido),/sugestões mudaram/);
        const novos=await previewBank();
        assert.equal(novos.length,52);
        assert.equal((await service.vincular(e,user,{...pedido,previa:hash(JSON.stringify(novos))})).quantidade,52);
        assert.equal((await previewBank()).length,0);
        assert.equal((await pool.query('SELECT COUNT(*)::int n FROM conciliacao_vinculos WHERE movimento_id=ANY($1::uuid[]) AND desfeito_em IS NULL',[pares.map(p=>p.movimento_id)])).rows[0].n,53);
        const parcelada=(prazo:string,n=3)=>({categoria:'cartao' as const,adquirente_id:rede.id,formato:'rede' as const,nome:'parcelada.csv',confirmar:false,
            arquivo:Buffer.from('data da venda;status da venda;valor da venda original;valor líquido;valor MDR;ID Transação;número do estabelecimento;número de parcelas;Prazo de recebimento;bandeira;modalidade\n'+
                `06/03/2026;aprovada;303,00;300,00;3,00;teste-parcelada;75443708;${n};${prazo};Visa;Crédito`).toString('base64')});
        const original=parcelada('31  dias cada parcela');
        const previa=await service.importar(e,user,original);
        await service.importar(e,user,{...original,confirmar:true,previa_hash:previa.previa_hash});
        const filtroVenda={...q,busca:'teste-parcelada'};
        const [venda]=await service.listarCartoes(e,filtroVenda);
        assert.equal(venda.estimada,'2026-04-06');
        // Simula metadados de uma venda antiga sem coluna de prazo mapeada.
        await pool.query("UPDATE conciliacao_anexos SET metadados=metadados #- '{mapeamento,colunas,prazo}' WHERE empresa_id=$1 AND id=$2",[e,venda.anexo_id]);
        assert.equal((await service.importar(e,user,parcelada('31 DIAS CADA PARCELA'))).existentes,1);
        assert.equal((await service.importar(e,user,parcelada('1 dia útil'))).conflitos,1);
        assert.equal((await service.importar(e,user,parcelada('31 dias cada parcela',4))).conflitos,1);
        for(const [data,valor] of [['20260406','100.00'],['20260507','200.00']]) {
            const arq={...input,arquivo:Buffer.from(fixtureOfx('parc'+data,valor,'4840273082','RECEBIMENTO REDE VISA CD0075443708')
                .replace('20261010120000',data+'120000')).toString('base64')};
            const p=await service.importar(e,user,arq);
            await service.importar(e,user,{...arq,confirmar:true,previa_hash:p.previa_hash});
            const dia=data.slice(0,4)+'-'+data.slice(4,6)+'-'+data.slice(6);
            const consulta={...q,modo:'cartoes' as const,de:dia,ate:dia};
            const lista=await service.listar(e,consulta);
            const movimento_id=lista.movimentos[0].id;
            const item=lista.sugestoes_cartoes[movimento_id][0].cartoes[0];
            assert.equal(item.id,venda.id);
            assert.equal(item.disponivel,Number(valor)*100);
            const vinculo=[{cartao_id:venda.id,movimento_id,valor_centavos:item.disponivel}];
            await assert.rejects(service.vincular(e,user,[{...vinculo[0],valor_centavos:1}],consulta),/composição/);
            const tentativas=await Promise.allSettled([service.vincular(e,user,vinculo,consulta),service.vincular(e,user,vinculo,consulta)]);
            assert.equal(tentativas.filter(t=>t.status==='fulfilled').length,1);
            if(valor==='100.00') {
                const [parcial]=await service.listarCartoes(e,filtroVenda);
                assert.equal(parcial.estimada,'2026-05-07');
                assert.equal(Number(parcial.taxas_contabilizadas),0);
            } else {
                const link=(await service.historico(e,1)).find(h=>h.movimento_id===movimento_id);
                await service.desfazer(e,user,link.id,'Revisão do depósito');
                assert.equal((await service.listar(e,consulta)).sugestoes_cartoes[movimento_id][0].cartoes[0].disponivel,20000);
                await service.vincular(e,user,vinculo);
            }
        }
        const [fechada]=await service.listarCartoes(e,{...filtroVenda,status:'conciliados'});
        assert.equal(Number(fechada.taxas_contabilizadas),300);
        assert.equal(Number(fechada.alocado),30000);
        console.log('OK: prazo legado, reimportação, parcelas, concorrência, estorno e taxa única.');
        console.log('OK: período independente, limites inclusivos, baixa de conta antiga, filtro personalizado e data inicial por empresa.');
        console.log('OK: migration idempotente, várias contas Itaú, prévia/repetição, isolamento, sugestões, concorrência real de importação/alocação, parcialidade, reversão, proteção de baixas/formas, lançamento rápido.');
        console.log('OK: bruto 100 → retenção 3 → repasse 97 → trânsito zero; nenhuma receita duplicada ou saída fictícia; estorno do repasse; depósito físico com disponibilidade; Gestão de Caixa e dashboard.');
        console.log('OK: busca por adquirente nas listas/indicadores, depósito genérico, sugestões de cartão sem escrita, composição além da página e confirmação pelo vínculo transacional existente.');
    }finally{
        pool.connect=originalConnect;pool.query=originalQuery;await isolated.end();
        // Somente o schema aleatório criado acima; nunca public nem empresas reais.
        await admin.query('SET search_path TO public');await admin.query(`DROP SCHEMA IF EXISTS ${name} CASCADE`);admin.release();await pool.end();
    }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
