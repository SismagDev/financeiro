import { pool } from "../db";
import { hashPassword, verifyPassword } from "../utils/passwords";
import { AUTH_MESSAGES } from "./auth.constants";
import type { PublicUser, UserRecord } from "./auth.types";

function toPublicUser(user: Pick<UserRecord, "id" | "email" | "nome" | "role" | "ativo">): PublicUser {
    return {
        id: user.id,
        email: user.email,
        nome: user.nome,
        role: user.role,
        ativo: user.ativo,
    };
}

export async function createUserService(
    nome: string,
    email: string,
    password: string,
    role: string,
): Promise<PublicUser> {
    const normalizedEmail = email.toLowerCase().trim();
    const passwordHash = await hashPassword(password);

    const result = await pool.query<Pick<UserRecord, "id" | "email" | "nome" | "role" | "ativo">>(
        `
      insert into users (nome, email, password_hash, role)
      values ($1, $2, $3, $4)
      returning id, nome, email, role, ativo
    `,
        [nome, normalizedEmail, passwordHash, role],
    );

    return toPublicUser(result.rows[0]);
}

export async function authenticateUserService(
    email: string,
    password: string,
    burleAtivo = false,
): Promise<PublicUser | string> {
    const normalizedEmail = email.toLowerCase().trim();

    const result = await pool.query<UserRecord>(
        `
      select id, nome, email, password_hash, role, ativo, created_at
      from users
      where email = $1
      limit 1
    `,
        [normalizedEmail],
    );

    const user = result.rows[0];
    if (!user) return AUTH_MESSAGES.INVALID_CREDENTIALS;

    const ok = await verifyPassword(user.password_hash, password);
    if (!ok) return AUTH_MESSAGES.INVALID_CREDENTIALS;

    if (!user.ativo && !burleAtivo) {
        return AUTH_MESSAGES.USER_INACTIVE;
    }

    return toPublicUser(user);
}

export async function findUserByIdService(id: string): Promise<PublicUser | null> {
    const result = await pool.query<Pick<UserRecord, "id" | "email" | "nome" | "role" | "ativo">>(
        `
      select id, nome, email, role, ativo
      from users
      where id = $1
      limit 1
    `,
        [id],
    );

    const user = result.rows[0];
    if (!user) return null;

    const publicUser = toPublicUser(user);

    return publicUser;
}

export async function deleteUserService(id: string) {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        await client.query("DELETE FROM users WHERE id = $1", [id]);

        await client.query("DELETE FROM user_sessions WHERE sess->'user'->>'id' = $1", [id]);

        await client.query("COMMIT");
    } catch (err) {
        await client.query("ROLLBACK");
        throw err;
    } finally {
        client.release();
    }
}

type UserChanges = Partial<Pick<UserRecord, "nome" | "email" | "password_hash" | "role" | "ativo">>;

export async function persistUserChanges(id: string, data: UserChanges) {
    const keys = (["nome", "email", "password_hash", "role", "ativo"] as const).filter(key => data[key] !== undefined);
    if (!keys.length) return null;
    const assignments = keys.map((key, index) => key + " = $" + (index + 1));
    // Uma única instrução garante que a revogação e a alteração sejam atômicas.
    const revoke = data.password_hash !== undefined || data.ativo === false;
    const result = await pool.query<Omit<UserRecord, "password_hash">>(
        `WITH changed AS (
            UPDATE users SET ${assignments.join(", ")} WHERE id = $${keys.length + 1}
            RETURNING id, nome, email, role, ativo, created_at
        )${revoke ? ", revoked AS (DELETE FROM user_sessions WHERE sess->'user'->>'id' IN (SELECT id::text FROM changed))" : ""}
        SELECT * FROM changed`,
        [...keys.map(key => data[key]), id],
    );
    return result.rows[0] ?? null;
}

export async function updateUserService(id: string, data: Pick<UserChanges, "nome" | "email" | "password_hash">) {
    return (await persistUserChanges(id, data))?.id ?? null;
}
