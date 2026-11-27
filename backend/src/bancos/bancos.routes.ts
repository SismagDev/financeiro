import { z } from "zod";
import { createResourceRouter, filterText, optionalBoolean, optionalText, strictObject, text } from "../resources/resource";

const bankNumber = z.string().trim().max(100).transform(value => value || null).nullable().optional();

const schema = {
    table: "bancos",
    fields: ["descricao", "agencia", "conta", "codigo_bancario", "ativo"],
    searchFields: ["descricao"],
    create: strictObject({ descricao: text(), agencia: bankNumber, conta: bankNumber, codigo_bancario: z.string().trim().max(20).nullable().optional(), ativo: z.boolean().optional() }),
    patch: strictObject({ descricao: optionalText(), agencia: bankNumber, conta: bankNumber, codigo_bancario: z.string().trim().max(20).nullable().optional(), ativo: optionalBoolean }),
    filter: strictObject({ descricao: filterText(), ativo: optionalBoolean }),
    uniqueConflictMessages: {
        bancos_empresa_nome_sem_conta_unique: "Informe agência e conta para cadastrar outra conta da mesma instituição.",
        bancos_empresa_nome_unique: "Já existe um banco com esse nome nesta empresa.",
        bancos_empresa_agencia_conta_unique: "Já existe um banco com essa agência e conta nesta empresa.",
    },
};

export default createResourceRouter(schema);
