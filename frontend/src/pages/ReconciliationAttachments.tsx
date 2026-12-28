import { useRef, useState, type FormEvent } from 'react';
import { Combobox } from '../components/Combobox';
import { Icon, IconLabel } from '../components/Icon';
import { bankColumns, bankOption } from '../utils/combobox-options';
import { ImportReviewHelp, ReconciliationHelp } from './ReconciliationHelp';
import { date, money, type Dados, type Attachment, type Mapping, type Preview, type Request } from './conciliacao-types';

const bankFields=[['data','Data'],['descricao','Histórico'],['valor','Valor'],['credito','Crédito'],['debito','Débito'],['identificador','Identificador'],['documento','Documento'],['saldo','Saldo']];
const cardFields=[['data','Data da venda'],['bruto','Bruto'],['atualizado','Bruto atualizado'],['liquido','Líquido'],['mdr','MDR em dinheiro'],['antecipacao','Antecipação em dinheiro'],['outras','Outras taxas'],['taxas','Total das taxas'],['identificador','ID da transação'],['nsu','NSU'],['autorizacao','Autorização'],['status','Status'],['bandeira','Bandeira'],['modalidade','Modalidade'],['parcelas','Parcelas'],['prazo','Prazo de recebimento'],['estabelecimento','Estabelecimento'],['prevista','Data prevista do repasse'],['lote','Lote']];
const filters=['todos','novo','existente','ambiguo','conflito'] as const;
type Filter=typeof filters[number];
type Decision='novo'|'existente'|'lote';
const labels={todos:'Todos',novo:'Novos',existente:'Existentes',ambiguo:'Ambíguos',conflito:'Conflitos'};
const situations={novo:'Novo',existente:'Existente',conflito:'Conflito'};
const choice=(value?:Decision)=>value==='lote'?'existente':value??'';
const quantity=(n:number)=>n+(n===1?' registro':' registros');

function PreviewAmount({record}:{record:Record<string,unknown>}) {
    const cents=record.valor_centavos??record.liquido_centavos??record.bruto_centavos;
    if(typeof cents!=='number') return <span>Valor não informado</span>;
    const label=record.valor_centavos!=null?'':record.liquido_centavos!=null?'Líquido: ':'Bruto: ';
    return <strong className={cents>0?'recon-positive':cents<0?'recon-negative':undefined}>
        {label}{money(cents)}
    </strong>;
}


