import { z } from "zod";
import { createTRPCRouter, protectedProcedure } from "@/server/api/trpc";
import { telemetriaDb } from "@/server/db-telemetria";
import {
    obterRotasContratuais,
    identificarParceiroBrudam,
    encontrarRotaCompativel,
    obterCadastroFrota,
    normalizarPlaca,
    type RotaContratual,
    type CadastroFrotaVeiculo
} from "@/server/services/capacidadeFornecedores";

interface ManifestoBrudamRow {
    id_manifesto: string;
    prev_saida_data: string;
    saida_efetiva_data: string | null;
    status: string;
    status_descricao: string | null;
    placa: string | null;
    modelo_veiculo: string | null;
    capacidade_veiculo_kg: string | null;
    capacidade_veiculo_m3: string | null;
    fornecedor_nome: string | null;
    fornecedor_cnpj: string | null;
    origem_aero: string | null;
    destino_aero: string | null;
    origem_unidade: string | null;
    destino_unidade: string | null;
    custo_motorista: string | null;
    valor_total_km: string | null;
    pedagio: string | null;
    total_minutas: string;
    minutas_coleta_diretas: string | null;
    minutas_entrega_diretas: string | null;
    soma_peso_kg: string | null;
    soma_peso_cubado_kg: string | null;
    soma_peso_taxado_kg: string | null;
    soma_cubo_m3: string | null;
    soma_cubo_m3_bruto: string | null;
    soma_volumes: string | null;
    soma_nf_valor: string | null;
    soma_frete_bruto: string | null;
    soma_frete_rateado: string | null;
    soma_custo_coleta: string | null;
    soma_custo_entrega: string | null;
    soma_custo_seguro: string | null;
    soma_impostos: string | null;
    tipo_manifesto_id: string | null;
    tipo_manifesto_descricao: string | null;
    tipo_veiculo_banco: string | null;
    servico_id: string | null;
    tem_anomalia_custo_pontas: boolean | null;
}

const LIMITE_CUSTO_MOTORISTA = 100_000;
const LIMITE_VALOR_KM = 100_000;
const LIMITE_PEDAGIO = 5_000;
const LIMITE_PONTA_MINUTA = 50_000;
const LIMITE_FRETE_MINUTA = 500_000;

function sanearCustoManifesto(
    rawCustoMotorista: string | number | null | undefined,
    rawValorTotalKm: string | number | null | undefined,
    rawPedagio: string | number | null | undefined
) {
    const cMotRaw = Number(rawCustoMotorista) || 0;
    const vKmRaw = Number(rawValorTotalKm) || 0;
    const pedRaw = Number(rawPedagio) || 0;

    const cMotAnomalo = cMotRaw < 0 || cMotRaw > LIMITE_CUSTO_MOTORISTA;
    const vKmAnomalo = vKmRaw < 0 || vKmRaw > LIMITE_VALOR_KM;
    const pedAnomalo = pedRaw < 0 || pedRaw > LIMITE_PEDAGIO;

    const cMotValido = cMotAnomalo ? 0 : cMotRaw;
    const vKmValido = vKmAnomalo ? 0 : vKmRaw;
    const pedValido = pedAnomalo ? 0 : pedRaw;

    const motivosAnomaliaCusto: string[] = [];
    if (cMotAnomalo) {
        motivosAnomaliaCusto.push(
            `Custo motorista ERP (${cMotRaw.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })})`
        );
    }
    if (vKmAnomalo) {
        motivosAnomaliaCusto.push(
            `Valor KM ERP (${vKmRaw.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })})`
        );
    }
    if (pedAnomalo) {
        motivosAnomaliaCusto.push(
            `Pedágio ERP (${pedRaw.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })})`
        );
    }

    return {
        custoViagem: cMotValido + vKmValido + pedValido,
        custoViagemBruto: cMotRaw + vKmRaw + pedRaw,
        cMotValido,
        vKmValido,
        pedValido,
        temAnomaliaCusto: cMotAnomalo || vKmAnomalo || pedAnomalo,
        motivosAnomaliaCusto,
    };
}

/**
 * Normaliza o nome de uma unidade/aeroporto do Brudam para unificar "EPC CURITIBA",
 * "EPC-PRI-CURITIBA-PR", "CTL GOIANIA" e "CURITIBA" / "GOIANIA" como a mesma praça/localidade.
 */
function normalizarNomeUnidade(nome: string | null | undefined): string {
    if (!nome) return "";
    let s = nome.trim();
    if (!s) return "";

    // Remove prefixos corporativos padrões das unidades da Princesa / Cantelle (ex: EPC, CTL, PRI, ENC)
    s = s
        .replace(/^(EPC|CTL)\s*-\s*(PRI|ENC)\s*-\s*/i, "")
        .replace(/^(EPC|CTL)\s+(PRI|ENC)\s+/i, "")
        .replace(/^(EPC|CTL)\s*-\s*/i, "")
        .replace(/^(EPC|CTL)\s+/i, "")
        .replace(/^(PRI|ENC)\s*-\s*/i, "")
        .replace(/^(PRI|ENC)\s+/i, "")
        .replace(/^CANTELLE\s+/i, "")
        .replace(/^CANTELE\s+/i, "");

    // Remove sufixos operacionais comuns (ex: "- PR - ENC", "- ENC", "-PR", " - ENCOMENDAS", " 2", " II")
    s = s
        .replace(/\s*-\s*(PR|SC|SP|RS|GO|MG|BA|DF|MS|MT)\s*-\s*ENC(\s+I+)?$/i, "")
        .replace(/\s*-\s*ENC(\s+I+)?$/i, "")
        .replace(/\s*-\s*ENCOMENDAS$/i, "")
        .replace(/\s*-\s*(PR|SC|SP|RS|GO|MG|BA|DF|MS|MT)(\s+I+)?$/i, "")
        .replace(/\s+(EBB|GARAGEM|CENTRO|MATRIZ)(\s+I+)?$/i, "")
        .trim();

    return s || nome.trim();
}

function inferirCapacidadeVeiculo(
    rotaContratual: RotaContratual | null,
    rawCapacidadeKg: string | null,
    rawCapacidadeM3: string | null,
    modeloVeiculo: string | null,
    tipoVeiculoBanco: string | null,
    veiculoFrota: CadastroFrotaVeiculo | null
): { tipoVeiculo: "TRUCK" | "CAVALO MECANICO" | "VUC / 3/4" | "ONIBUS"; capacidadeKg: number; capacidadeM3: number; modalidade: "CAMINHAO" | "ONIBUS" } {
    const isOnibus = tipoVeiculoBanco === "5";
    const modalidade: "CAMINHAO" | "ONIBUS" = isOnibus ? "ONIBUS" : "CAMINHAO";

    if (isOnibus) {
        let pesoKg = Number(rawCapacidadeKg) || 0;
        if (pesoKg <= 0 || pesoKg === 999.99 || pesoKg > 10000) {
            pesoKg = 3000; // Padrão bagageiro ônibus (3 toneladas)
        }
        let m3 = Number(rawCapacidadeM3) || 0;
        if (m3 <= 0 || m3 > 30) {
            m3 = 8; // Padrão bagageiro ônibus (8 m³)
        }
        return {
            tipoVeiculo: "ONIBUS",
            capacidadeKg: pesoKg,
            capacidadeM3: m3,
            modalidade: "ONIBUS",
        };
    }
    const mod = (modeloVeiculo || "").toUpperCase();
    const isCavaloMod = mod.includes("AXOR") || mod.includes("ACTROS") || mod.includes("SCANIA") ||
                     mod.includes("FH") || mod.includes("R124") || mod.includes("R440") ||
                     mod.includes("TGX") || mod.includes("STRIS") || mod.includes("STRALIS") ||
                     mod.includes("T113") || mod.includes("CAVALO") || mod.includes("CARRETA") ||
                     mod.includes("RANDON") || mod.includes("19320") || mod.includes("2540") ||
                     mod.includes("2536") || mod.includes("2646") || mod.includes("2544") ||
                     mod.includes("P360") || mod.includes("P 360") || mod.includes("R 440") ||
                     mod.includes("CONSTELLATION 19");

    const isTruckPesado = mod.includes("24280") || mod.includes("24250") || mod.includes("2426") ||
                       mod.includes("24.280") || mod.includes("24.250") || mod.includes("24.260") ||
                       mod.includes("ATEGO 24") || mod.includes("VM 330") || mod.includes("VM 270") ||
                       mod.includes("TECTOR") || mod.includes("16170");

    // Veículos utilitários pequenos / vans / furgões
    const isFurgao = mod.includes("DAILY 35") || mod.includes("35S") || mod.includes("SPRINTER") ||
                     mod.includes("MASTER") || mod.includes("HR") || mod.includes("DUCATO") ||
                     mod.includes("STRADA") || mod.includes("FIORINO") || mod.includes("KOMBI") ||
                     mod.includes("JUMPY") || mod.includes("TRANSIT") || mod.includes("BOXER") ||
                     mod.includes("PARTNER") || mod.includes("KANGU") || mod.includes("KANGOO") ||
                     mod.includes("SAVEIRO") || mod.includes("MONTANA") || mod.includes("EXPRESS");

    // Veículos leves / 3/4 / VUC
    const isLeveMod = isFurgao ||
                   ((mod.includes("ACCELO") && !mod.includes("1316") && !mod.includes("1016")) ||
                    mod.includes("815") || mod.includes("816") || mod.includes("814") ||
                    mod.includes("710") || mod.includes("712") || mod.includes("709") || mod.includes("608") ||
                    mod.includes("8.120") || mod.includes("8.140") || mod.includes("8.150") || mod.includes("8.160") ||
                    mod.includes("8120") || mod.includes("8140") || mod.includes("8150") || mod.includes("8160") ||
                    mod.includes("6.160") || mod.includes("6160") || mod.includes("7.100") || mod.includes("7.110") || mod.includes("7110") ||
                    mod.includes("DAILY") || mod.includes("VUC") || mod.includes("3/4") ||
                    mod.includes("IEV1200") || mod.includes("K2500") || mod.includes("UK2500") || mod.includes("7000D") ||
                    mod.includes("F4000"));

    // Caminhões médios / tocos / trucks (ex: VW Delivery 9/11/13t, Ford Cargo 13/15/17/24t, MB 1113/1218/1318/1718, Atego, Constellation)
    const isTruckMod = !isLeveMod && (isTruckPesado || mod.includes("DELIVERY") || mod.includes("CARGO") ||
                      mod.includes("1718") || mod.includes("1719") || mod.includes("1723") || mod.includes("1726") || mod.includes("1729") ||
                      mod.includes("11.180") || mod.includes("13.180") || mod.includes("13.190") || mod.includes("14.180") || mod.includes("15.180") ||
                      mod.includes("11180") || mod.includes("13180") || mod.includes("13190") || mod.includes("14180") || mod.includes("15180") ||
                      mod.includes("1113") || mod.includes("1218") || mod.includes("1318") || mod.includes("1316") || mod.includes("1016") ||
                      mod.includes("9.170") || mod.includes("9170") || mod.includes("VM 240") || mod.includes("VM 220") || mod.includes("TRUCK") ||
                      tipoVeiculoBanco === "2");

    // 1. Analisa capacidade bruta do banco de dados Brudam
    let pesoKgBanco = Number(rawCapacidadeKg) || 0;
    let temCapacidadeRealBanco = false;

    if (pesoKgBanco > 0 && pesoKgBanco !== 999.99 && pesoKgBanco < 999999) {
        if (pesoKgBanco <= 60) {
            // Cadastrado em TONELADAS no Brudam (ex: 16.57 -> 16570 kg, 1.83 -> 1830 kg, 0.62 -> 620 kg)
            const pesoConvertido = Math.round(pesoKgBanco * 1000);
            if ((isCavaloMod || isTruckMod) && pesoConvertido <= 6000) {
                temCapacidadeRealBanco = false;
            } else if (isLeveMod && pesoConvertido > 5500) {
                temCapacidadeRealBanco = false;
            } else if (pesoConvertido >= 300) {
                pesoKgBanco = pesoConvertido;
                temCapacidadeRealBanco = true;
            }
        } else if (pesoKgBanco >= 300 && pesoKgBanco < 3500) {
            // Para vans, furgões, Fiorinos, Kombis e VUCs (ex: 620, 980, 1430, 1500, 1600, 2200, 3350, 3490 kg), o valor no banco é real em KG!
            if (isCavaloMod || isTruckPesado) {
                // Erro de 1 zero a menos em caminhão pesado (ex: 1400 -> 14000 kg)
                pesoKgBanco = Math.round(pesoKgBanco * 10);
                temCapacidadeRealBanco = true;
            } else if (isLeveMod || veiculoFrota?.tipoVeiculo === "VUC / 3/4") {
                // Só rejeita 1400 kg quando o modelo é um 3/4 maior (710/8120/8150) onde digitaram 1400 em vez de 14000 (dummy)
                const is34Com1400Dummy = pesoKgBanco === 1400 && (mod.includes("710") || mod.includes("8120") || mod.includes("8.120") || mod.includes("8150"));
                temCapacidadeRealBanco = !is34Com1400Dummy;
            } else if (isTruckMod && pesoKgBanco === 1400) {
                pesoKgBanco = 14000;
                temCapacidadeRealBanco = true;
            } else {
                temCapacidadeRealBanco = true;
            }
        } else if (pesoKgBanco >= 3500 && pesoKgBanco <= 60000) {
            if (isCavaloMod && pesoKgBanco < 10000) {
                temCapacidadeRealBanco = false;
            } else if (isTruckMod && pesoKgBanco <= 5500) {
                temCapacidadeRealBanco = false;
            } else if (isLeveMod && pesoKgBanco > 5500) {
                // Veículo leve/van cadastrado com 14000, 14400, 16000 ou 18000 kg no Brudam (perfil de Truck aplicado por engano)
                temCapacidadeRealBanco = false;
            } else {
                temCapacidadeRealBanco = true;
            }
        }
    }

    // 2. Determina o tipo de veículo real utilizado
    let tipoVeiculo: "TRUCK" | "CAVALO MECANICO" | "VUC / 3/4";
    if (isCavaloMod || (temCapacidadeRealBanco && pesoKgBanco >= 19000)) {
        tipoVeiculo = "CAVALO MECANICO";
    } else if (isLeveMod || (temCapacidadeRealBanco && pesoKgBanco <= 5500)) {
        tipoVeiculo = "VUC / 3/4";
    } else if (veiculoFrota) {
        tipoVeiculo = veiculoFrota.tipoVeiculo;
    } else if (isTruckMod || (temCapacidadeRealBanco && pesoKgBanco >= 6000)) {
        tipoVeiculo = "TRUCK";
    } else if (rotaContratual) {
        tipoVeiculo = rotaContratual.tipoVeiculo === "CAVALO MECANICO" ? "CAVALO MECANICO" : "TRUCK";
    } else {
        tipoVeiculo = "TRUCK";
    }

    // 3. Define capacidade em Kg (Prioridade: Banco de Dados Brudam válido > Planilha Cadastro Frota > Rota Contratual > Padrão)
    let capacidadeKg: number;
    if (temCapacidadeRealBanco) {
        capacidadeKg = pesoKgBanco;
    } else if (veiculoFrota && veiculoFrota.capacidadeKg > 0) {
        capacidadeKg = veiculoFrota.capacidadeKg;
    } else if (rotaContratual && rotaContratual.pesoKg > 0 && rotaContratual.tipoVeiculo === tipoVeiculo) {
        capacidadeKg = rotaContratual.pesoKg;
    } else {
        if (tipoVeiculo === "CAVALO MECANICO") {
            capacidadeKg = 24000;
        } else if (tipoVeiculo === "VUC / 3/4") {
            capacidadeKg = isFurgao ? 1800 : 4000;
        } else {
            capacidadeKg = 14000;
        }
    }

    // Trava de coerência física para evitar que qualquer valor aberrante cadastrado fure o limite da categoria
    if (tipoVeiculo === "VUC / 3/4" && capacidadeKg > 5500) {
        capacidadeKg = (veiculoFrota && veiculoFrota.capacidadeKg > 0 && veiculoFrota.capacidadeKg <= 5500)
            ? veiculoFrota.capacidadeKg
            : (isFurgao ? 1800 : 4000);
    }

    // 4. Define capacidade em m3 (baú) — Prioridade: Banco de Dados Brudam válido > Planilha Cadastro Frota > Rota Contratual > Padrão
    let m3 = Number(rawCapacidadeM3) || 0;
    let m3Valido = false;

    if (tipoVeiculo === "CAVALO MECANICO" && m3 >= 65 && m3 <= 140) m3Valido = true;
    if (tipoVeiculo === "TRUCK" && m3 >= 30 && m3 <= 85) m3Valido = true;
    if (tipoVeiculo === "VUC / 3/4" && m3 >= 1.5 && m3 <= 35) m3Valido = true;

    if (!m3Valido) {
        if (veiculoFrota && veiculoFrota.capacidadeM3 > 0) {
            m3 = veiculoFrota.capacidadeM3;
        } else if (rotaContratual && rotaContratual.cubagemM3 > 0 && rotaContratual.tipoVeiculo === tipoVeiculo) {
            m3 = rotaContratual.cubagemM3;
        } else {
            m3 = tipoVeiculo === "CAVALO MECANICO" ? 100 : (tipoVeiculo === "TRUCK" ? 50 : (isFurgao ? 12 : 25));
        }
    }

    return {
        tipoVeiculo,
        capacidadeKg,
        capacidadeM3: m3,
        modalidade: "CAMINHAO",
    };
}

