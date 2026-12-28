import assert from 'node:assert/strict';
import { test } from 'node:test';
import { importarOfx, importarCartoes, importarCsvBanco, centavos, dia, lerCsv, redeColunas } from '../src/conciliacao/importadores';
import { sugerir } from '../src/conciliacao/correspondencias';
const bank={agencia:'4840',conta:'273082',codigo_bancario:'341'};
export function ofx({code='0341',branch='',account='4840273082',name='Gasolina',memo='Posto',fitid='123',value='-50.00',date='20261010120000[-3:BRT]',xml=false}:{code?:string;branch?:string;account?:string;name?:string;memo?:string;fitid?:string;value?:string;date?:string;xml?:boolean}={}) {
    const tag=(k:string,v:string)=>`<${k}>${v}${xml?`</${k}>`:''}`;
    return `<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS>${tag('CURDEF','BRL')}<BANKACCTFROM>${tag('BANKID',code)}${tag('BRANCHID',branch)}${tag('ACCTID',account)}</BANKACCTFROM><BANKTRANLIST>${tag('DTSTART','20261001')}${tag('DTEND','20261031')}<STMTTRN>${tag('TRNTYPE',Number(value)>0?'CREDIT':'DEBIT')}${tag('DTPOSTED',date)}${tag('TRNAMT',value)}${tag('FITID',fitid)}${tag('NAME',name)}${tag('MEMO',memo)}</STMTTRN></BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
}
for(const xml of [false,true]) test(`OFX ${xml?'XML':'SGML'}: Itaú concatenado, centavos e data civil`,()=>{
    const r=importarOfx(Buffer.from(ofx({xml})),bank);assert.equal(r.movimentos[0].valor_centavos,-5000);assert.equal(r.movimentos[0].data,'2026-10-10');assert.equal(r.movimentos[0].timestamp_original,'2026-10-10T15:00:00.000Z');
});
for(const [name,memo,result] of [['','Tarifa Bancária','Tarifa Bancária'],['Pix INFOMAG','Enviado','Pix INFOMAG — Enviado'],['Venda','','Venda'],['Pix','Pix','Pix']]) test(`NAME/MEMO: ${result}`,()=>assert.equal(importarOfx(Buffer.from(ofx({name,memo})),bank).movimentos[0].descricao,result));
for(const [code,branch,account,fitid] of [['0403','0001','14353511','c6c442cc-7d9d-45cb-925a-cc476418f690'],['0542','0001','123456','987']]) test(`Banco ${code}: agência/conta separados`,()=>{
    const r=importarOfx(Buffer.from(ofx({code,branch,account,fitid,value:'97.00',date:'20261010'})),{agencia:branch,conta:account});assert.equal(r.movimentos[0].identidade,'id:'+fitid);assert.equal(r.movimentos[0].valor_centavos,9700);
});
for (const xml of [false,true]) test('OFX ignora LEDGERBAL em ' + (xml ? 'XML' : 'SGML'), () => {
    const source = ofx({xml});
    const expected = importarOfx(Buffer.from(source), bank);
    assert.equal(expected.metadados.saldo_final_centavos, null);
    assert.equal(expected.metadados.saldo_data, null);
    for (const amount of ['12.34', '.43', 'ABC', '']) {
        const ledger = '<LEDGERBAL><BALAMT>' + amount + (xml ? '</BALAMT>' : '') +
            '<DTASOF>20261103100000[-03:EST]' + (xml ? '</DTASOF>' : '') + '</LEDGERBAL>';
        assert.deepEqual(importarOfx(Buffer.from(source.replace('</STMTRS>',ledger + '</STMTRS>')), bank), expected);
    }
});
test('OFX aceita frações com sinal sem modificar o campo original nem a assinatura', () => {
    for (const [value, cents] of [['.43',43],['-.43',-43],['+.43',43],['.4',40],['19.97',1997]] as const) {
        const m = importarOfx(Buffer.from(ofx({value})), bank).movimentos[0];
        assert.equal(m.valor_centavos, cents);
        assert.equal(m.bruto.TRNAMT, value);
        assert.equal(m.assinatura, importarOfx(Buffer.from(ofx({value:(cents/100).toFixed(2)})),bank).movimentos[0].assinatura);
    }
    assert.throws(() => centavos('.43'), /Valor monetário inválido/);
});
test('OFX identifica o registro e o TRNAMT inválido', () => {
    for (const value of ['ABC','.123','-.','+.00','10000000000.00','']) {
        const block = ofx({value}).match(/<STMTTRN>[\s\S]*?<\/STMTTRN>/)![0];
        const source = ofx().replace('</BANKTRANLIST>',block + '</BANKTRANLIST>');
        assert.throws(() => importarOfx(Buffer.from(source),bank), (e: Error) =>
            e.message.includes('Registro 2') && e.message.includes('TRNAMT') && e.message.includes(value));
    }
});
test('OFX só aceita movimentos completos dentro de BANKTRANLIST', () => {
    const source = ofx();
    const outside = '<STMTTRN><TRNAMT>ABC</STMTTRN>';
    const parse = (s:string) => importarOfx(Buffer.from(s),bank);
    assert.deepEqual(parse(source.replace('<BANKTRANLIST>',outside+'<BANKTRANLIST>').replace('</OFX>',outside+'</OFX>')),parse(source));
    assert.throws(() => parse(source.replace('<BANKTRANLIST>','')));
    assert.throws(() => parse(source.replace('</STMTTRN>','')));
    assert.throws(() => parse(source.replace('</STMTTRN>','</STMTTRN><STMTTRN>')));
    assert.throws(() => parse(source.replace('<STMTTRN>','</BANKTRANLIST><STMTTRN>').replace('</BANKTRANLIST></STMTRS>','</STMTRS>')));
});
test('OFX trata as datas opcionais de forma independente e exige data válida no lançamento', () => {
    const parse = (s:string) => importarOfx(Buffer.from(s),bank).metadados;
    const partial = parse(ofx().replace('20261001','20260230'));
    assert.equal(partial.inicio,null);
    assert.equal(partial.fim,'2026-10-31');
    const missing = parse(ofx().replace('<DTSTART>20261001','').replace('20261031','inválida'));
    assert.equal(missing.inicio,null);
    assert.equal(missing.fim,null);
    const timed = parse(ofx().replace('20261001','20261001120000[-3:BRT]').replace('20261031','20261031250000'));
    assert.equal(timed.inicio,'2026-10-01');
    assert.equal(timed.fim,null);
    assert.throws(() => parse(ofx({date:'20261031250000'})), /Horário OFX inválido/);
    assert.throws(() => parse(ofx({date:'20260230'})), /Data inválida/);
});
test('Windows-1252 recuperado quando UTF-8 é inválido',()=>{
    const bytes=Buffer.from(ofx({memo:'Saída'}),'latin1');assert.equal(importarOfx(bytes,bank).movimentos[0].memo_original,'Saída');
});
test('FITID não depende de horário; ausência exige revisão',()=>{
    const a=importarOfx(Buffer.from(ofx({date:'20261010000000'})),bank).movimentos[0],b=importarOfx(Buffer.from(ofx({date:'20261010120000'})),bank).movimentos[0];
    assert.equal(a.identidade,b.identidade);assert.equal(a.assinatura,b.assinatura);assert.equal(importarOfx(Buffer.from(ofx({fitid:''})),bank).movimentos[0].revisao,true);
});
test('Mesmo dia/valor com IDs distintos permanece distinto; sem ID preserva multiplicidade',()=>{
    const s=ofx({fitid:''}),block=s.match(/<STMTTRN>[\s\S]*?<\/STMTTRN>/)![0];
    const r=importarOfx(Buffer.from(s.replace('</BANKTRANLIST>',block+'</BANKTRANLIST>')),bank);assert.equal(r.movimentos.length,2);assert.notEqual(r.movimentos[0].identidade,r.movimentos[1].identidade);
});
test('Valida agência, conta, moeda, truncamento, datas e números',()=>{
    for(const s of [ofx({account:'99999'}),ofx({branch:'1234',account:'273082'}),ofx().replace('BRL','USD'),ofx().slice(0,-6),ofx({date:'20260230'}),ofx({value:'1.001'}),ofx({value:'0'})]) assert.throws(()=>importarOfx(Buffer.from(s),bank));
    assert.throws(()=>centavos('NaN'));assert.throws(()=>dia('2026-13-01'));assert.equal(centavos('19.797,50',','),1979750);
});
test('CSV: aspas, delimitador, crédito/débito e identificação assistida',()=>{
    const bytes=Buffer.from('Dia;Histórico;Crédito;Débito;ID\r\n10/10/2026;"Pix; loja";97,00;0;x');
    const m={decimal:',' as const,data_formato:'br' as const,agencia:'4840',conta:'273082',identificacao_confirmada:true,colunas:{data:'Dia',descricao:'Histórico',credito:'Crédito',debito:'Débito',identificador:'ID'}};
    assert.equal(importarCsvBanco(bytes,bank,m).movimentos[0].valor_centavos,9700);assert.throws(()=>importarCsvBanco(bytes,bank,{...m,identificacao_confirmada:false}));assert.throws(()=>lerCsv(Buffer.from('a;b\n"ab'),m));
});
test('Adquirente genérica: ignora negadas antes de validar os valores e preserva o número do registro',()=>{
    const s='data;status;bruto;liquido;mdr;ant;taxas;id;loja\n-;Negada;inválido;;;;;def;\n10/10/2026;aprovada;100,00;97,00;2,00;0,50;3,00;abc;1';
    const r=importarCartoes(Buffer.from(s),{decimal:',',data_formato:'br',colunas:{data:'data',status:'status',bruto:'bruto',liquido:'liquido',mdr:'mdr',antecipacao:'ant',taxas:'taxas',identificador:'id',estabelecimento:'loja'}});
    assert.equal(r.cartoes[0].nao_discriminada_centavos,50);assert.equal(r.cartoes[0].revisao,true);
    assert.equal(r.cartoes.length,1);assert.deepEqual(r.linhas,[2]);assert.match(r.alertas[0],/1 venda negada/);
});
test('Sugestões isolam banco, sentido e valor, classificam ambiguidade',()=>{
    const m={banco_id:'a',valor_centavos:-5000,data:'2026-10-10',descricao:'Gasolina'};
    const c={id:'1',origem:'movimentacoes',banco_id:'a',tipo:'pagar',valor_centavos:5000,data:'2026-10-10',descricao:'Gasolina'};
    assert.equal(sugerir(m,[c],3)[0].confianca,'Alta confiança');assert.equal(sugerir(m,[c,{...c,id:'2'}],3)[0].confianca,'Ambígua');assert.equal(sugerir(m,[{...c,banco_id:'b'}],3).length,0);
});
test('Taxa total sem discriminação permanece em revisão, sem inventar MDR',()=>{
 const r=importarCartoes(Buffer.from('d;s;b;l;t;i;e\n10/10/2026;aprovada;100,00;97,00;3,00;x;loja'),{decimal:',',data_formato:'br',colunas:{data:'d',status:'s',bruto:'b',liquido:'l',taxas:'t',identificador:'i',estabelecimento:'e'}}).cartoes[0];
 assert.equal(r.mdr_centavos,null);assert.equal(r.nao_discriminada_centavos,300);assert.equal(r.revisao,true);
});
for(const status of ['cancelada','chargeback'])test(`Status ${status} é preservado sem aprovar recebível`,()=>{
 const r=importarCartoes(Buffer.from(`d;s;b;l;t;i;e\n10/10/2026;${status};100,00;97,00;3,00;x;loja`),{decimal:',',data_formato:'br',colunas:{data:'d',status:'s',bruto:'b',liquido:'l',taxas:'t',identificador:'i',estabelecimento:'e'}}).cartoes[0];assert.equal(r.status,status);
});
test('Rede: cabeçalhos descritos, crédito/débito, dois estabelecimentos e antecipação',()=>{
 const headers=Object.values(redeColunas);
 const record=(values:Record<string,string>)=>headers.map(h=>values[h]||'').join(';');
 const csv=[headers.join(';'),record({'data da venda':'10/10/2026','status da venda':'aprovada','valor da venda original':'100,00','valor líquido':'97,00','valor MDR':'2,00','valor taxa de recebimento automático':'1,00','valor total das taxas descontadas (MDR+recebimento automático)':'3,00','ID Transação':'a','número do estabelecimento':'1','modalidade':'crédito','número de parcelas':'2'}),record({'data da venda':'10/10/2026','status da venda':'aprovada','valor da venda original':'100,00','valor líquido':'98,00','valor MDR':'2,00','valor taxa de recebimento automático':'0,00','valor total das taxas descontadas (MDR+recebimento automático)':'2,00','ID Transação':'b','número do estabelecimento':'2','modalidade':'débito','número de parcelas':'1'})].join('\n');
 const r=importarCartoes(Buffer.from(csv),{delimitador:';',decimal:',',data_formato:'br',colunas:redeColunas}).cartoes;
 assert.equal(r.length,2);assert.equal(r[0].antecipacao_centavos,100);assert.equal(r[0].parcelas,2);assert.equal(r[1].antecipacao_centavos,0);assert.notEqual(r[0].estabelecimento,r[1].estabelecimento);assert.equal(r[0].prevista,null);
});
test('FITID repetido com conteúdo incompatível dentro do arquivo é rejeitado',()=>{
 const original=ofx(),other=ofx({value:'-49.00'}).match(/<STMTTRN>[\s\S]*?<\/STMTTRN>/)![0];
 assert.throws(()=>importarOfx(Buffer.from(original.replace('</BANKTRANLIST>',other+'</BANKTRANLIST>')),bank),/conteúdo divergente/);
});
test('Rede: traço representa campo ausente, preserva zero e usa identificadores alternativos',()=>{
 const headers=Object.values(redeColunas);
 const record=(values:Record<string,string>)=>headers.map(h=>values[h]??'-').join(';');
 const csv=[headers.join(';'),record({'data da venda':'10/10/2026','status da venda':'aprovada','valor da venda original':'100,00','valor líquido':'97,00','valor MDR':'3,00','valor total das taxas descontadas (MDR+recebimento automático)':'3,00','número do estabelecimento':'1','NSU/CV':'123','número da autorização (Auto)':'456'}),record({'data da venda':'10/10/2026','status da venda':'negada','valor da venda original':'100,00','número do estabelecimento':'1'})].join('\n');
 const {cartoes,alertas}=importarCartoes(Buffer.from(csv),{delimitador:';',decimal:',',data_formato:'br',colunas:redeColunas},'rede');
 const [approved]=cartoes;
 assert.equal(approved.bruto_centavos,10000,'bruto original é usado quando atualizado está ausente');
 assert.equal(approved.antecipacao_centavos,null);assert.equal(approved.parcelas,null);
 assert.equal(approved.identidade,'id:2026-10-10:123:456');assert.equal(approved.revisao,false);
 assert.equal(approved.dados['valor taxa de recebimento automático'],'-','conteúdo original preservado');
 assert.equal(cartoes.length,1);assert.match(alertas[0],/1 venda negada/);
 assert.equal(centavos('0,00',','),0,'zero informado permanece zero');assert.throws(()=>centavos('-'),'conversão monetária estrita continua rejeitando traço');
});
test('Adquirente: valor inválido informa linha e coluna, sem aceitar texto arbitrário',()=>{
 const csv='Relatório\ndata;status;bruto;liquido;id;loja\n10/10/2026;aprovada;inválido;97,00;x;1';
 assert.throws(()=>importarCartoes(Buffer.from(csv),{cabecalho:1,decimal:',',data_formato:'br',colunas:{data:'data',status:'status',bruto:'bruto',liquido:'liquido',identificador:'id',estabelecimento:'loja'}}),/Linha 3, coluna "bruto": Valor monetário inválido: inválido/);
});
test('Rede: aceita datas brasileiras e ISO, preservando o dia informado no relatório',()=>{
 const csv='Data Venda;Número do estabelecimento\n7/11/2026 8:30;1\n2026-11-08T23:59:00-03:00;1';
 const parsed=importarCartoes(Buffer.from(csv),{delimitador:';',data_formato:'br',colunas:redeColunas},'rede');
 assert.deepEqual(parsed.cartoes.map(c=>c.data),['2026-11-07','2026-11-08']);
});
test('Rede: datas ausentes ou inválidas identificam o problema sem descartar a venda',()=>{
 const mapping={delimitador:';',colunas:redeColunas};
 for(const value of ['31/02/2026','-','2026-11-08texto']){
  const csv=`Data da venda;Número do estabelecimento\n${value};1`;
  assert.throws(()=>importarCartoes(Buffer.from(csv),mapping,'rede'),/Linha 2, coluna "Data da venda": Data inválida/);
 }
 assert.throws(()=>importarCartoes(Buffer.from('Data do repasse;Número do estabelecimento\n08/11/2026;1'),mapping,'rede'),/Coluna de data da venda não encontrada/);
});

test('Rede: ignora cancelamentos zerados, preserva prazo vazio, chargeback e valores financeiros',()=>{
 const csv=['data da venda;status da venda;Prazo de recebimento;valor da venda atualizado;valor líquido;valor MDR;número do estabelecimento',
  ...['desfeita;Cancelado;0;-;0','estornada;CANCELADO;0;;0','cancelada;;0;;0',
      'desfeita;;0;;0','desfeita;-;0;;0','chargeback;Cancelado;0;;0','estornada;Cancelado;0;-10;0',
      'desfeita;Cancelado;0;;1','desfeita;Cancelado;;;0','aprovada;;10;10;0'].map(v=>'08/01/2026;'+v+';75443708')].join('\n');
 const r=importarCartoes(Buffer.from(csv),{decimal:',',data_formato:'br',colunas:redeColunas},'rede');
 assert.deepEqual(r.linhas,[4,5,6,7,8,9,10]);
 assert.match(r.alertas[0],/3 vendas canceladas/);
 assert.equal(r.cartoes[0].status,'revisao');
 assert.equal(r.cartoes[6].status,'aprovada');
});
test('Rede e CSV mapeado: conflito entre aprovação e prazo cancelado exige revisão e preserva o original',()=>{
 for(const formato of ['rede',undefined] as const){
  const colunas=formato?redeColunas:{data:'data',status:'status',estabelecimento:'loja',prazo:'prazo',identificador:'id',bruto:'bruto',liquido:'liquido',mdr:'mdr'};
  const cabecalho=[colunas.data,colunas.status,colunas.estabelecimento,colunas.prazo,colunas.identificador,colunas.bruto,colunas.liquido,colunas.mdr].join(';');
  const arquivo=Buffer.from(cabecalho+'\n06/03/2026;aprovada;1;CANCELADO;a;10;9;1\n06/03/2026;negada;1;Cancelado;b;10;9;1');
  const {cartoes}=importarCartoes(arquivo,{colunas,delimitador:';',data_formato:'br'},formato);
  assert.equal(cartoes.length,1);
  assert.equal(cartoes[0].dados[colunas.prazo],'CANCELADO');
  assert.ok(cartoes[0].revisao&&cartoes[0].alertas.some(a=>a.includes('cancelado')));
 }
});

test('Rede: rateia apenas taxas zeradas com retenção e percentuais comprovados, sem mudar a assinatura',()=>{
 const cabecalho=['data','status','estabelecimento','identificador','bruto','liquido','mdr','antecipacao','taxas','mdr_percentual','prazo']
    .map(k=>redeColunas[k]).concat('taxa de recebimento automático').join(';');
 const parse=(linha:string,rede=true)=>importarCartoes(Buffer.from(cabecalho+'\n20/10/2026;aprovada;85138355;'+linha),
    {delimitador:';',decimal:',',data_formato:'br',colunas:redeColunas},rede?'rede':undefined).cartoes[0];
 const original='id1;45,00;43,53;0,00;0,00;1,47;2,17%;1 dias úteis;1,09%';
 const c=parse(original);
 assert.equal(c.assinatura,parse(original,false).assinatura);
 assert.equal(c.revisao,false);
 assert.equal(c.dados['valor MDR'],'0,00');
 assert.match(c.alertas[0],/estimados/);
 assert.deepEqual([c.mdr_centavos,c.antecipacao_centavos,c.nao_discriminada_centavos],[98,49,0]);
 const segunda=parse('id2;30,00;29,02;0,00;0,00;0,98;2,17%;1 dias úteis;1,09%');
 assert.deepEqual([segunda.mdr_centavos,segunda.antecipacao_centavos,segunda.revisao],[65,33,false]);
 for(const linha of [original.replace('43,53','43,52'),original.replace('2,17%',''),original.replace('1,09%','2,09%'),
     original.replace('1 dias úteis','Cancelado'),original.replace('id1',''),original.replace('0,00','0,10')]) {
    assert.equal(parse(linha).revisao,true,linha);
 }
 assert.equal(parse(original,false).revisao,true);
});

test('Extrato: nomes de pessoas e empresas, termos genéricos, plurais e repetições',()=>{
 const base={banco_id:'b',data:'2026-09-10'};
 const pontos=(descricao:string,historico:string)=>sugerir({...base,descricao:historico,valor_centavos:-500000},
    [{...base,descricao,id:'1',origem:'movimentacoes',tipo:'pagar',valor_centavos:500000}],3)[0].pontos;
 const retirada='Retirada Ana dos Santos Lima';
 assert.equal(pontos(retirada,'PIX ENVIADO ANA DOS SANTOS LIMA 000.000.000-00'),100);
 assert.equal(pontos(retirada,'PIX ENVIADO BENTO LIMA LIMA 000.000.000-00'),88);
 assert.equal(pontos(retirada,'PIX ENVIADO JOÃO DOS REIS'),85);
 assert.equal(pontos('Loja de Material de Construção','PIX ENVIADO RONALDO MATERIAL CONSTRUÇÕES'),95);
 assert.equal(pontos('Casa das Flores Ltda','PIX ENVIADO CASA FLORES LTDA 00.000.000/0001-00'),100);
 assert.equal(pontos('Materiais de Construção','PIX ENVIADO MATERIAL CONSTRUCOES'),100);
 assert.equal(pontos('Pagamento PIX Ltda','PIX ENVIADO PAGAMENTO LTDA'),85);
});

test('Extrato: boleto com grafia próxima, limites de data e proteção contra coincidências fracas',()=>{
 const base={banco_id:'b',data:'2026-02-03'};
 const pontos=(descricao:string,dia='04',historico='BOLETO PAGO JOTA TELECOM JOTA TELECOM DO BRASIL LTDA')=>
    sugerir({...base,descricao:historico,valor_centavos:-44260},[{...base,id:'1',tipo:'pagar',origem:'movimentacoes',
        data:'2026-02-'+dia,valor_centavos:44260,descricao}],3)[0]?.pontos;
 const nome='JOTA TELECON DO BRASIL EIRELI';
 assert.equal(pontos(nome),95);
 assert.equal(pontos(nome,'02'),95);
 assert.equal(pontos(nome,'03'),99);
 assert.equal(pontos('Jota Telecom do Brasil','03'),100);
 assert.equal(pontos(nome,'05'),85);
 assert.equal(pontos(nome,'07'),undefined);
 assert.equal(pontos('Jota Telecoms Brasil'),95);
 assert.equal(pontos('Jota Teleco Brasil'),95);
 assert.equal(pontos('Jota Telefax Brasil'),90);
 assert.equal(pontos('Rota Telecom Brasil'),90);
 assert.equal(pontos('Telecon','04','Boleto pago Telecom'),80);
 assert.equal(pontos('Boleto pago','04'),80);
});

test('Extrato: documento, grafia, histórico e proteção do lote',()=>{
 const m={banco_id:'b',valor_centavos:-10000,data:'2026-04-27'};
 const comparar=(extrato:string,descricao:string,data='2026-04-25',recorrente?:string)=>
    sugerir({...m,descricao:extrato},[{...m,id:'1',tipo:'pagar',origem:'movimentacoes',data,descricao,valor_centavos:10000}],3,recorrente)[0];
 const nome='Funcionário Ana Santos Oliveira (CPF: 123.456.789-09)';
 for(const s of [
    comparar('PIX ANA SANTOS OLIVIERA 12345678909',nome),
    comparar('PIX ANA SANTOS OLIVEIRA 12345678909',nome,'2026-04-30'),
    comparar('PIX CASA TECNOLOGIA 12.345.678/0001-95','Casa Repasse',undefined,'Casa Repasse'),
    comparar('PIX CASA TECNOLOGIA 12.345.678/0001-95','Casa Tecnologia 12345678000195','2026-04-30'),
    comparar('PIX ANA SANTOS OLIVIERA','Ana Santos Oliveira')
 ]) {
    assert.equal(s.pontos,95);
    assert.equal(s.manual,false);
 }
 assert.equal(comparar('PIX ANA SANTOS OLIVEIRA 98765432100',nome,'2026-04-27',nome).pontos,79);
 for(const s of [
    comparar('PIX CASA TECNOLOGIA 12.345.678/0001-95','Casa Repasse'),
    comparar('PIX BENTO LIMA','Retirada Ana Santos Lima','2026-04-27'),
    comparar('PIX OUTRA PESSOA','Ana Santos Oliveira'),
    comparar('PIX ANA SANTOS OLIVEIRA 98765432100',nome),
    comparar('PIX OUTRA PESSOA 12345678909',nome)
 ]) assert.equal(s.manual,true);
});

test('Extrato: nome completo na descrição e primeiro dia útil após a baixa',()=>{
 const base={banco_id:'b',valor_centavos:162100};
 const comparar=(data:string,baixa:string,nome='Ana dos Santos Lima',origem='movimentacoes',dias=3)=>
    sugerir({...base,valor_centavos:-162100,data,descricao:'PIX ENVIADO '+nome},
        [{...base,id:'1',tipo:'pagar',origem,data:baixa,descricao:'Jovem Aprendiz Ana dos Santos Lima'}],dias)[0];
 assert.equal(comparar('2026-03-02','2026-02-28').pontos,95);
 assert.equal(comparar('2026-10-13','2026-10-10').pontos,95); // segunda-feira é feriado
 assert.equal(comparar('2026-03-03','2026-02-28').pontos,85);
 assert.equal(comparar('2026-02-28','2026-03-02').pontos,85);
 assert.equal(comparar('2026-03-02','2026-02-28',undefined,'lancamentos').pontos,85);
 assert.equal(comparar('2026-03-02','2026-02-28',undefined,undefined,1),undefined);
 for(const nome of ['Santos Lima','Ana Lima Santos','Ana Santos Lima Costa','Ana Santos Lim']){
    assert.equal(comparar('2026-03-02','2026-02-28',nome).pontos,90);
 }
});
