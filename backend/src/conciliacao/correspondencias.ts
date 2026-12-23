import { normalizar } from './importadores';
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
    lote: string | null; disponivel: number; revisao: boolean; status: string; taxa_nao_discriminada?: boolean };
export type SugestaoCartao = { id: string; cartoes: RecebivelCandidato[]; valor_centavos: number; pontos: number;
    confianca: string; motivos: string[]; busca_limitada: boolean };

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

export const codigosModalidadeRede = { credito: '(?:AT0|CD0)[0-9]*', debito: 'DB[0-9]+' };
const codigoCreditoRede = new RegExp(String.raw`\b${codigosModalidadeRede.credito}\b`, 'i');
const codigoDebitoRede = new RegExp(String.raw`\b${codigosModalidadeRede.debito}\b`, 'i');

export function sugerirCartoes(movimentos: DepositoCartao[], recebiveis: RecebivelCandidato[], dias: number, poolLimitado = false, bandeirasRede: BandeirasRede = bandeirasRedePadrao) {
    const resultado: Record<string, SugestaoCartao[]> = {};
    const bandeiras = {...bandeirasRedePadrao, elo:['ELO']};
    const nomes = {mastercard:'Mastercard', visa:'Visa', elo:'Elo'};
    const siglas = new Map<string, keyof typeof bandeiras>([['ELO','elo']]);
    for (const sigla of bandeirasRede.mastercard) siglas.set(sigla, 'mastercard');
    for (const sigla of bandeirasRede.visa) siglas.set(sigla, 'visa');
    // Reutiliza os candidatos por conta e dia ao ordenar um período inteiro antes da paginação.
    const porData = new Map<string,RecebivelCandidato[]>();
    const primeiroDia = new Map<string,number>();
    for (const c of recebiveis) {
        const util = proximoDiaUtil(c.data);
        primeiroDia.set(c.id,util);
        const day = c.prevista ? Date.parse(c.prevista.slice(0,10)) : util;
        if (!Number.isFinite(day)) continue;
        for (const banco of new Set(c.bancos_destino)) {
            const key = JSON.stringify([c.empresa_id,banco,day]);
            const group = porData.get(key) ?? []; group.push(c); porData.set(key,group);
        }
    }
    for (const m of movimentos) {
        if (m.valor_centavos <= 0 || m.disponivel <= 0 || m.revisao || m.ignorado_motivo) { resultado[m.id] = []; continue; }
        const day = Date.parse(m.data.slice(0, 10));
        const historico = normalizar(m.descricao);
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
        const elegiveis = proximos.filter(c => {
            if (!(day >= primeiroDia.get(c.id)!)) return false;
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
                && Number.isSafeInteger(c.disponivel) && c.disponivel > 0 && c.disponivel <= m.disponivel
                && Number.isFinite(gap) && (c.prevista ? Math.abs(gap) <= dias : gap >= 0 && gap <= dias);
        }).sort((a,b) => a.id.localeCompare(b.id));
        const encontrados = new Map<string, RecebivelCandidato[]>();
        const add = (items: RecebivelCandidato[]) => {
            if (items.length && items.length <= 100 && items.reduce((sum,c) => sum + c.disponivel, 0) === m.disponivel)
                encontrados.set(items.map(c => c.id).sort().join(','), items);
        };
        const grupos = new Map<string, RecebivelCandidato[]>();
        const gruposBusca = new Map<string, RecebivelCandidato[]>();
        for (const c of elegiveis) {
            add([c]);
            const base = c.prevista?.slice(0,10) ?? primeiroDia.get(c.id);
            const keys = [JSON.stringify([c.adquirente_id,c.estabelecimento,base,c.bandeira,c.modalidade]),
                JSON.stringify([c.adquirente_id,c.estabelecimento,base])];
            if (c.lote) keys.push(JSON.stringify(['lote',c.adquirente_id,c.estabelecimento,c.lote]));
            for (const key of keys) { const group = grupos.get(key) ?? []; group.push(c); grupos.set(key,group); }
            const key = JSON.stringify([c.adquirente_id,c.estabelecimento]);
            const group = gruposBusca.get(key) ?? []; group.push(c); gruposBusca.set(key,group);
        }
        for (const group of grupos.values()) add(group);
        // Subconjuntos pequenos permitem repasses agrupados sem uma busca exponencial sem limite.
        // Preserve duas composições por soma e perfil de datas para detectar empates
        // sem descartar uma terceira composição com pontuação maior.
        let limitada = poolLimitado, operacoes = 0;
        for (const group of gruposBusca.values()) {
            if (group.length > 18) { limitada = true; continue; }
            const sums = new Map<string, RecebivelCandidato[][]>([['0:2:true',[[]]]]);
            busca: for (const c of group) {
                const previsao = !c.prevista ? 0 : c.prevista.slice(0,10) === m.data.slice(0,10) ? 2 : 1;
                for (const [key,paths] of [...sums]) {
                    if (++operacoes > 25000 || sums.size > 12000) { limitada = true; break busca; }
                    const [soma,perfil,util] = key.split(':');
                    const next = Number(soma) + c.disponivel;
                    if (next > m.disponivel) continue;
                    const combinations = paths.map(path => [...path,c]);
                    if (next === m.disponivel) { combinations.forEach(add); continue; }
                    const nextKey = [next,Math.min(Number(perfil),previsao),util === 'true' && primeiroDia.get(c.id) === day].join(':');
                    sums.set(nextKey,[...(sums.get(nextKey) ?? []),...combinations].slice(0,2));
                }
            }
        }
        const matches = [...encontrados.entries()].map(([id,cartoes]): SugestaoCartao => {
            const adquirente = cartoes[0].adquirente;
            const texto = normalizar(m.descricao).replace(/[^a-z0-9]/g,'');
            const menciona = normalizar(adquirente).split(/[^a-z0-9]+/).filter(t => t.length >= 3).some(t => texto.includes(t));
            const temPrevisao = cartoes.every(c => !!c.prevista);
            const mesmaData = temPrevisao && cartoes.every(c => c.prevista!.slice(0,10) === m.data.slice(0,10));
            const diaUtil = cartoes.every(c => primeiroDia.get(c.id) === day);
            const pontos = 60 + (estabelecimento ? 10 : 0) + (diaUtil ? 10 : 0)
                + (mesmaData ? 20 : temPrevisao ? 10 : 5) + (menciona ? 15 : 0);
            return { id,cartoes,valor_centavos:m.disponivel,pontos,busca_limitada:limitada,
                confianca:'Possível correspondência',
                motivos:[`Mesmo banco de destino e líquido de ${cartoes.length} recebível(is)`,
                    ...(estabelecimento ? ['Mesmo estabelecimento: ' + estabelecimento] : []),
                    ...(diaUtil ? ['Crédito no primeiro dia útil após todas as vendas'] : []),
                    ...(bandeiraRede ? [`Bandeira no extrato: ${nomes[bandeiraRede]}`] : []),
                    ...(modalidadeRede ? [`Modalidade no extrato: ${modalidadeRede === 'credito' ? 'Crédito' : 'Débito'}`] : []),
                    mesmaData ? 'Depósito na data prevista' : temPrevisao ? `Previsão dentro da tolerância de ${dias} dia(s)` : 'Sem data prevista: aproximação pelo primeiro dia útil após a venda; confira o prazo',
                    ...(menciona ? [`Histórico menciona ${adquirente}`] : ['Histórico não identifica a adquirente']),
                    ...(encontrados.size > 1 ? ['Mais de uma combinação fecha o valor do depósito'] : []),
                    ...(limitada ? ['Há muitos candidatos; refine o período ou revise a composição manualmente'] : [])] };
        }).sort((a,b) => b.pontos-a.pontos || a.id.localeCompare(b.id));
        resultado[m.id] = matches.slice(0,5);
    }
    // Só as melhores composições de cada crédito concorrem pelos recebíveis.
    const prioridade = new Map<string,{pontos:number; movimento:string; empate:boolean}>();
    for (const [movimento,sugestoes] of Object.entries(resultado)) {
        for (const s of sugestoes) {
            if (s.pontos < sugestoes[0].pontos) break;
            for (const c of s.cartoes) {
                const atual = prioridade.get(c.id);
                if (!atual || s.pontos > atual.pontos) {
                    prioridade.set(c.id,{pontos:s.pontos,movimento,empate:false});
                } else if (s.pontos === atual.pontos && atual.movimento !== movimento) {
                    atual.empate = true;
                }
            }
        }
    }
    for (const sugestoes of Object.values(resultado)) {
        const melhor = sugestoes[0];
        if (!melhor) continue;
        if (melhor.pontos === sugestoes[1]?.pontos) {
            for (const s of sugestoes) {
                if (s.pontos !== melhor.pontos) break;
                s.confianca = 'Ambígua';
                s.motivos.push('Empate na maior pontuação deste depósito');
            }
            continue;
        }
        const concorrentes = melhor.cartoes.map(c => prioridade.get(c.id)!);
        if (concorrentes.some(atual => atual.pontos > melhor.pontos)) {
            melhor.confianca = 'Menor pontuação';
            melhor.motivos.push('Outro depósito tem pontuação maior para o mesmo recebível');
        } else if (concorrentes.some(atual => atual.empate)) {
            melhor.confianca = 'Ambígua';
            melhor.motivos.push('Outro depósito tem a mesma pontuação para o mesmo recebível');
        } else if (!melhor.busca_limitada) {
            melhor.confianca = melhor.pontos >= 90 ? 'Alta confiança' : 'Possível correspondência';
        }
    }
    return resultado;
}
