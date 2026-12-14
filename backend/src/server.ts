import "dotenv/config";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";

import session from "express-session";
import connectPgSimple from "connect-pg-simple";

import authRoutes from "./auth/auth.routes";
import empresaRoutes from "./empresas/empresas.routes";
import pessoasRoutes from "./pessoas/pessoas.routes";
import funcionariosRoutes from "./funcionarios/funcionarios.routes";
import valesRoutes from "./funcionarios/vales.routes";
import bancosRoutes from "./bancos/bancos.routes";
import formasPagamentoRoutes from "./formas_pagamento/formas_pagamento.routes";
import lancamentosRoutes from "./lancamentos/lancamentos.routes";
import planosContasRoutes from "./planos_contas/planos_contas.routes";
import movimentacoesRoutes from "./movimentacoes/movimentacoes.routes";
import recebimentosRoutes from "./recebimentos/recebimentos.routes";
import caixaRoutes from "./caixa/caixa.routes";
import tiposCaixaDiarioRoutes from "./caixa/tipos-caixa-diario.routes";
import adminRoutes from "./admin/admin.routes";
import importacaoRoutes from "./importacao/importacao.routes";
import conciliacaoRoutes from "./conciliacao/conciliacao.routes";

import { pool } from "./db";
import { AUTH_COOKIE_NAME, SESSION_MAX_AGE_MS } from "./auth/auth.constants";

const port = process.env.PORT || 3000;
const isProduction = process.env.NODE_ENV === "production";
const sessionSecret = process.env.SESSION_SECRET;

if (!sessionSecret || sessionSecret.length < 32) {
    throw new Error("SESSION_SECRET deve existir e ter pelo menos 32 caracteres.");
}
const validatedSessionSecret = sessionSecret as string;

const app = express();

async function startServer() {
    const PgSession = connectPgSimple(session);

    app.set("trust proxy", process.env.TRUST_PROXY === "true");
    app.disable("x-powered-by");
    app.use((_req, res, next) => {
        res.setHeader("Cache-Control", "private, no-store");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("X-Frame-Options", "DENY");
        next();
    });

    const allowedOrigin = (origin: string) => origin === process.env.FRONTEND_URL ||
        (!isProduction && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin));
    app.use(cors({ origin: (origin, cb) => cb(null, !origin || allowedOrigin(origin)), credentials: true }));
    app.use((req, res, next) => {
        const origin = req.get("origin");
        if (origin && !["GET", "HEAD", "OPTIONS"].includes(req.method) && !allowedOrigin(origin) &&
            origin !== req.protocol + "://" + req.get("host")) {
            return res.status(403).json({ message: "Origem não autorizada" });
        }
        next();
    });

    app.use("/importacao/access", express.json({ limit: "12mb" }));
    app.use("/conciliacao/importar", express.json({ limit: "8mb" }));
    app.use("/importacao/caixa-diario", express.json({ limit: "12mb" }));
    app.use(express.json({ limit: "100kb" }));
    app.use(cookieParser());

    app.use(
        session({
            name: AUTH_COOKIE_NAME,
            store: new PgSession({
                pool,
                tableName: "user_sessions",
                createTableIfMissing: true,
            }),
            secret: validatedSessionSecret,
            resave: false,
            saveUninitialized: false,
            rolling: true,
            cookie: {
                httpOnly: true,
                secure: isProduction,
                sameSite: "lax",
                maxAge: SESSION_MAX_AGE_MS,
            },
        }),
    );

    app.use("/auth", authRoutes);
    app.use("/empresas", empresaRoutes);
    app.use("/pessoas", pessoasRoutes);
    app.use("/funcionarios", funcionariosRoutes);
    app.use("/vales", valesRoutes);
    app.use("/bancos", bancosRoutes);
    app.use("/formas-pagamento", formasPagamentoRoutes);
    app.use("/lancamentos", lancamentosRoutes);
    app.use("/planos-contas", planosContasRoutes);
    app.use("/lancamento", lancamentosRoutes);
    app.use("/movimentacoes", movimentacoesRoutes);
    app.use("/recebimentos", recebimentosRoutes);
    app.use("/caixa", caixaRoutes);
    app.use("/tipos-caixa-diario", tiposCaixaDiarioRoutes);
    app.use("/admin", adminRoutes);
    app.use("/importacao", importacaoRoutes);
    app.use("/conciliacao", conciliacaoRoutes);

    app.get("/health", (_req, res) => {
        res.status(200).json({ status: "ok" });
    });

    app.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
        if (res.headersSent) return next(error);
        const status = error && typeof error === "object" && "status" in error ? error.status : null;
        if (status === 413) return res.status(413).json({ message: "Conteúdo acima do limite permitido" });
        if (typeof status === "number" && status >= 400 && status < 500)
            return res.status(status).json({ message: "Requisição inválida" });
        res.status(500).json({ message: "Erro interno ao processar a solicitação" });
    });

    // Warmup banco de dados
    await pool.query("SELECT 1");

    app.listen(Number(port), "0.0.0.0", () => {
        console.log("🔥 Backend rodando na porta " + port + " (0.0.0.0)");
    });
}

startServer();

export default app;
