import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { db } from "@/server/db";

const DEFAULT_TRUCKSCONTROL_URL = "https://webservice.newrastreamentoonline.com.br";
const STATE_FILE_PATH = path.join(process.cwd(), ".truckscontrol-state.json");
const VEICULO_MIN_INTERVAL_MS = 315_000; // 5 min + 15s margem de segurança
const MENSAGEM_MIN_INTERVAL_MS = 35_000; // 30s + 5s margem de segurança
const REQUEST_TIMEOUT_MS = 25_000;
const TZ_OFFSET_MS = 3 * 3600 * 1000;

interface TrucksControlState {
  lastMid: string;
  lastVeiculoSyncAt: number;
  lastMensagemSyncAt: number;
  knownVehicleCount: number;
  veiIdToDbId: Record<string, string>;
  placasAtivas: string[];
}

interface ParsedVeiculoTC {
  veiID: string;
  placa: string;
  ident: string | null;
  mot: string | null;
}

interface ParsedMensagemTC {
  mId: bigint;
  veiculoId: string;
  latitude: number;
  longitude: number;
  velocidade: number;
  ignicao: boolean;
  dataHoraUtc: Date;
  dataHoraLocal: Date;
}

export interface TrucksControlSyncResult {
  configured: boolean;
  skippedByMutex?: boolean;
  veiculosSyncExecutado: boolean;
  mensagensSyncExecutado: boolean;
  veiculosTotal: number;
  veiculosMigrados: string[];
  veiculosCriados: string[];
  mensagensRecebidas: number;
  telemetriasInseridas: number;
  lastMid: string;
  erros: string[];
}

let isSyncingTc = false;

function getCredentials(): { url: string; login: string; senha: string } | null {
  const login = process.env.TRUCKSCONTROL_LOGIN?.trim();
  const senha = process.env.TRUCKSCONTROL_SENHA?.trim();
  if (!login || !senha) return null;

  const url = process.env.TRUCKSCONTROL_URL?.trim() || DEFAULT_TRUCKSCONTROL_URL;
  return { url, login, senha };
}

/**
 * Indica se as credenciais da API Trucks Control estão configuradas no ambiente.
 */
export function isTrucksControlConfigured(): boolean {
  return getCredentials() !== null;
}

function defaultState(): TrucksControlState {
  return {
    lastMid: "1",
    lastVeiculoSyncAt: 0,
    lastMensagemSyncAt: 0,
    knownVehicleCount: 0,
    veiIdToDbId: {},
    placasAtivas: [],
  };
}

function loadState(): TrucksControlState {
  try {
    if (!fs.existsSync(STATE_FILE_PATH)) return defaultState();
    const raw = fs.readFileSync(STATE_FILE_PATH, "utf8");
    const parsed = JSON.parse(raw) as Partial<TrucksControlState>;
    return {
      lastMid: typeof parsed.lastMid === "string" && /^\d+$/.test(parsed.lastMid) ? parsed.lastMid : "1",
      lastVeiculoSyncAt: typeof parsed.lastVeiculoSyncAt === "number" ? parsed.lastVeiculoSyncAt : 0,
      lastMensagemSyncAt: typeof parsed.lastMensagemSyncAt === "number" ? parsed.lastMensagemSyncAt : 0,
      knownVehicleCount: typeof parsed.knownVehicleCount === "number" ? parsed.knownVehicleCount : 0,
      veiIdToDbId:
        parsed.veiIdToDbId && typeof parsed.veiIdToDbId === "object" ? parsed.veiIdToDbId : {},
      placasAtivas: Array.isArray(parsed.placasAtivas) ? parsed.placasAtivas : [],
    };
  } catch (err) {
    console.warn("[TrucksControl] Falha ao ler arquivo de estado, iniciando estado limpo:", err);
    return defaultState();
  }
}

