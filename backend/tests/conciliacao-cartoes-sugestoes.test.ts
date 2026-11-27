import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ordenarMovimentos, sugerirCartoes, type DepositoCartao, type RecebivelCandidato } from '../src/conciliacao/correspondencias';

const deposito = (patch: Partial<DepositoCartao> = {}): DepositoCartao => ({ id:'deposito',empresa_id:'empresa',banco_id:'banco',data:'2026-10-12',descricao:'RECEBIMENTOS REDECARD',valor_centavos:9700,disponivel:9700,revisao:false,ignorado_motivo:null,...patch });
const cartao = (patch: Partial<RecebivelCandidato> = {}): RecebivelCandidato => ({ id:'venda',empresa_id:'empresa',adquirente_id:'rede',adquirente:'Rede',bancos_destino:['banco'],estabelecimento:'loja',data:'2026-10-10',prevista:'2026-10-12',bandeira:'Visa',modalidade:'Débito',lote:null,disponivel:9700,revisao:false,status:'aprovada',...patch });
test('ordenação: sugestões primeiro, data crescente em cada grupo e desempate estável sem alterar a origem',()=>{
 const rows=[{id:'sem-antigo',data:'2026-10-01'},{id:'com-tarde',data:'2026-10-20'},{id:'com-b',data:new Date('2026-10-10T00:00:00Z')},{id:'sem-recente',data:'2026-10-05'},{id:'com-a',data:'2026-10-10'}];
 const before=rows.map(r=>r.id);
 assert.deepEqual(ordenarMovimentos(rows,{'com-tarde':[{}],'com-b':[{}],'com-a':[{}],'sem-antigo':[]}).map(r=>r.id),['com-a','com-b','com-tarde','sem-antigo','sem-recente']);
 assert.deepEqual(ordenarMovimentos(rows,{'com-tarde':[{pontos:60},{pontos:100}],'com-b':[{pontos:90}],'com-a':[{pontos:90}]}).map(r=>r.id),['com-tarde','com-a','com-b','sem-antigo','sem-recente'],'maior pontuação prevalece sobre a data; empate mantém a ordem cronológica e estável');
 assert.deepEqual(rows.map(r=>r.id),before);
});
test('cartões: sugere líquido individual, explica confiança e não modifica as entradas',()=>{
 const m=deposito(),c=cartao(),before=JSON.stringify([m,c]);const result=sugerirCartoes([m],[c],3).deposito;
 assert.equal(result.length,1);assert.equal(result[0].valor_centavos,9700);assert.equal(result[0].confianca,'Alta confiança');assert.equal(JSON.stringify([m,c]),before);
});
test('cartões: agrupa recebíveis e encontra subconjunto sem depender do histórico bancário',()=>{
 const cs=[cartao({id:'a',disponivel:5000}),cartao({id:'b',disponivel:3000}),cartao({id:'c',disponivel:1700}),cartao({id:'d',disponivel:500})];
 const result=sugerirCartoes([deposito({descricao:'Crédito recebido'})],cs,3).deposito;
 assert.equal(result.length,1);assert.deepEqual(result[0].cartoes.map(c=>c.id).sort(),['a','b','c']);assert.equal(result[0].confianca,'Possível correspondência');
});
test('cartões: mais de uma composição ou adquirente exige revisão de ambiguidade',()=>{
 const cs=[cartao(),cartao({id:'a',disponivel:5000}),cartao({id:'b',disponivel:4700}),cartao({id:'outra',adquirente_id:'mp',adquirente:'Mercado Pago'})];
 const result=sugerirCartoes([deposito()],cs,3).deposito;
 assert.ok(result.length>=3);assert.ok(result.every(s=>s.confianca==='Ambígua'));
});
test('cartões: isola empresa, banco, sinal, revisão, status e saldo restante',()=>{
 const cs=[cartao({empresa_id:'outra'}),cartao({bancos_destino:['outro-banco']}),cartao({status:'negada'}),cartao({revisao:true}),cartao({disponivel:0}),cartao({disponivel:9600})];
 assert.deepEqual(sugerirCartoes([deposito()],cs,3).deposito,[]);
 for(const m of [deposito({valor_centavos:-9700}),deposito({revisao:true}),deposito({ignorado_motivo:'Revisado'}),deposito({disponivel:0})])assert.deepEqual(sugerirCartoes([m],[cartao()],3).deposito,[]);
});
test('cartões: sem previsão usa aproximação conservadora, respeita tolerância e não antecipa venda futura',()=>{
 const c=cartao({prevista:null});const result=sugerirCartoes([deposito()],[c],3).deposito;
 assert.equal(result[0].confianca,'Possível correspondência');assert.ok(result[0].motivos.some(m=>m.includes('Sem data prevista')));
 assert.deepEqual(sugerirCartoes([deposito({data:'2026-10-20'})],[c],3).deposito,[]);
 assert.deepEqual(sugerirCartoes([deposito({data:'2026-10-09'})],[c],3).deposito,[]);
 assert.equal(sugerirCartoes([deposito()],[cartao({data:'2026-08-01'})],3).deposito.length,1,'previsão prevalece sobre data antiga da venda');
});
test('cartões: saldo parcialmente recebido e vários bancos de destino são considerados',()=>{
 const c=cartao({disponivel:4700,bancos_destino:['banco','outro']});const m=deposito({valor_centavos:4700,disponivel:4700});
 assert.equal(sugerirCartoes([m],[c],0).deposito[0].valor_centavos,4700);
});
test('cartões: grupos grandes podem sugerir o total conhecido, sem alegar busca completa',()=>{
 const cs=Array.from({length:19},(_,i)=>cartao({id:String(i),disponivel:100}));
 const result=sugerirCartoes([deposito({disponivel:1900,valor_centavos:1900})],cs,3).deposito;
 assert.equal(result[0].cartoes.length,19);assert.equal(result[0].busca_limitada,true);assert.equal(result[0].confianca,'Possível correspondência');
 assert.equal(sugerirCartoes([deposito()],[cartao()],3,true).deposito[0].confianca,'Possível correspondência');
});
test('cartões: recebível disputado por dois depósitos fica ambíguo em ambos',()=>{
 const r=sugerirCartoes([deposito(),deposito({id:'segundo'})],[cartao()],3);
 assert.equal(r.deposito[0].confianca,'Ambígua');assert.equal(r.segundo[0].confianca,'Ambígua');
});
test('cartões: funciona para outras adquirentes e não agrupa receitas de adquirentes distintas',()=>{
 const cs=[cartao({adquirente_id:'mp',adquirente:'Mercado Pago'})];
 assert.equal(sugerirCartoes([deposito({descricao:'MERCADOPAGO'})],cs,3).deposito[0].confianca,'Alta confiança');
 assert.deepEqual(sugerirCartoes([deposito()],[cartao({disponivel:5000}),cartao({id:'mp',adquirente_id:'mp',disponivel:4700})],3).deposito,[]);
});
