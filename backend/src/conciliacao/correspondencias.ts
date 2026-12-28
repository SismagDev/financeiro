import { analisarConjunto, limitar } from './analise-conjunta';
import { normalizar, prazoNormalizado } from './importadores';
import { bandeirasRedePadrao, type BandeirasRede } from './conciliacao.schemas';
export type Candidato = { id: string; origem: string; banco_id: string | null; valor_centavos: number; data: string; descricao: string; tipo: string };
export function ordenarMovimentos<T extends { id: string; data: string | Date }>(movimentos: T[], sugestoes: Record<string, readonly {pontos?:number; confianca?:string}[]>, priorizarNaoAmbiguas = false) {
    const prioridades = new Map(Object.entries(sugestoes).map(([id,items]) => {
        const preferidas = priorizarNaoAmbiguas ? items.filter(s => s.confianca !== 'Ambígua') : items;
        const grupo = preferidas.length ? 2 : items.length ? 1 : 0;
        const pontos = (preferidas.length ? preferidas : items).reduce((maior,s) => Math.max(maior,s.pontos ?? 0),0);
        return [id,{grupo,pontos}];
    }));
    return [...movimentos].sort((a,b) => (prioridades.get(b.id)?.grupo??0)-(prioridades.get(a.id)?.grupo??0)
        || (prioridades.get(b.id)?.pontos??0)-(prioridades.get(a.id)?.pontos??0)
        || new Date(a.data).getTime()-new Date(b.data).getTime() || a.id.localeCompare(b.id));
}
export function sugerir(m: { banco_id: string; valor_centavos: number; data: string; descricao: string }, candidatos: Candidato[], dias: number) {
    const terms = new Set(normalizar(m.descricao).split(' ').filter(s => s.length > 2));
    const matches = candidatos.flatMap(c => {
        const gap = Math.abs(Date.parse(m.data.slice(0,10)) - Date.parse(c.data.slice(0,10))) / 86400000;
        if (c.banco_id !== m.banco_id || c.tipo !== (m.valor_centavos > 0 ? 'receber' : 'pagar') || c.valor_centavos !== Math.abs(m.valor_centavos) || gap > dias) return [];
        const overlap = normalizar(c.descricao).split(' ').some(s => terms.has(s));
        return [{ id: c.id, origem: c.origem, pontos: 60 + (gap === 0 ? 25 : 10) + (overlap ? 15 : 0), motivos: ['Mesma conta, sentido e valor', gap === 0 ? 'Mesma data' : `${gap} dia(s) de diferença`, ...(overlap ? ['Descrição semelhante'] : [])] }];
    }).sort((a,b) => b.pontos-a.pontos);
    const ambiguous = matches.length > 1;
    return matches.map(c => ({ ...c, confianca: ambiguous ? 'Ambígua' : c.pontos >= 85 ? 'Alta confiança' : 'Possível correspondência' }));
}

export type DepositoCartao = { id: string; empresa_id: string; banco_id: string; data: string; descricao: string;
    disponivel: number; valor_centavos: number; revisao: boolean; ignorado_motivo: string | null };
export type RecebivelCandidato = { id: string; empresa_id: string; adquirente_id: string; adquirente: string; bancos_destino: string[];
    estabelecimento: string; data: string; prevista: string | null; bandeira: string | null; modalidade: string | null;
    prazo?:string; parcelas?:number|null; liquido_centavos?:number; antecipacao_centavos?:number;
    saldo?:number; motivo?:string; ajuste?:number; manual?:boolean; movimentos_vinculados?:string[];
    lote: string | null; disponivel: number; revisao: boolean; status: string; taxa_nao_discriminada?: boolean };
export type SugestaoCartao = { id: string; cartoes: RecebivelCandidato[]; valor_centavos: number; pontos: number;
    confianca: string; motivos: string[]; busca_limitada: boolean; manual?:boolean };

const feriadosFixos = new Set(['01-01','04-21','05-01','09-07','10-12','11-02','11-15','12-25']);

// Computus gregoriano de Meeus para a Sexta-feira da Paixão.
function sextaDaPaixao(ano: number) {
    const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100;
    const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const base = h + l - 7 * m + 114;
    return Date.UTC(ano, Math.floor(base / 31) - 1, base % 31 - 1);
}

