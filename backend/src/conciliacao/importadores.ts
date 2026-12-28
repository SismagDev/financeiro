import { createHash } from 'node:crypto';
import { SettlementError } from '../lancamentos/settlement.service';

export const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
export const normalizar = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
const fail = (s: string): never => { throw new SettlementError(s); };
export function centavos(s: string, decimal: ',' | '.' = '.') {
    let value = s.trim().replace(/R\$|\s/g, '');
    if (decimal === ',') value = value.replace(/\./g, '').replace(',', '.');
    if (!/^[+-]?\d+(\.\d{1,2})?$/.test(value)) return fail(`Valor monetário inválido: ${s}`);
    const negative = value.startsWith('-'); value = value.replace(/^[+-]/, '');
    const [whole, fraction = ''] = value.split('.');
    const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    if (!Number.isSafeInteger(cents) || cents > 999999999999) return fail('Valor fora do limite suportado');
    return negative ? -cents : cents;
}
export function dia(s: string, formato = 'iso') {
    const v = formato === 'br' ? s.match(/^(\d{2})\/(\d{2})\/(\d{4})/) : s.match(/^(\d{4})-?(\d{2})-?(\d{2})/);
    if (!v) return fail(`Data inválida: ${s}`);
    const [y, m, d] = formato === 'br' ? [v[3], v[2], v[1]] : [v[1], v[2], v[3]];
    const date = `${y}-${m}-${d}`;
    const instant=Date.parse(date+'T00:00:00Z');
    if (Number(y) < 1900 || Number(y) > 9998 || !Number.isFinite(instant) || new Date(instant).toISOString().slice(0, 10) !== date) return fail(`Data inválida: ${s}`);
    return date;
}
export function decodificar(buffer: Buffer, encoding?: string) {
    if (!buffer.length || buffer.length > 5 * 1024 * 1024) return fail('Use um arquivo não vazio de até 5 MB');
    if (buffer.includes(0)) return fail('Arquivo binário não permitido');
    let text: string;
    try { text = new TextDecoder(encoding === 'windows-1252' ? 'windows-1252' : 'utf-8', { fatal: true }).decode(buffer); }
    catch { text = new TextDecoder('windows-1252', { fatal: true }).decode(buffer); }
    if (text.includes('\ufffd') || /<!DOCTYPE|<!ENTITY|<script/i.test(text)) return fail('Conteúdo inválido ou codificação inconsistente');
    return text.replace(/^\uFEFF/, '');
}
export type MovimentoImportado = {
    identidade: string; assinatura: string; data: string; data_original: string; timestamp_original: string | null;
    valor_centavos: number; descricao: string; name_original: string; memo_original: string; descricao_normalizada: string;
    bruto: Record<string, string>; revisao: boolean;
};
export type Extrato = { movimentos: MovimentoImportado[]; metadados: Record<string, unknown>; alertas: string[] };
export type ContaBancaria = { agencia: string | null; conta: string | null; codigo_bancario?: string | null };
const identificador = (s: string) => s.replace(/[^a-z0-9]/gi, '').toUpperCase().replace(/^0+(?=.)/, '');
export function validarConta(bank: ContaBancaria, branch: string, account: string, code?: string) {
    if (!bank.agencia?.trim() || !bank.conta?.trim()) return fail('Cadastre agência e conta para importar este banco');
    if (bank.codigo_bancario && code && identificador(bank.codigo_bancario) !== identificador(code)) return fail('Código da instituição incompatível com o cadastro');
    // ACCTID concatenado é reconhecido somente para o código 341 documentado.
    const concat = !branch && identificador(code ?? '') === '341' && identificador(account) === identificador(bank.agencia + bank.conta);
    if (!concat && (identificador(branch) !== identificador(bank.agencia) || identificador(account) !== identificador(bank.conta)))
        return fail(`O extrato pertence à agência ${branch || 'não identificada'}, conta ${account || 'não identificada'}, mas a conta selecionada está cadastrada como agência ${bank.agencia}, conta ${bank.conta}. Revise a identificação.`);
}
function horarioOfx(raw: string, data: string) {
    let timestamp: string | null = null;
    const t = raw.match(/^\d{8}(\d{2})(\d{2})(\d{2})(?:\.\d+)?(?:\[([+-]?\d+(?:\.\d+)?)(?::[^\]]*)?\])?$/);
    if (t) {
        if (+t[1] > 23 || +t[2] > 59 || +t[3] > 59 || (t[4] && Math.abs(+t[4]) > 14)) return fail('Horário OFX inválido');
        if (t[4]) timestamp = new Date(Date.parse(`${data}T${t[1]}:${t[2]}:${t[3]}Z`) - Number(t[4]) * 3600000).toISOString();
    } else if (!/^\d{8}$/.test(raw)) return fail('Data OFX incompleta ou inválida');
    return timestamp;
}
function movimento(fields: Record<string, string>, index: number, fallback: Map<string, number>, valor = centavos(fields.TRNAMT)): MovimentoImportado {
    const data = dia(fields.DTPOSTED);
    if (valor === 0) return fail(`Movimento ${index}: valor zero`);
    const name = (fields.NAME ?? '').replace(/\s+/g, ' ').trim(), memo = (fields.MEMO ?? '').replace(/\s+/g, ' ').trim();
    const descricao = name && memo && normalizar(name) !== normalizar(memo) ? `${name} — ${memo}` : name || memo;
    if (!descricao) return fail(`Movimento ${index}: descrição ausente`);
    const assinatura = hash(JSON.stringify([data, valor, normalizar(descricao), fields.CHECKNUM ?? '']));
    const occurrence = (fallback.get(assinatura) ?? 0) + 1; fallback.set(assinatura, occurrence);
    const timestamp = horarioOfx(fields.DTPOSTED, data);
    return { identidade: fields.FITID ? `id:${fields.FITID}` : `sem-id:${assinatura}:${occurrence}`, assinatura, data,
        data_original: fields.DTPOSTED, timestamp_original: timestamp, valor_centavos: valor, descricao,
        name_original: name, memo_original: memo, descricao_normalizada: normalizar(descricao), bruto: fields, revisao: !fields.FITID };
}
function valorOfx(raw: string, index: number) {
    if (!raw) return fail(`Registro ${index} — Campo TRNAMT ausente ou vazio`);
    let valor: number;
    try {
        valor = centavos(raw.replace(/^[+-]?(?=\.\d{1,2}$)/, sign => sign + '0'));
    } catch (e) {
        if (!(e instanceof SettlementError)) throw e;
        return fail(`Registro ${index} — Valor monetário inválido no campo TRNAMT: ${raw}`);
    }
    if (!valor) return fail(`Registro ${index} — Valor zero no campo TRNAMT: ${raw}`);
    return valor;
}
function dataOpcionalOfx(raw: string) {
    if (!raw) return null;
    try {
        const data = dia(raw);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) horarioOfx(raw, data);
        return data;
    }
    catch (e) {
        if (e instanceof SettlementError) return null;
        throw e;
    }
}
export function importarOfx(buffer: Buffer, bank: ContaBancaria): Extrato {
    const text = decodificar(buffer).replace(/<LEDGERBAL\s*>[\s\S]*?<\/LEDGERBAL\s*>/gi, '');
    if (!/<OFX[>\s]/i.test(text) || !/<\/OFX\s*>/i.test(text) || !/<\/BANKTRANLIST\s*>/i.test(text)) return fail('OFX incompleto ou estrutura não suportada');
    if ((text.match(/<BANKACCTFROM>/gi) ?? []).length !== 1) return fail('Selecione um OFX com uma única conta bancária');
    const get = (s: string, tag: string) => (s.match(new RegExp(`<${tag}>([^<\\r\\n]*)`, 'i'))?.[1] ?? '').trim()
        .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
    const bankCode = get(text, 'BANKID'), branch = get(text, 'BRANCHID'), account = get(text, 'ACCTID');
    if(!bankCode) return fail('OFX não informa o código da instituição (BANKID)');
    validarConta(bank, branch, account, bankCode);
    if (get(text, 'CURDEF') !== 'BRL') return fail('Somente extratos em BRL são suportados');
    const lists = [...text.matchAll(/<BANKTRANLIST\s*>([\s\S]*?)<\/BANKTRANLIST\s*>/gi)];
    if (!lists.length || lists.length !== (text.match(/<BANKTRANLIST\s*>/gi) ?? []).length ||
        lists.length !== (text.match(/<\/BANKTRANLIST\s*>/gi) ?? []).length) return fail('OFX incompleto ou estrutura não suportada');
    const blocks = lists.flatMap(([, list]) => {
        const records = [...list.matchAll(/<STMTTRN>([\s\S]*?)<\/STMTTRN\s*>/gi)];
        if (records.length !== (list.match(/<STMTTRN>/gi) ?? []).length ||
            records.length !== (list.match(/<\/STMTTRN\s*>/gi) ?? []).length) return fail('OFX com registros truncados');
        return records;
    });
    if (!blocks.length) return fail('OFX sem movimentos ou com registros truncados');
    if (blocks.length > 20000) return fail('Limite de 20.000 registros por arquivo');
    const fallback = new Map<string, number>(), ids = new Map<string, string>(), alertas: string[] = [];
    const movimentos = blocks.map((block, i) => {
        const fields = Object.fromEntries(['DTPOSTED','DTUSER','TRNTYPE','TRNAMT','FITID','NAME','MEMO','CHECKNUM','REFNUM'].map(tag => [tag, get(block[1], tag)]));
        if (!fields.DTPOSTED) return fail(`Registro ${i + 1} incompleto`);
        const m = movimento(fields, i + 1, fallback, valorOfx(fields.TRNAMT, i + 1));
        const previous = ids.get(m.identidade);
        if (previous && previous !== m.assinatura) return fail(`FITID ${fields.FITID} repetido com conteúdo divergente`);
        ids.set(m.identidade, m.assinatura);
        if (m.revisao) alertas.push(`Linha ${i + 1}: sem FITID; revisar identidade antes de conciliar`);
        if ((fields.TRNTYPE === 'DEBIT' && m.valor_centavos > 0) || (fields.TRNTYPE === 'CREDIT' && m.valor_centavos < 0)) alertas.push(`Linha ${i + 1}: TRNTYPE diverge do sinal; valor preservado`);
        return m;
    });
    return { movimentos, alertas, metadados: { banco_codigo: bankCode, agencia: branch, conta: account,
        inicio: dataOpcionalOfx(get(lists[0][1], 'DTSTART')), fim: dataOpcionalOfx(get(lists[lists.length - 1][1], 'DTEND')),
        saldo_final_centavos: null, saldo_data: null, saldo_inicial_centavos: null } };
}
export type Mapeamento = { delimitador?: string; encoding?: string; cabecalho?: number; decimal?: ',' | '.'; data_formato?: 'iso' | 'br';
    colunas: Record<string, string>; agencia?: string; conta?: string; identificacao_confirmada?: boolean };
