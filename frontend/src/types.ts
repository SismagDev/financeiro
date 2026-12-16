export type Row = Record<string, string | number | boolean | null | undefined>
export type ListMeta = { total: number; pagina: number; paginas: number; pagar?: number; receber?: number; pago?: number; recebido?: number; movimento?: number; saldo_anterior?: number; sem_vinculo?: number }
export type ComboboxOption = [value: string, label: string, cells?: string[]]
export type ComboboxColumn = { label: string; weight: number }
export type OptionLoader = (source: string, query: string, page: number) => Promise<{ options: ComboboxOption[]; hasMore: boolean; columns?: ComboboxColumn[] }>
export type Company = { id: string; nome: string; identificador?: string | null; cnpj?: string; caixa_data_inicio?: string | null; data_inicio_conciliacao?: string | null; contas_modo_valor?: "total" | "parcela"; vencimento_dias_urgente?: number; vencimento_dias_atencao?: number; avisar_contas_vencidas?: boolean; perfil: string; licenca_expira_em?: string | null; licenca_status?: "ativa" | "vencida" }
export type User = { id: string; nome?: string; email: string; role: string }
export type Field = { name: string; label: string; icon?: string; type?: string; required?: boolean; options?: [string, string][]; source?: string; wide?: boolean; maxLength?: number }
export type Resource = { key: string; title: string; endpoint: string; singular: string; icon: string; fields: Field[]; columns: [string, string][] }