function proximoDiaUtil(data: string) {
    const dia = new Date(data.slice(0,10));
    if (!Number.isFinite(dia.getTime())) return NaN;
    for (;;) {
        dia.setUTCDate(dia.getUTCDate() + 1);
        const ano = dia.getUTCFullYear(), mesDia = dia.toISOString().slice(5,10);
        if (dia.getUTCDay() === 0 || dia.getUTCDay() === 6 || feriadosFixos.has(mesDia)) continue;
        if ((ano >= 2024 && mesDia === '11-20') || dia.getTime() === sextaDaPaixao(ano)) continue;
        return dia.getTime();
    }
}

const diaMs=86400000;
function vencimento(data:string, parcela:number) {
    const anterior = Date.parse(data.slice(0,10))+(31*parcela-1)*diaMs;
    return proximoDiaUtil(new Date(anterior).toISOString());
}

// Os primeiros vencimentos absorvem os centavos restantes. O último
// recebimento sempre fecha o saldo real, inclusive após alocações manuais.
function acumulado(total:number, n:number, i:number) {
    return Math.floor(total/n)*i+Math.min(i,total%n);
}
export function previsao(data:string, prazo:string, parcelas:number|null, total:number, pago:number) {
    if (pago>=total) return null;
    const tipo=prazoNormalizado(prazo);
    if (tipo==='1 dia util') return new Date(proximoDiaUtil(data)).toISOString().slice(0,10);
    if (tipo!=='31 dias cada parcela') return null;
    const n=parcelas||1;
    let i=1;
    while (i<n && acumulado(total,n,i)<=pago) i++;
    return new Date(vencimento(data,i)).toISOString().slice(0,10);
}

function opcoesPrazo(c:RecebivelCandidato, dia:number, util:number, dias:number, limite:number) {
    const tipo=prazoNormalizado(c.prazo??'');
    if (tipo==='cancelado') return [];
    if (tipo!=='31 dias cada parcela') {
        if (c.disponivel>limite) return [];
        return [{...c,motivo:tipo==='1 dia util'?'Recebimento normal':c.prevista?'Data informada no relatório':'Prazo não identificado'}];
    }
    const n=c.parcelas||1, total=c.liquido_centavos??c.disponivel, pago=total-c.disponivel;
    const informada=!!c.prevista && Math.abs(Date.parse(c.prevista.slice(0,10))-dia)<=dias*diaMs;
    const antecipada=dia-util<=dias*diaMs;
    const opcoes:RecebivelCandidato[]=[];
    let mensal=false;
    for(let i=1;i<=n;i++) {
        const valor=acumulado(total,n,i)-pago;
        if(valor<=0) continue;
        if(!antecipada && !informada && Math.abs(vencimento(c.data,i)-dia)<=dias*diaMs) mensal=true;
        if(valor>limite) continue;
        if(opcoes[opcoes.length-1]?.disponivel!==valor) opcoes.push({...c,disponivel:valor,saldo:c.disponivel});
    }
    const fora=!informada&&!antecipada&&!mensal;
    for(const op of opcoes) {
        const integral=op.disponivel===c.disponivel;
        op.manual=fora || (!informada && antecipada && !c.antecipacao_centavos);
        op.ajuste=informada?0:fora?-35:antecipada?(c.antecipacao_centavos?-1:-15):5;
        op.motivo=fora?'Recebimento fora da previsão':antecipada&&!informada?
            'Possível antecipação '+(integral?'integral':'parcial')+(c.antecipacao_centavos?' com taxa informada':' sem taxa informada'):
            integral&&pago?'Possível liquidação do saldo restante':
            op===opcoes[0]?'Possível recebimento de parcela':'Possível recebimento de parcelas agrupadas';
    }
    return opcoes;
}

export const codigosModalidadeRede = { credito: '(?:AT0|CD0)[0-9]*', debito: 'DB[0-9]+' };
const codigoCreditoRede = new RegExp(String.raw`\b${codigosModalidadeRede.credito}\b`, 'i');
const codigoDebitoRede = new RegExp(String.raw`\b${codigosModalidadeRede.debito}\b`, 'i');

