import { Client } from 'pg';
import { db } from '@/server/db';

const CACHE_TTL_MS = 5 * 60 * 1000;
let placasCache: Set<string> | null = null;
let placasCacheUpdatedAt = 0;

function normalizePlaca(raw: string): string {
    return raw.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().substring(0, 7);
}

export async function getPlacaAtivaSascar(placaProg: string, placaMob: string, reboque: string): Promise<string> {
    const agora = Date.now();
    if (!placasCache || agora - placasCacheUpdatedAt >= CACHE_TTL_MS) {
        const novoSet = new Set<string>();

        // 1. Placas definitivas na Torre (inclui veículos Trucks Control tc_* e Sascar já sincronizados)
        try {
            const veiculosTorre = await db.veiculo.findMany({
                where: { NOT: { id: { startsWith: "temp_" } } },
                select: { placa: true },
            });
            for (const v of veiculosTorre) {
                const p = normalizePlaca(v.placa);
                if (p.length === 7) novoSet.add(p);
            }
        } catch (e) {
            console.error("Erro ao consultar veículos definitivos na Torre:", e);
        }

        // 2. Placas cadastradas no banco Sascar
        if (process.env.TELEMETRIA_DB_URL) {
            let client: Client | null = null;
            try {
                client = new Client({
                    connectionString: process.env.TELEMETRIA_DB_URL,
                    connectionTimeoutMillis: 3000,
                });
                await client.connect();
                const res = await client.query('SELECT "placa" FROM veiculos_sascar WHERE "placa" IS NOT NULL');
                for (const r of res.rows) {
                    const p = normalizePlaca(String(r.placa));
                    if (p.length === 7) novoSet.add(p);
                }
                await client.end();
            } catch (e) {
                console.error("Erro ao conectar no banco da Sascar para cache de placas (usando placas já em cache/Torre):", e);
                if (client) {
                    try { await client.end(); } catch { /* noop */ }
                }
            }
        }

        placasCache = novoSet;
        placasCacheUpdatedAt = agora;
    }

    const p1 = normalizePlaca(placaProg);
    const p2 = normalizePlaca(placaMob);
    const p3 = normalizePlaca(reboque);

    // Ordem de prioridade definida na regra de negócio: Mobile > Cavalo > Reboque
    if (p2 && placasCache.has(p2)) return p2;
    if (p1 && placasCache.has(p1)) return p1;
    if (p3 && placasCache.has(p3)) return p3;

    // Se nenhum existir, retorna a Placa Mobile como fallback principal, ou Programação se não houver
    return p2 || p1 || "SEMPLACA";
}
