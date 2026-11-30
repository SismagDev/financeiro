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
    lote: string | null; disponivel: number; revisao: boolean; status: string };
export type SugestaoCartao = { id: string; cartoes: RecebivelCandidato[]; valor_centavos: number; pontos: number;
    confianca: string; motivos: string[]; busca_limitada: boolean };

// Sugere vínculos; nenhuma inferência grava baixas ou presume um prazo de repasse.
export function sugerirCartoes(movimentos: DepositoCartao[], recebiveis: RecebivelCandidato[], dias: number, poolLimitado = false, bandeirasRede: BandeirasRede = bandeirasRedePadrao) {
    const resultado: Record<string, SugestaoCartao[]> = {};
    const siglas = new Map<string, keyof BandeirasRede>();
    for (const sigla of bandeirasRede.mastercard) siglas.set(sigla, 'mastercard');
    for (const sigla of bandeirasRede.visa) siglas.set(sigla, 'visa');
    // Reutiliza os candidatos por conta e dia ao ordenar um período inteiro antes da paginação.
    const porData = new Map<string,RecebivelCandidato[]>();
    for (const c of recebiveis) {
        const day = Date.parse((c.prevista || c.data).slice(0,10));
        if (!Number.isFinite(day)) continue;
        for (const banco of new Set(c.bancos_destino)) {
            const key = JSON.stringify([c.empresa_id,banco,day]);
            const group = porData.get(key) ?? []; group.push(c); porData.set(key,group);
        }
    }
    for (const m of movimentos) {
        if (m.valor_centavos <= 0 || m.disponivel <= 0 || m.revisao || m.ignorado_motivo) { resultado[m.id] = []; continue; }
        const day = Date.parse(m.data.slice(0, 10));
        const sigla = /^recebimentos? rede[ -]+([a-z0-9]+)\b/.exec(normalizar(m.descricao))?.[1];
        const bandeiraRede = sigla ? siglas.get(sigla.toUpperCase()) : undefined;
        const proximos: RecebivelCandidato[] = [];
        for (let delta=-dias;delta<=dias;delta++) proximos.push(...(porData.get(JSON.stringify([m.empresa_id,m.banco_id,day+delta*86400000])) ?? []));
        const elegiveis = proximos.filter(c => {
            if (bandeiraRede) {
                const bandeira = normalizar(c.bandeira ?? '').replace(/[^a-z0-9]/g, '').toUpperCase();
                if (!/\b(?:rede|redecard|erede)\b/.test(normalizar(c.adquirente)) ||
                    !bandeirasRedePadrao[bandeiraRede].includes(bandeira)) return false;
            }
            const base = Date.parse((c.prevista || c.data).slice(0, 10));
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
            const base = (c.prevista || c.data).slice(0,10);
            const keys = [JSON.stringify([c.adquirente_id,c.estabelecimento,base,c.bandeira,c.modalidade]),
                JSON.stringify([c.adquirente_id,c.estabelecimento,base]),JSON.stringify([c.adquirente_id,base])];
            if (c.lote) keys.push(JSON.stringify(['lote',c.adquirente_id,c.estabelecimento,c.lote]));
            for (const key of keys) { const group = grupos.get(key) ?? []; group.push(c); grupos.set(key,group); }
            const key = JSON.stringify([c.adquirente_id,c.estabelecimento]);
            const group = gruposBusca.get(key) ?? []; group.push(c); gruposBusca.set(key,group);
        }
        for (const group of grupos.values()) add(group);
        // Subconjuntos pequenos permitem repasses agrupados sem uma busca exponencial sem limite.
        // Duas combinações para o mesmo total são preservadas para sinalizar ambiguidade.
        let limitada = poolLimitado, operacoes = 0;
        for (const group of gruposBusca.values()) {
            if (group.length > 18) { limitada = true; continue; }
            const sums = new Map<number, RecebivelCandidato[][]>([[0,[[]]]]);
            busca: for (const c of group) {
                for (const [sum,paths] of [...sums]) {
                    if (++operacoes > 25000 || sums.size > 12000) { limitada = true; break busca; }
                    const next = sum + c.disponivel;
                    if (next > m.disponivel) continue;
                    const combinations = paths.map(path => [...path,c]);
                    if (next === m.disponivel) { combinations.forEach(add); continue; }
                    sums.set(next,[...(sums.get(next) ?? []),...combinations].slice(0,2));
                }
            }
        }
        const matches = [...encontrados.entries()].map(([id,cartoes]): SugestaoCartao => {
            const adquirente = cartoes[0].adquirente;
            const texto = normalizar(m.descricao).replace(/[^a-z0-9]/g,'');
            const menciona = normalizar(adquirente).split(/[^a-z0-9]+/).filter(t => t.length >= 3).some(t => texto.includes(t));
            const temPrevisao = cartoes.every(c => !!c.prevista);
            const mesmaData = temPrevisao && cartoes.every(c => c.prevista!.slice(0,10) === m.data.slice(0,10));
            const pontos = 60 + (mesmaData ? 20 : temPrevisao ? 10 : 5) + (menciona ? 15 : 0);
            return { id,cartoes,valor_centavos:m.disponivel,pontos,busca_limitada:limitada,
                confianca:encontrados.size > 1 ? 'Ambígua' : !limitada && pontos >= 90 ? 'Alta confiança' : 'Possível correspondência',
                motivos:[`Mesmo banco de destino e líquido de ${cartoes.length} recebível(is)`,
                    ...(bandeiraRede ? [`Bandeira no extrato: ${bandeiraRede === 'mastercard' ? 'Mastercard' : 'Visa'}`] : []),
                    mesmaData ? 'Depósito na data prevista' : temPrevisao ? `Previsão dentro da tolerância de ${dias} dia(s)` : 'Sem data prevista: aproximação pela data da venda; confira o prazo',
                    ...(menciona ? [`Histórico menciona ${adquirente}`] : ['Histórico não identifica a adquirente']),
                    ...(encontrados.size > 1 ? ['Mais de uma combinação fecha o valor do depósito'] : []),
                    ...(limitada ? ['Há muitos candidatos; refine o período ou revise a composição manualmente'] : [])] };
        }).sort((a,b) => b.pontos-a.pontos || a.id.localeCompare(b.id));
        resultado[m.id] = matches.slice(0,5);
    }
    for (const [movimento,sugestoes] of Object.entries(resultado)) for (const s of sugestoes) {
        if (Object.entries(resultado).some(([id,others]) => id !== movimento && others.some(other => other.cartoes.some(c => s.cartoes.some(item => item.id === c.id))))) {
            s.confianca = 'Ambígua'; s.motivos.push('Há recebíveis também sugeridos para outro depósito');
        }
    }
    for (const sugestoes of Object.values(resultado)) {
        sugestoes.sort((a,b) => Number(a.confianca === 'Ambígua') - Number(b.confianca === 'Ambígua'));
    }
    return resultado;
}