export function lerCsv(buffer: Buffer, mapping: Mapeamento) {
    const text = decodificar(buffer, mapping.encoding), delimiter = mapping.delimitador || [';', ',', '\t'].sort((a, b) => text.split('\n')[0].split(b).length - text.split('\n')[0].split(a).length)[0];
    const rows: string[][] = []; let row: string[] = [], cell = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (c === '"') { if (quoted && text[i + 1] === '"') { cell += '"'; i++; } else if (quoted || !cell) quoted = !quoted; else return fail('CSV com aspas inválidas'); }
        else if (c === delimiter && !quoted) { row.push(cell.trim()); cell = ''; }
        else if ((c === '\n' || c === '\r') && !quoted) { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell.trim()); if (row.some(Boolean)) rows.push(row); row = []; cell = ''; }
        else cell += c;
    }
    if (quoted) return fail('CSV truncado: campo entre aspas não encerrado');
    row.push(cell.trim()); if (row.some(Boolean)) rows.push(row);
    const headers = rows[mapping.cabecalho ?? 0];
    if (!headers || new Set(headers).size !== headers.length) return fail('Cabeçalho ausente ou com colunas repetidas');
    const values = rows.slice((mapping.cabecalho ?? 0) + 1);
    if (!values.length || values.length > 20000) return fail('Use de 1 a 20.000 registros');
    return { headers, rows: values.map((r, i) => {
        if (r.length !== headers.length) return fail(`Linha ${i + 2}: quantidade de colunas divergente`);
        return Object.fromEntries(headers.map((h, index) => [h, r[index]]));
    }) };
}
export function importarCsvBanco(buffer: Buffer, bank: ContaBancaria, mapping: Mapeamento): Extrato {
    if (!mapping.identificacao_confirmada) return fail('Confirme a identificação assistida da agência e conta do CSV');
    validarConta(bank, mapping.agencia ?? '', mapping.conta ?? '');
    const csv = lerCsv(buffer, mapping), fallback = new Map<string, number>();
    const movimentos = csv.rows.map((r, i) => {
        const field = (name: string) => r[mapping.colunas[name]] ?? '';
        const value = field('valor') ? centavos(field('valor'), mapping.decimal) : centavos(field('credito') || '0', mapping.decimal) - Math.abs(centavos(field('debito') || '0', mapping.decimal));
        const m = movimento({ DTPOSTED: dia(field('data'), mapping.data_formato).replace(/-/g, ''), TRNAMT: (value / 100).toFixed(2),
            FITID: field('identificador'), MEMO: field('descricao'), CHECKNUM: field('documento') }, i + 1, fallback);
        m.bruto = r; return m;
    });
    return { movimentos, metadados: { agencia: mapping.agencia, conta: mapping.conta, identificacao: 'assistida', mapeamento: mapping }, alertas: movimentos.some(m => m.revisao) ? ['Registros sem identificador exigem revisão manual; sem deduplicação automática por valor/data'] : [] };
}
export type CartaoImportado = { identidade: string; assinatura: string; estabelecimento: string; data: string; prevista: string | null; status: string;
    bruto_centavos: number | null; liquido_centavos: number | null; mdr_centavos: number | null; antecipacao_centavos: number | null;
    outras_centavos: number | null; taxas_centavos: number | null; nao_discriminada_centavos: number | null;
    bandeira: string; modalidade: string; parcelas: number | null; dados: Record<string, string>; alertas: string[]; revisao: boolean };
