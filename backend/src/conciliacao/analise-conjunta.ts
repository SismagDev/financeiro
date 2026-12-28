import type { SugestaoCartao } from './correspondencias';

export function limitar(s: SugestaoCartao) {
    if (!s.busca_limitada) s.motivos.push('Busca limitada. Confira as alternativas manualmente.');
    s.busca_limitada = true;
    s.confianca = 'Possível correspondência';
}

// Componentes conexos depósito ↔ venda. O saldo é compartilhado entre as opções
// parciais. Pontos ordenam soluções de mesma cobertura, nunca resolvem ambiguidade.
export function analisarConjunto(resultado: Record<string,SugestaoCartao[]>, fim: number) {
    const porVenda = new Map<string,Set<string>>();
    const pendentes = new Set<string>();
    for (const [id,opcoes] of Object.entries(resultado)) {
        if (opcoes.length) pendentes.add(id);
        for (const s of opcoes) for (const c of s.cartoes) {
            if (!porVenda.has(c.id)) porVenda.set(c.id,new Set());
            porVenda.get(c.id)!.add(id);
        }
    }
    for (const inicio of pendentes) {
        const ids = [inicio];
        pendentes.delete(inicio);
        for (const id of ids) for (const s of resultado[id]) for (const c of s.cartoes) {
            for (const outro of porVenda.get(c.id) ?? []) if (pendentes.delete(outro)) ids.push(outro);
            porVenda.delete(c.id);
        }
        ids.sort((a,b)=>resultado[a].length-resultado[b].length);
        const opcoes = ids.map(id=>resultado[id]);
        let limitada = ids.length>24 || opcoes.some(list=>list.some(s=>s.busca_limitada));
        let visitados=0, maximo=-1, pontos=-1;
        const usado = new Map<string,number>();
        const escolha: (SugestaoCartao|null)[] = [];
        let melhores: (SugestaoCartao|null)[] = [];
        const viaveis = ids.map(()=>new Set<SugestaoCartao|null>());
        function buscar(i:number, quantidade:number, total:number) {
            if (limitada || quantidade+ids.length-i<maximo) return;
            if (++visitados>30000 || performance.now()>fim) { limitada=true; return; }
            if (i===ids.length) {
                if (quantidade>maximo) {
                    maximo=quantidade; pontos=-1;
                    for (const set of viaveis) set.clear();
                }
                if (total>pontos) { melhores=escolha.slice(); pontos=total; }
                escolha.forEach((s,j)=>viaveis[j].add(s));
                return;
            }
            // Com os depósitos mais restritos primeiro, combinações que gastam
            // saldo já reservado neste caminho não consomem o limite de alternativas.
            let alternativas=0;
            for (const s of opcoes[i]) {
                if (limitada) return;
                if (s.cartoes.some(c=>(usado.get(c.id)??0)+c.disponivel>(c.saldo??c.disponivel))) continue;
                if (++alternativas>128 || performance.now()>fim) { limitada=true; return; }
                for (const c of s.cartoes) usado.set(c.id,(usado.get(c.id)??0)+c.disponivel);
                escolha[i]=s;
                buscar(i+1,quantidade+1,total+s.pontos);
                for (const c of s.cartoes) usado.set(c.id,usado.get(c.id)!-c.disponivel);
            }
            escolha[i]=null;
            buscar(i+1,quantidade,total);
        }
        buscar(0,0,0);
        opcoes.forEach((list,i)=>{
            // Só ocultar combinações descartadas se provamos que todos os
            // depósitos deste componente podem ser atendidos simultaneamente.
            if (!limitada && maximo===ids.length && list.length>viaveis[i].size) {
                const restantes=list.filter(s=>viaveis[i].has(s));
                list.splice(0,list.length,...restantes);
            }
            const melhor=melhores[i];
            if (!limitada && melhor) list.unshift(...list.splice(list.indexOf(melhor),1));
            for (const s of list) {
                if (limitada) { limitar(s); continue; }
                if (!viaveis[i].has(s)) {
                    s.confianca='Menor pontuação';
                    s.motivos.push('Esta alternativa impede fechar outro depósito.');
                } else if (viaveis[i].size>1) {
                    s.confianca='Ambígua';
                    s.motivos.push('Correspondência ambígua. Confira as combinações antes de vincular.');
                } else {
                    if (ids.length>1) s.motivos.push('Correspondência identificada pela análise conjunta.');
                    if (!s.manual && s.pontos>=90) s.confianca='Alta confiança';
                }
            }
        });
    }
}
