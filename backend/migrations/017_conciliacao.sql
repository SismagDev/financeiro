BEGIN;

-- O mesmo nome identifica uma instituição, não uma conta específica.
DO $$ BEGIN
 EXECUTE format('DROP INDEX IF EXISTS %I.bancos_empresa_nome_unique',current_schema());
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS bancos_empresa_nome_sem_conta_unique
 ON bancos (empresa_id, lower(btrim(descricao)))
 WHERE NULLIF(btrim(agencia),'') IS NULL OR NULLIF(btrim(conta),'') IS NULL;
ALTER TABLE bancos ADD COLUMN IF NOT EXISTS codigo_bancario VARCHAR(20);
ALTER TABLE movimentacoes ADD COLUMN IF NOT EXISTS natureza_financeira TEXT NOT NULL DEFAULT 'normal'
 CHECK (natureza_financeira IN ('normal','retencao'));
ALTER TABLE recebimentos ADD COLUMN IF NOT EXISTS natureza_financeira TEXT NOT NULL DEFAULT 'normal'
 CHECK (natureza_financeira IN ('normal','retencao'));

CREATE TABLE IF NOT EXISTS conciliacao_config (
 empresa_id UUID PRIMARY KEY REFERENCES empresas(id), dados JSONB NOT NULL DEFAULT '{}', updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS conciliacao_adquirentes (
 id UUID NOT NULL DEFAULT gen_random_uuid(), empresa_id UUID NOT NULL REFERENCES empresas(id), nome TEXT NOT NULL,
 estabelecimentos JSONB NOT NULL DEFAULT '[]', bancos_destino UUID[] NOT NULL DEFAULT '{}',
 PRIMARY KEY (empresa_id,id), UNIQUE(empresa_id,nome)
);
CREATE TABLE IF NOT EXISTS conciliacao_locais (
 id UUID NOT NULL DEFAULT gen_random_uuid(), empresa_id UUID NOT NULL REFERENCES empresas(id), nome TEXT NOT NULL,
 tipo TEXT NOT NULL CHECK(tipo IN ('banco','fisico','adquirente')), banco_id UUID, adquirente_id UUID,
 abertura_centavos BIGINT, abertura_data TIMESTAMPTZ,
 PRIMARY KEY(empresa_id,id), UNIQUE(empresa_id,banco_id),
 FOREIGN KEY(empresa_id,banco_id) REFERENCES bancos(empresa_id,id),
 FOREIGN KEY(empresa_id,adquirente_id) REFERENCES conciliacao_adquirentes(empresa_id,id),
 CHECK ((tipo='banco')=(banco_id IS NOT NULL)), CHECK((tipo='adquirente')=(adquirente_id IS NOT NULL)),
 CHECK((abertura_centavos IS NULL)=(abertura_data IS NULL))
);
CREATE TABLE IF NOT EXISTS conciliacao_anexos (
 id UUID NOT NULL DEFAULT gen_random_uuid(), empresa_id UUID NOT NULL REFERENCES empresas(id), usuario_id UUID NOT NULL,
 categoria TEXT NOT NULL CHECK(categoria IN ('banco','cartao')), banco_id UUID, adquirente_id UUID,
 nome TEXT NOT NULL, hash TEXT NOT NULL, conteudo BYTEA NOT NULL, formato TEXT NOT NULL,
 metadados JSONB NOT NULL, registros INTEGER NOT NULL, novos INTEGER NOT NULL, existentes INTEGER NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), arquivado_em TIMESTAMPTZ,
 PRIMARY KEY(empresa_id,id), UNIQUE(empresa_id,categoria,banco_id,adquirente_id,hash),
 FOREIGN KEY(empresa_id,banco_id) REFERENCES bancos(empresa_id,id),
 FOREIGN KEY(empresa_id,adquirente_id) REFERENCES conciliacao_adquirentes(empresa_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS conciliacao_local_adquirente ON conciliacao_locais(empresa_id,adquirente_id) WHERE tipo='adquirente';
CREATE TABLE IF NOT EXISTS conciliacao_origens (
 empresa_id UUID NOT NULL, recebimento_id UUID NOT NULL, local_id UUID NOT NULL, usuario_id UUID NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY(empresa_id,recebimento_id),
 FOREIGN KEY(recebimento_id,empresa_id) REFERENCES recebimentos(id,empresa_id),
 FOREIGN KEY(empresa_id,local_id) REFERENCES conciliacao_locais(empresa_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS conciliacao_anexos_banco_hash ON conciliacao_anexos(empresa_id,banco_id,hash) WHERE categoria='banco';
CREATE UNIQUE INDEX IF NOT EXISTS conciliacao_anexos_cartao_hash ON conciliacao_anexos(empresa_id,adquirente_id,hash) WHERE categoria='cartao';
CREATE TABLE IF NOT EXISTS conciliacao_movimentos (
 id UUID NOT NULL DEFAULT gen_random_uuid(), empresa_id UUID NOT NULL, banco_id UUID NOT NULL, anexo_id UUID NOT NULL,
 identidade TEXT NOT NULL, assinatura TEXT NOT NULL, data TIMESTAMPTZ NOT NULL, data_original TEXT NOT NULL,
 timestamp_original TIMESTAMPTZ, valor_centavos BIGINT NOT NULL CHECK(valor_centavos<>0),
 descricao TEXT NOT NULL, name_original TEXT, memo_original TEXT, descricao_normalizada TEXT NOT NULL,
 bruto JSONB NOT NULL, revisao BOOLEAN NOT NULL DEFAULT false, ignorado_motivo TEXT,
 PRIMARY KEY(empresa_id,id), UNIQUE(empresa_id,banco_id,identidade),
 FOREIGN KEY(empresa_id,banco_id) REFERENCES bancos(empresa_id,id),
 FOREIGN KEY(empresa_id,anexo_id) REFERENCES conciliacao_anexos(empresa_id,id)
);
CREATE INDEX IF NOT EXISTS conciliacao_movimentos_periodo ON conciliacao_movimentos(empresa_id,data,banco_id);
CREATE TABLE IF NOT EXISTS conciliacao_cartoes (
 id UUID NOT NULL DEFAULT gen_random_uuid(), empresa_id UUID NOT NULL, adquirente_id UUID NOT NULL, anexo_id UUID NOT NULL,
 estabelecimento TEXT NOT NULL, identidade TEXT NOT NULL, assinatura TEXT NOT NULL, data TIMESTAMPTZ NOT NULL,
 prevista TIMESTAMPTZ, status TEXT NOT NULL, bruto_centavos BIGINT, liquido_centavos BIGINT,
 mdr_centavos BIGINT, antecipacao_centavos BIGINT, outras_centavos BIGINT, taxas_centavos BIGINT,
 nao_discriminada_centavos BIGINT, bandeira TEXT, modalidade TEXT, parcelas INTEGER,
 dados JSONB NOT NULL, alertas JSONB NOT NULL, revisao BOOLEAN NOT NULL DEFAULT false,
 PRIMARY KEY(empresa_id,id), UNIQUE(empresa_id,adquirente_id,estabelecimento,identidade),
 FOREIGN KEY(empresa_id,adquirente_id) REFERENCES conciliacao_adquirentes(empresa_id,id),
 FOREIGN KEY(empresa_id,anexo_id) REFERENCES conciliacao_anexos(empresa_id,id)
);
CREATE INDEX IF NOT EXISTS conciliacao_cartoes_periodo ON conciliacao_cartoes(empresa_id,data);
CREATE TABLE IF NOT EXISTS conciliacao_transferencias (
 id UUID NOT NULL DEFAULT gen_random_uuid(), empresa_id UUID NOT NULL, origem_id UUID NOT NULL, destino_id UUID NOT NULL,
 valor_centavos BIGINT NOT NULL CHECK(valor_centavos>0), saida TIMESTAMPTZ NOT NULL, entrada TIMESTAMPTZ,
 historico TEXT NOT NULL, usuario_id UUID NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), estornada_em TIMESTAMPTZ,
 PRIMARY KEY(empresa_id,id), CHECK(origem_id<>destino_id),
 FOREIGN KEY(empresa_id,origem_id) REFERENCES conciliacao_locais(empresa_id,id),
 FOREIGN KEY(empresa_id,destino_id) REFERENCES conciliacao_locais(empresa_id,id)
);
CREATE TABLE IF NOT EXISTS conciliacao_vinculos (
 id UUID NOT NULL DEFAULT gen_random_uuid(), empresa_id UUID NOT NULL, movimento_id UUID NOT NULL,
 movimentacao_id UUID, recebimento_id UUID, cartao_id UUID, transferencia_id UUID,
 valor_centavos BIGINT NOT NULL CHECK(valor_centavos>0), usuario_id UUID NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), desfeito_em TIMESTAMPTZ, motivo TEXT,
 PRIMARY KEY(empresa_id,id), CHECK(num_nonnulls(movimentacao_id,recebimento_id,cartao_id,transferencia_id)=1),
 FOREIGN KEY(empresa_id,movimento_id) REFERENCES conciliacao_movimentos(empresa_id,id),
 FOREIGN KEY(movimentacao_id,empresa_id) REFERENCES movimentacoes(id,empresa_id),
 FOREIGN KEY(recebimento_id,empresa_id) REFERENCES recebimentos(id,empresa_id),
 FOREIGN KEY(empresa_id,cartao_id) REFERENCES conciliacao_cartoes(empresa_id,id),
 FOREIGN KEY(empresa_id,transferencia_id) REFERENCES conciliacao_transferencias(empresa_id,id)
);
CREATE INDEX IF NOT EXISTS conciliacao_vinculos_movimento ON conciliacao_vinculos(empresa_id,movimento_id) WHERE desfeito_em IS NULL;
CREATE TABLE IF NOT EXISTS conciliacao_rejeicoes (
 empresa_id UUID NOT NULL,movimento_id UUID NOT NULL,alvo_id UUID NOT NULL,origem TEXT NOT NULL,usuario_id UUID NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(empresa_id,movimento_id,alvo_id,origem),FOREIGN KEY(empresa_id,movimento_id) REFERENCES conciliacao_movimentos(empresa_id,id)
);
CREATE INDEX IF NOT EXISTS conciliacao_vinculos_baixa ON conciliacao_vinculos(empresa_id,movimentacao_id,recebimento_id) WHERE desfeito_em IS NULL;
CREATE TABLE IF NOT EXISTS conciliacao_repasses (
 empresa_id UUID NOT NULL, vinculo_id UUID NOT NULL, transferencia_id UUID NOT NULL,
 PRIMARY KEY(empresa_id,vinculo_id),UNIQUE(empresa_id,transferencia_id),
 FOREIGN KEY(empresa_id,vinculo_id) REFERENCES conciliacao_vinculos(empresa_id,id),
 FOREIGN KEY(empresa_id,transferencia_id) REFERENCES conciliacao_transferencias(empresa_id,id)
);
CREATE TABLE IF NOT EXISTS conciliacao_taxas (
 id UUID NOT NULL DEFAULT gen_random_uuid(), empresa_id UUID NOT NULL, cartao_id UUID NOT NULL, categoria TEXT NOT NULL,
 valor_centavos BIGINT NOT NULL CHECK(valor_centavos>0), lancamento_id UUID NOT NULL, movimentacao_id UUID,
 PRIMARY KEY(empresa_id,id), UNIQUE(empresa_id,cartao_id,categoria),
 FOREIGN KEY(empresa_id,cartao_id) REFERENCES conciliacao_cartoes(empresa_id,id),
 FOREIGN KEY(lancamento_id,empresa_id) REFERENCES lancamentos(id,empresa_id),
 FOREIGN KEY(movimentacao_id,empresa_id) REFERENCES movimentacoes(id,empresa_id)
);
CREATE TABLE IF NOT EXISTS conciliacao_auditoria (
 id UUID NOT NULL DEFAULT gen_random_uuid(), empresa_id UUID NOT NULL REFERENCES empresas(id), usuario_id UUID NOT NULL,
 operacao TEXT NOT NULL, dados JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY(empresa_id,id)
);
-- Travas e validações também no banco: não dependem do frontend nem de uma instância Node.
CREATE OR REPLACE FUNCTION conciliacao_validar_vinculo() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE m conciliacao_movimentos; limite BIGINT; usado BIGINT; banco UUID; sentido INTEGER; destino UUID;
BEGIN
 IF TG_OP='UPDATE' THEN
   IF (to_jsonb(NEW)-'desfeito_em'-'motivo') IS DISTINCT FROM (to_jsonb(OLD)-'desfeito_em'-'motivo') OR OLD.desfeito_em IS NOT NULL
     THEN RAISE EXCEPTION 'Vínculo imutável; use a reversão auditada'; END IF;
   RETURN NEW;
 END IF;
 SELECT * INTO m FROM conciliacao_movimentos WHERE empresa_id=NEW.empresa_id AND id=NEW.movimento_id FOR UPDATE;
 IF NOT FOUND OR m.ignorado_motivo IS NOT NULL OR m.revisao THEN RAISE EXCEPTION 'Movimento indisponível ou com identidade pendente de revisão'; END IF;
 SELECT COALESCE(SUM(valor_centavos),0) INTO usado FROM conciliacao_vinculos WHERE empresa_id=NEW.empresa_id AND movimento_id=m.id AND desfeito_em IS NULL;
 IF usado+NEW.valor_centavos>abs(m.valor_centavos) THEN RAISE EXCEPTION 'Movimento já alocado'; END IF;
 sentido:=CASE WHEN m.valor_centavos>0 THEN 1 ELSE -1 END;
 IF NEW.movimentacao_id IS NOT NULL OR NEW.recebimento_id IS NOT NULL THEN
   IF NEW.movimentacao_id IS NOT NULL THEN
     SELECT round(s.valor*100)::bigint,fp.banco_id INTO limite,banco FROM movimentacoes s JOIN formas_pagamento fp ON fp.empresa_id=s.empresa_id AND fp.id=s.forma_pagamento_id
       WHERE s.empresa_id=NEW.empresa_id AND s.id=NEW.movimentacao_id AND s.natureza_financeira='normal' FOR UPDATE OF s;
     IF sentido<>-1 THEN RAISE EXCEPTION 'Sentido incompatível'; END IF;
   ELSE
     SELECT round(s.valor*100)::bigint,fp.banco_id INTO limite,banco FROM recebimentos s JOIN formas_pagamento fp ON fp.empresa_id=s.empresa_id AND fp.id=s.forma_pagamento_id
       WHERE s.empresa_id=NEW.empresa_id AND s.id=NEW.recebimento_id AND s.natureza_financeira='normal'
         AND NOT EXISTS(SELECT 1 FROM conciliacao_origens o WHERE o.empresa_id=s.empresa_id AND o.recebimento_id=s.id) FOR UPDATE OF s;
     IF sentido<>1 THEN RAISE EXCEPTION 'Sentido incompatível'; END IF;
   END IF;
   IF banco IS DISTINCT FROM m.banco_id OR limite IS NULL THEN RAISE EXCEPTION 'Baixa incompatível com banco/empresa'; END IF;
   SELECT COALESCE(SUM(valor_centavos),0) INTO usado FROM conciliacao_vinculos WHERE empresa_id=NEW.empresa_id AND desfeito_em IS NULL
      AND (movimentacao_id=NEW.movimentacao_id OR recebimento_id=NEW.recebimento_id);
 ELSIF NEW.cartao_id IS NOT NULL THEN
   SELECT liquido_centavos INTO limite FROM conciliacao_cartoes WHERE empresa_id=NEW.empresa_id AND id=NEW.cartao_id AND status='aprovada' AND NOT revisao FOR UPDATE;
   IF sentido<>1 OR limite IS NULL THEN RAISE EXCEPTION 'Recebível em revisão ou incompatível'; END IF;
   IF NOT EXISTS (SELECT 1 FROM conciliacao_cartoes c JOIN conciliacao_adquirentes a ON a.empresa_id=c.empresa_id AND a.id=c.adquirente_id
      WHERE c.empresa_id=NEW.empresa_id AND c.id=NEW.cartao_id AND m.banco_id=ANY(a.bancos_destino)) THEN RAISE EXCEPTION 'Configure o banco de destino da adquirente'; END IF;
   SELECT COALESCE(SUM(valor_centavos),0) INTO usado FROM conciliacao_vinculos WHERE empresa_id=NEW.empresa_id AND cartao_id=NEW.cartao_id AND desfeito_em IS NULL;
 ELSE
   SELECT valor_centavos,CASE WHEN sentido=-1 THEN origem_id ELSE destino_id END INTO limite,destino
     FROM conciliacao_transferencias WHERE empresa_id=NEW.empresa_id AND id=NEW.transferencia_id FOR UPDATE;
   SELECT banco_id INTO banco FROM conciliacao_locais WHERE empresa_id=NEW.empresa_id AND id=destino;
   IF banco IS DISTINCT FROM m.banco_id OR limite IS NULL THEN RAISE EXCEPTION 'Ponta de transferência incompatível'; END IF;
   SELECT COALESCE(SUM(v.valor_centavos),0) INTO usado FROM conciliacao_vinculos v JOIN conciliacao_movimentos x ON x.empresa_id=v.empresa_id AND x.id=v.movimento_id
     WHERE v.empresa_id=NEW.empresa_id AND v.transferencia_id=NEW.transferencia_id AND v.desfeito_em IS NULL AND sign(x.valor_centavos)=sentido;
 END IF;
 IF usado+NEW.valor_centavos>limite THEN RAISE EXCEPTION 'Valor acima do saldo disponível'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER conciliacao_vinculo_check BEFORE INSERT OR UPDATE ON conciliacao_vinculos FOR EACH ROW EXECUTE FUNCTION conciliacao_validar_vinculo();

CREATE OR REPLACE FUNCTION conciliacao_proteger_baixa() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM conciliacao_vinculos WHERE empresa_id=OLD.empresa_id AND desfeito_em IS NULL AND
    (movimentacao_id=OLD.id OR recebimento_id=OLD.id)) OR EXISTS(SELECT 1 FROM conciliacao_taxas WHERE empresa_id=OLD.empresa_id AND movimentacao_id=OLD.id)
    OR (TG_TABLE_NAME='recebimentos' AND EXISTS(SELECT 1 FROM conciliacao_origens WHERE empresa_id=OLD.empresa_id AND recebimento_id=OLD.id)) THEN
   RAISE EXCEPTION 'Baixa conciliada ou retenção: desfaça a operação de origem antes de alterar';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER conciliacao_proteger_movimentacao BEFORE UPDATE OR DELETE ON movimentacoes FOR EACH ROW EXECUTE FUNCTION conciliacao_proteger_baixa();
CREATE OR REPLACE TRIGGER conciliacao_proteger_recebimento BEFORE UPDATE OR DELETE ON recebimentos FOR EACH ROW EXECUTE FUNCTION conciliacao_proteger_baixa();
CREATE OR REPLACE FUNCTION conciliacao_proteger_forma() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.banco_id IS DISTINCT FROM OLD.banco_id AND (
 EXISTS(SELECT 1 FROM movimentacoes m JOIN conciliacao_vinculos v ON v.empresa_id=m.empresa_id AND v.movimentacao_id=m.id AND v.desfeito_em IS NULL WHERE m.empresa_id=OLD.empresa_id AND m.forma_pagamento_id=OLD.id)
 OR EXISTS(SELECT 1 FROM recebimentos r JOIN conciliacao_vinculos v ON v.empresa_id=r.empresa_id AND v.recebimento_id=r.id AND v.desfeito_em IS NULL WHERE r.empresa_id=OLD.empresa_id AND r.forma_pagamento_id=OLD.id)
 OR EXISTS(SELECT 1 FROM movimentacoes WHERE empresa_id=OLD.empresa_id AND forma_pagamento_id=OLD.id AND natureza_financeira='retencao')) THEN
 RAISE EXCEPTION 'Forma de pagamento possui conciliações ou retenções; banco não pode ser alterado'; END IF; RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER conciliacao_proteger_forma_check BEFORE UPDATE ON formas_pagamento FOR EACH ROW EXECUTE FUNCTION conciliacao_proteger_forma();
COMMIT;
