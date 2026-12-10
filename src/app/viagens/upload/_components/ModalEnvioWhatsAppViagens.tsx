"use client";

import { useEffect, useRef, useState } from "react";
import { api, type RouterOutputs } from "@/trpc/react";

type RelatorioResultado = RouterOutputs["viagem"]["gerarInformativoWhatsApp"];

interface ModalEnvioWhatsAppViagensProps {
    onClose: () => void;
}

export function ModalEnvioWhatsAppViagens({ onClose }: ModalEnvioWhatsAppViagensProps) {
    const [abaAtiva, setAbaAtiva] = useState<string>("TODOS");
    const [mensagensEditadas, setMensagensEditadas] = useState<Record<string, string>>({});
    const [copiadoTexto, setCopiadoTexto] = useState(false);
    const [imagemCopiadaIdx, setImagemCopiadaIdx] = useState<number | null>(null);
    const [avisoClipboardImagem, setAvisoClipboardImagem] = useState<string | null>(null);
    const [imagemAmpliada, setImagemAmpliada] = useState<{ pagina: number; dataUrl: string } | null>(null);

    const iniciouRef = useRef(false);

    const mutation = api.viagem.gerarInformativoWhatsApp.useMutation({
        onSuccess: () => {
            setMensagensEditadas({});
            setAbaAtiva("TODOS");
            setAvisoClipboardImagem(null);
        },
    });

    useEffect(() => {
        if (iniciouRef.current) return;
        iniciouRef.current = true;
        mutation.mutate();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const dados: RelatorioResultado | undefined = mutation.data;

    const getTextoAutomatico = (aba: string): string => {
        if (!dados) return "";
        if (aba === "TODOS") return dados.mensagemCompleta;
        const grupo = dados.gruposPorGerente.find((g) => g.key === aba);
        return grupo?.mensagem ?? "";
    };

    const textoAtual = mensagensEditadas[abaAtiva] ?? getTextoAutomatico(abaAtiva);
    const estaEditado = mensagensEditadas[abaAtiva] !== undefined;

    async function copiarTexto() {
        if (!textoAtual) return;
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(textoAtual);
            } else {
                const ta = document.createElement("textarea");
                ta.value = textoAtual;
                ta.style.position = "fixed";
                ta.style.opacity = "0";
                document.body.appendChild(ta);
                ta.select();
                document.execCommand("copy");
                document.body.removeChild(ta);
            }
            setCopiadoTexto(true);
            setTimeout(() => setCopiadoTexto(false), 3000);
        } catch {
            try {
                const ta = document.createElement("textarea");
                ta.value = textoAtual;
                ta.style.position = "fixed";
                ta.style.opacity = "0";
                document.body.appendChild(ta);
                ta.select();
                document.execCommand("copy");
                document.body.removeChild(ta);
                setCopiadoTexto(true);
                setTimeout(() => setCopiadoTexto(false), 3000);
            } catch {
                // noop
            }
        }
    }

    async function copiarImagem(dataUrl: string, pagina: number) {
        setAvisoClipboardImagem(null);
        try {
            if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
                setAvisoClipboardImagem(
                    "Seu navegador ou conexão HTTP não permite copiar imagem diretamente para a área de transferência. Use o botão \"Baixar PNG\" e envie no WhatsApp."
                );
                return;
            }
            const res = await fetch(dataUrl);
            const blob = await res.blob();
            await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
            setImagemCopiadaIdx(pagina);
            setTimeout(() => {
                setImagemCopiadaIdx((prev) => (prev === pagina ? null : prev));
            }, 3000);
        } catch {
            setAvisoClipboardImagem(
                "Não foi possível copiar a imagem automaticamente (comum em conexões HTTP sem HTTPS). Use \"Baixar PNG\" e arraste para o grupo do WhatsApp."
            );
        }
    }

    function baixarImagem(dataUrl: string, pagina: number) {
        const a = document.createElement("a");
        const dataHoje = new Date().toISOString().slice(0, 10);
        a.href = dataUrl;
        a.download = `painel-tv-em-rota-${dataHoje}-pag-${String(pagina).padStart(2, "0")}.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
    }

    function baixarTodasImagens() {
        if (!dados) return;
        dados.prints.forEach((p, idx) => {
            setTimeout(() => baixarImagem(p.dataUrl, p.pagina), idx * 200);
        });
    }

    function abrirWhatsApp() {
        if (!textoAtual) return;
        const url = `https://api.whatsapp.com/send?text=${encodeURIComponent(textoAtual)}`;
        window.open(url, "_blank", "noopener,noreferrer");
    }

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4 overflow-y-auto">
            <div className="w-full max-w-5xl bg-white rounded-2xl shadow-2xl overflow-hidden my-auto max-h-[94vh] flex flex-col">
                {/* Cabeçalho */}
                <div className="flex items-center justify-between px-6 py-4 bg-emerald-600 text-white shrink-0">
                    <div className="flex items-center gap-3">
                        <span className="text-2xl">📲</span>
                        <div>
                            <h3 className="text-base font-bold">
                                Prints do Painel TV (Em Rota) & Mensagem WhatsApp
                            </h3>
                            <p className="text-xs text-emerald-100">
                                Prints das páginas em andamento + resumo por gerente com manifesto, volumes, atrasos e ETA
                            </p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={() => mutation.mutate()}
                            disabled={mutation.isPending}
                            className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-xs font-semibold transition-colors cursor-pointer"
                            title="Recarregar dados e gerar novos prints"
                        >
                            {mutation.isPending ? "Gerando..." : "🔄 Atualizar"}
                        </button>
                        <button
                            type="button"
                            onClick={onClose}
                            className="text-white/80 hover:text-white text-xl leading-none p-1 cursor-pointer"
                            aria-label="Fechar modal"
                        >
                            ✕
                        </button>
                    </div>
                </div>

                {/* Corpo */}
                <div className="p-6 space-y-6 overflow-y-auto flex-1">
                    {mutation.isPending && (
                        <div className="py-12 flex flex-col items-center justify-center gap-3 text-center">
                            <svg
                                className="animate-spin h-8 w-8 text-emerald-600"
                                xmlns="http://www.w3.org/2000/svg"
                                fill="none"
                                viewBox="0 0 24 24"
                            >
                                <circle
                                    className="opacity-25"
                                    cx="12"
                                    cy="12"
                                    r="10"
                                    stroke="currentColor"
                                    strokeWidth="4"
                                />
                                <path
                                    className="opacity-75"
                                    fill="currentColor"
                                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                                />
                            </svg>
                            <p className="text-sm font-semibold text-gray-800">
                                Consultando viagens em andamento, manifestos em aberto e renderizando prints...
                            </p>
                            <p className="text-xs text-gray-500">
                                Isso pode levar alguns segundos dependendo da quantidade de veículos em rota.
                            </p>
                        </div>
                    )}

                    {mutation.isError && (
                        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-sm">
                            <p className="font-bold">Erro ao gerar relatório das viagens em andamento:</p>
                            <p className="mt-1 text-xs font-mono">{mutation.error.message}</p>
                        </div>
                    )}

                    {dados && !mutation.isPending && (
                        <>
                            {/* Resumo numérico */}
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5">
                                    <p className="text-[11px] font-bold uppercase tracking-wider text-blue-700">
                                        Em Rota
                                    </p>
                                    <p className="text-2xl font-extrabold text-blue-900">
                                        {dados.totalViagensEmAndamento}
                                    </p>
                                </div>
                                <div className="rounded-xl border border-orange-200 bg-orange-50 px-4 py-2.5">
                                    <p className="text-[11px] font-bold uppercase tracking-wider text-orange-700">
                                        Atrasadas
                                    </p>
                                    <p className="text-2xl font-extrabold text-orange-900">
                                        {dados.atrasadas}
                                    </p>
                                </div>
                                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5">
                                    <p className="text-[11px] font-bold uppercase tracking-wider text-red-700">
                                        Críticas
                                    </p>
                                    <p className="text-2xl font-extrabold text-red-900">
                                        {dados.criticas}
                                    </p>
                                </div>
                                <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5">
                                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                                        Prints Gerados
                                    </p>
                                    <p className="text-2xl font-extrabold text-slate-900">
                                        {dados.prints.length}
                                    </p>
                                </div>
                            </div>

                            {dados.avisoManifesto && (
                                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs">
                                    ⚠️ {dados.avisoManifesto}
                                </div>
                            )}

                            {/* Seção 1: Prints do PainelTV */}
                            <section className="space-y-3">
                                <div className="flex items-center justify-between flex-wrap gap-2">
                                    <div>
                                        <h4 className="text-sm font-bold text-gray-900">
                                            🖼️ Prints do Painel TV (Somente Em Rota)
                                        </h4>
                                        <p className="text-xs text-gray-500">
                                            Copie a imagem e cole com Ctrl+V no grupo do WhatsApp, ou baixe o PNG.
                                        </p>
                                    </div>
                                    {dados.prints.length > 1 && (
                                        <button
                                            type="button"
                                            onClick={baixarTodasImagens}
                                            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold transition-colors cursor-pointer"
                                        >
                                            ⬇️ Baixar Todas ({dados.prints.length})
                                        </button>
                                    )}
                                </div>

                                {avisoClipboardImagem && (
                                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs">
                                        {avisoClipboardImagem}
                                    </div>
                                )}

                                {dados.prints.length === 0 ? (
                                    <div className="p-6 rounded-xl border border-dashed border-gray-300 bg-gray-50 text-center text-sm text-gray-500">
                                        Nenhuma viagem em andamento encontrada no momento para gerar print.
                                    </div>
                                ) : (
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                        {dados.prints.map((p) => {
                                            const copiada = imagemCopiadaIdx === p.pagina;
                                            return (
                                                <div
                                                    key={p.pagina}
                                                    className="rounded-xl border border-slate-200 bg-slate-950 overflow-hidden shadow-sm flex flex-col"
                                                >
                                                    <div className="px-3 py-2 bg-slate-900 border-b border-slate-800 flex items-center justify-between text-xs text-slate-200">
                                                        <span className="font-bold">
                                                            Página {p.pagina} de {p.totalPaginas}
                                                        </span>
                                                        <span className="text-slate-400">
                                                            {p.qtdViagens} viagem(ns)
                                                        </span>
                                                    </div>

                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            setImagemAmpliada({
                                                                pagina: p.pagina,
                                                                dataUrl: p.dataUrl,
                                                            })
                                                        }
                                                        className="block w-full bg-slate-950 hover:opacity-95 transition-opacity cursor-zoom-in"
                                                        title="Clique para ampliar"
                                                    >
                                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                                        <img
                                                            src={p.dataUrl}
                                                            alt={`Painel TV Página ${p.pagina}`}
                                                            className="w-full h-auto object-contain"
                                                        />
                                                    </button>

                                                    <div className="p-2.5 bg-slate-900 border-t border-slate-800 flex items-center justify-end gap-2">
                                                        <button
                                                            type="button"
                                                            onClick={() => copiarImagem(p.dataUrl, p.pagina)}
                                                            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                                                                copiada
                                                                    ? "bg-emerald-600 text-white"
                                                                    : "bg-blue-600 hover:bg-blue-700 text-white"
                                                            }`}
                                                        >
                                                            {copiada
                                                                ? "✅ Copiada! (Ctrl+V no WhatsApp)"
                                                                : "📋 Copiar Imagem"}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => baixarImagem(p.dataUrl, p.pagina)}
                                                            className="px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-100 text-xs font-semibold transition-colors cursor-pointer"
                                                        >
                                                            ⬇️ Baixar PNG
                                                        </button>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </section>

                            {/* Seção 2: Mensagem WhatsApp por Gerente */}
                            <section className="space-y-3">
                                <div className="flex items-center justify-between flex-wrap gap-2">
                                    <div>
                                        <h4 className="text-sm font-bold text-gray-900">
                                            💬 Mensagem para Grupo do WhatsApp — Somente Viagens com Atraso
                                        </h4>
                                        <p className="text-xs text-gray-500">
                                            A mensagem lista apenas as viagens em andamento com atraso (os prints acima exibem todas as viagens em rota).
                                        </p>
                                    </div>
                                    {estaEditado && (
                                        <button
                                            type="button"
                                            onClick={() =>
                                                setMensagensEditadas((prev) => {
                                                    const next = { ...prev };
                                                    delete next[abaAtiva];
                                                    return next;
                                                })
                                            }
                                            className="text-xs text-blue-600 hover:underline font-semibold cursor-pointer"
                                        >
                                            ↺ Restaurar texto automático
                                        </button>
                                    )}
                                </div>

                                {/* Abas */}
                                <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 pb-2">
                                    <button
                                        type="button"
                                        onClick={() => setAbaAtiva("TODOS")}
                                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                                            abaAtiva === "TODOS"
                                                ? "bg-emerald-600 text-white shadow-sm"
                                                : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                                        }`}
                                    >
                                        Todos ({dados.totalViagensComAtraso})
                                    </button>
                                    {dados.gruposPorGerente.map((g) => (
                                        <button
                                            key={g.key}
                                            type="button"
                                            onClick={() => setAbaAtiva(g.key)}
                                            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                                                abaAtiva === g.key
                                                    ? "bg-emerald-600 text-white shadow-sm"
                                                    : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                                            }`}
                                        >
                                            {g.nome} ({g.qtdViagens})
                                        </button>
                                    ))}
                                </div>

                                <textarea
                                    value={textoAtual}
                                    onChange={(e) =>
                                        setMensagensEditadas((prev) => ({
                                            ...prev,
                                            [abaAtiva]: e.target.value,
                                        }))
                                    }
                                    rows={14}
                                    className="w-full border border-emerald-200 bg-emerald-50/30 rounded-xl px-4 py-3 text-xs font-mono text-slate-800 leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-y"
                                />
                            </section>
                        </>
                    )}
                </div>

                {/* Rodapé */}
                <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 flex-wrap shrink-0">
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-4 py-2 rounded-xl text-sm font-semibold text-slate-600 hover:bg-slate-200 transition-colors cursor-pointer"
                    >
                        Fechar
                    </button>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={copiarTexto}
                            disabled={mutation.isPending || !dados}
                            className={`px-4 py-2 rounded-xl text-sm font-bold transition-all cursor-pointer flex items-center gap-1.5 disabled:opacity-50 ${
                                copiadoTexto
                                    ? "bg-emerald-700 text-white"
                                    : "bg-slate-800 text-white hover:bg-slate-700"
                            }`}
                        >
                            {copiadoTexto ? "✅ Texto Copiado!" : "📋 Copiar Texto"}
                        </button>
                        <button
                            type="button"
                            onClick={abrirWhatsApp}
                            disabled={mutation.isPending || !dados}
                            className="px-4 py-2 rounded-xl text-sm font-bold bg-emerald-600 text-white hover:bg-emerald-700 transition-colors cursor-pointer flex items-center gap-1.5 shadow-sm disabled:opacity-50"
                        >
                            💬 Abrir no WhatsApp
                        </button>
                    </div>
                </div>
            </div>

            {/* Overlay de visualização ampliada do print */}
            {imagemAmpliada && (
                <div
                    className="fixed inset-0 z-[60] bg-black/85 flex flex-col items-center justify-center p-4"
                    onClick={() => setImagemAmpliada(null)}
                >
                    <div
                        className="max-w-7xl w-full flex flex-col gap-2"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between text-white text-sm">
                            <span className="font-bold">
                                Painel TV — Página {imagemAmpliada.pagina}
                            </span>
                            <button
                                type="button"
                                onClick={() => setImagemAmpliada(null)}
                                className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold cursor-pointer"
                            >
                                Fechar ✕
                            </button>
                        </div>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                            src={imagemAmpliada.dataUrl}
                            alt={`Painel TV Ampliado Página ${imagemAmpliada.pagina}`}
                            className="w-full h-auto rounded-xl border border-slate-700 shadow-2xl"
                        />
                    </div>
                </div>
            )}
        </div>
    );
}