function saveState(state: TrucksControlState): void {
  const tmpPath = `${STATE_FILE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), "utf8");
  fs.renameSync(tmpPath, STATE_FILE_PATH);
}

/**
 * Descomprime respostas ZIP (padrão Trucks Control), GZIP ou texto plano UTF-8.
 */
function decompressBuffer(buf: Buffer): string {
  if (buf.length >= 2 && buf[0] === 0x50 && buf[1] === 0x4b) {
    let eocdOffset = -1;
    const minOffset = Math.max(0, buf.length - 65557);
    for (let i = buf.length - 22; i >= minOffset; i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset === -1) {
      throw new Error("Resposta ZIP inválida: EOCD não encontrado");
    }

    const cdOffset = buf.readUInt32LE(eocdOffset + 16);
    const totalEntries = buf.readUInt16LE(eocdOffset + 10);
    let offset = cdOffset;
    const chunks: string[] = [];

    for (let i = 0; i < totalEntries; i++) {
      if (buf.readUInt32LE(offset) !== 0x02014b50) {
        throw new Error("Resposta ZIP inválida: cabeçalho Central Directory inválido");
      }
      const method = buf.readUInt16LE(offset + 10);
      const compSize = buf.readUInt32LE(offset + 20);
      const nameLen = buf.readUInt16LE(offset + 28);
      const extraLen = buf.readUInt16LE(offset + 30);
      const commentLen = buf.readUInt16LE(offset + 32);
      const localHeaderOffset = buf.readUInt32LE(offset + 42);
      offset += 46 + nameLen + extraLen + commentLen;

      const lNameLen = buf.readUInt16LE(localHeaderOffset + 26);
      const lExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
      const compData = buf.subarray(dataStart, dataStart + compSize);

      if (method === 0) {
        chunks.push(compData.toString("utf8"));
      } else if (method === 8) {
        chunks.push(zlib.inflateRawSync(compData).toString("utf8"));
      } else {
        throw new Error(`Método ZIP não suportado: ${method}`);
      }
    }

    return chunks.join("\n");
  }

  if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    return zlib.gunzipSync(buf).toString("utf8");
  }

  return buf.toString("utf8");
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function extractTag(block: string, tag: string): string | null {
  const match = block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  if (!match || match[1] === undefined) return null;
  return match[1].trim();
}

function parseErrorRequest(xml: string): { codigo: string; erro: string } | null {
  if (!xml.includes("<ErrorRequest>")) return null;
  const codigo = extractTag(xml, "codigo") ?? "DESCONHECIDO";
  const erro = decodeXmlEntities(extractTag(xml, "erro") ?? "Erro desconhecido");
  return { codigo, erro };
}

async function postTrucksControlXml(url: string, xml: string): Promise<string> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "text/xml; charset=utf-8" },
    body: xml,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  const buf = Buffer.from(await response.arrayBuffer());
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ao consultar Trucks Control: ${buf.toString("utf8").slice(0, 300)}`);
  }

  return decompressBuffer(buf);
}

function normalizePlaca(raw: string | null): string {
  if (!raw) return "";
  return raw.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().substring(0, 7);
}

function parseTrucksControlVeiculos(xml: string): ParsedVeiculoTC[] {
  const result: ParsedVeiculoTC[] = [];
  for (const match of xml.matchAll(/<Veiculo>([\s\S]*?)<\/Veiculo>/g)) {
    const block = match[1];
    if (!block) continue;
    const veiID = extractTag(block, "veiID");
    const placa = normalizePlaca(extractTag(block, "placa"));
    if (!veiID || placa.length < 7) continue;

    const identRaw = extractTag(block, "ident");
    const motRaw = extractTag(block, "mot");
    result.push({
      veiID,
      placa,
      ident: identRaw ? decodeXmlEntities(identRaw) : null,
      mot: motRaw ? decodeXmlEntities(motRaw) : null,
    });
  }
  return result;
}

function parsePtBrCoord(raw: string | null): number | null {
  if (!raw) return null;
  const val = Number.parseFloat(raw.replace(",", "."));
  return Number.isFinite(val) ? val : null;
}

function parseTrucksControlDate(raw: string | null): Date | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const hasOffset = /(?:Z|[+-]\d{2}:\d{2})$/i.test(trimmed);
  const iso = hasOffset ? trimmed : `${trimmed}-03:00`;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

