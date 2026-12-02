"use client";

import { useState, useMemo, useEffect, useRef, Fragment } from "react";
import { api } from "@/trpc/react";
import Link from "next/link";
import { format, startOfWeek, endOfWeek, startOfMonth, endOfMonth } from "date-fns";
import { ptBR } from "date-fns/locale";
import { keepPreviousData } from "@tanstack/react-query";
import { TruckLoader } from "@/components/TruckLoader";
import { getBrudamManifestoUrl, getBrudamMinutaUrl } from "@/utils/brudam";

type PeriodoFiltro = "HOJE" | "SEMANA" | "MES" | "DIA_CUSTOM" | "MES_CUSTOM";
type NivelOcupacaoItem = "CRITICA" | "ATENCAO" | "IDEAL";
type MargemItem = "LUCRO" | "PREJUIZO";
type TipoOperacaoItem = "TRANSFERENCIA" | "COLETA" | "ENTREGA" | "COLETA_ENTREGA";
type CampoBuscaFiltro = "TODOS" | "PLACA" | "MANIFESTO" | "PARCEIRO" | "REMETENTE" | "DESTINATARIO";

function MultiSelectDropdown({
    label,
    placeholder,
    options,
    selected,
    onChange,
    minWidth = "min-w-[165px]",
}: {
    label: string;
    placeholder: string;
    options: { value: string; label: string }[];
    selected: string[];
    onChange: (vals: string[]) => void;
    minWidth?: string;
}) {
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open) return;
        const handler = (e: MouseEvent) => {
            if (ref.current && !ref.current.contains(e.target as Node)) {
                setOpen(false);
            }
        };
        document.addEventListener("mousedown", handler);
        return () => document.removeEventListener("mousedown", handler);
    }, [open]);

    const toggleOption = (val: string) => {
        if (selected.includes(val)) {
            onChange(selected.filter((x) => x !== val));
        } else {
            onChange([...selected, val]);
        }
    };

    const displayText = useMemo(() => {
        if (selected.length === 0) return placeholder;
        if (selected.length === 1) {
            return options.find((o) => o.value === selected[0])?.label ?? selected[0];
        }
        return `${selected.length} selecionados`;
    }, [selected, options, placeholder]);

    return (
        <div className={`space-y-1.5 relative ${minWidth}`} ref={ref}>
            <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">{label}</p>
            <button
                type="button"
                onClick={() => setOpen((o) => !o)}
                className={`w-full text-sm bg-white border rounded-lg px-3 py-1.5 text-left flex items-center justify-between gap-2 focus:outline-none focus:ring-2 focus:ring-orange-400 transition-colors ${
                    selected.length > 0 ? "border-orange-300 bg-orange-50/40 text-orange-900 font-semibold" : "border-slate-200 text-slate-700"
                }`}
            >
                <span className="truncate max-w-[200px]">{displayText}</span>
                <div className="flex items-center gap-1 shrink-0">
                    {selected.length > 0 && (
                        <span
                            onClick={(e) => {
                                e.stopPropagation();
                                onChange([]);
                            }}
                            title="Limpar seleção"
                            className="text-[10px] px-1.5 py-0.2 rounded-full bg-orange-200/80 hover:bg-orange-300 text-orange-900 font-extrabold cursor-pointer"
                        >
                            ✕
                        </span>
                    )}
                    <span className="text-[10px] text-slate-400">▼</span>
                </div>
            </button>
            {open && (
                <div className="absolute left-0 top-full mt-1 z-50 bg-white border border-slate-200 rounded-xl shadow-xl min-w-[230px] max-w-[320px] max-h-64 overflow-y-auto p-1.5 space-y-0.5">
                    <div className="flex items-center justify-between px-2 py-1 border-b border-slate-100 mb-1">
                        <button
                            type="button"
                            onClick={() => onChange([])}
                            className="text-[11px] font-bold text-orange-600 hover:underline"
                        >
                            Todos (Limpar)
                        </button>
                        {options.length > 1 && (
                            <button
                                type="button"
                                onClick={() => onChange(options.map((o) => o.value))}
                                className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 hover:underline"
                            >
                                Marcar todos
                            </button>
                        )}
                    </div>
                    {options.length === 0 ? (
                        <p className="text-xs text-slate-400 px-2 py-2 text-center">Nenhuma opção disponível</p>
                    ) : (
                        options.map((opt) => {
                            const checked = selected.includes(opt.value);
                            return (
                                <label
                                    key={opt.value}
                                    className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition-colors ${
                                        checked ? "bg-orange-50 text-orange-900 font-bold" : "text-slate-700 hover:bg-slate-50"
                                    }`}
                                >
                                    <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() => toggleOption(opt.value)}
                                        className="rounded border-slate-300 text-orange-600 focus:ring-orange-500 h-3.5 w-3.5"
                                    />
                                    <span className="truncate">{opt.label}</span>
                                </label>
                            );
                        })
                    )}
                </div>
            )}
        </div>
    );
}

function fmtMoeda(val: number): string {
    return val.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function fmtNum(val: number): string {
    return val.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
}

function renderBadgeStatusManifesto(status: string) {
    const s = (status || "").toUpperCase();
    if (s.includes("ENCERRADO") || s.includes("FINALIZADO")) {
        return (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                Encerrado
            </span>
        );
    }
    if (s.includes("ROTA") || s.includes("SAIDA EFETIVA")) {
        return (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                <span className="h-1.5 w-1.5 rounded-full bg-blue-500 animate-pulse" />
                Em Rota
            </span>
        );
    }
    if (s.includes("ABERTO") || s.includes("AGUARDANDO SAIDA") || s.includes("AGUARDANDO")) {
        return (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                Aguardando Saída
            </span>
        );
    }
    if (s.includes("PENDENCIA") || s.includes("PENDÊNCIA")) {
        return (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-orange-50 text-orange-700 border border-orange-200">
                <span className="h-1.5 w-1.5 rounded-full bg-orange-500" />
                Com Pendência
            </span>
        );
    }
    if (s.includes("CANCELADO")) {
        return (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                Cancelado
            </span>
        );
    }
    return (
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
            {status || "Indefinido"}
        </span>
    );
}

function renderBadgeTipoVeiculo(tipo: string) {
    const cls =
        tipo === "CAVALO MECANICO" ? "bg-purple-50 text-purple-700 border border-purple-200" :
            (tipo === "ONIBUS" ? "bg-amber-50 text-amber-800 border border-amber-200" :
                (tipo === "VUC / 3/4" ? "bg-emerald-50 text-emerald-700 border border-emerald-200" : "bg-blue-50 text-blue-700 border border-blue-200"));
    const label =
        tipo === "CAVALO MECANICO" ? "Cavalo" :
            (tipo === "ONIBUS" ? "🚌 Ônibus" :
                (tipo === "VUC / 3/4" ? "VUC / 3/4" : "Truck"));
    return <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold ${cls}`}>{label}</span>;
}

export default function AproveitamentoFrotaPage() {
    const hoje = new Date();
    const [periodo, setPeriodo] = useState<PeriodoFiltro>("SEMANA");
    const [diaCustomInput, setDiaCustomInput] = useState(format(hoje, "yyyy-MM-dd"));
    const [diasSelecionados, setDiasSelecionados] = useState<string[]>([format(hoje, "yyyy-MM-dd")]);
    const [mesCustomInput, setMesCustomInput] = useState(format(hoje, "yyyy-MM"));
    const [mesesSelecionados, setMesesSelecionados] = useState<string[]>([format(hoje, "yyyy-MM")]);

    const [parceirosFiltro, setParceirosFiltro] = useState<string[]>([]);
    const [origemFiltro, setOrigemFiltro] = useState<string>("");
    const [destinoFiltro, setDestinoFiltro] = useState<string>("");
    const [tiposVeiculoFiltro, setTiposVeiculoFiltro] = useState<string[]>([]);
    const [modalidadeFiltro, setModalidadeFiltro] = useState<"TODAS" | "CAMINHAO" | "ONIBUS">("TODAS");
    const [tiposOperacaoFiltro, setTiposOperacaoFiltro] = useState<TipoOperacaoItem[]>([]);
    const [filtroMinutaOperacao, setFiltroMinutaOperacao] = useState<("COLETA" | "ENTREGA")[]>([]);
    const [statusManifestosFiltro, setStatusManifestosFiltro] = useState<string[]>([]);
    const [tiposManifestoFiltro, setTiposManifestoFiltro] = useState<string[]>([]);
    const [ocupacoesFiltro, setOcupacoesFiltro] = useState<NivelOcupacaoItem[]>([]);
    const [margensFiltro, setMargensFiltro] = useState<MargemItem[]>([]);
    const [campoBusca, setCampoBusca] = useState<CampoBuscaFiltro>("TODOS");
    const [searchInput, setSearchInput] = useState("");
    const [searchQuery, setSearchQuery] = useState("");

    const temOperacaoColetaOuEntregaSelecionada = useMemo(() => {
        return tiposOperacaoFiltro.some(
            (op) => op === "COLETA" || op === "ENTREGA" || op === "COLETA_ENTREGA"
        );
    }, [tiposOperacaoFiltro]);

    const toggleFiltroMinutaOperacao = (tipo: "COLETA" | "ENTREGA") => {
        setFiltroMinutaOperacao((prev) =>
            prev.includes(tipo) ? prev.filter((item) => item !== tipo) : [...prev, tipo]
        );
    };

    const isSomenteColetaAtivo = useMemo(() => {
        if (temOperacaoColetaOuEntregaSelecionada && filtroMinutaOperacao.length === 1 && filtroMinutaOperacao[0] === "COLETA") {
            return true;
        }
        if (tiposOperacaoFiltro.length === 0) return false;
        const temColeta = tiposOperacaoFiltro.includes("COLETA");
        const temOutros = tiposOperacaoFiltro.some((op) => op !== "COLETA");
        return temColeta && !temOutros && filtroMinutaOperacao.length === 0;
    }, [tiposOperacaoFiltro, temOperacaoColetaOuEntregaSelecionada, filtroMinutaOperacao]);

    const isSomenteEntregaAtivo = useMemo(() => {
        if (temOperacaoColetaOuEntregaSelecionada && filtroMinutaOperacao.length === 1 && filtroMinutaOperacao[0] === "ENTREGA") {
            return true;
        }
        if (tiposOperacaoFiltro.length === 0) return false;
        const temEntrega = tiposOperacaoFiltro.includes("ENTREGA");
        const temOutros = tiposOperacaoFiltro.some((op) => op !== "ENTREGA");
        return temEntrega && !temOutros && filtroMinutaOperacao.length === 0;
    }, [tiposOperacaoFiltro, temOperacaoColetaOuEntregaSelecionada, filtroMinutaOperacao]);

    // Debounce na busca para evitar refetch a cada caractere digitado
    useEffect(() => {
        const timer = setTimeout(() => {
            setSearchQuery(searchInput);
        }, 350);
        return () => clearTimeout(timer);
    }, [searchInput]);

    // Modal de detalhes
    const [manifestoModalId, setManifestoModalId] = useState<string | null>(null);
    const [manifestoSelecionado, setManifestoSelecionado] = useState<any>(null);
    const [buscaMinutaModal, setBuscaMinutaModal] = useState("");
    const [operacaoMinutaModalFiltro, setOperacaoMinutaModalFiltro] = useState<"TODAS" | "COLETA" | "ENTREGA">("TODAS");

    // Ordenação da tabela
    const [ordenacao, setOrdenacao] = useState<"data" | "menorOcupacao" | "maiorPrejuizo" | "maiorCarga">("data");

    // Intervalo de datas
    const { dataInicio, dataFim, datasEspecificas, mesesEspecificos } = useMemo(() => {
        switch (periodo) {
            case "HOJE":
                return { dataInicio: format(hoje, "yyyy-MM-dd"), dataFim: format(hoje, "yyyy-MM-dd"), datasEspecificas: undefined, mesesEspecificos: undefined };
            case "SEMANA": {
                const s = startOfWeek(hoje, { weekStartsOn: 1 });
                const e = endOfWeek(hoje, { weekStartsOn: 1 });
                return { dataInicio: format(s, "yyyy-MM-dd"), dataFim: format(e, "yyyy-MM-dd"), datasEspecificas: undefined, mesesEspecificos: undefined };
            }
            case "MES": {
                const s = startOfMonth(hoje);
                const e = endOfMonth(hoje);
                return { dataInicio: format(s, "yyyy-MM-dd"), dataFim: format(e, "yyyy-MM-dd"), datasEspecificas: undefined, mesesEspecificos: undefined };
            }
            case "DIA_CUSTOM": {
                const lista = diasSelecionados.length > 0 ? [...diasSelecionados].sort() : [diaCustomInput];
                return {
                    dataInicio: lista[0]!,
                    dataFim: lista[lista.length - 1]!,
                    datasEspecificas: lista,
                    mesesEspecificos: undefined,
                };
            }
            case "MES_CUSTOM": {
                const lista = mesesSelecionados.length > 0 ? [...mesesSelecionados].sort() : [mesCustomInput];
                const baseFirst = new Date(lista[0]! + "-01T12:00:00");
                const baseLast = new Date(lista[lista.length - 1]! + "-01T12:00:00");
                const s = startOfMonth(baseFirst);
                const e = endOfMonth(baseLast);
                return {
                    dataInicio: format(s, "yyyy-MM-dd"),
                    dataFim: format(e, "yyyy-MM-dd"),
                    datasEspecificas: undefined,
                    mesesEspecificos: lista,
                };
            }
        }
    }, [periodo, diaCustomInput, diasSelecionados, mesCustomInput, mesesSelecionados]);

    const { data, isLoading, isFetching } = api.aproveitamento.obterAnaliseAproveitamento.useQuery(
        {
            dataInicio,
            dataFim,
            datasEspecificas,
            mesesEspecificos,
            parceiros: parceirosFiltro.length > 0 ? parceirosFiltro : undefined,
            origem: origemFiltro || undefined,
            destino: destinoFiltro || undefined,
            tiposVeiculo: tiposVeiculoFiltro.length > 0 ? tiposVeiculoFiltro : undefined,
            modalidade: modalidadeFiltro,
            tiposOperacao: tiposOperacaoFiltro.length > 0 ? tiposOperacaoFiltro : undefined,
            filtroMinutaOperacao:
                temOperacaoColetaOuEntregaSelecionada && filtroMinutaOperacao.length > 0
                    ? filtroMinutaOperacao
                    : undefined,
            statusManifestos: statusManifestosFiltro.length > 0 ? statusManifestosFiltro : undefined,
            tiposManifesto: tiposManifestoFiltro.length > 0 ? tiposManifestoFiltro : undefined,
            statusOcupacoes: ocupacoesFiltro.length > 0 ? ocupacoesFiltro : undefined,
            statusMargens: margensFiltro.length > 0 ? margensFiltro : undefined,
            search: searchQuery || undefined,
            searchField: campoBusca,
        },
        {
            refetchOnWindowFocus: false,
            staleTime: 5 * 60 * 1000,
            placeholderData: keepPreviousData,
        }
    );

    // Consulta de minutas para o modal
    const { data: minutasManifesto, isLoading: isLoadingMinutas } = api.aproveitamento.obterMinutasManifesto.useQuery(
        { idManifesto: manifestoModalId ?? "" },
        { enabled: !!manifestoModalId }
    );

    // Minutas do modal filtradas por nº da minuta, remetente, destinatário e tipo de operação (Coleta vs Entrega)
    const minutasModalFiltradas = useMemo(() => {
        if (!minutasManifesto) return [];
        const q = buscaMinutaModal.toLowerCase().trim().replace(/^#/, "");
        return minutasManifesto.filter((m) => {
            if (operacaoMinutaModalFiltro !== "TODAS" && m.operacaoMinuta !== operacaoMinutaModalFiltro) {
                return false;
            }
            if (!q) return true;
            const matchMinuta = m.idMinuta.toLowerCase().includes(q) || (m.cteNumero && m.cteNumero.toLowerCase().includes(q)) || (m.idColeta && m.idColeta.toLowerCase().includes(q));
            const matchRemetente = (m.clienteRemetente && m.clienteRemetente.toLowerCase().includes(q)) || (m.remetenteColeta && m.remetenteColeta.toLowerCase().includes(q));
            const matchDestinatario = m.clienteDestinatario && m.clienteDestinatario.toLowerCase().includes(q);
            return Boolean(matchMinuta || matchRemetente || matchDestinatario);
        });
    }, [minutasManifesto, buscaMinutaModal, operacaoMinutaModalFiltro]);

    const contadoresMinutasModal = useMemo(() => {
        if (!minutasManifesto) return { total: 0, coletas: 0, entregas: 0 };
        return {
            total: minutasManifesto.length,
            coletas: minutasManifesto.filter((m) => m.operacaoMinuta === "COLETA").length,
            entregas: minutasManifesto.filter((m) => m.operacaoMinuta === "ENTREGA").length,
        };
    }, [minutasManifesto]);

    // Viagens ordenadas
    const viagensOrdenadas = useMemo(() => {
        if (!data?.viagens) return [];
        return [...data.viagens].sort((a, b) => {
            if (ordenacao === "menorOcupacao") return a.ocupacaoGeralPct - b.ocupacaoGeralPct;
            if (ordenacao === "maiorPrejuizo") return a.margemFinanceira - b.margemFinanceira;
            if (ordenacao === "maiorCarga") return b.pesoCarregadoKg - a.pesoCarregadoKg;
            return new Date(b.data).getTime() - new Date(a.data).getTime();
        });
    }, [data?.viagens, ordenacao]);

    // Agrupamento por veículo (placa) com médias e viagens detalhadas
    const [veiculosExpandidos, setVeiculosExpandidos] = useState<Set<string>>(new Set());
    const toggleVeiculo = (chave: string) => {
        setVeiculosExpandidos((prev) => {
            const novo = new Set(prev);
            if (novo.has(chave)) novo.delete(chave);
            else novo.add(chave);
            return novo;
        });
    };

    const veiculosAgrupados = useMemo(() => {
        const mapa = new Map<string, typeof viagensOrdenadas>();
        for (const v of viagensOrdenadas) {
            const chave = v.placa && v.placa !== "—" && v.placa !== "0" ? v.placa : `SEM_PLACA_${v.parceiro}`;
            const lista = mapa.get(chave);
            if (lista) lista.push(v);
            else mapa.set(chave, [v]);
        }
        const media = (arr: number[]) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
        const r1 = (n: number) => Math.round(n * 10) / 10;

        const lista = Array.from(mapa.entries()).map(([chave, viagens]) => {
            // viagens já estão na ordem da ordenação atual; para exibição interna, mais recentes primeiro
            const viagensPorData = [...viagens].sort((a, b) => new Date(b.data).getTime() - new Date(a.data).getTime());
            const ref = viagensPorData[0]!;
            const receitaLiquidaTotal = viagens.reduce((s, x) => s + x.receitaLiquidaRateada, 0);
            const custoTotal = viagens.reduce((s, x) => s + x.custoViagem, 0);
            const lucroTotal = viagens.reduce((s, x) => s + x.margemFinanceira, 0);
            return {
                chave,
                placa: ref.placa,
                parceiro: ref.parceiro,
                tipoVeiculo: ref.tipoVeiculo,
                capacidadeKg: ref.capacidadeKg,
                capacidadeM3: ref.capacidadeM3,
                viagens: viagensPorData,
                ultimaData: new Date(ref.data).getTime(),
                pesoMedioKg: media(viagens.map((x) => x.pesoCarregadoKg)),
                cuboMedioM3: media(viagens.map((x) => x.cuboCarregadoM3)),
                ocupacaoPesoMedia: r1(media(viagens.map((x) => x.ocupacaoPesoPct))),
                ocupacaoCuboMedia: r1(media(viagens.map((x) => x.ocupacaoCuboPct))),
                ocupacaoMedia: r1(media(viagens.map((x) => x.ocupacaoGeralPct))),
                custoTotal,
                receitaLiquidaTotal,
                lucroTotal,
                margemPct: receitaLiquidaTotal > 0 ? r1((lucroTotal / receitaLiquidaTotal) * 100) : 0,
                temAnomaliaCusto: viagens.some((x) => x.temAnomaliaCusto),
                qtdAnomaliasCusto: viagens.filter((x) => x.temAnomaliaCusto).length,
            };
        });

        return lista.sort((a, b) => {
            if (ordenacao === "menorOcupacao") return a.ocupacaoMedia - b.ocupacaoMedia;
            if (ordenacao === "maiorPrejuizo") return a.lucroTotal - b.lucroTotal;
            if (ordenacao === "maiorCarga") return b.pesoMedioKg - a.pesoMedioKg;
            return b.ultimaData - a.ultimaData;
        });
    }, [viagensOrdenadas, ordenacao]);

    const handleExportExcel = () => {
        if (!viagensOrdenadas.length) return;
        import("xlsx").then((XLSX) => {
            const exportData = viagensOrdenadas.map((v) => ({
                "Cód. Manifesto": v.idManifesto,
                "Tipo de Manifesto": v.tipoManifestoDescricao,
                "Data": v.data,
                "Status do Manifesto": v.statusDescricao,
                "Parceiro": v.parceiro,
                "Transportadora": v.fornecedorRazao,
                "Origem": v.origem,
                "Destino": v.destino,
                "Rota": v.rotaDescricao,
                "Modalidade": v.modalidade === "ONIBUS" ? "Ônibus" : "Caminhão",
                "Placa": v.placa,
                "Tipo Veículo": v.tipoVeiculo,
                "Peso Carregado (kg)": v.pesoCarregadoKg,
                "Capacidade Peso (kg)": v.capacidadeKg,
                "Ocupação Peso (%)": `${v.ocupacaoPesoPct}%`,
                "Volume Carregado (m³)": v.cuboCarregadoM3,
                "Capacidade Volume (m³)": v.capacidadeM3,
                "Ocupação Volume (%)": `${v.ocupacaoCuboPct}%`,
                "Ocupação Geral (%)": `${v.ocupacaoGeralPct}%`,
                "Gargalo": v.gargalo,
                "Nível Ocupação": v.nivelOcupacao,
                "Custo Pago Parceiro (R$)": v.custoViagem,
                "Anomalia de Custo ERP": v.temAnomaliaCusto ? (v.motivoAnomaliaCusto || "Sim (Saneado)") : "Não",
                "Receita Bruta Rateada (R$)": v.receitaRateada,
                "Custos Pontas Coleta/Entrega/Seg/Imp (R$)": v.custoPontasRateado,
                "Receita Líquida Real (R$)": v.receitaLiquidaRateada,
                "Lucro Líquido Real (R$)": v.margemFinanceira,
                "Margem Líquida (%)": `${v.margemPercentual}%`,
                "Resultado": v.resultadoFinanceiro,
                "Total Minutas": v.totalMinutas,
                "Total Volumes": v.totalVolumes,
            }));

            const worksheet = XLSX.utils.json_to_sheet(exportData);
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, "Aproveitamento_Frota");
            XLSX.writeFile(workbook, `Aproveitamento_Frota_${format(new Date(), "dd_MM_yyyy_HHmm")}.xlsx`);
        });
    };

    const labelPeriodo = {
        HOJE: "Hoje",
        SEMANA: "Esta Semana",
        MES: "Este Mês",
        DIA_CUSTOM: diasSelecionados.length > 0
            ? diasSelecionados.map((d) => format(new Date(d + "T12:00:00"), "dd/MM/yyyy")).join(", ")
            : format(new Date(diaCustomInput + "T12:00:00"), "dd/MM/yyyy"),
        MES_CUSTOM: mesesSelecionados.length > 0
            ? mesesSelecionados.map((m) => format(new Date(m + "-01T12:00:00"), "MMM/yyyy", { locale: ptBR })).join(", ")
            : format(new Date(mesCustomInput + "-01T12:00:00"), "MMMM yyyy", { locale: ptBR }),
    }[periodo];

    return (
        <div className="min-h-screen bg-slate-50">
            {/* ── Topo ── */}
            <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm shadow-sm relative">
                {/* Barra de progresso animada ao carregar/filtrar */}
                {isFetching && (
                    <div className="absolute bottom-0 left-0 right-0 h-1 overflow-hidden bg-orange-100 z-10">
                        <div className="h-full bg-gradient-to-r from-orange-500 via-amber-400 to-orange-600 w-full animate-pulse" />
                    </div>
                )}
                <div className="mx-auto max-w-[1600px] px-6 py-4 flex flex-wrap items-center justify-between gap-4">
                    <div>
                        <div className="flex items-center gap-2">
                            <span className="text-2xl">🚛</span>
                            <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">Aproveitamento & Rentabilidade da Frota</h1>
                            <span className="rounded-full bg-amber-100 text-amber-800 text-[10px] font-extrabold uppercase px-2.5 py-0.5 tracking-wider">
                                Gerencial
                            </span>
                            {isFetching && (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-orange-50 text-orange-700 border border-orange-200 animate-pulse">
                                    <span className="h-2 w-2 rounded-full bg-orange-500 animate-ping" />
                                    Atualizando...
                                </span>
                            )}
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                            Análise de ocupação de capacidade (peso e cubagem), receita rateada e custos de parceiros • {labelPeriodo}
                        </p>
                    </div>
                    <div className="flex items-center gap-3 flex-wrap">
                        {isFetching && (
                            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-orange-50 border border-orange-200 text-orange-700 text-xs font-bold shadow-sm">
                                <svg className="animate-spin h-3.5 w-3.5 text-orange-600" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
                                </svg>
                                <span>Recalculando indicadores...</span>
                            </div>
                        )}
                        <Link href="/analise/operacional" className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 transition-colors">
                            Analytics Operacional →
                        </Link>
                        <Link href="/analise" className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 transition-colors">
                            ← Central de Análises
                        </Link>
                    </div>
                </div>
            </header>

            <main className="mx-auto max-w-[1600px] px-6 py-6 space-y-6">
                {/* ── Painel de Filtros ── */}
                <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 flex flex-wrap gap-4 items-end">
                    {/* Período */}
                    <div className="space-y-1.5">
                        <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Período</p>
                        <div className="flex bg-slate-100 p-1 rounded-lg border border-slate-200 gap-0.5">
                            {(["HOJE", "SEMANA", "MES", "DIA_CUSTOM", "MES_CUSTOM"] as PeriodoFiltro[]).map((p) => (
                                <button
                                    key={p}
                                    onClick={() => setPeriodo(p)}
                                    className={`px-3 py-1 text-xs font-bold rounded-md transition-all ${periodo === p ? "bg-white text-orange-600 shadow-sm" : "text-slate-500 hover:text-slate-700"
                                        }`}
                                >
                                    {{ HOJE: "Hoje", SEMANA: "Semana", MES: "Mês", DIA_CUSTOM: "Dia", MES_CUSTOM: "Mês Esp." }[p]}
                                </button>
                            ))}
                        </div>
                    </div>

                    {periodo === "DIA_CUSTOM" && (
                        <div className="space-y-1.5">
                            <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Dias ({diasSelecionados.length})</p>
                            <div className="flex flex-wrap items-center gap-1.5">
                                <input
                                    type="date"
                                    value={diaCustomInput}
                                    onChange={(e) => {
                                        const val = e.target.value;
                                        setDiaCustomInput(val);
                                        if (val && !diasSelecionados.includes(val)) {
                                            setDiasSelecionados((prev) => [...prev, val].sort());
                                        }
                                    }}
                                    className="text-sm border border-slate-200 rounded-lg px-2.5 py-1 focus:outline-none focus:ring-2 focus:ring-orange-400"
                                />
                                <div className="flex flex-wrap items-center gap-1 max-w-md">
                                    {diasSelecionados.map((d) => (
                                        <span
                                            key={d}
                                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-bold bg-orange-50 text-orange-800 border border-orange-200"
                                        >
                                            {format(new Date(d + "T12:00:00"), "dd/MM/yyyy")}
                                            {diasSelecionados.length > 1 && (
                                                <button
                                                    type="button"
                                                    onClick={() => setDiasSelecionados((prev) => prev.filter((x) => x !== d))}
                                                    className="text-orange-600 hover:text-orange-950 font-black ml-0.5"
                                                    title="Remover dia"
                                                >
                                                    ✕
                                                </button>
                                            )}
                                        </span>
                                    ))}
                                </div>
                            </div>
                        </div>
                    )}

                    {periodo === "MES_CUSTOM" && (
                        <div className="space-y-1.5">
                            <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Meses ({mesesSelecionados.length})</p>
                            <div className="flex flex-wrap items-center gap-1.5">
                                <input
                                    type="month"
                                    value={mesCustomInput}
                                    onChange={(e) => {
                                        const val = e.target.value;
                                        setMesCustomInput(val);
                                        if (val && !mesesSelecionados.includes(val)) {
                                            setMesesSelecionados((prev) => [...prev, val].sort());
                                        }
                                    }}
                                    className="text-sm border border-slate-200 rounded-lg px-2.5 py-1 focus:outline-none focus:ring-2 focus:ring-orange-400"
                                />
                                <div className="flex flex-wrap items-center gap-1 max-w-md">
                                    {mesesSelecionados.map((m) => (
                                        <span
                                            key={m}
                                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-bold bg-orange-50 text-orange-800 border border-orange-200 capitalize"
                                        >
                                            {format(new Date(m + "-01T12:00:00"), "MMM/yyyy", { locale: ptBR })}
                                            {mesesSelecionados.length > 1 && (
                                                <button
                                                    type="button"
                                                    onClick={() => setMesesSelecionados((prev) => prev.filter((x) => x !== m))}
                                                    className="text-orange-600 hover:text-orange-950 font-black ml-0.5"
                                                    title="Remover mês"
                                                >
                                                    ✕
                                                </button>
                                            )}
                                        </span>
                                    ))}
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Filtro Parceiro (Múltipla Seleção) */}
                    <MultiSelectDropdown
                        label="Parceiro"
                        placeholder="Todos os Parceiros"
                        options={(data?.parceirosDisponiveis ?? []).map((p) => ({ value: p, label: p }))}
                        selected={parceirosFiltro}
                        onChange={setParceirosFiltro}
                        minWidth="min-w-[170px]"
                    />

                    {/* Filtro Origem */}
                    <div className="space-y-1.5">
                        <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Origem</p>
                        <select
                            value={origemFiltro}
                            onChange={(e) => setOrigemFiltro(e.target.value)}
                            className="text-sm bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-orange-400 min-w-[160px]"
                        >
                            <option value="">Todas as Origens</option>
                            {data?.origensDisponiveis?.map((o) => (
                                <option key={o} value={o}>{o}</option>
                            ))}
                        </select>
                    </div>

                    {/* Filtro Destino */}
                    <div className="space-y-1.5">
                        <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Destino</p>
                        <select
                            value={destinoFiltro}
                            onChange={(e) => setDestinoFiltro(e.target.value)}
                            className="text-sm bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-orange-400 min-w-[160px]"
                        >
                            <option value="">Todos os Destinos</option>
                            {data?.destinosDisponiveis?.map((d) => (
                                <option key={d} value={d}>{d}</option>
                            ))}
                        </select>
                    </div>

                    {/* Filtro Modalidade (Caminhão vs Ônibus) */}
                    <div className="space-y-1.5">
                        <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Modalidade</p>
                        <select
                            value={modalidadeFiltro}
                            onChange={(e) => setModalidadeFiltro(e.target.value as "TODAS" | "CAMINHAO" | "ONIBUS")}
                            className="text-sm bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-orange-400 min-w-[155px]"
                        >
                            <option value="TODAS">Todos (Caminhão & Ônibus)</option>
                            <option value="CAMINHAO">🚛 Caminhão</option>
                            <option value="ONIBUS">🚌 Ônibus</option>
                        </select>
                    </div>

                    {/* Filtro Operação (Múltipla Seleção) */}
                    <MultiSelectDropdown
                        label="Operação"
                        placeholder={`Todas as Operações ${data?.contadoresGlobais ? `(${data.contadoresGlobais.totalTransferencias + data.contadoresGlobais.totalColetasEntregas})` : ""}`}
                        options={[
                            {
                                value: "TRANSFERENCIA",
                                label: `🔄 Transferência ${data?.contadoresGlobais ? `(${data.contadoresGlobais.totalTransferencias})` : ""}`,
                            },
                            {
                                value: "COLETA",
                                label: `📥 Coleta ${data?.contadoresGlobais ? `(${data.contadoresGlobais.totalColetas})` : ""}`,
                            },
                            {
                                value: "ENTREGA",
                                label: `📤 Entrega ${data?.contadoresGlobais ? `(${data.contadoresGlobais.totalEntregas})` : ""}`,
                            },
                            {
                                value: "COLETA_ENTREGA",
                                label: `📦 Coleta & Entrega (Todos) ${data?.contadoresGlobais ? `(${data.contadoresGlobais.totalColetasEntregas})` : ""}`,
                            },
                        ]}
                        selected={tiposOperacaoFiltro}
                        onChange={(vals) => {
                            const next = vals as TipoOperacaoItem[];
                            setTiposOperacaoFiltro(next);
                            const hasCE = next.some(
                                (op) => op === "COLETA" || op === "ENTREGA" || op === "COLETA_ENTREGA"
                            );
                            if (!hasCE) {
                                setFiltroMinutaOperacao([]);
                            }
                        }}
                        minWidth="min-w-[185px]"
                    />

                    {/* Selecionável de Minutas (Coleta / Entrega) exibido ao selecionar Coleta, Entrega ou Coleta & Entrega */}
                    {temOperacaoColetaOuEntregaSelecionada && (
                        <div className="space-y-1.5 animate-in fade-in duration-150">
                            <div className="flex items-center justify-between gap-2">
                                <p className="text-xs font-bold text-orange-700 uppercase tracking-wider">
                                    Contém Minuta de
                                </p>
                                {filtroMinutaOperacao.length > 0 && (
                                    <button
                                        type="button"
                                        onClick={() => setFiltroMinutaOperacao([])}
                                        className="text-[10px] font-bold text-slate-400 hover:text-orange-600 transition-colors"
                                        title="Limpar filtro de minutas"
                                    >
                                        Limpar
                                    </button>
                                )}
                            </div>
                            <div className="flex items-center gap-1.5 bg-orange-50/70 p-1 rounded-lg border border-orange-200">
                                <button
                                    type="button"
                                    onClick={() => toggleFiltroMinutaOperacao("COLETA")}
                                    title="Filtra viagens que contenham pelo menos uma minuta de Coleta"
                                    className={`px-3 py-1 rounded-md text-xs font-bold transition-all flex items-center gap-1.5 ${
                                        filtroMinutaOperacao.includes("COLETA")
                                            ? "bg-amber-600 text-white shadow-sm"
                                            : "bg-white text-amber-800 border border-amber-200 hover:bg-amber-100/60"
                                    }`}
                                >
                                    <span>📥 Coleta</span>
                                    {data?.contadoresGlobais?.comMinutaColeta !== undefined && (
                                        <span
                                            className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold ${
                                                filtroMinutaOperacao.includes("COLETA")
                                                    ? "bg-amber-800/60 text-amber-50"
                                                    : "bg-amber-100 text-amber-800"
                                            }`}
                                        >
                                            {data.contadoresGlobais.comMinutaColeta}
                                        </span>
                                    )}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => toggleFiltroMinutaOperacao("ENTREGA")}
                                    title="Filtra viagens que contenham pelo menos uma minuta de Entrega"
                                    className={`px-3 py-1 rounded-md text-xs font-bold transition-all flex items-center gap-1.5 ${
                                        filtroMinutaOperacao.includes("ENTREGA")
                                            ? "bg-indigo-600 text-white shadow-sm"
                                            : "bg-white text-indigo-800 border border-indigo-200 hover:bg-indigo-100/60"
                                    }`}
                                >
                                    <span>📤 Entrega</span>
                                    {data?.contadoresGlobais?.comMinutaEntrega !== undefined && (
                                        <span
                                            className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold ${
                                                filtroMinutaOperacao.includes("ENTREGA")
                                                    ? "bg-indigo-800/60 text-indigo-50"
                                                    : "bg-indigo-100 text-indigo-800"
                                            }`}
                                        >
                                            {data.contadoresGlobais.comMinutaEntrega}
                                        </span>
                                    )}
                                </button>
                            </div>
                        </div>
                    )}

                    {/* Filtro Porte / Tipo Veículo (Múltipla Seleção) */}
                    <MultiSelectDropdown
                        label="Porte / Tipo"
                        placeholder="Todos os Portes"
                        options={[
                            { value: "TRUCK", label: "Truck (12t a 16t / 50m³)" },
                            { value: "CAVALO MECANICO", label: "Cavalo (24t a 30t / 100m³)" },
                            { value: "VUC / 3/4", label: "VUC / 3/4 (4t / 25m³)" },
                            { value: "ONIBUS", label: "🚌 Ônibus (Bagageiro 2t a 4.5t)" },
                        ]}
                        selected={tiposVeiculoFiltro}
                        onChange={setTiposVeiculoFiltro}
                        minWidth="min-w-[165px]"
                    />

                    {/* Filtro Status Manifesto (Múltipla Seleção) */}
                    <MultiSelectDropdown
                        label="Status Manifesto"
                        placeholder="Todos os Status"
                        options={(data?.statusDisponiveis ?? []).map((s) => ({ value: s, label: s }))}
                        selected={statusManifestosFiltro}
                        onChange={setStatusManifestosFiltro}
                        minWidth="min-w-[165px]"
                    />

                    {/* Filtro Tipo de Manifesto (Múltipla Seleção) */}
                    <MultiSelectDropdown
                        label="Tipo Manifesto"
                        placeholder="Todos os Tipos"
                        options={(data?.tiposManifestoDisponiveis ?? []).map((t) => ({ value: t, label: t }))}
                        selected={tiposManifestoFiltro}
                        onChange={setTiposManifestoFiltro}
                        minWidth="min-w-[155px]"
                    />

                    {/* Filtro Ocupação (Múltipla Seleção) */}
                    <MultiSelectDropdown
                        label="Ocupação"
                        placeholder="Todas as Faixas"
                        options={[
                            { value: "CRITICA", label: "🔴 Crítica (< 50%)" },
                            { value: "ATENCAO", label: "🟡 Atenção (50% a 75%)" },
                            { value: "IDEAL", label: "🟢 Ideal (> 75%)" },
                        ]}
                        selected={ocupacoesFiltro}
                        onChange={(vals) => setOcupacoesFiltro(vals as NivelOcupacaoItem[])}
                        minWidth="min-w-[160px]"
                    />

                    {/* Filtro Margem (Múltipla Seleção) */}
                    <MultiSelectDropdown
                        label="Margem"
                        placeholder="Todas"
                        options={[
                            { value: "LUCRO", label: "🟢 No Lucro (Receita > Custo)" },
                            { value: "PREJUIZO", label: "🔴 No Prejuízo (Custo > Receita)" },
                        ]}
                        selected={margensFiltro}
                        onChange={(vals) => setMargensFiltro(vals as MargemItem[])}
                        minWidth="min-w-[155px]"
                    />

                    {/* Busca com seletor de campo */}
                    <div className="space-y-1.5 flex-1 min-w-[300px]">
                        <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Busca</p>
                        <div className="flex items-stretch">
                            <select
                                value={campoBusca}
                                onChange={(e) => setCampoBusca(e.target.value as CampoBuscaFiltro)}
                                className="text-xs font-semibold bg-slate-100 border border-r-0 border-slate-200 rounded-l-lg px-2.5 py-1.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-orange-400"
                            >
                                <option value="TODOS">Todos</option>
                                <option value="PLACA">Placa</option>
                                <option value="MANIFESTO">Manifesto</option>
                                <option value="PARCEIRO">Parceiro</option>
                                <option value="REMETENTE">Remetente</option>
                                <option value="DESTINATARIO">Destinatário</option>
                            </select>
                            <div className="relative flex-1">
                                <input
                                    type="text"
                                    placeholder={
                                        {
                                            TODOS: "Manifesto, placa, rota, parceiro...",
                                            PLACA: "Digite a placa (ex: ABC1D23)...",
                                            MANIFESTO: "Digite o nº do manifesto...",
                                            PARCEIRO: "Digite o nome do parceiro...",
                                            REMETENTE: "Nome ou CNPJ do remetente da minuta...",
                                            DESTINATARIO: "Nome ou CNPJ do destinatário da minuta...",
                                        }[campoBusca]
                                    }
                                    value={searchInput}
                                    onChange={(e) => setSearchInput(e.target.value)}
                                    className="w-full text-sm px-3 py-1.5 bg-white border border-slate-200 rounded-r-lg focus:outline-none focus:ring-2 focus:ring-orange-400 pr-8"
                                />
                                {searchInput && searchInput === searchQuery && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setSearchInput("");
                                            setSearchQuery("");
                                        }}
                                        title="Limpar busca"
                                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs font-bold"
                                    >
                                        ✕
                                    </button>
                                )}
                                {searchInput !== searchQuery && (
                                    <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-orange-500 text-xs animate-spin font-bold">
                                        ↻
                                    </span>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Indicador de carregamento no painel de filtros */}
                    {isFetching && (
                        <div className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-orange-50 text-orange-700 border border-orange-200 text-xs font-bold animate-pulse">
                            <span className="animate-spin inline-block text-sm">↻</span>
                            <span>Filtrando...</span>
                        </div>
                    )}

                    {/* Exportar */}
                    <button
                        onClick={handleExportExcel}
                        disabled={!viagensOrdenadas.length || isFetching}
                        className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white px-4 py-2 rounded-lg text-xs font-bold transition-all shadow-sm active:scale-95"
                    >
                        📥 Exportar Excel
                    </button>
                </div>

                {/* Floating pill no topo ao filtrar dados */}
                {isFetching && !isLoading && (
                    <div className="fixed top-20 left-1/2 -translate-x-1/2 z-50 pointer-events-none">
                        <div className="bg-slate-900/90 backdrop-blur-md text-white border border-slate-700/80 shadow-2xl rounded-full px-5 py-2 flex items-center gap-2.5 text-xs font-semibold animate-pulse">
                            <span className="h-2 w-2 rounded-full bg-orange-400 animate-ping" />
                            <span>Aplicando filtros e recalculando indicadores...</span>
                        </div>
                    </div>
                )}

                {isLoading ? (
                    <div className="flex flex-col items-center justify-center py-20">
                        <TruckLoader tamanho="lg" mensagem="Calculando aproveitamento e rentabilidade da frota..." />
                    </div>
                ) : data ? (
                    <div className={`space-y-6 transition-opacity duration-200 ${isFetching ? "opacity-50 pointer-events-none" : "opacity-100"}`}>
                        {/* ── Banner de Proteção contra Anomalias Operacionais ── */}
                        {(data.kpis.totalAnomaliasVolume > 0 || (data.kpis.totalAnomaliasCusto ?? 0) > 0) && (
                            <div className="bg-amber-50/90 border border-amber-300 rounded-2xl p-4 flex items-start gap-3 text-amber-900 shadow-sm animate-in fade-in">
                                <span className="text-xl mt-0.5">🛡️</span>
                                <div className="flex-1 text-xs space-y-1">
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <p className="font-extrabold text-amber-950 text-sm">
                                            Proteção contra Anomalias do ERP Ativa (
                                            {[
                                                data.kpis.totalAnomaliasVolume > 0 ? `${data.kpis.totalAnomaliasVolume} viagem(ns) com volume ajustado` : null,
                                                (data.kpis.totalAnomaliasCusto ?? 0) > 0 ? `${data.kpis.totalAnomaliasCusto} viagem(ns) com custo aberrante saneado` : null,
                                            ].filter(Boolean).join(" • ")}
                                            )
                                        </p>
                                        <span className="px-2 py-0.5 bg-amber-200/80 text-amber-900 font-bold rounded-full text-[10px]">
                                            KPIs Blindados
                                        </span>
                                    </div>
                                    <p className="text-amber-800 leading-relaxed">
                                        Identificamos viagens com valores operacionais aberrantes lançados no ERP Brudam (ex: pedágios/custos de pontas na casa dos bilhões ou trilhões, minutas com cubagem irreal ou capacidades dummy de veículos).
                                        O sistema isolou e saneou esses valores automaticamente para preservar a integridade dos KPIs médios, do custo total de parceiros e do ranking de rentabilidade.
                                    </p>
                                </div>
                            </div>
                        )}

                        {/* ── Guia Metodológico de Pesos & Volumes ── */}
                        <div className="bg-gradient-to-r from-blue-50/80 via-indigo-50/60 to-slate-50 border border-blue-200/80 rounded-2xl p-4 text-xs text-slate-700 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                            <div className="flex items-start gap-3">
                                <span className="text-2xl mt-0.5">ℹ️</span>
                                <div className="space-y-1">
                                    <p className="font-extrabold text-slate-900 text-sm">
                                        Entenda os Indicadores de Capacidade & Volume da Frota
                                    </p>
                                    <div className="flex flex-wrap gap-x-6 gap-y-1 text-slate-600">
                                        <span>
                                            <strong className="text-blue-800">⚖️ Peso Real (Balança):</strong> Peso físico em kg das cargas, comparado ao limite mecânico (Truck: 12t / Cavalo: 24t).
                                        </span>
                                        <span>
                                            <strong className="text-purple-800">📦 Espaço no Baú (m³):</strong> Metragem cúbica real ocupada no baú (Truck: 50 m³ / Cavalo: 100 m³).
                                        </span>
                                        <span>
                                            <strong className="text-amber-800">🏷️ Pacotes / Caixas:</strong> Total físico de unidades/volumes transportados na viagem.
                                        </span>
                                    </div>
                                </div>
                            </div>
                            <div className="flex items-center gap-2 self-end md:self-center shrink-0 text-[11px] bg-white/80 border border-blue-200 px-3 py-1.5 rounded-lg text-slate-600 font-medium">
                                <span>Fator Brudam: <strong>250 kg/m³</strong></span>
                            </div>
                        </div>

                        {/* ── Cards de KPIs ── */}
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
                            {/* Ocupação Geral */}
                            <div className="rounded-2xl border bg-white p-5 shadow-sm flex flex-col gap-2 border-l-4 border-l-orange-500">
                                <div className="flex items-center justify-between text-gray-500">
                                    <span className="text-xs font-bold uppercase tracking-wider">Ocupação Média</span>
                                    <span className="text-xl">📊</span>
                                </div>
                                <p className="text-3xl font-extrabold text-gray-900 tabular-nums">
                                    {data.kpis.taxaMediaGeral}%
                                </p>
                                <div className="flex items-center gap-3 text-xs text-gray-500">
                                    <span>Peso: <strong>{data.kpis.taxaMediaOcupacaoPeso}%</strong></span>
                                    <span>•</span>
                                    <span>Cubo: <strong>{data.kpis.taxaMediaOcupacaoCubo}%</strong></span>
                                </div>
                            </div>

                            {/* Receita Líquida Real */}
                            <div className="rounded-2xl border bg-white p-5 shadow-sm flex flex-col gap-2 border-l-4 border-l-emerald-500">
                                <div className="flex items-center justify-between text-gray-500">
                                    <span className="text-xs font-bold uppercase tracking-wider">Receita Bruta</span>
                                    <span className="text-xl">💰</span>
                                </div>
                                <p className="text-3xl font-extrabold text-emerald-700 tabular-nums">
                                    {fmtMoeda(data.kpis.receitaLiquidaTotalRateada)}
                                </p>
                                <p className="text-xs text-gray-400 truncate" title={`Bruto: ${fmtMoeda(data.kpis.receitaTotalRateada)} | Pontas: -${fmtMoeda(data.kpis.custoPontasTotal)}`}>
                                    Bruto: {fmtMoeda(data.kpis.receitaTotalRateada)} • C. Diversos: -{fmtMoeda(data.kpis.custoPontasTotal)}
                                </p>
                            </div>

                            {/* Custo Parceiros */}
                            <div className="rounded-2xl border bg-white p-5 shadow-sm flex flex-col gap-2 border-l-4 border-l-blue-500">
                                <div className="flex items-center justify-between text-gray-500">
                                    <span className="text-xs font-bold uppercase tracking-wider">Custo Parceiros</span>
                                    <span className="text-xl">🧾</span>
                                </div>
                                <p className="text-3xl font-extrabold text-slate-800 tabular-nums">
                                    {fmtMoeda(data.kpis.custoTotalParceiros)}
                                </p>
                                <div className="flex items-center gap-2 text-xs">
                                    <span className="text-gray-500">R.L Descontada:</span>
                                    <span className={`font-bold ${data.kpis.margemTotal >= 0 ? "text-emerald-600" : "text-red-600"}`}>
                                        {fmtMoeda(data.kpis.margemTotal)} ({data.kpis.margemTotalPct}%)
                                    </span>
                                </div>
                            </div>

                            {/* Capacidade Ociosa */}
                            <div className="rounded-2xl border bg-white p-5 shadow-sm flex flex-col gap-2 border-l-4 border-l-amber-500">
                                <div className="flex items-center justify-between text-gray-500">
                                    <span className="text-xs font-bold uppercase tracking-wider">Capacidade Ociosa</span>
                                    <span className="text-xl">💨</span>
                                </div>
                                <p className="text-3xl font-extrabold text-amber-700 tabular-nums">
                                    {fmtNum(data.kpis.capacidadeOciosaKg / 1000)} ton
                                </p>
                                <p className="text-xs text-gray-500">
                                    {fmtNum(data.kpis.capacidadeOciosaM3)} m³ vazios transportados
                                </p>
                            </div>

                            {/* Viagens Subutilizadas / Prejuízo */}
                            <div className="rounded-2xl border bg-white p-5 shadow-sm flex flex-col gap-2 border-l-4 border-l-red-500">
                                <div className="flex items-center justify-between text-gray-500">
                                    <span className="text-xs font-bold uppercase tracking-wider">Atenção Crítica</span>
                                    <span className="text-xl">🚨</span>
                                </div>
                                <p className="text-3xl font-extrabold text-red-600 tabular-nums">
                                    {data.kpis.qtdSubutilizadas} <span className="text-xs text-gray-400 font-normal">viagens</span>
                                </p>
                                <p className="text-xs text-red-500 font-semibold">
                                    {data.kpis.qtdPrejuizo} viagens com receita &lt; custo
                                </p>
                            </div>
                        </div>

                        {/* ── Painel de Gráficos e Rankings ── */}
                        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
                            {/* Aproveitamento por Parceiro */}
                            <div className="xl:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
                                <div className="flex items-center justify-between">
                                    <div>
                                        <h2 className="text-sm font-bold text-slate-800 uppercase tracking-wider">🏢 Ranking de Aproveitamento por Parceiro</h2>
                                        <p className="text-xs text-slate-400 mt-0.5">Ocupação média da capacidade e margem líquida gerada por cada fornecedor</p>
                                    </div>
                                    <span className="text-xs text-slate-400 font-medium">{data.rankingParceiros.length} parceiros</span>
                                </div>

                                {data.rankingParceiros.length === 0 ? (
                                    <p className="text-sm text-slate-400 text-center py-8">Nenhum dado encontrado para o período selecionado.</p>
                                ) : (
                                    <div className="space-y-4">
                                        {data.rankingParceiros.map((p) => {
                                            const corBarra = p.ocupacaoGeral >= 75 ? "bg-emerald-500" : (p.ocupacaoGeral >= 50 ? "bg-amber-500" : "bg-red-500");
                                            return (
                                                <div key={p.parceiro} className="p-3 rounded-xl border border-slate-100 bg-slate-50/50 space-y-2">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <div className="flex items-center gap-2 min-w-0">
                                                            <span className="font-bold text-sm text-slate-800 truncate">{p.parceiro}</span>
                                                            <span className="text-xs px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 font-semibold">
                                                                {p.viagens} viagens
                                                            </span>
                                                        </div>
                                                        <div className="flex items-center gap-4 flex-shrink-0 text-xs">
                                                            <div>
                                                                <span className="text-gray-400">Receita: </span>
                                                                <span className="font-semibold text-slate-700">{fmtMoeda(p.receitaLiquidaTotal)}</span>
                                                            </div>
                                                            <div>
                                                                <span className="text-gray-400">Custo: </span>
                                                                <span className="font-semibold text-slate-700">{fmtMoeda(p.custoTotal)}</span>
                                                            </div>
                                                            <div className={`font-bold px-2 py-0.5 rounded-md ${p.margemTotal >= 0 ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}>
                                                                {fmtMoeda(p.margemTotal)} ({p.margemPct}%)
                                                            </div>
                                                        </div>
                                                    </div>

                                                    {/* Barra de Progresso */}
                                                    <div className="space-y-1">
                                                        <div className="flex justify-between text-xs text-slate-500 font-medium">
                                                            <span>Ocupação da Capacidade: <strong>{p.ocupacaoGeral}%</strong> (Peso: {p.ocupacaoMediaPeso}% | Cubo: {p.ocupacaoMediaCubo}%)</span>
                                                        </div>
                                                        <div className="h-2.5 w-full rounded-full bg-slate-200 overflow-hidden">
                                                            <div className={`h-2.5 rounded-full transition-all duration-500 ${corBarra}`} style={{ width: `${Math.min(100, p.ocupacaoGeral)}%` }} />
                                                        </div>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>

                            {/* Distribuição de Faixas e Gargalo */}
                            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-6 flex flex-col justify-between">
                                <div>
                                    <h2 className="text-sm font-bold text-slate-800 uppercase tracking-wider">🎯 Diagnóstico Operacional</h2>
                                    <p className="text-xs text-slate-400 mt-0.5">Faixas de ocupação e gargalo predominante da carga</p>
                                </div>

                                {/* Faixas */}
                                <div className="space-y-3">
                                    <p className="text-xs font-bold text-slate-600 uppercase tracking-wider">Faixas de Ocupação</p>
                                    {[
                                        { label: "Ideal (> 75%)", qtd: data.distribuicaoOcupacao.IDEAL, cor: "bg-emerald-500", textCor: "text-emerald-700", bgCor: "bg-emerald-50" },
                                        { label: "Atenção (50% a 75%)", qtd: data.distribuicaoOcupacao.ATENCAO, cor: "bg-amber-500", textCor: "text-amber-700", bgCor: "bg-amber-50" },
                                        { label: "Crítica (< 50%)", qtd: data.distribuicaoOcupacao.CRITICA, cor: "bg-red-500", textCor: "text-red-700", bgCor: "bg-red-50" },
                                    ].map(f => {
                                        const pct = data.kpis.totalViagens > 0 ? Math.round((f.qtd / data.kpis.totalViagens) * 100) : 0;
                                        return (
                                            <div key={f.label} className="space-y-1">
                                                <div className="flex justify-between text-xs">
                                                    <span className={`font-semibold ${f.textCor}`}>{f.label}</span>
                                                    <span className="font-bold text-slate-700">{f.qtd} <span className="text-gray-400 font-normal">({pct}%)</span></span>
                                                </div>
                                                <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                                                    <div className={`h-2 rounded-full ${f.cor}`} style={{ width: `${pct}%` }} />
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>

                                {/* Fator Limitante / Gargalo */}
                                <div className="border-t border-slate-100 pt-4 space-y-2">
                                    <p className="text-xs font-bold text-slate-600 uppercase tracking-wider">Fator Limitante (Gargalo)</p>
                                    <div className="grid grid-cols-2 gap-3">
                                        <div className="p-3 rounded-xl bg-blue-50 border border-blue-100 text-center">
                                            <p className="text-xs text-blue-600 font-semibold">Gargalo por Peso</p>
                                            <p className="text-2xl font-black text-blue-900 mt-1">{data.distribuicaoGargalo.PESO}</p>
                                            <p className="text-[10px] text-blue-400 mt-0.5">veículos cheios por peso</p>
                                        </div>
                                        <div className="p-3 rounded-xl bg-purple-50 border border-purple-100 text-center">
                                            <p className="text-xs text-purple-600 font-semibold">Gargalo por Volume</p>
                                            <p className="text-2xl font-black text-purple-900 mt-1">{data.distribuicaoGargalo.VOLUME}</p>
                                            <p className="text-[10px] text-purple-400 mt-0.5">baú lotado por cubagem</p>
                                        </div>
                                    </div>
                                    <p className="text-[11px] text-slate-400 leading-tight">
                                        💡 Cargas volumosas esgotam os 50m³/100m³ antes de atingir a capacidade em toneladas.
                                    </p>
                                </div>
                            </div>
                        </div>

                        {/* ── Tabela Analítica por Veículo (expansível para viagens) ── */}
                        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                            <div className="flex flex-wrap items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50 gap-4">
                                <div>
                                    <h2 className="text-sm font-bold text-slate-800 uppercase tracking-wider">📋 Detalhamento dos Manifestos &amp; Viagens</h2>
                                    <div className="flex items-center gap-2 mt-0.5">
                                        <p className="text-xs text-slate-400">{veiculosAgrupados.length} veículo(s) • {viagensOrdenadas.length} viagem(ns) no filtro atual</p>
                                        {isFetching && (
                                            <span className="text-xs text-orange-600 font-semibold flex items-center gap-1 animate-pulse">
                                                • <span className="animate-spin inline-block">↻</span> Atualizando lista...
                                            </span>
                                        )}
                                    </div>
                                </div>
                                <div className="flex items-center gap-2">
                                    <span className="text-xs text-slate-500">Ordenar:</span>
                                    <select
                                        value={ordenacao}
                                        onChange={(e) => setOrdenacao(e.target.value as typeof ordenacao)}
                                        className="text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-1 focus:outline-none focus:ring-1 focus:ring-orange-400"
                                    >
                                        <option value="data">Viagem Mais Recente</option>
                                        <option value="menorOcupacao">Menor Ocupação Média Primeiro</option>
                                        <option value="maiorPrejuizo">Maior Prejuízo Primeiro</option>
                                        <option value="maiorCarga">Maior Carga Média Primeiro</option>
                                    </select>
                                </div>
                            </div>

                            {veiculosAgrupados.length === 0 ? (
                                <div className="py-20 text-center">
                                    <p className="text-4xl mb-3">📭</p>
                                    <p className="text-lg font-semibold text-gray-500">Nenhum manifesto encontrado para os filtros selecionados</p>
                                    <p className="text-sm text-gray-400 mt-1">Experimente alterar o parceiro ou ampliar as datas</p>
                                </div>
                            ) : (
                                <div className="overflow-auto max-h-[70vh] relative border-t border-slate-200">
                                    <table className="min-w-full divide-y divide-gray-100 border-separate border-spacing-0">
                                        <thead className="bg-slate-50 sticky top-0 z-20 shadow-sm">
                                            <tr>
                                                {["Veículo / Placa", "Parceiro", "Tipo", "Viagens", "Peso Médio / Viagem", "Volume Médio / Viagem", "Ocupação Média", "Custo Total", "Receita Líquida", "Lucro Real Líquido"].map((h, idx) => (
                                                    <th
                                                        key={h}
                                                        className={`px-4 py-3 text-left text-[10px] font-bold text-gray-500 uppercase tracking-wider whitespace-nowrap bg-slate-50 border-b border-slate-200 ${idx === 0 ? "sticky left-0 z-30 border-r border-slate-200 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.06)]" : ""
                                                            }`}
                                                    >
                                                        {h}
                                                    </th>
                                                ))}
                                            </tr>
                                        </thead>
                                        <tbody className="text-xs">
                                            {veiculosAgrupados.map((vei) => {
                                                const aberto = veiculosExpandidos.has(vei.chave);
                                                const corOcup = vei.ocupacaoMedia >= 75 ? "bg-emerald-50 text-emerald-700 border-emerald-200" :
                                                    (vei.ocupacaoMedia >= 50 ? "bg-amber-50 text-amber-700 border-amber-200" : "bg-red-50 text-red-700 border-red-200");
                                                const corBarra = vei.ocupacaoMedia >= 75 ? "bg-emerald-500" : vei.ocupacaoMedia >= 50 ? "bg-amber-500" : "bg-red-500";
                                                const corMargemVei = vei.lucroTotal >= 0 ? "text-emerald-700 font-bold" : "text-red-600 font-bold";

                                                return (
                                                    <Fragment key={vei.chave}>
                                                        <tr
                                                            onClick={() => toggleVeiculo(vei.chave)}
                                                            className="group cursor-pointer hover:bg-slate-50/80 transition-colors border-b border-gray-50"
                                                        >
                                                            <td className="px-4 py-3 whitespace-nowrap sticky left-0 z-10 bg-white group-hover:bg-slate-50 border-r border-slate-200 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.06)] transition-colors">
                                                                <div className="flex items-center gap-2">
                                                                    <span className={`inline-block text-slate-400 transition-transform duration-200 ${aberto ? "rotate-90" : ""}`}>▶</span>
                                                                    <div>
                                                                        <p className="font-extrabold text-slate-800 font-mono">{vei.placa}</p>
                                                                        <p className="text-[10px] text-gray-400">Cap: {fmtNum(vei.capacidadeKg)} kg • {vei.capacidadeM3} m³</p>
                                                                    </div>
                                                                </div>
                                                            </td>
                                                            <td className="px-4 py-3 whitespace-nowrap">
                                                                <p className="font-bold text-slate-800">{vei.parceiro}</p>
                                                            </td>
                                                            <td className="px-4 py-3 whitespace-nowrap">
                                                                {renderBadgeTipoVeiculo(vei.tipoVeiculo)}
                                                            </td>
                                                            <td className="px-4 py-3 whitespace-nowrap">
                                                                <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold text-[11px]">{vei.viagens.length}</span>
                                                            </td>
                                                            <td className="px-4 py-3 whitespace-nowrap">
                                                                <p className="font-bold text-slate-800">{fmtNum(vei.pesoMedioKg)} kg</p>
                                                                <p className="text-[10px] text-gray-400">{vei.ocupacaoPesoMedia}% da cap.</p>
                                                            </td>
                                                            <td className="px-4 py-3 whitespace-nowrap">
                                                                <p className="font-bold text-slate-800">{fmtNum(vei.cuboMedioM3)} m³</p>
                                                                <p className="text-[10px] text-gray-400">{vei.ocupacaoCuboMedia}% da cap.</p>
                                                            </td>
                                                            <td className="px-4 py-3 whitespace-nowrap">
                                                                <div className="space-y-1">
                                                                    <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-black border ${corOcup}`}>
                                                                        {vei.ocupacaoMedia}% média
                                                                    </span>
                                                                    <div className="h-1.5 w-16 bg-gray-100 rounded-full overflow-hidden">
                                                                        <div className={`h-1.5 rounded-full ${corBarra}`} style={{ width: `${Math.min(100, vei.ocupacaoMedia)}%` }} />
                                                                    </div>
                                                                </div>
                                                            </td>
                                                            <td className="px-4 py-3 whitespace-nowrap text-slate-700 font-medium">
                                                                <div className="flex items-center gap-1.5">
                                                                    <span>{fmtMoeda(vei.custoTotal)}</span>
                                                                    {vei.temAnomaliaCusto && (
                                                                        <span
                                                                            className="cursor-help px-1.5 py-0.2 rounded text-[9px] font-black bg-amber-100 text-amber-800 border border-amber-300"
                                                                            title={`${vei.qtdAnomaliasCusto} viagem(ns) deste veículo teve valor aberrante de custo/pedágio/pontas no ERP Brudam saneado automaticamente.`}
                                                                        >
                                                                            ⚠️ Ajustado
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </td>
                                                            <td className="px-4 py-3 whitespace-nowrap">
                                                                <p className="font-bold text-emerald-700">{fmtMoeda(vei.receitaLiquidaTotal)}</p>
                                                            </td>
                                                            <td className="px-4 py-3 whitespace-nowrap">
                                                                <p className={corMargemVei}>{vei.lucroTotal >= 0 ? "+" : ""}{fmtMoeda(vei.lucroTotal)}</p>
                                                                <p className="text-[10px] text-gray-400">{vei.margemPct}% margem</p>
                                                            </td>
                                                        </tr>

                                                        {aberto && (
                                                            <tr>
                                                                <td colSpan={10} className="p-0 bg-slate-50/60 border-b border-slate-200">
                                                                    <div className="px-6 py-4">
                                                                        <p className="text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-2">
                                                                            Viagens realizadas — {vei.placa} ({vei.viagens.length})
                                                                        </p>
                                                                        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                                                                            <table className="min-w-full text-xs border-separate border-spacing-0">
                                                                                <thead className="bg-slate-50">
                                                                                    <tr>
                                                                                        {["Manifesto / Data", "Status", "Trecho / Rota", "Peso Real", "Volume Baú", "Pacotes", "Ocupação", "Gargalo", "Custo", "Receita Líquida", "Lucro Líquido", "Ação"].map((h) => (
                                                                                            <th key={h} className="px-3 py-2 text-left text-[10px] font-bold text-gray-500 uppercase tracking-wider whitespace-nowrap border-b border-slate-200">{h}</th>
                                                                                        ))}
                                                                                    </tr>
                                                                                </thead>
                                                                                <tbody className="divide-y divide-gray-50">
                                                                                    {vei.viagens.map((v) => {
                                                                                        const corOcupV = v.nivelOcupacao === "IDEAL" ? "bg-emerald-50 text-emerald-700 border-emerald-200" :
                                                                                            (v.nivelOcupacao === "ATENCAO" ? "bg-amber-50 text-amber-700 border-amber-200" : "bg-red-50 text-red-700 border-red-200");
                                                                                        const corMargem = v.resultadoFinanceiro === "LUCRO" ? "text-emerald-700 font-bold" : "text-red-600 font-bold";
                                                                                        return (
                                                                                            <tr key={v.idManifesto} className="hover:bg-slate-50/80 transition-colors">
                                                                                                <td className="px-3 py-2 whitespace-nowrap">
                                                                                                    <div className="flex items-center gap-1.5">
                                                                                                        <a
                                                                                                            href={getBrudamManifestoUrl(v.idManifesto)}
                                                                                                            target="_blank"
                                                                                                            rel="noopener noreferrer"
                                                                                                            onClick={(e) => e.stopPropagation()}
                                                                                                            title={`Abrir manifesto #${v.idManifesto} no Brudam`}
                                                                                                            className="font-extrabold text-blue-600 hover:text-blue-800 hover:underline inline-flex items-center gap-1 cursor-pointer transition-colors"
                                                                                                        >
                                                                                                            #{v.idManifesto}
                                                                                                            <span className="text-[10px] opacity-60">↗</span>
                                                                                                        </a>
                                                                                                        {v.tipoManifestoDescricao && (
                                                                                                            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-100 text-slate-600 border border-slate-200">{v.tipoManifestoDescricao}</span>
                                                                                                        )}
                                                                                                    </div>
                                                                                                    <p className="text-[10px] text-gray-400 mt-0.5">{v.data}</p>
                                                                                                </td>
                                                                                                <td className="px-3 py-2 whitespace-nowrap">{renderBadgeStatusManifesto(v.statusDescricao)}</td>
                                                                                                <td className="px-3 py-2 whitespace-nowrap">
                                                                                                    <div className="flex items-center gap-1.5">
                                                                                                        <p className="font-semibold text-slate-800">{v.origem} ➔ {v.destino}</p>
                                                                                                        <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${v.tipoOperacao === "TRANSFERENCIA"
                                                                                                            ? "bg-blue-50 text-blue-700 border border-blue-200"
                                                                                                            : v.tipoOperacao === "COLETA"
                                                                                                                ? "bg-amber-50 text-amber-700 border border-amber-200"
                                                                                                                : v.tipoOperacao === "ENTREGA"
                                                                                                                    ? "bg-indigo-50 text-indigo-700 border border-indigo-200"
                                                                                                                    : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                                                                                            }`}>
                                                                                                            {v.tipoOperacao === "TRANSFERENCIA"
                                                                                                                ? "🔄 Transferência"
                                                                                                                : v.tipoOperacao === "COLETA"
                                                                                                                    ? "📥 Coleta"
                                                                                                                    : v.tipoOperacao === "ENTREGA"
                                                                                                                        ? "📤 Entrega"
                                                                                                                        : "📦 Coleta e Entrega"}
                                                                                                        </span>
                                                                                                    </div>
                                                                                                    <p className="text-[10px] text-gray-400 truncate max-w-[200px]" title={v.fornecedorRazao}>{v.fornecedorRazao}</p>
                                                                                                </td>
                                                                                                <td className="px-3 py-2 whitespace-nowrap">
                                                                                                    <p className="font-bold text-slate-800">{fmtNum(v.pesoCarregadoKg)} kg</p>
                                                                                                    <p className="text-[10px] text-gray-400">Cap: {fmtNum(v.capacidadeKg)} kg ({v.ocupacaoPesoPct}%)</p>
                                                                                                </td>
                                                                                                <td className="px-3 py-2 whitespace-nowrap">
                                                                                                    <div className="flex items-center gap-1.5">
                                                                                                        <p className="font-bold text-slate-800">{fmtNum(v.cuboCarregadoM3)} m³</p>
                                                                                                        {v.temAnomaliaVolume && (
                                                                                                            <span
                                                                                                                className="cursor-help px-1.5 py-0.2 rounded text-[9px] font-black bg-amber-100 text-amber-800 border border-amber-300"
                                                                                                                title={`Erro de digitação no ERP: lançado ${fmtNum(v.cuboCarregadoM3Bruto)} m³ no Brudam. O sistema saneou para ${fmtNum(v.cuboCarregadoM3)} m³ para proteger os KPIs.`}
                                                                                                            >
                                                                                                                ⚠️ Ajustado
                                                                                                            </span>
                                                                                                        )}
                                                                                                    </div>
                                                                                                    <p className="text-[10px] text-gray-400">Cap: {v.capacidadeM3} m³ ({v.ocupacaoCuboPct}%)</p>
                                                                                                </td>
                                                                                                <td className="px-3 py-2 whitespace-nowrap">
                                                                                                    <span className="font-bold text-slate-700">{v.totalVolumes}</span>
                                                                                                    <span className="text-[10px] text-gray-400 block">
                                                                                                        {isSomenteColetaAtivo
                                                                                                            ? `${v.totalMinutas} minuta(s) de coleta${v.totalColetas > 0 ? ` • ${v.totalColetas} coleta(s)` : ""}`
                                                                                                            : isSomenteEntregaAtivo
                                                                                                                ? `${v.totalMinutas} minuta(s) de entrega`
                                                                                                                : `${v.totalMinutas} minuta(s)${v.totalColetas > 0 ? ` • ${v.totalColetas} coleta(s)` : ""}`}
                                                                                                    </span>
                                                                                                </td>
                                                                                                <td className="px-3 py-2 whitespace-nowrap">
                                                                                                    <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-black border ${corOcupV}`}>{v.ocupacaoGeralPct}%</span>
                                                                                                </td>
                                                                                                <td className="px-3 py-2 whitespace-nowrap">
                                                                                                    <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold ${v.gargalo === "PESO" ? "bg-blue-50 text-blue-700" : "bg-purple-50 text-purple-700"}`}>
                                                                                                        {v.gargalo === "PESO" ? "⚖️ Peso" : "📦 Volume"}
                                                                                                    </span>
                                                                                                </td>
                                                                                                <td className="px-3 py-2 whitespace-nowrap text-slate-700 font-medium">
                                                                                                    <div className="flex items-center gap-1.5">
                                                                        <span>{fmtMoeda(v.custoViagem)}</span>
                                                                        {v.temAnomaliaCusto && (
                                                                            <span
                                                                                className="cursor-help px-1.5 py-0.2 rounded text-[9px] font-black bg-amber-100 text-amber-800 border border-amber-300"
                                                                                title={`Erro de digitação no ERP Brudam (${v.motivoAnomaliaCusto}). Valor anômalo zerado para proteger os KPIs; custo válido considerado: ${fmtMoeda(v.custoViagem)}.`}
                                                                            >
                                                                                ⚠️ Custo ERP
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                </td>
                                                                                                <td className="px-3 py-2 whitespace-nowrap">
                                                                                                    <p className="font-bold text-emerald-700">{fmtMoeda(v.receitaLiquidaRateada)}</p>
                                                                                                    <p className="text-[10px] text-gray-400">Bruto: {fmtMoeda(v.receitaRateada)}</p>
                                                                                                </td>
                                                                                                <td className="px-3 py-2 whitespace-nowrap">
                                                                                                    <p className={corMargem}>{v.margemFinanceira >= 0 ? "+" : ""}{fmtMoeda(v.margemFinanceira)}</p>
                                                                                                    <p className="text-[10px] text-gray-400">{v.margemPercentual}% margem</p>
                                                                                                </td>
                                                                                                <td className="px-3 py-2 whitespace-nowrap">
                                                                                                    <button
                                                                                                        onClick={() => {
                                                                                                            setManifestoModalId(v.idManifesto);
                                                                                                            setManifestoSelecionado(v);
                                                                                                            setOperacaoMinutaModalFiltro(
                                                                                                                isSomenteColetaAtivo
                                                                                                                    ? "COLETA"
                                                                                                                    : isSomenteEntregaAtivo
                                                                                                                        ? "ENTREGA"
                                                                                                                        : "TODAS"
                                                                                                            );
                                                                                                            setBuscaMinutaModal(
                                                                                                                (campoBusca === "REMETENTE" || campoBusca === "DESTINATARIO") && searchQuery
                                                                                                                    ? searchQuery
                                                                                                                    : ""
                                                                                                            );
                                                                                                        }}
                                                                                                        className="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold transition-all active:scale-95"
                                                                                                    >
                                                                                                        🔍 {isSomenteColetaAtivo
                                                                                                            ? `Minutas Coleta (${v.totalMinutas})`
                                                                                                            : isSomenteEntregaAtivo
                                                                                                                ? `Minutas Entrega (${v.totalMinutas})`
                                                                                                                : v.totalMinutas > 0
                                                                                                                    ? `Minutas (${v.totalMinutas})`
                                                                                                                    : v.totalColetas > 0
                                                                                                                        ? `Coletas (${v.totalColetas})`
                                                                                                                        : `Minutas (0)`}
                                                                                                    </button>
                                                                                                </td>
                                                                                            </tr>
                                                                                        );
                                                                                    })}
                                                                                </tbody>
                                                                            </table>
                                                                        </div>
                                                                    </div>
                                                                </td>
                                                            </tr>
                                                        )}
                                                    </Fragment>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>

                        {/* ── Rotas Subutilizadas e com Maior Movimento ── */}
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                            {/* Top Rotas com Pior Ocupação */}
                            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
                                <div>
                                    <h2 className="text-sm font-bold text-red-600 uppercase tracking-wider">⚠️ Rotas com Menor Ocupação Média (Oportunidade)</h2>
                                    <p className="text-xs text-slate-400 mt-0.5">Rotas com caminhões rodando vazios — candidatas a redução de porte ou consolidação</p>
                                </div>
                                <div className="space-y-2.5">
                                    {data.rotasPiorOcupacao.length === 0 ? (
                                        <p className="text-xs text-slate-400 text-center py-4">Sem dados suficientes de rotas recorrentes.</p>
                                    ) : (
                                        data.rotasPiorOcupacao.map((r) => (
                                            <div key={r.rota} className="flex items-center justify-between p-2.5 rounded-lg border border-slate-100 hover:bg-slate-50 transition-colors">
                                                <div className="min-w-0 flex-1 pr-3">
                                                    <p className="text-xs font-bold text-slate-800 truncate" title={r.rota}>{r.rota}</p>
                                                    <p className="text-[11px] text-slate-400 mt-0.5">{r.viagens} viagens • {fmtMoeda(r.receitaTotal)} receita</p>
                                                </div>
                                                <div className="flex items-center gap-3 flex-shrink-0">
                                                    <div className="text-right">
                                                        <span className="inline-block px-2 py-0.5 rounded-full text-xs font-black bg-red-100 text-red-800">
                                                            {r.ocupacaoMedia}% ocup.
                                                        </span>
                                                    </div>
                                                </div>
                                            </div>
                                        ))
                                    )}
                                </div>
                            </div>

                            {/* Top Rotas por Faturamento */}
                            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
                                <div>
                                    <h2 className="text-sm font-bold text-slate-800 uppercase tracking-wider">🌟 Rotas com Maior Movimentação Financeira</h2>
                                    <p className="text-xs text-slate-400 mt-0.5">Rotas com maior volume de frete rateado no período</p>
                                </div>
                                <div className="space-y-2.5">
                                    {data.rotasMaiorMovimento.map((r) => (
                                        <div key={r.rota} className="flex items-center justify-between p-2.5 rounded-lg border border-slate-100 hover:bg-slate-50 transition-colors">
                                            <div className="min-w-0 flex-1 pr-3">
                                                <p className="text-xs font-bold text-slate-800 truncate" title={r.rota}>{r.rota}</p>
                                                <p className="text-[11px] text-slate-400 mt-0.5">{r.viagens} viagens • {r.ocupacaoMedia}% ocupação média</p>
                                            </div>
                                            <div className="flex items-center gap-2 flex-shrink-0 text-right">
                                                <div>
                                                    <p className="text-xs font-bold text-slate-800">{fmtMoeda(r.receitaTotal)}</p>
                                                    <p className={`text-[10px] font-semibold ${r.margemTotal >= 0 ? "text-emerald-600" : "text-red-600"}`}>
                                                        {r.margemTotal >= 0 ? "+" : ""}{fmtMoeda(r.margemTotal)}
                                                    </p>
                                                </div>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        </div>

                    </div>
                ) : null}
            </main>

            {/* ── Modal de Detalhes das Minutas (Resultado da Operação Brudam) ── */}
            {manifestoModalId && (
                <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
                    <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-6xl w-full max-h-[88vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200">
                        {/* Header Modal */}
                        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50">
                            <div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <h3 className="text-base font-extrabold text-slate-900 inline-flex items-center gap-1.5">
                                        📊 Resultado da Operação & Minutas — Manifesto{" "}
                                        <a
                                            href={getBrudamManifestoUrl(manifestoModalId)}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            title={`Abrir manifesto #${manifestoModalId} no Brudam`}
                                            className="text-blue-600 hover:text-blue-800 underline inline-flex items-center gap-1 transition-colors cursor-pointer"
                                        >
                                            #{manifestoModalId}
                                            <span className="text-xs opacity-70">↗</span>
                                        </a>
                                    </h3>
                                    {manifestoSelecionado && renderBadgeStatusManifesto(manifestoSelecionado.statusDescricao)}
                                    {manifestoSelecionado?.tipoOperacaoDescricao && (
                                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${manifestoSelecionado.tipoOperacao === "TRANSFERENCIA"
                                            ? "bg-blue-100 text-blue-800"
                                            : manifestoSelecionado.tipoOperacao === "COLETA"
                                                ? "bg-amber-100 text-amber-800"
                                                : manifestoSelecionado.tipoOperacao === "ENTREGA"
                                                    ? "bg-indigo-100 text-indigo-800"
                                                    : "bg-emerald-100 text-emerald-800"
                                            }`}>
                                            {manifestoSelecionado.tipoOperacao === "TRANSFERENCIA"
                                                ? "🔄 Transferência"
                                                : manifestoSelecionado.tipoOperacao === "COLETA"
                                                    ? "📥 Coleta"
                                                    : manifestoSelecionado.tipoOperacao === "ENTREGA"
                                                        ? "📤 Entrega"
                                                        : "📦 Coleta e Entrega"}
                                        </span>
                                    )}
                                </div>
                                <p className="text-xs text-slate-500 mt-0.5">
                                    {manifestoSelecionado ? `${manifestoSelecionado.parceiro} • ${manifestoSelecionado.placa} • ${manifestoSelecionado.origem} ➔ ${manifestoSelecionado.destino} • ` : ""}DRE detalhado das cargas: Frete Total, Coleta, Entrega, Transferência rateada, Seguro e Lucro Líquido
                                </p>
                            </div>
                            <button
                                onClick={() => {
                                    setManifestoModalId(null);
                                    setManifestoSelecionado(null);
                                    setBuscaMinutaModal("");
                                    setOperacaoMinutaModalFiltro("TODAS");
                                }}
                                className="h-8 w-8 rounded-full bg-slate-200 hover:bg-slate-300 text-slate-600 flex items-center justify-center font-bold text-sm transition-colors"
                            >
                                ✕
                            </button>
                        </div>

                        {/* Conteúdo Modal */}
                        <div className="p-6 overflow-y-auto flex-1">
                            {isLoadingMinutas ? (
                                <div className="py-12 flex justify-center">
                                    <TruckLoader tamanho="md" mensagem="Carregando minutas e calculando DRE operacional..." />
                                </div>
                            ) : minutasManifesto && minutasManifesto.length > 0 ? (
                                <div className="space-y-4">
                                    {/* Resumo Gerencial do Manifesto */}
                                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                                        <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-xl">
                                            <p className="text-[10px] font-bold text-blue-700 uppercase tracking-wider">Receita Líquida (Viagem)</p>
                                            <p className="text-base font-black text-blue-900 mt-0.5">{fmtMoeda(minutasModalFiltradas.reduce((acc, m) => acc + (m.receitaLiquida || 0), 0))}</p>
                                            <p className="text-[10px] text-blue-600 mt-0.5">
                                                Bruto: {fmtMoeda(minutasModalFiltradas.reduce((acc, m) => acc + (m.freteRateado || 0), 0))}
                                            </p>
                                        </div>
                                        <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                                            <p className="text-[10px] font-bold text-slate-600 uppercase tracking-wider">Custo Desta Viagem</p>
                                            <p className="text-base font-black text-slate-800 mt-0.5">{fmtMoeda(minutasModalFiltradas.reduce((acc, m) => acc + (m.custoTransf || 0), 0))}</p>
                                            <p className="text-[10px] text-slate-500 mt-0.5">Motorista / parceiro rateado</p>
                                        </div>
                                        <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-xl">
                                            <p className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider">Lucro Líquido Desta Viagem</p>
                                            <p className={`text-base font-black mt-0.5 ${minutasModalFiltradas.reduce((acc, m) => acc + (m.resultadoLucro || 0), 0) >= 0 ? "text-emerald-800" : "text-rose-700"}`}>
                                                {fmtMoeda(minutasModalFiltradas.reduce((acc, m) => acc + (m.resultadoLucro || 0), 0))}
                                            </p>
                                            <p className="text-[10px] text-emerald-600 mt-0.5">Resultado isolado desta perna</p>
                                        </div>
                                        <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-xl">
                                            <p className="text-[10px] font-bold text-amber-800 uppercase tracking-wider">Lucro Global Minutas (Brudam)</p>
                                            <p className="text-base font-black text-amber-900 mt-0.5">{fmtMoeda(minutasModalFiltradas.reduce((acc, m) => acc + (m.lucroGlobalMinuta || 0), 0))}</p>
                                            <p className="text-[10px] text-amber-700 mt-0.5">Resultado completo das cargas</p>
                                        </div>
                                    </div>

                                    {/* Barra de Pesquisa e Filtro de Operação (Coleta vs Entrega) das Minutas do Manifesto */}
                                    <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
                                        <div className="flex bg-white p-1 rounded-lg border border-slate-200 gap-1">
                                            {([
                                                { key: "TODAS", label: `Todas (${contadoresMinutasModal.total})`, icon: "📋" },
                                                { key: "COLETA", label: `Coletas (${contadoresMinutasModal.coletas})`, icon: "📥" },
                                                { key: "ENTREGA", label: `Entregas (${contadoresMinutasModal.entregas})`, icon: "📤" },
                                            ] as const).map(({ key, label, icon }) => (
                                                <button
                                                    key={key}
                                                    type="button"
                                                    onClick={() => setOperacaoMinutaModalFiltro(key)}
                                                    className={`px-2.5 py-1 text-xs font-bold rounded-md transition-all flex items-center gap-1 ${
                                                        operacaoMinutaModalFiltro === key
                                                            ? "bg-orange-500 text-white shadow-sm"
                                                            : "text-slate-600 hover:bg-slate-100"
                                                    }`}
                                                >
                                                    <span>{icon}</span>
                                                    <span>{label}</span>
                                                </button>
                                            ))}
                                        </div>

                                        <div className="relative flex-1 min-w-[240px]">
                                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs">🔍</span>
                                            <input
                                                type="text"
                                                placeholder="Pesquisar por número da minuta, remetente ou destinatário..."
                                                value={buscaMinutaModal}
                                                onChange={(e) => setBuscaMinutaModal(e.target.value)}
                                                className="w-full text-xs pl-8 pr-8 py-2 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-400 text-slate-700"
                                            />
                                            {buscaMinutaModal && (
                                                <button
                                                    type="button"
                                                    onClick={() => setBuscaMinutaModal("")}
                                                    title="Limpar pesquisa"
                                                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs font-bold"
                                                >
                                                    ✕
                                                </button>
                                            )}
                                        </div>
                                        <span className="text-xs font-semibold text-slate-500">
                                            Exibindo <strong className="text-slate-800">{minutasModalFiltradas.length}</strong> de <strong className="text-slate-800">{minutasManifesto.length}</strong> minuta(s)
                                        </span>
                                    </div>

                                    <div className="overflow-auto max-h-[46vh] border border-slate-200 rounded-xl">
                                        <table className="min-w-full divide-y divide-slate-100 text-xs border-separate border-spacing-0">
                                            <thead className="bg-slate-50 text-[10px] font-bold text-slate-500 uppercase sticky top-0 z-20 shadow-sm">
                                                <tr>
                                                    <th className="px-2.5 py-2.5 text-left bg-slate-50 border-b border-slate-200 sticky left-0 z-30 border-r border-slate-200 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.06)]">Minuta / CTE</th>
                                                    <th className="px-2.5 py-2.5 text-left bg-slate-50 border-b border-slate-200">Remetente ➔ Destinatário</th>
                                                    <th className="px-2.5 py-2.5 text-left bg-slate-50 border-b border-slate-200">Origem ➔ Destino</th>
                                                    <th className="px-2 py-2.5 text-right bg-slate-50 border-b border-slate-200">Pacotes</th>
                                                    <th className="px-2 py-2.5 text-right bg-slate-50 border-b border-slate-200">Peso Taxado</th>
                                                    <th className="px-2.5 py-2.5 text-right font-semibold text-slate-600 bg-slate-50 border-b border-slate-200">Frete Total (CTE)</th>
                                                    <th className="px-2.5 py-2.5 text-right font-bold text-blue-700 bg-blue-50/70 border-b border-slate-200">Receita Rateada (Viagem)</th>
                                                    <th className="px-2 py-2.5 text-right text-slate-700 font-semibold bg-slate-50 border-b border-slate-200">Transf. (Viagem)</th>
                                                    <th className="px-2 py-2.5 text-right text-slate-500 bg-slate-50 border-b border-slate-200">Pontas & Seguro</th>
                                                    <th className="px-2 py-2.5 text-right text-slate-500 bg-slate-50 border-b border-slate-200">Imposto</th>
                                                    <th className="px-2.5 py-2.5 text-right font-black text-slate-900 bg-slate-50 border-b border-slate-200">Resultado da Viagem</th>
                                                    <th className="px-2.5 py-2.5 text-right font-bold text-amber-800 bg-amber-50/50 border-b border-slate-200">Lucro Global (Brudam)</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-50">
                                                {minutasModalFiltradas.length === 0 ? (
                                                    <tr>
                                                        <td colSpan={12} className="px-4 py-8 text-center text-slate-400">
                                                            Nenhuma minuta encontrada para &ldquo;{buscaMinutaModal}&rdquo;.
                                                        </td>
                                                    </tr>
                                                ) : minutasModalFiltradas.map((m) => {
                                                    const corRes = m.resultadoLucro >= 0 ? "text-emerald-700 font-bold" : "text-red-600 font-bold";

                                                    return (
                                                        <tr key={m.idMinuta} className="group hover:bg-slate-50/80 transition-colors">
                                                            <td className="px-2.5 py-2 whitespace-nowrap font-bold text-blue-600 sticky left-0 z-10 bg-white group-hover:bg-slate-50 border-r border-slate-200 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.06)] transition-colors">
                                                                <div className="flex items-center gap-1.5 flex-wrap">
                                                                    {m.tipoRegistro === "COLETA" ? (
                                                                        <span className="text-emerald-700 font-extrabold inline-flex items-center gap-1">
                                                                            📦 Coleta #{m.idColeta}
                                                                        </span>
                                                                    ) : (
                                                                        <a
                                                                            href={getBrudamMinutaUrl(m.idMinuta)}
                                                                            target="_blank"
                                                                            rel="noopener noreferrer"
                                                                            onClick={(e) => e.stopPropagation()}
                                                                            title={`Abrir minuta #${m.idMinuta} no Brudam`}
                                                                            className="hover:underline inline-flex items-center gap-1 cursor-pointer transition-colors"
                                                                        >
                                                                            <span>#{m.idMinuta}</span>
                                                                            <span className="text-[10px] opacity-60">↗</span>
                                                                        </a>
                                                                    )}
                                                                    <span
                                                                        className={`text-[9px] font-extrabold px-1.5 py-0.2 rounded-full border ${
                                                                            m.operacaoMinuta === "COLETA"
                                                                                ? "bg-amber-50 text-amber-800 border-amber-200"
                                                                                : "bg-indigo-50 text-indigo-800 border-indigo-200"
                                                                        }`}
                                                                        title={m.motivoOperacaoMinuta}
                                                                    >
                                                                        {m.operacaoMinuta === "COLETA" ? "📥 Coleta" : "📤 Entrega"}
                                                                    </span>
                                                                    {m.idColeta && m.tipoRegistro !== "COLETA" && (
                                                                        <span
                                                                            className="text-[9px] font-extrabold px-1.5 py-0.2 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-full"
                                                                            title={m.remetenteColeta ? `Coleta #${m.idColeta} — ${m.remetenteColeta}` : `Gerada pela Coleta #${m.idColeta}`}
                                                                        >
                                                                            Coleta #{m.idColeta}
                                                                        </span>
                                                                    )}
                                                                    {m.totalManifestos > 1 && (
                                                                        <span className="text-[9px] font-extrabold px-1.5 py-0.2 bg-purple-50 text-purple-700 border border-purple-200 rounded-full" title={`Carga multitrecho: transportada em ${m.totalManifestos} manifestos`}>
                                                                            {m.totalManifestos} trechos
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                {m.tipoRegistro === "COLETA" ? (
                                                                    <span className="block text-[10px] text-gray-500 font-normal truncate max-w-[210px]" title={m.remetenteColeta || undefined}>
                                                                        {m.remetenteColeta || "Coleta sem minuta vinculada"}
                                                                    </span>
                                                                ) : (
                                                                    <span className="block text-[10px] text-gray-400 font-normal">
                                                                        {m.cteNumero ? `CTE: ${m.cteNumero}` : ""}
                                                                        {m.prevEntrega ? `${m.cteNumero ? " • " : ""}Prev: ${m.prevEntrega}` : ""}
                                                                    </span>
                                                                )}
                                                                {m.anomaliaVolume && (
                                                                    <span
                                                                        className="block mt-0.5 text-[9px] font-black text-rose-600 bg-rose-50 border border-rose-200 px-1 py-0.5 rounded cursor-help"
                                                                        title={`Volume digitado no Brudam: ${fmtNum(m.cuboM3Original)} m³ (erro de digitação no ERP ajustado para ${fmtNum(m.cuboM3)} m³)`}
                                                                    >
                                                                        ⚠️ Volume ERP Aberrante ({fmtNum(m.cuboM3Original)} m³)
                                                                    </span>
                                                                )}
                                                            </td>
                                                            <td className="px-2.5 py-2 text-slate-700 max-w-[240px]">
                                                                <p className="text-[11px] font-semibold text-slate-800 truncate" title={m.clienteRemetente || undefined}>
                                                                    <span className="text-slate-400 font-normal">Rem: </span>
                                                                    {m.clienteRemetente || "—"}
                                                                </p>
                                                                <p className="text-[10px] text-slate-500 truncate mt-0.5" title={m.clienteDestinatario || undefined}>
                                                                    <span className="text-slate-400 font-normal">Dest: </span>
                                                                    {m.clienteDestinatario || "—"}
                                                                </p>
                                                            </td>
                                                            <td className="px-2.5 py-2 whitespace-nowrap text-slate-700">{m.origem} ➔ {m.destino}</td>
                                                            <td className="px-2 py-2 whitespace-nowrap text-right text-slate-800">{m.volumes}</td>
                                                            <td className="px-2 py-2 whitespace-nowrap text-right text-slate-700 font-medium">{fmtNum(m.pesoTaxadoKg)} kg</td>
                                                            <td className="px-2.5 py-2 whitespace-nowrap text-right font-semibold text-slate-700">
                                                                {fmtMoeda(m.freteTotal)}
                                                            </td>
                                                            <td className="px-2.5 py-2 whitespace-nowrap text-right font-bold text-blue-700 bg-blue-50/30">
                                                                {fmtMoeda(m.freteRateado)}
                                                                {m.totalManifestos > 1 && (
                                                                    <span className="block text-[9px] text-blue-500 font-normal">
                                                                        {((m.freteRateado / Math.max(m.freteTotal, 1)) * 100).toFixed(1)}% do total
                                                                    </span>
                                                                )}
                                                            </td>
                                                            <td className="px-2 py-2 whitespace-nowrap text-right text-slate-700 font-medium">{fmtMoeda(m.custoTransf)}</td>
                                                            <td className="px-2 py-2 whitespace-nowrap text-right text-slate-500">
                                                                <div className="inline-flex items-center justify-end gap-1">
                                                                    <span>{fmtMoeda(m.seguro + m.coletaCusto + m.entregaCusto)}</span>
                                                                    {m.anomaliaCusto && (
                                                                        <span
                                                                            className="cursor-help px-1 py-0.2 rounded text-[9px] font-black bg-amber-100 text-amber-800 border border-amber-300"
                                                                            title={`Anomalia de custo no ERP Brudam: valor bruto original de pontas/seguro constava como ${fmtMoeda(m.pontasCustoOriginal)}. Saneado automaticamente.`}
                                                                        >
                                                                            ⚠️
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </td>
                                                            <td className="px-2 py-2 whitespace-nowrap text-right text-slate-500">{fmtMoeda(m.imposto)}</td>
                                                            <td className={`px-2.5 py-2 whitespace-nowrap text-right ${corRes}`}>
                                                                {m.resultadoLucro >= 0 ? "+" : ""}{fmtMoeda(m.resultadoLucro)}
                                                            </td>
                                                            <td className="px-2.5 py-2 whitespace-nowrap text-right bg-amber-50/20">
                                                                <span className={`font-bold ${m.lucroGlobalMinuta >= 0 ? "text-emerald-700" : "text-rose-700"}`}>
                                                                    {fmtMoeda(m.lucroGlobalMinuta)}
                                                                </span>
                                                                <span className="block text-[9px] text-slate-400 font-normal">
                                                                    {m.margemGlobalMinutaPct.toFixed(1)}% margem
                                                                </span>
                                                            </td>
                                                        </tr>
                                                    );
                                                })}
                                            </tbody>
                                            <tfoot className="bg-slate-50 font-bold text-slate-800 sticky bottom-0 z-20 shadow-[0_-2px_6px_rgba(0,0,0,0.05)]">
                                                <tr>
                                                    <td colSpan={3} className="px-2.5 py-2.5 text-left bg-slate-50 border-t border-r border-slate-200 sticky left-0 z-30 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.06)]">
                                                        Total {buscaMinutaModal ? `Filtrado (${minutasModalFiltradas.length} de ${minutasManifesto.length} minutas)` : `Manifesto (${minutasManifesto.length} minutas)`}
                                                    </td>
                                                    <td className="px-2 py-2.5 text-right bg-slate-50 border-t border-slate-200">{minutasModalFiltradas.reduce((acc, m) => acc + m.volumes, 0)}</td>
                                                    <td className="px-2 py-2.5 text-right bg-slate-50 border-t border-slate-200">{fmtNum(minutasModalFiltradas.reduce((acc, m) => acc + m.pesoTaxadoKg, 0))} kg</td>
                                                    <td className="px-2.5 py-2.5 text-right text-slate-700 bg-slate-50 border-t border-slate-200">{fmtMoeda(minutasModalFiltradas.reduce((acc, m) => acc + m.freteTotal, 0))}</td>
                                                    <td className="px-2.5 py-2.5 text-right text-blue-700 bg-blue-50/70 border-t border-slate-200">{fmtMoeda(minutasModalFiltradas.reduce((acc, m) => acc + m.freteRateado, 0))}</td>
                                                    <td className="px-2 py-2.5 text-right text-slate-800 bg-slate-50 border-t border-slate-200">{fmtMoeda(minutasModalFiltradas.reduce((acc, m) => acc + m.custoTransf, 0))}</td>
                                                    <td className="px-2 py-2.5 text-right text-slate-500 bg-slate-50 border-t border-slate-200">{fmtMoeda(minutasModalFiltradas.reduce((acc, m) => acc + m.seguro + m.coletaCusto + m.entregaCusto, 0))}</td>
                                                    <td className="px-2 py-2.5 text-right text-slate-500 bg-slate-50 border-t border-slate-200">{fmtMoeda(minutasModalFiltradas.reduce((acc, m) => acc + m.imposto, 0))}</td>
                                                    <td className="px-2.5 py-2.5 text-right text-emerald-700 text-sm bg-slate-50 border-t border-slate-200">
                                                        {fmtMoeda(minutasModalFiltradas.reduce((acc, m) => acc + m.resultadoLucro, 0))}
                                                    </td>
                                                    <td className="px-2.5 py-2.5 text-right text-amber-800 text-sm bg-amber-50/50 border-t border-slate-200">
                                                        {fmtMoeda(minutasModalFiltradas.reduce((acc, m) => acc + m.lucroGlobalMinuta, 0))}
                                                    </td>
                                                </tr>
                                            </tfoot>
                                        </table>
                                    </div>
                                </div>
                            ) : (
                                <p className="text-center text-slate-400 py-8">Nenhuma minuta encontrada para este manifesto.</p>
                            )}
                        </div>

                        {/* Footer Modal */}
                        <div className="px-6 py-3 border-t border-slate-100 bg-slate-50 flex items-center justify-between">
                            <span className="text-[11px] text-slate-500">
                                ℹ️ Cargas multitrecho têm receita e impostos rateados proporcionalmente entre suas transferências, garantindo que o lucro somado das viagens coincida exatamente com o Lucro da Operação do ERP Brudam.
                            </span>
                            <button
                                onClick={() => {
                                    setManifestoModalId(null);
                                    setManifestoSelecionado(null);
                                    setBuscaMinutaModal("");
                                    setOperacaoMinutaModalFiltro("TODAS");
                                }}
                                className="px-4 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold transition-all shadow-sm active:scale-95"
                            >
                                Fechar
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Indicador de refetch */}
            {isFetching && !isLoading && (
                <div className="fixed bottom-4 right-4 bg-white border border-slate-200 rounded-full px-4 py-2 shadow-lg flex items-center gap-2 text-xs text-slate-600 z-50">
                    <span className="h-2 w-2 rounded-full bg-orange-500 animate-pulse" />
                    Atualizando dados...
                </div>
            )}
        </div>
    );
}