export function ReconciliationAttachments({dados,request,attachments,onChanged,onArchive,onDownload}:{dados:Dados;request:Request;attachments:Attachment[];onChanged:()=>Promise<void>;onArchive:(id:string)=>void;onDownload:(id:string)=>void}) {
    const [category,setCategory]=useState('banco'),[format,setFormat]=useState('ofx'),[bank,setBank]=useState(''),[acquirer,setAcquirer]=useState('');
    const [file,setFile]=useState<{nome:string;arquivo:string}|null>(null),[mapping,setMapping]=useState<Mapping>({decimal:',',data_formato:'br',colunas:{}});
    const [preview,setPreview]=useState<Preview|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[done,setDone]=useState(false);
    const [modelName,setModelName]=useState('');
    const [previewPage,setPreviewPage]=useState<number|null>(null);
    const [filter,setFilter]=useState<Filter>('todos');
    const [decisions,setDecisions]=useState<Record<number,Decision>>({});
    const [dirty,setDirty]=useState(false);
    const revision=useRef(0);
    const readerRef=useRef<FileReader|null>(null);
    const invalidate=()=>{
        revision.current++;
        setBusy(false);setPreview(null);setDone(false);setError('');setDirty(false);
        setDecisions({});setFilter('todos');setPreviewPage(null);
    };
    function changeDecisions(next:Record<number,Decision>) {
        setDecisions(next);setDirty(true);
    }
    function decide(line:number,value:string) {
        const next={...decisions};
        if(value==='novo'||value==='existente') next[line]=value;
        else delete next[line];
        changeDecisions(next);
    }
    const rows=preview?.registros??[];
    const counts={todos:rows.length,novo:0,existente:0,ambiguo:0,conflito:0};
    const filtered=rows.filter(row=>{
        const status=row.status==='ambiguo'?choice(decisions[row.linha])||'ambiguo':row.status;
        counts[status]++;
        return filter==='todos'||filter===status;
    });
    const hasBatch=Object.values(decisions).includes('lote');
    function markPending() {
        const next={...decisions};
        for(const row of rows) if(row.status==='ambiguo'&&!next[row.linha]) next[row.linha]='lote';
        changeDecisions(next);
    }
    function undoBatch() {
        const next={...decisions};
        for(const row of rows) if(next[row.linha]==='lote') delete next[row.linha];
        changeDecisions(next);
    }
    const total=filtered.length;
    const pages=Math.max(1,Math.ceil(total/100));
    const page=previewPage===null||total<=5?null:Math.min(previewPage,pages);
    const start=page===null?0:(page-1)*100;
    const visibleRows=filtered.slice(start,start+(page===null?5:100));
    const hidden=total-visibleRows.length;
    const previewToggle=total>5&&<button type="button" className="button button-secondary" aria-expanded={page!==null} disabled={busy} onClick={()=>setPreviewPage(page===null?1:null)}>{page===null?'Ver mais':'Ver menos'}</button>;
    async function process(confirm:boolean,event?:FormEvent) {
        event?.preventDefault();if(!file||busy||done)return;
        const current=++revision.current;
        setBusy(true);setError('');
        if(event||confirm){setPreviewPage(null);setFilter('todos');}
        try {
            const resolutions=Object.fromEntries(Object.entries(decisions).map(([line,value])=>[line,choice(value)]));
            const payload={...file,categoria:category,formato:format,...(category==='banco'?{banco_id:bank}:{adquirente_id:acquirer}),...(format==='csv'?{mapeamento:mapping}:{}),resolucoes:resolutions,confirmar:confirm,...(confirm?{previa_hash:preview?.previa_hash}:{})};
            const result=await request<Preview>('/importar',payload);
            if(current!==revision.current)return;
            // A API devolve a situação já resolvida. Mantenha editáveis apenas as linhas decididas nesta prévia.
            if(confirm||result.arquivo_existente) {
                setDecisions({});
                setPreview(result);
            } else {
                setPreview({...result,registros:result.registros.map(row=>
                    row.status===choice(decisions[row.linha])?{...row,status:'ambiguo'}:row
                )});
            }
            setDirty(false);
            if(confirm){setDone(true);await onChanged();}
        } catch(e) {
            if(current===revision.current){
                setError((e as Error).message);
                if(preview)setDirty(true);
            }
        } finally {if(current===revision.current)setBusy(false);}
    }

    return <div className="record-form">
        <ReconciliationHelp title="Importar extratos e relatórios">
            <p>Em <strong>Extratos bancários</strong>, selecione a conta do arquivo. Em <strong>Relatórios de adquirentes</strong>, selecione a adquirente.</p>
            <p>Escolha <strong>Rede</strong> para o modelo padrão ou <strong>CSV com mapeamento</strong> para indicar as colunas. Use <strong>Conferir prévia</strong> antes de importar.</p>
        </ReconciliationHelp>
        <form onSubmit={e=>void process(false,e)}>
        <fieldset disabled={busy||done} className="recon-fieldset"><div className="form-grid">
            <label className="form-field">Categoria<select value={category} onChange={e=>{setCategory(e.target.value);setFormat(e.target.value==='banco'?'ofx':'csv');invalidate();}}><option value="banco">Extratos bancários</option><option value="cartao">Relatórios de adquirentes</option></select></label>
            <label className="form-field">Formato<select value={format} onChange={e=>{setFormat(e.target.value);invalidate();}}>{category==='banco'?<option value="ofx">OFX (SGML ou XML)</option>:<option value="rede">Rede — layout de vendas descrito</option>}<option value="csv">CSV com mapeamento</option></select></label>
            {category==='banco'?<label className="form-field full-field"><IconLabel name="bank">Conta bancária</IconLabel><Combobox label="Conta do extrato" required value={bank} onChange={v=>{setBank(v);invalidate();}} columns={bankColumns} options={dados.bancos.filter(b=>b.agencia&&b.conta).map(bankOption)}/></label>:<label className="form-field full-field"><IconLabel name="card">Adquirente</IconLabel><Combobox label="Adquirente do relatório" required value={acquirer} onChange={v=>{setAcquirer(v);invalidate();}} options={dados.adquirentes.map(a=>[a.id,a.nome])}/></label>}
            <label className="form-field full-field"><IconLabel name="document">Arquivo (até 5 MB)</IconLabel><input type="file" accept={format==='ofx'?'.ofx':'.csv'} required onChange={e=>{
                readerRef.current?.abort();invalidate();setFile(null);const f=e.target.files?.[0];if(!f)return;
                if(f.size>5*1024*1024){setError('O arquivo deve ter até 5 MB');return;}
                const reader=new FileReader();readerRef.current=reader;reader.onload=()=>setFile({nome:f.name,arquivo:String(reader.result).split(',')[1]});reader.onerror=()=>setError('Falha ao ler arquivo');reader.readAsDataURL(f);
            }}/></label>
        </div>
        {format==='csv'&&<details open><summary>Mapear colunas do CSV</summary><p>Informe os nomes das colunas exatamente como no cabeçalho. Campos ausentes permanecem desconhecidos.</p>
            <div className="form-grid">
                <label className="form-field">Modelo salvo<select value="" onChange={e=>{if(e.target.value){setMapping(dados.config.mapeamentos[e.target.value]);invalidate();}}}><option value="">Selecionar modelo</option>{Object.keys(dados.config.mapeamentos).map(k=><option key={k}>{k}</option>)}</select></label>
                <label className="form-field">Delimitador<select value={mapping.delimitador||''} onChange={e=>{setMapping({...mapping,delimitador:e.target.value||undefined});invalidate();}}><option value="">Detectar</option><option value=";">Ponto e vírgula</option><option value=",">Vírgula</option><option value={'\t'}>Tabulação</option></select></label>
                <label className="form-field">Encoding<select value={mapping.encoding||'utf-8'} onChange={e=>{setMapping({...mapping,encoding:e.target.value});invalidate();}}><option>utf-8</option><option>windows-1252</option></select></label>
                <label className="form-field">Linha do cabeçalho<input type="number" min="1" max="101" value={(mapping.cabecalho||0)+1} onChange={e=>{setMapping({...mapping,cabecalho:Number(e.target.value)-1});invalidate();}}/></label>
                <label className="form-field">Decimal<select value={mapping.decimal||','} onChange={e=>{setMapping({...mapping,decimal:e.target.value});invalidate();}}><option value=",">Vírgula</option><option value=".">Ponto</option></select></label>
                <label className="form-field">Data<select value={mapping.data_formato||'br'} onChange={e=>{setMapping({...mapping,data_formato:e.target.value});invalidate();}}><option value="br">DD/MM/AAAA</option><option value="iso">AAAA-MM-DD</option></select></label>
                {(category==='banco'?bankFields:cardFields).map(([key,label])=><label className="form-field" key={key}>{label}<input value={mapping.colunas[key]||''} onChange={e=>{setMapping({...mapping,colunas:{...mapping.colunas,[key]:e.target.value}});invalidate();}}/></label>)}
                {category==='banco'&&<><label className="form-field">Agência identificada no arquivo<input required value={mapping.agencia||''} onChange={e=>{setMapping({...mapping,agencia:e.target.value});invalidate();}}/></label><label className="form-field">Conta identificada no arquivo<input required value={mapping.conta||''} onChange={e=>{setMapping({...mapping,conta:e.target.value});invalidate();}}/></label><label className="recon-check full-field"><input type="checkbox" required checked={!!mapping.identificacao_confirmada} onChange={e=>{setMapping({...mapping,identificacao_confirmada:e.target.checked});invalidate();}}/>Conferi que este CSV pertence à agência e conta informadas.</label></>}
            </div>
            <div className="recon-actions"><input aria-label="Nome do modelo" placeholder="Nome do modelo reutilizável" value={modelName} onChange={e=>setModelName(e.target.value)}/><button type="button" className="button button-secondary" disabled={!modelName} onClick={()=>{
                setBusy(true);void request('/config',{...dados.config,mapeamentos:{...dados.config.mapeamentos,[modelName]:mapping}},'PUT').then(onChanged).catch(e=>setError((e as Error).message)).finally(()=>setBusy(false));
            }}><Icon name="save" size={16}/> Salvar mapeamento</button></div>
        </details>}
        <button className="button button-secondary" disabled={!file||busy||(category==='banco'?!bank:!acquirer)}>{busy?'Processando…':'Conferir prévia'}</button></fieldset>
    </form>
    {error&&<div className="inline-error" role="alert">{error}</div>}
    {preview&&<section className="recon-preview" aria-label="Prévia da importação">
        <h3>{done?'Importação concluída':'Prévia — nenhuma operação financeira será criada'}</h3>
        {preview.arquivo_existente&&<strong>Arquivo já importado</strong>}
        {preview.alertas.length>5?<details><summary>Alertas da importação ({preview.alertas.length})</summary>
            {preview.alertas.map((s,i)=><p key={i}>{s}</p>)}</details>:preview.alertas.map((s,i)=><p key={i}>{s}</p>)}
        <details><summary>Identificação e metadados</summary><pre>{JSON.stringify(preview.metadados,null,2)}</pre></details>
        {!done&&<>
            <ReconciliationHelp title="Revisão de ambiguidades">
                <ImportReviewHelp category={category} format={format}/>
            </ReconciliationHelp>
            {(counts.ambiguo>0||hasBatch)&&<div className="recon-actions">
                {counts.ambiguo>0&&<button type="button" className="button button-secondary" disabled={busy} onClick={markPending}>
                    Marcar {counts.ambiguo} {counts.ambiguo===1?'ambíguo como existente':'ambíguos como existentes'}
                </button>}
                {hasBatch&&<button type="button" className="text-button" disabled={busy} onClick={undoBatch}>Desfazer marcação em lote</button>}
                <span>Vale para todas as páginas e filtros.</span>
            </div>}
        </>}
        <div className="recon-actions preview-filters" role="group" aria-label="Filtrar por situação">
            {filters.map(key=><button type="button" key={key} aria-pressed={filter===key} disabled={busy}
                onClick={()=>{setFilter(key);setPreviewPage(page===null?null:1);}}>
                {labels[key]} <strong>{counts[key]}</strong>
            </button>)}
        </div>
        {dirty&&<span>Contagens provisórias. Atualize a prévia para validar as decisões.</span>}
        <div className="recon-actions preview-range" role="status">
            <strong>{total===0?'Nenhum registro neste filtro.':<>Exibindo {page&&pages>1?(start+1)+' a '+(start+visibleRows.length):visibleRows.length} de {quantity(total)}
                {page===null&&hidden>0&&<> — {quantity(hidden)} {hidden===1?'oculto':'ocultos'}</>}</>}
                {filter!=='todos'&&<> · {quantity(rows.length)} no total</>}
            </strong>
            {page!==null&&previewToggle}
        </div>
        {total>0&&<div className="table-wrap"><table className="data-table">
            <thead><tr><th>Linha</th><th>Situação</th><th>Registro original normalizado</th></tr></thead>
            <tbody>{visibleRows.map(r=><tr key={r.linha}>
                <td>{r.linha}</td>
                <td>{r.status==='ambiguo'?<>
                    <span>{decisions[r.linha]?'Decisão '+(decisions[r.linha]==='lote'?'em lote':'individual'):'Ambíguo'}</span>
                    <select disabled={busy} aria-label={'Resolver identidade da linha '+r.linha} value={choice(decisions[r.linha])} onChange={e=>decide(r.linha,e.target.value)}>
                        <option value="">Revisar</option><option value="existente">É um registro já importado</option><option value="novo">É outro registro legítimo</option>
                    </select>
                </>:situations[r.status]}</td>
                <td>
                    <PreviewAmount record={r.registro}/>
                    <details><summary>{String(r.registro.descricao||r.registro.estabelecimento||'Registro')} · {String(r.registro.data||'')}</summary><pre>{JSON.stringify(r.registro,null,2)}</pre></details>
                </td>
            </tr>)}</tbody>
        </table></div>}
        {total>5&&<div className="recon-actions">
            {previewToggle}
            {page!==null&&pages>1&&<>
                <button className="button button-secondary" disabled={busy||page===1} onClick={()=>setPreviewPage(page-1)}>Linhas anteriores</button>
                <span>Página {page} de {pages}</span>
                <button className="button button-secondary" disabled={busy||page===pages} onClick={()=>setPreviewPage(page+1)}>Próximas linhas</button>
            </>}
        </div>}
        {done?<button className="button button-secondary" onClick={()=>{setFile(null);invalidate();}}>Importar outro arquivo</button>:
            <div className="preview-confirm">
                <div role="status">
                    {dirty&&<p>Atualize a prévia com as decisões antes de confirmar.</p>}
                    {counts.ambiguo>0&&<p>Revise os registros ambíguos pendentes ({counts.ambiguo}).</p>}
                    {counts.conflito>0&&<p>Corrija os conflitos no arquivo antes de importar ({counts.conflito}).</p>}
                    {!dirty&&!preview.conflitos&&<strong>
                        {preview.novos} {preview.novos===1?'lançamento será importado':'lançamentos serão importados'} e {preview.existentes} {preview.existentes===1?'será mantido como existente':'serão mantidos como existentes'}.
                    </strong>}
                </div>
                <div className="recon-actions">
                    {dirty&&<button className="button button-secondary" disabled={busy} onClick={()=>void process(false)}><Icon name="refresh" size={16}/> Atualizar prévia com decisões</button>}
                    <button className="button button-primary" disabled={busy||!!preview.conflitos||dirty} onClick={()=>void process(true)}>Confirmar importação</button>
                </div>
            </div>}
    </section>}

    <h3>Arquivos da empresa</h3><p>Arquivar preserva o conteúdo e todos os vínculos. O download exige acesso à empresa.</p>
    {attachments.map(a=><article className="recon-file" key={a.id}><b>{a.nome}</b><span>{a.categoria==='banco'?'Extrato bancário':'Adquirente'} · {a.banco||a.adquirente} {a.agencia?`· Ag. ${a.agencia} · Conta ${a.conta}`:''}</span><small>{date(a.created_at)} · {a.registros} registros · {a.novos} novos · {a.existentes} existentes · Enviado por {a.usuario_nome || 'usuário indisponível'}{a.arquivado_em?' · Arquivado':''}</small><details><summary>Período e alertas</summary><pre>{JSON.stringify(a.metadados,null,2)}</pre></details><div className="recon-actions"><button type="button" className="text-button icon-label" onClick={()=>onDownload(a.id)}><Icon name="download" size={16}/> Baixar original</button>{!a.arquivado_em&&<button type="button" className="text-button" onClick={()=>onArchive(a.id)}>Arquivar</button>}</div></article>)}
    {!attachments.length&&<p>Nenhum anexo importado nesta empresa.</p>}</div>;
}