async function syncVeiculos(
  creds: { url: string; login: string; senha: string },
  state: TrucksControlState,
): Promise<{
  veiculosMigrados: string[];
  veiculosCriados: string[];
  erros: string[];
}> {
  const veiculosMigrados: string[] = [];
  const veiculosCriados: string[] = [];
  const erros: string[] = [];

  state.lastVeiculoSyncAt = Date.now();
  saveState(state);

  const xmlRequest = `<RequestVeiculo><login>${creds.login}</login><senha>${creds.senha}</senha></RequestVeiculo>`;
  const xmlResponse = await postTrucksControlXml(creds.url, xmlRequest);
  const apiErr = parseErrorRequest(xmlResponse);
  if (apiErr) {
    erros.push(`RequestVeiculo erro ${apiErr.codigo}: ${apiErr.erro}`);
    return { veiculosMigrados, veiculosCriados, erros };
  }

  const veiculos = parseTrucksControlVeiculos(xmlResponse);
  const placasAtivas: string[] = [];
  const nextMap: Record<string, string> = { ...state.veiIdToDbId };

  for (const v of veiculos) {
    placasAtivas.push(v.placa);
    const idNovo = `tc_${v.veiID}`;
    const descricao = v.ident ? `${v.ident} (Trucks Control)` : "Importado Trucks Control";

    const porId = await db.veiculo.findUnique({ where: { id: idNovo } });
    const porPlaca = await db.veiculo.findUnique({ where: { placa: v.placa } });

    if (porPlaca && porPlaca.id.startsWith("temp_")) {
      const idVelho = porPlaca.id;
      console.log(`[TrucksControl] Migrando veículo temporário: placa=${v.placa} (${idVelho} → ${idNovo})`);
      await db.$transaction(
        async (tx) => {
          await tx.$executeRawUnsafe(
            `UPDATE "Veiculo" SET "placa" = $1 WHERE "id" = $2`,
            `_MIG_${idVelho}`,
            idVelho,
          );
          await tx.$executeRawUnsafe(
            `INSERT INTO "Veiculo" ("id", "placa", "descricao", "createdAt", "updatedAt")
             VALUES ($1, $2, $3, NOW(), NOW())
             ON CONFLICT ("id") DO UPDATE SET "placa" = EXCLUDED."placa", "descricao" = EXCLUDED."descricao", "updatedAt" = NOW()`,
            idNovo,
            v.placa,
            descricao,
          );
          await tx.$executeRawUnsafe(
            `UPDATE "Viagem" SET "veiculoId" = $1 WHERE "veiculoId" = $2`,
            idNovo,
            idVelho,
          );
          await tx.$executeRawUnsafe(
            `UPDATE "Telemetria" SET "veiculoId" = $1 WHERE "veiculoId" = $2`,
            idNovo,
            idVelho,
          );
          await tx.$executeRawUnsafe(`DELETE FROM "Veiculo" WHERE "id" = $1`, idVelho);
        },
        { timeout: 30_000, maxWait: 10_000 },
      );
      nextMap[v.veiID] = idNovo;
      veiculosMigrados.push(`${v.placa}(${idVelho}→${idNovo})`);
    } else if (!porPlaca && !porId) {
      await db.veiculo.create({
        data: { id: idNovo, placa: v.placa, descricao },
      });
      nextMap[v.veiID] = idNovo;
      veiculosCriados.push(`${v.placa}(${idNovo})`);
    } else if (porId && !porPlaca) {
      await db.veiculo.update({
        where: { id: idNovo },
        data: { placa: v.placa, descricao },
      });
      nextMap[v.veiID] = idNovo;
    } else if (porPlaca) {
      // Mantém ID definitivo já existente (ex: Sascar ou tc_ já vinculado)
      nextMap[v.veiID] = porPlaca.id;
    }
  }

  state.knownVehicleCount = veiculos.length;
  state.veiIdToDbId = nextMap;
  state.placasAtivas = Array.from(new Set(placasAtivas));
  saveState(state);

  return { veiculosMigrados, veiculosCriados, erros };
}

