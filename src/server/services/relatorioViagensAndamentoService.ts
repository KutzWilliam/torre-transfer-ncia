import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import type { PrismaClient } from "@prisma/client";
import { telemetriaDb } from "@/server/db-telemetria";
import { calcularDistanciaGeocerca } from "@/server/utils/geolocalizacao";
import { GERENTES_CONFIG, identificarGerentePorBase } from "@/server/utils/gerentesBases";

const TZ = "America/Sao_Paulo";
const LINHAS_POR_PAGINA = 14;
const CANVAS_WIDTH = 1920;
const CANVAS_HEIGHT = 1080;

type NivelAlerta = "PONTUAL" | "ATENCAO" | "ATRASADO" | "CRITICO" | "SEM_SINAL";

interface ManifestoRow {
    id_manifesto: string;
    prev_saida_data: string;
    prev_saida_hora: string | null;
    prev_chegada_data: string | null;
    saida_efetiva_data: string | null;
    saida_efetiva_hora: string | null;
    unidade: string | null;
    placa: string;
    origem: string | null;
    destino: string | null;
    tipo_manifesto: string | null;
    status_id: string | null;
    status_descricao: string | null;
}

export interface ResumoEntregaMinutas {
    minutas: number;
    volumes: number;
}

export interface ManifestoAtualResumo {
    idManifesto: number;
    origem: string | null;
    destino: string | null;
    prevChegadaData: string | null;
    qtdMinutas: number;
    totalVolumes: number;
    entregaAtrasada: ResumoEntregaMinutas;
    entregaMesmoDia: ResumoEntregaMinutas;
    entregaFutura: ResumoEntregaMinutas;
    entregaSemPrevisao: ResumoEntregaMinutas;
    statusManifesto: string;
}

export interface EtaDestinoResumo {
    nome: string;
    prevChegada: Date | null;
    eta: Date | null;
}

export interface ViagemAndamentoCalculada {
    id: string;
    placa: string;
    motorista: string;
    origemCidade: string;
    destinoCidade: string;
    rotaDescricao: string;
    prevSaidaRef: Date;
    prevChegadaRef: Date;
    dataInicioEfetivo: Date | null;
    atrasoSaidaMinutos: number | null;
    proximaParadaNome: string;
    previsaoChegadaCalculada: Date | null;
    atrasoChegadaMinutos: number | null;
    nivelAlerta: NivelAlerta;
    semSinalGPS: boolean;
    temOcorrencia: boolean;
    ocorrenciaStatus: string | null;
    progresso: number;
    manifestoAtual: ManifestoAtualResumo | null;
    etasDestinos: EtaDestinoResumo[];
    gerente: {
        key: string;
        nome: string;
        mencao: string | null;
    };
}

export interface PrintPaginaPainelTV {
    pagina: number;
    totalPaginas: number;
    qtdViagens: number;
    dataUrl: string;
}

export interface GrupoGerenteWhatsApp {
    key: string;
    nome: string;
    mencao: string | null;
    qtdViagens: number;
    mensagem: string;
}

export interface RelatorioViagensAndamentoResultado {
    geradoEm: string;
    totalViagensEmAndamento: number;
    totalViagensComAtraso: number;
    atrasadas: number;
    criticas: number;
    prints: PrintPaginaPainelTV[];
    mensagemCompleta: string;
    gruposPorGerente: GrupoGerenteWhatsApp[];
    avisoManifesto: string | null;
}

// ─── Helpers de Formatação ────────────────────────────────────────────────────

function getDateKeySP(date: Date): string {
    return date.toLocaleDateString("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        timeZone: TZ,
    });
}

function fmtHoraSP(date: Date): string {
    return date.toLocaleTimeString("pt-BR", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: TZ,
    });
}

function fmtDiaMesSP(date: Date): string {
    return date.toLocaleDateString("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        timeZone: TZ,
    });
}

function fmtHoraOuDataHoraSP(date: Date | null | undefined, refHoje: Date): string {
    if (!date) return "—";
    const hora = fmtHoraSP(date);
    if (getDateKeySP(date) === getDateKeySP(refHoje)) {
        return hora;
    }
    return `${fmtDiaMesSP(date)} ${hora}`;
}

function fmtDuracaoMin(minutos: number | null | undefined): string {
    if (minutos === null || minutos === undefined || minutos === 0) return "0min";
    const abs = Math.abs(minutos);
    const sinal = minutos > 0 ? "+" : "-";
    if (abs < 60) return `${sinal}${abs}min`;
    const h = Math.floor(abs / 60);
    const m = abs % 60;
    return `${sinal}${h}h${m > 0 ? `${m}m` : ""}`;
}

