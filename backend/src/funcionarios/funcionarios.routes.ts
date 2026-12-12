import { z } from "zod";
import { createResourceRouter, optionalBoolean, strictObject, text } from "../resources/resource";

const cpf = z.string().trim().regex(/^(?:\d{11}|\d{3}\.\d{3}\.\d{3}-\d{2})$/, "Informe um CPF com 11 dígitos").nullable().optional();
const dados = { nome: text(), cpf, contato: text(100).nullable().optional(), ativo: z.boolean().optional() };

export default createResourceRouter({
    table: "funcionarios",
    fields: ["nome", "cpf", "contato", "ativo"],
    create: strictObject({ ...dados, ativo: dados.ativo.transform(() => true) }),
    patch: strictObject(dados).partial(),
    filter: strictObject({ ativo: optionalBoolean }),
});