async function syncMensagens(
  creds: { url: string; login: string; senha: string },
  state: TrucksControlState,
): Promise<{
  mensagensRecebidas: number;
  telemetriasInseridas: number;
  erros: string[];
}> {
  const erros: string[] = [];
  state.lastMensagemSyncAt = Date.now();
  saveState(state);

  const currentCursor = state.lastMid || "1";
  const xmlRequest = `<RequestMensagemCB><login>${creds.login}</login><senha>${creds.senha}</senha><mId>${currentCursor}</mId></RequestMensagemCB>`;
  const xmlResponse = await postTrucksControlXml(creds.url, xmlRequest);
  const apiErr = parseErrorRequest(xmlResponse);
  if (apiErr) {
    erros.push(`RequestMensagemCB erro ${apiErr.codigo}: ${apiErr.erro}`);
    return { mensagensRecebidas: 0, telemetriasInseridas: 0, erros };
  }

  let maxMid = BigInt(currentCursor);
  const rawItems: Array<{
    mId: bigint;
    veiculoId: string;
    latitude: number;
    longitude: number;
    velocidade: number;
    evt4Raw: string | null;
    dataHoraUtc: Date;
    dataHoraLocal: Date;
  }> = [];

  let totalMsgs = 0;
  for (const match of xmlResponse.matchAll(/<MensagemCB>([\s\S]*?)<\/MensagemCB>/g)) {
    totalMsgs++;
    const block = match[1];
    if (!block) continue;

    const mIdRaw = extractTag(block, "mId");
    if (mIdRaw && /^\d+$/.test(mIdRaw)) {
      const mIdBig = BigInt(mIdRaw);
      if (mIdBig > maxMid) maxMid = mIdBig;
    }

    const veiID = extractTag(block, "veiID");
    if (!veiID) continue;

    const lat = parsePtBrCoord(extractTag(block, "lat"));
    const lon = parsePtBrCoord(extractTag(block, "lon"));
    if (lat === null || lon === null || (lat === 0 && lon === 0)) continue;

    const dataHoraUtc = parseTrucksControlDate(extractTag(block, "dt"));
    if (!dataHoraUtc) continue;

    const velRaw = extractTag(block, "vel");
    const velNum = velRaw ? Number.parseInt(velRaw, 10) : Number.NaN;
    const velocidade = Number.isFinite(velNum) && velNum >= 0 ? velNum : 0;

    const mIdBig = mIdRaw && /^\d+$/.test(mIdRaw) ? BigInt(mIdRaw) : 0n;
    const veiculoId = state.veiIdToDbId[veiID] ?? `tc_${veiID}`;

    rawItems.push({
      mId: mIdBig,
      veiculoId,
      latitude: lat,
      longitude: lon,
      velocidade,
      evt4Raw: extractTag(block, "evt4"),
      dataHoraUtc,
      dataHoraLocal: new Date(dataHoraUtc.getTime() - TZ_OFFSET_MS),
    });
  }

  // Ordenar cronologicamente antes de resolver ignição fallback (-1) e aplicar amostragem
  rawItems.sort((a, b) => a.dataHoraUtc.getTime() - b.dataHoraUtc.getTime());

  const lastIgnitionByVei = new Map<string, boolean>();
  const parsedMsgs: ParsedMensagemTC[] = rawItems.map((item) => {
    let ignicao: boolean;
    if (item.evt4Raw === "1") {
      ignicao = true;
    } else if (item.evt4Raw === "-1") {
      ignicao = lastIgnitionByVei.get(item.veiculoId) ?? item.velocidade > 0;
    } else {
      ignicao = item.velocidade > 0;
    }
    lastIgnitionByVei.set(item.veiculoId, ignicao);

    return {
      mId: item.mId,
      veiculoId: item.veiculoId,
      latitude: item.latitude,
      longitude: item.longitude,
      velocidade: item.velocidade,
      ignicao,
      dataHoraUtc: item.dataHoraUtc,
      dataHoraLocal: item.dataHoraLocal,
    };
  });

  let telemetriasInseridas = 0;
  if (parsedMsgs.length > 0) {
    const uniqueIds = Array.from(new Set(parsedMsgs.map((m) => m.veiculoId)));
    const existentes = await db.veiculo.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true },
    });
    const validIds = new Set(existentes.map((v) => v.id));

    const ultimasPosicoes = new Map<string, { ignicao: boolean; timestamp: number }>();
    const dadosOtimizados = parsedMsgs
      .filter((m) => {
        if (!validIds.has(m.veiculoId)) return false;
        const anterior = ultimasPosicoes.get(m.veiculoId);
        const tempoAtual = m.dataHoraUtc.getTime();

        if (!anterior || anterior.ignicao !== m.ignicao || tempoAtual - anterior.timestamp >= 60_000) {
          ultimasPosicoes.set(m.veiculoId, { ignicao: m.ignicao, timestamp: tempoAtual });
          return true;
        }
        return false;
      })
      .map((m) => ({
        veiculoId: m.veiculoId,
        latitude: m.latitude,
        longitude: m.longitude,
        ignicao: m.ignicao,
        velocidade: m.velocidade,
        dataHoraUtc: m.dataHoraUtc,
        dataHoraLocal: m.dataHoraLocal,
      }));

    if (dadosOtimizados.length > 0) {
      const inserted = await db.telemetria.createMany({
        data: dadosOtimizados,
        skipDuplicates: true,
      });
      telemetriasInseridas = inserted.count;
    }
  }

  if (maxMid > BigInt(currentCursor)) {
    state.lastMid = maxMid.toString();
    saveState(state);
  }

  return { mensagensRecebidas: totalMsgs, telemetriasInseridas, erros };
}

