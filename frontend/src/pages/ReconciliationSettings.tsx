import { DateInput } from "../components/DateInput";
import { useState, type FormEvent } from 'react';
import { Combobox } from '../components/Combobox';
import { Icon, IconLabel } from '../components/Icon';
import { bankColumns, bankOption } from '../utils/combobox-options';
import { localDateInputValue } from '../utils/dates';
import { AcquirerTransitHelp, ReconciliationHelp } from './ReconciliationHelp';
import { bankLabel, type Config, type Dados, type Request } from './conciliacao-types';
export function ReconciliationSettings({dados,request,onChanged}:{dados:Dados;request:Request;onChanged:()=>Promise<void>}) {
    const [error,setError]=useState(''),[busy,setBusy]=useState(false),[config,setConfig]=useState(JSON.stringify(dados.config,null,2));
    const [acquirer,setAcquirer]=useState('');
    const [localBank, setLocalBank] = useState('');
    const [feePlan,setFeePlan]=useState(dados.config.plano_taxas_id ?? '');
    async function save(e:FormEvent<HTMLFormElement>,path:string,body:(f:FormData)=>object,method='POST') {
        e.preventDefault();const form=e.currentTarget;setBusy(true);setError('');
        try {
            const result = await request<Config>(path,body(new FormData(form)),method);
            if (path === '/config') {
                setConfig(JSON.stringify(result,null,2));
                setFeePlan(result.plano_taxas_id ?? '');
            }
            await onChanged();form.reset();
            if (path === '/locais') setLocalBank('');
        } catch(e){setError((e as Error).message);}finally{setBusy(false);}
    }
    const chosen=dados.adquirentes.find(a=>a.id===acquirer);
    const bandeirasRede = dados.config.bandeiras_rede;
    const siglas = (form: FormData, field: string) => String(form.get(field) ?? '')
        .split(',').map(value=>value.trim()).filter(Boolean);
    return <div className="record-form"><p>Cadastre a adquirente e os locais de recursos necessários. Abertura de saldo é opcional e precisa ser conferida; não será inferida do histórico.</p>
        {error&&<div className="inline-error" role="alert">{error}</div>}
        <form key={acquirer} onSubmit={e=>void save(e,acquirer?`/adquirentes/${acquirer}`:'/adquirentes',f=>({nome:f.get('nome'),bancos_destino:f.getAll('bancos'),estabelecimentos:String(f.get('estabelecimentos')||'').split(',').map(s=>s.trim()).filter(Boolean)}),acquirer?'PUT':'POST')}>
            <fieldset disabled={busy} className="recon-fieldset"><ReconciliationHelp title="Adquirentes e contas de destino">
                <p>Cadastre quem processa as vendas no cartão e marque as contas que recebem os repasses. A Central usa essas contas nas sugestões de vínculo.</p>
                <p>Em <strong>Estabelecimentos</strong>, separe por vírgula os códigos de lojas ou filiais do relatório.</p>
            </ReconciliationHelp><label className="form-field">Cadastro<select value={acquirer} onChange={e=>setAcquirer(e.target.value)}><option value="">Nova adquirente</option>{dados.adquirentes.map(a=><option key={a.id} value={a.id}>{a.nome}</option>)}</select></label>
            <div className="form-grid"><label className="form-field">Nome<input name="nome" required maxLength={100} defaultValue={chosen?.nome}/></label><label className="form-field">Estabelecimentos (separados por vírgula)<input name="estabelecimentos" defaultValue={chosen?.estabelecimentos.join(', ')}/></label></div>
            <p>Selecione todas as contas que podem receber depósitos desta adquirente.</p>{dados.bancos.map(b=><label className="recon-check" key={b.id}><input type="checkbox" name="bancos" value={b.id} defaultChecked={chosen?.bancos_destino.includes(b.id)}/>{bankLabel(b)}</label>)}
            <button className="button button-secondary"><Icon name="save" size={16}/> Salvar adquirente</button></fieldset>
        </form>
        <form onSubmit={e=>void save(e,'/locais',f=>({nome:f.get('nome'),tipo:f.get('tipo'),...(f.get('banco_id')?{banco_id:f.get('banco_id')}:{}),...(f.get('adquirente_id')?{adquirente_id:f.get('adquirente_id')}:{}),...(f.get('abertura')!==''?{abertura_centavos:Math.round(Number(f.get('abertura'))*100),abertura_data:f.get('abertura_data')}:{})}))}>
            <fieldset disabled={busy} className="recon-fieldset"><ReconciliationHelp title="Local de recursos"><AcquirerTransitHelp/></ReconciliationHelp><div className="form-grid"><label className="form-field">Nome<input name="nome" required/></label><label className="form-field">Tipo<select name="tipo"><option value="banco">Banco</option><option value="fisico">Caixa físico</option><option value="adquirente">Trânsito da adquirente</option></select></label>
            <label className="form-field"><IconLabel name="bank">Banco (somente local bancário)</IconLabel><Combobox name="banco_id" label="Banco (somente local bancário)"
                value={localBank} onChange={setLocalBank} disabled={busy} columns={bankColumns} options={dados.bancos.map(bankOption)}
                placeholder="Não se aplica" emptyLabel="Não se aplica" /></label>
            <label className="form-field"><IconLabel name="card">Adquirente (somente trânsito)</IconLabel><select name="adquirente_id"><option value="">Não se aplica</option>{dados.adquirentes.map(a=><option key={a.id} value={a.id}>{a.nome}</option>)}</select></label>
            <label className="form-field"><IconLabel name="wallet">Saldo de abertura conferido (R$)</IconLabel><input name="abertura" type="number" step="0.01"/></label><label className="form-field"><IconLabel name="calendar">Data da abertura</IconLabel><DateInput name="abertura_data"/></label></div><button className="button button-secondary"><Icon name="save" size={16}/> Criar local</button></fieldset>
        </form>
        <form onSubmit={e=>void save(e,'/config',()=>({...dados.config,plano_taxas_id:feePlan}),'PUT')}>
            <fieldset className="recon-fieldset" disabled={busy}>
                <ReconciliationHelp title="Contabilização automática de taxas">
                    <p>Escolha o plano de despesas. Ao conciliar todo o recebível, as taxas comprovadas no relatório entram como despesas quitadas pelo desconto no repasse.</p>
                </ReconciliationHelp>
                <label className="form-field"><IconLabel name="list">Plano de despesas das taxas</IconLabel>
                    <select required value={feePlan} onChange={e=>setFeePlan(e.target.value)}>
                        <option value="">Selecione um plano</option>
                        {dados.planos.filter(p=>p.tipo==='pagar'||p.tipo==='ambos').map(p=><option key={p.id} value={p.id}>{p.descricao}</option>)}
                    </select>
                </label>
                <button className="button button-secondary" disabled={!feePlan||feePlan===dados.config.plano_taxas_id}><Icon name="save" size={16}/> Salvar plano das taxas</button>
            </fieldset>
        </form>
        <details>
            <summary>Bandeiras da Rede no extrato</summary>
            <p>Informe as siglas que vêm logo depois de “RECEBIMENTO REDE”, separadas por vírgula. Em “RECEBIMENTO REDE MAST”, por exemplo, a Central procura apenas recebíveis Mastercard da Rede. Históricos genéricos como “RECEBIMENTOS REDECARD” continuam sem filtro de bandeira.</p>
            <form key={JSON.stringify(bandeirasRede)} onSubmit={e=>void save(e,'/config',f=>({
                ...dados.config, bandeiras_rede: {mastercard:siglas(f,'mastercard'),visa:siglas(f,'visa')},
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
        <details><summary>Regras avançadas, contratos e modelos</summary><p>Configuração por empresa. Contratos usam percentual MDR, vigência, bandeira, modalidade e faixa de parcelas. Sem contrato, a taxa não será declarada verificada.</p><form onSubmit={e=>void save(e,'/config',()=>JSON.parse(config),'PUT')}><textarea aria-label="Configuração avançada JSON" className="recon-json" value={config} onChange={e=>setConfig(e.target.value)}/><button className="button button-secondary" disabled={busy}><Icon name="save" size={16}/> Salvar regras</button></form></details>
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
