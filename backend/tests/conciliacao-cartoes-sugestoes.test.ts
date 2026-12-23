import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ordenarMovimentos, sugerirCartoes, type DepositoCartao, type RecebivelCandidato } from '../src/conciliacao/correspondencias';
import { settingsSchema } from '../src/conciliacao/conciliacao.schemas';

const deposito = (patch: Partial<DepositoCartao> = {}): DepositoCartao => ({ id:'deposito',empresa_id:'empresa',banco_id:'banco',data:'2026-10-13',descricao:'RECEBIMENTOS REDECARD',valor_centavos:9700,disponivel:9700,revisao:false,ignorado_motivo:null,...patch });
const cartao = (patch: Partial<RecebivelCandidato> = {}): RecebivelCandidato => ({ id:'venda',empresa_id:'empresa',adquirente_id:'rede',adquirente:'Rede',bancos_destino:['banco'],estabelecimento:'85138355',data:'2026-10-10',prevista:'2026-10-13',bandeira:'Visa',modalidade:'Débito',lote:null,disponivel:9700,revisao:false,status:'aprovada',...patch });
test('ordenação: sugestões primeiro, data crescente em cada grupo e desempate estável sem alterar a origem',()=>{
 const rows=[{id:'sem-antigo',data:'2026-10-01'},{id:'com-tarde',data:'2026-10-20'},{id:'com-b',data:new Date('2026-10-10T00:00:00Z')},{id:'sem-recente',data:'2026-10-05'},{id:'com-a',data:'2026-10-10'}];
 const before=rows.map(r=>r.id);
 assert.deepEqual(ordenarMovimentos(rows,{'com-tarde':[{}],'com-b':[{}],'com-a':[{}],'sem-antigo':[]}).map(r=>r.id),['com-a','com-b','com-tarde','sem-antigo','sem-recente']);
 assert.deepEqual(ordenarMovimentos(rows,{'com-tarde':[{pontos:60},{pontos:100}],'com-b':[{pontos:90}],'com-a':[{pontos:90}]}).map(r=>r.id),['com-tarde','com-a','com-b','sem-antigo','sem-recente'],'maior pontuação prevalece sobre a data; empate mantém a ordem cronológica e estável');
 assert.deepEqual(ordenarMovimentos(rows,{
  'com-tarde':[{pontos:95,confianca:'Ambígua'}],
  'com-a':[{pontos:70,confianca:'Possível correspondência'},{pontos:95,confianca:'Ambígua'}],
  'com-b':[{pontos:80,confianca:'Possível correspondência'}],
 },true).map(r=>r.id),['com-b','com-a','com-tarde','sem-antigo','sem-recente']);
 assert.deepEqual(rows.map(r=>r.id),before);
});
test('cartões: sugere líquido individual, explica confiança e não modifica as entradas',()=>{
 const m=deposito(),c=cartao(),before=JSON.stringify([m,c]);const result=sugerirCartoes([m],[c],3).deposito;
 assert.equal(result.length,1);assert.equal(result[0].valor_centavos,9700);assert.equal(result[0].confianca,'Alta confiança');assert.equal(JSON.stringify([m,c]),before);
});
test('cartões: agrupa recebíveis e encontra subconjunto sem depender do histórico bancário',()=>{
 const cs=[cartao({id:'a',disponivel:5000}),cartao({id:'b',disponivel:3000}),cartao({id:'c',disponivel:1700}),cartao({id:'d',disponivel:500})];
 const result=sugerirCartoes([deposito({descricao:'Crédito recebido'})],cs,3).deposito;
 assert.equal(result.length,1);assert.deepEqual(result[0].cartoes.map(c=>c.id).sort(),['a','b','c']);assert.equal(result[0].confianca,'Alta confiança');
});
test('cartões: mais de uma composição ou adquirente exige revisão de ambiguidade',()=>{
 const cs=[cartao(),cartao({id:'a',disponivel:5000}),cartao({id:'b',disponivel:4700}),cartao({id:'outra',adquirente_id:'mp',adquirente:'Mercado Pago'})];
 const result=sugerirCartoes([deposito()],cs,3).deposito;
 assert.ok(result.length>=3);assert.deepEqual(result.map(s=>s.confianca),['Ambígua','Ambígua','Possível correspondência']);
});
test('cartões: isola empresa, banco, sinal, revisão, status e saldo restante',()=>{
 const cs=[cartao({empresa_id:'outra'}),cartao({bancos_destino:['outro-banco']}),cartao({status:'negada'}),cartao({revisao:true}),cartao({disponivel:0}),cartao({disponivel:9600})];
 assert.deepEqual(sugerirCartoes([deposito()],cs,3).deposito,[]);
 for(const m of [deposito({valor_centavos:-9700}),deposito({revisao:true}),deposito({ignorado_motivo:'Revisado'}),deposito({disponivel:0})])assert.deepEqual(sugerirCartoes([m],[cartao()],3).deposito,[]);
});
test('cartões: sem previsão usa aproximação conservadora, respeita tolerância e não antecipa venda futura',()=>{
 const c=cartao({prevista:null});const result=sugerirCartoes([deposito()],[c],3).deposito;
 assert.equal(result[0].confianca,'Alta confiança');assert.ok(result[0].motivos.some(m=>m.includes('Sem data prevista')));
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
test('Rede: MAST e VISA só sugerem a bandeira indicada no histórico',()=>{
 const cards=[cartao({id:'visa'}),cartao({id:'master',bandeira:'Master Card'}),cartao({id:'sem-bandeira',bandeira:null}),
  cartao({id:'outra-adquirente',bandeira:'Mastercard',adquirente:'Mercado Pago',adquirente_id:'mp'})].map(c=>({...c,modalidade:'crédito'}));
 const mast=deposito({id:'mast',descricao:'RECEBIMENTO REDE MAST AT0085138355 REDECARD INSTITUICAO DE PAGAMENTO S.A.'});
 const visa=deposito({id:'visa',descricao:'RECEBIMENTO REDE VISA AT0085138355 REDECARD'});
 const result=sugerirCartoes([mast,visa],cards,3);
 assert.deepEqual(result.mast.map(s=>s.id),['master']);
 assert.deepEqual(result.visa.map(s=>s.id),['visa']);
 assert.equal(result.mast[0].confianca,'Alta confiança');
 assert.ok(result.mast[0].motivos.includes('Bandeira no extrato: Mastercard'));
 assert.equal(sugerirCartoes([deposito()],cards,3).deposito.length,4,'histórico genérico mantém as opções');
});
test('Rede: sigla configurada também restringe combinações agrupadas',()=>{
 const config=settingsSchema.parse({bandeiras_rede:{mastercard:['mc'],visa:['visa']}});
 const cards=[cartao({id:'a',bandeira:'Mastercard',disponivel:5000}),cartao({id:'b',bandeira:'Master',disponivel:4700}),cartao({id:'c',disponivel:4700})].map(c=>({...c,modalidade:'Crédito'}));
 const result=sugerirCartoes([deposito({descricao:'RECEBIMENTO REDE MC AT0085138355'})],cards,3,false,config.bandeiras_rede);
 assert.deepEqual(result.deposito.map(s=>s.id),['a,b']);
 assert.equal(settingsSchema.safeParse({bandeiras_rede:{mastercard:['mc'],visa:['MC']}}).success,false);
});

test('Rede: AT e CD usam crédito, DB usa débito e todos respeitam o estabelecimento',()=>{
 for(const [prefixo,modalidade] of [['AT','Crédito'],['CD','Crédito'],['DB','Débito']]){
  const venda=cartao({data:'2026-10-23',prevista:null,bandeira:'Mastercard',modalidade,disponivel:1980});
  const correta={...venda,id:'correta',estabelecimento:'75443708'};
  const modalidadeIncorreta={...correta,id:'modalidade-incorreta',modalidade:modalidade==='Débito'?'Crédito':'Débito'};
  const credito=deposito({descricao:'RECEBIMENTO REDE MAST '+prefixo+'0075443708 REDECARD',data:'2026-10-26',valor_centavos:1980,disponivel:1980});
  const sugestoes=sugerirCartoes([credito],[venda,correta,modalidadeIncorreta],3).deposito;
  assert.deepEqual(sugestoes.map(s=>[s.id,s.pontos,s.confianca]),[['correta',100,'Alta confiança']]);
  assert.ok(sugestoes[0].motivos.includes('Modalidade no extrato: '+modalidade));
  assert.deepEqual(sugerirCartoes([credito],[venda,modalidadeIncorreta],3).deposito,[]);
 }
});
test('Rede: compara o estabelecimento inteiro, aceita zeros à esquerda e não soma lojas distintas',()=>{
 const credito=deposito({descricao:'RECEBIMENTO REDE VISA AT0000073126'});
 const correto=cartao({estabelecimento:'73126',modalidade:'crédito'});
 const outro={...correto,id:'outro',estabelecimento:'873127'};
 const [match]=sugerirCartoes([credito],[correto,outro],3).deposito;
 assert.equal(match.id,correto.id);
 assert.equal(match.pontos,115);
 assert.deepEqual(sugerirCartoes([deposito({descricao:'REDE Estab. 73126'})],[outro],3).deposito,[]);
 assert.deepEqual(sugerirCartoes([deposito()],[{...correto,disponivel:5000},{...outro,disponivel:4700}],3).deposito,[]);
});
test('primeiro dia útil considera fim de semana, feriado nacional e Sexta-feira da Paixão',()=>{
 for(const [venda,credito] of [['2026-10-09','2026-10-13'],['2026-04-02','2026-04-06'],['2026-10-18','2026-10-19']]){
  const c=cartao({data:venda,prevista:null});
  assert.equal(sugerirCartoes([deposito({data:credito})],[c],0).deposito.length,1);
  assert.deepEqual(sugerirCartoes([deposito({data:venda})],[{...c,prevista:venda}],3).deposito,[]);
 }
 assert.deepEqual(sugerirCartoes([deposito({data:'2026-10-12'})],[cartao()],3).deposito,[]);
});
test('maior pontuação única prevalece entre grupos de mesmo valor e empate fica ambíguo',()=>{
 const m=deposito({disponivel:9000,valor_centavos:9000});
 const vendas=[3000,3000,3000,4500,4500].map((disponivel,i)=>cartao({id:String(i),disponivel,data:i<3?'2026-10-10':'2026-10-08'}));
 const result=sugerirCartoes([m],vendas,3).deposito;
 assert.deepEqual(result.map(s=>s.pontos),[105,95]);
 assert.equal(result[0].cartoes.length,3);
 assert.equal(result[0].confianca,'Alta confiança');
 const empate=sugerirCartoes([m],vendas.map(c=>({...c,data:'2026-10-10'})),3).deposito;
 assert.equal(empate.length,2);
 assert.ok(empate.every(s=>s.confianca==='Ambígua'));
});

test('uma terceira composição parcial pode superar as duas primeiras pelo dia útil',()=>{
 const vendas=['a','b','c','d'].map(id=>cartao({id,disponivel:id==='d'?6700:3000,data:id<'c'?'2026-10-08':'2026-10-10'}));
 const [melhor]=sugerirCartoes([deposito()],vendas,3).deposito;
 assert.equal(melhor.id,'c,d');
 assert.equal(melhor.confianca,'Alta confiança');
});

test('uma sugestão mais fraca para outro crédito não bloqueia a de maior pontuação',()=>{
 const forte=deposito(), fraco=deposito({id:'outro',descricao:'Crédito'});
 for(const movimentos of [[forte,fraco],[fraco,forte]]){
  const resultado=sugerirCartoes(movimentos,[cartao()],3);
  assert.equal(resultado.deposito[0].confianca,'Alta confiança');
  assert.equal(resultado.outro[0].confianca,'Menor pontuação');
 }
});
test('uma alternativa perdedora não reserva a venda de outro crédito',()=>{
 const maior=deposito(), menor=deposito({id:'menor',valor_centavos:5000,disponivel:5000});
 const vendas=[cartao(),cartao({id:'a',disponivel:5000}),cartao({id:'b',disponivel:4700,data:'2026-10-07'})];
 const resultado=sugerirCartoes([maior,menor],vendas,3);
 assert.equal(resultado.deposito[0].id,'venda');
 assert.equal(resultado.deposito[0].confianca,'Alta confiança');
 assert.equal(resultado.menor[0].confianca,'Alta confiança');
});

test('100 pontos só indicam ambiguidade quando há empate na maior pontuação',()=>{
 const credito=deposito({descricao:'RECEBIMENTO REDE VISA AT0085138355'});
 const venda=cartao({prevista:null,modalidade:'crédito'});
 const alternativa={...venda,id:'alternativa',data:'2026-10-08'};
 const unica=sugerirCartoes([credito],[venda,alternativa],4).deposito;
 assert.deepEqual(unica.map(s=>[s.pontos,s.confianca]),[[100,'Alta confiança'],[90,'Possível correspondência']]);
 const empate=sugerirCartoes([credito],[venda,{...venda,id:'outra'},alternativa],4).deposito;
 assert.deepEqual(empate.map(s=>[s.pontos,s.confianca]),[[100,'Ambígua'],[100,'Ambígua'],[90,'Possível correspondência']]);
});

test('Rede ELO: somente a venda Elo disputa o crédito mesmo com valores iguais de outras bandeiras',()=>{
 const m=deposito({descricao:'RECEBIMENTO REDE ELO AT0085138355 REDECARD',data:'2026-10-09',valor_centavos:3358,disponivel:3358});
 const venda=cartao({data:'2026-10-08',prevista:null,bandeira:'Elo',disponivel:3358,modalidade:'crédito'});
 const result=sugerirCartoes([m],[venda,{...venda,id:'visa',bandeira:'Visa'},
  {...venda,id:'parte',disponivel:2000},{...venda,id:'outra',bandeira:'Mastercard',disponivel:1358}],3).deposito;
 assert.deepEqual(result.map(s=>[s.id,s.pontos,s.confianca]),[['venda',100,'Alta confiança']]);
 assert.ok(result[0].motivos.includes('Bandeira no extrato: Elo'));
});