/**
 * Sincroniza veículos e posições GPS da API Trucks Control respeitando os rate limits
 * (5 min para RequestVeiculo e 30s para RequestMensagemCB) e persistindo o cursor mId.
 */
export async function syncTrucksControl(): Promise<TrucksControlSyncResult> {
  const creds = getCredentials();
  if (!creds) {
    return {
      configured: false,
      veiculosSyncExecutado: false,
      mensagensSyncExecutado: false,
      veiculosTotal: 0,
      veiculosMigrados: [],
      veiculosCriados: [],
      mensagensRecebidas: 0,
      telemetriasInseridas: 0,
      lastMid: "1",
      erros: [],
    };
  }

  if (isSyncingTc) {
    const state = loadState();
    return {
      configured: true,
      skippedByMutex: true,
      veiculosSyncExecutado: false,
      mensagensSyncExecutado: false,
      veiculosTotal: state.knownVehicleCount,
      veiculosMigrados: [],
      veiculosCriados: [],
      mensagensRecebidas: 0,
      telemetriasInseridas: 0,
      lastMid: state.lastMid,
      erros: [],
    };
  }

  isSyncingTc = true;
  const state = loadState();
  const erros: string[] = [];
  let veiculosSyncExecutado = false;
  let mensagensSyncExecutado = false;
  let veiculosMigrados: string[] = [];
  let veiculosCriados: string[] = [];
  let mensagensRecebidas = 0;
  let telemetriasInseridas = 0;

  try {
    const now = Date.now();
    if (now - state.lastVeiculoSyncAt >= VEICULO_MIN_INTERVAL_MS) {
      veiculosSyncExecutado = true;
      const resVei = await syncVeiculos(creds, state);
      veiculosMigrados = resVei.veiculosMigrados;
      veiculosCriados = resVei.veiculosCriados;
      erros.push(...resVei.erros);
    }

    // Regra da documentação: nunca consultar mensagens se não houver veículos vinculados na conta
    if (state.knownVehicleCount > 0 && Date.now() - state.lastMensagemSyncAt >= MENSAGEM_MIN_INTERVAL_MS) {
      mensagensSyncExecutado = true;
      const resMsg = await syncMensagens(creds, state);
      mensagensRecebidas = resMsg.mensagensRecebidas;
      telemetriasInseridas = resMsg.telemetriasInseridas;
      erros.push(...resMsg.erros);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[TrucksControl] Erro na sincronização:", msg);
    erros.push(msg);
  } finally {
    isSyncingTc = false;
  }

  return {
    configured: true,
    veiculosSyncExecutado,
    mensagensSyncExecutado,
    veiculosTotal: state.knownVehicleCount,
    veiculosMigrados,
    veiculosCriados,
    mensagensRecebidas,
    telemetriasInseridas,
    lastMid: state.lastMid,
    erros,
  };
}
