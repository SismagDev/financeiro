import { DateInput } from "../components/DateInput";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Company, ComboboxColumn } from '../types';
import { Combobox } from '../components/Combobox';
import { Icon, IconLabel } from '../components/Icon';
import { SearchInput } from '../components/SearchInput';
import { useMessageBox } from '../hooks/useMessageBox';
import { localDateInputValue } from '../utils/dates';
import { paymentColumns, paymentOption, optionWithColumns } from '../utils/combobox-options';
import { notifyExpiredSession } from '../utils/session';
import { ReconciliationAttachments } from './ReconciliationAttachments';
import { ReconciliationSettings, ReconciliationTransfer } from './ReconciliationSettings';
import { ReconciliationDemo } from './ReconciliationDemo';
import { AcquirerTransitHelp, ReconciliationHelp, ReconciliationScoreHelp } from './ReconciliationHelp';
import { bankLabel, date, money, type Attachment, type Card, type CardSuggestion, type Dados, type Financial, type History, type Listing, type Movement, type Request } from './conciliacao-types';
import './ReconciliationPage.css';
function ReconciliationDateFilter({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
    const [invalid, setInvalid] = useState(false);
    return <label>{label}<DateInput defaultValue={value} aria-invalid={invalid || undefined} onInput={event => {
        const input = event.currentTarget;
        const isInvalid = !input.validity.valid;
        setInvalid(isInvalid);
        if (!isInvalid) onChange(input.value);
    }}/>{invalid && <span className="filter-error" role="alert">Data inválida. Informe uma data válida.</span>}</label>;
}
type LinkBatch = {
    previa: string;
    lote: {movimento_id:string; descricao:string; data:string; banco_id?:string; valor_centavos?:number;
        sugestao:CardSuggestion | {descricao:string; tipo:string; data:string; disponivel:number; pontos:number}}[];
};
type ReviewItem={key:string;movement:Movement;financial?:Financial;manual?:boolean;card?:CardSuggestion;pontos:number;confianca:string;motivos:string[]};
function reviewItems(listing:Listing,mode:string):ReviewItem[] {
    const items = listing.movimentos.flatMap<ReviewItem>(m=>mode==='cartoes'
        ?(listing.sugestoes_cartoes?.[m.id]||[]).map(s=>({key:m.id+':'+s.id,movement:m,card:s,pontos:s.pontos,confianca:s.confianca,motivos:s.motivos}))
        :(listing.sugestoes[m.id]||[]).slice(0,3).map(s=>({key:m.id+':'+s.origem+':'+s.id,movement:m,manual:s.manual,financial:s.registro||listing.financeiros.find(f=>f.id===s.id&&f.origem===s.origem),pontos:s.pontos,confianca:s.confianca,motivos:s.motivos})));
    return mode==='cartoes'
        ? items.sort((a,b)=>Number(a.confianca==='Menor pontuação')-Number(b.confianca==='Menor pontuação')||Number(a.confianca==='Ambígua')-Number(b.confianca==='Ambígua')||b.pontos-a.pontos)
        : items;
}
function modalidadeRecebivel({modalidade,prazo}:{modalidade:string|null;prazo?:string}) {
    const tipo=modalidade?.trim() ?? '';
    if (/^d[eé]bito$/i.test(tipo)) return 'Débito';
    if (!/^cr[eé]dito$/i.test(tipo)) return modalidade;
    return /^31\s+dias?\b/i.test(prazo?.trim() ?? '') ? 'Crédito com juros' : 'Crédito sem juros';
}
function situacoesEspeciais(s:CardSuggestion) {
    const motivos=new Set(s.cartoes.map(c=>c.motivo).filter(m=>m && m!=='Recebimento normal'));
    if(s.busca_limitada) motivos.add('Busca limitada');
    const texto=[...motivos].join(' · ');
    return texto ? <small className="muted" style={{display:'block',marginTop:3}}>{texto}</small> : null;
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
const cardFilterFields = [['modalidade','Modalidade','Todas'],['bandeira','Bandeira','Todas'],['estabelecimento','Estabelecimento','Todos']] as const;
function FinancialPeriodFilter({period,custom,minimum,onChange}:{
    period:Listing['periodo_financeiro']; custom:{de:string;ate:string}|null;
    minimum?:string|null; onChange:(period:{de:string;ate:string}|null)=>void;
}) {
    const [error,setError]=useState('');
    const range = period && [period.de && `de ${date(period.de)}`,period.ate && `até ${date(period.ate)}`].filter(Boolean).join(' ');
    const outsideMinimum = period?.de && period.ate && period.de > period.ate;
    return <div className="recon-financial-period">
        <p><strong>Período {custom?'personalizado':'automático'}</strong>{outsideMinimum ? ' · A data inicial da conciliação é posterior ao fim deste período' :
            period ? ` · ${range || 'Todas as datas'}` : ' · Aguardando um extrato ou período informado'}</p>
        <p className="muted">Mais recentes primeiro</p>
        <details>
            <summary>Alterar período dos registros</summary>
            <form key={JSON.stringify([custom,period])} onChange={()=>setError('')} onSubmit={event=>{
                event.preventDefault();
                const form=new FormData(event.currentTarget);
                const de=String(form.get('financeiro_de')??''),ate=String(form.get('financeiro_ate')??'');
                if(de&&ate&&de>ate){setError('A data final deve ser igual ou posterior à data inicial.');return;}
                onChange({de,ate});
            }}>
                <p>O período automático vai do primeiro dia do mês anterior ao início do extrato até o primeiro dia do mês seguinte ao fim, inclusive.</p>
                <p>Para buscar em um período mais amplo, ajuste as datas ou deixe um dos campos em branco.</p>
                {minimum&&<p>Data inicial da conciliação nesta empresa <strong>{date(minimum)}</strong></p>}
                <div className="recon-filters">
                    <label>Registros de<DateInput name="financeiro_de" min={minimum??undefined} defaultValue={custom?.de||period?.de||''}/></label>
                    <label>Registros até<DateInput name="financeiro_ate" min={minimum??undefined} defaultValue={outsideMinimum?'':custom?.ate||period?.ate||''}/></label>
                </div>
                {error&&<p className="inline-error" role="alert">{error}</p>}
                <div className="recon-actions">
                    <button className="button button-secondary">Aplicar período</button>
                    {custom&&<button type="button" className="text-button" onClick={()=>onChange(null)}>Voltar ao período automático</button>}
                </div>
            </form>
        </details>
    </div>;
}
function Dialog({title,icon,onClose,children,className=''}:{title:string;icon?:string;onClose:()=>void;children:ReactNode;className?:string}) {
    const ref=useRef<HTMLDialogElement>(null);
    useEffect(()=>{const dialog=ref.current;dialog?.showModal();return()=>dialog?.close();},[]);
    return <dialog ref={ref} closedby="any" className={'modal-card recon-dialog '+className} aria-label={title} onCancel={e=>{e.preventDefault();onClose();}}><div className="modal-head"><h2><IconLabel name={icon} size={20}>{title}</IconLabel></h2><button type="button" className="icon-button" aria-label="Fechar" onClick={onClose}><Icon name="close"/></button></div>{children}</dialog>;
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
    const [cardFilters,setCardFilters]=useState({modalidade:'',bandeira:'',estabelecimento:''});
    const [financialPeriod,setFinancialPeriod]=useState<{de:string;ate:string}|null>(null);
    const [financialType,setFinancialType]=useState('');
    const [statementSearch,setStatementSearch]=useState('');
    const [financialSearch,setFinancialSearch]=useState('');
    const [cardStatementSearch,setCardStatementSearch]=useState('');
    const [receivablesSearch,setReceivablesSearch]=useState('');
    const [banks,setBanks]=useState<string[]|null>(()=>{try{return JSON.parse(sessionStorage.getItem('conc-bancos:'+company.id)||'null');}catch{return null;}});
    const [movements,setMovements]=useState<string[]>([]),[selected,setSelected]=useState<Record<string,number>>({});
    const statementList=useRef<HTMLElement>(null),receivablesList=useRef<HTMLElement>(null);
    const [listScroll,setListScroll]=useState<{target:'statement'|'receivables'}|null>(null);
    const [reviewMode,setReviewMode]=useState('rapido'),[fastSelected,setFastSelected]=useState<string[]>([]);
    const [review,setReview]=useState<{key:string;skipped:string[]}|null>(null);
    const [cardSummary,setCardSummary]=useState<Record<string,string|number>>({});
    const [batch,setBatch] = useState<LinkBatch|null>(null);
    const [minimum,setMinimum] = useState('90');
    const validMinimum = Number.isInteger(Number(minimum)) && Number(minimum) >= 80;
    const eligible = validMinimum ? batch?.lote.filter(item => item.sugestao.pontos >= Number(minimum)) ?? [] : [];
    const [cardSuggestion,setCardSuggestion]=useState<{movimento:Movement;sugestao:CardSuggestion}|null>(null);
    const [financialReview,setFinancialReview]=useState<{movimentoId:string;registro:Financial}|null>(null),[ignoreOpen,setIgnoreOpen]=useState<string|null>(null);
    const [quick,setQuick]=useState<Movement|null>(null),[pending,setPending]=useState<Financial|null>(null),[payment,setPayment]=useState(''),[plan,setPlan]=useState(''),[expanded,setExpanded]=useState(false);
    const abort=useRef<AbortController|null>(null),loadVersion=useRef(0),working=useRef(false);
    const {ask,messageBox}=useMessageBox();
    useEffect(()=>{const controller=new AbortController();abort.current=controller;return()=>controller.abort();},[]);
    const request:Request=useCallback(async<T,>(path:string,body?:object,method?:string):Promise<T>=>{
        const response=await fetch(API+'/conciliacao'+path,{method:method||(body?'POST':'GET'),credentials:'include',cache:'no-store',signal:abort.current?.signal,
            headers:{'x-empresa-id':company.id,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
        notifyExpiredSession(response);
        const value=await response.json().catch(()=>null);if(!response.ok)throw Object.assign(new Error(value?.message||'Não foi possível concluir a operação'),{status:response.status});return value;
    },[company.id]);
    const query=new URLSearchParams({...(de?{de}:{}),...(ate?{ate}:{}),pagina:String(page),modo:tab==='cartoes'?'cartoes':'banco',...(banks!==null?{bancos:banks.join(',')}:{})});
    if(tab==='cartoes'){
        for(const [field] of cardFilterFields)if(cardFilters[field])query.set(field,cardFilters[field]);
    }else{
        if(tab!=='banco')query.set('busca',search);
        query.set('status',status);
    }
    const baseQuery=query.toString();
    const listQuery=new URLSearchParams(query);
    if(tab==='cartoes')query.set('status','todos');
    const summaryQuery=query.toString();
    if(tab==='cartoes')query.set('status','pendentes');
    const activeStatementSearch=tab==='cartoes'?cardStatementSearch:statementSearch;
    const activeRecordSearch=tab==='cartoes'?receivablesSearch:financialSearch;
    if((tab==='banco'||tab==='cartoes')&&activeStatementSearch.trim())listQuery.set('busca_extrato',activeStatementSearch);
    if(tab==='cartoes'&&receivablesSearch.trim()){
        listQuery.set('busca_recebiveis',receivablesSearch);
        query.set('busca_recebiveis',receivablesSearch);
    }
    const cardsQuery=query.toString();
    if(tab==='banco'){
        if(financialType)listQuery.set('financeiro_tipo',financialType);
        if(financialSearch.trim())listQuery.set('busca_financeiro',financialSearch);
    }
    if(tab==='banco'&&financialPeriod){
        listQuery.set('financeiro_periodo','personalizado');
        if(financialPeriod.de)listQuery.set('financeiro_de',financialPeriod.de);
        if(financialPeriod.ate)listQuery.set('financeiro_ate',financialPeriod.ate);
    }
    const listingQuery=listQuery.toString();
    const listing=loadedQuery===listingQuery?loadedListing:null,cards=loadedQuery===listingQuery?loadedCards:[];
    const refresh=useCallback(async()=>{
        const version=++loadVersion.current;
        const [d,l,c,h,a,cs]=await Promise.all([request<Dados>('/dados'),request<Listing>('/?'+listingQuery),request<Card[]>('/cartoes?'+cardsQuery),request<History[]>('/historico?'+baseQuery),request<Attachment[]>('/anexos'),request<Record<string,string|number>>('/cartoes/resumo?'+summaryQuery)]);
        if(version!==loadVersion.current)return;
        setDados(d);setListing(l);setCards(c);setHistory(h);setAttachments(a);setCardSummary(cs);setLoadedQuery(listingQuery);setMovements([]);setSelected({});setCardSuggestion(null);setFinancialReview(null);setIgnoreOpen(null);setFastSelected([]);return l;
    },[request,baseQuery,cardsQuery,listingQuery,summaryQuery]);
    const filtrosDigitados=useRef({de,ate,search,activeStatementSearch,activeRecordSearch});
    useEffect(()=>{
        let active=true;
        const version=loadVersion;
        const anterior=filtrosDigitados.current;
        const digitando=anterior.de!==de||anterior.ate!==ate||anterior.search!==search||
            anterior.activeStatementSearch!==activeStatementSearch||anterior.activeRecordSearch!==activeRecordSearch;
        filtrosDigitados.current={de,ate,search,activeStatementSearch,activeRecordSearch};
        const carregar=()=>void refresh().catch(e=>{
            if(active&&(e as Error).name!=='AbortError')setError((e as Error).message);
        });
        const timer=digitando?window.setTimeout(carregar,350):undefined;
        if(!digitando)carregar();
        return()=>{active=false;window.clearTimeout(timer);version.current++;};
    },[refresh,company.data_inicio_conciliacao,de,ate,search,activeStatementSearch,activeRecordSearch]);
    useLayoutEffect(()=>{
        if(!listScroll)return;
        const target=listScroll.target==='receivables' && window.matchMedia('(max-width: 850px)').matches
            ?receivablesList.current:statementList.current;
        if(!target)return;
        const headerHeight=target.closest('.main-area')?.querySelector('.topbar')?.getBoundingClientRect().height ?? 0;
        window.scrollTo({top:window.scrollY+target.getBoundingClientRect().top-headerHeight,behavior:'instant'});
    },[listScroll]);
    async function run(fn:()=>Promise<void>) {if(working.current)return;working.current=true;setBusy(true);setError('');setNotice('');try{await fn();}catch(e){if((e as Error).name!=='AbortError')setError((e as Error).message);}finally{working.current=false;setBusy(false);}}
    const toggleBank=(id:string)=>{const current=banks??dados!.bancos.map(b=>b.id);const next=current.includes(id)?current.filter(x=>x!==id):[...current,id];setBanks(next);sessionStorage.setItem('conc-bancos:'+company.id,JSON.stringify(next));setPage(1);};
    const currentMovement=listing?.movimentos.find(m=>m.id===movements[0]);
    const statementMovements=listing?.movimentos ?? [];
    const orderedMovements=tab==='cartoes' && movements.length
        ?[...statementMovements].sort((a,b)=>Number(movements.includes(b.id))-Number(movements.includes(a.id)))
        :statementMovements;
    const selectedFirst=(a:string,b:string)=>Number(b in selected)-Number(a in selected);
    const reviewedFinancial=financialReview?.movimentoId===currentMovement?.id?financialReview?.registro:null;
    const rightFinancials=[...new Map([...(listing?.financeiros||[]),...(reviewedFinancial?[reviewedFinancial]:[])].map(f=>[f.origem+':'+f.id,f])).values()]
        .sort((a,b)=>Number(b===reviewedFinancial)-Number(a===reviewedFinancial)||selectedFirst(a.origem+':'+a.id,b.origem+':'+b.id));
    const suggestedCards=cardSuggestion?.movimento.id===currentMovement?.id?cardSuggestion?.sugestao.cartoes||[]:[];
    const rightCards:{id:string;data:string;card:Card|null;suggestion:CardSuggestion['cartoes'][number]|null}[]=[
        ...cards.map(card=>({id:card.id,data:card.data,card,suggestion:null})),
        ...suggestedCards.filter(c=>!cards.some(row=>row.id===c.id)).map(suggestion=>({id:suggestion.id,data:suggestion.data,card:null,suggestion})),
    ];
    rightCards.sort((a,b)=>selectedFirst('cartoes:'+a.id,'cartoes:'+b.id)||b.data.localeCompare(a.data)||a.id.localeCompare(b.id));
    function alocarCartao(id:string, saldo:number) {
        const chave='cartoes:'+id;
        return chave in selected && <label className="recon-partial">Alocar (R$)
            <input type="number" min="0.01" step="0.01" max={saldo/100} value={selected[chave]===0?'':selected[chave]/100}
                onChange={e=>setSelected({...selected,[chave]:Math.min(saldo,Math.max(0,Math.round(Number(e.target.value)*100)))})}/>
        </label>;
    }
    const total=Object.values(selected).reduce((a,b)=>a+b,0);
    const batchPairs=Object.entries(listing?.sugestoes||{}).flatMap(([movimento_id,s])=>s.length===1&&s[0].confianca==='Alta confiança'&&s[0].origem!=='lancamentos'&&listing?.financeiros.some(f=>f.id===s[0].id&&f.origem===s[0].origem)?[{movimento_id,s:s[0]}]:[]);
    const safePairs=batchPairs.filter(p=>batchPairs.filter(x=>x.s.id===p.s.id&&x.s.origem===p.s.origem).length===1);
    const bankText=(id:string|null)=>{const b=dados?.bancos.find(b=>b.id===id);return b?bankLabel(b):'Banco não definido';};
    const allReviews=listing?reviewItems(listing,tab):[];
    const reviewing=review?allReviews.find(item=>item.key===review.key):undefined;
    const reviewExpected=reviewing?expectedReview(reviewing):{};
    const reviewTotal=Object.values(reviewExpected).reduce((sum,value)=>sum+value,0);
    const reviewCanLink=!!reviewing&&canLinkReview(reviewing);
    const fastReviews=allReviews.filter(item=>!item.manual&&(!item.card||(!item.card.busca_limitada&&!item.card.manual&&item.confianca!=='Ambígua'&&item.confianca!=='Menor pontuação'))&&canLinkReview(item)&&Object.keys(expectedReview(item)).length===1);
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
        if(item.card){
            setListScroll({target:'receivables'});
            setCardSuggestion({movimento:item.movement,sugestao:item.card});
            setSelected(expectedReview(item));
        }
    }
    function openReview() {
        setError('');setFastSelected([]);setReviewMode('rapido');setReview(allReviews[0]?{key:allReviews[0].key,skipped:[]}:null);setModal('review');
    }
    const confirmarSugestao=tab==='cartoes'?{revisao_cartoes:Object.fromEntries(new URLSearchParams(listingQuery))}:{};
    async function linkInline(key:string) {
        const item=allReviews.find(item=>item.key===key);
        if(!item||!inlineReady(key))return;
        await request('/vinculos',{...confirmarSugestao,alocacoes:allocations(item.movement,expectedReview(item))});await refresh();setNotice('Vínculo confirmado.');
    }
    async function linkFast() {
        if(!fastMarked.length||fastMarked.length!==fastSelected.length)return;
        if(fastMarked.some((item,i)=>fastMarked.slice(i+1).some(other=>conflicts(item,other))))return;
        await request('/vinculos',{...confirmarSugestao,alocacoes:fastMarked.flatMap(item=>allocations(item.movement,expectedReview(item)))});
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
        await request('/vinculos',{...(cardSuggestion&&inlineReady(currentMovement.id+':'+cardSuggestion.sugestao.id)?confirmarSugestao:{}),alocacoes:allocations(currentMovement,selected)});await refresh();setNotice('Vínculo confirmado.');
    }
    async function linkReviewed() {
        if(!reviewing||!reviewCanLink)return;
        await request('/vinculos',{...confirmarSugestao,alocacoes:allocations(reviewing.movement,reviewExpected)});
        const nextListing=await refresh();
        if(nextListing)advanceReview(nextListing,true);
    }
    const batchUrl = '/?'+listingQuery+(tab==='cartoes'?'&previa_cartoes=1':'&previa_banco=1');
    const batchUnit = tab==='cartoes'?'crédito':'movimento';
    async function openBatch() {
        setBatch(await request<LinkBatch>(batchUrl));
        setMinimum('90');
        setModal('batch');
    }
    async function linkBatch() {
        if (!batch || !eligible.length) return;
        try {
            await request('/vinculos',{
                filtros:Object.fromEntries(new URLSearchParams(listingQuery)), minimo:Number(minimum), previa:batch.previa,
            });
        } catch (err) {
            if (tab!=='banco' || !(err instanceof Error) || !('status' in err) || err.status!==409) throw err;
            setBatch(await request<LinkBatch>(batchUrl));
            setError('Prévia atualizada. Confira os movimentos antes de confirmar novamente. '+err.message);
            return;
        }
        setModal('');
        setBatch(null);
        setNotice(eligible.length === 1 ? '1 '+batchUnit+' vinculado.' : eligible.length+' '+batchUnit+'s vinculados.');
        await refresh();
    }
    function quickOpen(m:Movement,f?:Financial){setQuick(m);setPending(f??null);setPayment('');setPlan('');setExpanded(false);setModal('quick');}
    function toggleMovement(id:string) {
        if(tab==='cartoes'&&!movements.includes(id))setListScroll({target:'statement'});
        setMovements(current=>current.includes(id)?current.filter(value=>value!==id):[...current,id]);
        setSelected({});
    }
    function toggleCard(id:string,available:number) {
        const key='cartoes:'+id;
        if(!(key in selected))setListScroll({target:'receivables'});
        setSelected(current=>{
            const next={...current};
            if(key in next)delete next[key];
            else next[key]=available;
            return next;
        });
    }
    const toggleFinancial=(f:Financial)=>{const key=f.origem+':'+f.id;setSelected(s=>{const next={...s};if(key in next)delete next[key];else next[key]=Number(f.disponivel);return next;});};
    const close=()=>{if(!busy){setModal('');setReview(null);setQuick(null);setCardSuggestion(null);}};
    const changed=async()=>{await refresh();};
    const filters=<div className="recon-filters panel" role="group" aria-label="Filtros da conciliação">
        <ReconciliationDateFilter label={tab==='banco'?'Extrato de':'De'} value={de} onChange={value=>{setDe(value);setPage(1);}}/>
        <ReconciliationDateFilter label={tab==='banco'?'Extrato até':'Até'} value={ate} onChange={value=>{setAte(value);setPage(1);}}/>
        {tab==='cartoes'?cardFilterFields.map(([field,label,all])=><label key={field}>{label}
            <select aria-label={label} value={cardFilters[field]} onChange={e=>{setCardFilters({...cardFilters,[field]:e.target.value});setPage(1);}}>
                <option value="">{all}</option>
                {[...new Set([...(field==='modalidade'?['crédito sem juros','crédito com juros','débito']:[]),
                    ...(loadedListing?.filtros_cartoes?.[field]??[]).filter(v=>field!=='modalidade'||!/^(cr[eé]dito(?: (?:com|sem) juros)?|d[eé]bito)$/i.test(v)),
                    cardFilters[field]].filter(Boolean))]
                    .map(value=><option key={value} value={value}>{field==='modalidade'?value.charAt(0).toLocaleUpperCase('pt-BR')+value.slice(1):value}</option>)}
            </select>
        </label>):<>
            {tab!=='banco'&&<label>Buscar descrição ou valor
                <SearchInput value={search} onChange={value=>{setSearch(value);setPage(1);}} placeholder="Ex.: 50,00"/>
            </label>}
            <label><span className="icon-label"><Icon name="filter" size={14}/> Situação</span>
                <select value={status} onChange={e=>{setStatus(e.target.value);setPage(1);}}><option value="pendentes">Pendentes</option><option value="conciliados">Conciliados</option><option value="todos">Todos</option></select>
            </label>
            {tab==='banco'&&<label>Tipo
                <select value={financialType} onChange={e=>{setFinancialType(e.target.value);setPage(1);}}>
                    <option value="">Todos</option>
                    <option value="receber">Entrada</option>
                    <option value="pagar">Saída</option>
                </select>
            </label>}
        </>}
    </div>;
    return <>
        <div className="recon-heading"><strong>{company.nome}</strong><span>Última operação: {dados?.ultima_operacao?new Date(dados.ultima_operacao).toLocaleString('pt-BR'):'Nenhuma'}</span><div className="recon-actions"><button className="button button-secondary" onClick={()=>setModal('demo')}>Demonstração</button><button className="button button-secondary" disabled={!dados} onClick={()=>setModal('config')}>Configurações</button><button className="button button-primary" disabled={!dados} onClick={()=>setModal('anexos')}>Gerenciar anexos</button><button className="button button-secondary" disabled={busy} onClick={()=>void run(async()=>{await refresh();})}><Icon name="refresh" size={17}/> Atualizar</button></div></div>
        {error&&<div className="inline-error" role="alert">{error}</div>}{notice&&<div className="inline-success" role="status">{notice}</div>}{busy&&<p role="status">Processando…</p>}
        {dados&&<>
        <div className="recon-banks" aria-label="Filtrar contas bancárias">{dados.bancos.map(b=><button key={b.id} aria-pressed={banks===null||banks.includes(b.id)} className={`recon-bank ${banks===null||banks.includes(b.id)?'selected':''}`} onClick={()=>toggleBank(b.id)}><Icon name="bank"/><span><b>{b.descricao}</b><small>Ag. {b.agencia||'—'} · Conta {b.conta||'—'}</small></span></button>)}</div>
        <div className="recon-actions"><button className="text-button" onClick={()=>{setBanks(null);sessionStorage.removeItem('conc-bancos:'+company.id);setPage(1);}}>Selecionar todos</button><button className="text-button" onClick={()=>{setBanks([]);sessionStorage.setItem('conc-bancos:'+company.id,'[]');setPage(1);}}>Desmarcar todos</button></div>
        {(tab==='historico'||tab==='recursos')&&filters}
        <div className="recon-tabs" role="tablist" aria-label="Conciliação">{[['banco','Conciliação bancária'],['cartoes','Conciliação de cartões'],['historico','Histórico de conciliações'],['recursos','Recursos e transferências']].map(([id,label])=><button key={id} role="tab" aria-selected={tab===id} onClick={()=>{setTab(id);setPage(1);setSelected({});setMovements([]);}}>{label}</button>)}</div>
        {loadedQuery!==listingQuery&&<p role="status">Carregando os dados deste filtro…</p>}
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
        <div className="recon-actions"><button type="button" className="button button-secondary" disabled={busy||!allReviews.length} onClick={openReview}>Revisar sugestões</button>
            <button type="button" className="button button-primary" disabled={busy} onClick={()=>void run(openBatch)}><Icon name="check" size={17}/> Vincular todos</button>
        </div>
        </>}
        {(tab==='banco'||tab==='cartoes')&&<>
        <div className="recon-allocation panel"><span>{currentMovement?`${currentMovement.descricao} · Disponível ${money(currentMovement.disponivel)}`:'Selecione um movimento do extrato.'}</span><strong>Selecionado: {money(total)}</strong><button className="button button-primary" disabled={busy||!currentMovement||!total||Object.values(selected).some(v=>v<=0)||total>Number(currentMovement.disponivel)||movements.length!==1} onClick={()=>void run(link)}>Vincular selecionados</button><button className="button button-secondary" disabled={!movements.length} onClick={()=>setModal('transfer')}>Transferência interna</button></div>
        {filters}
        </>}
        {(tab==='banco'||tab==='cartoes')&&<>
        <div className="recon-columns"><section className="panel" ref={statementList}>
            <div className="recon-list-heading">
            <ReconciliationHelp key={tab} as="h2" title="Movimentações do extrato" helpLabel="como são calculados os pontos?">
                <ReconciliationScoreHelp cards={tab==='cartoes'} toleranceDays={dados?.config.dias_tolerancia}/>
            </ReconciliationHelp>
            <SearchInput aria-label="Buscar no extrato" placeholder="Buscar no extrato" maxLength={200}
                value={activeStatementSearch} onChange={value=>{
                    if(tab==='cartoes')setCardStatementSearch(value);else setStatementSearch(value);
                    setPage(1);
                }}/>
            </div>
            {listing&&<>
            <p className="muted recon-order">{tab==='cartoes'&&movements.length>0?'Selecionados no topo para conferir o vínculo':'Movimentações mais recentes primeiro'}</p>{orderedMovements.map(m=><article key={m.id} className={`recon-row ${movements.includes(m.id)?'selected':''}`}>
            <label className="recon-check"><input type="checkbox" aria-label={'Selecionar movimento '+m.descricao} checked={movements.includes(m.id)} onChange={()=>toggleMovement(m.id)}/><span><b>{m.descricao}</b><small>{date(m.data)} · {bankText(m.banco_id)}</small></span><strong className={Number(m.valor_centavos)>0?'recon-positive':'recon-negative'}>{money(m.valor_centavos)}</strong></label>
            <div className="recon-row-foot"><span>{Number(m.disponivel)===0?'Conciliado':Number(m.disponivel)<Math.abs(Number(m.valor_centavos))?'Parcial':'Pendente'}{m.revisao?' · Revisar identidade':''} · Restante {money(m.disponivel)}</span><div className="recon-actions"><button type="button" className="text-button recon-ignore-button" aria-expanded={ignoreOpen===m.id} aria-controls={"ignorar-"+m.id} onClick={()=>setIgnoreOpen(ignoreOpen===m.id?null:m.id)}>{m.ignorado_motivo?'Reabrir':'Ignorar'}</button>{Number(m.disponivel)>0&&<button className="text-button" onClick={()=>quickOpen(m)}>Lançar</button>}</div></div>
            {tab==='banco'&&(listing.sugestoes[m.id]||[]).slice(0,3).map(s=><div className="recon-suggestion" key={s.origem+s.id}><span title={s.motivos.join(' · ')}>{s.confianca} · {s.pontos} pontos · {s.registro?.descricao||listing.financeiros.find(f=>f.id===s.id)?.descricao||'Correspondência sugerida'}</span><button className="text-button" disabled={busy} onClick={()=>{const key=m.id+':'+s.origem+':'+s.id;if(inlineReady(key))void run(()=>linkInline(key));else selectReview(key);}}>{inlineReady(m.id+':'+s.origem+':'+s.id)?'Vincular':'Revisar sugestão'}</button><button className="text-button" onClick={()=>void run(async()=>{await request('/sugestoes/rejeitar',{movimento_id:m.id,alvo_id:s.id,origem:s.origem});await refresh();})}>Rejeitar</button></div>)}
            {m.revisao&&<button className="text-button" onClick={()=>void run(async()=>{if(await ask({title:'Identidade revisada?',message:'Confirme que o movimento é legítimo e distinto dos demais registros. A revisão será auditada.',confirmLabel:'Confirmar revisão'})){await request(`/movimentos/${m.id}/revisar`,{motivo:'Identidade e arquivo original conferidos pelo usuário'});await refresh();}})}>Confirmar revisão de identidade</button>}
            {tab==='cartoes'&&(listing.sugestoes_cartoes?.[m.id]||[]).map(s=><div className="recon-suggestion" key={s.id}><span title={s.motivos.join(' · ')}><b>{s.confianca}</b> · {s.pontos} pontos · {s.cartoes[0].adquirente} · {s.cartoes.length} {s.cartoes.length===1?'recebível':'recebíveis'} · {money(s.valor_centavos)}
            {situacoesEspeciais(s)}</span><button className="text-button" disabled={busy} onClick={()=>{const key=m.id+':'+s.id;if(inlineReady(key))void run(()=>linkInline(key));else selectReview(key);}}>{inlineReady(m.id+':'+s.id)?'Vincular':'Revisar sugestão de cartões'}</button></div>)}
            <details className="recon-ignore-form" id={"ignorar-"+m.id} open={ignoreOpen===m.id}><summary hidden>Justificativa</summary>{m.ignorado_motivo&&<p>{m.ignorado_motivo}</p>}<form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void run(async()=>{await request(`/movimentos/${m.id}/${m.ignorado_motivo?'revisar':'ignorar'}`,{motivo:f.get('motivo')});await refresh();});}}><label className="form-field">Justificativa<input name="motivo" required minLength={5} maxLength={1000}/></label><button className="button button-secondary" disabled={busy}>{m.ignorado_motivo?'Reabrir movimento':'Confirmar ignorar'}</button></form></details>
        </article>)}{tab==='cartoes'&&listing.busca_limitada&&<p className="inline-error">Busca limitada. Confira as sugestões manualmente ou reduza o período.</p>}{!listing.movimentos.length&&<div className="recon-empty">{activeStatementSearch.trim()?'Nenhum movimento corresponde à busca e aos filtros.':'Nenhum movimento neste filtro. Importe um extrato em Gerenciar anexos.'}</div>}
            </>}</section>
        <section className="panel" ref={receivablesList}>
            <div className="recon-list-heading">
            <ReconciliationHelp key={tab} as="h2" title={tab==='banco'?'Registros do Financeiro':'Recebíveis das adquirentes'}>
                {tab==='banco'?<>
                    <p>A <strong>baixa</strong> registra um pagamento ou recebimento. Use <strong>Vincular</strong> para ligar uma baixa existente ao extrato. Para contas pendentes, <strong>Baixar e conciliar</strong> faz os dois passos juntos.</p>
                    <p>O período usa a data da baixa ou, para contas em aberto, o vencimento. Para localizar uma conta mais antiga em aberto, amplie o período dos registros.</p>
                </>:<>
                    <p>Recebível é o valor da venda que a adquirente deve repassar. Compare o líquido, já descontadas as taxas, com o depósito. Um depósito pode reunir várias vendas.</p>
                    <p>Ao vincular o depósito, o repasse é registrado do trânsito da adquirente para a conta bancária. O trânsito é criado automaticamente.</p>
                    <button type="button" className="button button-secondary" onClick={()=>setModal('config')}>Abrir configurações da conciliação</button>
                </>}
            </ReconciliationHelp>
            <SearchInput aria-label={tab==='banco'?'Buscar no Financeiro':'Buscar nos recebíveis'}
                placeholder={tab==='banco'?'Buscar no Financeiro':'Buscar nos recebíveis'} maxLength={200}
                value={activeRecordSearch} onChange={value=>{
                    if(tab==='cartoes')setReceivablesSearch(value);else setFinancialSearch(value);
                    setPage(1);
                }}/>
            </div>
            {listing&&<>
            {tab==='banco'&&<FinancialPeriodFilter period={listing.periodo_financeiro} custom={financialPeriod}
                minimum={dados.config.data_inicio_conciliacao} onChange={period=>{setFinancialPeriod(period);setPage(1);}}/>}
            {tab==='banco'&&(Object.keys(selected).length>0||reviewedFinancial)&&<p className="muted recon-order">Selecionados no topo para conferir o vínculo</p>}
        {tab==='banco'?rightFinancials.map(f=><article className={`recon-row ${selected[f.origem+':'+f.id]||f===reviewedFinancial?'selected':''}`} key={f.origem+f.id}>
            <label className="recon-check"><input type="checkbox" aria-label={'Selecionar registro '+f.descricao} disabled={f.origem==='lancamentos'||!Number(f.disponivel)} checked={f.origem+':'+f.id in selected} onChange={()=>toggleFinancial(f)}/><span><b>{f.descricao}</b><small>{f.tipo==='pagar'?'A pagar':'A receber'} · {f.origem==='lancamentos'?'Pendente':'Baixa '+date(f.data)} · Venc. {date(f.vencimento)}</small><small>{bankText(f.banco_id)} · {f.forma_pagamento||'Sem baixa'}</small></span><strong className={f.tipo==='pagar'?'recon-negative':'recon-positive'}>{money(f.disponivel)}</strong></label>
            {f.origem==='lancamentos'&&<button className="text-button" disabled={!currentMovement} onClick={()=>currentMovement&&quickOpen(currentMovement,f)}>Baixar e conciliar</button>}
            {f.origem+':'+f.id in selected&&<label className="recon-partial">Alocar (R$)<input type="number" min="0.01" step="0.01" max={Number(f.disponivel)/100} value={selected[f.origem+':'+f.id]/100} onChange={e=>setSelected({...selected,[f.origem+':'+f.id]:Math.round(Number(e.target.value)*100)})}/></label>}
        </article>):rightCards.map(({card:c,suggestion})=>c?<article className={`recon-row ${'cartoes:'+c.id in selected?'selected':''}`} key={c.id}><label className="recon-check"><input type="checkbox" aria-label={'Selecionar recebível '+c.estabelecimento} disabled={c.revisao||c.status!=='aprovada'||Number(c.alocado)>=Number(c.liquido_centavos)} checked={'cartoes:'+c.id in selected} onChange={()=>toggleCard(c.id,Number(c.liquido_centavos)-Number(c.alocado))}/><span><b>{c.adquirente} · {c.estabelecimento}</b><small>{date(c.data)} · {c.bandeira} · {modalidadeRecebivel(c)}</small><small>{['Atrasado','Aguardando depósito','Data não identificada'].includes(c.situacao)?'':c.situacao+' · '}{c.prevista?'Previsto':c.estimada?'Estimativa':'Previsão'} {date(c.prevista||c.estimada||null)}</small>
            <small>Prazo: {c.prazo||'Não identificado'}{c.parcelas?' · '+c.parcelas+'x':''}</small></span><strong>{money(c.liquido_centavos)}</strong></label>
            <p>Recebido: {money(c.alocado)} · Saldo: {money(Number(c.liquido_centavos)-Number(c.alocado))}</p>
            {alocarCartao(c.id,Number(c.liquido_centavos)-Number(c.alocado))}<p>Bruto {money(c.bruto_centavos)} · Taxas {money(c.taxas_centavos)} · Contabilizadas {money(c.taxas_contabilizadas)}</p><p>MDR: {money(c.mdr_centavos)} · Antecipação: {money(c.antecipacao_centavos)} · Contrato: {c.conferencia_contratual}</p>{c.alertas.map((a,i)=><p className={c.revisao?'recon-negative':'muted'} key={i}>{a}</p>)}</article>:suggestion?<article className={`recon-row ${'cartoes:'+suggestion.id in selected?'selected':''}`} key={suggestion.id}><label className="recon-check"><input type="checkbox" aria-label={'Selecionar recebível '+suggestion.estabelecimento} checked={'cartoes:'+suggestion.id in selected} onChange={()=>toggleCard(suggestion.id,suggestion.disponivel)}/><span><b>{suggestion.adquirente} · {suggestion.estabelecimento}</b><small>{date(suggestion.data)} · {suggestion.bandeira} · {modalidadeRecebivel(suggestion)}</small><small>{suggestion.motivo||"Recebível da sugestão"} · {suggestion.prazo||date(suggestion.prevista)}</small></span><strong>{money(suggestion.disponivel)}</strong></label>
            {alocarCartao(suggestion.id,suggestion.saldo??suggestion.disponivel)}</article>:null)}
        {!(tab==='banco'?rightFinancials:rightCards).length&&<p className="recon-empty">Nenhum registro neste período e filtro.</p>}
            </>}
        </section></div></>}
        {tab==='cartoes'&&<CardReview cards={cards} request={request} onChanged={async()=>{await refresh();}}/>}
        {tab==='historico'&&<section className="panel">{history.map(h=><article className="recon-row" key={h.id}><b>{h.descricao} · {money(h.valor_centavos)}</b><small>{new Date(h.created_at).toLocaleString('pt-BR')} · {h.desfeito_em?'Desfeito: '+h.motivo:'Ativo'}</small>{!h.desfeito_em&&<button className="text-button" onClick={()=>void run(async()=>{if(!await ask({title:'Desfazer vínculo?',message:'O movimento voltará às pendências. Contas e baixas serão preservadas. Se este vínculo criou um repasse, o movimento de trânsito desse repasse também será estornado.',confirmLabel:'Desfazer vínculo'}))return;await request(`/vinculos/${h.id}/desfazer`,{motivo:'Desvinculação solicitada pelo usuário na central'});await refresh();})}>Desfazer somente vínculo</button>}</article>)}{!history.length&&<p className="recon-empty">Nenhuma conciliação registrada.</p>}</section>}
        {tab==='recursos'&&<Resources request={request} dados={dados} movements={listing?.movimentos||[]} onTransfer={()=>setModal('transfer')} onSettings={()=>setModal('config')}/>}
        <div className="recon-pagination"><button className="button button-secondary" disabled={page<=1} onClick={()=>setPage(page-1)}>Anterior</button><span>Página {page} · Até 50 registros por lista</span><button className="button button-secondary" disabled={tab==='banco'?Math.max(listing?.movimentos.length||0,listing?.financeiros.length||0)<50:tab==='cartoes'?Math.max(listing?.movimentos.length||0,cards.length)<50:history.length<50} onClick={()=>setPage(page+1)}>Próxima</button></div>
        </>}
        {modal==='batch'&&batch&&<Dialog icon="check" title="Vincular todos" onClose={close} className="recon-review-dialog">
            <form onSubmit={e=>{e.preventDefault();void run(linkBatch);}}>
                <div className="recon-actions">
                    <label className="form-field">Mínimo de pontos para aprovar
                        <input type="number" min={80} required value={minimum} disabled={busy} onChange={e=>setMinimum(e.target.value)}/>
                    </label>
                    <strong aria-live="polite">{eligible.length===1?'1 '+batchUnit+' será vinculado':eligible.length+' '+batchUnit+'s serão vinculados'}</strong>
                </div>
                {validMinimum?<p>Pontuações a partir de {minimum} pontos, sem empate ou disputa entre {batchUnit}s.</p>
                    :<p className="inline-error">Informe um número inteiro a partir de 80.</p>}
                {eligible.length>0&&<div className="recon-batch-list">
                    {eligible.map(({movimento_id,descricao,data,banco_id,valor_centavos,sugestao})=>{
                        if (!('cartoes' in sugestao)) return <article key={movimento_id} className="recon-review-columns recon-row">
                            <section><strong>{descricao}</strong>
                                <div>{date(data)} · {bankText(banco_id ?? null)}</div>
                                <strong>{money(valor_centavos)}</strong>
                            </section>
                            <section><strong>{sugestao.descricao}</strong>
                                <div>{sugestao.tipo==='pagar'?'A pagar':'A receber'} · Baixa em {date(sugestao.data)}</div>
                                <strong>{money(sugestao.disponivel)} · {sugestao.pontos} pontos</strong>
                            </section>
                        </article>;
                        const cards = sugestao.cartoes;
                        const dates = cards.map(c=>c.data).sort();
                        const modes = [...new Set(cards.map(c=>c.modalidade || 'Modalidade não informada'))];
                        return <article key={movimento_id} className="recon-review-columns recon-row">
                            <section><strong>{descricao}</strong><div>{date(data)} · {sugestao.pontos} pontos</div></section>
                            <section><strong>{cards.length===1?'1 venda':cards.length+' vendas'} · {money(sugestao.valor_centavos)} no total</strong>
                                <div>{modes.join(', ')} · Estab. {cards[0].estabelecimento}</div>
                                <div>Data da venda {date(dates[0])}{dates[0]!==dates[dates.length-1]&&' a '+date(dates[dates.length-1])}</div>
                            </section>
                        </article>;
                    })}
                </div>}
                {error&&<p className="inline-error" role="alert">{error}</p>}
                <div className="recon-review-actions">
                    <button type="button" className="button button-secondary" disabled={busy} onClick={close}>Cancelar</button>
                    <button className="button button-primary" disabled={busy||!eligible.length}>{busy?'Vinculando…':'Confirmar vínculos'}</button>
                </div>
            </form>
        </Dialog>}
        {modal==='review'&&<Dialog icon="check" title="Revisar sugestões" onClose={close} className="recon-review-dialog">
            <fieldset className="recon-review-modes" disabled={busy}><legend>Modo de revisão</legend><label><input type="radio" name="review-mode" checked={reviewMode==='detalhado'} onChange={()=>{setReviewMode('detalhado');if(!reviewing)setReview(allReviews[0]?{key:allReviews[0].key,skipped:[]}:null);}}/>Detalhado por conta</label><label><input type="radio" name="review-mode" checked={reviewMode==='rapido'} onChange={()=>setReviewMode('rapido')}/>Rápido 1 para 1</label></fieldset>
            {reviewMode==='detalhado'?(reviewing?<>

            <p className="muted">{reviewing.confianca} · {reviewing.pontos} pontos</p>
            <div className="recon-review-columns">
                <section className="panel"><h3>Extrato bancário</h3><article className="recon-row"><strong>{reviewing.movement.descricao}</strong><p>{bankText(reviewing.movement.banco_id)}</p><p>{date(reviewing.movement.data)} · {Number(reviewing.movement.valor_centavos)>0?'Entrada':'Saída'}</p><strong className={Number(reviewing.movement.valor_centavos)>0?'recon-positive':'recon-negative'}>{money(reviewing.movement.valor_centavos)}</strong><p>Disponível para vincular: {money(reviewing.movement.disponivel)}</p></article></section>
                <section className="panel"><h3>{reviewing.card?'Recebíveis sugeridos':'Registro do Financeiro'}</h3>
                    {reviewing.card?reviewing.card.cartoes.map(c=><article className="recon-row" key={c.id}><strong>{c.adquirente} · {c.estabelecimento}</strong><p>Venda: {date(c.data)} · {c.prazo||date(c.prevista)}</p>
                    {c.motivo&&<p>{c.motivo} · Saldo {money(c.saldo??c.disponivel)}</p>}<p>{[c.bandeira,c.modalidade,c.lote&&'Lote '+c.lote].filter(Boolean).join(' · ')}</p><strong>{money(c.disponivel)}</strong></article>):reviewing.financial?<article className="recon-row"><strong>{reviewing.financial.descricao}</strong><p>{bankText(reviewing.financial.banco_id)}</p><p>{reviewing.financial.origem==='lancamentos'?'Conta pendente':'Baixa em '+date(reviewing.financial.data)} · Venc. {date(reviewing.financial.vencimento)}</p><p>{reviewing.financial.forma_pagamento||'Sem baixa'}</p><strong>{money(reviewing.financial.disponivel)}</strong></article>:<p>Registro indisponível. Atualize a lista para revisar.</p>}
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
        {modal==='demo'&&<Dialog title="Demonstração — dados simulados" onClose={close}><ReconciliationDemo/></Dialog>}
        {dados&&modal==='anexos'&&<Dialog icon="document" title={'Gerenciar anexos — '+company.nome} onClose={close}><ReconciliationAttachments dados={dados} request={request} attachments={attachments} onChanged={changed} onArchive={id=>void run(async()=>{if(!await ask({title:'Arquivar anexo?',message:'O arquivo ficará marcado como arquivado. Movimentos, contas, baixas e vínculos serão preservados.',confirmLabel:'Arquivar'}))return;await request(`/anexos/${id}/arquivar`,{motivo:'Arquivamento solicitado pelo usuário'});await refresh();})} onDownload={id=>void run(async()=>{const r=await fetch(API+'/conciliacao/anexos/'+id,{credentials:'include',headers:{'x-empresa-id':company.id}});if(!r.ok)throw new Error('Não foi possível baixar o arquivo');const blob=await r.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=attachments.find(x=>x.id===id)?.nome||'anexo';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);})}/></Dialog>}
        {dados&&modal==='config'&&<Dialog icon="check" title={'Configurações — '+company.nome} onClose={close}><ReconciliationSettings dados={dados} request={request} onChanged={changed}/></Dialog>}
        {dados&&modal==='transfer'&&<Dialog icon="arrows" title="Transferência interna" onClose={close}><ReconciliationTransfer dados={dados} request={request} movements={movements} onChanged={async()=>{await refresh();setModal('');}}/></Dialog>}
        {dados&&modal==='quick'&&quick&&<Dialog icon={pending?'document':'arrows'} title={pending?'Baixar conta existente e conciliar':'Lançamento a partir do extrato'} onClose={close}><form className="record-form" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void run(async()=>{
            await request('/lancar',{movimento_id:quick.id,...(pending?{lancamento_id:pending.id}:{}),descricao:f.get('descricao'),vencimento:f.get('vencimento'),forma_pagamento_id:payment,...(plan?{plano_conta_id:plan}:{}),valor_centavos:Math.round(Number(f.get('valor'))*100),...(f.get('num_doc')?{num_doc:f.get('num_doc')}:{}),...(f.get('observacoes')?{observacoes:f.get('observacoes')}:{})});await refresh();setModal('');setQuick(null);setNotice('Conta, baixa e conciliação confirmadas.');
        });}}><p>{bankText(quick.banco_id)} · Baixa em {date(quick.data)} · {Number(quick.valor_centavos)>0?'A receber':'A pagar'}</p><fieldset disabled={busy} className="recon-fieldset"><div className="form-grid"><label className="form-field full-field"><IconLabel name="document">Descrição</IconLabel><input name="descricao" required defaultValue={pending?.descricao||quick.descricao}/></label><label className="form-field"><IconLabel name="wallet">Valor a baixar (R$)</IconLabel><input name="valor" required type="number" min="0.01" max={Math.min(Number(quick.disponivel),pending?Number(pending.disponivel):Infinity)/100} step="0.01" defaultValue={Math.min(Number(quick.disponivel),pending?Number(pending.disponivel):Infinity)/100}/></label><label className="form-field"><IconLabel name="calendar">Vencimento</IconLabel><DateInput name="vencimento" required defaultValue={pending?.vencimento.slice(0,10)||localDateInputValue()}/></label><label className="form-field"><IconLabel name="card">Forma de pagamento</IconLabel><Combobox required label="Forma da baixa" value={payment} onChange={setPayment} columns={paymentColumns} options={dados.formas.filter(f=>f.banco_id===quick.banco_id).map(f=>paymentOption(f, dados.bancos.find(b=>b.id===quick.banco_id)?.descricao))}/></label><label className="form-field"><IconLabel name="list">Plano de contas</IconLabel><Combobox label="Plano do lançamento" value={plan} onChange={setPlan} options={dados.planos.filter(p=>p.tipo==='ambos'||p.tipo===(Number(quick.valor_centavos)>0?'receber':'pagar')).map(p=>[p.id,p.descricao])}/></label>{expanded&&<><label className="form-field">Número do documento<input name="num_doc" maxLength={100}/></label><label className="form-field full-field">Observações<textarea name="observacoes"/></label></>}</div><button type="button" className="text-button" onClick={()=>setExpanded(!expanded)}>{expanded?'Recolher':'Expandir lançamento'}</button><p>A competência será derivada do vencimento. A baixa usa a data efetiva do extrato.</p><button className="button button-primary" disabled={!payment}>{pending?'Confirmar baixa e vínculo':'Criar conta, baixa e vínculo'}</button></fieldset></form></Dialog>}
        {messageBox}
    </>;
}
const movementColumns: ComboboxColumn[] = [{ label: "Data", weight: 1 }, { label: "Descrição", weight: 2 }, { label: "Valor", weight: 1.15 }];
const cardColumns: ComboboxColumn[] = [{ label: "Adquirente", weight: 1.1 }, { label: "Estabelecimento", weight: 1.8 }, { label: "Data", weight: 1 }, { label: "Valor bruto", weight: 1.15 }];

function Resources({request,onTransfer,onSettings,dados,movements}:{request:Request;onTransfer:()=>void;onSettings:()=>void;dados:Dados;movements:Movement[]}) {
    const [rows,setRows]=useState<{id:string;nome:string;tipo:string;saldo_centavos:string|null;movimento_centavos:string;abertura_centavos:string|null}[]>([]),[error,setError]=useState('');
    const [sources,setSources]=useState<{id:string;data:string;valor:string;descricao:string}[]>([]),[transfers,setTransfers]=useState<{id:string;origem:string;destino:string;valor_centavos:string;saida:string;entrada:string|null;estornada_em:string|null}[]>([]);
    const [source,setSource]=useState(''),[local,setLocal]=useState(''),[filter,setFilter]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
    const [transfer,setTransfer]=useState('');
    const [transferMovement, setTransferMovement] = useState('');
    const availableMovements = movements.filter(movement => Number(movement.disponivel) > 0);
    useEffect(()=>{let active=true;void request<typeof rows>('/recursos').then(r=>{if(active)setRows(r);}).catch(e=>{if(active)setError((e as Error).message);});return()=>{active=false;};},[request]);
    useEffect(() => {
        let active = true;
        void request<typeof transfers>('/transferencias').then(result => {
            if (active) setTransfers(result);
        }).catch(e => { if (active) setError((e as Error).message); });
        return () => { active = false; };
    }, [request]);
    useEffect(() => {
        let active = true;
        const timer = window.setTimeout(() => {
            void request<typeof sources>('/origens?busca=' + encodeURIComponent(filter)).then(result => {
                if (active) setSources(result);
            }).catch(e => { if (active) setError((e as Error).message); });
        }, filter ? 200 : 0);
        return () => { active = false; window.clearTimeout(timer); };
    }, [request, filter]);
    async function perform(action: () => Promise<unknown>) {
        if (busy) return;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            await action();
            setNotice('Operação registrada.');
            const [resources, updated] = await Promise.all([request<typeof rows>('/recursos'), request<typeof transfers>('/transferencias')]);
            setRows(resources);
            setTransfers(updated);
        } catch (e) {
            setError((e as Error).message);
        } finally { setBusy(false); }
    }
    return <section className="panel record-form"><ReconciliationHelp as="h2" title="Recursos controlados">
            <AcquirerTransitHelp/>
            <p>Use <strong>Identificar recursos já recebidos no Caixa Diário / Contas</strong> para associar uma baixa ao caixa físico ou ao trânsito.</p>
            <button type="button" className="button button-secondary" onClick={onSettings}>Abrir configurações da conciliação</button>
        </ReconciliationHelp><p>Saldos dependem de abertura conferida e da classificação explícita das baixas do Caixa Diário. Ausência de abertura significa saldo real não verificado.</p>{error&&<p className="inline-error">{error}</p>}{notice&&<p className="inline-success">{notice}</p>}{rows.map(r=><article className="recon-row" key={r.id}><b>{r.nome} · {r.tipo}</b><p>Saldo controlado: {r.saldo_centavos===null?'Não verificado':money(r.saldo_centavos)} · Movimento desde a abertura: {money(r.movimento_centavos)}</p></article>)}
        <details><summary>Identificar recursos já recebidos no Caixa Diário / Contas</summary><p>Associe uma baixa existente ao caixa físico ou ao trânsito da adquirente. Isso não cria receita nem altera o valor ou a data da baixa. A Gestão de Caixa passa a identificar esse recurso no local escolhido.</p>
        <form onSubmit={e=>{e.preventDefault();void perform(async()=>{await request('/origens',{recebimento_id:source,local_id:local});setSources(s=>s.filter(r=>r.id!==source));setSource('');});}}><div className="form-grid"><label className="form-field">Buscar descrição<SearchInput value={filter} onChange={value=>{setFilter(value);setSource('');setSources([]);}}/></label><label className="form-field full-field">Recebimento existente (100 mais recentes da busca)<Combobox label="Recebimento de origem" required value={source} onChange={setSource} columns={movementColumns} options={sources.map(s=>optionWithColumns(s.id,[date(s.data),s.descricao,money(Number(s.valor)*100)]))}/></label><label className="form-field">Local correto<Combobox label="Local do recurso" required value={local} onChange={setLocal} options={dados.locais.filter(l=>l.tipo!=='banco').map(l=>[l.id,l.nome])}/></label></div><button className="button button-secondary" disabled={busy||!source||!local}>Confirmar classificação</button></form></details>
        <ReconciliationHelp title="Transferências e repasses">
            <p>Em <strong>Nova transferência</strong>, informe a data em que o dinheiro saiu e confirme a entrada quando ele chegar ao destino.</p>
            <p>Ao vincular um recebível de cartão ao depósito, a Central registra o repasse para o banco.</p>
        </ReconciliationHelp>{transfers.map(t=><article className="recon-row" key={t.id}><b>{t.origem} → {t.destino} · {money(t.valor_centavos)}</b><small>Saída {date(t.saida)} · Entrada {date(t.entrada)}{t.estornada_em?' · Repasse desfeito':''}</small>{!t.estornada_em&&<button className="text-button" onClick={()=>{if(transfer!==t.id)setTransferMovement('');setTransfer(t.id);}}>Conferir ponta / confirmar entrada</button>}</article>)}
        {transfer&&<form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void perform(async()=>{
            if(f.get('data'))await request(`/transferencias/${transfer}/entrada`,{data:f.get('data')});
            if(f.get('movimento'))await request('/vinculos',{alocacoes:[{movimento_id:f.get('movimento'),transferencia_id:transfer,valor_centavos:Number(transfers.find(t=>t.id===transfer)?.valor_centavos)}]});setTransfer('');
        });}}><p>Transferência selecionada: {transfers.find(t=>t.id===transfer)?.origem} → {transfers.find(t=>t.id===transfer)?.destino}</p><label className="form-field">Data efetiva da entrada (se pendente)<DateInput name="data" disabled={!!transfers.find(t=>t.id===transfer)?.entrada}/></label><label className="form-field">Movimento para vincular (período e bancos filtrados)<Combobox name="movimento" label="Movimento para vincular (período e bancos filtrados)" placeholder="Não vincular agora" emptyLabel="Não vincular agora"
            value={availableMovements.some(m=>m.id===transferMovement)?transferMovement:''} onChange={setTransferMovement} columns={movementColumns}
            options={availableMovements.map(m=>optionWithColumns(m.id,[date(m.data),m.descricao,money(m.valor_centavos)]))}/></label><button className="button button-secondary" disabled={busy}>Confirmar</button></form>}
        <button className="button button-secondary" onClick={onTransfer}><Icon name="plus" size={16}/> Nova transferência</button></section>;
}
function CardReview({cards,request,onChanged}:{cards:Card[];request:Request;onChanged:()=>Promise<void>}) {
    const [id,setId]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);const card=cards.find(c=>c.id===id);
    const fields=[['bruto_centavos','Bruto'],['liquido_centavos','Líquido'],['taxas_centavos','Total de taxas'],['mdr_centavos','MDR'],['antecipacao_centavos','Antecipação'],['outras_centavos','Outras taxas']] as const;
    return <details className="panel record-form"><summary>Revisar recebível e taxas não discriminadas</summary><p>Confira o original e justifique a revisão. A diferença positiva entre o total e os componentes permanece como taxa não discriminada. Registros já contabilizados não são alterados.</p><label className="form-field">Recebível<Combobox label="Recebível para revisão" value={id} onChange={setId} columns={cardColumns} options={cards.map(c=>optionWithColumns(c.id,[c.adquirente,c.estabelecimento,date(c.data),money(c.bruto_centavos)]))}/></label>
    {card&&<form key={id} onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);setBusy(true);setError('');const values=Object.fromEntries(fields.filter(([key])=>f.get(key)!=='').map(([key])=>[key,Math.round(Number(f.get(key))*100)]));void request(`/cartoes/${id}/revisar`,{...values,motivo:f.get('motivo'),...(f.get('prevista')?{prevista:f.get('prevista')}:{})}).then(onChanged).catch(e=>setError((e as Error).message)).finally(()=>setBusy(false));}}><div className="form-grid">{fields.map(([key,label])=><label className="form-field" key={key}>{label} (R$)<input name={key} type="number" step="0.01" min="0" defaultValue={card[key]===null?'':Number(card[key])/100}/></label>)}<label className="form-field">Data prevista conferida<DateInput name="prevista" defaultValue={card.prevista?.slice(0,10)||''}/></label><label className="form-field full-field">Motivo da revisão<textarea name="motivo" required minLength={5}/></label></div>{error&&<p className="inline-error">{error}</p>}<button className="button button-secondary" disabled={busy}>Confirmar revisão auditada</button></form>}</details>;
}
