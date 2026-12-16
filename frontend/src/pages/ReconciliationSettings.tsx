import { DateInput } from "../components/DateInput";
import { useState, type FormEvent } from 'react';
import { Combobox } from '../components/Combobox';
import { Icon, IconLabel } from '../components/Icon';
import { bankColumns, bankOption } from '../utils/combobox-options';
import { localDateInputValue } from '../utils/dates';
import { ReconciliationHelp } from './ReconciliationHelp';
import { bankLabel, type Config, type Dados, type Request } from './conciliacao-types';

const localTypes = { banco:'Conta bancária', fisico:'Caixa físico', adquirente:'Trânsito da adquirente' };

function editableConfig(config: Config) {
    const editable = {...config};
    delete editable.data_inicio_conciliacao;
    return editable;
}

export function ReconciliationSettings({dados,request,onChanged}:{dados:Dados;request:Request;onChanged:()=>Promise<void>}) {
    const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[config,setConfig]=useState(JSON.stringify(editableConfig(dados.config),null,2));
    const [acquirer,setAcquirer]=useState(dados.adquirentes[0]?.id ?? '');
    const [localType,setLocalType]=useState<'banco'|'fisico'>('banco');
    const [localBank, setLocalBank] = useState('');
    const [opening,setOpening]=useState('');
    const [feePlan,setFeePlan]=useState(dados.config.plano_taxas_id ?? '');
    async function save(e:FormEvent<HTMLFormElement>,path:string,body:(f:FormData)=>object,method='POST') {
        e.preventDefault();const form=e.currentTarget;setBusy(true);setError('');setNotice('');
        try {
            if (path === '/config') {
                const result = await request<Config>(path,body(new FormData(form)),method);
                setConfig(JSON.stringify(editableConfig(result),null,2));
                setFeePlan(result.plano_taxas_id ?? '');
            } else {
                const result = await request<{id:string}>(path,body(new FormData(form)),method);
                await onChanged();
                if (path === '/adquirentes') setAcquirer(result.id);
            }
            if (path === '/config') await onChanged();
            if (path === '/locais') {form.reset();setLocalBank('');setOpening('');}
            setNotice(path==='/locais'?'Local criado.':path.startsWith('/adquirentes')?'Adquirente salva.':'Configurações salvas.');
        } catch(e){setError((e as Error).message);}finally{setBusy(false);}
    }
    const chosen=dados.adquirentes.find(a=>a.id===acquirer);
    const transit=dados.locais.find(local=>local.tipo==='adquirente'&&local.adquirente_id===chosen?.id);
    const transitOpening=transit?.abertura_centavos==null?null:Number(transit.abertura_centavos);
    const transitOpeningDate=transit?.abertura_data?.slice(0,10)??'';
    const bandeirasRede = dados.config.bandeiras_rede;
    const commaSeparated = (form: FormData, field: string) => String(form.get(field) ?? '')
        .split(',').map(value=>value.trim()).filter(Boolean);
    return <div className="record-form recon-settings">
        {error&&<div className="inline-error" role="alert">{error}</div>}
        {notice&&<div className="inline-success" role="status">{notice}</div>}
        <section className="panel recon-settings-section">
            <h3>Adquirentes e contas de destino</h3>
            <p>Cadastre as operadoras de cartão, como a Rede, e indique em quais contas bancárias elas depositam os repasses. A conciliação usa essas contas para sugerir vínculos.</p>
            <div className="recon-actions" aria-label="Adquirentes cadastradas" role="group">
                {dados.adquirentes.map(a=><button type="button" key={a.id} className={`button ${acquirer===a.id?'button-primary':'button-secondary'}`}
                    aria-pressed={acquirer===a.id} disabled={busy} onClick={()=>setAcquirer(a.id)}>{a.nome}</button>)}
                {!dados.adquirentes.length&&<span className="muted">Nenhuma adquirente cadastrada.</span>}
                <button type="button" className="button button-secondary" aria-pressed={!acquirer} disabled={busy} onClick={()=>setAcquirer('')}>Nova adquirente</button>
            </div>
            <form key={chosen?.id ?? 'novo'} onSubmit={e=>void save(e,acquirer?`/adquirentes/${acquirer}`:'/adquirentes',f=>{
                const amount=String(f.get('transito_abertura')??''),date=String(f.get('transito_abertura_data')??'');
                if(Boolean(amount)!==Boolean(date))throw new Error('Informe o valor e a data do saldo de abertura do trânsito.');
                const cents=amount?Math.round(Number(amount)*100):null;
                return {
                    nome:f.get('nome'),bancos_destino:f.getAll('bancos'),estabelecimentos:commaSeparated(f,'estabelecimentos'),
                    ...(cents!==transitOpening||date!==transitOpeningDate?{abertura:cents===null?null:{valor_centavos:cents,data:date}}:{}),
                };
            },acquirer?'PUT':'POST')}>
                <fieldset disabled={busy} className="recon-fieldset">
                    <legend>{chosen?`Editar ${chosen.nome}`:'Cadastrar adquirente'}</legend>
                    <div className="form-grid">
                        <label className="form-field">Nome<input name="nome" required minLength={2} maxLength={100} defaultValue={chosen?.nome}/></label>
                        <label className="form-field">Códigos de lojas ou filiais (separados por vírgula)<input name="estabelecimentos" defaultValue={chosen?.estabelecimentos.join(', ')}/></label>
                    </div>
                    <p>Contas bancárias que recebem repasses</p>
                    {dados.bancos.map(b=><label className="recon-check" key={b.id}><input type="checkbox" name="bancos" value={b.id} defaultChecked={chosen?.bancos_destino.includes(b.id)}/>{bankLabel(b)}</label>)}
                    <details className="recon-transit-opening">
                        <summary>Saldo de abertura do trânsito (opcional)</summary>
                        <p>O trânsito é criado automaticamente. Preencha o valor conferido que a adquirente ainda devia repassar no início do dia informado.</p>
                        <div className="form-grid">
                            <label className="form-field">Valor em trânsito (R$)<input name="transito_abertura" type="number" step="0.01" defaultValue={transitOpening===null?'':transitOpening/100}/></label>
                            <label className="form-field">Data do saldo em trânsito<DateInput name="transito_abertura_data" defaultValue={transitOpeningDate}/></label>
                        </div>
                    </details>
                    <button className="button button-secondary"><Icon name="save" size={16}/> Salvar adquirente</button>
                </fieldset>
            </form>
        </section>
        <form className="panel recon-settings-section" onSubmit={e=>void save(e,'/locais',f=>({
            nome:f.get('nome'),tipo:localType,
            ...(localType==='banco'?{banco_id:localBank}:{}),
            ...(opening!==''?{abertura_centavos:Math.round(Number(opening)*100)}:{}),
            ...(f.get('abertura_data')?{abertura_data:f.get('abertura_data')}:{}),
        }))}>
            <fieldset disabled={busy} className="recon-fieldset">
                <ReconciliationHelp as="h3" title="Locais de recursos">
                    <p>Use <strong>Recursos e transferências</strong> para identificar onde está um valor já recebido e registrar a movimentação entre locais. A Gestão de Caixa exibe as pontas dessas transferências.</p>
                    <p>O saldo de abertura é o valor que você conferiu no local na data informada. Preencha os dois campos juntos. Sem abertura, o saldo fica como não verificado.</p>
                </ReconciliationHelp>
                <p>Identifique onde o dinheiro está para acompanhar saldos e transferências entre contas, caixa físico e valores aguardando repasse.</p>
                {dados.locais.length>0&&<ul className="recon-location-list" aria-label="Locais cadastrados">
                    {dados.locais.map(local=><li key={local.id}><strong>{local.nome}</strong> · {localTypes[local.tipo as keyof typeof localTypes]}</li>)}
                </ul>}
                <div className="form-grid">
                    <label className="form-field">Tipo de local<select name="tipo" aria-label="Tipo de local" value={localType} onChange={e=>{setLocalType(e.target.value as 'banco'|'fisico');setLocalBank('');}}>
                        <option value="banco">{localTypes.banco}</option><option value="fisico">{localTypes.fisico}</option>
                    </select></label>
                    <label className="form-field">Nome do local<input name="nome" required minLength={2} maxLength={100}
                        placeholder={localType==='banco'?'Ex.: Itaú principal':'Ex.: Caixa da loja'}/></label>
                    {localType==='banco'&&<label className="form-field"><IconLabel name="bank">Conta bancária do local</IconLabel><Combobox label="Conta bancária do local"
                        value={localBank} onChange={setLocalBank} disabled={busy} columns={bankColumns} options={dados.bancos.map(bankOption)}
                        placeholder="Selecione a conta" required/></label>}
                </div>
                <p>{localType==='banco'?'Vincule o local à conta para identificar entradas e saídas bancárias nas transferências.':'Use para dinheiro em espécie. Para registrar um depósito a partir do caixa físico, informe a abertura conferida e mantenha saldo disponível.'}</p>
                <div className="form-grid">
                    <label className="form-field"><IconLabel name="wallet">Saldo de abertura conferido (R$)</IconLabel><input name="abertura" type="number" step="0.01" min={localType==='fisico'?0:undefined} value={opening} onChange={e=>setOpening(e.target.value)}/></label>
                    <label className="form-field"><IconLabel name="calendar">Data da abertura</IconLabel><DateInput name="abertura_data" required={opening!==''}/></label>
                </div>
                <button className="button button-secondary" disabled={localType==='banco'&&!localBank}><Icon name="save" size={16}/> Criar local</button>
            </fieldset>
        </form>
        <form className="panel recon-settings-section" onSubmit={e=>void save(e,'/config',()=>({...editableConfig(dados.config),plano_taxas_id:feePlan}),'PUT')}>
            <fieldset className="recon-fieldset" disabled={busy}>
                <h3>Contabilização automática de taxas</h3>
                <p>Escolha o plano de contas que receberá as taxas de cartão. Ao conciliar todo o recebível, a taxa comprovada no relatório é registrada como despesa já quitada pelo desconto no repasse.</p>
                <label className="form-field"><IconLabel name="list">Plano de despesas das taxas</IconLabel>
                    <select required value={feePlan} onChange={e=>setFeePlan(e.target.value)}>
                        <option value="">Selecione um plano</option>
                        {dados.planos.filter(p=>p.tipo==='pagar'||p.tipo==='ambos').map(p=><option key={p.id} value={p.id}>{p.descricao}</option>)}
                    </select>
                </label>
                <button className="button button-secondary" disabled={!feePlan||feePlan===dados.config.plano_taxas_id}><Icon name="save" size={16}/> Salvar plano das taxas</button>
            </fieldset>
        </form>
        <details className="panel recon-settings-section">
            <summary>Bandeiras da Rede no extrato</summary>
            <p>Informe as siglas que vêm logo depois de “RECEBIMENTO REDE”, separadas por vírgula. Em “RECEBIMENTO REDE MAST”, por exemplo, a Central procura apenas recebíveis Mastercard da Rede. Históricos genéricos como “RECEBIMENTOS REDECARD” continuam sem filtro de bandeira.</p>
            <form key={JSON.stringify(bandeirasRede)} onSubmit={e=>void save(e,'/config',f=>({
                ...editableConfig(dados.config), bandeiras_rede: {mastercard:commaSeparated(f,'mastercard'),visa:commaSeparated(f,'visa')},
            }),'PUT')}>
                <fieldset className="recon-fieldset" disabled={busy}>
                    <div className="form-grid">
                        <label className="form-field">Siglas de Mastercard<input name="mastercard" defaultValue={bandeirasRede?.mastercard.join(', ')} maxLength={440}/></label>
                        <label className="form-field">Siglas de Visa<input name="visa" defaultValue={bandeirasRede?.visa.join(', ')} maxLength={440}/></label>
                    </div>
                    <button className="button button-secondary"><Icon name="save" size={16}/> Salvar siglas</button>
                </fieldset>
            </form>
        </details>
        <details className="panel recon-settings-section"><summary>Regras avançadas, contratos e modelos</summary><p>Configuração por empresa. Contratos usam percentual MDR, vigência, bandeira, modalidade e faixa de parcelas. Sem contrato, a taxa não será declarada verificada.</p><form onSubmit={e=>void save(e,'/config',()=>JSON.parse(config),'PUT')}><textarea aria-label="Configuração avançada JSON" className="recon-json" value={config} onChange={e=>setConfig(e.target.value)}/><button className="button button-secondary" disabled={busy}><Icon name="save" size={16}/> Salvar regras</button></form></details>
    </div>;
}
export function ReconciliationTransfer({dados,request,onChanged,movements}:{dados:Dados;request:Request;onChanged:()=>Promise<void>;movements:string[]}) {
    const [origem,setOrigem]=useState(''),[destino,setDestino]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
    const [departureDate] = useState(localDateInputValue);
    return <form className="record-form" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);setBusy(true);setError('');void request('/transferencias',{origem_id:origem,destino_id:destino,valor_centavos:Math.round(Number(f.get('valor'))*100),saida:f.get('saida'),...(f.get('entrada')?{entrada:f.get('entrada')}:{}),historico:f.get('historico'),movimentos:movements}).then(onChanged).catch(e=>setError((e as Error).message)).finally(()=>setBusy(false));}}>
        <p>Transfere recursos sem gerar receita ou despesa. Os movimentos selecionados serão vinculados às pontas correspondentes. Sem data de entrada, o destino fica aguardando confirmação.</p>
        {error&&<div className="inline-error" role="alert">{error}</div>}<fieldset disabled={busy} className="recon-fieldset"><div className="form-grid">
            <label className="form-field"><IconLabel name="arrowUp">Origem</IconLabel><Combobox label="Origem da transferência" required value={origem} onChange={setOrigem} options={dados.locais.map(l=>[l.id,l.nome])}/></label><label className="form-field"><IconLabel name="arrowDown">Destino</IconLabel><Combobox label="Destino da transferência" required value={destino} onChange={setDestino} options={dados.locais.filter(l=>l.id!==origem).map(l=>[l.id,l.nome])}/></label>
            <label className="form-field"><IconLabel name="wallet">Valor (R$)</IconLabel><input required name="valor" type="number" min="0.01" step="0.01"/></label><label className="form-field"><IconLabel name="calendar">Saída</IconLabel><DateInput required name="saida" defaultValue={departureDate}/></label><label className="form-field"><IconLabel name="calendar">Entrada (opcional)</IconLabel><DateInput name="entrada"/></label><label className="form-field">Histórico<input name="historico" required minLength={3}/></label>
        </div><button className="button button-primary" disabled={!origem||!destino}>Confirmar transferência</button></fieldset>
    </form>;
}
