import { z } from "zod";
import { createTRPCRouter, protectedProcedure } from "@/server/api/trpc";
import { telemetriaDb } from "@/server/db-telemetria";

// ─── Tipos internos ──────────────────────────────────────────────────────────

interface ManifestoComValorRow {
    id_manifesto: string;
    prev_saida_data: string;
    prev_saida_hora: string | null;
    saida_efetiva_data: string | null;
    saida_efetiva_hora: string | null;
    unidade: string;
    placa: string;
    valor_total: string; // NUMERIC vem como string no node-postgres
    origem: string | null;
    destino: string | null;
    tipo_manifesto: string | null;
    status_id: string | null;
    status_descricao: string | null;
    tipo_operacao: "TRANSFERENCIA" | "COLETA_ENTREGA" | "COLETA" | "ENTREGA";
}

// ─── Router ──────────────────────────────────────────────────────────────────

export const manifestoRouter = createTRPCRouter({

    /**
     * Busca manifestos cuja soma das minutas ultrapassa R$ 140.000,
     * e verifica se há uma viagem registrada no sistema para a mesma
     * placa e data do manifesto.
     *
     * Usa uma única query JOIN (manifesto → manifesto_list → minuta) para
     * calcular o valor total com precisão — evita N+1 e problemas de casting.
     */
    auditoria: protectedProcedure
        .input(z.object({
            data: z.string(), // "yyyy-MM-dd"
        }))
        .query(async ({ ctx, input }) => {

            // ── 1. Query única: busca todos os manifestos do dia com seu valor total ──
            // - Filtra datas inválidas "0000-00-00" com LIKE antes de qualquer cast
            // - Suporta veículos de terceiros (veiculo_terceiro) quando m.veiculo = 0
            // - HAVING > 140000 filtra direto no banco, sem loop no Node
            const manifestosQuery = await telemetriaDb.query<ManifestoComValorRow>(`
                SELECT
                    m.id_manifesto::text                                      AS id_manifesto,
                    LEFT(m.prev_saida_data::text, 10)                         AS prev_saida_data,
                    m.prev_saida_hora::text                                   AS prev_saida_hora,
                    LEFT(m.saida_efetiva_data::text, 10)                      AS saida_efetiva_data,
                    m.saida_efetiva_hora::text                                AS saida_efetiva_hora,
                    COALESCE(u.fantasia,  m.base::text)                       AS unidade,
                    COALESCE(v.placa, t.ve_placa, '—')                        AS placa,
                    COALESCE(SUM(CAST(mn.total_nf_valor AS NUMERIC)), 0)      AS valor_total,
                    COALESCE(ao.aeroporto, u.fantasia)                        AS origem,
                    COALESCE(ad.aeroporto, ud.fantasia, CASE WHEN (m.tipo IN (2, 3, 4) OR m.transf_destino IS NULL OR m.transf_destino = '0') THEN 'Coleta / Entrega Local' ELSE 'Destino não inf.' END) AS destino,
                    mt.tipo                                                   AS tipo_manifesto,
                    m.status::text                                            AS status_id,
                    ms.descricao                                              AS status_descricao,
                    CASE 
                        WHEN m.tipo IN (2, 3, 4) THEN
                            CASE
                                WHEN COUNT(*) FILTER (WHERE ml.tipo = 1) > 0 AND COUNT(*) FILTER (WHERE ml.tipo = 2) > 0 THEN 'COLETA_ENTREGA'
                                WHEN COUNT(*) FILTER (WHERE ml.tipo = 2) > 0 THEN 'COLETA'
                                ELSE 'ENTREGA'
                            END
                        WHEN m.tipo = 1
                          OR (ad.aeroporto IS NOT NULL AND ad.aeroporto != ao.aeroporto) 
                          OR (ud.fantasia IS NOT NULL AND ud.fantasia != u.fantasia)
                          OR (m.transf_destino IS NOT NULL AND m.transf_destino != '0' AND m.transf_destino != m.transf_origem)
                          OR (m.destino IS NOT NULL AND m.destino != 0 AND m.destino != m.base)
                        THEN 'TRANSFERENCIA'
                        ELSE
                            CASE
                                WHEN COUNT(*) FILTER (WHERE ml.tipo = 1) > 0 AND COUNT(*) FILTER (WHERE ml.tipo = 2) > 0 THEN 'COLETA_ENTREGA'
                                WHEN COUNT(*) FILTER (WHERE ml.tipo = 2) > 0 THEN 'COLETA'
                                ELSE 'ENTREGA'
                            END
                    END AS tipo_operacao
                FROM manifesto m
                LEFT JOIN unidades      u  ON u.id_unidade::text   = m.base::text
                LEFT JOIN unidades      ud ON ud.id_unidade::text  = m.destino::text
                LEFT JOIN veiculos      v  ON v.id_veiculo = COALESCE(NULLIF(m.veiculo, 0), NULLIF(m.veiculo_terceiro, 0), NULLIF(m.veiculo_agente, 0))
                LEFT JOIN terceiros     t  ON t.id_terceiro = m.veiculo_terceiro
                LEFT JOIN manifesto_list ml ON ml.id_manifesto::text = m.id_manifesto::text
                LEFT JOIN minuta        mn ON mn.id_minuta::text   = ml.minuta::text
                LEFT JOIN aero          ao ON ao.id_aero::text      = m.transf_origem::text
                LEFT JOIN aero          ad ON ad.id_aero::text      = m.transf_destino::text
                LEFT JOIN manifesto_tipo mt ON mt.id_tipo::text     = m.tipo::text
                LEFT JOIN manifesto_status ms ON ms.id_status::text = m.status::text
                WHERE m.prev_saida_data::text NOT LIKE '0000%'
                  AND LEFT(m.prev_saida_data::text, 10) = $1
                  AND (m.veiculo IS NOT NULL OR m.veiculo_terceiro IS NOT NULL)
                GROUP BY
                    m.id_manifesto, m.prev_saida_data, m.prev_saida_hora,
                    m.saida_efetiva_data, m.saida_efetiva_hora,
                    u.fantasia, ud.fantasia, m.base, m.destino, m.tipo, m.transf_origem, m.transf_destino,
                    v.placa, t.ve_placa,
                    ao.aeroporto, ad.aeroporto, mt.tipo, m.status, ms.descricao
                HAVING COALESCE(SUM(CAST(mn.total_nf_valor AS NUMERIC)), 0) > 140000
                ORDER BY valor_total DESC
            `, [input.data]);

            const manifestos = manifestosQuery.rows;

            if (manifestos.length === 0) {
                return { itens: [], totalManifestos: 0, comAlerta: 0, semAlerta: 0, totalTransferencias: 0, totalColetasEntregas: 0, totalColetas: 0, totalEntregas: 0 };
            }

            // ── 1b. Métricas de minutas/volumes/bipagens (consultas em lote) ──
            // Usa os índices existentes: manifesto_list.id_manifesto, minuta.pkey,
            // historico_volume.manifesto. Evita N+1.
            const idsManifesto = manifestos.map(m => m.id_manifesto);

            // DISTINCT por (manifesto, minuta): a mesma minuta não é contada 2x no mesmo manifesto.
            const minutasVolumesQuery = await telemetriaDb.query<{
                id_manifesto: string; qtd_minutas: string; total_volumes: string;
            }>(`
                SELECT
                    x.id_manifesto::text                         AS id_manifesto,
                    COUNT(*)::text                               AS qtd_minutas,
                    COALESCE(SUM(mn.total_volumes), 0)::text     AS total_volumes
                FROM (
                    SELECT DISTINCT ml.id_manifesto, ml.minuta
                    FROM manifesto_list ml
                    WHERE ml.id_manifesto = ANY($1::bigint[])
                ) x
                LEFT JOIN minuta mn ON mn.id_minuta = x.minuta
                GROUP BY x.id_manifesto
            `, [idsManifesto]);

            // Bipagens: tipo 1 = embarque, tipo 2 = desembarque (volumes distintos).
            const bipagensQuery = await telemetriaDb.query<{
                manifesto: string; embarcados: string; desembarcados: string;
            }>(`
                SELECT
                    hv.manifesto::bigint::text                                        AS manifesto,
                    COUNT(DISTINCT hv.id_volume) FILTER (WHERE hv.tipo = 1)::text AS embarcados,
                    COUNT(DISTINCT hv.id_volume) FILTER (WHERE hv.tipo = 2)::text AS desembarcados
                FROM historico_volume hv
                WHERE hv.manifesto = ANY($1::float8[])
                  AND hv.tipo IN (1, 2)
                GROUP BY hv.manifesto
            `, [idsManifesto]);

            const mapaMinutas = new Map(minutasVolumesQuery.rows.map(r => [r.id_manifesto, r]));
            const mapaBipagens = new Map(bipagensQuery.rows.map(r => [r.manifesto, r]));

            // Status 10 (FINALIZADO / ENCERRADO) e 12 (ENCERRADO) = manifesto finalizado
            const STATUS_FINALIZADOS = new Set(["10", "12"]);

            // ── 2. Verifica viagem no sistema para cada manifesto (em paralelo) ──
            const resultados = await Promise.all(manifestos.map(async (m) => {
                const valorTotal = parseFloat(m.valor_total ?? "0");

                // Monta janela do dia usando a data da saída do manifesto
                const dataParte = m.prev_saida_data; // já vem como "yyyy-MM-dd"
                const inicioDia = new Date(dataParte + "T00:00:00");
                const fimDia = new Date(dataParte + "T23:59:59");

                // Normaliza a placa: o manifesto usa traço (AXW-6H75) mas o sistema pode
                // ter cadastrado sem traço (AXW6H75) — buscamos as duas variantes com OR.
                const placaOriginal = (m.placa ?? "").trim().toUpperCase();
                const placaSemTraco = placaOriginal.replace(/-/g, "").replace(/\s+/g, "");

                // Nova regra: a data do manifesto pode ser qualquer dia DENTRO da viagem.
                // Ex: viagem 08/07→10/07 cobre um manifesto de 09/07 (dia intermediário).
                // Buscamos viagens onde:  prevInicioReal <= fim_do_dia_manifesto
                //                    AND prevFimReal   >= inicio_do_dia_manifesto
                const viagens = placaSemTraco
                    ? await ctx.db.viagem.findMany({
                        where: {
                            veiculo: {
                                OR: [
                                    { placa: placaOriginal },   // ex: AXW-6H75
                                    { placa: placaSemTraco },   // ex: AXW6H75
                                ],
                            },
                            prevInicioReal: { lte: fimDia },    // viagem iniciou antes ou no fim do dia do manifesto
                            prevFimReal: { gte: inicioDia }, // viagem termina após ou no início do dia do manifesto
                        },
                        select: { id: true, rotaDescricao: true, prevInicioReal: true },
                    })
                    : [];

                // Escolher a melhor viagem baseada na origem e destino, usando horário como desempate
                let melhorViagem = null;
                let maxScore = -1;
                let minTimeDiff = Infinity;

                for (const v of viagens) {
                    let score = 0;
                    const rota = (v.rotaDescricao ?? "").toUpperCase();
                    const mOrig = (m.origem ?? "").toUpperCase();
                    const mDest = (m.destino ?? "").toUpperCase();

                    if (mOrig && rota.includes(mOrig)) score++;
                    if (mDest && rota.includes(mDest)) score++;
                    if (mOrig && rota.startsWith(mOrig)) score += 2;
                    if (mDest && rota.endsWith(mDest)) score += 2;

                    let timeDiff = Infinity;
                    if (v.prevInicioReal) {
                        let diffPrev = Infinity;
                        let diffEfetiva = Infinity;

                        if (m.prev_saida_hora && m.prev_saida_data) {
                            const [h, min, s] = m.prev_saida_hora.split(":");
                            const mDate = new Date(m.prev_saida_data + "T00:00:00");
                            mDate.setHours(parseInt(h || "0", 10), parseInt(min || "0", 10), parseInt(s || "0", 10));
                            diffPrev = Math.abs(mDate.getTime() - v.prevInicioReal.getTime());
                        }

                        if (m.saida_efetiva_hora && m.saida_efetiva_data && m.saida_efetiva_data !== '0000-00-00') {
                            const [h, min, s] = m.saida_efetiva_hora.split(":");
                            const mDateEfetiva = new Date(m.saida_efetiva_data + "T00:00:00");
                            mDateEfetiva.setHours(parseInt(h || "0", 10), parseInt(min || "0", 10), parseInt(s || "0", 10));
                            diffEfetiva = Math.abs(mDateEfetiva.getTime() - v.prevInicioReal.getTime());
                        }

                        timeDiff = Math.min(diffPrev, diffEfetiva);
                    }

                    // Se a diferença for maior que 4 horas (14400000 ms), rejeitar a viagem (evita falso positivo)
                    if (timeDiff !== Infinity && timeDiff > 4 * 60 * 60 * 1000) {
                        continue;
                    }

                    if (score > maxScore || (score === maxScore && timeDiff < minTimeDiff)) {
                        maxScore = score;
                        minTimeDiff = timeDiff;
                        melhorViagem = v;
                    }
                }

                const mv = mapaMinutas.get(m.id_manifesto);
                const bp = mapaBipagens.get(m.id_manifesto);
                const finalizado = STATUS_FINALIZADOS.has(m.status_id ?? "");

                return {
                    idManifesto: parseInt(m.id_manifesto, 10),
                    statusManifesto: m.status_descricao ?? "—",
                    finalizado,
                    qtdMinutas: mv ? parseInt(mv.qtd_minutas, 10) : 0,
                    totalVolumes: mv ? parseInt(mv.total_volumes, 10) : 0,
                    volumesEmbarcados: bp ? parseInt(bp.embarcados, 10) : 0,
                    // Desembarque só é considerado se o manifesto estiver finalizado
                    volumesDesembarcados: finalizado ? (bp ? parseInt(bp.desembarcados, 10) : 0) : null,
                    prevSaidaData: dataParte,
                    prevSaidaHora: m.prev_saida_hora ?? null,
                    unidade: m.unidade ?? "—",
                    placa: m.placa ?? "—",
                    origem: m.origem ?? null,
                    destino: m.destino ?? null,
                    tipoManifesto: m.tipo_manifesto ?? "—",
                    tipoOperacao: (m.tipo_operacao as "TRANSFERENCIA" | "COLETA_ENTREGA" | "COLETA" | "ENTREGA") || "TRANSFERENCIA",
                    tipoOperacaoDescricao:
                        m.tipo_operacao === "TRANSFERENCIA"
                            ? "Transferência"
                            : m.tipo_operacao === "COLETA"
                                ? "Coleta"
                                : m.tipo_operacao === "ENTREGA"
                                    ? "Entrega"
                                    : "Coleta e Entrega",
                    valorTotal,
                    temViagem: !!melhorViagem,
                    viagemId: melhorViagem?.id ?? null,
                    status: (melhorViagem ? "OK" : "ALERTA") as "OK" | "ALERTA",
                };
            }));

            // Alertas primeiro, depois por valor decrescente
            resultados.sort((a, b) => {
                if (a.status === "ALERTA" && b.status !== "ALERTA") return -1;
                if (b.status === "ALERTA" && a.status !== "ALERTA") return 1;
                return b.valorTotal - a.valorTotal;
            });

            const comAlerta = resultados.filter(r => r.status === "ALERTA").length;
            const semAlerta = resultados.filter(r => r.status === "OK").length;
            const totalTransferencias = resultados.filter(r => r.tipoOperacao === "TRANSFERENCIA").length;
            const totalColetasEntregas = resultados.filter(r => r.tipoOperacao !== "TRANSFERENCIA").length;
            const totalColetas = resultados.filter(r => r.tipoOperacao === "COLETA" || r.tipoOperacao === "COLETA_ENTREGA").length;
            const totalEntregas = resultados.filter(r => r.tipoOperacao === "ENTREGA" || r.tipoOperacao === "COLETA_ENTREGA").length;

            return {
                itens: resultados,
                totalManifestos: resultados.length,
                comAlerta,
                semAlerta,
                totalTransferencias,
                totalColetasEntregas,
                totalColetas,
                totalEntregas,
            };
        }),

    /**
     * Retorna as últimas datas com manifestos (até 60 dias)
     */
    datasDisponiveis: protectedProcedure.query(async () => {
        const hoje = new Date();
        const sesentaDiasAtras = new Date(hoje.getTime() - 60 * 24 * 60 * 60 * 1000);
        const dataLimite = sesentaDiasAtras.toISOString().split("T")[0]!;

        const result = await telemetriaDb.query<{ data: string }>(`
            SELECT DISTINCT LEFT(prev_chegada_data::text, 10) AS data
            FROM manifesto
            WHERE prev_chegada_data::text NOT LIKE '0000%'
              AND LEFT(prev_chegada_data::text, 10) >= $1
            ORDER BY data DESC
            LIMIT 6
        `, [dataLimite]);

        return result.rows
            .map(r => r.data)
            .filter(d => d && d.length === 10);
    }),

    /**
     * Agrupa manifestos do dia por unidade de destino (transf_destino),
     * vincula cada manifesto à viagem correspondente (placa + janela de data)
     * e retorna as contagens: chegaram (FINALIZADA) e chegando (demais).
     */
    chegadasPorUnidade: protectedProcedure
        .input(z.object({ data: z.string() }))
        .query(async ({ ctx, input }) => {
            const manifestosResult = await telemetriaDb.query<{
                id_manifesto: string;
                placa: string;
                prev_saida_data: string;
                prev_saida_hora: string | null;
                saida_efetiva_data: string | null;
                saida_efetiva_hora: string | null;
                id_aero: string;
                nome_unidade: string;
                origem: string | null;
            }>(`
                SELECT
                    m.id_manifesto::text                                AS id_manifesto,
                    COALESCE(v.placa, m.veiculo::text)                  AS placa,
                    LEFT(m.prev_saida_data::text, 10)                   AS prev_saida_data,
                    m.prev_saida_hora::text                             AS prev_saida_hora,
                    LEFT(m.saida_efetiva_data::text, 10)                AS saida_efetiva_data,
                    m.saida_efetiva_hora::text                          AS saida_efetiva_hora,
                    a.id_aero::text                                     AS id_aero,
                    a.aeroporto                                         AS nome_unidade,
                    ao.aeroporto                                        AS origem
                FROM manifesto m
                LEFT JOIN veiculos v ON v.id_veiculo::text = m.veiculo::text
                JOIN  aero        a ON a.id_aero::text     = m.transf_destino::text
                LEFT JOIN aero    ao ON ao.id_aero::text   = m.transf_origem::text
                WHERE m.prev_chegada_data::text NOT LIKE '0000%'
                  AND LEFT(m.prev_chegada_data::text, 10) = $1
                  AND m.transf_destino IS NOT NULL
                ORDER BY a.aeroporto
            `, [input.data]);

            const resultados = await Promise.all(manifestosResult.rows.map(async (row) => {
                const placaOriginal = (row.placa ?? "").trim().toUpperCase();
                const placaSemTraco = placaOriginal.replace(/-/g, "").replace(/\s+/g, "");
                const dataParte = row.prev_saida_data;
                const inicioDia = new Date(dataParte + "T00:00:00");
                const fimDia = new Date(dataParte + "T23:59:59");

                const viagens = placaSemTraco
                    ? await ctx.db.viagem.findMany({
                        where: {
                            veiculo: { OR: [{ placa: placaOriginal }, { placa: placaSemTraco }] },
                            prevInicioReal: { lte: fimDia },
                            prevFimReal: { gte: inicioDia },
                        },
                        select: { id: true, status: true, rotaDescricao: true, prevInicioReal: true },
                    })
                    : [];

                let melhorViagem = null;
                let maxScore = -1;
                let minTimeDiff = Infinity;

                for (const v of viagens) {
                    let score = 0;
                    const rota = (v.rotaDescricao ?? "").toUpperCase();
                    const rOrig = (row.origem ?? "").toUpperCase();
                    const rDest = (row.nome_unidade ?? "").toUpperCase();

                    if (rOrig && rota.includes(rOrig)) score++;
                    if (rDest && rota.includes(rDest)) score++;
                    if (rOrig && rota.startsWith(rOrig)) score += 2;
                    if (rDest && rota.endsWith(rDest)) score += 2;

                    let timeDiff = Infinity;
                    if (v.prevInicioReal) {
                        let diffPrev = Infinity;
                        let diffEfetiva = Infinity;

                        if (row.prev_saida_hora && row.prev_saida_data) {
                            const [h, min, s] = row.prev_saida_hora.split(":");
                            const mDate = new Date(row.prev_saida_data + "T00:00:00");
                            mDate.setHours(parseInt(h || "0", 10), parseInt(min || "0", 10), parseInt(s || "0", 10));
                            diffPrev = Math.abs(mDate.getTime() - v.prevInicioReal.getTime());
                        }

                        if (row.saida_efetiva_hora && row.saida_efetiva_data && row.saida_efetiva_data !== '0000-00-00') {
                            const [h, min, s] = row.saida_efetiva_hora.split(":");
                            const mDateEfetiva = new Date(row.saida_efetiva_data + "T00:00:00");
                            mDateEfetiva.setHours(parseInt(h || "0", 10), parseInt(min || "0", 10), parseInt(s || "0", 10));
                            diffEfetiva = Math.abs(mDateEfetiva.getTime() - v.prevInicioReal.getTime());
                        }

                        timeDiff = Math.min(diffPrev, diffEfetiva);
                    }

                    if (timeDiff !== Infinity && timeDiff > 4 * 60 * 60 * 1000) {
                        continue;
                    }

                    if (score > maxScore || (score === maxScore && timeDiff < minTimeDiff)) {
                        maxScore = score;
                        minTimeDiff = timeDiff;
                        melhorViagem = v;
                    }
                }

                return { idAero: row.id_aero, nomeUnidade: row.nome_unidade, viagem: melhorViagem };
            }));

            // Agrupa por unidade de destino
            const mapa = new Map<string, {
                idAero: string; nomeUnidade: string;
                total: number; chegaram: number; chegando: number; semViagem: number;
            }>();

            for (const r of resultados) {
                if (!mapa.has(r.idAero)) {
                    mapa.set(r.idAero, { idAero: r.idAero, nomeUnidade: r.nomeUnidade, total: 0, chegaram: 0, chegando: 0, semViagem: 0 });
                }
                const u = mapa.get(r.idAero)!;
                u.total++;
                if (!r.viagem) u.semViagem++;
                else if (r.viagem.status === "FINALIZADA") u.chegaram++;
                else u.chegando++;
            }

            return Array.from(mapa.values())
                .sort((a, b) => a.nomeUnidade.localeCompare(b.nomeUnidade, "pt-BR"));
        }),

    /**
     * Retorna todos os manifestos de um dia cuja unidade de destino é idAero,
     * enriquecidos com a viagem vinculada (placa + janela de data).
     * Também devolve o nome da unidade de destino.
     */
    manifestosPorUnidade: protectedProcedure
        .input(z.object({ idAero: z.string(), data: z.string() }))
        .query(async ({ ctx, input }) => {
            const rows = await telemetriaDb.query<{
                id_manifesto: string;
                placa: string;
                prev_saida_data: string;
                prev_saida_hora: string | null;
                saida_efetiva_data: string | null;
                saida_efetiva_hora: string | null;
                origem: string | null;
                nome_unidade: string | null;
            }>(`
                SELECT
                    m.id_manifesto::text                                AS id_manifesto,
                    COALESCE(v.placa, m.veiculo::text)                  AS placa,
                    LEFT(m.prev_saida_data::text, 10)                   AS prev_saida_data,
                    m.prev_saida_hora::text                             AS prev_saida_hora,
                    LEFT(m.saida_efetiva_data::text, 10)                AS saida_efetiva_data,
                    m.saida_efetiva_hora::text                          AS saida_efetiva_hora,
                    ao.aeroporto                                        AS origem,
                    ad.aeroporto                                        AS nome_unidade
                FROM manifesto m
                LEFT JOIN veiculos v  ON v.id_veiculo::text  = m.veiculo::text
                LEFT JOIN aero    ao ON ao.id_aero::text     = m.transf_origem::text
                LEFT JOIN aero    ad ON ad.id_aero::text     = m.transf_destino::text
                WHERE m.prev_chegada_data::text NOT LIKE '0000%'
                  AND LEFT(m.prev_chegada_data::text, 10) = $1
                  AND m.transf_destino::text = $2
                ORDER BY m.id_manifesto DESC
            `, [input.data, input.idAero]);

            const nomeUnidade = rows.rows[0]?.nome_unidade ?? `Unidade ${input.idAero}`;

            const manifestos = await Promise.all(rows.rows.map(async (row) => {
                const placaOriginal = (row.placa ?? "").trim().toUpperCase();
                const placaSemTraco = placaOriginal.replace(/-/g, "").replace(/\s+/g, "");
                const dataParte = row.prev_saida_data;
                const inicioDia = new Date(dataParte + "T00:00:00");
                const fimDia = new Date(dataParte + "T23:59:59");

                const viagens = placaSemTraco
                    ? await ctx.db.viagem.findMany({
                        where: {
                            veiculo: { OR: [{ placa: placaOriginal }, { placa: placaSemTraco }] },
                            prevInicioReal: { lte: fimDia },
                            prevFimReal: { gte: inicioDia },
                        },
                        select: { id: true, status: true, dataFimEfetivo: true, rotaDescricao: true, prevInicioReal: true },
                    })
                    : [];

                let melhorViagem = null;
                let maxScore = -1;
                let minTimeDiff = Infinity;

                for (const v of viagens) {
                    let score = 0;
                    const rota = (v.rotaDescricao ?? "").toUpperCase();
                    const rOrig = (row.origem ?? "").toUpperCase();
                    const rDest = (row.nome_unidade ?? "").toUpperCase();

                    if (rOrig && rota.includes(rOrig)) score++;
                    if (rDest && rota.includes(rDest)) score++;
                    if (rOrig && rota.startsWith(rOrig)) score += 2;
                    if (rDest && rota.endsWith(rDest)) score += 2;

                    let timeDiff = Infinity;
                    if (v.prevInicioReal) {
                        let diffPrev = Infinity;
                        let diffEfetiva = Infinity;

                        if (row.prev_saida_hora && row.prev_saida_data) {
                            const [h, min, s] = row.prev_saida_hora.split(":");
                            const mDate = new Date(row.prev_saida_data + "T00:00:00");
                            mDate.setHours(parseInt(h || "0", 10), parseInt(min || "0", 10), parseInt(s || "0", 10));
                            diffPrev = Math.abs(mDate.getTime() - v.prevInicioReal.getTime());
                        }

                        if (row.saida_efetiva_hora && row.saida_efetiva_data && row.saida_efetiva_data !== '0000-00-00') {
                            const [h, min, s] = row.saida_efetiva_hora.split(":");
                            const mDateEfetiva = new Date(row.saida_efetiva_data + "T00:00:00");
                            mDateEfetiva.setHours(parseInt(h || "0", 10), parseInt(min || "0", 10), parseInt(s || "0", 10));
                            diffEfetiva = Math.abs(mDateEfetiva.getTime() - v.prevInicioReal.getTime());
                        }

                        timeDiff = Math.min(diffPrev, diffEfetiva);
                    }

                    if (timeDiff !== Infinity && timeDiff > 4 * 60 * 60 * 1000) {
                        continue;
                    }

                    if (score > maxScore || (score === maxScore && timeDiff < minTimeDiff)) {
                        maxScore = score;
                        minTimeDiff = timeDiff;
                        melhorViagem = v;
                    }
                }

                return {
                    idManifesto: parseInt(row.id_manifesto, 10),
                    placa: placaOriginal,
                    origem: row.origem ?? "—",
                    viagem: melhorViagem ? { id: melhorViagem.id, status: melhorViagem.status, dataFimEfetivo: melhorViagem.dataFimEfetivo } : null,
                    chegou: melhorViagem?.status === "FINALIZADA",
                };
            }));

            // Chegados primeiro, depois a chegar, depois sem viagem
            manifestos.sort((a, b) => {
                const peso = (m: typeof a) => m.chegou ? 0 : m.viagem ? 1 : 2;
                return peso(a) - peso(b) || b.idManifesto - a.idManifesto;
            });

            return { nomeUnidade, manifestos };
        }),

    /**
     * Retorna as minutas de um manifesto com nomes de cliente (via fornecedores)
     * e nomes de unidade origem/destino (via aero).
     */
    minutasPorManifesto: protectedProcedure
        .input(z.object({ idManifesto: z.number(), idAero: z.string() }))
        .query(async ({ input }) => {
            const result = await telemetriaDb.query<{
                id_minuta: string;
                cliente_remetente: string | null;
                cliente_destinatario: string | null;
                prev_entrega: string | null;
                total_volumes: string | null;
                unidade_origem: string | null;
                unidade_destino: string | null;
                id_aero_destino: string | null;
            }>(`
                SELECT
                    mn.id_minuta::text                                  AS id_minuta,
                    fo.fantasia                                         AS cliente_remetente,
                    fd.fantasia                                         AS cliente_destinatario,
                    mn.prev_entrega::text                               AS prev_entrega,
                    mn.total_volumes::text                              AS total_volumes,
                    ao.aeroporto                                        AS unidade_origem,
                    ad.aeroporto                                        AS unidade_destino,
                    mn.transf_destino::text                             AS id_aero_destino
                FROM manifesto_list ml
                JOIN   minuta        mn ON mn.id_minuta::text   = ml.minuta::text
                LEFT JOIN aero       ao ON ao.id_aero::text     = mn.transf_origem::text
                LEFT JOIN aero       ad ON ad.id_aero::text     = mn.transf_destino::text
                LEFT JOIN fornecedores fo ON fo.id_local::text  = mn.id_origem::text
                LEFT JOIN fornecedores fd ON fd.id_local::text  = mn.id_destino::text
                WHERE ml.id_manifesto::text = $1
                  AND mn.cte_numero::text != '0'
                ORDER BY
                    CASE WHEN mn.transf_destino::text = $2 THEN 0 ELSE 1 END,
                    mn.id_minuta
            `, [input.idManifesto.toString(), input.idAero]);

            return result.rows.map(row => ({
                idMinuta: parseInt(row.id_minuta, 10),
                clienteRemetente: row.cliente_remetente ?? "—",
                clienteDestinatario: row.cliente_destinatario ?? "—",
                prevEntrega: row.prev_entrega ?? null,
                totalVolumes: row.total_volumes ? parseInt(row.total_volumes, 10) : null,
                unidadeOrigem: row.unidade_origem ?? "—",
                unidadeDestino: row.unidade_destino ?? "—",
                isDestinoFinal: row.id_aero_destino === input.idAero,
            }));
        }),
});

