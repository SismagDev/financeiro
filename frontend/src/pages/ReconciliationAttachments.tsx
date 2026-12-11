import { useState, type FormEvent } from 'react';
import { Combobox } from '../components/Combobox';
import { Icon, IconLabel } from '../components/Icon';
import { bankColumns, bankOption } from '../utils/combobox-options';
import { ReconciliationHelp } from './ReconciliationHelp';
import { date, type Dados, type Attachment, type Mapping, type Preview, type Request } from './conciliacao-types';

const bankFields=[['data','Data'],['descricao','Histórico'],['valor','Valor'],['credito','Crédito'],['debito','Débito'],['identificador','Identificador'],['documento','Documento'],['saldo','Saldo']];
const cardFields=[['data','Data da venda'],['bruto','Bruto'],['atualizado','Bruto atualizado'],['liquido','Líquido'],['mdr','MDR em dinheiro'],['antecipacao','Antecipação em dinheiro'],['outras','Outras taxas'],['taxas','Total das taxas'],['identificador','ID da transação'],['nsu','NSU'],['autorizacao','Autorização'],['status','Status'],['bandeira','Bandeira'],['modalidade','Modalidade'],['parcelas','Parcelas'],['estabelecimento','Estabelecimento'],['prevista','Data prevista do repasse'],['lote','Lote']];
export function ReconciliationAttachments({dados,request,attachments,onChanged,onArchive,onDownload}:{dados:Dados;request:Request;attachments:Attachment[];onChanged:()=>Promise<void>;onArchive:(id:string)=>void;onDownload:(id:string)=>void}) {
    const [category,setCategory]=useState('banco'),[format,setFormat]=useState('ofx'),[bank,setBank]=useState(''),[acquirer,setAcquirer]=useState('');
    const [file,setFile]=useState<{nome:string;arquivo:string}|null>(null),[mapping,setMapping]=useState<Mapping>({decimal:',',data_formato:'br',colunas:{}});
    const [preview,setPreview]=useState<Preview|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[done,setDone]=useState(false);
    const [modelName,setModelName]=useState('');
    const [previewPage,setPreviewPage]=useState(1);
    const [resolutions,setResolutions]=useState<Record<string,string>>({}),[dirty,setDirty]=useState(false);
    const invalidate=()=>{setPreview(null);setDone(false);};
    async function process(confirm:boolean,event?:FormEvent) {
        event?.preventDefault();if(!file||busy)return;setBusy(true);setError('');
        try {
            const payload={...file,categoria:category,formato:format,...(category==='banco'?{banco_id:bank}:{adquirente_id:acquirer}),...(format==='csv'?{mapeamento:mapping}:{}),resolucoes:resolutions,confirmar:confirm,...(confirm?{previa_hash:preview?.previa_hash}:{})};
            const result=await request<Preview>('/importar',payload);setPreview(result);setDirty(false);setPreviewPage(1);
            if(confirm){setDone(true);await onChanged();}
        }catch(e){setError((e as Error).message);}finally{setBusy(false);}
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
                invalidate();setFile(null);setResolutions({});const f=e.target.files?.[0];if(!f)return;
                if(f.size>5*1024*1024){setError('O arquivo deve ter até 5 MB');return;}
                const reader=new FileReader();reader.onload=()=>setFile({nome:f.name,arquivo:String(reader.result).split(',')[1]});reader.onerror=()=>setError('Falha ao ler arquivo');reader.readAsDataURL(f);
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
    {preview&&<section className="recon-preview" aria-label="Prévia da importação"><h3>{done?'Importação concluída':'Prévia — nenhuma operação financeira será criada'}</h3><p>{preview.novos} novos · {preview.existentes} existentes · {preview.conflitos} conflitos{preview.arquivo_existente?' · Arquivo já importado':''}</p>
        {preview.alertas.map((s,i)=><p key={i}>{s}</p>)}<details><summary>Identificação e metadados</summary><pre>{JSON.stringify(preview.metadados,null,2)}</pre></details>
        <div className="table-wrap"><table className="data-table"><thead><tr><th>Linha</th><th>Situação</th><th>Registro original normalizado</th></tr></thead><tbody>{preview.registros.slice((previewPage-1)*100,previewPage*100).map(r=><tr key={r.linha}><td>{r.linha}</td><td>{r.status}{r.status==='ambiguo'&&<select aria-label={'Resolver identidade da linha '+r.linha} value={resolutions[r.linha]||''} onChange={e=>{setResolutions({...resolutions,[r.linha]:e.target.value});setDirty(true);}}><option value="">Revisar</option><option value="existente">É um registro já importado</option><option value="novo">É outro registro legítimo</option></select>}</td><td><details><summary>{String(r.registro.descricao||r.registro.estabelecimento||'Registro')} · {String(r.registro.data||'')}</summary><pre>{JSON.stringify(r.registro,null,2)}</pre></details></td></tr>)}</tbody></table></div>
        {preview.registros.length>100&&<div className="recon-actions"><button className="button button-secondary" disabled={previewPage===1} onClick={()=>setPreviewPage(previewPage-1)}>Linhas anteriores</button><span>Página {previewPage} de {Math.ceil(preview.registros.length/100)} · {preview.registros.length} registros</span><button className="button button-secondary" disabled={previewPage*100>=preview.registros.length} onClick={()=>setPreviewPage(previewPage+1)}>Próximas linhas</button></div>}
        {dirty&&<button className="button button-secondary" disabled={busy} onClick={()=>void process(false)}><Icon name="refresh" size={16}/> Atualizar prévia com decisões</button>}
        {!done&&<button className="button button-primary" disabled={busy||!!preview.conflitos||dirty} onClick={()=>void process(true)}>Confirmar importação</button>}
        {done&&<button className="button button-secondary" onClick={()=>{setFile(null);invalidate();}}>Importar outro arquivo</button>}
    </section>}
    <h3>Arquivos da empresa</h3><p>Arquivar preserva o conteúdo e todos os vínculos. O download exige acesso à empresa.</p>
    {attachments.map(a=><article className="recon-file" key={a.id}><b>{a.nome}</b><span>{a.categoria==='banco'?'Extrato bancário':'Adquirente'} · {a.banco||a.adquirente} {a.agencia?`· Ag. ${a.agencia} · Conta ${a.conta}`:''}</span><small>{date(a.created_at)} · {a.registros} registros · {a.novos} novos · {a.existentes} existentes · Enviado por {a.usuario_nome || 'usuário indisponível'}{a.arquivado_em?' · Arquivado':''}</small><details><summary>Período e alertas</summary><pre>{JSON.stringify(a.metadados,null,2)}</pre></details><div className="recon-actions"><button type="button" className="text-button icon-label" onClick={()=>onDownload(a.id)}><Icon name="download" size={16}/> Baixar original</button>{!a.arquivado_em&&<button type="button" className="text-button" onClick={()=>onArchive(a.id)}>Arquivar</button>}</div></article>)}
    {!attachments.length&&<p>Nenhum anexo importado nesta empresa.</p>}</div>;
}
