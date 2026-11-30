import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Company } from '../types';
import { Combobox } from '../components/Combobox';
import { Icon } from '../components/Icon';
import { useMessageBox } from '../hooks/useMessageBox';
import { localDateInputValue } from '../utils/dates';
import { ReconciliationAttachments } from './ReconciliationAttachments';
import { ReconciliationSettings, ReconciliationTransfer } from './ReconciliationSettings';
import { ReconciliationDemo } from './ReconciliationDemo';
import { AcquirerTransitHelp, CardFeesHelp, ReconciliationHelp } from './ReconciliationHelp';
import { bankLabel, date, money, type Attachment, type Card, type CardSuggestion, type Dados, type Financial, type History, type Listing, type Movement, type Request } from './conciliacao-types';
import './ReconciliationPage.css';
type ReviewItem={key:string;movement:Movement;financial?:Financial;card?:CardSuggestion;pontos:number;confianca:string;motivos:string[]};
function reviewItems(listing:Listing,mode:string):ReviewItem[] {
    const items = listing.movimentos.flatMap<ReviewItem>(m=>mode==='cartoes'
        ?(listing.sugestoes_cartoes?.[m.id]||[]).map(s=>({key:m.id+':'+s.id,movement:m,card:s,pontos:s.pontos,confianca:s.confianca,motivos:s.motivos}))
        :(listing.sugestoes[m.id]||[]).slice(0,3).map(s=>({key:m.id+':'+s.origem+':'+s.id,movement:m,financial:s.registro||listing.financeiros.find(f=>f.id===s.id&&f.origem===s.origem),pontos:s.pontos,confianca:s.confianca,motivos:s.motivos})));
    return mode==='cartoes'
        ? items.sort((a,b)=>Number(a.confianca==='Ambígua')-Number(b.confianca==='Ambígua')||b.pontos-a.pontos)
        : items;
}
function expectedReview(item:ReviewItem):Record<string,number> {
    return item.card?Object.fromEntries(item.card.cartoes.map(c=>['cartoes:'+c.id,c.disponivel]))
        :item.financial&&item.financial.origem!=='lancamentos'?{[item.financial.origem+':'+item.financial.id]:Number(item.financial.disponivel)}:{};
}
function canLinkReview(item:ReviewItem) {
    const values=Object.values(expectedReview(item));
    return !item.movement.revisao&&!item.movement.ignorado_motivo&&values.length>0
        &&values.every(value=>Number.isSafeInteger(value)&&value>0)&&values.reduce((sum,value)=>sum+value,0)===Number(item.movement.disponivel);
}
const API=import.meta.env.VITE_API_URL||'http://localhost:3000';
function Dialog({title,onClose,children,className=''}:{title:string;onClose:()=>void;children:ReactNode;className?:string}) {
    const ref=useRef<HTMLDialogElement>(null);
    useEffect(()=>{const dialog=ref.current;dialog?.showModal();return()=>dialog?.close();},[]);
    return <dialog ref={ref} className={'modal-card recon-dialog '+className} aria-label={title} onCancel={e=>{e.preventDefault();onClose();}}><div className="modal-head"><h2>{title}</h2><button type="button" className="icon-button" aria-label="Fechar" onClick={onClose}><Icon name="close"/></button></div>{children}</dialog>;
}
export function ReconciliationPage({companies,selectedCompanyIds}:{companies:Company[];selectedCompanyIds:string[]}) {
    const [chosen,setChosen]=useState(selectedCompanyIds.length===1?selectedCompanyIds[0]:'');
    const company=companies.find(c=>c.id===chosen);
    return <div className="reconciliation"><div className="page-heading"><div><h1><Icon name="check" size={25}/>Conciliação Financeira</h1><p>Confira extratos, recebíveis e repasses de uma empresa por vez.</p></div></div>
        <label className="form-field recon-company">Empresa<select aria-label="Empresa da conciliação" value={chosen} onChange={e=>setChosen(e.target.value)}><option value="">Selecione uma empresa</option>{companies.filter(c=>c.licenca_status!=='vencida').map(c=><option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
        {company?<Workspace key={company.id} company={company}/>:<section className="panel recon-empty"><h2>Escolha uma empresa para continuar</h2><p>A conciliação não combina empresas, mesmo quando várias estão marcadas no menu.</p></section>}
    </div>;
}
function Workspace({company}:{company:Company}) {
    const [dados,setDados]=useState<Dados|null>(null),[loadedListing,setListing]=useState<Listing|null>(null),[loadedCards,setCards]=useState<Card[]>([]),[history,setHistory]=useState<History[]>([]),[attachments,setAttachments]=useState<Attachment[]>([]);
    const [loadedQuery,setLoadedQuery]=useState('');
    const [tab,setTab]=useState('banco'),[modal,setModal]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
    const [de,setDe]=useState(''),[ate,setAte]=useState(''),[search,setSearch]=useState(''),[status,setStatus]=useState('pendentes'),[page,setPage]=useState(1);
    const [banks,setBanks]=useState<string[]|null>(()=>{try{return JSON.parse(sessionStorage.getItem('conc-bancos:'+company.id)||'null');}catch{return null;}});
    const [movements,setMovements]=useState<string[]>([]),[selected,setSelected]=useState<Record<string,number>>({}),[cardIds,setCardIds]=useState<string[]>([]);
    const [reviewMode,setReviewMode]=useState('rapido'),[fastSelected,setFastSelected]=useState<string[]>([]);
    const [review,setReview]=useState<{key:string;skipped:string[]}|null>(null);
    const [cardSummary,setCardSummary]=useState<Record<string,string|number>>({});
    const [cardSuggestion,setCardSuggestion]=useState<{movimento:Movement;sugestao:CardSuggestion}|null>(null);
    const [financialReview,setFinancialReview]=useState<{movimentoId:string;registro:Financial}|null>(null),[ignoreOpen,setIgnoreOpen]=useState<string|null>(null);
    const [quick,setQuick]=useState<Movement|null>(null),[pending,setPending]=useState<Financial|null>(null),[payment,setPayment]=useState(''),[plan,setPlan]=useState(''),[expanded,setExpanded]=useState(false);
    const abort=useRef<AbortController|null>(null),loadVersion=useRef(0),working=useRef(false);
    const {ask,messageBox}=useMessageBox();
    useEffect(()=>{const controller=new AbortController();abort.current=controller;return()=>controller.abort();},[]);
    const request:Request=useCallback(async<T,>(path:string,body?:object,method?:string):Promise<T>=>{
        const response=await fetch(API+'/conciliacao'+path,{method:method||(body?'POST':'GET'),credentials:'include',signal:abort.current?.signal,
            headers:{'x-empresa-id':company.id,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
        const value=await response.json();if(!response.ok)throw new Error(value?.message||'Não foi possível concluir a operação');return value;
    },[company.id]);
    const query=new URLSearchParams({...(de?{de}:{}),...(ate?{ate}:{}),busca:search,status,pagina:String(page),modo:tab==='cartoes'?'cartoes':'banco',...(banks!==null?{bancos:banks.join(',')}:{})}).toString();
    const listing=loadedQuery===query?loadedListing:null,cards=loadedQuery===query?loadedCards:[];
    const refresh=useCallback(async()=>{
        const version=++loadVersion.current;
        const [d,l,c,h,a,cs]=await Promise.all([request<Dados>('/dados'),request<Listing>('/?'+query),request<Card[]>('/cartoes?'+query),request<History[]>('/historico?'+query),request<Attachment[]>('/anexos'),request<Record<string,string|number>>('/cartoes/resumo?'+query)]);
        if(version!==loadVersion.current)return;
        setDados(d);setListing(l);setCards(c);setHistory(h);setAttachments(a);setCardSummary(cs);setLoadedQuery(query);setMovements([]);setSelected({});setCardIds([]);setCardSuggestion(null);setFinancialReview(null);setIgnoreOpen(null);setFastSelected([]);return l;
    },[request,query]);
    useEffect(()=>{let active=true;const version=loadVersion;void refresh().catch(e=>{if(active&&(e as Error).name!=='AbortError')setError((e as Error).message);});return()=>{active=false;version.current++;};},[refresh]);
    async function run(fn:()=>Promise<void>) {if(working.current)return;working.current=true;setBusy(true);setError('');setNotice('');try{await fn();}catch(e){if((e as Error).name!=='AbortError')setError((e as Error).message);}finally{working.current=false;setBusy(false);}}
    const toggleBank=(id:string)=>{const current=banks??dados!.bancos.map(b=>b.id);const next=current.includes(id)?current.filter(x=>x!==id):[...current,id];setBanks(next);sessionStorage.setItem('conc-bancos:'+company.id,JSON.stringify(next));setPage(1);};
    const currentMovement=listing?.movimentos.find(m=>m.id===movements[0]);
    const selectedFirst=(a:string,b:string)=>Number(b in selected)-Number(a in selected);
    const reviewedFinancial=financialReview?.movimentoId===currentMovement?.id?financialReview?.registro:null;
    const rightFinancials=[...new Map([...(listing?.financeiros||[]),...(reviewedFinancial?[reviewedFinancial]:[])].map(f=>[f.origem+':'+f.id,f])).values()]
        .sort((a,b)=>Number(b===reviewedFinancial)-Number(a===reviewedFinancial)||selectedFirst(a.origem+':'+a.id,b.origem+':'+b.id));
    const suggestedCards=cardSuggestion?.movimento.id===currentMovement?.id?cardSuggestion?.sugestao.cartoes||[]:[];
    const rightCards:{id:string;data:string;card:Card|null;suggestion:CardSuggestion['cartoes'][number]|null}[]=[
        ...cards.map(card=>({id:card.id,data:card.data,card,suggestion:null})),
        ...suggestedCards.filter(c=>!cards.some(row=>row.id===c.id)).map(suggestion=>({id:suggestion.id,data:suggestion.data,card:null,suggestion})),
    ];
    rightCards.sort((a,b)=>selectedFirst('cartoes:'+a.id,'cartoes:'+b.id)||a.data.localeCompare(b.data)||a.id.localeCompare(b.id));
    const total=Object.values(selected).reduce((a,b)=>a+b,0);
    const batchPairs=Object.entries(listing?.sugestoes||{}).flatMap(([movimento_id,s])=>s.length===1&&s[0].confianca==='Alta confiança'&&s[0].origem!=='lancamentos'&&listing?.financeiros.some(f=>f.id===s[0].id&&f.origem===s[0].origem)?[{movimento_id,s:s[0]}]:[]);
    const safePairs=batchPairs.filter(p=>batchPairs.filter(x=>x.s.id===p.s.id&&x.s.origem===p.s.origem).length===1);
    const bankText=(id:string|null)=>{const b=dados?.bancos.find(b=>b.id===id);return b?bankLabel(b):'Banco não definido';};
    const allReviews=listing?reviewItems(listing,tab):[];
    const reviewing=review?allReviews.find(item=>item.key===review.key):undefined;
    const reviewExpected=reviewing?expectedReview(reviewing):{};
    const reviewTotal=Object.values(reviewExpected).reduce((sum,value)=>sum+value,0);
    const reviewCanLink=!!reviewing&&canLinkReview(reviewing);
    const fastReviews=allReviews.filter(item=>canLinkReview(item)&&Object.keys(expectedReview(item)).length===1);
    const fastMarked=fastReviews.filter(item=>fastSelected.includes(item.key));
    const groupedReview=tab==='cartoes'?allReviews.find(item=>item.card&&item.card.cartoes.length>1):undefined;
    const conflicts=(a:ReviewItem,b:ReviewItem)=>a.movement.id===b.movement.id||Object.keys(expectedReview(a))[0]===Object.keys(expectedReview(b))[0];
    const allCompatible=[...fastMarked];
    for(const item of fastReviews)if(allCompatible.length<100&&!allCompatible.some(other=>conflicts(item,other)))allCompatible.push(item);
    const allFastMarked=fastMarked.length>0&&allCompatible.length===fastMarked.length;
    function toggleFast(item:ReviewItem) {
        if(busy)return;
        setFastSelected(keys=>{
            if(keys.includes(item.key))return keys.filter(key=>key!==item.key);
            const marked=fastReviews.filter(other=>keys.includes(other.key));
            return marked.length>=100||marked.some(other=>conflicts(item,other))?keys:[...keys,item.key];
        });
    }
    function inlineReady(key:string) {
        const item=allReviews.find(item=>item.key===key);
        if(!item||!canLinkReview(item)||movements.length!==1||movements[0]!==item.movement.id)return false;
        const reviewed=item.card?cardSuggestion?.movimento.id===item.movement.id&&cardSuggestion.sugestao.id===item.card.id
            :financialReview?.movimentoId===item.movement.id&&financialReview.registro.id===item.financial?.id&&financialReview.registro.origem===item.financial?.origem;
        const expected=expectedReview(item);
        return !!reviewed&&Object.keys(selected).length===Object.keys(expected).length&&Object.entries(expected).every(([id,value])=>selected[id]===value);
    }
    function allocations(m:Movement,values:Record<string,number>) {
        return Object.entries(values).map(([key,value])=>{
            const [origem,id]=key.split(':');return{movimento_id:m.id,valor_centavos:value,...(origem==='recebimentos'?{recebimento_id:id}:origem==='cartoes'?{cartao_id:id}:{movimentacao_id:id})};
        });
    }
    function selectReview(key:string) {
        const item=listing&&reviewItems(listing,tab).find(item=>item.key===key);
        if(!item)return;
        if(!item.financial&&!item.card){setNotice('Atualize a lista para carregar os dados desta sugestão.');return;}
        setError('');setMovements([item.movement.id]);
        if(item.financial){setFinancialReview({movimentoId:item.movement.id,registro:item.financial});setSelected(item.financial.origem==='lancamentos'?{}:{[item.financial.origem+':'+item.financial.id]:Number(item.financial.disponivel)});}
        if(item.card){setCardSuggestion({movimento:item.movement,sugestao:item.card});setSelected(Object.fromEntries(item.card.cartoes.map(c=>['cartoes:'+c.id,c.disponivel])));}
    }
    function openReview() {
        setError('');setFastSelected([]);setReviewMode('rapido');setReview(allReviews[0]?{key:allReviews[0].key,skipped:[]}:null);setModal('review');
    }
    async function linkInline(key:string) {
        const item=allReviews.find(item=>item.key===key);
        if(!item||!inlineReady(key))return;
        await request('/vinculos',{alocacoes:allocations(item.movement,expectedReview(item))});await refresh();setNotice('Vínculo confirmado.');
    }
    async function linkFast() {
        if(!fastMarked.length||fastMarked.length!==fastSelected.length)return;
        if(fastMarked.some((item,i)=>fastMarked.slice(i+1).some(other=>conflicts(item,other))))return;
        await request('/vinculos',{alocacoes:fastMarked.flatMap(item=>allocations(item.movement,expectedReview(item)))});
        await refresh();setFastSelected([]);setReview(null);setNotice('Vínculos marcados confirmados.');
    }
    function advanceReview(nextListing:Listing,linked=false) {
        if(!review||!reviewing)return;
        const skipped=[...review.skipped,review.key];
        const next=reviewItems(nextListing,tab).find(item=>!skipped.includes(item.key)&&(!linked||item.movement.id!==reviewing.movement.id));
        if(next)setReview({key:next.key,skipped});
        else {setReview(null);setModal('');setNotice('Revisão desta página concluída.');}
    }
    async function link() {
        if(!currentMovement||!total)return;
        if(!await ask({title:'Confirmar vínculo?',message:`${currentMovement.descricao}: alocar ${money(total)} a ${Object.keys(selected).length} registro(s). O vínculo não cria nova baixa para registros já pagos.`,confirmLabel:'Confirmar vínculo'}))return;
        await request('/vinculos',{alocacoes:allocations(currentMovement,selected)});await refresh();setNotice('Vínculo confirmado.');
    }
    async function linkReviewed() {
        if(!reviewing||!reviewCanLink)return;
        await request('/vinculos',{alocacoes:allocations(reviewing.movement,reviewExpected)});
        const nextListing=await refresh();
        if(nextListing)advanceReview(nextListing,true);
    }
    function quickOpen(m:Movement,f?:Financial){setQuick(m);setPending(f??null);setPayment('');setPlan('');setExpanded(false);setModal('quick');}
    const toggleFinancial=(f:Financial)=>{const key=f.origem+':'+f.id;setSelected(s=>{const next={...s};if(key in next)delete next[key];else next[key]=Number(f.disponivel);return next;});};
    const close=()=>{if(!busy){setModal('');setReview(null);setQuick(null);setCardSuggestion(null);}};
    const changed=async()=>{await refresh();};
    return <>
        <div className="recon-heading"><strong>{company.nome}</strong><span>Última operação: {dados?.ultima_operacao?new Date(dados.ultima_operacao).toLocaleString('pt-BR'):'Nenhuma'}</span><div className="recon-actions"><button className="button button-secondary" onClick={()=>setModal('demo')}>Demonstração</button><button className="button button-secondary" disabled={!dados} onClick={()=>setModal('config')}>Configurações</button><button className="button button-primary" disabled={!dados} onClick={()=>setModal('anexos')}>Gerenciar anexos</button><button className="button button-secondary" disabled={busy} onClick={()=>void run(async()=>{await refresh();})}>Atualizar</button></div></div>
        {error&&<div className="inline-error" role="alert">{error}</div>}{notice&&<div className="inline-success" role="status">{notice}</div>}{busy&&<p role="status">Processando…</p>}
        {dados&&<>
        <div className="recon-banks" aria-label="Filtrar contas bancárias">{dados.bancos.map(b=><button key={b.id} aria-pressed={banks===null||banks.includes(b.id)} className={`recon-bank ${banks===null||banks.includes(b.id)?'selected':''}`} onClick={()=>toggleBank(b.id)}><Icon name="bank"/><span><b>{b.descricao}</b><small>Ag. {b.agencia||'—'} · Conta {b.conta||'—'}</small></span></button>)}</div>
        <div className="recon-actions"><button className="text-button" onClick={()=>{setBanks(null);sessionStorage.removeItem('conc-bancos:'+company.id);setPage(1);}}>Selecionar todos</button><button className="text-button" onClick={()=>{setBanks([]);sessionStorage.setItem('conc-bancos:'+company.id,'[]');setPage(1);}}>Desmarcar todos</button></div>
        <div className="recon-filters panel"><label>De<input type="date" value={de} onChange={e=>{setDe(e.target.value);setPage(1);}}/></label><label>Até<input type="date" value={ate} onChange={e=>{setAte(e.target.value);setPage(1);}}/></label><label>{tab==='cartoes'?'Buscar adquirente, descrição ou valor':'Buscar descrição ou valor'}<input type="search" value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}} placeholder="Descrição ou 50,00"/></label><label>Situação<select value={status} onChange={e=>{setStatus(e.target.value);setPage(1);}}><option value="pendentes">Pendentes</option><option value="conciliados">Conciliados</option><option value="todos">Todos</option></select></label></div>
        <div className="recon-tabs" role="tablist" aria-label="Conciliação">{[['banco','Conciliação bancária'],['cartoes','Conciliação de cartões'],['historico','Histórico de conciliações'],['recursos','Recursos e transferências']].map(([id,label])=><button key={id} role="tab" aria-selected={tab===id} onClick={()=>{setTab(id);setPage(1);setSelected({});setMovements([]);}}>{label}</button>)}</div>
        {loadedQuery!==query&&<p role="status">Carregando os dados deste filtro…</p>}
        {listing&&<div className="recon-metrics">{[['Conciliados',String(listing.indicadores.conciliados)],['Pendentes',`${listing.indicadores.pendentes} · ${money(listing.indicadores.pendente_centavos)}`],['Em revisão',String(listing.indicadores.revisao)]].map(([label,value])=><article className="panel" key={label}><span>{label}</span><strong>{value}</strong></article>)}</div>}
        {tab==='cartoes'&&<div className="recon-metrics">{[['Líquido esperado do relatório',money(cardSummary.liquido)],['Depósitos conciliados',money(cardSummary.observado_conciliado)],['Aguardando depósito',String(cardSummary.aguardando_deposito??'—')],['Taxas identificadas',money(cardSummary.taxas)],['Taxas contabilizadas',money(cardSummary.taxas_contabilizadas)],['Divergências / revisão',String(cardSummary.divergencias??'—')]].map(([label,value])=><article className="panel" key={label}><span>{label}</span><strong>{value}</strong></article>)}</div>}
        {(tab==='banco'||tab==='cartoes')&&listing&&<>
        {tab==='cartoes'&&<p>O sistema sugere quais recebíveis, individuais ou agrupados, podem formar cada depósito. Revise os valores e as datas antes de confirmar. Sem previsão de repasse informada, a aproximação usa a data da venda.</p>}
        {tab==='cartoes'&&!dados.config.plano_taxas_id&&<p>
            <button type="button" className="text-button" onClick={()=>setModal('config')}>Configurar plano das taxas</button>
        </p>}
        {tab==='banco'&&<div className="recon-actions"><button className="button button-secondary" disabled={busy||!dados.config.confirmar_lote||!safePairs.length} title="Habilite confirmar_lote nas regras avançadas. Somente sugestões únicas de baixas existentes serão incluídas." onClick={()=>void run(async()=>{
            if(!await ask({title:'Confirmar sugestões seguras?',message:`Revisar e vincular ${safePairs.length} movimentos a baixas existentes, com mesmo banco, sentido e valor.`,confirmLabel:'Confirmar lote'}))return;
            await request('/vinculos',{alocacoes:safePairs.map(p=>({movimento_id:p.movimento_id,valor_centavos:Number(listing.movimentos.find(m=>m.id===p.movimento_id)?.disponivel),...(p.s.origem==='recebimentos'?{recebimento_id:p.s.id}:{movimentacao_id:p.s.id})}))});await refresh();setNotice('Lote conciliado.');
        })}>Confirmar sugestões seguras ({safePairs.length})</button><span>{Object.values(listing.sugestoes).filter(s=>s.length).length} sugestões nesta página · {listing.movimentos.filter(m=>!(listing.sugestoes[m.id]?.length)).length} sem correspondência nesta página</span></div>}
        <div className="recon-actions"><button type="button" className="button button-secondary" disabled={busy||!allReviews.length} onClick={openReview}>Revisar sugestões</button></div>
        <div className="recon-allocation panel"><span>{currentMovement?`${currentMovement.descricao} · Disponível ${money(currentMovement.disponivel)}`:'Selecione um movimento do extrato.'}</span><strong>Selecionado: {money(total)}</strong><button className="button button-primary" disabled={busy||!currentMovement||!total||total>Number(currentMovement.disponivel)||movements.length!==1} onClick={()=>void run(link)}>Vincular selecionados</button><button className="button button-secondary" disabled={!movements.length} onClick={()=>setModal('transfer')}>Transferência interna</button></div>
        <div className="recon-columns"><section className="panel"><h2 className="recon-section-heading"><span>Movimentações do extrato</span><button type="button" className="icon-button recon-help" aria-label="Ajuda: como são calculados os pontos?" title="Como são calculados os pontos?" onClick={()=>setModal('pontos')}>?</button></h2><p className="muted recon-order">{tab==='cartoes'?'Correspondências não ambíguas primeiro · pontos decrescentes · data como desempate':'Possíveis vínculos primeiro · pontos decrescentes · data como desempate'}</p>{listing.movimentos.map(m=><article key={m.id} className={`recon-row ${movements.includes(m.id)?'selected':''}`}>
            <label className="recon-check"><input type="checkbox" aria-label={'Selecionar movimento '+m.descricao} checked={movements.includes(m.id)} onChange={()=>{setMovements(s=>s.includes(m.id)?s.filter(id=>id!==m.id):[...s,m.id]);setSelected({});}}/><span><b>{m.descricao}</b><small>{date(m.data)} · {bankText(m.banco_id)}</small></span><strong className={Number(m.valor_centavos)>0?'recon-positive':'recon-negative'}>{money(m.valor_centavos)}</strong></label>
            <div className="recon-row-foot"><span>{Number(m.disponivel)===0?'Conciliado':Number(m.disponivel)<Math.abs(Number(m.valor_centavos))?'Parcial':'Pendente'}{m.revisao?' · Revisar identidade':''} · Restante {money(m.disponivel)}</span><div className="recon-actions"><button type="button" className="text-button recon-ignore-button" aria-expanded={ignoreOpen===m.id} aria-controls={"ignorar-"+m.id} onClick={()=>setIgnoreOpen(ignoreOpen===m.id?null:m.id)}>{m.ignorado_motivo?'Reabrir':'Ignorar'}</button>{Number(m.disponivel)>0&&<button className="text-button" onClick={()=>quickOpen(m)}>Lançar</button>}</div></div>
            {tab==='banco'&&(listing.sugestoes[m.id]||[]).slice(0,3).map(s=><div className="recon-suggestion" key={s.origem+s.id}><span title={s.motivos.join(' · ')}>{s.confianca} · {s.pontos} pontos · {s.registro?.descricao||listing.financeiros.find(f=>f.id===s.id)?.descricao||'Correspondência sugerida'}</span><button className="text-button" disabled={busy} onClick={()=>{const key=m.id+':'+s.origem+':'+s.id;if(inlineReady(key))void run(()=>linkInline(key));else selectReview(key);}}>{inlineReady(m.id+':'+s.origem+':'+s.id)?'Vincular':'Revisar sugestão'}</button><button className="text-button" onClick={()=>void run(async()=>{await request('/sugestoes/rejeitar',{movimento_id:m.id,alvo_id:s.id,origem:s.origem});await refresh();})}>Rejeitar</button></div>)}
            {m.revisao&&<button className="text-button" onClick={()=>void run(async()=>{if(await ask({title:'Identidade revisada?',message:'Confirme que o movimento é legítimo e distinto dos demais registros. A revisão será auditada.',confirmLabel:'Confirmar revisão'})){await request(`/movimentos/${m.id}/revisar`,{motivo:'Identidade e arquivo original conferidos pelo usuário'});await refresh();}})}>Confirmar revisão de identidade</button>}
            {tab==='cartoes'&&(listing.sugestoes_cartoes?.[m.id]||[]).map(s=><div className="recon-suggestion" key={s.id}><span title={s.motivos.join(' · ')}><b>{s.confianca}</b> · {s.pontos} pontos · {s.cartoes[0].adquirente} · {s.cartoes.length} recebível(is) · {money(s.valor_centavos)}</span><button className="text-button" disabled={busy} onClick={()=>{const key=m.id+':'+s.id;if(inlineReady(key))void run(()=>linkInline(key));else selectReview(key);}}>{inlineReady(m.id+':'+s.id)?'Vincular':'Revisar sugestão de cartões'}</button></div>)}
            <details className="recon-ignore-form" id={"ignorar-"+m.id} open={ignoreOpen===m.id}><summary hidden>Justificativa</summary>{m.ignorado_motivo&&<p>{m.ignorado_motivo}</p>}<form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void run(async()=>{await request(`/movimentos/${m.id}/${m.ignorado_motivo?'revisar':'ignorar'}`,{motivo:f.get('motivo')});await refresh();});}}><label className="form-field">Justificativa<input name="motivo" required minLength={5} maxLength={1000}/></label><button className="button button-secondary" disabled={busy}>{m.ignorado_motivo?'Reabrir movimento':'Confirmar ignorar'}</button></form></details>
        </article>)}{!listing.movimentos.length&&<div className="recon-empty">Nenhum movimento neste filtro. Importe um extrato em Gerenciar anexos.</div>}</section>
        <section className="panel">
            <ReconciliationHelp as="h2" title={tab==='banco'?'Registros do Financeiro':'Recebíveis das adquirentes'}>
                {tab==='banco'?<>
                    <p>Esta coluna mostra contas e registros de pagamento ou recebimento do Financeiro. <strong>Baixa</strong> é o registro de que uma conta foi paga ou recebida.</p>
                    <p>Use <strong>Vincular</strong> para associar o movimento do extrato a uma baixa que já existe. Se a conta ainda estiver pendente, <strong>Baixar e conciliar</strong> registra o pagamento ou recebimento e faz o vínculo no mesmo passo.</p>
                </>:<>
                    <p>Recebível é o valor de uma venda que a empresa do cartão, como a Rede, deve depositar. O bruto é o valor da venda. O líquido é o que se espera receber depois das taxas do relatório.</p>
                    <p>Exemplo. Numa venda de R$ 100 com R$ 3 de taxas, procure R$ 97 no extrato. Um único depósito também pode somar várias vendas. Vincular registra que o dinheiro chegou ao banco.</p>
                    <p>Antes do primeiro vínculo de cartões, crie o trânsito em <strong>Configurações → Local de recursos → Trânsito da adquirente</strong>.</p>
                    <button type="button" className="button button-secondary" onClick={()=>setModal('config')}>Abrir configurações da conciliação</button>
                </>}
            </ReconciliationHelp>{(Object.keys(selected).length>0||reviewedFinancial)&&<p className="muted recon-order">Selecionados no topo para conferir o vínculo</p>}
        {tab==='banco'?rightFinancials.map(f=><article className={`recon-row ${selected[f.origem+':'+f.id]||f===reviewedFinancial?'selected':''}`} key={f.origem+f.id}>
            <label className="recon-check"><input type="checkbox" aria-label={'Selecionar registro '+f.descricao} disabled={f.origem==='lancamentos'||!Number(f.disponivel)} checked={f.origem+':'+f.id in selected} onChange={()=>toggleFinancial(f)}/><span><b>{f.descricao}</b><small>{f.tipo==='pagar'?'A pagar':'A receber'} · {f.origem==='lancamentos'?'Pendente':'Baixa '+date(f.data)} · Venc. {date(f.vencimento)}</small><small>{bankText(f.banco_id)} · {f.forma_pagamento||'Sem baixa'}</small></span><strong>{money(f.disponivel)}</strong></label>
            {f.origem==='lancamentos'&&<button className="text-button" disabled={!currentMovement} onClick={()=>currentMovement&&quickOpen(currentMovement,f)}>Baixar e conciliar</button>}
            {f.origem+':'+f.id in selected&&<label className="recon-partial">Alocar (R$)<input type="number" min="0.01" step="0.01" max={Number(f.disponivel)/100} value={selected[f.origem+':'+f.id]/100} onChange={e=>setSelected({...selected,[f.origem+':'+f.id]:Math.round(Number(e.target.value)*100)})}/></label>}
        </article>):rightCards.map(({card:c,suggestion})=>c?<article className={`recon-row ${'cartoes:'+c.id in selected?'selected':''}`} key={c.id}><label className="recon-check"><input type="checkbox" aria-label={'Selecionar recebível '+c.estabelecimento} disabled={c.revisao||c.status!=='aprovada'||Number(c.alocado)>=Number(c.liquido_centavos)} checked={'cartoes:'+c.id in selected} onChange={()=>setSelected(s=>{const n={...s};if('cartoes:'+c.id in n)delete n['cartoes:'+c.id];else n['cartoes:'+c.id]=Number(c.liquido_centavos)-Number(c.alocado);return n;})}/><span><b>{c.adquirente} · {c.estabelecimento}</b><small>{date(c.data)} · {c.bandeira} · {c.modalidade}</small><small>{c.situacao} · Previsto {date(c.prevista)}</small></span><strong>{money(c.liquido_centavos)}</strong></label><p>Bruto {money(c.bruto_centavos)} · Taxas {money(c.taxas_centavos)} · Contabilizadas {money(c.taxas_contabilizadas)}</p><p>MDR: {money(c.mdr_centavos)} · Antecipação: {money(c.antecipacao_centavos)} · Contrato: {c.conferencia_contratual}</p>{c.alertas.map((a,i)=><p className="recon-negative" key={i}>{a}</p>)}<ReconciliationHelp as="div" title="Selecionar taxas para contabilizar" control={
                <label className="recon-check"><input type="checkbox" aria-label={'Contabilizar taxas '+c.id} checked={cardIds.includes(c.id)} disabled={c.revisao||c.status!=='aprovada'} onChange={()=>setCardIds(s=>s.includes(c.id)?s.filter(id=>id!==c.id):[...s,c.id])}/>Selecionar taxas para contabilizar</label>
            }><CardFeesHelp/></ReconciliationHelp><details><summary>Dados originais</summary><pre>{JSON.stringify(c.dados,null,2)}</pre></details></article>:suggestion?<article className={`recon-row ${'cartoes:'+suggestion.id in selected?'selected':''}`} key={suggestion.id}><label className="recon-check"><input type="checkbox" aria-label={'Selecionar recebível '+suggestion.estabelecimento} checked={'cartoes:'+suggestion.id in selected} onChange={()=>setSelected(current=>{const next={...current};if('cartoes:'+suggestion.id in next)delete next['cartoes:'+suggestion.id];else next['cartoes:'+suggestion.id]=suggestion.disponivel;return next;})}/><span><b>{suggestion.adquirente} · {suggestion.estabelecimento}</b><small>{date(suggestion.data)} · {suggestion.bandeira} · {suggestion.modalidade}</small><small>Recebível da sugestão · Previsto {date(suggestion.prevista)}</small></span><strong>{money(suggestion.disponivel)}</strong></label></article>:null)}
        {!(tab==='banco'?rightFinancials:rightCards).length&&<p className="recon-empty">Nenhum registro neste período e filtro.</p>}
        {tab==='cartoes'&&<button className="button button-secondary" disabled={!cardIds.length} onClick={()=>setModal('taxas')}>Contabilizar taxas selecionadas</button>}</section></div></>}
        {tab==='cartoes'&&<CardReview cards={cards} request={request} onChanged={async()=>{await refresh();}}/>}
        {tab==='historico'&&<section className="panel">{history.map(h=><article className="recon-row" key={h.id}><b>{h.descricao} · {money(h.valor_centavos)}</b><small>{new Date(h.created_at).toLocaleString('pt-BR')} · {h.desfeito_em?'Desfeito: '+h.motivo:'Ativo'}</small>{!h.desfeito_em&&<button className="text-button" onClick={()=>void run(async()=>{if(!await ask({title:'Desfazer vínculo?',message:'O movimento voltará às pendências. Contas e baixas serão preservadas. Se este vínculo criou um repasse, o movimento de trânsito desse repasse também será estornado.',confirmLabel:'Desfazer vínculo'}))return;await request(`/vinculos/${h.id}/desfazer`,{motivo:'Desvinculação solicitada pelo usuário na central'});await refresh();})}>Desfazer somente vínculo</button>}</article>)}{!history.length&&<p className="recon-empty">Nenhuma conciliação registrada.</p>}</section>}
        {tab==='recursos'&&<Resources request={request} dados={dados} movements={listing?.movimentos||[]} onTransfer={()=>setModal('transfer')} onSettings={()=>setModal('config')}/>}
        <div className="recon-pagination"><button className="button button-secondary" disabled={page<=1} onClick={()=>setPage(page-1)}>Anterior</button><span>Página {page} · Até 50 registros por lista</span><button className="button button-secondary" disabled={tab==='banco'?Math.max(listing?.movimentos.length||0,listing?.financeiros.length||0)<50:tab==='cartoes'?cards.length<50:history.length<50} onClick={()=>setPage(page+1)}>Próxima</button></div>
        </>}
        {modal==='review'&&<Dialog title="Revisar sugestões" onClose={close} className="recon-review-dialog">
            <fieldset className="recon-review-modes" disabled={busy}><legend>Modo de revisão</legend><label><input type="radio" name="review-mode" checked={reviewMode==='detalhado'} onChange={()=>{setReviewMode('detalhado');if(!reviewing)setReview(allReviews[0]?{key:allReviews[0].key,skipped:[]}:null);}}/>Detalhado por conta</label><label><input type="radio" name="review-mode" checked={reviewMode==='rapido'} onChange={()=>setReviewMode('rapido')}/>Rápido 1 para 1</label></fieldset>
            {reviewMode==='detalhado'?(reviewing?<>

            <p className="muted">{reviewing.confianca} · {reviewing.pontos} pontos</p>
            <div className="recon-review-columns">
                <section className="panel"><h3>Extrato bancário</h3><article className="recon-row"><strong>{reviewing.movement.descricao}</strong><p>{bankText(reviewing.movement.banco_id)}</p><p>{date(reviewing.movement.data)} · {Number(reviewing.movement.valor_centavos)>0?'Entrada':'Saída'}</p><strong className={Number(reviewing.movement.valor_centavos)>0?'recon-positive':'recon-negative'}>{money(reviewing.movement.valor_centavos)}</strong><p>Disponível para vincular: {money(reviewing.movement.disponivel)}</p></article></section>
                <section className="panel"><h3>{reviewing.card?'Recebíveis sugeridos':'Registro do Financeiro'}</h3>
                    {reviewing.card?reviewing.card.cartoes.map(c=><article className="recon-row" key={c.id}><strong>{c.adquirente} · {c.estabelecimento}</strong><p>Venda: {date(c.data)} · Previsão: {date(c.prevista)}</p><p>{[c.bandeira,c.modalidade,c.lote&&'Lote '+c.lote].filter(Boolean).join(' · ')}</p><strong>{money(c.disponivel)}</strong></article>):reviewing.financial?<article className="recon-row"><strong>{reviewing.financial.descricao}</strong><p>{bankText(reviewing.financial.banco_id)}</p><p>{reviewing.financial.origem==='lancamentos'?'Conta pendente':'Baixa em '+date(reviewing.financial.data)} · Venc. {date(reviewing.financial.vencimento)}</p><p>{reviewing.financial.forma_pagamento||'Sem baixa'}</p><strong>{money(reviewing.financial.disponivel)}</strong></article>:<p>Registro indisponível. Atualize a lista para revisar.</p>}
                    {reviewing.card&&<p className="recon-review-total">Total sugerido: <strong>{money(reviewTotal)}</strong></p>}
                </section>
            </div>
            <p className="muted">{reviewing.motivos.join(' · ')}</p>
            {!reviewCanLink&&<p className="inline-error">{reviewing.financial?.origem==='lancamentos'?'Esta conta ainda precisa de baixa. Feche a revisão e use “Baixar e conciliar” na lista.':'Esta sugestão não está pronta para vínculo. Confira o saldo e as pendências na lista.'}</p>}
            <div className="recon-review-actions"><button type="button" className="button button-secondary" disabled={busy} onClick={()=>{setError('');if(listing)advanceReview(listing);}}>Pular</button><button type="button" className="button button-primary" disabled={busy||!reviewCanLink} onClick={()=>void run(linkReviewed)}>{busy?'Vinculando…':'Vincular'}</button></div>
            </>:<p>Nenhuma sugestão para revisar nesta página.</p>):<>
                <p>Marque os pares que conferiu. Cada linha vincula um movimento do extrato a um único registro.</p>
                {groupedReview&&<div className="recon-actions">
                    <span>Há depósitos que somam dois ou mais recebíveis.</span>
                    <button type="button" className="text-button" disabled={busy} onClick={()=>{
                        setReview({key:groupedReview.key,skipped:[]});
                        setReviewMode('detalhado');
                    }}>Revisar recebíveis agrupados</button>
                </div>}
                <p className="muted">Ao marcar uma linha, outras que usam o mesmo movimento ou registro ficam indisponíveis. Somente as linhas marcadas serão vinculadas.</p>
                <label className="recon-check"><input type="checkbox" aria-label="Marcar todos" checked={allFastMarked} disabled={busy||!fastReviews.length} onChange={()=>setFastSelected(allFastMarked?[]:allCompatible.map(item=>item.key))}/>Marcar todos <small>(até 100 pares, sem repetir movimentos ou registros)</small></label>
                <div className="recon-fast-scroll"><table className="recon-fast-table"><colgroup><col className="recon-fast-check-column"/><col className="recon-fast-bank-column"/><col/><col className="recon-fast-score-column"/></colgroup><thead><tr><th scope="col">Marcar</th><th scope="col">Extrato bancário</th><th scope="col">{tab==='cartoes'?'Recebível da adquirente':'Financeiro'}</th><th scope="col">Pontos</th></tr></thead><tbody>{fastReviews.map(item=>{
                    const checked=fastSelected.includes(item.key),blocked=!checked&&fastMarked.some(other=>conflicts(item,other));
                    const f=item.financial,c=item.card?.cartoes[0];
                    return <tr key={item.key} className={checked?'selected':blocked?'unavailable':''} onClick={()=>toggleFast(item)}><td><input type="checkbox" aria-label={'Vincular '+item.movement.descricao+' com '+(f?.descricao||c?.adquirente+' · '+c?.estabelecimento)} checked={checked} disabled={busy||blocked||(!checked&&fastMarked.length>=100)} onClick={e=>e.stopPropagation()} onChange={()=>toggleFast(item)}/></td><td><strong>{item.movement.descricao}</strong><small>{date(item.movement.data)} · {bankText(item.movement.banco_id)}</small><b className={Number(item.movement.valor_centavos)>0?'recon-positive':'recon-negative'}>{money(item.movement.valor_centavos)}</b></td><td><strong>{f?.descricao||c?.adquirente+' · '+c?.estabelecimento}</strong><small>{f?date(f.data)+' · '+bankText(f.banco_id):'Venda '+date(c?.data??null)+' · Previsão '+date(c?.prevista??null)}</small><b>{money(Object.values(expectedReview(item))[0])}</b></td><td className="recon-fast-score"><span className={'recon-score '+(item.pontos>=(tab==='cartoes'?90:85)?'high':item.pontos>=80?'medium':'low')} title={item.confianca+' · '+item.motivos.join(' · ')} aria-label={item.pontos+' pontos · '+item.confianca}>{item.pontos}</span></td></tr>;
                })}</tbody></table></div>
                {!fastReviews.length&&<p>Nenhuma correspondência de 1 para 1 pronta para vincular nesta página.</p>}
                <div className="recon-review-actions"><span>{fastMarked.length} par(es) marcado(s)</span><button type="button" className="button button-primary" disabled={busy||!fastMarked.length} onClick={()=>void run(linkFast)}>{busy?'Vinculando…':'Vincular marcados'}</button></div>
            </>}
            {error&&<p className="inline-error" role="alert">{error}</p>}
        </Dialog>}
        {modal==='pontos'&&<Dialog title="Como são calculados os pontos?" onClose={close}>
            <p>Os pontos somam os sinais de correspondência entre o extrato e os registros. Eles ajudam a priorizar a revisão e não representam uma porcentagem de certeza.</p>
            {tab==='cartoes'?<>
                <h3>Conciliação de cartões · até 95 pontos</h3>
                <p>Quando a sigla no histórico identifica a bandeira da Rede, a Central só sugere recebíveis dessa bandeira. Veja as siglas em <strong>Configurações → Bandeiras da Rede no extrato</strong>.</p>
                <ul><li><strong>60 pontos:</strong> mesmo banco de destino e soma dos valores líquidos disponíveis igual ao depósito, com um ou mais recebíveis.</li>
                    <li><strong>Data (uma opção):</strong> +20 se todos os recebíveis têm previsão para o dia do depósito; +10 se todos têm previsão dentro da tolerância, mas alguma data difere; +5 se algum não tem previsão, usando a data da venda para aproximar.</li>
                    <li><strong>+15 pontos:</strong> o histórico do extrato menciona o nome da adquirente.</li></ul>
                <p>Exemplo: líquido igual ao depósito + todas as previsões no mesmo dia + adquirente no histórico = 60 + 20 + 15 = <strong>95 pontos</strong>.</p>
                <p>Entram na busca recebíveis aprovados, sem pendência de revisão e com saldo disponível. A tolerância atual é de <strong>{dados?.config.dias_tolerancia} dia(s)</strong>. Sem previsão, a venda deve ocorrer no dia do depósito ou antes dele, dentro dessa tolerância.</p>
                <p><strong>Alta confiança:</strong> a partir de 90 pontos, com uma única combinação e busca completa. Mais de uma combinação, ou recebíveis sugeridos também para outro depósito, tornam a sugestão <strong>ambígua</strong>. Uma busca limitada permanece como possível correspondência quando não há ambiguidade.</p>
            </>:<>
                <h3>Conciliação bancária · até 100 pontos</h3>
                <ul><li><strong>60 pontos:</strong> mesma conta bancária, mesmo sentido (entrada ou saída) e mesmo valor disponível.</li>
                    <li><strong>Data (uma opção):</strong> +25 se as datas são iguais; +10 se são diferentes, dentro da tolerância.</li>
                    <li><strong>+15 pontos:</strong> as descrições compartilham pelo menos uma palavra com mais de duas letras, desconsiderando diferenças de maiúsculas e acentos.</li></ul>
                <p>Exemplo: conta, sentido e valor iguais + mesma data + descrição semelhante = 60 + 25 + 15 = <strong>100 pontos</strong>.</p>
                <p>A tolerância atual é de <strong>{dados?.config.dias_tolerancia} dia(s)</strong>. Registros fora dela, de outra conta, de outro sentido ou com valor diferente não geram sugestão.</p>
                <p><strong>Alta confiança:</strong> a partir de 85 pontos, quando há apenas um candidato. Havendo mais de um candidato, as sugestões ficam <strong>ambíguas</strong>, mesmo com pontuação alta. Uma busca com muitos candidatos também pode ser marcada como ambígua.</p>
            </>}
            <p>Confira os registros em “Revisar sugestão”. Em “Revisar sugestões”, escolha o modo detalhado ou rápido. Na revisão detalhada, use “Vincular” para confirmar a correspondência ou “Pular” para ver a próxima sugestão.</p>
        </Dialog>}
        {modal==='demo'&&<Dialog title="Demonstração — dados simulados" onClose={close}><ReconciliationDemo/></Dialog>}
        {dados&&modal==='anexos'&&<Dialog title={'Gerenciar anexos — '+company.nome} onClose={close}><ReconciliationAttachments dados={dados} request={request} attachments={attachments} onChanged={changed} onArchive={id=>void run(async()=>{if(!await ask({title:'Arquivar anexo?',message:'O arquivo ficará marcado como arquivado. Movimentos, contas, baixas e vínculos serão preservados.',confirmLabel:'Arquivar'}))return;await request(`/anexos/${id}/arquivar`,{motivo:'Arquivamento solicitado pelo usuário'});await refresh();})} onDownload={id=>void run(async()=>{const r=await fetch(API+'/conciliacao/anexos/'+id,{credentials:'include',headers:{'x-empresa-id':company.id}});if(!r.ok)throw new Error('Não foi possível baixar o arquivo');const blob=await r.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=attachments.find(x=>x.id===id)?.nome||'anexo';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);})}/></Dialog>}
        {dados&&modal==='config'&&<Dialog title={'Configurações — '+company.nome} onClose={close}><ReconciliationSettings dados={dados} request={request} onChanged={changed}/></Dialog>}
        {dados&&modal==='transfer'&&<Dialog title="Transferência interna" onClose={close}><ReconciliationTransfer dados={dados} request={request} movements={movements} onChanged={async()=>{await refresh();setModal('');}}/></Dialog>}
        {dados&&modal==='quick'&&quick&&<Dialog title={pending?'Baixar conta existente e conciliar':'Lançamento a partir do extrato'} onClose={close}><form className="record-form" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void run(async()=>{
            await request('/lancar',{movimento_id:quick.id,...(pending?{lancamento_id:pending.id}:{}),descricao:f.get('descricao'),vencimento:f.get('vencimento'),forma_pagamento_id:payment,...(plan?{plano_conta_id:plan}:{}),valor_centavos:Math.round(Number(f.get('valor'))*100),...(f.get('num_doc')?{num_doc:f.get('num_doc')}:{}),...(f.get('observacoes')?{observacoes:f.get('observacoes')}:{})});await refresh();setModal('');setQuick(null);setNotice('Conta, baixa e conciliação confirmadas.');
        });}}><p>{bankText(quick.banco_id)} · Baixa em {date(quick.data)} · {Number(quick.valor_centavos)>0?'A receber':'A pagar'}</p><fieldset disabled={busy} className="recon-fieldset"><div className="form-grid"><label className="form-field full-field">Descrição<input name="descricao" required defaultValue={pending?.descricao||quick.descricao}/></label><label className="form-field">Valor a baixar (R$)<input name="valor" required type="number" min="0.01" max={Math.min(Number(quick.disponivel),pending?Number(pending.disponivel):Infinity)/100} step="0.01" defaultValue={Math.min(Number(quick.disponivel),pending?Number(pending.disponivel):Infinity)/100}/></label><label className="form-field">Vencimento<input name="vencimento" required type="date" defaultValue={pending?.vencimento.slice(0,10)||localDateInputValue()}/></label><label className="form-field">Forma de pagamento<Combobox required label="Forma da baixa" value={payment} onChange={setPayment} options={dados.formas.filter(f=>f.banco_id===quick.banco_id).map(f=>[f.id,f.descricao])}/></label><label className="form-field">Plano de contas<Combobox label="Plano do lançamento" value={plan} onChange={setPlan} options={dados.planos.filter(p=>p.tipo==='ambos'||p.tipo===(Number(quick.valor_centavos)>0?'receber':'pagar')).map(p=>[p.id,p.descricao])}/></label>{expanded&&<><label className="form-field">Número do documento<input name="num_doc" maxLength={100}/></label><label className="form-field full-field">Observações<textarea name="observacoes"/></label></>}</div><button type="button" className="text-button" onClick={()=>setExpanded(!expanded)}>{expanded?'Recolher':'Expandir lançamento'}</button><p>A competência será derivada do vencimento. A baixa usa a data efetiva do extrato.</p><button className="button button-primary" disabled={!payment}>{pending?'Confirmar baixa e vínculo':'Criar conta, baixa e vínculo'}</button></fieldset></form></Dialog>}
        {dados&&modal==='taxas'&&<Dialog title="Contabilizar taxas" onClose={close}><form className="record-form" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void run(async()=>{const r=await request<{contas_criadas:number}>('/taxas',{cartoes:cardIds,plano_conta_id:plan,retencao_confirmada:f.get('retencao')==='on',agrupamento:f.get('agrupamento')});await refresh();setModal('');setNotice(`${r.contas_criadas} conta(s) de taxas criada(s).`);});}}><ReconciliationHelp title="Taxas descontadas pela adquirente">
            <p>MDR é a taxa cobrada sobre a venda com cartão. Antecipação é a cobrança para receber antes da data prevista.</p>
            <p>Se a Rede descontou R$ 3 de uma venda de R$ 100 e depositou R$ 97, a taxa foi retida. Marque a confirmação de retenção só se você conferiu esse desconto no relatório. Assim, a taxa é registrada como despesa já quitada pelo desconto, sem uma saída separada no banco.</p>
        </ReconciliationHelp><p>A receita bruta permanece no Caixa Diário. A retenção não cria saída bancária.</p><label className="form-field">Plano de despesa<Combobox label="Plano das taxas" required value={plan} onChange={setPlan} options={dados.planos.filter(p=>p.tipo!=='receber').map(p=>[p.id,p.descricao])}/></label><label className="form-field">Agrupamento<select name="agrupamento"><option value="diario">Diário</option><option value="mensal">Mensal</option></select></label><label className="recon-check"><input type="checkbox" name="retencao"/>Conferi no relatório que estas taxas foram efetivamente retidas. Criar como quitadas por retenção.</label><p>Sem confirmação, as contas serão criadas pendentes.</p><button className="button button-primary" disabled={busy||!plan}>Confirmar contabilização</button></form></Dialog>}
        {messageBox}
    </>;
}
function Resources({request,onTransfer,onSettings,dados,movements}:{request:Request;onTransfer:()=>void;onSettings:()=>void;dados:Dados;movements:Movement[]}) {
    const [rows,setRows]=useState<{id:string;nome:string;tipo:string;saldo_centavos:string|null;movimento_centavos:string;abertura_centavos:string|null}[]>([]),[error,setError]=useState('');
    const [sources,setSources]=useState<{id:string;data:string;valor:string;descricao:string}[]>([]),[transfers,setTransfers]=useState<{id:string;origem:string;destino:string;valor_centavos:string;saida:string;entrada:string|null;estornada_em:string|null}[]>([]);
    const [source,setSource]=useState(''),[local,setLocal]=useState(''),[filter,setFilter]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
    const [transfer,setTransfer]=useState('');
    useEffect(()=>{let active=true;void request<typeof rows>('/recursos').then(r=>{if(active)setRows(r);}).catch(e=>{if(active)setError((e as Error).message);});return()=>{active=false;};},[request]);
    useEffect(()=>{let active=true;void Promise.all([request<typeof sources>('/origens?busca='+encodeURIComponent(filter)),request<typeof transfers>('/transferencias')]).then(([s,t])=>{if(active){setSources(s);setTransfers(t);}}).catch(e=>{if(active)setError((e as Error).message);});return()=>{active=false;};},[request,filter]);
    async function perform(action:()=>Promise<unknown>){setBusy(true);setError('');try{await action();setRows(await request<typeof rows>('/recursos'));setTransfers(await request<typeof transfers>('/transferencias'));setNotice('Operação registrada.');}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
    return <section className="panel record-form"><ReconciliationHelp as="h2" title="Recursos controlados">
            <AcquirerTransitHelp/>
            <p>Depois de criar o local, use <strong>Identificar recursos já recebidos no Caixa Diário / Contas</strong> quando precisar associar uma baixa existente ao caixa físico ou ao trânsito da adquirente.</p>
            <button type="button" className="button button-secondary" onClick={onSettings}>Abrir configurações da conciliação</button>
        </ReconciliationHelp><p>Saldos dependem de abertura conferida e da classificação explícita das baixas do Caixa Diário. Ausência de abertura significa saldo real não verificado.</p>{error&&<p className="inline-error">{error}</p>}{notice&&<p className="inline-success">{notice}</p>}{rows.map(r=><article className="recon-row" key={r.id}><b>{r.nome} · {r.tipo}</b><p>Saldo controlado: {r.saldo_centavos===null?'Não verificado':money(r.saldo_centavos)} · Movimento desde a abertura: {money(r.movimento_centavos)}</p></article>)}
        <details><summary>Identificar recursos já recebidos no Caixa Diário / Contas</summary><p>Associe uma baixa existente ao caixa físico ou ao trânsito da adquirente. Isso não cria receita nem altera o valor ou a data da baixa. A Gestão de Caixa passa a identificar esse recurso no local escolhido.</p>
        <form onSubmit={e=>{e.preventDefault();void perform(async()=>{await request('/origens',{recebimento_id:source,local_id:local});setSources(s=>s.filter(r=>r.id!==source));setSource('');});}}><div className="form-grid"><label className="form-field">Buscar descrição<input value={filter} onChange={e=>setFilter(e.target.value)}/></label><label className="form-field full-field">Recebimento existente (100 mais recentes da busca)<Combobox label="Recebimento de origem" required value={source} onChange={setSource} options={sources.map(s=>[s.id,`${date(s.data)} · ${s.descricao} · ${money(Number(s.valor)*100)}`])}/></label><label className="form-field">Local correto<Combobox label="Local do recurso" required value={local} onChange={setLocal} options={dados.locais.filter(l=>l.tipo!=='banco').map(l=>[l.id,l.nome])}/></label></div><button className="button button-secondary" disabled={busy||!source||!local}>Confirmar classificação</button></form></details>
        <ReconciliationHelp title="Transferências e repasses">
            <p>Use <strong>Nova transferência</strong> para registrar dinheiro que mudou de lugar, como um depósito do caixa físico na conta bancária. A saída é o dia em que o dinheiro deixou a origem. Preencha a entrada quando confirmar que chegou ao destino.</p>
            <p>Ao vincular um recebível de cartão ao depósito no extrato, a Central já registra o repasse do trânsito da adquirente para o banco.</p>
        </ReconciliationHelp>{transfers.map(t=><article className="recon-row" key={t.id}><b>{t.origem} → {t.destino} · {money(t.valor_centavos)}</b><small>Saída {date(t.saida)} · Entrada {date(t.entrada)}{t.estornada_em?' · Repasse desfeito':''}</small>{!t.estornada_em&&<button className="text-button" onClick={()=>setTransfer(t.id)}>Conferir ponta / confirmar entrada</button>}</article>)}
        {transfer&&<form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void perform(async()=>{
            if(f.get('data'))await request(`/transferencias/${transfer}/entrada`,{data:f.get('data')});
            if(f.get('movimento'))await request('/vinculos',{alocacoes:[{movimento_id:f.get('movimento'),transferencia_id:transfer,valor_centavos:Number(transfers.find(t=>t.id===transfer)?.valor_centavos)}]});setTransfer('');
        });}}><p>Transferência selecionada: {transfers.find(t=>t.id===transfer)?.origem} → {transfers.find(t=>t.id===transfer)?.destino}</p><label className="form-field">Data efetiva da entrada (se pendente)<input type="date" name="data" disabled={!!transfers.find(t=>t.id===transfer)?.entrada}/></label><label className="form-field">Movimento para vincular (período e bancos filtrados)<select name="movimento"><option value="">Não vincular agora</option>{movements.filter(m=>Number(m.disponivel)>0).map(m=><option key={m.id} value={m.id}>{date(m.data)} · {m.descricao} · {money(m.valor_centavos)}</option>)}</select></label><button className="button button-secondary" disabled={busy}>Confirmar</button></form>}
        <button className="button button-secondary" onClick={onTransfer}>Nova transferência</button></section>;
}
function CardReview({cards,request,onChanged}:{cards:Card[];request:Request;onChanged:()=>Promise<void>}) {
    const [id,setId]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);const card=cards.find(c=>c.id===id);
    const fields=[['bruto_centavos','Bruto'],['liquido_centavos','Líquido'],['taxas_centavos','Total de taxas'],['mdr_centavos','MDR'],['antecipacao_centavos','Antecipação'],['outras_centavos','Outras taxas']] as const;
    return <details className="panel record-form"><summary>Revisar recebível e taxas não discriminadas</summary><p>Confira o original e justifique a revisão. A diferença positiva entre o total e os componentes permanece como taxa não discriminada. Registros já contabilizados não são alterados.</p><label className="form-field">Recebível<Combobox label="Recebível para revisão" value={id} onChange={setId} options={cards.map(c=>[c.id,`${c.adquirente} · ${c.estabelecimento} · ${date(c.data)} · ${money(c.bruto_centavos)}`])}/></label>
    {card&&<form key={id} onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);setBusy(true);setError('');const values=Object.fromEntries(fields.filter(([key])=>f.get(key)!=='').map(([key])=>[key,Math.round(Number(f.get(key))*100)]));void request(`/cartoes/${id}/revisar`,{...values,motivo:f.get('motivo'),...(f.get('prevista')?{prevista:f.get('prevista')}:{})}).then(onChanged).catch(e=>setError((e as Error).message)).finally(()=>setBusy(false));}}><div className="form-grid">{fields.map(([key,label])=><label className="form-field" key={key}>{label} (R$)<input name={key} type="number" step="0.01" min="0" defaultValue={card[key]===null?'':Number(card[key])/100}/></label>)}<label className="form-field">Data prevista conferida<input type="date" name="prevista" defaultValue={card.prevista?.slice(0,10)||''}/></label><label className="form-field full-field">Motivo da revisão<textarea name="motivo" required minLength={5}/></label></div>{error&&<p className="inline-error">{error}</p>}<button className="button button-secondary" disabled={busy}>Confirmar revisão auditada</button></form>}</details>;
}
