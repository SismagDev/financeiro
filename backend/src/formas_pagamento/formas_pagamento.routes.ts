import { z } from "zod";
import { createResourceRouter, filterText, optionalBoolean, strictObject, uuidField } from "../resources/resource";

const tipo = z.enum(["dinheiro", "pix", "debito", "credito", "boleto", "transferencia", "outro"]);
const apelido = z.string().trim().max(200).transform(value => value || null).nullable().optional();
const schema = {
    table: "formas_pagamento",
    fields: ["descricao", "tipo", "banco_id", "ativo"],
    searchFields: ["descricao"],
    create: strictObject({ descricao: apelido, tipo, banco_id: uuidField, ativo: z.boolean().optional() }),
    patch: strictObject({ descricao: apelido, tipo: tipo.optional(), banco_id: uuidField, ativo: optionalBoolean }),
    filter: strictObject({ descricao: filterText(), tipo: tipo.optional(), banco_id: uuidField, ativo: optionalBoolean }),
    relations: { banco_id: "bancos" },
};

export default createResourceRouter(schema);
