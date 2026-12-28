import { z } from 'zod';
const uuid = z.string().uuid();
const cents = z.number().int().positive().max(999999999999);
export const mappingSchema = z.object({ delimitador: z.enum([';', ',', '\t']).optional(), encoding: z.enum(['utf-8','windows-1252']).optional(),
    cabecalho: z.number().int().min(0).max(100).optional(), decimal: z.enum([',','.']).optional(), data_formato: z.enum(['iso','br']).optional(),
    colunas: z.record(z.string().max(80), z.string().max(200)), agencia: z.string().max(100).optional(), conta: z.string().max(100).optional(), identificacao_confirmada: z.boolean().optional() }).strict();
export const importSchema = z.object({ categoria: z.enum(['banco','cartao']), banco_id: uuid.optional(), adquirente_id: uuid.optional(),
    nome: z.string().trim().min(1).max(200), arquivo: z.string().min(4).max(7000000).regex(/^[A-Za-z0-9+/]+={0,2}$/),
    formato: z.enum(['ofx','csv','rede']), mapeamento: mappingSchema.optional(), resolucoes: z.record(z.string().regex(/^\d+$/),z.enum(['novo','existente'])).optional(), confirmar: z.boolean().default(false), previa_hash: z.string().length(64).optional() }).strict()
    .refine(v => v.categoria === 'banco' ? !!v.banco_id && !v.adquirente_id && v.formato !== 'rede' : !!v.adquirente_id && !v.banco_id && v.formato !== 'ofx', 'Selecione uma conta bancária ou adquirente compatível');
export type ImportInput = z.infer<typeof importSchema>;
export const listSchema = z.object({ de: z.string().date().optional(), ate: z.string().date().optional(), bancos: z.string().max(5000).optional(),
    financeiro_periodo: z.enum(['automatico','personalizado']).default('automatico'),
    financeiro_de: z.string().date().optional(), financeiro_ate: z.string().date().optional(),
    financeiro_tipo: z.enum(['receber','pagar']).optional(),
    busca_extrato: z.string().trim().max(200).optional(),
    busca_financeiro: z.string().trim().max(200).optional(),
    busca_recebiveis: z.string().trim().max(200).optional(),
    previa_cartoes: z.literal('1').optional(),
    previa_banco: z.literal('1').optional(),
    modo: z.enum(['banco','cartoes']).default('banco'),
    busca: z.string().trim().max(200).default(''), status: z.enum(['pendentes','conciliados','todos']).default('pendentes'),
    modalidade: z.string().trim().min(1).optional(),
    bandeira: z.string().trim().min(1).optional(),
    estabelecimento: z.string().trim().min(1).optional(),
    pagina: z.coerce.number().int().min(1).max(100000).default(1) }).strict()
    .refine(v => !v.de || !v.ate || v.de <= v.ate, 'Período inválido')
    .refine(v => !v.financeiro_de || !v.financeiro_ate || v.financeiro_de <= v.financeiro_ate, 'Período dos registros do Financeiro inválido');
export type ListInput = z.infer<typeof listSchema>;
export const allocationSchema = z.object({ movimento_id: uuid, valor_centavos: cents,
    movimentacao_id: uuid.optional(), recebimento_id: uuid.optional(), cartao_id: uuid.optional(), transferencia_id: uuid.optional() }).strict()
    .refine(v => [v.movimentacao_id,v.recebimento_id,v.cartao_id,v.transferencia_id].filter(Boolean).length === 1, 'Selecione exatamente um destino');
export const automaticLinkSchema = z.object({
    filtros: listSchema,
    minimo: z.number().int().min(80),
    previa: z.string().length(64),
}).strict();
export const linkSchema = z.union([
    z.object({ alocacoes: z.array(allocationSchema).min(1).max(100),
        revisao_cartoes:listSchema.refine(f=>f.modo==='cartoes').optional() }).strict(),
    automaticLinkSchema,
]);
export const quickSchema = z.object({ movimento_id: uuid, lancamento_id: uuid.optional(), descricao: z.string().trim().min(1).max(250),
    vencimento: z.string().date(), forma_pagamento_id: uuid, plano_conta_id: uuid.optional(), pessoa_id: uuid.optional(),
    num_doc: z.string().max(100).optional(), observacoes: z.string().max(5000).optional(), valor_centavos: cents.optional() }).strict();