interface ColetaManifestoAggRow {
    id_manifesto: string;
    total_coletas: string;
    total_minutas_coleta: string;
    soma_peso_kg: string;
    soma_peso_cubado_kg: string;
    soma_peso_taxado_kg: string;
    soma_cubo_m3: string;
    soma_cubo_m3_bruto: string;
    soma_volumes: string;
    soma_nf_valor: string;
    soma_frete_bruto: string;
    soma_frete_rateado: string;
    soma_custo_coleta: string;
    soma_custo_entrega: string;
    soma_custo_seguro: string;
    soma_impostos: string;
    tem_anomalia_custo_pontas: boolean | null;
}

export const aproveitamentoRouter = createTRPCRouter({
    obterAnaliseAproveitamento: protectedProcedure
        .input(z.object({
            dataInicio: z.string(), // "yyyy-MM-dd"
            dataFim: z.string(),    // "yyyy-MM-dd"
            datasEspecificas: z.array(z.string()).optional(),
            mesesEspecificos: z.array(z.string()).optional(),
            parceiro: z.string().optional(),
            parceiros: z.array(z.string()).optional(),
            origem: z.string().optional(),
            destino: z.string().optional(),
            tipoVeiculo: z.string().optional(),
            tiposVeiculo: z.array(z.string()).optional(),
            modalidade: z.enum(["TODAS", "CAMINHAO", "ONIBUS"]).optional().default("TODAS"),
            tipoOperacao: z.enum(["TODAS", "TRANSFERENCIA", "COLETA_ENTREGA", "COLETA", "ENTREGA"]).optional().default("TODAS"),
            tiposOperacao: z.array(z.enum(["TRANSFERENCIA", "COLETA_ENTREGA", "COLETA", "ENTREGA"])).optional(),
            filtroMinutaOperacao: z.array(z.enum(["COLETA", "ENTREGA"])).optional(),
            statusManifesto: z.string().optional(),
            statusManifestos: z.array(z.string()).optional(),
            tipoManifesto: z.string().optional(),
            tiposManifesto: z.array(z.string()).optional(),
            statusOcupacao: z.enum(["TODAS", "CRITICA", "ATENCAO", "IDEAL"]).optional().default("TODAS"),
            statusOcupacoes: z.array(z.enum(["CRITICA", "ATENCAO", "IDEAL"])).optional(),
            statusMargem: z.enum(["TODAS", "LUCRO", "PREJUIZO"]).optional().default("TODAS"),
            statusMargens: z.array(z.enum(["LUCRO", "PREJUIZO"])).optional(),
            search: z.string().optional(),
            searchField: z.enum(["TODOS", "PLACA", "MANIFESTO", "PARCEIRO", "REMETENTE", "DESTINATARIO"]).optional().default("TODOS"),
        }))
        .query(async ({ input }) => {
            const rotasContratuais = obterRotasContratuais();
            const cadastroFrota = obterCadastroFrota();
            const searchQueryTrimmed = (input.search || "").trim();
            const isRemetenteOrDestinatarioSearch =
                Boolean(searchQueryTrimmed) &&
                (input.searchField === "REMETENTE" || input.searchField === "DESTINATARIO");

            // 1. Queries otimizadas em paralelo no Brudam:
            // - Query A: Manifestos + Minutas diretas (manifesto_list.tipo = 1)
            // - Query B: Coletas vinculadas ao manifesto (manifesto_list.tipo = 2), consolidando tabela `coleta` + minutas geradas pela coleta (`minuta.coleta_numero`)
            // - Query C (opcional): Manifestos que contêm minutas/coletas com o Remetente ou Destinatário pesquisado
            const [queryResult, coletasResult, manifestosClienteResult] = await Promise.all([
                telemetriaDb.query<ManifestoBrudamRow>(`
                    WITH manifestos_filtrados AS (
                        SELECT
                            m.id_manifesto,
                            m.tipo::text as m_tipo,
                            LEFT(m.prev_saida_data::text, 10) as prev_saida_data,
                            m.transf_origem::text as m_transf_origem,
                            m.transf_destino::text as m_transf_destino
                        FROM manifesto m
                        WHERE m.prev_saida_data::text NOT LIKE '0000%'
                          AND LEFT(m.prev_saida_data::text, 10) >= $1
                          AND LEFT(m.prev_saida_data::text, 10) <= $2
                          AND m.status != 3
                    ),
                    minutas_envolvidas AS (
                        SELECT DISTINCT ml.minuta
                        FROM manifesto_list ml
                        JOIN manifestos_filtrados mf ON mf.id_manifesto = ml.id_manifesto
                        WHERE ml.tipo = 1
                    ),
                    rateio_minuta AS (
                        SELECT 
                            ml.minuta,
                            COUNT(DISTINCT ml.id_manifesto) as total_trechos
                        FROM manifesto_list ml
                        JOIN minutas_envolvidas me ON me.minuta = ml.minuta
                        JOIN manifesto m ON m.id_manifesto = ml.id_manifesto
                        WHERE ml.tipo = 1 AND m.status != 3 AND m.tipo IN (1, 2, 4)
                        GROUP BY ml.minuta
                    ),
                    manifesto_agregado AS (
                        SELECT 
                            ml.id_manifesto,
                            COUNT(DISTINCT ml.minuta) as total_minutas,
                            COUNT(DISTINCT ml.minuta) FILTER (
                                WHERE (
                                    (mf.m_transf_destino IS NOT NULL AND mf.m_transf_destino != '0' AND mn.transf_origem::text = mf.m_transf_destino AND mn.transf_origem::text != COALESCE(mf.m_transf_origem, ''))
                                    OR (
                                        mf.m_tipo IN ('2', '3', '4')
                                        AND COALESCE(LEFT(mn.coleta_data::text, 10), LEFT(mn.cte_data::text, 10)) = mf.prev_saida_data
                                        AND mn.prev_entrega IS NOT NULL
                                        AND mn.prev_entrega::text NOT LIKE '0000%'
                                        AND LEFT(mn.prev_entrega::text, 10) > mf.prev_saida_data
                                        AND (mn.data_entrega IS NULL OR LEFT(mn.data_entrega::text, 10) != mf.prev_saida_data)
                                    )
                                )
                            ) as minutas_coleta_diretas,
                            COUNT(DISTINCT ml.minuta) FILTER (
                                WHERE NOT (
                                    (mf.m_transf_destino IS NOT NULL AND mf.m_transf_destino != '0' AND mn.transf_origem::text = mf.m_transf_destino AND mn.transf_origem::text != COALESCE(mf.m_transf_origem, ''))
                                    OR (
                                        mf.m_tipo IN ('2', '3', '4')
                                        AND COALESCE(LEFT(mn.coleta_data::text, 10), LEFT(mn.cte_data::text, 10)) = mf.prev_saida_data
                                        AND mn.prev_entrega IS NOT NULL
                                        AND mn.prev_entrega::text NOT LIKE '0000%'
                                        AND LEFT(mn.prev_entrega::text, 10) > mf.prev_saida_data
                                        AND (mn.data_entrega IS NULL OR LEFT(mn.data_entrega::text, 10) != mf.prev_saida_data)
                                    )
                                )
                            ) as minutas_entrega_diretas,
                            COALESCE(SUM(mn.total_peso), 0) as soma_peso_kg,
                            COALESCE(SUM(mn.total_cubo), 0) as soma_peso_cubado_kg,
                            COALESCE(SUM(mn.total_taxado), 0) as soma_peso_taxado_kg,
                            COALESCE(SUM(
                                CASE 
                                    -- Proteção contra erros operacionais grotescos no Brudam (ex: milímetros ou cubagem > 120m³ em CTE)
                                    WHEN (mn.metragem_cubica > 120 OR (mn.metragem_cubica > 30 AND mn.total_peso > 50 AND (mn.metragem_cubica / GREATEST(mn.total_peso, 1)) > 0.2)) THEN
                                        LEAST(GREATEST(mn.total_peso / 250.0, 0.5), 30.0)
                                    -- Proteção quando o operador digita a quantidade de volumes no campo metragem_cubica
                                    WHEN (mn.metragem_cubica > 30 AND mn.total_cubo > 0 AND mn.metragem_cubica > (mn.total_cubo / 250.0) * 2.5) THEN
                                        (mn.total_cubo / 250.0)
                                    WHEN mn.metragem_cubica > 0 THEN mn.metragem_cubica 
                                    WHEN mn.total_cubo > 0 AND (mn.total_cubo / 250.0) <= 120 THEN mn.total_cubo / 250.0 
                                    WHEN mn.total_cubo > 0 THEN LEAST(GREATEST(mn.total_peso / 250.0, 0.5), 30.0)
                                    ELSE 0 
                                END
                            ), 0) as soma_cubo_m3,
                            COALESCE(SUM(
                                CASE 
                                    WHEN mn.metragem_cubica > 0 THEN mn.metragem_cubica 
                                    WHEN mn.total_cubo > 0 THEN mn.total_cubo / 250.0 
                                    ELSE 0 
                                END
                            ), 0) as soma_cubo_m3_bruto,
                            COALESCE(SUM(mn.total_volumes), 0) as soma_volumes,
                            COALESCE(SUM(CASE WHEN mn.total_nf_valor > 100000000 THEN 0 ELSE mn.total_nf_valor END), 0) as soma_nf_valor,
                            COALESCE(SUM(CASE WHEN COALESCE(mn.frete_total, 0) > 0 AND mn.frete_total <= ${LIMITE_FRETE_MINUTA} THEN mn.frete_total ELSE 0 END), 0) as soma_frete_bruto,
                            COALESCE(SUM((CASE WHEN COALESCE(mn.frete_total, 0) > 0 AND mn.frete_total <= ${LIMITE_FRETE_MINUTA} THEN mn.frete_total ELSE 0 END) / GREATEST(rm.total_trechos, 1)), 0) as soma_frete_rateado,
                            COALESCE(SUM((CASE WHEN COALESCE(mn.coleta_custo, 0) > 0 AND mn.coleta_custo <= ${LIMITE_PONTA_MINUTA} THEN mn.coleta_custo ELSE 0 END) / GREATEST(rm.total_trechos, 1)), 0) as soma_custo_coleta,
                            COALESCE(SUM((CASE WHEN COALESCE(mn.entrega_custo, 0) > 0 AND mn.entrega_custo <= ${LIMITE_PONTA_MINUTA} THEN mn.entrega_custo ELSE 0 END) / GREATEST(rm.total_trechos, 1)), 0) as soma_custo_entrega,
                            COALESCE(SUM((CASE WHEN (COALESCE(mn.seguro_rcfdc, 0) + COALESCE(mn.seguro_rctrc, 0)) > 0 AND (COALESCE(mn.seguro_rcfdc, 0) + COALESCE(mn.seguro_rctrc, 0)) <= ${LIMITE_PONTA_MINUTA} THEN (COALESCE(mn.seguro_rcfdc, 0) + COALESCE(mn.seguro_rctrc, 0)) ELSE 0 END) / GREATEST(rm.total_trechos, 1)), 0) as soma_custo_seguro,
                            COALESCE(SUM(((CASE WHEN COALESCE(mn.frete_total, 0) > 0 AND mn.frete_total <= ${LIMITE_FRETE_MINUTA} THEN mn.frete_total ELSE 0 END) * 0.0925) / GREATEST(rm.total_trechos, 1)), 0) as soma_impostos,
                            BOOL_OR(
                                COALESCE(mn.coleta_custo, 0) < 0 OR COALESCE(mn.coleta_custo, 0) > ${LIMITE_PONTA_MINUTA}
                                OR COALESCE(mn.entrega_custo, 0) < 0 OR COALESCE(mn.entrega_custo, 0) > ${LIMITE_PONTA_MINUTA}
                                OR (COALESCE(mn.seguro_rcfdc, 0) + COALESCE(mn.seguro_rctrc, 0)) < 0 OR (COALESCE(mn.seguro_rcfdc, 0) + COALESCE(mn.seguro_rctrc, 0)) > ${LIMITE_PONTA_MINUTA}
                                OR COALESCE(mn.frete_total, 0) < 0 OR COALESCE(mn.frete_total, 0) > ${LIMITE_FRETE_MINUTA}
                            ) as tem_anomalia_custo_pontas
                        FROM manifesto_list ml
                        JOIN manifestos_filtrados mf ON mf.id_manifesto = ml.id_manifesto
                        JOIN minuta mn ON mn.id_minuta = ml.minuta
                        LEFT JOIN rateio_minuta rm ON rm.minuta = ml.minuta
                        WHERE ml.tipo = 1
                        GROUP BY ml.id_manifesto
                    )
                    SELECT 
                        m.id_manifesto::text,
                        LEFT(m.prev_saida_data::text, 10) as prev_saida_data,
                        LEFT(m.saida_efetiva_data::text, 10) as saida_efetiva_data,
                        m.status::text,
                        ms.descricao as status_descricao,
                        COALESCE(v.placa, t.ve_placa) as placa,
                        COALESCE(v.modelo, t.ve_modelo) as modelo_veiculo,
                        COALESCE(v.capacidade::text, t.ve_capacidade::text) as capacidade_veiculo_kg,
                        COALESCE(v."capM3"::text, t."capM3"::text) as capacidade_veiculo_m3,
                        COALESCE(fv.fantasia, fmt.fantasia, ft.fantasia) as fornecedor_nome,
                        COALESCE(fv.cnpj, fmt.cnpj, ft.cnpj) as fornecedor_cnpj,
                        ao.aeroporto as origem_aero,
                        ad.aeroporto as destino_aero,
                        uo.fantasia as origem_unidade,
                        ud.fantasia as destino_unidade,
                        m.custo_motorista::text,
                        m.valor_total_km::text,
                        m.pedagio::text,
                        COALESCE(ma.total_minutas, 0)::text as total_minutas,
                        COALESCE(ma.minutas_coleta_diretas, 0)::text as minutas_coleta_diretas,
                        COALESCE(ma.minutas_entrega_diretas, 0)::text as minutas_entrega_diretas,
                        ma.soma_peso_kg::text,
                        ma.soma_peso_cubado_kg::text,
                        ma.soma_peso_taxado_kg::text,
                        ma.soma_cubo_m3::text,
                        ma.soma_cubo_m3_bruto::text,
                        ma.soma_volumes::text,
                        ma.soma_nf_valor::text,
                        ma.soma_frete_bruto::text,
                        ma.soma_frete_rateado::text,
                        ma.soma_custo_coleta::text,
                        ma.soma_custo_entrega::text,
                        ma.soma_custo_seguro::text,
                        ma.soma_impostos::text,
                        m.tipo::text as tipo_manifesto_id,
                        COALESCE(mt.tipo, 'Outro') as tipo_manifesto_descricao,
                        COALESCE(v.tipo_veiculo::text, t.tipo_ve::text, m.tipo_ve::text) as tipo_veiculo_banco,
                        m.servico::text as servico_id,
                        COALESCE(ma.tem_anomalia_custo_pontas, false) as tem_anomalia_custo_pontas
                    FROM manifesto m
                    LEFT JOIN manifesto_status ms ON ms.id_status = m.status
                    LEFT JOIN manifesto_tipo mt ON mt.id_tipo::text = m.tipo::text
                    LEFT JOIN veiculos v ON v.id_veiculo = COALESCE(NULLIF(m.veiculo, 0), NULLIF(m.veiculo_terceiro, 0), NULLIF(m.veiculo_agente, 0))
                    LEFT JOIN fornecedores fv ON v.proprietario::text = fv.id_local::text
                    LEFT JOIN motorista_terceiro mt_mot ON mt_mot.id::text = COALESCE(NULLIF(m.motorista_agente::text, '0'), NULLIF(m.motorista::text, '0'))
                    LEFT JOIN fornecedores fmt ON fmt.id_local::text = mt_mot.id_local::text
                    LEFT JOIN terceiros t ON t.id_terceiro = m.veiculo_terceiro
                    LEFT JOIN fornecedores ft ON t.fornecedor::text = ft.id_local::text
                    LEFT JOIN aero ao ON ao.id_aero::text = m.transf_origem::text
                    LEFT JOIN aero ad ON ad.id_aero::text = m.transf_destino::text
                    LEFT JOIN unidades uo ON uo.id_unidade::text = m.base::text
                    LEFT JOIN unidades ud ON ud.id_unidade::text = m.destino::text
                    LEFT JOIN manifesto_agregado ma ON ma.id_manifesto = m.id_manifesto
                    WHERE m.prev_saida_data::text NOT LIKE '0000%'
                      AND LEFT(m.prev_saida_data::text, 10) >= $1
                      AND LEFT(m.prev_saida_data::text, 10) <= $2
                      AND m.status != 3
                      AND (
                          ma.total_minutas > 0
                          OR EXISTS (SELECT 1 FROM manifesto_list mlc WHERE mlc.id_manifesto = m.id_manifesto AND mlc.tipo = 2)
                          OR COALESCE(NULLIF(m.veiculo, 0), NULLIF(m.veiculo_terceiro, 0), NULLIF(m.veiculo_agente, 0)) IS NOT NULL
                      )
                    ORDER BY m.id_manifesto DESC;
                `, [input.dataInicio, input.dataFim]),
                telemetriaDb.query<ColetaManifestoAggRow>(`
                    WITH manifestos_filtrados AS (
                        SELECT id_manifesto
                        FROM manifesto m
                        WHERE m.prev_saida_data::text NOT LIKE '0000%'
                          AND LEFT(m.prev_saida_data::text, 10) >= $1
                          AND LEFT(m.prev_saida_data::text, 10) <= $2
                          AND m.status != 3
                    ),
                    coletas_filtradas AS (
                        SELECT DISTINCT ml.minuta as id_coleta
                        FROM manifesto_list ml
                        JOIN manifestos_filtrados mf ON mf.id_manifesto = ml.id_manifesto
                        WHERE ml.tipo = 2
                    ),
                    minutas_de_coletas AS (
                        SELECT DISTINCT mn.coleta_numero::bigint as id_coleta, mn.id_minuta
                        FROM minuta mn
                        JOIN coletas_filtradas cf ON cf.id_coleta = mn.coleta_numero::bigint
                        WHERE mn.cte_data >= ($1::date - interval '7 days')::date::text
                          AND mn.cte_data <= ($2::date + interval '15 days')::date::text
                          AND mn.coleta_numero > 0
                          AND mn.status NOT IN (9, 13, 99)
                    ),
                    rateio_minuta_coleta AS (
                        SELECT 
                            ml.minuta,
                            COUNT(DISTINCT ml.id_manifesto) as total_trechos
                        FROM manifesto_list ml
                        JOIN (SELECT DISTINCT id_minuta FROM minutas_de_coletas) me ON me.id_minuta = ml.minuta
                        JOIN manifesto m ON m.id_manifesto = ml.id_manifesto
                        WHERE ml.tipo = 1 AND m.status != 3 AND m.tipo IN (1, 2, 4)
                        GROUP BY ml.minuta
                    ),
                    rateio_coleta AS (
                        SELECT
                            ml.minuta as id_coleta,
                            COUNT(DISTINCT ml.id_manifesto) as total_manif_coleta
                        FROM manifesto_list ml
                        JOIN coletas_filtradas cf ON cf.id_coleta = ml.minuta
                        JOIN manifesto m ON m.id_manifesto = ml.id_manifesto
                        WHERE ml.tipo = 2 AND m.status != 3 AND m.tipo IN (1, 2, 4)
                        GROUP BY ml.minuta
                    ),
                    coleta_minutas_agg AS (
                        SELECT
                            mc.id_coleta,
                            COUNT(DISTINCT mn.id_minuta) as qtd_minutas,
                            COALESCE(SUM(mn.total_peso), 0) as mds_peso_kg,
                            COALESCE(SUM(mn.total_cubo), 0) as mds_peso_cubado_kg,
                            COALESCE(SUM(mn.total_taxado), 0) as mds_peso_taxado_kg,
                            COALESCE(SUM(
                                CASE 
                                    WHEN (mn.metragem_cubica > 120 OR (mn.metragem_cubica > 30 AND mn.total_peso > 50 AND (mn.metragem_cubica / GREATEST(mn.total_peso, 1)) > 0.2)) THEN
                                        LEAST(GREATEST(mn.total_peso / 250.0, 0.5), 30.0)
                                    WHEN (mn.metragem_cubica > 30 AND mn.total_cubo > 0 AND mn.metragem_cubica > (mn.total_cubo / 250.0) * 2.5) THEN
                                        (mn.total_cubo / 250.0)
                                    WHEN mn.metragem_cubica > 0 THEN mn.metragem_cubica 
                                    WHEN mn.total_cubo > 0 AND (mn.total_cubo / 250.0) <= 120 THEN mn.total_cubo / 250.0 
                                    WHEN mn.total_cubo > 0 THEN LEAST(GREATEST(mn.total_peso / 250.0, 0.5), 30.0)
                                    ELSE 0 
                                END
                            ), 0) as mds_cubo_m3,
                            COALESCE(SUM(
                                CASE 
                                    WHEN mn.metragem_cubica > 0 THEN mn.metragem_cubica 
                                    WHEN mn.total_cubo > 0 THEN mn.total_cubo / 250.0 
                                    ELSE 0 
                                END
                            ), 0) as mds_cubo_m3_bruto,
                            COALESCE(SUM(mn.total_volumes), 0) as mds_volumes,
                            COALESCE(SUM(CASE WHEN mn.total_nf_valor > 100000000 THEN 0 ELSE mn.total_nf_valor END), 0) as mds_nf_valor,
                            COALESCE(SUM(CASE WHEN COALESCE(mn.frete_total, 0) > 0 AND mn.frete_total <= ${LIMITE_FRETE_MINUTA} THEN mn.frete_total ELSE 0 END), 0) as mds_frete_bruto,
                            COALESCE(SUM((CASE WHEN COALESCE(mn.frete_total, 0) > 0 AND mn.frete_total <= ${LIMITE_FRETE_MINUTA} THEN mn.frete_total ELSE 0 END) / GREATEST(COALESCE(rm.total_trechos, 0) + COALESCE(rc.total_manif_coleta, 1), 1)), 0) as mds_frete_rateado,
                            COALESCE(SUM((CASE WHEN COALESCE(mn.coleta_custo, 0) > 0 AND mn.coleta_custo <= ${LIMITE_PONTA_MINUTA} THEN mn.coleta_custo ELSE 0 END) / GREATEST(COALESCE(rm.total_trechos, 0) + COALESCE(rc.total_manif_coleta, 1), 1)), 0) as mds_custo_coleta,
                            COALESCE(SUM((CASE WHEN COALESCE(mn.entrega_custo, 0) > 0 AND mn.entrega_custo <= ${LIMITE_PONTA_MINUTA} THEN mn.entrega_custo ELSE 0 END) / GREATEST(COALESCE(rm.total_trechos, 0) + COALESCE(rc.total_manif_coleta, 1), 1)), 0) as mds_custo_entrega,
                            COALESCE(SUM((CASE WHEN (COALESCE(mn.seguro_rcfdc, 0) + COALESCE(mn.seguro_rctrc, 0)) > 0 AND (COALESCE(mn.seguro_rcfdc, 0) + COALESCE(mn.seguro_rctrc, 0)) <= ${LIMITE_PONTA_MINUTA} THEN (COALESCE(mn.seguro_rcfdc, 0) + COALESCE(mn.seguro_rctrc, 0)) ELSE 0 END) / GREATEST(COALESCE(rm.total_trechos, 0) + COALESCE(rc.total_manif_coleta, 1), 1)), 0) as mds_custo_seguro,
                            COALESCE(SUM(((CASE WHEN COALESCE(mn.frete_total, 0) > 0 AND mn.frete_total <= ${LIMITE_FRETE_MINUTA} THEN mn.frete_total ELSE 0 END) * 0.0925) / GREATEST(COALESCE(rm.total_trechos, 0) + COALESCE(rc.total_manif_coleta, 1), 1)), 0) as mds_impostos,
                            BOOL_OR(
                                COALESCE(mn.coleta_custo, 0) < 0 OR COALESCE(mn.coleta_custo, 0) > ${LIMITE_PONTA_MINUTA}
                                OR COALESCE(mn.entrega_custo, 0) < 0 OR COALESCE(mn.entrega_custo, 0) > ${LIMITE_PONTA_MINUTA}
                                OR (COALESCE(mn.seguro_rcfdc, 0) + COALESCE(mn.seguro_rctrc, 0)) < 0 OR (COALESCE(mn.seguro_rcfdc, 0) + COALESCE(mn.seguro_rctrc, 0)) > ${LIMITE_PONTA_MINUTA}
                                OR COALESCE(mn.frete_total, 0) < 0 OR COALESCE(mn.frete_total, 0) > ${LIMITE_FRETE_MINUTA}
                            ) as tem_anomalia_custo_pontas
                        FROM minutas_de_coletas mc
                        JOIN minuta mn ON mn.id_minuta = mc.id_minuta
                        LEFT JOIN rateio_minuta_coleta rm ON rm.minuta = mn.id_minuta
                        LEFT JOIN rateio_coleta rc ON rc.id_coleta = mc.id_coleta
                        GROUP BY mc.id_coleta
                    )
                    SELECT
                        ml.id_manifesto::text,
                        COUNT(DISTINCT ml.minuta)::text as total_coletas,
                        COALESCE(SUM(GREATEST(COALESCE(cma.qtd_minutas, 0), 1)), 0)::text as total_minutas_coleta,
                        COALESCE(SUM(GREATEST(COALESCE(c.total_peso, 0), COALESCE(cma.mds_peso_kg, 0))), 0)::text as soma_peso_kg,
                        COALESCE(SUM(GREATEST(COALESCE(c.total_cubo, 0), COALESCE(c.cubagem_rodoviario, 0), COALESCE(cma.mds_peso_cubado_kg, 0))), 0)::text as soma_peso_cubado_kg,
                        COALESCE(SUM(GREATEST(COALESCE(c.total_taxado, 0), COALESCE(c.total_peso, 0), COALESCE(cma.mds_peso_taxado_kg, 0))), 0)::text as soma_peso_taxado_kg,
                        COALESCE(SUM(GREATEST(
                            CASE
                                WHEN c.metragem_cubica > 0 AND c.metragem_cubica <= 120 THEN c.metragem_cubica
                                WHEN COALESCE(c.total_cubo, c.cubagem_rodoviario, 0) > 0 AND (COALESCE(c.total_cubo, c.cubagem_rodoviario, 0) / 250.0) <= 120 THEN COALESCE(c.total_cubo, c.cubagem_rodoviario, 0) / 250.0
                                ELSE 0
                            END,
                            COALESCE(cma.mds_cubo_m3, 0)
                        )), 0)::text as soma_cubo_m3,
                        COALESCE(SUM(GREATEST(
                            CASE
                                WHEN c.metragem_cubica > 0 THEN c.metragem_cubica
                                WHEN COALESCE(c.total_cubo, c.cubagem_rodoviario, 0) > 0 THEN COALESCE(c.total_cubo, c.cubagem_rodoviario, 0) / 250.0
                                ELSE 0
                            END,
                            COALESCE(cma.mds_cubo_m3_bruto, 0)
                        )), 0)::text as soma_cubo_m3_bruto,
                        COALESCE(SUM(GREATEST(COALESCE(c.total_volumes, 0), COALESCE(cma.mds_volumes, 0))), 0)::text as soma_volumes,
                        COALESCE(SUM(GREATEST(COALESCE(c.total_nf_valor, 0), COALESCE(c.valor_total_notas, 0), COALESCE(cma.mds_nf_valor, 0))), 0)::text as soma_nf_valor,
                        COALESCE(SUM(COALESCE(cma.mds_frete_bruto, 0)), 0)::text as soma_frete_bruto,
                        COALESCE(SUM(COALESCE(cma.mds_frete_rateado, 0)), 0)::text as soma_frete_rateado,
                        COALESCE(SUM(COALESCE(cma.mds_custo_coleta, 0)), 0)::text as soma_custo_coleta,
                        COALESCE(SUM(COALESCE(cma.mds_custo_entrega, 0)), 0)::text as soma_custo_entrega,
                        COALESCE(SUM(COALESCE(cma.mds_custo_seguro, 0)), 0)::text as soma_custo_seguro,
                        COALESCE(SUM(COALESCE(cma.mds_impostos, 0)), 0)::text as soma_impostos,
                        (
                            COALESCE(BOOL_OR(cma.tem_anomalia_custo_pontas), false)
                            OR BOOL_OR(COALESCE(c.coleta_custo, 0) < 0 OR COALESCE(c.coleta_custo, 0) > ${LIMITE_PONTA_MINUTA})
                        ) as tem_anomalia_custo_pontas
                    FROM manifesto_list ml
                    JOIN manifestos_filtrados mf ON mf.id_manifesto = ml.id_manifesto
                    JOIN coleta c ON c.id_coleta = ml.minuta
                    LEFT JOIN coleta_minutas_agg cma ON cma.id_coleta = c.id_coleta
                    WHERE ml.tipo = 2
                    GROUP BY ml.id_manifesto;
                `, [input.dataInicio, input.dataFim]),
                isRemetenteOrDestinatarioSearch
                    ? telemetriaDb.query<{ id_manifesto: string }>(`
                        WITH manifestos_filtrados AS (
                            SELECT id_manifesto
                            FROM manifesto m
                            WHERE m.prev_saida_data::text NOT LIKE '0000%'
                              AND LEFT(m.prev_saida_data::text, 10) >= $1
                              AND LEFT(m.prev_saida_data::text, 10) <= $2
                              AND m.status != 3
                        ),
                        forn_match AS MATERIALIZED (
                            SELECT id_local::bigint as id_local
                            FROM fornecedores
                            WHERE fantasia ILIKE $3
                               OR razao ILIKE $3
                               OR cnpj ILIKE $3
                        )
                        SELECT DISTINCT ml.id_manifesto::text as id_manifesto
                        FROM manifesto_list ml
                        JOIN manifestos_filtrados mf ON mf.id_manifesto = ml.id_manifesto
                        JOIN minuta mn ON mn.id_minuta = ml.minuta
                        WHERE ml.tipo = 1
                          AND ${input.searchField === "REMETENTE" ? "mn.id_origem" : "mn.id_destino"} IN (SELECT id_local FROM forn_match)
                        UNION
                        SELECT DISTINCT ml.id_manifesto::text as id_manifesto
                        FROM manifesto_list ml
                        JOIN manifestos_filtrados mf ON mf.id_manifesto = ml.id_manifesto
                        JOIN coleta c ON c.id_coleta = ml.minuta
                        LEFT JOIN minuta mn ON mn.coleta_numero = c.id_coleta AND COALESCE(mn.status, 0) NOT IN (9, 13, 99)
                        WHERE ml.tipo = 2
                          AND (
                              ${input.searchField === "REMETENTE" ? "COALESCE(NULLIF(c.id_origem, 0), c.id_cliente)" : "c.id_destino"} IN (SELECT id_local FROM forn_match)
                              OR ${input.searchField === "REMETENTE" ? "mn.id_origem" : "mn.id_destino"} IN (SELECT id_local FROM forn_match)
                          );
                    `, [input.dataInicio, input.dataFim, `%${searchQueryTrimmed}%`])
                    : Promise.resolve({ rows: [] as { id_manifesto: string }[] }),
            ]);

            const manifestosComClienteSet = isRemetenteOrDestinatarioSearch
                ? new Set(manifestosClienteResult.rows.map((r) => r.id_manifesto))
                : null;

            const rows = queryResult.rows;
            const mapaColetasPorManifesto = new Map<string, ColetaManifestoAggRow>();
            for (const cRow of coletasResult.rows) {
                mapaColetasPorManifesto.set(cRow.id_manifesto, cRow);
            }

            const opsSelecionadas = (input.tiposOperacao && input.tiposOperacao.length > 0)
                ? input.tiposOperacao
                : (input.tipoOperacao && input.tipoOperacao !== "TODAS" ? [input.tipoOperacao] : []);
            const minutasOpSelecionadas = input.filtroMinutaOperacao ?? [];
            const temMinutaOpColeta = minutasOpSelecionadas.includes("COLETA");
            const temMinutaOpEntrega = minutasOpSelecionadas.includes("ENTREGA");

            const temOpColeta = temMinutaOpColeta || (minutasOpSelecionadas.length === 0 && (opsSelecionadas.includes("COLETA") || opsSelecionadas.includes("COLETA_ENTREGA")));
            const temOpEntrega = temMinutaOpEntrega || (minutasOpSelecionadas.length === 0 && (opsSelecionadas.includes("ENTREGA") || opsSelecionadas.includes("COLETA_ENTREGA")));

            // 2. Processa cada viagem cruzando com as regras da planilha de capacidade
            const viagensProcessadas = rows.map((r) => {
                const colAgg = mapaColetasPorManifesto.get(r.id_manifesto);
                const parceiroIdentificado = identificarParceiroBrudam(r.fornecedor_nome) || "Outros / Próprio";
                const origemBruta = r.origem_aero || r.origem_unidade || "";
                const destinoBruto = r.destino_aero || r.destino_unidade || "";
                const origem = normalizarNomeUnidade(origemBruta) || "Origem não inf.";
                const destino = normalizarNomeUnidade(destinoBruto) || (r.tipo_manifesto_id === "4" || (Number(colAgg?.total_coletas) || 0) > 0 ? "Coleta / Entrega Local" : "Destino não inf.");

                const rotaContratual = encontrarRotaCompativel(parceiroIdentificado, origem, destino, rotasContratuais);
                const veiculoFrota = cadastroFrota.get(normalizarPlaca(r.placa)) ?? null;

                // Define capacidade oficial com normalização inteligente (Brudam saneado > Cadastro Frota > Rota Contratual > Padrão)
                const { tipoVeiculo, capacidadeKg, capacidadeM3, modalidade } = inferirCapacidadeVeiculo(
                    rotaContratual,
                    r.capacidade_veiculo_kg,
                    r.capacidade_veiculo_m3,
                    r.modelo_veiculo,
                    r.tipo_veiculo_banco,
                    veiculoFrota
                );

                const isDiffDest = (
                    (Boolean(r.destino_aero) && r.destino_aero !== r.origem_aero) ||
                    (Boolean(r.destino_unidade) && r.destino_unidade !== r.origem_unidade)
                );
                const isTransferencia = isDiffDest && r.tipo_manifesto_id === "1" && ["15", "9", "46", "16", "95", "47", "49"].includes(r.servico_id || "");

                const qtdEntregasDiretas = Number(r.total_minutas) || 0;
                const qtdColetas = Number(colAgg?.total_coletas) || 0;
                const qtdMinutasColetaDiretas = Number(r.minutas_coleta_diretas) || 0;
                const qtdMinutasEntregaDiretas = Number(r.minutas_entrega_diretas) || 0;
                const qtdMinutasViaColeta = Number(colAgg?.total_minutas_coleta) || 0;

                const temMinutaColeta = (qtdColetas + qtdMinutasViaColeta + qtdMinutasColetaDiretas) > 0;
                const temMinutaEntrega = qtdMinutasEntregaDiretas > 0;

                const temEntrega = !isTransferencia && qtdEntregasDiretas > 0;
                const temColeta = !isTransferencia && (qtdColetas > 0 || qtdEntregasDiretas === 0);

                let tipoOperacao: "TRANSFERENCIA" | "COLETA_ENTREGA" | "COLETA" | "ENTREGA";
                let tipoOperacaoDescricao: string;

                if (isTransferencia) {
                    tipoOperacao = "TRANSFERENCIA";
                    tipoOperacaoDescricao = "Transferência";
                } else if (temColeta && temEntrega) {
                    tipoOperacao = "COLETA_ENTREGA";
                    tipoOperacaoDescricao = "Coleta e Entrega";
                } else if (qtdColetas > 0) {
                    tipoOperacao = "COLETA";
                    tipoOperacaoDescricao = "Coleta";
                } else {
                    tipoOperacao = "ENTREGA";
                    tipoOperacaoDescricao = "Entrega";
                }

                // Custo conciliado 100% com o fechamento do Financeiro e saneado contra outliers aberrantes do ERP Brudam
                const saneamentoCusto = sanearCustoManifesto(r.custo_motorista, r.valor_total_km, r.pedagio);
                const custoViagem = saneamentoCusto.custoViagem;
                const temAnomaliaCustoPontas = Boolean(r.tem_anomalia_custo_pontas) || Boolean(colAgg?.tem_anomalia_custo_pontas);
                const motivosAnomaliaCusto = [...saneamentoCusto.motivosAnomaliaCusto];
                if (temAnomaliaCustoPontas) {
                    motivosAnomaliaCusto.push("Custos de pontas (coleta/entrega/seguro) aberrantes nas minutas");
                }
                const temAnomaliaCusto = saneamentoCusto.temAnomaliaCusto || temAnomaliaCustoPontas;
                const motivoAnomaliaCusto = motivosAnomaliaCusto.join(" • ");

                const isColetaActive = !isTransferencia && temOpColeta && !temOpEntrega;
                const isEntregaActive = !isTransferencia && temOpEntrega && !temOpColeta;

                const pesoEntregaKg = Number(r.soma_peso_kg) || 0;
                const pesoColetaKg = Number(colAgg?.soma_peso_kg) || 0;
                const cuboEntregaM3 = Number(r.soma_cubo_m3) || 0;
                const cuboColetaM3 = Number(colAgg?.soma_cubo_m3) || 0;
                const cuboBrutoEntregaM3 = Number(r.soma_cubo_m3_bruto) || 0;
                const cuboBrutoColetaM3 = Number(colAgg?.soma_cubo_m3_bruto) || 0;
                const volEntrega = Number(r.soma_volumes) || 0;
                const volColeta = Number(colAgg?.soma_volumes) || 0;
                const minEntrega = Number(r.total_minutas) || 0;
                const minColeta = Number(colAgg?.total_minutas_coleta) || 0;
                const nfEntrega = Number(r.soma_nf_valor) || 0;
                const nfColeta = Number(colAgg?.soma_nf_valor) || 0;

                const recRateadaEntrega = Number(r.soma_frete_rateado) || 0;
                const recRateadaColeta = Number(colAgg?.soma_frete_rateado) || 0;
                const recBrutaEntrega = Number(r.soma_frete_bruto) || 0;
                const recBrutaColeta = Number(colAgg?.soma_frete_bruto) || 0;
                const cColEntrega = Number(r.soma_custo_coleta) || 0;
                const cColColeta = Number(colAgg?.soma_custo_coleta) || 0;
                const cEntEntrega = Number(r.soma_custo_entrega) || 0;
                const cEntColeta = Number(colAgg?.soma_custo_entrega) || 0;
                const cSegEntrega = Number(r.soma_custo_seguro) || 0;
                const cSegColeta = Number(colAgg?.soma_custo_seguro) || 0;
                const impEntrega = Number(r.soma_impostos) || 0;
                const impColeta = Number(colAgg?.soma_impostos) || 0;

                const pesoCarregadoKg = isColetaActive ? pesoColetaKg : (isEntregaActive ? pesoEntregaKg : (pesoEntregaKg + pesoColetaKg));
                const cuboCarregadoM3 = isColetaActive ? cuboColetaM3 : (isEntregaActive ? cuboEntregaM3 : (cuboEntregaM3 + cuboColetaM3));
                const cuboCarregadoM3Bruto = (isColetaActive ? cuboBrutoColetaM3 : (isEntregaActive ? cuboBrutoEntregaM3 : (cuboBrutoEntregaM3 + cuboBrutoColetaM3))) || cuboCarregadoM3;
                const temAnomaliaVolume = cuboCarregadoM3Bruto > 150 || (cuboCarregadoM3Bruto > cuboCarregadoM3 * 2);
                const totalVolumes = isColetaActive ? volColeta : (isEntregaActive ? volEntrega : (volEntrega + volColeta));
                const totalMinutas = isColetaActive ? minColeta : (isEntregaActive ? minEntrega : (minEntrega + minColeta));
                const totalMinutasEntrega = qtdMinutasEntregaDiretas;
                const totalMinutasColeta = qtdMinutasViaColeta + qtdMinutasColetaDiretas;
                const totalColetas = isEntregaActive ? 0 : (Number(colAgg?.total_coletas) || 0);
                const valorMercadoriaNf = isColetaActive ? nfColeta : (isEntregaActive ? nfEntrega : (nfEntrega + nfColeta));
                
                // Receitas e Custos Operacionais das Pontas
                const receitaRateada = isColetaActive ? recRateadaColeta : (isEntregaActive ? recRateadaEntrega : (recRateadaEntrega + recRateadaColeta)); // Frete bruto rateado
                const receitaBrutaMinutas = isColetaActive ? recBrutaColeta : (isEntregaActive ? recBrutaEntrega : (recBrutaEntrega + recBrutaColeta));
                const custoColetaRateado = isColetaActive ? cColColeta : (isEntregaActive ? cColEntrega : (cColEntrega + cColColeta));
                const custoEntregaRateado = isColetaActive ? cEntColeta : (isEntregaActive ? cEntEntrega : (cEntEntrega + cEntColeta));
                const custoSeguroRateado = isColetaActive ? cSegColeta : (isEntregaActive ? cSegEntrega : (cSegEntrega + cSegColeta));
                const impostosRateados = isColetaActive ? impColeta : (isEntregaActive ? impEntrega : (impEntrega + impColeta)); // 9,25% PIS/COFINS
                const custoPontasRateado = custoColetaRateado + custoEntregaRateado + custoSeguroRateado + impostosRateados;

                // Receita Líquida disponível para cobrir a transferência
                const receitaLiquidaRateada = Math.max(0, receitaRateada - custoPontasRateado);

                // Cálculos de ocupação (com limite de segurança de saturação para integridade gerencial)
                const ocupacaoPesoPct = capacidadeKg > 0 ? Math.min(150, Math.round((pesoCarregadoKg / capacidadeKg) * 100)) : 0;
                const ocupacaoCuboPct = capacidadeM3 > 0 ? Math.min(150, Math.round((cuboCarregadoM3 / capacidadeM3) * 100)) : 0;
                const ocupacaoGeralPct = Math.max(ocupacaoPesoPct, ocupacaoCuboPct);
                const gargalo = ocupacaoPesoPct >= ocupacaoCuboPct ? "PESO" : "VOLUME";

                const nivelOcupacao: "CRITICA" | "ATENCAO" | "IDEAL" = 
                    ocupacaoGeralPct < 50 ? "CRITICA" : (ocupacaoGeralPct < 75 ? "ATENCAO" : "IDEAL");

                // Cálculos de Lucro Líquido Real (Receita Líquida - Custo do Parceiro)
                const margemFinanceira = receitaLiquidaRateada - custoViagem;
                const margemPercentual = receitaLiquidaRateada > 0 ? Math.round((margemFinanceira / receitaLiquidaRateada) * 100) : (custoViagem > 0 ? -100 : 0);
                const resultadoFinanceiro: "LUCRO" | "PREJUIZO" = margemFinanceira >= 0 ? "LUCRO" : "PREJUIZO";

                return {
                    idManifesto: r.id_manifesto,
                    data: r.prev_saida_data,
                    saidaEfetiva: r.saida_efetiva_data,
                    statusDescricao: r.status_descricao || "Encerrado",
                    parceiro: parceiroIdentificado,
                    fornecedorRazao: r.fornecedor_nome || "—",
                    placa: r.placa || "—",
                    modelo: r.modelo_veiculo || "—",
                    origem,
                    destino,
                    rotaDescricao: `${origem} ➔ ${destino}`,
                    tipoOperacao,
                    tipoOperacaoDescricao,
                    modalidade,
                    tipoVeiculo,
                    capacidadeKg,
                    capacidadeM3,
                    pesoCarregadoKg,
                    cuboCarregadoM3,
                    cuboCarregadoM3Bruto,
                    temAnomaliaVolume,
                    totalVolumes,
                    totalMinutas,
                    totalMinutasEntrega,
                    totalMinutasColeta,
                    temMinutaColeta,
                    temMinutaEntrega,
                    totalColetas,
                    valorMercadoriaNf,
                    ocupacaoPesoPct,
                    ocupacaoCuboPct,
                    ocupacaoGeralPct,
                    gargalo,
                    nivelOcupacao,
                    custoViagem,
                    custoViagemBruto: saneamentoCusto.custoViagemBruto,
                    temAnomaliaCusto,
                    motivoAnomaliaCusto,
                    receitaRateada,
                    receitaBrutaMinutas,
                    custoPontasRateado,
                    custoColetaRateado,
                    custoEntregaRateado,
                    custoSeguroRateado,
                    impostosRateados,
                    receitaLiquidaRateada,
                    margemFinanceira,
                    margemPercentual,
                    resultadoFinanceiro,
                    tipoManifestoId: r.tipo_manifesto_id,
                    tipoManifestoDescricao: r.tipo_manifesto_descricao || "Outro",
                    rotaContratualLinha: rotaContratual?.linha || null,
                    distanciaKm: rotaContratual?.totalKm || 0,
                };
            });

            // 3. Aplicação dos filtros do usuário
            const datasSet = input.datasEspecificas && input.datasEspecificas.length > 0
                ? new Set(input.datasEspecificas)
                : null;
            const mesesSet = input.mesesEspecificos && input.mesesEspecificos.length > 0
                ? new Set(input.mesesEspecificos)
                : null;
            const parceirosSet = input.parceiros && input.parceiros.length > 0
                ? new Set(input.parceiros.map(p => p.toLowerCase()))
                : (input.parceiro ? new Set([input.parceiro.toLowerCase()]) : null);
            const tiposVeiculoSet = input.tiposVeiculo && input.tiposVeiculo.length > 0
                ? new Set(input.tiposVeiculo)
                : (input.tipoVeiculo ? new Set([input.tipoVeiculo]) : null);
            const statusManifSet = input.statusManifestos && input.statusManifestos.length > 0
                ? new Set(input.statusManifestos.map(s => s.toLowerCase()))
                : (input.statusManifesto ? new Set([input.statusManifesto.toLowerCase()]) : null);
            const tiposManifSet = input.tiposManifesto && input.tiposManifesto.length > 0
                ? new Set(input.tiposManifesto.map(t => t.toLowerCase()))
                : (input.tipoManifesto ? new Set([input.tipoManifesto.toLowerCase()]) : null);
            const ocupacoesSet = input.statusOcupacoes && input.statusOcupacoes.length > 0
                ? new Set(input.statusOcupacoes)
                : (input.statusOcupacao && input.statusOcupacao !== "TODAS" ? new Set([input.statusOcupacao]) : null);
            const margensSet = input.statusMargens && input.statusMargens.length > 0
                ? new Set(input.statusMargens)
                : (input.statusMargem && input.statusMargem !== "TODAS" ? new Set([input.statusMargem]) : null);

            const viagensFiltradas = viagensProcessadas.filter((v) => {
                if (datasSet && !datasSet.has(v.data)) return false;
                if (mesesSet && !mesesSet.has(v.data.substring(0, 7))) return false;
                if (input.modalidade && input.modalidade !== "TODAS" && v.modalidade !== input.modalidade) return false;
                if (opsSelecionadas.length > 0) {
                    const matchOp = opsSelecionadas.some((op) => {
                        if (op === "TRANSFERENCIA") return v.tipoOperacao === "TRANSFERENCIA";
                        if (op === "COLETA_ENTREGA") return v.tipoOperacao !== "TRANSFERENCIA";
                        if (op === "COLETA") return v.tipoOperacao === "COLETA" || v.tipoOperacao === "COLETA_ENTREGA";
                        if (op === "ENTREGA") return v.tipoOperacao === "ENTREGA" || v.tipoOperacao === "COLETA_ENTREGA";
                        return false;
                    });
                    if (!matchOp) return false;
                }
                if (minutasOpSelecionadas.length > 0) {
                    const matchMinutaOp = minutasOpSelecionadas.some((mOp) => {
                        if (mOp === "COLETA") return v.temMinutaColeta;
                        if (mOp === "ENTREGA") return v.temMinutaEntrega;
                        return false;
                    });
                    if (!matchMinutaOp) return false;
                }
                if (parceirosSet && !parceirosSet.has(v.parceiro.toLowerCase())) return false;
                if (input.origem && normalizarNomeUnidade(v.origem).toLowerCase() !== normalizarNomeUnidade(input.origem).toLowerCase()) return false;
                if (input.destino && normalizarNomeUnidade(v.destino).toLowerCase() !== normalizarNomeUnidade(input.destino).toLowerCase()) return false;
                if (tiposVeiculoSet && !tiposVeiculoSet.has(v.tipoVeiculo)) return false;
                if (statusManifSet && !statusManifSet.has(v.statusDescricao.toLowerCase())) return false;
                if (tiposManifSet && !tiposManifSet.has(v.tipoManifestoDescricao.toLowerCase()) && !tiposManifSet.has((v.tipoManifestoId || "").toLowerCase())) return false;
                if (ocupacoesSet && !ocupacoesSet.has(v.nivelOcupacao)) return false;
                if (margensSet && !margensSet.has(v.resultadoFinanceiro)) return false;

                if (input.search) {
                    const q = input.search.toLowerCase().trim();
                    if (!q) return true;
                    const campo = input.searchField || "TODOS";

                    if (campo === "PLACA") {
                        return v.placa.toLowerCase().includes(q);
                    }
                    if (campo === "MANIFESTO") {
                        return v.idManifesto.toLowerCase().includes(q.replace(/^#/, ""));
                    }
                    if (campo === "PARCEIRO") {
                        return (
                            v.parceiro.toLowerCase().includes(q) ||
                            v.fornecedorRazao.toLowerCase().includes(q)
                        );
                    }
                    if (campo === "REMETENTE" || campo === "DESTINATARIO") {
                        return manifestosComClienteSet ? manifestosComClienteSet.has(v.idManifesto) : false;
                    }

                    const qNormalized = q.replace(/\s*->\s*/g, " ➔ ");
                    const match = v.idManifesto.includes(q.replace(/^#/, "")) ||
                        v.placa.toLowerCase().includes(q) ||
                        v.origem.toLowerCase().includes(q) ||
                        v.destino.toLowerCase().includes(q) ||
                        v.rotaDescricao.toLowerCase().includes(q) ||
                        v.rotaDescricao.toLowerCase().includes(qNormalized) ||
                        v.parceiro.toLowerCase().includes(q) ||
                        v.fornecedorRazao.toLowerCase().includes(q) ||
                        v.statusDescricao.toLowerCase().includes(q) ||
                        v.tipoOperacaoDescricao.toLowerCase().includes(q) ||
                        v.tipoManifestoDescricao.toLowerCase().includes(q);
                    if (!match) return false;
                }
                return true;
            });

            // 4. Agregações para KPIs Globais
            const totalViagens = viagensFiltradas.length;
            const somaPesoCarregado = viagensFiltradas.reduce((acc, v) => acc + v.pesoCarregadoKg, 0);
            const somaCapacidadePeso = viagensFiltradas.reduce((acc, v) => acc + v.capacidadeKg, 0);
            const somaCuboCarregado = viagensFiltradas.reduce((acc, v) => acc + v.cuboCarregadoM3, 0);
            const somaCapacidadeCubo = viagensFiltradas.reduce((acc, v) => acc + v.capacidadeM3, 0);

            // Blindagem matemática: taxa média não pode estourar 100% por anomalias
            const taxaMediaOcupacaoPeso = somaCapacidadePeso > 0 ? Math.min(100, Math.round((somaPesoCarregado / somaCapacidadePeso) * 100)) : 0;
            const taxaMediaOcupacaoCubo = somaCapacidadeCubo > 0 ? Math.min(100, Math.round((somaCuboCarregado / somaCapacidadeCubo) * 100)) : 0;
            const totalAnomaliasVolume = viagensFiltradas.filter(v => v.temAnomaliaVolume).length;
            const totalAnomaliasCusto = viagensFiltradas.filter(v => v.temAnomaliaCusto).length;

            const receitaTotalRateada = viagensFiltradas.reduce((acc, v) => acc + v.receitaRateada, 0);
            const receitaLiquidaTotalRateada = viagensFiltradas.reduce((acc, v) => acc + v.receitaLiquidaRateada, 0);
            const custoPontasTotal = viagensFiltradas.reduce((acc, v) => acc + v.custoPontasRateado, 0);
            const custoTotalParceiros = viagensFiltradas.reduce((acc, v) => acc + v.custoViagem, 0);
            const margemTotal = receitaLiquidaTotalRateada - custoTotalParceiros;
            const margemTotalPct = receitaLiquidaTotalRateada > 0 ? Math.round((margemTotal / receitaLiquidaTotalRateada) * 100) : 0;

            const capacidadeOciosaKg = Math.max(0, somaCapacidadePeso - somaPesoCarregado);
            const capacidadeOciosaM3 = Math.max(0, somaCapacidadeCubo - somaCuboCarregado);

            const qtdSubutilizadas = viagensFiltradas.filter(v => v.nivelOcupacao === "CRITICA").length;
            const qtdPrejuizo = viagensFiltradas.filter(v => v.resultadoFinanceiro === "PREJUIZO").length;

            // 5. Agregações por Parceiro (Ranking)
            const mapaParceiros = new Map<string, {
                parceiro: string;
                viagens: number;
                somaPeso: number;
                somaCapPeso: number;
                somaCubo: number;
                somaCapCubo: number;
                receitaBruta: number;
                receitaLiquida: number;
                custo: number;
                margem: number;
            }>();

            for (const v of viagensFiltradas) {
                const item = mapaParceiros.get(v.parceiro) || {
                    parceiro: v.parceiro,
                    viagens: 0,
                    somaPeso: 0,
                    somaCapPeso: 0,
                    somaCubo: 0,
                    somaCapCubo: 0,
                    receitaBruta: 0,
                    receitaLiquida: 0,
                    custo: 0,
                    margem: 0,
                };
                item.viagens++;
                item.somaPeso += v.pesoCarregadoKg;
                item.somaCapPeso += v.capacidadeKg;
                item.somaCubo += v.cuboCarregadoM3;
                item.somaCapCubo += v.capacidadeM3;
                item.receitaBruta += v.receitaRateada;
                item.receitaLiquida += v.receitaLiquidaRateada;
                item.custo += v.custoViagem;
                item.margem += v.margemFinanceira;
                mapaParceiros.set(v.parceiro, item);
            }

            const rankingParceiros = Array.from(mapaParceiros.values()).map(p => {
                const ocupPeso = p.somaCapPeso > 0 ? Math.min(100, Math.round((p.somaPeso / p.somaCapPeso) * 100)) : 0;
                const ocupCubo = p.somaCapCubo > 0 ? Math.min(100, Math.round((p.somaCubo / p.somaCapCubo) * 100)) : 0;
                return {
                    parceiro: p.parceiro,
                    viagens: p.viagens,
                    ocupacaoMediaPeso: ocupPeso,
                    ocupacaoMediaCubo: ocupCubo,
                    ocupacaoGeral: Math.max(ocupPeso, ocupCubo),
                    receitaTotal: p.receitaBruta,
                    receitaLiquidaTotal: p.receitaLiquida,
                    custoTotal: p.custo,
                    margemTotal: p.margem,
                    margemPct: p.receitaLiquida > 0 ? Math.round((p.margem / p.receitaLiquida) * 100) : 0,
                };
            }).sort((a, b) => b.viagens - a.viagens);

            // 6. Ranking de Rotas Subutilizadas (Menor ocupação)
            const mapaRotas = new Map<string, { rota: string; viagens: number; ocupacaoSoma: number; prejuizoSoma: number; custoTotal: number; receitaTotal: number; receitaLiquidaTotal: number; margemTotal: number }>();
            for (const v of viagensFiltradas) {
                const item = mapaRotas.get(v.rotaDescricao) || { rota: v.rotaDescricao, viagens: 0, ocupacaoSoma: 0, prejuizoSoma: 0, custoTotal: 0, receitaTotal: 0, receitaLiquidaTotal: 0, margemTotal: 0 };
                item.viagens++;
                item.ocupacaoSoma += v.ocupacaoGeralPct;
                item.custoTotal += v.custoViagem;
                item.receitaTotal += v.receitaRateada;
                item.receitaLiquidaTotal += v.receitaLiquidaRateada;
                item.margemTotal += v.margemFinanceira;
                if (v.resultadoFinanceiro === "PREJUIZO") item.prejuizoSoma++;
                mapaRotas.set(v.rotaDescricao, item);
            }

            const rotasAnalise = Array.from(mapaRotas.values()).map(r => ({
                rota: r.rota,
                viagens: r.viagens,
                ocupacaoMedia: Math.round(r.ocupacaoSoma / r.viagens),
                prejuizoQtd: r.prejuizoSoma,
                receitaTotal: r.receitaTotal,
                receitaLiquidaTotal: r.receitaLiquidaTotal,
                custoTotal: r.custoTotal,
                margemTotal: r.margemTotal,
            }));

            const rotasPiorOcupacao = [...rotasAnalise]
                .filter(r => r.viagens >= 2)
                .sort((a, b) => a.ocupacaoMedia - b.ocupacaoMedia)
                .slice(0, 8);

            const rotasMaiorMovimento = [...rotasAnalise]
                .sort((a, b) => b.receitaLiquidaTotal - a.receitaLiquidaTotal)
                .slice(0, 8);

            // 7. Distribuição das viagens
            const distribuicaoOcupacao = {
                IDEAL: viagensFiltradas.filter(v => v.nivelOcupacao === "IDEAL").length,
                ATENCAO: viagensFiltradas.filter(v => v.nivelOcupacao === "ATENCAO").length,
                CRITICA: viagensFiltradas.filter(v => v.nivelOcupacao === "CRITICA").length,
            };

            const distribuicaoGargalo = {
                PESO: viagensFiltradas.filter(v => v.gargalo === "PESO").length,
                VOLUME: viagensFiltradas.filter(v => v.gargalo === "VOLUME").length,
            };

            return {
                kpis: {
                    totalViagens,
                    taxaMediaOcupacaoPeso,
                    taxaMediaOcupacaoCubo,
                    taxaMediaGeral: Math.max(taxaMediaOcupacaoPeso, taxaMediaOcupacaoCubo),
                    receitaTotalRateada,
                    receitaLiquidaTotalRateada,
                    custoPontasTotal,
                    custoTotalParceiros,
                    margemTotal,
                    margemTotalPct,
                    capacidadeOciosaKg,
                    capacidadeOciosaM3,
                    qtdSubutilizadas,
                    qtdPrejuizo,
                    totalAnomaliasVolume,
                    totalAnomaliasCusto,
                    totalTransferencias: viagensFiltradas.filter(v => v.tipoOperacao === "TRANSFERENCIA").length,
                    totalColetasEntregas: viagensFiltradas.filter(v => v.tipoOperacao !== "TRANSFERENCIA").length,
                    totalColetas: viagensFiltradas.filter(v => v.tipoOperacao === "COLETA" || v.tipoOperacao === "COLETA_ENTREGA").length,
                    totalEntregas: viagensFiltradas.filter(v => v.tipoOperacao === "ENTREGA" || v.tipoOperacao === "COLETA_ENTREGA").length,
                },
                contadoresGlobais: {
                    totalTransferencias: viagensProcessadas.filter(v => v.tipoOperacao === "TRANSFERENCIA").length,
                    totalColetasEntregas: viagensProcessadas.filter(v => v.tipoOperacao !== "TRANSFERENCIA").length,
                    totalColetas: viagensProcessadas.filter(v => v.tipoOperacao === "COLETA" || v.tipoOperacao === "COLETA_ENTREGA").length,
                    totalEntregas: viagensProcessadas.filter(v => v.tipoOperacao === "ENTREGA" || v.tipoOperacao === "COLETA_ENTREGA").length,
                    comMinutaColeta: viagensProcessadas.filter(v => v.tipoOperacao !== "TRANSFERENCIA" && v.temMinutaColeta).length,
                    comMinutaEntrega: viagensProcessadas.filter(v => v.tipoOperacao !== "TRANSFERENCIA" && v.temMinutaEntrega).length,
                },
                rankingParceiros,
                rotasPiorOcupacao,
                rotasMaiorMovimento,
                distribuicaoOcupacao,
                distribuicaoGargalo,
                viagens: viagensFiltradas,
                parceirosDisponiveis: Array.from(new Set(viagensProcessadas.map(v => v.parceiro))).sort(),
                origensDisponiveis: Array.from(new Set(viagensProcessadas.map(v => v.origem))).filter(Boolean).sort(),
                destinosDisponiveis: Array.from(new Set(viagensProcessadas.map(v => v.destino))).filter(Boolean).sort(),
                statusDisponiveis: Array.from(new Set(viagensProcessadas.map(v => v.statusDescricao))).filter(Boolean).sort(),
                tiposManifestoDisponiveis: Array.from(new Set(viagensProcessadas.map(v => v.tipoManifestoDescricao))).filter(Boolean).sort(),
            };
        }),

    obterMinutasManifesto: protectedProcedure
        .input(z.object({
            idManifesto: z.string()
        }))
        .query(async ({ input }) => {
            // 1. Busca os dados e custos totais do manifesto
            const manifestoRes = await telemetriaDb.query(`
                SELECT 
                    m.id_manifesto,
                    m.tipo::text as tipo_manifesto_id,
                    m.servico::text as servico_id,
                    LEFT(m.prev_saida_data::text, 10) as prev_saida_data,
                    m.base::text as base_id,
                    m.destino::text as destino_id,
                    m.transf_origem::text as transf_origem_id,
                    m.transf_destino::text as transf_destino_id,
                    uo.cidade as base_cidade,
                    ud.cidade as destino_cidade,
                    COALESCE(m.custo_motorista, 0) as custo_motorista,
                    COALESCE(m.valor_total_km, 0) as valor_total_km,
                    COALESCE(m.pedagio, 0) as pedagio
                FROM manifesto m
                LEFT JOIN unidades uo ON uo.id_unidade::text = m.base::text
                LEFT JOIN unidades ud ON ud.id_unidade::text = m.destino::text
                WHERE m.id_manifesto = $1;
            `, [input.idManifesto]);

            const mRow = manifestoRes.rows[0];
            const saneamentoManifestoModal = sanearCustoManifesto(
                mRow?.custo_motorista,
                mRow?.valor_total_km,
                mRow?.pedagio
            );
            const custoTotalManifesto = mRow
                ? ((saneamentoManifestoModal.cMotValido > 0 ? saneamentoManifestoModal.cMotValido : saneamentoManifestoModal.vKmValido) + saneamentoManifestoModal.pedValido)
                : 0;
            const prevSaidaData = mRow?.prev_saida_data || null;
            const manifTipoId = String(mRow?.tipo_manifesto_id || "");
            const manifTransfOrigem = String(mRow?.transf_origem_id || "");
            const manifTransfDestino = String(mRow?.transf_destino_id || "");
            const manifBaseCidade = String(mRow?.base_cidade || "");
            const manifDestinoCidade = String(mRow?.destino_cidade || "");

            // 2. Busca todas as minutas vinculadas (diretas tipo = 1 OU geradas por coletas tipo = 2)
            const [minutasQuery, coletasQuery] = await Promise.all([
                telemetriaDb.query(`
                    WITH coletas_manif AS (
                        SELECT DISTINCT
                            c.id_coleta,
                            COALESCE(NULLIF(TRIM(f.fantasia), ''), NULLIF(TRIM(f.razao), ''), 'Cliente #' || COALESCE(c.id_cliente::text, '')) as remetente_nome
                        FROM manifesto_list ml
                        JOIN coleta c ON c.id_coleta = ml.minuta
                        LEFT JOIN fornecedores f ON f.id_local = c.id_cliente
                        WHERE ml.id_manifesto = $1
                          AND ml.tipo = 2
                    ),
                    minutas_via_coleta AS (
                        SELECT 
                            mn.id_minuta,
                            cm.id_coleta,
                            cm.remetente_nome
                        FROM coletas_manif cm
                        JOIN minuta mn ON mn.coleta_numero = cm.id_coleta
                        WHERE COALESCE(mn.status, 0) NOT IN (9, 13, 99)
                          AND (
                              $2::text IS NULL
                              OR (
                                  mn.cte_data >= ($2::date - interval '7 days')::date::text
                                  AND mn.cte_data <= ($2::date + interval '15 days')::date::text
                              )
                          )
                        UNION
                        SELECT 
                            mn.id_minuta,
                            cm.id_coleta,
                            cm.remetente_nome
                        FROM coletas_manif cm
                        JOIN frete_hist fh ON fh.coleta = cm.id_coleta::int
                        JOIN minuta mn ON mn.id_minuta = fh.frete
                        WHERE COALESCE(mn.status, 0) NOT IN (9, 13, 99)
                    ),
                    minutas_diretas AS (
                        SELECT DISTINCT
                            ml.minuta as id_minuta,
                            NULL::bigint as id_coleta,
                            NULL::text as remetente_nome
                        FROM manifesto_list ml
                        WHERE ml.id_manifesto = $1
                          AND ml.tipo = 1
                    ),
                    todas_minutas_manif AS (
                        SELECT DISTINCT ON (id_minuta)
                            id_minuta,
                            id_coleta,
                            remetente_nome
                        FROM (
                            SELECT id_minuta, id_coleta, remetente_nome, 1 as prioridade FROM minutas_via_coleta
                            UNION ALL
                            SELECT id_minuta, id_coleta, remetente_nome, 2 as prioridade FROM minutas_diretas
                        ) u
                        ORDER BY id_minuta, prioridade ASC
                    ),
                    todos_manifestos_minuta AS (
                        SELECT 
                            tmm.id_minuta as minuta,
                            ml2.id_manifesto,
                            COALESCE(m2.custo_motorista, 0) as custo_motorista,
                            COALESCE(m2.valor_total_km, 0) as valor_total_km,
                            COALESCE(m2.pedagio, 0) as pedagio,
                            (SELECT COALESCE(SUM(COALESCE(mn3.total_taxado, mn3.total_peso)), 1) 
                             FROM manifesto_list ml3 
                             JOIN minuta mn3 ON mn3.id_minuta = ml3.minuta 
                             WHERE ml3.id_manifesto = ml2.id_manifesto
                               AND ml3.tipo = 1) as peso_manifesto
                        FROM todas_minutas_manif tmm
                        JOIN manifesto_list ml2 ON ml2.minuta = tmm.id_minuta AND ml2.tipo = 1
                        JOIN manifesto m2 ON m2.id_manifesto = ml2.id_manifesto
                        WHERE m2.status != 3 AND m2.tipo IN (1, 2, 4)
                    ),
                    resumo_transf_minuta AS (
                        SELECT 
                            tmm.minuta,
                            COUNT(DISTINCT tmm.id_manifesto) as total_manifestos_real,
                            SUM(
                                (COALESCE(mn.total_taxado, mn.total_peso) / GREATEST(tmm.peso_manifesto, 1)) * (
                                    (CASE
                                        WHEN COALESCE(tmm.custo_motorista, 0) > 0 AND tmm.custo_motorista <= ${LIMITE_CUSTO_MOTORISTA} THEN tmm.custo_motorista
                                        WHEN COALESCE(tmm.valor_total_km, 0) > 0 AND tmm.valor_total_km <= ${LIMITE_VALOR_KM} THEN tmm.valor_total_km
                                        ELSE 0
                                    END) +
                                    (CASE WHEN COALESCE(tmm.pedagio, 0) > 0 AND tmm.pedagio <= ${LIMITE_PEDAGIO} THEN tmm.pedagio ELSE 0 END)
                                )
                            ) as soma_custo_transferencias
                        FROM todos_manifestos_minuta tmm
                        JOIN minuta mn ON mn.id_minuta = tmm.minuta
                        GROUP BY tmm.minuta
                    )
                    SELECT 
                        mn.id_minuta::text,
                        tmm.id_coleta::text as id_coleta,
                        tmm.remetente_nome,
                        COALESCE(NULLIF(TRIM(fo.fantasia), ''), NULLIF(TRIM(fo.razao), ''), tmm.remetente_nome) as cliente_remetente,
                        COALESCE(NULLIF(TRIM(fd.fantasia), ''), NULLIF(TRIM(fd.razao), '')) as cliente_destinatario,
                        COALESCE(mn.total_volumes, 0)::int as total_volumes,
                        COALESCE(mn.total_peso, 0)::float as total_peso,
                        COALESCE(mn.total_cubo, 0)::float as total_cubo,
                        COALESCE(mn.total_taxado, mn.total_peso, 0)::float as total_taxado,
                        CASE 
                            WHEN (mn.metragem_cubica > 120 OR (mn.metragem_cubica > 30 AND mn.total_peso > 50 AND (mn.metragem_cubica / GREATEST(mn.total_peso, 1)) > 0.2)) THEN
                                LEAST(GREATEST(mn.total_peso / 250.0, 0.5), 30.0)::float
                            WHEN mn.metragem_cubica > 0 THEN mn.metragem_cubica::float 
                            WHEN mn.total_cubo > 0 AND (mn.total_cubo / 250.0) <= 120 THEN (mn.total_cubo / 250.0)::float 
                            WHEN mn.total_cubo > 0 THEN LEAST(GREATEST(mn.total_peso / 250.0, 0.5), 30.0)::float
                            ELSE 0 
                        END as volume_m3,
                        CASE 
                            WHEN mn.metragem_cubica > 0 THEN mn.metragem_cubica::float 
                            WHEN mn.total_cubo > 0 THEN (mn.total_cubo / 250.0)::float 
                            ELSE 0 
                        END as volume_m3_original,
                        (mn.metragem_cubica > 120 OR (mn.metragem_cubica > 30 AND mn.total_peso > 50 AND (mn.metragem_cubica / GREATEST(mn.total_peso, 1)) > 0.2)) as anomalia_volume,
                        COALESCE(mn.total_nf_valor, 0)::float as total_nf_valor,
                        CASE WHEN COALESCE(mn.frete_total, 0) > 0 AND mn.frete_total <= ${LIMITE_FRETE_MINUTA} THEN mn.frete_total::float ELSE 0::float END as frete_total,
                        CASE WHEN COALESCE(mn.coleta_custo, 0) > 0 AND mn.coleta_custo <= ${LIMITE_PONTA_MINUTA} THEN mn.coleta_custo::float ELSE 0::float END as coleta_custo,
                        CASE WHEN COALESCE(mn.entrega_custo, 0) > 0 AND mn.entrega_custo <= ${LIMITE_PONTA_MINUTA} THEN mn.entrega_custo::float ELSE 0::float END as entrega_custo,
                        CASE WHEN (COALESCE(mn.seguro_rcfdc, 0) + COALESCE(mn.seguro_rctrc, 0)) > 0 AND (COALESCE(mn.seguro_rcfdc, 0) + COALESCE(mn.seguro_rctrc, 0)) <= ${LIMITE_PONTA_MINUTA} THEN (COALESCE(mn.seguro_rcfdc, 0) + COALESCE(mn.seguro_rctrc, 0))::float ELSE 0::float END as seguro,
                        (
                            COALESCE(mn.coleta_custo, 0) < 0 OR COALESCE(mn.coleta_custo, 0) > ${LIMITE_PONTA_MINUTA}
                            OR COALESCE(mn.entrega_custo, 0) < 0 OR COALESCE(mn.entrega_custo, 0) > ${LIMITE_PONTA_MINUTA}
                            OR (COALESCE(mn.seguro_rcfdc, 0) + COALESCE(mn.seguro_rctrc, 0)) < 0 OR (COALESCE(mn.seguro_rcfdc, 0) + COALESCE(mn.seguro_rctrc, 0)) > ${LIMITE_PONTA_MINUTA}
                            OR COALESCE(mn.frete_total, 0) < 0 OR COALESCE(mn.frete_total, 0) > ${LIMITE_FRETE_MINUTA}
                        ) as anomalia_custo,
                        (COALESCE(mn.coleta_custo, 0) + COALESCE(mn.entrega_custo, 0) + COALESCE(mn.seguro_rcfdc, 0) + COALESCE(mn.seguro_rctrc, 0))::float as pontas_custo_original,
                        mn.origem,
                        mn.destino,
                        mn.transf_origem::text as mn_transf_origem,
                        mn.transf_destino::text as mn_transf_destino,
                        LEFT(mn.cte_data::text, 10) as cte_data,
                        LEFT(mn.coleta_data::text, 10) as coleta_data,
                        LEFT(mn.prev_entrega::text, 10) as prev_entrega,
                        LEFT(mn.data_entrega::text, 10) as data_entrega,
                        mn.chave,
                        mn.cte_numero::text,
                        (COALESCE(rtm.total_manifestos_real, 0) + CASE WHEN tmm.id_coleta IS NOT NULL THEN 1 ELSE 0 END)::int as total_manifestos,
                        COALESCE(rtm.soma_custo_transferencias, 0)::float as soma_todas_transf
                    FROM todas_minutas_manif tmm
                    JOIN minuta mn ON mn.id_minuta = tmm.id_minuta
                    LEFT JOIN resumo_transf_minuta rtm ON rtm.minuta = tmm.id_minuta
                    LEFT JOIN fornecedores fo ON fo.id_local = mn.id_origem
                    LEFT JOIN fornecedores fd ON fd.id_local = mn.id_destino
                    ORDER BY mn.total_peso DESC;
                `, [input.idManifesto, prevSaidaData]),
                // 3. Busca as coletas (tipo = 2) da tabela coleta para cobrir coletas sem minuta emitida ou com diferença de peso
                telemetriaDb.query(`
                    SELECT 
                        c.id_coleta::text as id_coleta,
                        COALESCE(NULLIF(TRIM(f.fantasia), ''), NULLIF(TRIM(f.razao), ''), 'Cliente #' || COALESCE(c.id_cliente::text, '')) as remetente_nome,
                        COALESCE(NULLIF(TRIM(fo.fantasia), ''), NULLIF(TRIM(fo.razao), ''), NULLIF(TRIM(f.fantasia), ''), NULLIF(TRIM(f.razao), ''), 'Cliente #' || COALESCE(c.id_cliente::text, '')) as cliente_remetente,
                        COALESCE(NULLIF(TRIM(fd.fantasia), ''), NULLIF(TRIM(fd.razao), '')) as cliente_destinatario,
                        COALESCE(c.total_volumes, 0)::int as total_volumes,
                        COALESCE(c.total_peso, 0)::float as total_peso,
                        COALESCE(c.total_cubo, c.cubagem_rodoviario, 0)::float as total_cubo,
                        GREATEST(COALESCE(c.total_peso, 0), COALESCE(c.total_cubo, 0))::float as total_taxado,
                        CASE 
                            WHEN c.metragem_cubica > 0 AND c.metragem_cubica <= 120 THEN c.metragem_cubica::float
                            WHEN COALESCE(c.total_cubo, c.cubagem_rodoviario, 0) > 0 AND (COALESCE(c.total_cubo, c.cubagem_rodoviario, 0) / 250.0) <= 120 THEN (COALESCE(c.total_cubo, c.cubagem_rodoviario, 0) / 250.0)::float
                            ELSE 0
                        END as volume_m3,
                        GREATEST(COALESCE(c.total_nf_valor, 0), COALESCE(c.valor_total_notas, 0))::float as total_nf_valor,
                        CASE WHEN COALESCE(c.coleta_custo, 0) > 0 AND c.coleta_custo <= ${LIMITE_PONTA_MINUTA} THEN c.coleta_custo::float ELSE 0::float END as coleta_custo,
                        (COALESCE(c.coleta_custo, 0) < 0 OR COALESCE(c.coleta_custo, 0) > ${LIMITE_PONTA_MINUTA}) as anomalia_custo,
                        COALESCE(c.coleta_custo, 0)::float as pontas_custo_original,
                        COALESCE(u.sigla, u.fantasia, 'COLETA') as origem_unidade
                    FROM (
                        SELECT DISTINCT ml.minuta
                        FROM manifesto_list ml
                        WHERE ml.id_manifesto = $1
                          AND ml.tipo = 2
                    ) ml_col
                    JOIN coleta c ON c.id_coleta = ml_col.minuta
                    LEFT JOIN fornecedores f ON f.id_local = c.id_cliente
                    LEFT JOIN fornecedores fo ON fo.id_local = c.id_origem
                    LEFT JOIN fornecedores fd ON fd.id_local = c.id_destino
                    LEFT JOIN unidades u ON u.id_unidade = c.unidade
                    ORDER BY c.total_peso DESC;
                `, [input.idManifesto])
            ]);

            // Verifica se alguma coleta não possui minutas geradas (ou possui peso na coleta maior que a soma das minutas geradas)
            const pesoMinutasPorColeta = new Map<string, { qtd: number; somaPeso: number; somaTaxado: number }>();
            for (const m of minutasQuery.rows) {
                if (m.id_coleta) {
                    const atual = pesoMinutasPorColeta.get(m.id_coleta) || { qtd: 0, somaPeso: 0, somaTaxado: 0 };
                    atual.qtd += 1;
                    atual.somaPeso += Number(m.total_peso) || 0;
                    atual.somaTaxado += Number(m.total_taxado) || 0;
                    pesoMinutasPorColeta.set(m.id_coleta, atual);
                }
            }

            const coletasComplementares: Array<Record<string, unknown>> = [];
            for (const c of coletasQuery.rows) {
                const statsMinutas = pesoMinutasPorColeta.get(c.id_coleta);
                const pesoColeta = Number(c.total_peso) || 0;
                if (!statsMinutas || statsMinutas.qtd === 0) {
                    // Coleta ainda sem minutas emitidas: exibe a Coleta diretamente com seu peso real
                    coletasComplementares.push({
                        id_minuta: `COL-${c.id_coleta}`,
                        id_coleta: c.id_coleta,
                        remetente_nome: c.remetente_nome,
                        cliente_remetente: c.cliente_remetente || c.remetente_nome,
                        cliente_destinatario: c.cliente_destinatario || null,
                        tipo_registro: "COLETA",
                        total_volumes: Number(c.total_volumes) || 0,
                        total_peso: pesoColeta,
                        total_cubo: Number(c.total_cubo) || 0,
                        total_taxado: Math.max( Number(c.total_taxado) || 0, pesoColeta ),
                        volume_m3: Number(c.volume_m3) || 0,
                        volume_m3_original: Number(c.volume_m3) || 0,
                        anomalia_volume: false,
                        total_nf_valor: Number(c.total_nf_valor) || 0,
                        frete_total: 0,
                        coleta_custo: Number(c.coleta_custo) || 0,
                        entrega_custo: 0,
                        seguro: 0,
                        anomalia_custo: Boolean(c.anomalia_custo),
                        pontas_custo_original: Number(c.pontas_custo_original) || 0,
                        origem: c.remetente_nome || c.origem_unidade,
                        destino: c.origem_unidade || "Base",
                        chave: null,
                        cte_numero: `Coleta #${c.id_coleta}`,
                        total_manifestos: 1,
                        soma_todas_transf: 0,
                    });
                } else if (pesoColeta > statsMinutas.somaPeso + 0.5) {
                    // Coleta com minutas parciais (peso na coleta supera a soma das minutas emitidas)
                    const diffPeso = Number((pesoColeta - statsMinutas.somaPeso).toFixed(2));
                    coletasComplementares.push({
                        id_minuta: `COL-${c.id_coleta}`,
                        id_coleta: c.id_coleta,
                        remetente_nome: c.remetente_nome,
                        cliente_remetente: c.cliente_remetente || c.remetente_nome,
                        cliente_destinatario: c.cliente_destinatario || null,
                        tipo_registro: "COLETA",
                        total_volumes: 0,
                        total_peso: diffPeso,
                        total_cubo: 0,
                        total_taxado: diffPeso,
                        volume_m3: 0,
                        volume_m3_original: 0,
                        anomalia_volume: false,
                        total_nf_valor: 0,
                        frete_total: 0,
                        coleta_custo: 0,
                        entrega_custo: 0,
                        seguro: 0,
                        anomalia_custo: false,
                        pontas_custo_original: 0,
                        origem: c.remetente_nome || c.origem_unidade,
                        destino: c.origem_unidade || "Base",
                        chave: null,
                        cte_numero: `Saldo Coleta #${c.id_coleta}`,
                        total_manifestos: 1,
                        soma_todas_transf: 0,
                    });
                }
            }

            const todosRegistros = [
                ...minutasQuery.rows.map(r => ({ ...r, tipo_registro: "MINUTA" })),
                ...coletasComplementares,
            ];

            const somaTaxadoManifesto = Math.max(
                todosRegistros.reduce((acc, m) => acc + (Number(m.total_taxado) || Number(m.total_peso) || 0), 0),
                1
            );

            return todosRegistros.map(m => {
                const freteTotal = Number(m.frete_total) || 0;
                const coletaCusto = Number(m.coleta_custo) || 0;
                const entregaCusto = Number(m.entrega_custo) || 0;
                const seguro = Number(m.seguro) || 0;
                const pesoTaxado = Number(m.total_taxado) || Number(m.total_peso) || 0;
                const totalManifestos = Math.max(Number(m.total_manifestos) || 1, 1);
                const somaTodasTransf = Number(m.soma_todas_transf) || 0;

                // 1. Custo de transferência DESTE manifesto (esta perna da viagem)
                const custoTransfTrecho = (pesoTaxado / somaTaxadoManifesto) * custoTotalManifesto;

                // 2. Lucro Real Global da Minuta (conforme cálculo exato do Brudam)
                const custoTotalOperacionalMinuta = somaTodasTransf + (m.id_coleta ? custoTransfTrecho : 0) + coletaCusto + entregaCusto + seguro;
                const impostoTotal = freteTotal * 0.0925;
                const lucroGlobalMinuta = freteTotal - custoTotalOperacionalMinuta - impostoTotal;
                const margemGlobalMinutaPct = freteTotal > 0 ? (lucroGlobalMinuta / freteTotal) * 100 : 0;

                // 3. Apropriação proporcional deste Trecho / Manifesto (Alinhado 100% à query da tabela principal)
                const freteRateadoTrecho = freteTotal / totalManifestos;
                const impostoTrecho = impostoTotal / totalManifestos;
                const seguroTrecho = seguro / totalManifestos;
                const coletaTrecho = coletaCusto / totalManifestos;
                const entregaTrecho = entregaCusto / totalManifestos;
                const custoPontasTrecho = seguroTrecho + coletaTrecho + entregaTrecho;
                const receitaLiquidaTrecho = freteRateadoTrecho - custoPontasTrecho - impostoTrecho;
                const resultadoLucroTrecho = receitaLiquidaTrecho - custoTransfTrecho;
                const custoOperacionalTrecho = custoTransfTrecho + custoPontasTrecho;

                // 4. Classificação da Minuta neste Manifesto: COLETA vs ENTREGA
                // - Regra 1 (Vínculo de Coleta no Manifesto): veio via manifesto_list.tipo = 2 (possui id_coleta ou tipo_registro = COLETA)
                // - Regra 2 (Rota / Origem-Destino): origem da minuta = destino do manifesto => Coleta (puxando carga para a base destino);
                //   destino da minuta = origem do manifesto e destino final no cliente => Entrega
                // - Regra 3 (Previsão de Entrega vs Data da Viagem): se prev_entrega é vários dias após a viagem (ou a viagem ocorre na data de coleta/emissão antes da entrega), é Coleta; se ocorre no dia da prev_entrega/data_entrega ou após, é Entrega.
                let operacaoMinuta: "COLETA" | "ENTREGA" = "ENTREGA";
                let motivoOperacaoMinuta = "Manifesto de Entrega (manifesto_list tipo = 1)";

                const mnTransfOrig = String(m.mn_transf_origem || "");
                const mnTransfDest = String(m.mn_transf_destino || "");
                const mnOrigCid = String(m.origem || "");
                const mnDestCid = String(m.destino || "");
                const prevEntregaStr = m.prev_entrega ? String(m.prev_entrega) : "";
                const dataEntregaStr = m.data_entrega ? String(m.data_entrega) : "";
                const coletaDataStr = m.coleta_data ? String(m.coleta_data) : (m.cte_data ? String(m.cte_data) : "");

                if (m.tipo_registro === "COLETA" || Boolean(m.id_coleta)) {
                    operacaoMinuta = "COLETA";
                    motivoOperacaoMinuta = m.id_coleta ? `Vinculada à Coleta #${m.id_coleta} no manifesto` : "Registro de Coleta";
                } else {
                    const origemMinutaIgualDestinoManif =
                        (Boolean(manifTransfDestino) && manifTransfDestino !== "0" && mnTransfOrig === manifTransfDestino && mnTransfOrig !== manifTransfOrigem) ||
                        (Boolean(manifDestinoCidade) && manifDestinoCidade !== "0" && mnOrigCid === manifDestinoCidade && mnOrigCid !== manifBaseCidade);

                    const destinoMinutaIgualOrigemManif =
                        (Boolean(manifTransfOrigem) && manifTransfOrigem !== "0" && mnTransfDest === manifTransfOrigem) ||
                        (Boolean(manifBaseCidade) && manifBaseCidade !== "0" && mnDestCid === manifBaseCidade);

                    if (origemMinutaIgualDestinoManif && !destinoMinutaIgualOrigemManif) {
                        operacaoMinuta = "COLETA";
                        motivoOperacaoMinuta = "Origem da minuta coincide com o destino do manifesto";
                    } else if (destinoMinutaIgualOrigemManif) {
                        operacaoMinuta = "ENTREGA";
                        motivoOperacaoMinuta = "Destino da minuta na praça do manifesto (entrega ao cliente)";
                    } else if (prevSaidaData && prevEntregaStr && !prevEntregaStr.startsWith("0000")) {
                        const dtViagem = new Date(prevSaidaData + "T12:00:00").getTime();
                        const dtPrev = new Date(prevEntregaStr + "T12:00:00").getTime();
                        const diffDiasPrev = Math.round((dtPrev - dtViagem) / (1000 * 60 * 60 * 24));

                        if (dataEntregaStr && dataEntregaStr === prevSaidaData) {
                            operacaoMinuta = "ENTREGA";
                            motivoOperacaoMinuta = `Entregue na data da viagem (${dataEntregaStr})`;
                        } else if (diffDiasPrev <= 0) {
                            operacaoMinuta = "ENTREGA";
                            motivoOperacaoMinuta = `Viagem no dia ou após a previsão de entrega (${prevEntregaStr})`;
                        } else if (
                            coletaDataStr === prevSaidaData &&
                            diffDiasPrev >= 2 &&
                            ["2", "3", "4"].includes(manifTipoId)
                        ) {
                            operacaoMinuta = "COLETA";
                            motivoOperacaoMinuta = `Coletada em ${coletaDataStr} com previsão de entrega para ${prevEntregaStr}`;
                        }
                    }
                }

                return {
                    idMinuta: String(m.id_minuta),
                    idColeta: m.id_coleta ? String(m.id_coleta) : null,
                    remetenteColeta: m.remetente_nome ? String(m.remetente_nome) : null,
                    clienteRemetente: m.cliente_remetente ? String(m.cliente_remetente) : (m.remetente_nome ? String(m.remetente_nome) : null),
                    clienteDestinatario: m.cliente_destinatario ? String(m.cliente_destinatario) : null,
                    tipoRegistro: (m.tipo_registro as "MINUTA" | "COLETA") || "MINUTA",
                    operacaoMinuta,
                    motivoOperacaoMinuta,
                    prevEntrega: prevEntregaStr && !prevEntregaStr.startsWith("0000") ? prevEntregaStr : null,
                    dataEntrega: dataEntregaStr && !dataEntregaStr.startsWith("0000") ? dataEntregaStr : null,
                    coletaData: coletaDataStr && !coletaDataStr.startsWith("0000") ? coletaDataStr : null,
                    volumes: Number(m.total_volumes) || 0,
                    pesoKg: Number(m.total_peso) || 0,
                    pesoCubadoKg: Number(m.total_cubo) || 0,
                    pesoTaxadoKg: pesoTaxado,
                    cuboM3: Number(m.volume_m3) || 0,
                    cuboM3Original: Number(m.volume_m3_original) || 0,
                    anomaliaVolume: Boolean(m.anomalia_volume),
                    anomaliaCusto: Boolean(m.anomalia_custo),
                    pontasCustoOriginal: Number(m.pontas_custo_original) || 0,
                    valorNf: Number(m.total_nf_valor) || 0,
                    freteTotal,
                    freteRateado: freteRateadoTrecho,
                    receitaLiquida: receitaLiquidaTrecho,
                    custoTransf: custoTransfTrecho,
                    custoOperacionalTotal: custoOperacionalTrecho,
                    resultadoLucro: resultadoLucroTrecho,
                    coletaCusto: coletaTrecho,
                    entregaCusto: entregaTrecho,
                    seguro: seguroTrecho,
                    imposto: impostoTrecho,
                    // Dados consolidados da carga (padrão Brudam)
                    lucroGlobalMinuta,
                    margemGlobalMinutaPct,
                    somaTodasTransf,
                    totalManifestos,
                    origem: m.origem ? String(m.origem) : null,
                    destino: m.destino ? String(m.destino) : null,
                    chave: m.chave ? String(m.chave) : null,
                    cteNumero: m.cte_numero ? String(m.cte_numero) : null,
                };
            });
        }),
});