function normalizarPlacaKey(placa: string | null | undefined): string {
    return (placa ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function gerarVariantesPlaca(placa: string): string[] {
    const limpa = normalizarPlacaKey(placa);
    if (!limpa) return [];
    const variantes = new Set<string>([placa.trim().toUpperCase(), limpa]);
    if (limpa.length === 7) {
        variantes.add(`${limpa.slice(0, 3)}-${limpa.slice(3)}`);
    }
    return Array.from(variantes);
}

// ─── Busca de Manifestos em Aberto ────────────────────────────────────────────

async function buscarManifestosEmAbertoPorPlacas(placas: string[]): Promise<{
    porPlaca: Map<string, Array<{
        idManifesto: number;
        prevSaidaData: string;
        prevSaidaHora: string | null;
        prevChegadaData: string | null;
        saidaEfetivaData: string | null;
        saidaEfetivaHora: string | null;
        origem: string | null;
        destino: string | null;
        statusManifesto: string;
        qtdMinutas: number;
        totalVolumes: number;
        entregaAtrasada: ResumoEntregaMinutas;
        entregaMesmoDia: ResumoEntregaMinutas;
        entregaFutura: ResumoEntregaMinutas;
        entregaSemPrevisao: ResumoEntregaMinutas;
    }>>;
    aviso: string | null;
}> {
    const porPlaca = new Map<string, Array<{
        idManifesto: number;
        prevSaidaData: string;
        prevSaidaHora: string | null;
        prevChegadaData: string | null;
        saidaEfetivaData: string | null;
        saidaEfetivaHora: string | null;
        origem: string | null;
        destino: string | null;
        statusManifesto: string;
        qtdMinutas: number;
        totalVolumes: number;
        entregaAtrasada: ResumoEntregaMinutas;
        entregaMesmoDia: ResumoEntregaMinutas;
        entregaFutura: ResumoEntregaMinutas;
        entregaSemPrevisao: ResumoEntregaMinutas;
    }>>();

    const todasVariantes = Array.from(new Set(placas.flatMap(gerarVariantesPlaca)));
    if (todasVariantes.length === 0) {
        return { porPlaca, aviso: null };
    }

    try {
        const agora = new Date();
        const dataInicio = new Date(agora.getTime() - 4 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
        const dataFim = new Date(agora.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

        const manifestosQuery = await telemetriaDb.query<ManifestoRow>(`
            SELECT
                m.id_manifesto::text                                      AS id_manifesto,
                LEFT(m.prev_saida_data::text, 10)                         AS prev_saida_data,
                m.prev_saida_hora::text                                   AS prev_saida_hora,
                CASE
                    WHEN m.prev_chegada_data IS NOT NULL AND m.prev_chegada_data::text NOT LIKE '0000%'
                        THEN LEFT(m.prev_chegada_data::text, 10)
                    ELSE NULL
                END                                                       AS prev_chegada_data,
                LEFT(m.saida_efetiva_data::text, 10)                      AS saida_efetiva_data,
                m.saida_efetiva_hora::text                                AS saida_efetiva_hora,
                COALESCE(u.fantasia,  m.base::text)                       AS unidade,
                COALESCE(v.placa, t.ve_placa, '—')                        AS placa,
                COALESCE(ao.aeroporto, u.fantasia)                        AS origem,
                COALESCE(ad.aeroporto, ud.fantasia, CASE WHEN (m.tipo = 4 OR m.transf_destino IS NULL OR m.transf_destino = '0') THEN 'Coleta / Entrega Local' ELSE NULL END) AS destino,
                mt.tipo                                                   AS tipo_manifesto,
                m.status::text                                            AS status_id,
                ms.descricao                                              AS status_descricao
            FROM manifesto m
            LEFT JOIN unidades         u  ON u.id_unidade::text   = m.base::text
            LEFT JOIN unidades         ud ON ud.id_unidade::text  = m.destino::text
            LEFT JOIN veiculos         v  ON v.id_veiculo = COALESCE(NULLIF(m.veiculo, 0), NULLIF(m.veiculo_terceiro, 0), NULLIF(m.veiculo_agente, 0))
            LEFT JOIN terceiros        t  ON t.id_terceiro = m.veiculo_terceiro
            LEFT JOIN aero             ao ON ao.id_aero::text      = m.transf_origem::text
            LEFT JOIN aero             ad ON ad.id_aero::text      = m.transf_destino::text
            LEFT JOIN manifesto_tipo   mt ON mt.id_tipo::text     = m.tipo::text
            LEFT JOIN manifesto_status ms ON ms.id_status::text = m.status::text
            WHERE m.prev_saida_data::text NOT LIKE '0000%'
              AND LEFT(m.prev_saida_data::text, 10) >= $1
              AND LEFT(m.prev_saida_data::text, 10) <= $2
              AND (m.status IS NULL OR m.status NOT IN (3, 10, 12))
              AND (
                  UPPER(COALESCE(v.placa, '')) = ANY($3::text[])
                  OR UPPER(COALESCE(t.ve_placa, '')) = ANY($3::text[])
              )
            ORDER BY m.id_manifesto DESC
        `, [dataInicio, dataFim, todasVariantes]);

        // Filtra também pela descrição do status caso haja códigos distintos de finalizado/encerrado/cancelado
        const rowsAbertos = manifestosQuery.rows.filter((r) => {
            const desc = (r.status_descricao ?? "").toUpperCase();
            if (desc.includes("FINALIZAD") || desc.includes("ENCERRAD") || desc.includes("CANCELAD")) {
                return false;
            }
            return true;
        });

        if (rowsAbertos.length === 0) {
            return { porPlaca, aviso: null };
        }

        const idsManifesto = rowsAbertos.map((r) => r.id_manifesto);
        const minutasVolumesQuery = await telemetriaDb.query<{
            id_manifesto: string;
            qtd_minutas: string;
            total_volumes: string;
            minutas_atrasadas: string;
            volumes_atrasados: string;
            minutas_mesmo_dia: string;
            volumes_mesmo_dia: string;
            minutas_futuras: string;
            volumes_futuros: string;
            minutas_sem_prev: string;
            volumes_sem_prev: string;
        }>(`
            SELECT
                x.id_manifesto::text                                      AS id_manifesto,
                COUNT(*)::text                                            AS qtd_minutas,
                COALESCE(SUM(mn.total_volumes), 0)::text                  AS total_volumes,
                COUNT(*) FILTER (
                    WHERE mn.prev_entrega IS NOT NULL
                      AND mn.prev_entrega::text NOT LIKE '0000%'
                      AND LEFT(mn.prev_entrega::text, 10) < ref.ref_data
                )::text                                                   AS minutas_atrasadas,
                COALESCE(SUM(mn.total_volumes) FILTER (
                    WHERE mn.prev_entrega IS NOT NULL
                      AND mn.prev_entrega::text NOT LIKE '0000%'
                      AND LEFT(mn.prev_entrega::text, 10) < ref.ref_data
                ), 0)::text                                               AS volumes_atrasados,
                COUNT(*) FILTER (
                    WHERE mn.prev_entrega IS NOT NULL
                      AND mn.prev_entrega::text NOT LIKE '0000%'
                      AND LEFT(mn.prev_entrega::text, 10) = ref.ref_data
                )::text                                                   AS minutas_mesmo_dia,
                COALESCE(SUM(mn.total_volumes) FILTER (
                    WHERE mn.prev_entrega IS NOT NULL
                      AND mn.prev_entrega::text NOT LIKE '0000%'
                      AND LEFT(mn.prev_entrega::text, 10) = ref.ref_data
                ), 0)::text                                               AS volumes_mesmo_dia,
                COUNT(*) FILTER (
                    WHERE mn.prev_entrega IS NOT NULL
                      AND mn.prev_entrega::text NOT LIKE '0000%'
                      AND LEFT(mn.prev_entrega::text, 10) > ref.ref_data
                )::text                                                   AS minutas_futuras,
                COALESCE(SUM(mn.total_volumes) FILTER (
                    WHERE mn.prev_entrega IS NOT NULL
                      AND mn.prev_entrega::text NOT LIKE '0000%'
                      AND LEFT(mn.prev_entrega::text, 10) > ref.ref_data
                ), 0)::text                                               AS volumes_futuros,
                COUNT(*) FILTER (
                    WHERE mn.prev_entrega IS NULL
                       OR mn.prev_entrega::text LIKE '0000%'
                )::text                                                   AS minutas_sem_prev,
                COALESCE(SUM(mn.total_volumes) FILTER (
                    WHERE mn.prev_entrega IS NULL
                       OR mn.prev_entrega::text LIKE '0000%'
                ), 0)::text                                               AS volumes_sem_prev
            FROM (
                SELECT DISTINCT ml.id_manifesto, ml.minuta
                FROM manifesto_list ml
                WHERE ml.id_manifesto = ANY($1::bigint[])
            ) x
            JOIN manifesto m ON m.id_manifesto = x.id_manifesto
            CROSS JOIN LATERAL (
                SELECT COALESCE(
                    CASE WHEN m.prev_chegada_data IS NOT NULL AND m.prev_chegada_data::text NOT LIKE '0000%' THEN LEFT(m.prev_chegada_data::text, 10) END,
                    CASE WHEN m.prev_saida_data IS NOT NULL AND m.prev_saida_data::text NOT LIKE '0000%' THEN LEFT(m.prev_saida_data::text, 10) END,
                    TO_CHAR(CURRENT_DATE, 'YYYY-MM-DD')
                ) AS ref_data
            ) ref
            LEFT JOIN minuta mn ON mn.id_minuta = x.minuta
            GROUP BY x.id_manifesto
        `, [idsManifesto]);

        const mapaMinutas = new Map(minutasVolumesQuery.rows.map((r) => [r.id_manifesto, r]));

        for (const row of rowsAbertos) {
            const placaKey = normalizarPlacaKey(row.placa);
            if (!placaKey) continue;
            const mv = mapaMinutas.get(row.id_manifesto);
            const lista = porPlaca.get(placaKey) ?? [];
            lista.push({
                idManifesto: parseInt(row.id_manifesto, 10),
                prevSaidaData: row.prev_saida_data,
                prevSaidaHora: row.prev_saida_hora ?? null,
                prevChegadaData: row.prev_chegada_data ?? null,
                saidaEfetivaData: row.saida_efetiva_data ?? null,
                saidaEfetivaHora: row.saida_efetiva_hora ?? null,
                origem: row.origem ?? null,
                destino: row.destino ?? null,
                statusManifesto: row.status_descricao ?? "Em aberto",
                qtdMinutas: mv ? parseInt(mv.qtd_minutas, 10) : 0,
                totalVolumes: mv ? parseInt(mv.total_volumes, 10) : 0,
                entregaAtrasada: {
                    minutas: mv ? parseInt(mv.minutas_atrasadas, 10) : 0,
                    volumes: mv ? parseInt(mv.volumes_atrasados, 10) : 0,
                },
                entregaMesmoDia: {
                    minutas: mv ? parseInt(mv.minutas_mesmo_dia, 10) : 0,
                    volumes: mv ? parseInt(mv.volumes_mesmo_dia, 10) : 0,
                },
                entregaFutura: {
                    minutas: mv ? parseInt(mv.minutas_futuras, 10) : 0,
                    volumes: mv ? parseInt(mv.volumes_futuros, 10) : 0,
                },
                entregaSemPrevisao: {
                    minutas: mv ? parseInt(mv.minutas_sem_prev, 10) : 0,
                    volumes: mv ? parseInt(mv.volumes_sem_prev, 10) : 0,
                },
            });
            porPlaca.set(placaKey, lista);
        }

        return { porPlaca, aviso: null };
    } catch (error) {
        console.error("[RELATORIO-ANDAMENTO] Falha ao consultar manifestos no telemetriaDb:", error);
        return {
            porPlaca,
            aviso: "Não foi possível consultar os manifestos em aberto no banco Brudam; os dados da viagem e ETAs foram gerados normalmente.",
        };
    }
}

function selecionarManifestoAtual(
    candidatos: Array<{
        idManifesto: number;
        prevSaidaData: string;
        prevSaidaHora: string | null;
        prevChegadaData: string | null;
        saidaEfetivaData: string | null;
        saidaEfetivaHora: string | null;
        origem: string | null;
        destino: string | null;
        statusManifesto: string;
        qtdMinutas: number;
        totalVolumes: number;
        entregaAtrasada: ResumoEntregaMinutas;
        entregaMesmoDia: ResumoEntregaMinutas;
        entregaFutura: ResumoEntregaMinutas;
        entregaSemPrevisao: ResumoEntregaMinutas;
    }>,
    viagem: {
        rotaDescricao: string;
        prevInicioReal: Date;
        prevFimReal: Date;
        cidadesRota: string[];
    }
): ManifestoAtualResumo | null {
    if (candidatos.length === 0) return null;

    const inicioDia = new Date(viagem.prevInicioReal);
    inicioDia.setHours(0, 0, 0, 0);
    const fimDia = new Date(viagem.prevFimReal);
    fimDia.setHours(23, 59, 59, 999);
    const rotaUpper = viagem.rotaDescricao.toUpperCase();
    const cidadesUpper = viagem.cidadesRota.map((c) => c.toUpperCase());

    const pontuados = candidatos.map((m) => {
        let score = 0;
        const mOrig = (m.origem ?? "").toUpperCase();
        const mDest = (m.destino ?? "").toUpperCase();

        const dataMan = new Date(m.prevSaidaData + "T12:00:00");
        if (dataMan >= inicioDia && dataMan <= fimDia) {
            score += 3;
        }
        if (mOrig && (rotaUpper.includes(mOrig) || cidadesUpper.some((c) => c.includes(mOrig) || mOrig.includes(c)))) {
            score += 2;
        }
        if (mDest && (rotaUpper.includes(mDest) || cidadesUpper.some((c) => c.includes(mDest) || mDest.includes(c)))) {
            score += 2;
        }
        if (m.qtdMinutas > 0) {
            score += 2;
        }

        let timeDiff = Infinity;
        if (m.prevSaidaData && m.prevSaidaHora) {
            const [h = "0", min = "0", s = "0"] = m.prevSaidaHora.split(":");
            const mDate = new Date(m.prevSaidaData + "T00:00:00");
            mDate.setHours(parseInt(h, 10), parseInt(min, 10), parseInt(s, 10));
            timeDiff = Math.abs(mDate.getTime() - viagem.prevInicioReal.getTime());
        }

        return { m, score, timeDiff };
    });

    pontuados.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        if (b.m.qtdMinutas !== a.m.qtdMinutas) return b.m.qtdMinutas - a.m.qtdMinutas;
        if (a.timeDiff !== b.timeDiff) return a.timeDiff - b.timeDiff;
        return b.m.idManifesto - a.m.idManifesto;
    });

    const escolhido = pontuados[0]!.m;
    return {
        idManifesto: escolhido.idManifesto,
        origem: escolhido.origem,
        destino: escolhido.destino,
        prevChegadaData: escolhido.prevChegadaData,
        qtdMinutas: escolhido.qtdMinutas,
        totalVolumes: escolhido.totalVolumes,
        entregaAtrasada: escolhido.entregaAtrasada,
        entregaMesmoDia: escolhido.entregaMesmoDia,
        entregaFutura: escolhido.entregaFutura,
        entregaSemPrevisao: escolhido.entregaSemPrevisao,
        statusManifesto: escolhido.statusManifesto,
    };
}

// ─── Canvas Helpers & Print do PainelTV ───────────────────────────────────────

function roundRect(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, r: number) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
}

function fitText(ctx: SKRSContext2D, text: string, maxWidth: number): string {
    if (ctx.measureText(text).width <= maxWidth) return text;
    let t = text;
    while (t.length > 1 && ctx.measureText(t + "...").width > maxWidth) {
        t = t.slice(0, -1);
    }
    return t + "...";
}

const NIVEL_CORES: Record<NivelAlerta, { label: string; bg: string; text: string }> = {
    PONTUAL: { label: "PONTUAL", bg: "#059669", text: "#ffffff" },
    ATENCAO: { label: "ATENÇÃO", bg: "#f59e0b", text: "#000000" },
    ATRASADO: { label: "ATRASADO", bg: "#ea580c", text: "#ffffff" },
    CRITICO: { label: "CRÍTICO", bg: "#dc2626", text: "#ffffff" },
    SEM_SINAL: { label: "SEM SINAL", bg: "#475569", text: "#e2e8f0" },
};

function renderizarPaginaPainelTV(
    viagensPagina: ViagemAndamentoCalculada[],
    paginaIdx: number,
    totalPaginas: number,
    totais: { emAndamento: number; atrasadas: number; criticas: number },
    agora: Date
): string {
    const canvas = createCanvas(CANVAS_WIDTH, CANVAS_HEIGHT);
    const ctx = canvas.getContext("2d");

    // Fundo geral (#020617 = slate-950)
    ctx.fillStyle = "#020617";
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    // ── Header (altura 88px) ──────────────────────────────────────────────────
    const HEADER_H = 88;
    ctx.fillStyle = "#0f172a"; // slate-900
    ctx.fillRect(0, 0, CANVAS_WIDTH, HEADER_H);
    ctx.fillStyle = "#3b82f6"; // border-b-2 border-blue-500
    ctx.fillRect(0, HEADER_H - 3, CANVAS_WIDTH, 3);

    // Barra vertical azul do título
    roundRect(ctx, 28, 20, 6, 48, 3);
    ctx.fillStyle = "#3b82f6";
    ctx.fill();

    ctx.fillStyle = "#60a5fa";
    ctx.font = "bold 12px sans-serif";
    ctx.fillText("TORRE DE CONTROLE", 46, 36);

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 24px sans-serif";
    ctx.fillText("Painel de Transferências — Em Rota", 46, 64);

    // KPI Pills
    const drawKpi = (x: number, label: string, val: number, color: string, borderColor: string) => {
        roundRect(ctx, x, 18, 122, 52, 8);
        ctx.fillStyle = "#020617";
        ctx.fill();
        ctx.strokeStyle = borderColor;
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.fillStyle = color;
        ctx.font = "bold 24px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(String(val), x + 61, 45);
        ctx.font = "bold 10px sans-serif";
        ctx.fillText(label.toUpperCase(), x + 61, 61);
        ctx.textAlign = "left";
    };

    drawKpi(560, "Em Rota", totais.emAndamento, "#60a5fa", "rgba(59,130,246,0.5)");
    drawKpi(696, "Atrasadas", totais.atrasadas, totais.atrasadas > 0 ? "#fb923c" : "#34d399", totais.atrasadas > 0 ? "rgba(249,115,22,0.5)" : "rgba(16,185,129,0.5)");
    drawKpi(832, "Críticas", totais.criticas, totais.criticas > 0 ? "#f87171" : "#94a3b8", totais.criticas > 0 ? "rgba(239,68,68,0.5)" : "rgba(100,116,139,0.5)");

    // Página + Relógio à direita
    if (totalPaginas > 1) {
        ctx.textAlign = "right";
        ctx.fillStyle = "#64748b";
        ctx.font = "bold 11px sans-serif";
        ctx.fillText("PÁGINA", 1685, 32);
        ctx.fillStyle = "#e2e8f0";
        ctx.font = "bold 28px monospace";
        const pagStr = `${String(paginaIdx + 1).padStart(2, "0")}/${String(totalPaginas).padStart(2, "0")}`;
        ctx.fillText(pagStr, 1685, 64);
    }

    ctx.textAlign = "right";
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 32px monospace";
    ctx.fillText(fmtHoraSP(agora), 1892, 46);
    ctx.fillStyle = "#94a3b8";
    ctx.font = "14px sans-serif";
    const dataExtenso = agora.toLocaleDateString("pt-BR", {
        weekday: "long",
        day: "2-digit",
        month: "long",
        timeZone: TZ,
    });
    ctx.fillText(dataExtenso, 1892, 68);
    ctx.textAlign = "left";

    // ── Cabeçalho da Tabela ───────────────────────────────────────────────────
    const THEAD_Y = HEADER_H;
    const THEAD_H = 44;
    ctx.fillStyle = "#1e293b"; // slate-800
    ctx.fillRect(0, THEAD_Y, CANVAS_WIDTH, THEAD_H);
    ctx.fillStyle = "rgba(59, 130, 246, 0.4)";
    ctx.fillRect(0, THEAD_Y + THEAD_H - 2, CANVAS_WIDTH, 2);

    const cols = [
        { label: "# VIAGEM", x: 16, w: 155, align: "left" as const },
        { label: "ROTA", x: 175, w: 285, align: "left" as const },
        { label: "MOTORISTA", x: 465, w: 190, align: "left" as const },
        { label: "SAÍDA PREV.", x: 660, w: 135, align: "center" as const },
        { label: "SAÍDA REAL", x: 795, w: 135, align: "center" as const },
        { label: "Δ SAÍDA", x: 930, w: 110, align: "center" as const },
        { label: "CHEGADA PREV.", x: 1040, w: 145, align: "center" as const },
        { label: "CHEGADA / ETA", x: 1185, w: 145, align: "center" as const },
        { label: "PRÓX. PARADA", x: 1335, w: 225, align: "left" as const },
        { label: "SITUAÇÃO", x: 1565, w: 185, align: "center" as const },
        { label: "PROGRESSO", x: 1755, w: 150, align: "center" as const },
    ];

    ctx.fillStyle = "#60a5fa";
    ctx.font = "bold 12px sans-serif";
    for (const col of cols) {
        if (col.align === "center") {
            ctx.textAlign = "center";
            ctx.fillText(col.label, col.x + col.w / 2, THEAD_Y + 27);
        } else {
            ctx.textAlign = "left";
            ctx.fillText(col.label, col.x + 8, THEAD_Y + 27);
        }
    }
    ctx.textAlign = "left";

    // ── Linhas da Tabela ──────────────────────────────────────────────────────
    const FOOTER_H = 38;
    const BODY_Y = THEAD_Y + THEAD_H;
    const ROW_H = Math.floor((CANVAS_HEIGHT - BODY_Y - FOOTER_H) / LINHAS_POR_PAGINA);

    for (let i = 0; i < LINHAS_POR_PAGINA; i++) {
        const y = BODY_Y + i * ROW_H;
        const v = viagensPagina[i];

        ctx.fillStyle = i % 2 === 0 ? "#020617" : "rgba(51, 65, 85, 0.45)";
        ctx.fillRect(0, y, CANVAS_WIDTH, ROW_H);
        ctx.fillStyle = "rgba(51, 65, 85, 0.5)";
        ctx.fillRect(0, y + ROW_H - 1, CANVAS_WIDTH, 1);

        if (!v) continue;

        // 1. # Viagem + Placa
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 16px monospace";
        const textoId = fitText(ctx, `#${v.id}`, v.temOcorrencia ? 122 : 145);
        ctx.fillText(textoId, cols[0]!.x + 8, y + 27);
        if (v.temOcorrencia) {
            const idWidth = ctx.measureText(textoId).width;
            const badgeX = cols[0]!.x + 8 + idWidth + 12;
            const badgeY = y + 22;
            const badgeColor =
                v.ocorrenciaStatus === "ABERTA"
                    ? "#ef4444"
                    : v.ocorrenciaStatus === "RESOLVIDA" || v.ocorrenciaStatus === "ENCERRADA"
                      ? "#10b981"
                      : "#f59e0b";
            ctx.beginPath();
            ctx.arc(badgeX, badgeY, 7, 0, Math.PI * 2);
            ctx.fillStyle = badgeColor;
            ctx.fill();
            ctx.fillStyle = "#ffffff";
            ctx.font = "bold 11px sans-serif";
            ctx.textAlign = "center";
            ctx.fillText("!", badgeX, badgeY + 4);
            ctx.textAlign = "left";
        }
        ctx.fillStyle = "#94a3b8";
        ctx.font = "13px monospace";
        ctx.fillText(v.placa, cols[0]!.x + 8, y + 48);

        // 2. Rota (Origem -> Destino)
        ctx.fillStyle = "#67e8f9";
        ctx.font = "bold 15px sans-serif";
        ctx.fillText(fitText(ctx, v.origemCidade.toUpperCase(), 270), cols[1]!.x + 8, y + 27);
        ctx.fillStyle = "#cbd5e1";
        ctx.font = "600 14px sans-serif";
        ctx.fillText(fitText(ctx, `→ ${v.destinoCidade}`, 270), cols[1]!.x + 8, y + 48);

        // 3. Motorista
        ctx.fillStyle = "#cbd5e1";
        ctx.font = "15px sans-serif";
        const motoristaCurto = v.motorista.split(" ").slice(0, 2).join(" ");
        ctx.fillText(fitText(ctx, motoristaCurto, 175), cols[2]!.x + 8, y + 39);

        // Helper de célula Data/Hora centralizada
        const drawDateTimeCell = (
            colIdx: number,
            date: Date | null,
            horaColor: string,
            badgeBg: string,
            badgeText: string,
            prefixo = ""
        ) => {
            const col = cols[colIdx]!;
            const cx = col.x + col.w / 2;
            ctx.textAlign = "center";
            if (!date) {
                ctx.fillStyle = "#475569";
                ctx.font = "bold 18px sans-serif";
                ctx.fillText("—", cx, y + 40);
                ctx.textAlign = "left";
                return;
            }
            ctx.fillStyle = horaColor;
            ctx.font = "bold 18px monospace";
            ctx.fillText(`${prefixo}${fmtHoraSP(date)}`, cx, y + 28);

            roundRect(ctx, cx - 26, y + 35, 52, 18, 4);
            ctx.fillStyle = badgeBg;
            ctx.fill();
            ctx.fillStyle = badgeText;
            ctx.font = "bold 11px monospace";
            ctx.fillText(fmtDiaMesSP(date), cx, y + 48);
            ctx.textAlign = "left";
        };

        // 4. Saída Prev.
        drawDateTimeCell(3, v.prevSaidaRef, "#ffffff", "#334155", "#e2e8f0");
        // 5. Saída Real
        drawDateTimeCell(4, v.dataInicioEfetivo, "#93c5fd", "rgba(30,58,138,0.7)", "#bfdbfe");

        // 6. Δ Saída
        {
            const col = cols[5]!;
            const cx = col.x + col.w / 2;
            ctx.textAlign = "center";
            const atraso = v.atrasoSaidaMinutos;
            ctx.fillStyle = atraso && atraso > 0 ? "#f87171" : atraso && atraso < 0 ? "#34d399" : "#64748b";
            ctx.font = "bold 15px monospace";
            ctx.fillText(atraso !== null && atraso !== 0 ? fmtDuracaoMin(atraso) : "—", cx, y + 40);
            ctx.textAlign = "left";
        }

        // 7. Chegada Prev.
        drawDateTimeCell(6, v.prevChegadaRef, "#ffffff", "#334155", "#e2e8f0");
        // 8. Chegada / ETA
        drawDateTimeCell(7, v.previsaoChegadaCalculada, "#fcd34d", "rgba(120,53,15,0.7)", "#fde68a", "~");

        // 9. Próx. Parada
        ctx.fillStyle = "#a5f3fc";
        ctx.font = "bold 15px sans-serif";
        ctx.fillText(fitText(ctx, v.proximaParadaNome, 210), cols[8]!.x + 8, y + 39);

        // 10. Situação (EM ROTA + Badge)
        {
            const col = cols[9]!;
            const cx = col.x + col.w / 2;
            ctx.textAlign = "center";
            ctx.fillStyle = "#60a5fa";
            ctx.font = "bold 11px sans-serif";
            ctx.fillText("EM ROTA", cx, y + 23);

            const cfg = NIVEL_CORES[v.nivelAlerta];
            roundRect(ctx, cx - 50, y + 30, 100, 22, 4);
            ctx.fillStyle = cfg.bg;
            ctx.fill();
            ctx.fillStyle = cfg.text;
            ctx.font = "bold 11px sans-serif";
            ctx.fillText(cfg.label, cx, y + 45);
            ctx.textAlign = "left";
        }

        // 11. Progresso
        {
            const col = cols[10]!;
            const cx = col.x + col.w / 2;
            const pct = Math.round(v.progresso);
            ctx.textAlign = "center";
            ctx.fillStyle = "#ffffff";
            ctx.font = "bold 13px sans-serif";
            ctx.fillText(`${pct}%`, cx, y + 28);
            ctx.textAlign = "left";

            const barW = 84;
            const barX = cx - barW / 2;
            roundRect(ctx, barX, y + 37, barW, 8, 4);
            ctx.fillStyle = "#1e293b";
            ctx.fill();
            if (pct > 0) {
                roundRect(ctx, barX, y + 37, Math.max(6, (barW * pct) / 100), 8, 4);
                ctx.fillStyle = "#3b82f6";
                ctx.fill();
            }
        }
    }

    // ── Rodapé ────────────────────────────────────────────────────────────────
    const FOOTER_Y = CANVAS_HEIGHT - FOOTER_H;
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, FOOTER_Y, CANVAS_WIDTH, FOOTER_H);
    ctx.fillStyle = "#64748b";
    ctx.font = "12px sans-serif";
    ctx.fillText(
        `Filtro aplicado: Somente viagens EM ROTA (${totais.emAndamento} no total)`,
        28,
        FOOTER_Y + 23
    );
    ctx.textAlign = "right";
    ctx.fillText(
        `Gerado em ${fmtDiaMesSP(agora)} às ${fmtHoraSP(agora)}`,
        CANVAS_WIDTH - 28,
        FOOTER_Y + 23
    );
    ctx.textAlign = "left";

    const buffer = canvas.toBuffer("image/png");
    return `data:image/png;base64,${buffer.toString("base64")}`;
}