export const reverseSchema = z.object({ motivo: z.string().trim().min(5).max(1000) }).strict();
export const cardReviewSchema=z.object({motivo:z.string().trim().min(5).max(1000),prevista:z.string().date().optional(),
    bruto_centavos:z.number().int().nonnegative().max(999999999999).optional(),liquido_centavos:z.number().int().nonnegative().max(999999999999).optional(),
    taxas_centavos:z.number().int().nonnegative().max(999999999999).optional(),mdr_centavos:z.number().int().nonnegative().max(999999999999).optional(),
    antecipacao_centavos:z.number().int().nonnegative().max(999999999999).optional(),outras_centavos:z.number().int().nonnegative().max(999999999999).optional()}).strict();
export const transferSchema = z.object({ origem_id: uuid, destino_id: uuid, valor_centavos: cents, saida: z.string().date(), entrada: z.string().date().optional(),
    historico: z.string().trim().min(3).max(500), movimentos: z.array(uuid).max(2).default([]) }).strict().refine(v => v.origem_id !== v.destino_id, 'Origem e destino devem ser diferentes');
const openingCents = z.number().int().min(-999999999999).max(999999999999);
export const acquirerSchema = z.object({ nome: z.string().trim().min(2).max(100), bancos_destino: z.array(uuid).max(100), estabelecimentos: z.array(z.string().max(100)).max(100).default([]),
    abertura: z.object({ valor_centavos: openingCents, data: z.string().date() }).strict().nullable().optional() }).strict();
export const localSchema = z.object({ nome: z.string().trim().min(2).max(100), tipo: z.enum(['banco','fisico','adquirente']), banco_id: uuid.optional(), adquirente_id: uuid.optional(),
    abertura_centavos: openingCents.optional(), abertura_data: z.string().date().optional() }).strict()
    .refine(v => (v.tipo === 'banco') === !!v.banco_id && (v.tipo === 'adquirente') === !!v.adquirente_id && (v.abertura_centavos === undefined) === !v.abertura_data, 'Identifique o local e a abertura corretamente');
export const feeSchema = z.object({ cartoes: z.array(uuid).min(1).max(500), plano_conta_id: uuid,
    planos: z.object({ mdr: uuid.optional(), antecipacao: uuid.optional(), outras: uuid.optional(), nao_discriminada: uuid.optional() }).strict().optional(),
    retencao_confirmada: z.boolean(), agrupamento: z.enum(['diario','mensal']).default('diario') }).strict();
export const bandeirasRedePadrao = { mastercard: ['MAST', 'MASTER', 'MASTERCARD'], visa: ['VISA'] };
const siglasBandeira = z.array(z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,20}$/, 'Use siglas com até 20 letras ou números')).max(20);
const bandeirasRedeSchema = z.object({ mastercard: siglasBandeira, visa: siglasBandeira }).strict()
    .refine(v => !v.mastercard.some(sigla => v.visa.includes(sigla)), 'A mesma sigla não pode identificar duas bandeiras');
export type BandeirasRede = z.infer<typeof bandeirasRedeSchema>;

export const settingsSchema = z.object({ dias_tolerancia: z.number().int().min(0).max(30).default(3), tolerancia_centavos: z.number().int().min(0).max(100).default(1),
    data_inicio_conciliacao: z.string().date().nullable().optional(),
    plano_taxas_id: uuid.optional(),
    bandeiras_rede: bandeirasRedeSchema.default(bandeirasRedePadrao),
    confirmar_lote: z.boolean().default(false), mapeamentos: z.record(z.string().max(100), mappingSchema).default({}),
    contratos: z.array(z.object({ adquirente_id: uuid, estabelecimento: z.string().max(100).optional(), bandeira: z.string().max(100), modalidade: z.string().max(100),
        parcelas_min: z.number().int().min(1).max(120), parcelas_max: z.number().int().min(1).max(120), inicio: z.string().date(), fim: z.string().date(),
        mdr_percentual: z.number().min(0).max(100) }).strict().refine(v => v.inicio <= v.fim && v.parcelas_min <= v.parcelas_max, 'Vigência/faixa inválida')).max(500).default([]) }).strict();