export function prazoDiasUteis(value: string) {
    // Limita a contagem para não iterar sobre números arbitrários do CSV.
    const match=/^(ate )?([0-9]{1,4}) dias? (?:util|uteis)$/.exec(normalizar(value));
    const dias=Number(match?.[2]);
    return dias ? {dias, ate:!!match?.[1] && dias>1} : null;
}

// A assinatura legada continua identificando vendas sem ID. Estes dados são
// comparados separadamente, inclusive para arquivos importados antes do mapeamento.
export function prazoNormalizado(value: string) {
    const prazo = normalizar(value);
    const uteis=prazoDiasUteis(prazo);
    if (uteis) return (uteis.ate?'ate ':'')+uteis.dias+(uteis.dias===1?' dia util':' dias uteis');
    if (/^31 dias? cada parcelas?$/.test(prazo)) return '31 dias cada parcela';
    return prazo === '-' ? '' : prazo;
}
export function prazoOriginal(dados: Record<string,string>, coluna?: string) {
    const chave = normalizar(coluna || 'Prazo de recebimento');
    return Object.entries(dados).find(([k])=>normalizar(k)===chave)?.[1] ?? '';
}
export const redeColunas: Record<string, string> = { prazo:'Prazo de recebimento', data: 'data da venda', status: 'status da venda', bruto: 'valor da venda original', atualizado: 'valor da venda atualizado',
    liquido: 'valor líquido', mdr: 'valor MDR', antecipacao: 'valor taxa de recebimento automático', taxas: 'valor total das taxas descontadas (MDR+recebimento automático)',
    identificador: 'ID Transação', tid: 'TID', nsu: 'NSU/CV', autorizacao: 'número da autorização (Auto)', estabelecimento: 'número do estabelecimento',
    bandeira: 'bandeira', modalidade: 'modalidade', parcelas: 'número de parcelas', lote: 'resumo de vendas/número do lote', mdr_percentual: 'taxa MDR' };
