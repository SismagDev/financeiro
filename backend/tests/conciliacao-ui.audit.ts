// API simulada: nunca envia operações financeiras ao banco real.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
async function run(){
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),companies=[randomUUID(),randomUUID()],banks=[randomUUID(),randomUUID()],movement=randomUUID(),settlement=randomUUID(),nextMovement=randomUUID(),nextSettlement=randomUUID();
  const cardMovement=randomUUID(),cardIds=[randomUUID(),randomUUID()];
  const attachmentAuthor=randomUUID(),missingAuthor=randomUUID();
  const cardCandidates=cardIds.map((id,i)=>({id,adquirente:'Rede',estabelecimento:'loja-rede',data:'2026-10-10',prevista:'2026-10-12',bandeira:'Visa',modalidade:'débito',lote:'1234',disponivel:i?3900:5800}));
  const otherCard={...cardCandidates[0],id:'outro-recebivel',data:'2026-10-01',estabelecimento:'outro-estabelecimento',modalidade:'crédito',bandeira:'Mastercard'};
  const cardFilters={modalidade:['crédito','débito'],bandeira:['Mastercard','Visa'],estabelecimento:['loja-rede','outro-estabelecimento']};
  const linked=new Set<string>();let cardLinked=false,failCardLink=true;const writes:{path:string;company:string|undefined;body:unknown}[]=[],errors:string[]=[];
  let bankChanged=false;
  let decisions:Record<string,string>={};
  const config={dias_tolerancia:3,tolerancia_centavos:1,confirmar_lote:false,mapeamentos:{},contratos:[],data_inicio_conciliacao:'2017-01-01'};
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(ids=>localStorage.setItem('fluxo-companies:audit',JSON.stringify(ids)),companies);
  await page.route('**/*',async route=>{
   const r=route.request(),u=new URL(r.url()),p=u.pathname,meta={total:0,pagina:1,paginas:1};
   if(r.resourceType()==='document')return route.continue();
   if(p==='/auth/me')return route.fulfill({json:{data:{id:'audit',nome:'Auditoria',role:'comum'}}});
   if(p==='/empresas')return route.fulfill({json:{data:companies.map((id,i)=>({id,nome:`Empresa ${i+1}`,perfil:'comum',licenca_status:'ativa',data_inicio_conciliacao:i===0?config.data_inicio_conciliacao:null}))}});
   if(p===`/empresas/${companies[0]}`&&r.method()==='PATCH'){
    const body=r.postDataJSON();writes.push({path:p,company:r.headers()['x-empresa-id'],body});
    config.data_inicio_conciliacao=body.data_inicio_conciliacao;
    return route.fulfill({json:{id:companies[0]}});
   }
   if(p.startsWith('/conciliacao')){
    const company=r.headers()['x-empresa-id'];assert.ok(companies.includes(company));
    if(p==='/conciliacao/'&&u.searchParams.has('previa_banco')){
     const lote=(bankChanged?[90]:[90,80]).map((pontos,index)=>({
      movimento_id:index?nextMovement:movement,banco_id:banks[0],descricao:'Débito Água '+index,data:'2026-10-15',valor_centavos:-5000,
      sugestao:{descricao:'Conta de água '+index,tipo:'pagar',data:'2026-10-15',disponivel:5000,pontos}
     }));
     return route.fulfill({json:{previa:(bankChanged?'c':'b').repeat(64),lote}});
    }
    if(p==='/conciliacao/vinculos'&&r.postDataJSON().filtros?.modo==='banco'){
     assert.equal(r.postDataJSON().minimo,80);
     bankChanged=true;
     return route.fulfill({status:409,json:{message:'Saldo alterado.'}});
    }
    if(p==='/conciliacao/vinculos'&&r.method()==='POST'&&r.postDataJSON().alocacoes.some((a:{cartao_id?:string})=>a.cartao_id)&&failCardLink){failCardLink=false;return route.fulfill({status:409,json:{message:'Saldo alterado. Confira antes de tentar novamente.'}});}
    if(p==='/conciliacao/importar'){
     const body=r.postDataJSON();
     assert.equal(body.confirmar,false);
     decisions=body.resolucoes;
     const registros=Array.from({length:206},(_,i)=>({linha:i+1,status:i===205?'novo':decisions[i+1]??'ambiguo',registro:{descricao:'Teste '+(i+1)}}));
     const count=(status:string)=>registros.filter(row=>row.status===status).length;
     return route.fulfill({json:{registros,previa_hash:'a'.repeat(64),novos:count('novo'),existentes:count('existente'),conflitos:count('ambiguo'),alertas:[],metadados:{},arquivo_existente:false}});
    }
    if(r.method()!=='GET'){const body=r.postDataJSON();writes.push({path:p,company,body});if(p==='/conciliacao/vinculos'){if(body.alocacoes.some((a:{cartao_id?:string})=>a.cartao_id))cardLinked=true;else body.alocacoes.forEach((a:{movimento_id:string})=>linked.add(a.movimento_id));}return route.fulfill({json:{quantidade:1}});}
    if(u.searchParams.get('modo')==='cartoes'&&u.searchParams.get('de')==='2026-11-01'&&['/conciliacao/','/conciliacao/cartoes'].includes(p)){
     const pagina=Number(u.searchParams.get('pagina')||'1'),inicio=(pagina-1)*50;
     const fixtures=Array.from({length:55},(_,i)=>({...cardCandidates[0],data:'2026-11-01',id:'busca-cartao-'+i,estabelecimento:'venda-busca-'+i}));
     if(p==='/conciliacao/cartoes'){
      const busca=u.searchParams.get('busca_recebiveis')||'';
      return route.fulfill({json:fixtures.filter(c=>c.estabelecimento.includes(busca)).slice(inicio,inicio+50)
       .map(c=>({...c,status:'aprovada',liquido_centavos:'5800',bruto_centavos:'6000',alocado:'0',revisao:false,alertas:[],situacao:'Aguardando depósito'}))});
     }
     const busca=u.searchParams.get('busca_extrato')||'';
     const movimentos=fixtures.map((c,i)=>{
      const valor=i===25?'1467':i===31?'9700':'5800';
      return {id:c.id,banco_id:banks[0],data:c.data,descricao:'Repasse de busca '+i,valor_centavos:valor,disponivel:valor,revisao:false};
     })
      .filter(m=>m.descricao.includes(busca));
     const single={...cardCandidates[0],id:'sugestao-avulsa',estabelecimento:'sugestão avulsa',prevista:null,motivo:'Prazo não identificado',disponivel:1467};
     const missing={...cardCandidates[1],estabelecimento:'sugestão fora da página'};
     const sugestoes_cartoes={
      'busca-cartao-25':[{id:single.id,cartoes:[single],valor_centavos:1467,pontos:90,confianca:'Alta confiança',motivos:[],busca_limitada:false}],
      'busca-cartao-31':[{id:'grupo',cartoes:[fixtures[15],missing],valor_centavos:9700,pontos:90,confianca:'Alta confiança',motivos:[],busca_limitada:false}],
     };
     return route.fulfill({json:{filtros_cartoes:cardFilters,movimentos:movimentos.slice(inicio,inicio+50),financeiros:[],sugestoes:{},sugestoes_cartoes,indicadores:{total:movimentos.length,conciliados:0,pendentes:movimentos.length,pendente_centavos:'0',revisao:0}}});
    }
    if(p==='/conciliacao/cartoes')return route.fulfill({json:cardLinked||company===companies[1]?[]:[otherCard,cardCandidates[0]].filter(c=>
     (['modalidade','bandeira','estabelecimento'] as const).every(field=>!u.searchParams.has(field)||u.searchParams.get(field)===c[field])
    ).map((c,i)=>({...c,status:'aprovada',bruto_centavos:i?'4000':'6000',liquido_centavos:String(c.disponivel),mdr_centavos:i?'100':'200',antecipacao_centavos:null,taxas_centavos:i?'100':'200',taxas_contabilizadas:'0',alocado:'0',revisao:false,alertas:[],situacao:'Aguardando depósito',conferencia_contratual:'Não verificada',dados:{ID:c.id}}))});
    if(p==='/conciliacao/cartoes/resumo')return route.fulfill({json:{liquido:'9700',observado_conciliado:cardLinked?'9700':'0',aguardando_deposito:cardLinked?0:2,taxas:'300',taxas_contabilizadas:'0',divergencias:0}});
    if(p==='/conciliacao/anexos')return route.fulfill({json:[
     {id:'extrato',nome:'extrato.ofx',categoria:'banco',created_at:'2026-10-10',usuario_id:attachmentAuthor,usuario_nome:'Operadora de teste',registros:1,novos:1,existentes:0,banco:'Itaú',metadados:{}},
     {id:'legado',nome:'legado.ofx',categoria:'banco',created_at:'2026-10-01',usuario_id:missingAuthor,usuario_nome:null,registros:1,novos:1,existentes:0,banco:'Itaú',metadados:{}},
    ]});
    if(p==='/conciliacao/dados')return route.fulfill({json:{bancos:banks.map((id,i)=>({id,descricao:'Itaú',agencia:i?'1234':'4840',conta:i?'567890':'273082'})),formas:[],planos:[],locais:[],adquirentes:[{id:'rede',nome:'Rede',bancos_destino:[banks[0]],estabelecimentos:['loja-rede']}],config,ultima_operacao:null}});
    if(p==='/conciliacao/'&&u.searchParams.has('previa_cartoes'))return route.fulfill({json:{previa:'a'.repeat(64),lote:[
     {movimento_id:cardMovement,descricao:'Crédito recebido',data:'2026-10-13',sugestao:{cartoes:cardCandidates,valor_centavos:9700,pontos:90}},
     {movimento_id:nextMovement,descricao:'Outro crédito',data:'2026-10-13',sugestao:{cartoes:cardCandidates,valor_centavos:9700,pontos:80}}
    ]}});
    if(p==='/conciliacao/'&&u.searchParams.get('modo')==='cartoes')return route.fulfill({json:{filtros_cartoes:cardFilters,movimentos:cardLinked||company===companies[1]?[]:[{id:cardMovement,empresa_id:companies[0],banco_id:banks[0],descricao:'Crédito recebido',data:'2026-10-12',valor_centavos:'9700',disponivel:'9700',revisao:false,bruto:{FITID:'repasse'},ignorado_motivo:null}],financeiros:[],sugestoes:{},sugestoes_cartoes:{[cardMovement]:[{id:cardIds.join(','),cartoes:cardCandidates,valor_centavos:9700,pontos:80,confianca:'Possível correspondência',motivos:['Mesmo banco e líquido agrupado','Histórico não identifica a adquirente'],busca_limitada:false}]},indicadores:{total:1,conciliados:cardLinked?1:0,pendentes:cardLinked?0:1,pendente_centavos:cardLinked?'0':'9700',revisao:0}}});
    if(p==='/conciliacao/'){
     if(u.searchParams.get('financeiro_tipo')==='pagar'){
      const pagina=Number(u.searchParams.get('pagina')||'1');
      const extrato=u.searchParams.get('busca_extrato')||'', financeiro=u.searchParams.get('busca_financeiro')||'';
      const items=Array.from({length:55},(_,i)=>({
       id:'busca-'+i,banco_id:banks[0],data:'2026-10-10',valor_centavos:'-5000',disponivel:'5000',revisao:false,bruto:{},ignorado_motivo:null,
      }));
      const movimentos=items.map((m,i)=>({...m,descricao:'Movimento de busca '+i})).filter(m=>m.descricao.includes(extrato));
      const financeiros=items.map((m,i)=>({...m,descricao:'Conta de busca '+i,tipo:'pagar',origem:'movimentacoes',vencimento:m.data,forma_pagamento:'Pix'})).filter(f=>f.descricao.includes(financeiro));
      return route.fulfill({json:{movimentos:movimentos.slice((pagina-1)*50,pagina*50),financeiros:financeiros.slice((pagina-1)*50,pagina*50),sugestoes:{},indicadores:{total:movimentos.length,conciliados:0,pendentes:movimentos.length,pendente_centavos:'0',revisao:0}}});
     }
     const rows=[{id:movement,record:settlement,descricao:'Gasolina',paid:'Gasolina paga'},{id:nextMovement,record:nextSettlement,descricao:'Material',paid:'Material pago'}].filter(m=>!linked.has(m.id)&&company!==companies[1]);
     return route.fulfill({json:{movimentos:rows.map(m=>({id:m.id,banco_id:banks[0],descricao:m.descricao,data:'2026-10-10',valor_centavos:'-5000',disponivel:'5000',revisao:false,bruto:{},ignorado_motivo:null})),financeiros:[],sugestoes:Object.fromEntries(rows.map(m=>[m.id,[{id:m.record,origem:'movimentacoes',pontos:100,confianca:'Alta confiança',motivos:['Mesmo banco e valor'],registro:{id:m.record,origem:'movimentacoes',descricao:m.paid,data:'2026-10-10',vencimento:'2026-10-10',tipo:'pagar',valor_centavos:'5000',disponivel:'5000',banco_id:banks[0],forma_pagamento:'Pix'}}]])),indicadores:{total:2,conciliados:linked.size,pendentes:rows.length,pendente_centavos:String(rows.length*5000),revisao:0}}});
    }
    return route.fulfill({json:[]});
   }
   if(p==='/lancamentos')return route.fulfill({json:u.searchParams.has('resumo')?{data:{overdue:0,automaticOverdue:0,overdueRows:[]}}:{data:[],meta}});
   if(['/bancos','/formas-pagamento','/pessoas','/planos-contas','/recebimentos','/movimentacoes','/tipos-caixa-diario'].includes(p))return route.fulfill({json:{data:[],meta}});
   return route.continue();
  });
  await page.goto((process.env.AUDIT_FRONTEND_URL||'http://127.0.0.1:5186')+'/conciliacao');
  await page.getByText('Escolha uma empresa para continuar').waitFor();
  assert.equal(writes.length,0);assert.equal(await page.getByRole('option',{name:'Todas as empresas'}).count(),0);
  await page.getByLabel('Empresa da conciliação').selectOption(companies[0]);
  await page.getByRole('heading',{name:'Movimentações do extrato'}).waitFor();
  await page.getByRole('button',{name:'Vincular todos'}).click();
  const bankBatch=page.getByRole('dialog',{name:'Vincular todos'});
  const bankMinimum=bankBatch.getByLabel('Mínimo de pontos para aprovar');
  assert.equal(await bankMinimum.inputValue(),'90');
  await bankBatch.getByText('1 movimento será vinculado').waitFor();
  await bankBatch.getByText('Conta de água 0').waitFor();
  await bankMinimum.fill('80');
  await bankBatch.getByText('2 movimentos serão vinculados').waitFor();
  await bankBatch.getByRole('button',{name:'Confirmar vínculos'}).click();
  await bankBatch.getByText(/Prévia atualizada/).waitFor();
  await bankBatch.getByText('1 movimento será vinculado').waitFor();
  assert.equal(await bankMinimum.inputValue(),'80');
  await bankBatch.getByRole('button',{name:'Cancelar'}).click();
  const filters=page.getByRole('group',{name:'Filtros da conciliação'});
  const filtersBelowMovement=()=>filters.evaluate(element=>element.previousElementSibling?.textContent?.includes('Selecione um movimento do extrato.'));
  assert.ok(await filtersBelowMovement());
  assert.equal(await filters.getByLabel('Buscar descrição ou valor').count(),0);
  assert.equal(await filters.getByLabel('Situação').count(),1);
  const searchStatement=page.getByRole('searchbox',{name:'Buscar no extrato'}),searchFinancial=page.getByRole('searchbox',{name:'Buscar no Financeiro'});
  await filters.getByLabel('Tipo').selectOption('pagar');
  await page.getByText('Movimento de busca 0',{exact:true}).waitFor();
  assert.equal(await page.getByText('Conta de busca 54',{exact:true}).count(),0);
  await page.getByRole('button',{name:'Próxima',exact:true}).click();
  await page.getByText('Movimento de busca 52',{exact:true}).waitFor();
  await searchStatement.fill('Movimento de busca 52');
  await searchFinancial.fill('Conta de busca 54');
  await page.getByText('Conta de busca 54',{exact:true}).waitFor();
  assert.equal(await page.getByText('Movimento de busca 52',{exact:true}).count(),1);
  assert.equal(await page.getByText('Movimento de busca 53',{exact:true}).count(),0);
  await page.getByText('Página 1 · Até 50 registros por lista',{exact:true}).waitFor();
  assert.equal(await filters.getByLabel('Tipo').inputValue(),'pagar');
  await searchStatement.fill('');
  await page.getByText('Movimento de busca 0',{exact:true}).waitFor();
  assert.equal(await searchFinancial.inputValue(),'Conta de busca 54');
  await page.getByRole('button',{name:'Próxima',exact:true}).click();
  await page.getByText('Movimento de busca 52',{exact:true}).waitFor();
  await searchFinancial.fill('');
  await page.getByText('Conta de busca 0',{exact:true}).waitFor();
  await page.getByText('Página 1 · Até 50 registros por lista',{exact:true}).waitFor();
  await page.setViewportSize({width:390,height:844});
  for(const searchbox of [searchStatement,searchFinancial]){
   assert.ok(await searchbox.evaluate(input=>{const box=input.getBoundingClientRect();return box.left>=0&&box.right<=window.innerWidth&&box.height<=44;}));
  }
  await page.setViewportSize({width:1440,height:1000});
  await filters.getByLabel('Tipo').selectOption('');
  await page.getByText('Alterar período dos registros',{exact:true}).click();
  await page.getByLabel('Registros de',{exact:true}).fill('2018-01-01');
  const financialRequest=page.waitForRequest(r=>new URL(r.url()).searchParams.get('financeiro_periodo')==='personalizado');
  await page.getByRole('button',{name:'Aplicar período',exact:true}).click();
  const financialParams=new URL((await financialRequest).url()).searchParams;
  assert.equal(financialParams.get('financeiro_de'),'2018-01-01');
  assert.equal(financialParams.get('de'),null,'alterar o Financeiro não altera o filtro de datas do extrato');
  await page.getByText('Período personalizado',{exact:true}).waitFor();
  await page.getByText('Alterar período dos registros',{exact:true}).click();
  await page.getByRole('button',{name:'Voltar ao período automático',exact:true}).click();
  await page.getByText('Período automático',{exact:true}).waitFor();
  assert.equal(await page.locator('.recon-columns>section').first().getByText('Original',{exact:true}).count(),0,'movimentos não exibem o botão Original');
  await page.getByText('Movimentações mais recentes primeiro',{exact:true}).waitFor();
  async function checkScoreHelp(title:string){
   const help=page.getByRole('button',{name:'Ajuda: como são calculados os pontos?',exact:true});
   const content=page.locator(`[id="${await help.getAttribute('aria-controls')}"]`);
   assert.equal(await help.getAttribute('aria-expanded'),'false');
   await help.click();
   await content.getByRole('heading',{name:title,exact:true}).waitFor();
   assert.equal(await help.getAttribute('aria-expanded'),'true');
   assert.equal(await page.getByRole('dialog').count(),0,'a ajuda abre junto ao título');
   assert.ok(await content.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'texto da pontuação cabe no painel');
   await help.click();
   await content.waitFor({state:'hidden'});
  }
  await checkScoreHelp('Conciliação bancária · até 100 pontos');
  assert.ok(await page.getByRole('heading',{name:/Movimentações do extrato/}).evaluate(el=>{const title=el.querySelector('span')!.getBoundingClientRect(),help=el.querySelector('button')!.getBoundingClientRect();return help.x>title.right&&Math.abs(help.y+help.height/2-title.y-title.height/2)<2;}),'interrogação alinhada à direita do título');
  assert.equal(await page.locator('.recon-bank').count(),2);
  const columns=await page.locator('.recon-columns>section').evaluateAll(nodes=>nodes.map(n=>({x:n.getBoundingClientRect().x,y:n.getBoundingClientRect().y})));
  assert.ok(columns[1].x>columns[0].x&&Math.abs(columns[1].y-columns[0].y)<2);
  await page.mouse.move(1100,200);
  await page.waitForFunction(()=>document.querySelector('.sidebar')!.getBoundingClientRect().width<100);
  assert.ok(await page.locator('.reconciliation h1').evaluate(e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.left+5,r.top+r.height/2));}),'título não fica oculto pela navegação recolhida');
  if(process.env.AUDIT_OUTPUT_DIR)await page.screenshot({path:process.env.AUDIT_OUTPUT_DIR+'/conciliacao-desktop-final.png',fullPage:true});
  const movementRow=page.locator('.recon-columns>section').first().locator('article').first();
  const ignore=movementRow.getByRole('button',{name:'Ignorar',exact:true}),launch=movementRow.getByRole('button',{name:'Lançar',exact:true});
  const ib=await ignore.boundingBox(),lb=await launch.boundingBox();assert.ok(ib&&lb&&ib.x<lb.x&&Math.abs(ib.y-lb.y)<5,'Ignorar fica à esquerda de Lançar');
  assert.ok(await ignore.evaluate(el=>{const rgb=getComputedStyle(el).color.match(/\d+/g)!.map(Number);return rgb[0]>rgb[1]&&rgb[0]>rgb[2];}),'Ignorar fica vermelho');
  await ignore.click();await movementRow.getByLabel('Justificativa',{exact:true}).waitFor({state:'visible'});assert.equal(writes.length,0,'abrir justificativa não grava');
  await ignore.click();await movementRow.getByLabel('Justificativa',{exact:true}).waitFor({state:'hidden'});
  await movementRow.getByRole('button',{name:'Revisar sugestão',exact:true}).click();
  assert.equal(await page.getByRole('dialog').count(),0,'revisão individual permanece na lista');
  const financialTop=page.locator('.recon-columns>section').nth(1).locator('article').first();
  await financialTop.getByText('Gasolina paga',{exact:true}).waitFor();
  await movementRow.getByRole('button',{name:'Vincular',exact:true}).waitFor();
  await financialTop.getByLabel('Alocar (R$)').fill('49');
  await movementRow.getByRole('button',{name:'Revisar sugestão',exact:true}).waitFor();
  await financialTop.getByLabel('Alocar (R$)').fill('50');
  await page.getByRole('button',{name:'Revisar sugestões',exact:true}).click();
  const review=page.getByRole('dialog',{name:'Revisar sugestões',exact:true});
  assert.ok(await review.getByLabel('Rápido 1 para 1',{exact:true}).isChecked(),'rápido abre como padrão');
  assert.ok(await review.evaluate(el=>el.getBoundingClientRect().width>1100),'janela de revisão mais larga');
  assert.ok(await review.locator('.recon-fast-table').evaluate(el=>Number.parseFloat(getComputedStyle(el).fontSize)>=15),'tabela com fonte ampliada');
  const widths=await review.locator('thead th').evaluateAll(cells=>cells.map(cell=>cell.getBoundingClientRect().width));
  assert.ok(widths[2]>widths[1],'financeiro recebe mais espaço');
  const bankCell=review.locator('tbody tr').first().locator('td').nth(1);
  const originalDescription=await bankCell.locator('strong').innerText();
  for(const viewport of [{width:1440,height:1000},{width:390,height:844}]){
   await page.setViewportSize(viewport);
   await bankCell.locator('strong').evaluate(el=>{el.textContent='DESCRICAOBANCARIASEMESPACOS'.repeat(20)+' descrição longa de um depósito recebido';});
   assert.ok(await bankCell.locator('strong').evaluate(el=>{const cell=el.parentElement!,text=el.getBoundingClientRect(),bounds=cell.getBoundingClientRect();return text.right<=bounds.right&&el.scrollWidth<=el.clientWidth+1;}),'descrição longa fica contida na coluna');
   assert.ok(await bankCell.locator('b').evaluate(el=>Number.parseFloat(getComputedStyle(el).fontSize)>=20),'valor com fonte destacada');
  }
  await bankCell.locator('strong').evaluate((el,text)=>{el.textContent=text;},originalDescription);
  await page.setViewportSize({width:1440,height:1000});
  await review.getByLabel('Detalhado por conta',{exact:true}).check();
  await review.getByText('Gasolina paga',{exact:true}).waitFor();
  assert.equal(await review.getByRole('button').count(),3,'modo detalhado mantém fechar, pular e vincular');
  const comparison=await review.locator('.recon-review-columns>section').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().x));
  assert.ok(comparison[1]>comparison[0],'extrato à esquerda e registro à direita');
  await review.getByRole('button',{name:'Pular',exact:true}).click();
  await review.getByText('Material pago',{exact:true}).waitFor();assert.equal(writes.length,0,'pular não grava nem rejeita');
  await review.getByRole('button',{name:'Fechar',exact:true}).click();
  await page.getByRole('button',{name:'Vincular selecionados'}).click();
  await page.getByRole('button',{name:'Confirmar vínculo',exact:true}).waitFor();
  await page.getByRole('button',{name:'Cancelar',exact:true}).click();assert.equal(writes.length,0,'fluxo manual mantém confirmação');
  await page.getByRole('button',{name:'Revisar sugestões',exact:true}).click();
  await review.getByLabel('Detalhado por conta',{exact:true}).check();
  await review.getByRole('button',{name:'Vincular',exact:true}).click();
  await review.getByText('Material pago',{exact:true}).waitFor();assert.equal(writes.length,1,'vincular avança automaticamente');
  assert.deepEqual(writes[0],{path:'/conciliacao/vinculos',company:companies[0],body:{alocacoes:[{movimento_id:movement,movimentacao_id:settlement,valor_centavos:5000}]}});
  await review.getByRole('button',{name:'Pular',exact:true}).click();
  await review.waitFor({state:'hidden'});
  const cardListRequest=page.waitForRequest(r=>{
   const url=new URL(r.url());
   return url.pathname==='/conciliacao/cartoes'&&url.searchParams.get('modo')==='cartoes';
  });
  await page.getByRole('tab',{name:'Conciliação de cartões',exact:true}).click();
  await page.getByRole('heading',{name:'Recebíveis das adquirentes'}).waitFor();
  assert.ok(await filtersBelowMovement());
  assert.equal(await filters.getByLabel(/Buscar|Situação/).count(),0);
  assert.equal(await page.getByRole('checkbox',{name:'Mostrar conciliados',exact:true}).count(),0);
  assert.equal(new URL((await cardListRequest).url()).searchParams.get('status'),'pendentes');
  const datas=filters.locator('input[type=date]');
  const consultas:string[]=[];
  const registrar=(r:{url():string})=>{
   const url=new URL(r.url());
   if(url.pathname==='/conciliacao/'&&url.searchParams.has('de')) consultas.push(url.searchParams.get('ate')??'');
  };
  page.on('request',registrar);
  const periodo=page.waitForResponse(r=>new URL(r.url()).pathname==='/conciliacao/'&&new URL(r.url()).searchParams.get('ate')==='2026-10-20');
  await datas.first().fill('2026-10-19');
  await datas.first().fill('2026-10-20');
  await datas.last().fill('2026-10-20');
  await periodo;
  page.off('request',registrar);
  assert.deepEqual(consultas,['2026-10-20'],'datas digitadas em sequência geram uma única consulta');
  await datas.first().fill('');
  await datas.last().fill('');
  await page.getByRole('heading',{name:'Recebíveis das adquirentes'}).waitFor();
  assert.deepEqual(await filters.getByLabel('Modalidade',{exact:true}).locator('option').allTextContents(),['Todas','Crédito sem juros','Crédito com juros','Débito']);
  for(const [label,value] of [['Modalidade','débito'],['Bandeira','Visa'],['Estabelecimento','loja-rede']]){
   await filters.getByLabel(label,{exact:true}).selectOption(value);
  }
  await page.getByText('Rede · loja-rede',{exact:true}).first().waitFor();
  assert.equal(await page.getByText('Rede · outro-estabelecimento',{exact:true}).count(),0);
  await filters.getByLabel('Estabelecimento',{exact:true}).selectOption('outro-estabelecimento');
  await page.getByRole('heading',{name:'Recebíveis das adquirentes'}).waitFor();
  await page.getByText('Nenhum registro neste período e filtro.',{exact:true}).waitFor();
  await filters.getByLabel('Estabelecimento',{exact:true}).selectOption('');
  await filters.getByLabel('Bandeira',{exact:true}).selectOption('');
  await filters.getByLabel('Modalidade',{exact:true}).selectOption('');
  await page.getByText('Rede · outro-estabelecimento',{exact:true}).first().waitFor();
  const cardStatement=page.getByRole('searchbox',{name:'Buscar no extrato'}),receivables=page.getByRole('searchbox',{name:'Buscar nos recebíveis'});
  await filters.getByLabel('Bandeira',{exact:true}).selectOption('Visa');
  await datas.first().fill('2026-11-01');
  await page.getByText('Repasse de busca 0',{exact:true}).waitFor();
  assert.equal(await page.getByText('Rede · venda-busca-54',{exact:true}).count(),0);
  await page.getByRole('button',{name:'Próxima',exact:true}).click();
  await page.getByText('Repasse de busca 52',{exact:true}).waitFor();
  const searchedCards=page.waitForRequest(r=>{
   const url=new URL(r.url());
   return url.pathname==='/conciliacao/cartoes'&&url.searchParams.get('busca_recebiveis')==='venda-busca-54';
  });
  await cardStatement.fill('Repasse de busca 52');
  await receivables.fill('venda-busca-54');
  const searchedParams=new URL((await searchedCards).url()).searchParams;
  assert.equal(searchedParams.get('pagina'),'1');
  assert.equal(searchedParams.get('bandeira'),'Visa');
  assert.equal(searchedParams.get('de'),'2026-11-01');
  assert.equal(searchedParams.get('busca_extrato'),null);
  await page.getByText('Rede · venda-busca-54',{exact:true}).waitFor();
  assert.equal(await page.getByText('Repasse de busca 52',{exact:true}).count(),1);
  assert.equal(await page.getByText('Repasse de busca 53',{exact:true}).count(),0);
  await cardStatement.fill('');
  await page.getByText('Repasse de busca 0',{exact:true}).waitFor();
  assert.equal(await receivables.inputValue(),'venda-busca-54');
  await page.getByRole('button',{name:'Próxima',exact:true}).click();
  await page.getByText('Repasse de busca 52',{exact:true}).waitFor();
  await receivables.fill('');
  await page.getByText('Rede · venda-busca-0',{exact:true}).waitFor();
  await page.getByText('Página 1 · Até 50 registros por lista',{exact:true}).waitFor();
  const cardLists=page.locator('.recon-columns>section');
  const movementCheck=(i:number)=>page.getByRole('checkbox',{name:'Selecionar movimento Repasse de busca '+i,exact:true});
  const receivableCheck=(name:string)=>cardLists.last().getByRole('checkbox',{name:'Selecionar recebível '+name,exact:true});
  const rowOrder=(list:number)=>cardLists.nth(list).locator('article.recon-row input[type=checkbox]').evaluateAll(inputs=>inputs.map(input=>input.getAttribute('aria-label')));
  const defaultMovements=await rowOrder(0), defaultCards=await rowOrder(1);
  async function assertListScroll(list:number){
   await page.waitForFunction(index=>{
    const target=document.querySelectorAll('.recon-columns>section')[index];
    const header=document.querySelector('.topbar');
    return target&&header&&Math.abs(target.getBoundingClientRect().top-header.getBoundingClientRect().bottom)<=2;
   },list,{timeout:5000});
  }
  for(const viewport of [{width:1440,height:1000},{width:390,height:844}]){
   await page.setViewportSize(viewport);
   const cardsScrollTarget=viewport.width===390?1:0;
   await movementCheck(31).check();
   await assertListScroll(0);
   await movementCheck(25).check();
   assert.deepEqual((await rowOrder(0)).slice(0,3),[defaultMovements[25],defaultMovements[31],defaultMovements[0]]);
   await movementCheck(31).uncheck();
   await receivableCheck('venda-busca-31').check();
   await assertListScroll(cardsScrollTarget);
   await receivableCheck('venda-busca-25').check();
   assert.deepEqual((await rowOrder(1)).slice(0,3),['Selecionar recebível venda-busca-25','Selecionar recebível venda-busca-31',defaultCards[0]]);
   await receivableCheck('venda-busca-31').uncheck();
   assert.deepEqual((await rowOrder(1)).slice(1),defaultCards.filter(label=>label!=='Selecionar recebível venda-busca-25'));
   await movementCheck(25).uncheck();
   assert.deepEqual(await rowOrder(0),defaultMovements);
   assert.deepEqual(await rowOrder(1),defaultCards,'alterar seleção do extrato limpa os recebíveis');
   for(const [movementIndex,expectedCards] of [[25,['sugestão avulsa']],[31,['venda-busca-15','sugestão fora da página']]] as const){
    const row=cardLists.first().locator('article.recon-row').filter({has:movementCheck(movementIndex)});
    if(movementIndex===25)assert.match(await row.innerText(),/Alta confiança · 90 pontos · Rede · 1 recebível · R\$\s*14,67\s*Prazo não identificado/);
    await row.getByRole('button',{name:'Revisar sugestão de cartões',exact:true}).click();
    await assertListScroll(cardsScrollTarget);
    assert.equal((await rowOrder(0))[0],defaultMovements[movementIndex]);
    assert.deepEqual((await rowOrder(1)).slice(0,expectedCards.length),expectedCards.map(name=>'Selecionar recebível '+name));
    for(const name of expectedCards)assert.ok(await receivableCheck(name).isChecked(),'recebível sugerido selecionado uma única vez');
    await movementCheck(movementIndex).uncheck();
   }
  }
  await page.setViewportSize({width:390,height:844});
  for(const searchbox of [cardStatement,receivables]){
   assert.ok(await searchbox.evaluate(input=>{const box=input.getBoundingClientRect();return box.left>=0&&box.right<=window.innerWidth&&box.height<=44;}));
  }
  await page.setViewportSize({width:1440,height:1000});
  await datas.first().fill('');
  await filters.getByLabel('Bandeira',{exact:true}).selectOption('');
  await page.getByText('Rede · outro-estabelecimento',{exact:true}).first().waitFor();
  const cardHelp=page.getByRole('button',{name:'Ajuda: Recebíveis das adquirentes',exact:true});
  await cardHelp.click();
  await page.getByRole('button',{name:'Abrir configurações da conciliação',exact:true}).click();
  const settings=page.getByRole('dialog',{name:/Configurações — Empresa 1/});
  assert.equal(await settings.locator('[name="data_inicio_conciliacao"]').count(),0,'a data inicial continua nas configurações da empresa');
  await settings.getByText('Regras avançadas, contratos e modelos',{exact:true}).click();
  assert.ok(!(await settings.getByLabel('Configuração avançada JSON').inputValue()).includes('data_inicio_conciliacao'));
  await settings.getByText('Regras avançadas, contratos e modelos',{exact:true}).click();
  await settings.getByRole('button',{name:'Rede',exact:true,pressed:true}).waitFor();
  assert.equal(await settings.getByLabel('Nome',{exact:true}).inputValue(),'Rede');
  await settings.getByRole('button',{name:'Nova adquirente',exact:true}).click();
  assert.equal(await settings.getByLabel('Nome',{exact:true}).inputValue(),'');
  await settings.getByRole('button',{name:'Ajuda: Locais de recursos',exact:true}).click();
  await settings.getByText('Use Recursos e transferências',{exact:false}).waitFor();
  assert.equal(await settings.getByRole('option',{name:'Trânsito da adquirente',exact:true}).count(),0);
  await settings.getByLabel('Tipo de local',{exact:true}).selectOption('fisico');
  assert.equal(await settings.getByRole('combobox',{name:'Conta bancária do local',exact:true}).count(),0);
  await settings.getByRole('heading',{name:'Contabilização automática de taxas',exact:true}).waitFor();
  await settings.getByRole('button',{name:'Fechar',exact:true}).click();
  await cardHelp.click();
  await checkScoreHelp('Conciliação de cartões · até 115 pontos');
  await page.setViewportSize({width:390,height:844});
  await checkScoreHelp('Conciliação de cartões · até 115 pontos');
  await page.setViewportSize({width:1440,height:1000});
  await page.getByText('Rede · loja-rede',{exact:true}).first().waitFor();
  await page.getByRole('button',{name:'Vincular todos'}).click();
  const batch=page.getByRole('dialog',{name:'Vincular todos'});
  const minimum=batch.getByLabel('Mínimo de pontos para aprovar');
  assert.equal(await minimum.inputValue(),'90');
  await batch.getByText('1 crédito será vinculado').waitFor();
  await batch.getByText(/2 vendas/).waitFor();
  for(const value of ['79','91']){
   await minimum.fill(value);
   assert.ok(await batch.getByRole('button',{name:'Confirmar vínculos'}).isDisabled());
  }
  await minimum.fill('80');
  await batch.getByText('2 créditos serão vinculados').waitFor();
  assert.ok(await batch.getByRole('button',{name:'Confirmar vínculos'}).isEnabled());
  await batch.getByRole('button',{name:'Cancelar'}).click();
  assert.equal(await page.getByText('Selecionar taxas para contabilizar',{exact:true}).count(),0);
  assert.equal(await page.getByText('Dados originais',{exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:'Contabilizar taxas selecionadas'}).count(),0);
  assert.equal(writes.length,1,'alterar filtros e gerar sugestões não grava conciliações');
  await page.getByRole('button',{name:'Revisar sugestão de cartões',exact:true}).click();
  assert.equal(await page.getByRole('dialog').count(),0,'cartões também revisam na lista');
  const alocar=page.locator('.recon-partial input');
  assert.equal(await alocar.count(),2);
  await alocar.first().fill('10');
  await page.getByText(/Selecionado:.*49,00|Selecionado:.*68,00/).waitFor();
  await page.getByRole('button',{name:'Revisar sugestão de cartões',exact:true}).click();
  await page.getByRole('button',{name:'Revisar sugestões',exact:true}).click();
  await review.getByLabel('Rápido 1 para 1',{exact:true}).check();
  assert.equal(await review.locator('tbody').getByRole('checkbox').count(),0,'modo rápido exclui grupos de recebíveis');
  await review.getByRole('button',{name:'Revisar recebíveis agrupados',exact:true}).click();
  await review.getByRole('heading',{name:'Recebíveis sugeridos',exact:true}).waitFor();
  assert.equal(await review.locator('.recon-review-columns>section').nth(1).locator('article').count(),2,'grupo completo inclui recebível fora da página');
  assert.match(await review.innerText(),/58,00/);assert.match(await review.innerText(),/39,00/);assert.match(await review.innerText(),/97,00/);
  assert.equal(writes.length,1,'abrir revisão não grava');
  await page.setViewportSize({width:390,height:844});
  assert.ok(await review.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'modal sem overflow no celular');
  await review.getByRole('button',{name:'Vincular',exact:true}).click();
  await review.getByRole('alert').getByText('Saldo alterado. Confira antes de tentar novamente.',{exact:true}).waitFor();
  assert.equal(writes.length,1,'falha mantém a sugestão aberta sem avançar');
  await review.getByRole('button',{name:'Vincular',exact:true}).click();
  await review.waitFor({state:'hidden'});assert.equal(writes.length,2);
  await page.getByText('Revisão desta página concluída.',{exact:true}).waitFor();
  await page.waitForFunction(()=>getComputedStyle(document.body).position!=='fixed');
  const {revisao_cartoes}=writes[1].body as {revisao_cartoes:{modo:string}};
  assert.equal(revisao_cartoes.modo,'cartoes');
  assert.deepEqual(writes[1],{path:'/conciliacao/vinculos',company:companies[0],body:{revisao_cartoes,alocacoes:cardCandidates.map(c=>({movimento_id:cardMovement,cartao_id:c.id,valor_centavos:c.disponivel}))}});
  await page.setViewportSize({width:1440,height:1000});
  await page.getByRole('button',{name:'Demonstração',exact:true}).click();
  await page.getByRole('dialog',{name:'Demonstração — dados simulados'}).waitFor();
  await page.getByRole('button',{name:'Contabilizar retenção e conferir repasse'}).click();
  await page.getByText(/Trânsito: 100 − 3 − 97 = 0/).waitFor();assert.equal(writes.length,2);
  await page.getByRole('button',{name:'Fechar',exact:true}).click();
  await page.getByRole('button',{name:'Gerenciar anexos'}).click();
  const attachmentDialog=page.getByRole('dialog',{name:/Gerenciar anexos — Empresa 1/});
  await attachmentDialog.getByText(/Enviado por Operadora de teste/).waitFor();
  await attachmentDialog.getByText(/Enviado por usuário indisponível/).waitFor();
  const attachmentText=await attachmentDialog.innerText();
  assert.ok(!attachmentText.includes(attachmentAuthor)&&!attachmentText.includes(missingAuthor),'anexos exibem o nome ou a indicação de usuário indisponível');
  const action=(name:string)=>attachmentDialog.getByRole('button',{name,exact:true});
  const decision=(line:number)=>attachmentDialog.getByLabel('Resolver identidade da linha '+line,{exact:true});
  await attachmentDialog.getByRole('combobox',{name:'Conta do extrato'}).click();
  await attachmentDialog.locator('[role=option]').first().click();
  await attachmentDialog.locator('input[type=file]').setInputFiles({name:'teste.ofx',mimeType:'text/plain',buffer:Buffer.from('teste')});
  await action('Conferir prévia').click();
  await attachmentDialog.getByText('Exibindo 5 de 206 registros — 201 registros ocultos').waitFor();
  await decision(1).selectOption('novo');
  await action('Novos 2').click();
  await action('Marcar 204 ambíguos como existentes').click();
  assert.ok(await action('Confirmar importação').isDisabled());
  await action('Atualizar prévia com decisões').click();
  await attachmentDialog.getByText(/2 lançamentos serão importados e 204 serão mantidos/).waitFor();
  assert.equal(Object.keys(decisions).length,205);
  assert.equal(decisions[1],'novo');
  assert.equal(decisions[205],'existente');
  await action('Todos 206').click();
  await action('Ver mais').click();
  await action('Próximas linhas').click();
  await decision(105).selectOption('novo');
  await action('Desfazer marcação em lote').click();
  await decision(106).selectOption('existente');
  await decision(106).selectOption('');
  await action('Atualizar prévia com decisões').click();
  await action('Atualizar prévia com decisões').waitFor({state:'hidden'});
  assert.deepEqual(decisions,{1:'novo',105:'novo'});
  assert.equal(await page.getByRole('dialog').getByLabel('Empresa').count(),0);
  await page.getByRole('button',{name:'Fechar',exact:true}).click();
  linked.clear();
  await page.getByRole('tab',{name:'Conciliação bancária',exact:true}).click();
  await page.getByRole('button',{name:'Revisar sugestões',exact:true}).click();
  await review.getByLabel('Rápido 1 para 1',{exact:true}).check();
  const gasolineCheck=review.getByRole('checkbox',{name:'Vincular Gasolina com Gasolina paga',exact:true});
  await review.locator('tbody tr').filter({hasText:'Gasolina paga'}).getByText('Gasolina paga',{exact:true}).click();
  assert.ok(await gasolineCheck.isChecked(),'clique na linha marca o par');
  await gasolineCheck.uncheck();assert.ok(!await gasolineCheck.isChecked(),'clique na caixa não alterna duas vezes');
  await review.getByRole('checkbox',{name:'Marcar todos',exact:true}).check();
  assert.ok(await gasolineCheck.isChecked(),'marcar todos seleciona os pares');
  await review.getByRole('checkbox',{name:'Marcar todos',exact:true}).uncheck();
  assert.ok(!await gasolineCheck.isChecked(),'desmarcar todos limpa seleção');
  await gasolineCheck.check();
  await review.getByRole('checkbox',{name:'Vincular Material com Material pago',exact:true}).check();
  await review.getByRole('checkbox',{name:'Vincular Material com Material pago',exact:true}).uncheck();
  assert.equal(writes.length,2,'marcar e desmarcar não grava');
  await review.getByRole('checkbox',{name:'Vincular Material com Material pago',exact:true}).check();
  await page.setViewportSize({width:390,height:844});
  assert.ok(await review.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'tabela rápida cabe no modal no celular');
  await review.getByRole('button',{name:'Vincular marcados',exact:true}).click();
  await review.getByText('Nenhuma correspondência de 1 para 1 pronta para vincular nesta página.',{exact:true}).waitFor();
  assert.deepEqual(writes[2],{path:'/conciliacao/vinculos',company:companies[0],body:{alocacoes:[{movimento_id:movement,movimentacao_id:settlement,valor_centavos:5000},{movimento_id:nextMovement,movimentacao_id:nextSettlement,valor_centavos:5000}]}});
  assert.equal(writes.length,3,'um único pedido vincula todos os pares marcados');
  await review.getByRole('button',{name:'Fechar',exact:true}).click();
  await page.getByRole('button',{name:'Configurações',exact:true}).click();
  await settings.getByRole('button',{name:'Rede',exact:true,pressed:true}).waitFor();
  assert.ok(await settings.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'configurações cabem no modal no celular');
  await settings.getByRole('button',{name:'Fechar',exact:true}).click();
  await page.setViewportSize({width:1440,height:1000});
  async function openCompanySettings(){
   await page.getByRole('button',{name:/Selecionar empresa:/}).click();
   await page.getByRole('button',{name:'Configurações da empresa',exact:true}).click();
   return page.getByRole('dialog').filter({has:page.getByRole('heading',{name:'Configurações da empresa',exact:true})});
  }
  const companySettings=await openCompanySettings();
  const companyCutoff=companySettings.locator('input[name="data_inicio_conciliacao"]');
  assert.equal(await companyCutoff.inputValue(),'2017-01-01','configurações da empresa carregam a data salva anteriormente');
  assert.deepEqual(await companySettings.locator('input[type=date]').evaluateAll(inputs=>inputs.map(input=>input.getAttribute('name'))),['caixa_data_inicio','data_inicio_conciliacao']);
  await companyCutoff.fill('2026-10-01');
  await companySettings.getByRole('button',{name:'Salvar alterações',exact:true}).click();
  await companySettings.waitFor({state:'hidden'});
  assert.equal(writes[3].path,`/empresas/${companies[0]}`);
  assert.equal(writes[3].company,companies[0]);
  assert.equal((writes[3].body as {data_inicio_conciliacao:string}).data_inicio_conciliacao,'2026-10-01');
  await openCompanySettings();
  assert.equal(await companyCutoff.inputValue(),'2026-10-01');
  await companySettings.getByRole('button',{name:'Cancelar',exact:true}).click();
  await page.getByRole('button',{name:'Configurações',exact:true}).click();
  await settings.getByText('Saldo de abertura do trânsito (opcional)',{exact:true}).click();
  await settings.getByLabel('Valor em trânsito (R$)',{exact:true}).fill('123.45');
  await settings.getByLabel('Data do saldo em trânsito',{exact:true}).fill('2026-10-01');
  await settings.getByRole('button',{name:'Salvar adquirente',exact:true}).click();
  await settings.getByText('Adquirente salva.',{exact:true}).waitFor();
  assert.equal(writes[4].path,'/conciliacao/adquirentes/rede');
  assert.deepEqual((writes[4].body as {abertura:unknown}).abertura,{valor_centavos:12345,data:'2026-10-01'});
  await settings.getByRole('button',{name:'Fechar',exact:true}).click();
  await page.getByLabel('Empresa da conciliação').selectOption(companies[1]);
  await page.getByText('Nenhum movimento neste filtro. Importe um extrato em Gerenciar anexos.').waitFor();
  assert.equal(await page.getByRole('checkbox',{name:'Selecionar movimento Gasolina'}).count(),0);
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'sem overflow horizontal no celular');
  if(process.env.AUDIT_OUTPUT_DIR)await page.screenshot({path:process.env.AUDIT_OUTPUT_DIR+'/conciliacao-mobile.png',fullPage:true});
  assert.deepEqual(errors,[]);
  console.log('OK: ajuda contextual, revisão lado a lado, pular sem escrita, vínculo direto com avanço e atualização, agrupamento de cartões, confirmação manual, empresa/valores corretos e desktop/mobile.');
 }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
