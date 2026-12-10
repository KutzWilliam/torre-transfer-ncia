/**
 * sync-cron.mjs
 *
 * Script de cron que chama o endpoint /api/sync a cada 60 segundos para manter
 * a coleta contínua de telemetria (Sascar + Trucks Control) mesmo sem abas abertas.
 * Gerenciado pelo PM2 via ecosystem.config.cjs.
 *
 * Uso direto: node scripts/sync-cron.mjs
 */

import { setInterval } from "timers/promises";

const APP_URL = process.env.APP_URL ?? "http://localhost:3001";
const INTERVALO_MS = 60_000; // 60 segundos

async function executarSync() {
  const agora = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
  try {
    const response = await fetch(`${APP_URL}/api/sync`, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(45_000),
    });

    if (!response.ok) {
      const texto = await response.text();
      console.error(`[${agora}] ❌ Erro HTTP ${response.status}: ${texto.slice(0, 300)}`);
      return;
    }

    const dados = await response.json();
    if (!dados.success) {
      console.log(`[${agora}] ⏳ ${dados.message ?? "Sync ignorado"}`);
      return;
    }

    const tcNovas = dados.trucksControl?.telemetriasInseridas ?? 0;
    const sascarNovas = dados.telemetriasNovas ?? 0;
    const viagensAtualizadas = dados.viagensAtualizadas ?? 0;

    if (sascarNovas > 0 || tcNovas > 0 || viagensAtualizadas > 0) {
      console.log(
        `[${agora}] ✅ Sync OK | Sascar: +${sascarNovas} pos | TrucksControl: +${tcNovas} pos | Viagens atualizadas: ${viagensAtualizadas}`,
      );
    } else {
      process.stdout.write(".");
    }
  } catch (erro) {
    const msg = erro instanceof Error ? erro.message : String(erro);
    console.error(`[${agora}] ❌ Falha ao chamar /api/sync: ${msg}`);
  }
}

console.log(`\n🚀 Telemetry Sync Cron iniciado — Intervalo: ${INTERVALO_MS / 1000}s`);
console.log(`   Endpoint: ${APP_URL}/api/sync`);
console.log(`   Pressione Ctrl+C para parar.\n`);

await executarSync();

for await (const _ of setInterval(INTERVALO_MS)) {
  await executarSync();
}