// ─── Formatação da Mensagem WhatsApp ──────────────────────────────────────────

function formatarBlocoViagemWhatsApp(v: ViagemAndamentoCalculada, agora: Date): string {
    const linhas: string[] = [];

    linhas.push(`🚛 *${v.placa}* _(Viagem #${v.id})_`);
    linhas.push(`🛣️ *Rota:* ${v.origemCidade} → ${v.destinoCidade}`);

    if (v.manifestoAtual) {
        const man = v.manifestoAtual;
        const destMan = man.destino ?? v.proximaParadaNome;
        const fmtQtdMinutas = (n: number) => `${n} ${n === 1 ? "minuta" : "minutas"}`;
        linhas.push(
            `📦 *Manifesto:* #${man.idManifesto} | *Próx. Destino:* ${destMan} | *Volumes:* ${man.totalVolumes} vol. (${fmtQtdMinutas(man.qtdMinutas)})`
        );
        if (man.qtdMinutas > 0) {
            const dataChegadaManLabel =
                man.prevChegadaData && man.prevChegadaData.length === 10
                    ? ` (${man.prevChegadaData.slice(8, 10)}/${man.prevChegadaData.slice(5, 7)})`
                    : "";
            linhas.push(
                `  • 🔴 Prev. Atrasada: ${fmtQtdMinutas(man.entregaAtrasada.minutas)} (${man.entregaAtrasada.volumes} vol.)`
            );
            linhas.push(
                `  • 🟡 Mesmo Dia${dataChegadaManLabel}: ${fmtQtdMinutas(man.entregaMesmoDia.minutas)} (${man.entregaMesmoDia.volumes} vol.)`
            );
            linhas.push(
                `  • 🟢 Entrega Futura: ${fmtQtdMinutas(man.entregaFutura.minutas)} (${man.entregaFutura.volumes} vol.)`
            );
            if (man.entregaSemPrevisao.minutas > 0) {
                linhas.push(
                    `  • ⚪ Sem prev. entrega: ${fmtQtdMinutas(man.entregaSemPrevisao.minutas)} (${man.entregaSemPrevisao.volumes} vol.)`
                );
            }
        }
    } else {
        linhas.push(
            `📦 *Manifesto:* Nenhum manifesto em aberto localizado | *Próx. Destino:* ${v.proximaParadaNome}`
        );
    }

    if (v.atrasoSaidaMinutos !== null && v.atrasoSaidaMinutos > 0) {
        const prevStr = fmtHoraOuDataHoraSP(v.prevSaidaRef, agora);
        const realStr = fmtHoraOuDataHoraSP(v.dataInicioEfetivo, agora);
        linhas.push(
            `⏱️ *Atraso na saída:* ${fmtDuracaoMin(v.atrasoSaidaMinutos)} _(Prev: ${prevStr} | Real: ${realStr})_`
        );
    }

    if (v.semSinalGPS) {
        linhas.push(`📡 *Rota:* Sem sinal GPS`);
    } else if (v.atrasoChegadaMinutos !== null && v.atrasoChegadaMinutos >= 10) {
        const labelSituacao = NIVEL_CORES[v.nivelAlerta].label;
        linhas.push(
            `⚠️ *Atraso na rota:* ${fmtDuracaoMin(v.atrasoChegadaMinutos)} _(Situação: ${labelSituacao})_`
        );
    } else {
        linhas.push(`✅ *Rota:* Em andamento (Pontual)`);
    }

    if (v.etasDestinos.length > 0) {
        linhas.push(`📍 *ETA Destinos:*`);
        for (const d of v.etasDestinos) {
            const etaStr = d.eta ? `*~${fmtHoraOuDataHoraSP(d.eta, agora)}*` : "Sem previsão";
            const prevStr = d.prevChegada ? ` _(Prev: ${fmtHoraOuDataHoraSP(d.prevChegada, agora)})_` : "";
            linhas.push(`  • ${d.nome}: ${etaStr}${prevStr}`);
        }
    }

    return linhas.join("\n");
}