export const avisoRateioRede = 'MDR e antecipação estimados pelos percentuais da Rede. Total descontado preservado.';

function percentualRede(texto:string) {
    const partes=/^(\d{1,3})(?:[,.](\d{1,2}))?\s*%$/.exec(texto);
    return partes ? Number(partes[1])*100+Number((partes[2]??'').padEnd(2,'0')) : null;
}

// Calcular depois da assinatura mantém a identidade do arquivo original na reimportação.
function estimarTaxasRede(c:CartaoImportado) {
    const total=c.taxas_centavos;
    if(c.status!=='aprovada' || !total || total<0 || c.mdr_centavos!==0 || c.antecipacao_centavos!==0 ||
        c.outras_centavos || !c.bruto_centavos || !c.liquido_centavos || c.liquido_centavos<0 ||
        c.bruto_centavos-c.liquido_centavos!==total || c.nao_discriminada_centavos!==total ||
        c.alertas.length!==1 || c.alertas[0]!==`Taxas não discriminadas/inconsistentes: ${total} centavos`) return;
    const campos=Object.fromEntries(Object.entries(c.dados).map(([k,v])=>[normalizar(k),v]));
    const mdr=percentualRede(campos['taxa mdr']);
    const antecipacao=percentualRede(campos['taxa de recebimento automatico']);
    if(mdr===null || antecipacao===null) return;
    const soma=mdr+antecipacao;
    if(!soma || soma>10000 || Math.round(c.bruto_centavos*soma/10000)!==total) return;
    c.mdr_centavos=Math.round(total*mdr/soma);
    c.antecipacao_centavos=total-c.mdr_centavos;
    c.nao_discriminada_centavos=0;
    c.alertas=[avisoRateioRede];
    c.revisao=false;
}

