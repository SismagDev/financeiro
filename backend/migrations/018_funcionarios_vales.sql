BEGIN;

CREATE TABLE IF NOT EXISTS funcionarios (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES empresas(id),
    nome VARCHAR(200) NOT NULL,
    cpf VARCHAR(14),
    contato VARCHAR(100),
    ativo BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (empresa_id, id)
);

CREATE TABLE IF NOT EXISTS vales (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES empresas(id),
    funcionario_id UUID NOT NULL,
    forma_pagamento_id UUID,
    descricao VARCHAR(200) NOT NULL,
    data_vale TIMESTAMPTZ NOT NULL,
    valor NUMERIC(12, 2) NOT NULL CHECK (valor > 0),
    baixado_em TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (empresa_id, funcionario_id) REFERENCES funcionarios(empresa_id, id),
    FOREIGN KEY (forma_pagamento_id, empresa_id) REFERENCES formas_pagamento(id, empresa_id)
);

CREATE INDEX IF NOT EXISTS idx_vales_empresa_data ON vales(empresa_id, data_vale DESC);
CREATE INDEX IF NOT EXISTS idx_vales_empresa_funcionario ON vales(empresa_id, funcionario_id);

COMMIT;
