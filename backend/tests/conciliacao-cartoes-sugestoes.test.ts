import assert from 'node:assert/strict';
import { test } from 'node:test';
import { previsao, sugerirCartoes, type DepositoCartao, type RecebivelCandidato } from '../src/conciliacao/correspondencias';
import { prazoNormalizado } from '../src/conciliacao/importadores';
import { settingsSchema } from '../src/conciliacao/conciliacao.schemas';

const deposito = (patch: Partial<DepositoCartao> = {}): DepositoCartao => ({ id:'deposito',empresa_id:'empresa',banco_id:'banco',data:'2026-10-13',descricao:'RECEBIMENTOS REDECARD',valor_centavos:9700,disponivel:9700,revisao:false,ignorado_motivo:null,...patch });
const cartao = (patch: Partial<RecebivelCandidato> = {}): RecebivelCandidato => ({ id:'venda',empresa_id:'empresa',adquirente_id:'rede',adquirente:'Rede',bancos_destino:['banco'],estabelecimento:'85138355',data:'2026-10-10',prevista:'2026-10-13',bandeira:'Visa',modalidade:'Débito',lote:null,disponivel:9700,revisao:false,status:'aprovada',...patch });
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
 assert.ok(result.length>=3);assert.deepEqual(result.map(s=>s.confianca),['Ambígua','Ambígua','Ambígua']);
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
test('maior pontuação ordena grupos de mesmo valor sem descartar alternativas',()=>{
 const m=deposito({disponivel:9000,valor_centavos:9000});
 const vendas=[3000,3000,3000,4500,4500].map((disponivel,i)=>cartao({id:String(i),disponivel,data:i<3?'2026-10-10':'2026-10-08'}));
 const result=sugerirCartoes([m],vendas,3).deposito;
 assert.deepEqual(result.map(s=>s.pontos),[105,95]);
 assert.equal(result[0].cartoes.length,3);
 assert.equal(result[0].confianca,'Ambígua');
 const empate=sugerirCartoes([m],vendas.map(c=>({...c,data:'2026-10-10'})),3).deposito;
 assert.equal(empate.length,2);
 assert.ok(empate.every(s=>s.confianca==='Ambígua'));
});

test('uma terceira composição parcial pode superar as duas primeiras pelo dia útil',()=>{
 const vendas=['a','b','c','d'].map(id=>cartao({id,disponivel:id==='d'?6700:3000,data:id<'c'?'2026-10-08':'2026-10-10'}));
 const [melhor]=sugerirCartoes([deposito()],vendas,3).deposito;
 assert.equal(melhor.id,'c,d');
 assert.equal(melhor.confianca,'Ambígua');
});