function dataRede(value: string) {
    const partes = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?=$|[ T])/.exec(value);
    const iso = partes ? `${partes[3]}-${partes[2].padStart(2, '0')}-${partes[1].padStart(2, '0')}${value.slice(partes[0].length)}` : value;
    if (!/^\d{4}-\d{2}-\d{2}(?:[ T](?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(iso)) {
        return fail(`Data inválida: ${value || '(vazia)'}`);
    }
    return dia(iso);
}

export function importarCartoes(buffer: Buffer, mapping: Mapeamento, formato?: 'rede') {
    const csv = lerCsv(buffer, mapping), fallback = new Map<string, number>();
    const headers = new Map(csv.headers.map(header => [normalizar(header), header]));
    const mappedDate = normalizar(mapping.colunas.data ?? '');
    const saleDateColumn = headers.get(mappedDate) ?? (formato === 'rede' && mappedDate === redeColunas.data
        ? headers.get('data venda') ?? headers.get('data de venda') : undefined);
    if (!saleDateColumn) {
        return fail(formato === 'rede'
            ? 'Coluna de data da venda não encontrada. Confira se o arquivo é um relatório de vendas da Rede. Se o cabeçalho for diferente, use CSV com mapeamento e indique a coluna Data da venda.'
            : 'Coluna de data da venda não encontrada. Confira o campo Data da venda no mapeamento CSV.');
    }
    const linhas: number[] = [];
    let negadas = 0;
    let canceladas = 0;
    const cartoes = csv.rows.flatMap((raw, i): CartaoImportado[] => {
        const row = Object.fromEntries(Object.entries(raw).map(([k, v]) => [normalizar(k), v]));
        const field = (key: string) => {
            const value = row[normalizar(mapping.colunas[key] ?? '')] ?? '';
            // Relatórios de adquirentes usam o traço como marcador de campo não informado.
            // O registro bruto mantém o marcador; valores negativos continuam monetários.
            return value === '-' ? '' : value;
        };
        const statusRaw = normalizar(field('status'));
        if (/negad|denied|recusad/.test(statusRaw)) {
            negadas++;
            return [];
        }
        const status = /^(aprovada|aprovado|approved|paga|pago|liquidada)$/.test(statusRaw) ? 'aprovada' : /chargeback/.test(statusRaw) ? 'chargeback' : /cancel|estorn|reembols/.test(statusRaw) ? 'cancelada' : 'revisao';
        const parseField = <T>(column: string, parse: () => T) => {
            try { return parse(); }
            catch (e) {
                if (!(e instanceof SettlementError)) throw e;
                return fail(`Linha ${i + 2 + (mapping.cabecalho ?? 0)}, coluna "${column}": ${e.message}`);
            }
        };
        const parseDate = (value: string) => formato === 'rede' ? dataRede(value) : dia(value, mapping.data_formato);
        const amount = (key: string) => {
            const value = field(key);
            if (value === '') return null;
            return parseField(mapping.colunas[key], () => centavos(value, mapping.decimal));
        };
        const data = parseField(saleDateColumn, () => parseDate(raw[saleDateColumn])), estabelecimento = field('estabelecimento');
        if (!estabelecimento) return fail(`Linha ${i + 2}: mapeie o estabelecimento`);
        const bruto = amount('atualizado') ?? amount('bruto'), liquido = amount('liquido'), mdr = amount('mdr'), antecipacao = amount('antecipacao'), outras = amount('outras');
        const total = amount('taxas'); const alertas: string[] = [];
        const prazoCancelado = prazoNormalizado(field('prazo')) === 'cancelado';
        if (status !== 'chargeback' && (status === 'cancelada' || prazoCancelado) &&
            bruto === 0 && [liquido, mdr, antecipacao, outras, total].every(v => v === null || v === 0)) {
            canceladas++;
            return [];
        }
        const componentes = mdr === null && antecipacao === null && outras === null ? null : (mdr ?? 0) + (antecipacao ?? 0) + (outras ?? 0);
        const taxas = total ?? componentes;
        const naoDiscriminada = total !== null ? total - (componentes ?? 0) : null;
        if (status === 'aprovada' && prazoCancelado)
            alertas.push('Prazo cancelado em venda aprovada. Confira o status com a adquirente.');
        if (naoDiscriminada) alertas.push(`Taxas não discriminadas/inconsistentes: ${naoDiscriminada} centavos`);
        if (bruto !== null && liquido !== null && taxas !== null && bruto - taxas !== liquido) alertas.push(`Líquido divergente em ${bruto - taxas - liquido} centavos`);
        if (taxas === null || liquido === null || bruto === null) alertas.push('Informações insuficientes para comprovar retenção e líquido');
        if (field('parcelas') && (!/^\d+$/.test(field('parcelas')) || +field('parcelas') < 1 || +field('parcelas') > 120)) return fail('Número de parcelas inválido');
        const stable = field('identificador') || field('tid') || (field('nsu') && field('autorizacao') ? `${data}:${field('nsu')}:${field('autorizacao')}` : '');
        const normalized = { data, estabelecimento, status, bruto, liquido, mdr, antecipacao, outras, taxas, prevista: field('prevista'), lote: field('lote'), bandeira: field('bandeira'), modalidade: field('modalidade') };
        const assinatura = hash(JSON.stringify(normalized)), occurrence = (fallback.get(assinatura) ?? 0) + 1; fallback.set(assinatura, occurrence);
        if (!stable) alertas.push('Sem identificador estável: revisão obrigatória');
        if (status === 'revisao') alertas.push('Status não reconhecido; mapeie/revise antes de usar como recebível');
        linhas.push(i + 1);
        return [{ identidade: stable ? `id:${stable}` : `sem-id:${assinatura}:${occurrence}`, assinatura, estabelecimento, data,
            prevista: field('prevista') ? parseField(mapping.colunas.prevista, () => parseDate(field('prevista'))) : null, status, bruto_centavos: bruto, liquido_centavos: liquido,
            mdr_centavos: mdr, antecipacao_centavos: antecipacao, outras_centavos: outras, taxas_centavos: taxas, nao_discriminada_centavos: naoDiscriminada,
            bandeira: field('bandeira'), modalidade: field('modalidade'), parcelas: field('parcelas') ? +field('parcelas') : null,
            dados: raw, alertas, revisao: alertas.length > 0 || (liquido ?? 0) < 0 || (taxas ?? 0) < 0 }];
    });
    const alertas = ['Sem contrato configurado, a coerência matemática não comprova a taxa contratual. Datas estimadas não comprovam o repasse.'];
    if(formato==='rede') {
        for(const cartao of cartoes) estimarTaxasRede(cartao);
        if(cartoes.some(c=>c.alertas.includes(avisoRateioRede))) alertas.push(avisoRateioRede);
    }
    if (canceladas) alertas.unshift(canceladas === 1 ? '1 venda cancelada sem impacto financeiro será ignorada.' : `${canceladas} vendas canceladas sem impacto financeiro serão ignoradas.`);
    if (negadas) alertas.unshift(negadas === 1 ? '1 venda negada será ignorada.' : `${negadas} vendas negadas serão ignoradas.`);
    return { cartoes, linhas, metadados: { mapeamento: mapping, colunas: csv.headers }, alertas };
}
