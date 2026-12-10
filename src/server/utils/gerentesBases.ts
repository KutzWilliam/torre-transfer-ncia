import { normalizeString } from "@/server/utils/stringUtils";

export interface GerenteConfig {
    key: "JOEL" | "JULIO" | "MARCIO" | "QUEIROZ";
    nome: string;
    mencao: string;
    bases: string[];
}

export const GERENTES_CONFIG: GerenteConfig[] = [
    {
        key: "JOEL",
        nome: "JOEL",
        mencao: "@Joel Gerente",
        bases: [
            // Curitiba
            "CURITIBA",
            "CAMPO LARGO",
            // Ponta Grossa
            "PONTA GROSSA",
            "TELEMACO BORBA",
            "CASTRO",
            "JAGUARIAIVA",
            "SAO MATEUS DO SUL",
            "PALMEIRA",
            // Maringá
            "MARINGA",
            "CAMPO MOURAO",
            "UMUARAMA",
            "CIANORTE",
            "PARANAVAI",
            // Londrina
            "APUCARANA",
            "IBAITI",
            "LONDRINA",
            "CORNELIO PROCOPIO",
        ],
    },
    {
        key: "JULIO",
        nome: "JULIO",
        mencao: "@~Julio Junior Joinville",
        bases: [
            "JOINVILLE",
            "CHAPECO",
            "BLUMENAU",
            "FLORIANOPOLIS",
            "JOACABA",
            "CRICIUMA",
            "LAGES",
            "RIO DO SUL",
        ],
    },
    {
        key: "MARCIO",
        nome: "MARCIO",
        mencao: "@~Marcio Ribeiro",
        bases: [
            // São Paulo
            "SAO PAULO",
            "S.J.DOS CAMPOS",
            "S J DOS CAMPOS",
            "SAO JOSE DOS CAMPOS",
            "REGISTRO",
            "EFF CARGO CAMPINAS",
            "RIBEIRAO PRETO",
            "FRANCA",
            "MARILIA",
            "REDESPACHO",
            // Campinas
            "CAMPINAS",
            "RISSO CAMPINAS",
            "BIRIGUI",
            "SAO JOSE DO RIO PRETO",
            "S.J. DO RIO PRETO",
            "PRESIDENTE PRUDENTE",
            "FERNANDOPOLIS",
        ],
    },
    {
        key: "QUEIROZ",
        nome: "QUEIROZ",
        mencao: "@~Queiroz",
        bases: [
            // Guarapuava
            "GUARAPUAVA",
            "IRATI",
            "UNIAO VITORIA",
            "UNIAO DA VITORIA",
            "PRUDENTOPOLIS",
            "PALMAS",
            "MANGUEIRINHA",
            "CANTA GALO",
            "CANTAGALO",
            // Cascavel
            "CASCAVEL",
            "FOZ DO IGUACU",
            "TOLEDO",
            "MEDIANEIRA",
            "MAL C RONDON",
            "MARECHAL CANDIDO RONDON",
            "IBEMA",
            "PALOTINA",
            "SANTA HELENA",
            "ASSIS CHATEAUBRIAND",
            "TERRA ROXA",
            "GUAIRA",
            // Francisco Beltrão
            "PATO BRANCO",
            "FRANCISCO BELTRAO",
            "DOIS VIZINHOS",
            "REALEZA",
        ],
    },
];

/**
 * Normaliza e remove prefixos/sufixos operacionais (ex.: "EPC-ENC-CURITIBA-PR-ENC" -> "CURITIBA").
 */
export function limparNomeBase(texto: string): string {
    let limpo = normalizeString(texto);
    if (!limpo) return "";

    limpo = limpo
        .replace(/^EPC[-\s]*ENC[-\s]*/i, "")
        .replace(/^EPC[-\s]*/i, "")
        .replace(/[-\s]+(PR|SC|SP)[-\s]*ENC(?:\s*-\s*\d+)?$/i, "")
        .replace(/[-\s]+ENC(?:\s*-\s*\d+)?$/i, "")
        .replace(/[-\s]+(PR|SC|SP)(?:\s*-\s*\d+)?$/i, "")
        .replace(/[^\w\s.]/g, " ")
        .replace(/\s+/g, " ")
        .trim();

    return limpo;
}

const ALIASES_ORDENADOS: Array<{
    alias: string;
    aliasCompacto: string;
    gerente: GerenteConfig;
}> = GERENTES_CONFIG.flatMap((gerente) =>
    gerente.bases.map((base) => {
        const alias = limparNomeBase(base);
        return {
            alias,
            aliasCompacto: alias.replace(/[.\s]/g, ""),
            gerente,
        };
    })
).sort((a, b) => b.alias.length - a.alias.length);

/**
 * Identifica o gerente responsável pela base de destino informada.
 */
export function identificarGerentePorBase(baseDestino: string | null | undefined): {
    key: string;
    nome: string;
    mencao: string | null;
} {
    const baseLimpa = limparNomeBase(baseDestino ?? "");
    if (!baseLimpa) {
        return { key: "OUTROS", nome: "OUTROS", mencao: null };
    }

    const baseCompacta = baseLimpa.replace(/[.\s]/g, "");

    // 1. Match exato
    for (const item of ALIASES_ORDENADOS) {
        if (baseLimpa === item.alias || baseCompacta === item.aliasCompacto) {
            return {
                key: item.gerente.key,
                nome: item.gerente.nome,
                mencao: item.gerente.mencao,
            };
        }
    }

    // 2. Match por substring (ordenado do maior alias para o menor)
    for (const item of ALIASES_ORDENADOS) {
        if (
            baseLimpa.includes(item.alias) ||
            item.alias.includes(baseLimpa) ||
            baseCompacta.includes(item.aliasCompacto)
        ) {
            return {
                key: item.gerente.key,
                nome: item.gerente.nome,
                mencao: item.gerente.mencao,
            };
        }
    }

    return { key: "OUTROS", nome: "OUTROS", mencao: null };
}

