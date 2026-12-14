import { z } from "zod";

export const adjustmentSchema = z.coerce.number().finite().nonnegative().max(9999999999999.99).multipleOf(0.01);
export const positiveMoney = adjustmentSchema.refine(value => value > 0, "Informe um valor positivo");
export const customInstallmentsSchema = z.array(z.object({
    valor: adjustmentSchema.refine(value => value > 0, "Informe um valor positivo para a parcela"),
    data_vencimento: z.string().date(),
}).strict()).min(1).max(60);
export const settlementConfirmationShape = {
    acrescimo_confirmado: adjustmentSchema.optional(),
    saldo_confirmado: adjustmentSchema.optional(),
};
export type SettlementConfirmation = { acrescimo_confirmado?: number; saldo_confirmado?: number };
export const settlementAdjustmentShape = {
    desconto: adjustmentSchema.optional(),
    acrescimo: adjustmentSchema.optional(),
};
export type SettlementAdjustments = { desconto?: number; acrescimo?: number };
type Amounts = { valor: number | string; desconto?: number | string; acrescimo?: number | string };

export function liquidValue(input: Amounts): number {
    return (Math.round(Number(input.valor) * 100) - Math.round(Number(input.desconto ?? 0) * 100)
        + Math.round(Number(input.acrescimo ?? 0) * 100)) / 100;
}

export function validateLaunchAmounts(input: Amounts) {
    return z.object({ valor: positiveMoney, desconto: adjustmentSchema.default(0), acrescimo: adjustmentSchema.default(0) })
        .refine(value => liquidValue(value) >= 0, { path: ["desconto"], message: "O desconto não pode superar o valor com acréscimo" })
        .parse(input);
}
