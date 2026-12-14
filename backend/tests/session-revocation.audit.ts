import assert from "node:assert/strict";
import { pool } from "../src/db";
import { updateUserService } from "../src/auth/auth.service";
import { updateAdminUser } from "../src/admin/admin.service";

async function run() {
    const client = await pool.connect();
    const original = pool.query;
    try {
        await client.query("CREATE TEMP TABLE users (LIKE public.users INCLUDING DEFAULTS)");
        await client.query("CREATE TEMP TABLE user_sessions (sid text PRIMARY KEY, sess json)");
        const { id } = (await client.query("INSERT INTO users (id,nome,email,password_hash,role,ativo) VALUES (gen_random_uuid(),'Teste','teste@audit.invalid','original','comum',true) RETURNING id")).rows[0];
        const session = JSON.stringify({ user: { id } });
        await client.query("INSERT INTO user_sessions VALUES ('a',$1),('b',$1),('outra','{}')", [session]);
        pool.query = client.query.bind(client) as typeof pool.query;
        const count = async () => (await client.query("SELECT sid FROM user_sessions")).rowCount;
        await updateUserService(id, { nome: "Novo" });
        assert.equal(await count(), 3);
        await updateUserService(id, { password_hash: "alterado" });
        assert.equal(await count(), 1);
        await client.query("INSERT INTO user_sessions VALUES ('c',$1)", [session]);
        await client.query("CREATE TEMP TABLE guard (sid text REFERENCES user_sessions(sid))");
        await client.query("INSERT INTO guard VALUES ('c')");
        await assert.rejects(updateAdminUser(id, { ativo: false }), { code: "23503" });
        assert.equal((await client.query("SELECT ativo FROM users")).rows[0].ativo, true);
        assert.equal(await count(), 2);
        console.log("OK: alteração de nome, revogação seletiva e rollback ao falhar a revogação.");
    } finally {
        pool.query = original;
        client.release();
        await pool.end();
    }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