test('a disputa pela mesma venda exige revisão mesmo com pontuações diferentes',()=>{
 const forte=deposito(), fraco=deposito({id:'outro',descricao:'Crédito'});
 for(const movimentos of [[forte,fraco],[fraco,forte]]){
  const resultado=sugerirCartoes(movimentos,[cartao()],3);
  assert.equal(resultado.deposito[0].confianca,'Ambígua');
  assert.equal(resultado.outro[0].confianca,'Ambígua');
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

test('100 pontos não eliminam alternativas de menor pontuação',()=>{
 const credito=deposito({descricao:'RECEBIMENTO REDE VISA AT0085138355'});
 const venda=cartao({prevista:null,modalidade:'crédito'});
 const alternativa={...venda,id:'alternativa',data:'2026-10-08'};
 const unica=sugerirCartoes([credito],[venda,alternativa],4).deposito;
 assert.deepEqual(unica.map(s=>[s.pontos,s.confianca]),[[100,'Ambígua'],[90,'Ambígua']]);
 const empate=sugerirCartoes([credito],[venda,{...venda,id:'outra'},alternativa],4).deposito;
 assert.deepEqual(empate.map(s=>[s.pontos,s.confianca]),[[100,'Ambígua'],[100,'Ambígua'],[90,'Ambígua']]);
});

test('Rede ELO: somente a venda Elo disputa o crédito mesmo com valores iguais de outras bandeiras',()=>{
 const m=deposito({descricao:'RECEBIMENTO REDE ELO AT0085138355 REDECARD',data:'2026-10-09',valor_centavos:3358,disponivel:3358});
 const venda=cartao({data:'2026-10-08',prevista:null,bandeira:'Elo',disponivel:3358,modalidade:'crédito'});
 const result=sugerirCartoes([m],[venda,{...venda,id:'visa',bandeira:'Visa'},
  {...venda,id:'parte',disponivel:2000},{...venda,id:'outra',bandeira:'Mastercard',disponivel:1358}],3).deposito;
 assert.deepEqual(result.map(s=>[s.id,s.pontos,s.confianca]),[['venda',100,'Alta confiança']]);
 assert.ok(result[0].motivos.includes('Bandeira no extrato: Elo'));
});

const prazo='31  DIAS cada parcela';
const vendaParcelada=cartao({prevista:null,data:'2026-03-06',prazo,parcelas:3,liquido_centavos:30000,disponivel:30000});
const credito=(disponivel:number,data='2026-03-09',id='deposito')=>deposito({id,disponivel,valor_centavos:disponivel,data});
test('31 dias corridos desde a venda, ajuste de fim de semana, feriado e centavos',()=>{
 assert.equal(previsao('2026-03-06',prazo,3,30000,0),'2026-04-06');
 assert.equal(previsao('2026-03-06',prazo,3,30000,10000),'2026-05-07');
 assert.equal(previsao('2026-03-06',prazo,3,30000,20000),'2026-06-08');
 assert.equal(previsao('2026-03-21',prazo,3,30000,0),'2026-04-22');
 assert.equal(previsao('2026-03-06','1  DIAS ÚTEIS',1,100,0),'2026-03-09');
 assert.equal(previsao('2026-03-06','desconhecido',1,100,0),null);
 for(const [disponivel,valor] of [[25142,8381],[16761,8381],[8380,8380]]) {
  const c={...vendaParcelada,liquido_centavos:25142,disponivel};
  assert.equal(sugerirCartoes([credito(valor)],[c],3).deposito[0].cartoes[0].disponivel,valor);
 }
});
test('antecipação, parcelas agrupadas, saldo e créditos fora da previsão',()=>{
 for(const data of ['2026-03-09','2026-04-06','2026-05-07','2026-06-08','2026-07-30']) {
  for(const valor of [10000,20000,30000]) {
   const [op]=sugerirCartoes([credito(valor,data)],[vendaParcelada],0).deposito;
   assert.equal(op.cartoes[0].disponivel,valor);
   assert.equal(op.manual,data==='2026-07-30'||data==='2026-03-09');
  }
 }
 const comTaxa={...vendaParcelada,antecipacao_centavos:120};
 assert.equal(sugerirCartoes([credito(30000)],[comTaxa],0).deposito[0].manual,false);
 assert.deepEqual(sugerirCartoes([credito(30000)],[{...comTaxa,disponivel:20000}],3).deposito,[]);
 assert.deepEqual(sugerirCartoes([credito(30000)],[{...comTaxa,prazo:'Cancelado'}],3).deposito,[]);
});
test('uma combinação normal tem prioridade sem eliminar antecipações',()=>{
 const vendas=[10000,19000,29000].map((disponivel,i)=>cartao({id:String(i),disponivel,data:'2026-03-06',prevista:null,prazo:'1 dia útil'}));
 const unica=sugerirCartoes([credito(59000)],[...vendas.slice(0,2),vendaParcelada],3).deposito;
 assert.equal(unica[0].cartoes.length,3);
 const opcoes=sugerirCartoes([credito(29000)],[vendas[0],vendas[1],{...vendaParcelada,disponivel:29000,liquido_centavos:29000}],3).deposito;
 assert.equal(opcoes[0].id,'0,1');
 assert.equal(opcoes.length,2);
 assert.ok(opcoes.every(s=>s.confianca==='Ambígua'));
});
test('análise conjunta maximiza cobertura, preserva saldo e não resolve empates por pontos',()=>{
 const vendas=[10000,20000,30000,40000].map((disponivel,i)=>cartao({id:'ABCD'[i],disponivel,data:'2026-03-06',prevista:null}));
 const r=sugerirCartoes([credito(50000),credito(40000,undefined,'outro')],vendas,3);
 assert.equal(r.deposito[0].id,'B,C'); assert.equal(r.outro[0].id,'D');
 assert.ok(r.deposito[0].motivos.some(m=>m.includes('análise conjunta')));
 const par=[credito(10000),credito(20000,undefined,'outro')];
 const parcelas=sugerirCartoes(par,[vendaParcelada],3);
 assert.ok(Object.values(parcelas).every(s=>s[0].confianca!=='Ambígua'));
 const excede=sugerirCartoes([...par,credito(10000,undefined,'extra')],[vendaParcelada],3);
 assert.ok(Object.values(excede).every(s=>s[0].confianca==='Ambígua'));
});
test('busca limitada não autoriza vínculo em lote nem depende das cinco alternativas exibidas',()=>{
 const iguais=Array.from({length:18},(_,i)=>cartao({id:String(i),disponivel:100}));
 const r=sugerirCartoes([credito(900,'2026-10-13')],iguais,3);
 assert.equal(r.deposito.length,5);
 assert.ok(r.deposito.every(s=>s.busca_limitada));
});

test('prazo exato e até N dias úteis respeitam a janela, feriados e tolerância',()=>{
 const venda=cartao({data:'2026-10-08',prevista:null,prazo:'2 dias úteis'});
 const ate={...venda,prazo:'ATÉ  2 DIAS UTEIS'};
 const op=(c:RecebivelCandidato,data:string,dias=0)=>sugerirCartoes([deposito({data})],[c],dias).deposito;
 assert.equal(previsao(venda.data,ate.prazo,1,100,0),'2026-10-13');
 assert.equal(previsao(venda.data,'3 dias úteis',1,100,0),'2026-10-14');
 assert.equal(previsao(venda.data,'10 dias úteis',1,100,0),'2026-10-23');
 assert.equal(op(venda,'2026-10-09',3).length,0);
 assert.equal(op(venda,'2026-10-13').length,1);
 assert.equal(op(ate,'2026-10-09')[0].pontos,op(ate,'2026-10-13')[0].pontos);
 for(const data of ['2026-10-08','2026-10-10','2026-10-11','2026-10-12','2026-10-14']) assert.equal(op(ate,data).length,0);
 assert.equal(op(ate,'2026-10-14',1).length,1);
 assert.equal(op(ate,'2026-10-15',1).length,0);
 assert.equal(op({...ate,prevista:'2026-10-15'},'2026-10-09').length,0);
 assert.equal(op({...ate,prevista:'2026-10-15'},'2026-10-15').length,1);
 assert.equal(prazoNormalizado('2 dia util'),prazoNormalizado('2 dias úteis'));
 assert.equal(prazoNormalizado('ate 1 dia útil'),prazoNormalizado('1 dias úteis'));
 assert.notEqual(prazoNormalizado(ate.prazo),prazoNormalizado('2 dias úteis'));
});

test('Rede: quatro repasses sucessivos fecham sem repetir vendas mesmo com mais de 128 combinações brutas',()=>{
 const valores=[[21793,495,1981],[991,1981,2972],[1981,1486,2972,991],[1981,2972,6439,1486]];
 const vendas=valores.flatMap((dia,i)=>dia.map((disponivel,j)=>cartao({
  id:i+'-'+j,data:'2026-08-'+(10+i),prevista:null,prazo:'1 dia útil',bandeira:'Mastercard',disponivel
 })));
 const depositos=valores.map((dia,i)=>({...credito(dia.reduce((a,b)=>a+b),'2026-08-'+(11+i),'dep'+i),
  descricao:'RECEBIMENTO REDE MAST DB0085138355'}));
 for(const ordem of [depositos,[...depositos].reverse()]){
  const resultado=sugerirCartoes(ordem,vendas,3);
  for(const [i,m] of depositos.entries()){
   const grupo=resultado[m.id];
   assert.equal(grupo.length,1);
   const [s]=grupo;
   assert.equal(s.pontos,100);
   assert.equal(s.confianca,'Alta confiança');
   assert.equal(s.busca_limitada,false);
   assert.deepEqual(s.cartoes.map(c=>c.id).sort(),valores[i].map((_,j)=>i+'-'+j));
  }
 }
 // Sem os outros depósitos, as alternativas concorrentes voltam a ser relevantes.
 const isolado=sugerirCartoes([depositos[2]],vendas,3);
 assert.equal(isolado.dep2[0].confianca,'Ambígua');
 assert.equal(sugerirCartoes([depositos[3]],vendas,3).dep3[0].busca_limitada,true);
});