// ─── Função Principal ─────────────────────────────────────────────────────────

export async function gerarRelatorioViagensAndamento(
    db: PrismaClient
): Promise<RelatorioViagensAndamentoResultado> {
    const agora = new Date();
    const inicioJanela = new Date(agora.getTime() - 7 * 24 * 60 * 60 * 1000);
    const fimJanela = new Date(agora.getTime() + 12 * 60 * 60 * 1000);

    const viagens = await db.viagem.findMany({
        where: {
            status: "EM_ANDAMENTO",
            dataFimEfetivo: null,
            prevInicioReal: { gte: inicioJanela, lte: fimJanela },
        },
        orderBy: { prevInicioReal: "asc" },
        include: {
            veiculo: true,
            baseOrigem: true,
            baseDestino: true,
            paradasViagem: {
                include: { base: true },
                orderBy: { ordem: "asc" },
            },
            ocorrencias: {
                orderBy: { createdAt: "desc" },
                take: 1,
            },
        },
    });

    const veiculoIds = [...new Set(viagens.map((v) => v.veiculo.id))];
    const ultimasTelemetrias = await Promise.all(
        veiculoIds.map((vid) =>
            db.telemetria.findFirst({
                where: { veiculoId: vid },
                orderBy: { dataHoraLocal: "desc" },
                select: {
                    id: true,
                    veiculoId: true,
                    latitude: true,
                    longitude: true,
                    velocidade: true,
                    ignicao: true,
                    dataHoraLocal: true,
                },
            })
        )
    );
    const telemetriaMap = new Map(
        ultimasTelemetrias.filter(Boolean).map((t) => [t!.veiculoId, t!])
    );

    const placas = [...new Set(viagens.map((v) => v.veiculo.placa))];
    const { porPlaca: manifestosPorPlaca, aviso: avisoManifesto } =
        await buscarManifestosEmAbertoPorPlacas(placas);

    const calculadas: ViagemAndamentoCalculada[] = viagens.map((v) => {
        const ultimaTelemetria = telemetriaMap.get(v.veiculo.id) ?? null;
        const paradas = v.paradasViagem;
        const primeiraPD = paradas[0];
        const ultimaPD = paradas[paradas.length - 1];

        const prevSaidaRef = primeiraPD?.prevSaida ?? v.prevInicioReal;
        const prevChegadaRef = ultimaPD?.prevChegada ?? v.prevFimReal;
        const saidaEfetiva = v.dataInicioEfetivo ?? primeiraPD?.dataSaidaEfetiva ?? null;

        let atrasoSaidaMinutos: number | null = null;
        if (saidaEfetiva) {
            atrasoSaidaMinutos = Math.round(
                (saidaEfetiva.getTime() - prevSaidaRef.getTime()) / 60000
            );
        }

        // Índice da próxima parada ainda não concluída (origem i=0 já saiu pois a viagem está EM_ANDAMENTO)
        let paradaAtualIndex = 0;
        for (let i = 0; i < paradas.length; i++) {
            const p = paradas[i]!;
            const origemJaSaiu = i === 0;
            if (origemJaSaiu || p.dataSaidaEfetiva || (p.dataChegadaEfetiva && i === paradas.length - 1)) {
                paradaAtualIndex = i + 1;
            } else {
                break;
            }
        }

        let proximaParadaNome = v.baseDestino.nome;
        let latDestino = v.baseDestino.latitude;
        let lngDestino = v.baseDestino.longitude;
        let previsaoBaseRef: Date = ultimaPD?.prevChegada ?? v.prevFimReal;

        if (paradaAtualIndex < paradas.length) {
            const proxParada = paradas[paradaAtualIndex]!;
            proximaParadaNome = proxParada.base.nome;
            latDestino = proxParada.base.latitude;
            lngDestino = proxParada.base.longitude;
            previsaoBaseRef =
                proxParada.prevChegada ?? proxParada.prevSaida ?? ultimaPD?.prevChegada ?? v.prevFimReal;
        }

        let semSinalGPS = false;
        let previsaoChegadaCalculada: Date | null = null;
        let progresso = 0;

        if (ultimaTelemetria) {
            const minSemSinal = (agora.getTime() - ultimaTelemetria.dataHoraLocal.getTime()) / 60000;
            semSinalGPS = minSemSinal > 30;

            if (!semSinalGPS && latDestino != null && lngDestino != null) {
                const distanciaMetros = calcularDistanciaGeocerca(
                    ultimaTelemetria.latitude,
                    ultimaTelemetria.longitude,
                    latDestino,
                    lngDestino
                );
                const velocidadeKmh =
                    (ultimaTelemetria.velocidade ?? 0) > 10
                        ? (ultimaTelemetria.velocidade ?? 60)
                        : 60;
                const tempRestanteMs = (distanciaMetros / 1000 / velocidadeKmh) * 3600 * 1000;
                previsaoChegadaCalculada = new Date(agora.getTime() + tempRestanteMs);
            }

            if (
                v.baseOrigem.latitude != null &&
                v.baseOrigem.longitude != null &&
                v.baseDestino.latitude != null &&
                v.baseDestino.longitude != null
            ) {
                const totalMetros = calcularDistanciaGeocerca(
                    v.baseOrigem.latitude,
                    v.baseOrigem.longitude,
                    v.baseDestino.latitude,
                    v.baseDestino.longitude
                );
                const atualMetros = calcularDistanciaGeocerca(
                    v.baseOrigem.latitude,
                    v.baseOrigem.longitude,
                    ultimaTelemetria.latitude,
                    ultimaTelemetria.longitude
                );
                if (totalMetros > 0) {
                    progresso = Math.min(100, Math.max(0, (atualMetros / totalMetros) * 100));
                }
            }
        }

        let atrasoChegadaMinutos: number | null = null;
        if (previsaoChegadaCalculada && previsaoBaseRef) {
            atrasoChegadaMinutos = Math.round(
                (previsaoChegadaCalculada.getTime() - previsaoBaseRef.getTime()) / 60000
            );
        }

        let nivelAlerta: NivelAlerta = "PONTUAL";
        if (semSinalGPS) {
            nivelAlerta = "SEM_SINAL";
        } else {
            const atrasoRef = atrasoChegadaMinutos ?? atrasoSaidaMinutos ?? 0;
            if (atrasoRef >= 60) nivelAlerta = "CRITICO";
            else if (atrasoRef >= 30) nivelAlerta = "ATRASADO";
            else if (atrasoRef >= 10) nivelAlerta = "ATENCAO";
            else nivelAlerta = "PONTUAL";
        }

        // ETAs para todos os destinos pendentes da rota
        const paradasPendentes =
            paradas.length > 0
                ? paradas
                      .slice(Math.max(1, paradaAtualIndex))
                      .map((p) => ({
                          nome: p.base.cidade || p.base.nome,
                          prevChegada: p.prevChegada ?? p.prevSaida ?? null,
                          lat: p.base.latitude,
                          lng: p.base.longitude,
                      }))
                : [];

        if (paradasPendentes.length === 0) {
            paradasPendentes.push({
                nome: v.baseDestino.cidade || v.baseDestino.nome,
                prevChegada: v.prevFimReal,
                lat: v.baseDestino.latitude,
                lng: v.baseDestino.longitude,
            });
        }

        const etasDestinos: EtaDestinoResumo[] = [];
        const primeiraPendente = paradasPendentes[0]!;
        const etaPrimeira =
            previsaoChegadaCalculada ??
            (primeiraPendente.prevChegada
                ? new Date(
                      primeiraPendente.prevChegada.getTime() +
                          Math.max(0, atrasoSaidaMinutos ?? 0) * 60000
                  )
                : null);

        const atrasoRotaBaseMin =
            etaPrimeira && primeiraPendente.prevChegada
                ? Math.round((etaPrimeira.getTime() - primeiraPendente.prevChegada.getTime()) / 60000)
                : (atrasoSaidaMinutos ?? 0);

        for (let idx = 0; idx < paradasPendentes.length; idx++) {
            const p = paradasPendentes[idx]!;
            let eta: Date | null = null;
            if (idx === 0) {
                eta = etaPrimeira;
            } else if (p.prevChegada) {
                eta = new Date(p.prevChegada.getTime() + atrasoRotaBaseMin * 60000);
            } else {
                const anterior = paradasPendentes[idx - 1]!;
                const etaAnterior = etasDestinos[idx - 1]?.eta ?? null;
                if (
                    etaAnterior &&
                    anterior.lat != null &&
                    anterior.lng != null &&
                    p.lat != null &&
                    p.lng != null
                ) {
                    const distM = calcularDistanciaGeocerca(anterior.lat, anterior.lng, p.lat, p.lng);
                    const tempoMs = (distM / 1000 / 60) * 3600 * 1000;
                    eta = new Date(etaAnterior.getTime() + tempoMs);
                }
            }
            etasDestinos.push({
                nome: p.nome,
                prevChegada: p.prevChegada,
                eta,
            });
        }

        // Seleciona manifesto atual em aberto pela placa
        const placaKey = normalizarPlacaKey(v.veiculo.placa);
        const candidatosManifesto = manifestosPorPlaca.get(placaKey) ?? [];
        const cidadesRota =
            paradas.length > 0
                ? paradas.map((p) => p.base.cidade || p.base.nome)
                : [v.baseOrigem.cidade || v.baseOrigem.nome, v.baseDestino.cidade || v.baseDestino.nome];

        const manifestoAtual = selecionarManifestoAtual(candidatosManifesto, {
            rotaDescricao: v.rotaDescricao,
            prevInicioReal: v.prevInicioReal,
            prevFimReal: v.prevFimReal,
            cidadesRota,
        });

        const baseParaGerente =
            manifestoAtual?.destino ?? v.baseDestino.cidade ?? v.baseDestino.nome;
        const gerente = identificarGerentePorBase(baseParaGerente);
        const ocorrencia = v.ocorrencias[0];

        return {
            id: v.id,
            placa: v.veiculo.placa,
            motorista: v.motorista,
            origemCidade: v.baseOrigem.cidade,
            destinoCidade: v.baseDestino.cidade,
            rotaDescricao: v.rotaDescricao,
            prevSaidaRef,
            prevChegadaRef,
            dataInicioEfetivo: saidaEfetiva,
            atrasoSaidaMinutos,
            proximaParadaNome,
            previsaoChegadaCalculada,
            atrasoChegadaMinutos,
            nivelAlerta,
            semSinalGPS,
            temOcorrencia: !!ocorrencia,
            ocorrenciaStatus: ocorrencia?.status ?? null,
            progresso,
            manifestoAtual,
            etasDestinos,
            gerente,
        };
    });

    // Ordenação idêntica ao PainelTV (chegada prevista ascendente)
    calculadas.sort((a, b) => a.prevChegadaRef.getTime() - b.prevChegadaRef.getTime());

    const totais = {
        emAndamento: calculadas.length,
        atrasadas: calculadas.filter((v) => v.nivelAlerta === "ATRASADO" || v.nivelAlerta === "CRITICO")
            .length,
        criticas: calculadas.filter((v) => v.nivelAlerta === "CRITICO").length,
    };

    // ── Prints por página (14 linhas/página) ──────────────────────────────────
    const totalPaginas = Math.ceil(calculadas.length / LINHAS_POR_PAGINA);
    const prints: PrintPaginaPainelTV[] = [];
    for (let p = 0; p < totalPaginas; p++) {
        const fatia = calculadas.slice(p * LINHAS_POR_PAGINA, (p + 1) * LINHAS_POR_PAGINA);
        const dataUrl = renderizarPaginaPainelTV(fatia, p, totalPaginas, totais, agora);
        prints.push({
            pagina: p + 1,
            totalPaginas,
            qtdViagens: fatia.length,
            dataUrl,
        });
    }

    // ── Agrupamento por Gerente + Mensagens WhatsApp (somente viagens com atraso) ──
    const viagensComAtraso = calculadas.filter(
        (v) =>
            (v.atrasoSaidaMinutos !== null && v.atrasoSaidaMinutos > 0) ||
            (v.atrasoChegadaMinutos !== null && v.atrasoChegadaMinutos >= 10) ||
            v.nivelAlerta === "ATENCAO" ||
            v.nivelAlerta === "ATRASADO" ||
            v.nivelAlerta === "CRITICO"
    );

    const mapaPorGerente = new Map<string, ViagemAndamentoCalculada[]>();
    for (const v of viagensComAtraso) {
        const lista = mapaPorGerente.get(v.gerente.key) ?? [];
        lista.push(v);
        mapaPorGerente.set(v.gerente.key, lista);
    }

    const ordemGerentes = [...GERENTES_CONFIG.map((g) => g.key), "OUTROS"];
    const gruposPorGerente: GrupoGerenteWhatsApp[] = [];

    for (const key of ordemGerentes) {
        const lista = mapaPorGerente.get(key);
        if (!lista || lista.length === 0) continue;

        const cfg = GERENTES_CONFIG.find((g) => g.key === key);
        const nome = cfg?.nome ?? "OUTROS";
        const mencao = cfg?.mencao ?? null;
        const tituloGerente = mencao ? `👤 *GERENTE: ${nome}* (${mencao})` : `👤 *GERENTE: ${nome}*`;

        const blocos = lista.map((v) => formatarBlocoViagemWhatsApp(v, agora));
        const msgIndividual = [
            `📊 *ACOMPANHAMENTO DE ATRASOS EM ROTA — ${nome}* (${fmtDiaMesSP(agora)} ${fmtHoraSP(agora)})`,
            tituloGerente,
            `Com atraso: *${lista.length}*`,
            ``,
            blocos.join("\n\n"),
        ].join("\n");

        gruposPorGerente.push({
            key,
            nome,
            mencao,
            qtdViagens: lista.length,
            mensagem: msgIndividual,
        });
    }

    const mensagemCompleta =
        viagensComAtraso.length === 0
            ? `📊 *ACOMPANHAMENTO DE VIAGENS COM ATRASO — TORRE DE CONTROLE*\n_${fmtDiaMesSP(agora)} às ${fmtHoraSP(agora)} | Total em rota: *${calculadas.length}*_\n\nNenhuma viagem em andamento com atraso no momento.`
            : [
                  `📊 *ACOMPANHAMENTO DE VIAGENS COM ATRASO — TORRE DE CONTROLE*`,
                  `_${fmtDiaMesSP(agora)} às ${fmtHoraSP(agora)} | Total em rota: *${calculadas.length}* | Com atraso: *${viagensComAtraso.length}*_`,
                  ``,
                  ...gruposPorGerente.map((g) => {
                      const tituloGerente = g.mencao
                          ? `👤 *GERENTE: ${g.nome}* (${g.mencao}) — ${g.qtdViagens} viagem(ns) com atraso`
                          : `👤 *GERENTE: ${g.nome}* — ${g.qtdViagens} viagem(ns) com atraso`;
                      const lista = mapaPorGerente.get(g.key) ?? [];
                      const blocos = lista.map((v) => formatarBlocoViagemWhatsApp(v, agora));
                      return [
                          `━━━━━━━━━━━━━━━━━━━━`,
                          tituloGerente,
                          ``,
                          blocos.join("\n\n"),
                      ].join("\n");
                  }),
              ].join("\n");

    return {
        geradoEm: agora.toISOString(),
        totalViagensEmAndamento: calculadas.length,
        totalViagensComAtraso: viagensComAtraso.length,
        atrasadas: totais.atrasadas,
        criticas: totais.criticas,
        prints,
        mensagemCompleta,
        gruposPorGerente,
        avisoManifesto,
    };
}