export function sugerirCartoes(movimentos: DepositoCartao[], recebiveis: RecebivelCandidato[], dias: number, poolLimitado = false, bandeirasRede: BandeirasRede = bandeirasRedePadrao, diagnostico={limitada:false}) {
    const resultado: Record<string, SugestaoCartao[]> = {};
    const bandeiras = {...bandeirasRedePadrao, elo:['ELO']};
    const nomes = {mastercard:'Mastercard', visa:'Visa', elo:'Elo'};
    const siglas = new Map<string, keyof typeof bandeiras>([['ELO','elo']]);
    for (const sigla of bandeirasRede.mastercard) siglas.set(sigla, 'mastercard');
    for (const sigla of bandeirasRede.visa) siglas.set(sigla, 'visa');
    // Reutiliza os candidatos por conta e dia ao ordenar um período inteiro antes da paginação.
    const porData = new Map<string,RecebivelCandidato[]>();
    const primeiroDia = new Map<string,number>();
    const parceladas = new Map<string,RecebivelCandidato[]>();
    const fim=performance.now()+350;
    const disputasLimitadas=new Set<string>();
    let incompleta=poolLimitado, composicoes=0, examinados=0;
    for (const c of recebiveis) {
        const util = proximoDiaUtil(c.data);
        primeiroDia.set(c.id,util);
        const day = c.prevista ? Date.parse(c.prevista.slice(0,10)) : util;
        if (!Number.isFinite(day)) continue;
        for (const banco of new Set(c.bancos_destino)) {
            if(prazoNormalizado(c.prazo??'')==='31 dias cada parcela') {
                const chave=JSON.stringify([c.empresa_id,banco]);
                if(!parceladas.has(chave)) parceladas.set(chave,[]);
                parceladas.get(chave)!.push(c);
                continue;
            }
            const key = JSON.stringify([c.empresa_id,banco,day]);
            const group = porData.get(key) ?? []; group.push(c); porData.set(key,group);
        }
    }
    // Depósitos idênticos podem compartilhar a busca, mas disputam o saldo separadamente.
    const repetidos = new Map<string,SugestaoCartao[]>();
    const vinculados=new Set(recebiveis.flatMap(c=>c.movimentos_vinculados??[]));
    for (const m of movimentos) {
        if (m.valor_centavos <= 0 || m.disponivel <= 0 || m.revisao || m.ignorado_motivo) { resultado[m.id] = []; continue; }
        const day = Date.parse(m.data.slice(0, 10));
        const historico = normalizar(m.descricao);
        const chave=JSON.stringify([m.empresa_id,m.banco_id,day,historico,m.disponivel]);
        const anteriores=vinculados.has(m.id)?undefined:repetidos.get(chave);
        if(anteriores && composicoes+anteriores.length<4000 && performance.now()<fim) {
            resultado[m.id]=anteriores.map(s=>({...s,motivos:s.motivos.slice()}));
            composicoes+=anteriores.length;
            continue;
        }
        const sigla = /^recebimentos? rede[ -]+([a-z0-9]+)\b/.exec(historico)?.[1];
        const modalidadeRede = /\brecebimentos? rede\b/.test(historico)
            ? codigoCreditoRede.test(historico) ? 'credito' : codigoDebitoRede.test(historico) ? 'debito' : undefined
            : undefined;
        const estabelecimento = (/\bestab(?:elecimento)?[. :#-]*(\d+)\b/.exec(historico)?.[1]
            ?? (/\b(?:rede|redecard)\b/.test(historico) ? /\b(?:at|db|cd)[ -]*(\d+)\b/.exec(historico)?.[1] : undefined))
            ?.replace(/^0+(?=\d)/,'');
        const bandeiraRede = sigla ? siglas.get(sigla.toUpperCase()) : undefined;
        const proximos: RecebivelCandidato[] = [];
        for (let delta=-dias;delta<=dias;delta++) proximos.push(...(porData.get(JSON.stringify([m.empresa_id,m.banco_id,day+delta*86400000])) ?? []));
        proximos.push(...(parceladas.get(JSON.stringify([m.empresa_id,m.banco_id]))??[]));
        examinados+=proximos.length;
        if (examinados>150000 || composicoes>=4000 || performance.now()>fim) { incompleta=true; break; }
        const elegiveis = proximos.filter(c => {
            if (c.movimentos_vinculados?.includes(m.id) || !(day >= primeiroDia.get(c.id)!)) return false;
            if (estabelecimento && c.estabelecimento.trim().replace(/^0+(?=\d)/,'') !== estabelecimento) return false;
            if ((bandeiraRede || modalidadeRede) && !/\b(?:rede|redecard|erede)\b/.test(normalizar(c.adquirente))) return false;
            if (modalidadeRede && normalizar(c.modalidade ?? '').split(/[^a-z]+/,1)[0] !== modalidadeRede) return false;
            if (bandeiraRede) {
                const bandeira = normalizar(c.bandeira ?? '').replace(/[^a-z0-9]/g, '').toUpperCase();
                if (!bandeiras[bandeiraRede].includes(bandeira)) return false;
            }
            const base = c.prevista ? Date.parse(c.prevista.slice(0,10)) : primeiroDia.get(c.id)!;
            const gap = (day - base) / 86400000;
            return c.empresa_id === m.empresa_id && c.bancos_destino.includes(m.banco_id) && c.status === 'aprovada' && !c.revisao
                && Number.isSafeInteger(c.disponivel) && c.disponivel > 0
                && Number.isFinite(gap) && (prazoNormalizado(c.prazo??'')==='31 dias cada parcela' || (c.prevista ? Math.abs(gap) <= dias : gap >= 0 && gap <= dias));
        }).sort((a,b) => a.id.localeCompare(b.id));
        let limitada=poolLimitado, operacoes=0;
        const encontrados=new Map<string,RecebivelCandidato[]>();
        const add=(items:RecebivelCandidato[])=>{
            if (!items.length || items.reduce((sum,c)=>sum+c.disponivel,0)!==m.disponivel) return;
            if (items.length>100 || encontrados.size>=128) { limitada=true; return; }
            const id=items.map(c=>c.saldo && c.disponivel!==c.saldo?c.id+':'+c.disponivel:c.id).sort().join(',');
            encontrados.set(id,items.slice());
        };
        const grupos=new Map<string,RecebivelCandidato[]>();
        const gruposBusca=new Map<string,RecebivelCandidato[][]>();
        let geradas=0;
        for (const c of elegiveis) {
            if(geradas>6000 || performance.now()>fim) { limitada=true; break; }
            const opcoes=opcoesPrazo(c,day,primeiroDia.get(c.id)!,dias,m.disponivel);
            if(!opcoes.length) continue;
            geradas+=opcoes.length;
            for(const op of opcoes) add([op]);
            const key=JSON.stringify([c.adquirente_id,c.estabelecimento]);
            if(!gruposBusca.has(key)) gruposBusca.set(key,[]);
            gruposBusca.get(key)!.push(opcoes);
            const inteiro=opcoes[opcoes.length-1];
            if(inteiro.disponivel!==c.disponivel) continue;
            const base=c.prevista?.slice(0,10)??primeiroDia.get(c.id);
            const keys=[JSON.stringify([key,base,c.bandeira,c.modalidade]),JSON.stringify([key,base])];
            if(c.lote) keys.push(JSON.stringify(['lote',key,c.lote]));
            for(const k of keys) {
                if(!grupos.has(k)) grupos.set(k,[]);
                grupos.get(k)!.push(inteiro);
            }
        }
        for(const grupo of grupos.values()) add(grupo);
        for(const grupo of gruposBusca.values()) {
            if(grupo.length>18) limitada=true;
            grupo.sort((a,b)=>(b[0].ajuste??0)-(a[0].ajuste??0)||b[0].disponivel-a[0].disponivel);
            if(grupo.length>18) grupo.length=18;
            const resto=Array<number>(grupo.length+1).fill(0);
            for(let i=grupo.length-1;i>=0;i--) resto[i]=resto[i+1]+grupo[i][grupo[i].length-1].disponivel;
            const itens:RecebivelCandidato[]=[];
            function buscar(i:number,falta:number):void {
                if(++operacoes>25000 || encontrados.size>=128 || performance.now()>fim) { limitada=true; return; }
                if(!falta) { add(itens); return; }
                if(resto[i]<falta) return;
                for(const op of grupo[i]) {
                    if(op.disponivel>falta) break;
                    itens.push(op);
                    buscar(i+1,falta-op.disponivel);
                    itens.pop();
                    if(operacoes>25000 || encontrados.size>=128 || performance.now()>fim) { limitada=true; return; }
                }
                buscar(i+1,falta);
            }
            buscar(0,m.disponivel);
        }
        composicoes+=encontrados.size;
        const matches = [...encontrados.entries()].map(([id,cartoes]): SugestaoCartao => {
            const adquirente = cartoes[0].adquirente;
            const texto = normalizar(m.descricao).replace(/[^a-z0-9]/g,'');
            const menciona = normalizar(adquirente).split(/[^a-z0-9]+/).filter(t => t.length >= 3).some(t => texto.includes(t));
            const temPrevisao = cartoes.every(c => !!c.prevista && Math.abs(Date.parse(c.prevista.slice(0,10))-day)<=dias*diaMs);
            const mesmaData = temPrevisao && cartoes.every(c => c.prevista!.slice(0,10) === m.data.slice(0,10));
            const diaUtil = cartoes.every(c => primeiroDia.get(c.id) === day);
            const pontos = 60 + Math.min(...cartoes.map(c=>c.ajuste??0)) + (estabelecimento ? 10 : 0) + (diaUtil ? 10 : 0)
                + (mesmaData ? 20 : temPrevisao ? 10 : 5) + (menciona ? 15 : 0);
            return { id,cartoes,valor_centavos:m.disponivel,pontos,busca_limitada:limitada,
                confianca:'Possível correspondência',manual:cartoes.some(c=>c.manual),
                motivos:[`Mesmo banco de destino e líquido de ${cartoes.length} recebível(is)`,
                    ...new Set(cartoes.map(c=>c.motivo!).filter(Boolean)),
                    ...(estabelecimento ? ['Mesmo estabelecimento: ' + estabelecimento] : []),
                    ...(diaUtil ? ['Crédito no primeiro dia útil após todas as vendas'] : []),
                    ...(bandeiraRede ? [`Bandeira no extrato: ${nomes[bandeiraRede]}`] : []),
                    ...(modalidadeRede ? [`Modalidade no extrato: ${modalidadeRede === 'credito' ? 'Crédito' : 'Débito'}`] : []),
                    mesmaData ? 'Depósito na data prevista' : temPrevisao ? `Previsão dentro da tolerância de ${dias} dia(s)` : 'Sem data prevista no relatório. Confira o prazo.',
                    ...(menciona ? [`Histórico menciona ${adquirente}`] : ['Histórico não identifica a adquirente']),
                    ...(encontrados.size > 1 ? ['Mais de uma combinação fecha o valor do depósito'] : []),
                    ...(limitada ? ['Há muitos candidatos; refine o período ou revise a composição manualmente'] : [])] };
        }).sort((a,b) => b.pontos-a.pontos || a.id.localeCompare(b.id));
        // Depois de atingido o limite local nenhuma dessas opções pode entrar no lote.
        resultado[m.id] = limitada?matches.slice(0,5):matches;
        if(!vinculados.has(m.id)) repetidos.set(chave,resultado[m.id]);
        if(limitada) for(const c of elegiveis) disputasLimitadas.add(c.id);
    }
    // Uma busca local incompleta só afeta as vendas que podem disputar o depósito.
    for(const lista of Object.values(resultado)) for(const s of lista) {
        if(incompleta || s.cartoes.some(c=>disputasLimitadas.has(c.id))) limitar(s);
    }
    analisarConjunto(resultado,fim);
    diagnostico.limitada=incompleta || disputasLimitadas.size>0;
    for(const [id,lista] of Object.entries(resultado)) {
        if(lista.some(s=>s.busca_limitada)) diagnostico.limitada=true;
        resultado[id]=lista.slice(0,5);
    }
    return resultado;
}
