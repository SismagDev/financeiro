import { Router, type Response } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { attachCurrentUser, requireRole } from "../middlewares/auth";
import { requireEmpresa } from "../middlewares/empresa";
import { listShape } from "../resources/list.service";
import { optionalBoolean, text } from "../resources/resource";
import { formatarErroZod } from "../utils/zod";
import { definirBaixaVale, listarVales, salvarVale, ValeError } from "./vales.service";

const router = Router();
const write = requireRole("admin", "contador", "comum");
const uuid = z.string().uuid();
const dados = z.object({
    funcionario_id: uuid,
    forma_pagamento_id: uuid.nullable().optional(),
    descricao: text(),
    data_vale: z.string().date(),
    valor: z.number().positive().max(9_999_999_999.99).multipleOf(0.01),
}).strict();
const baixa = z.object({ baixado: z.boolean() }).strict();
const criar = dados.extend({ id: uuid.optional() });
const filtros = z.object({
    ...listShape,
    funcionario_id: uuid.optional(),
    baixado: optionalBoolean,
}).strict();

async function responder(res: Response, status: number, operacao: () => Promise<unknown>) {
    try {
        res.status(status).json(await operacao());
    } catch (error) {
        if (error instanceof ValeError) res.status(error.status).json({ message: error.message });
        else if (error instanceof Error && error.message === "Ordenação inválida") res.status(400).json({ message: error.message });
        else res.status(500).json({ message: "Não foi possível concluir a operação de vales." });
    }
}

router.use(attachCurrentUser, requireEmpresa);
router.get("/", async (req, res) => {
    const parsed = filtros.safeParse(req.query);
    if (!parsed.success) return res.status(400).json(formatarErroZod(parsed.error));
    const { funcionario_id, baixado, ...query } = parsed.data;
    if (query.data_inicial && query.data_final && query.data_inicial > query.data_final)
        return res.status(400).json({ message: "O período inicial deve ser anterior ao final." });
    await responder(res, 200, () => listarVales(query, req.empresaIds ?? [req.empresaId!], { funcionario_id, baixado }));
});
router.post("/", write, async (req, res) => {
    const parsed = criar.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(formatarErroZod(parsed.error));
    const { id = randomUUID(), ...input } = parsed.data;
    await responder(res, 201, () => salvarVale(req.empresaId!, input, id, true));
});
router.patch("/:id", write, async (req, res) => {
    const id = uuid.safeParse(req.params.id);
    if (!id.success) return res.status(400).json(formatarErroZod(id.error));
    const estado = baixa.safeParse(req.body);
    if (estado.success) return responder(res, 200, () => definirBaixaVale(req.empresaId!, id.data, estado.data.baixado));
    const parsed = dados.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(formatarErroZod(parsed.error));
    await responder(res, 200, () => salvarVale(req.empresaId!, parsed.data, id.data, false));
});

export default router;
