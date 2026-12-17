#!/usr/bin/env node
// SessionStart: graphify yoksa kurar, kod grafiğini (graphify-out/) günceller ve git kancalarını takar.
// Windows, macOS, Linux ve Claude Code bulut oturumlarında aynı çalışır. Hata oturumu asla durdurmaz.
import { spawnSync } from 'node:child_process';

const SURUM = 'graphifyy[sql]==0.9.130'; // Resmi paket: Graphify-Labs/graphify (PyPI'de çift y ile "graphifyy")
const kok = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const win = process.platform === 'win32';

function calistir(komut, argumanlar, sure = 240_000) {
  const r = spawnSync(komut, argumanlar, { cwd: kok, encoding: 'utf8', timeout: sure, shell: win });
  return { ok: r.status === 0, cikti: `${r.stdout || ''}${r.stderr || ''}` };
}

const var_mi = () => calistir('graphify', ['--version'], 20_000).ok;

if (!var_mi()) {
  const denemeler = [
    ['uv', ['tool', 'install', SURUM]],
    ['pipx', ['install', SURUM]],
    [win ? 'py' : 'python3', ['-m', 'pip', 'install', '--user', SURUM]],
    ['python', ['-m', 'pip', 'install', '--user', SURUM]],
  ];
  for (const [k, a] of denemeler) {
    if (calistir(k, a).ok && var_mi()) break;
  }
}

if (!var_mi()) {
  console.log('graphify kurulamadı (uv/pipx/pip yok ya da ağ kapalı). Elle: uv tool install "' + SURUM + '". Bu oturumda grafik yerine normal arama kullan.');
  process.exit(0);
}

const guncelle = calistir('graphify', ['update', '.']);
const ozet = guncelle.cikti.match(/Rebuilt: ([^\n]+)/);
if (!calistir('graphify', ['hook', 'status'], 20_000).cikti.includes('post-merge: installed')) {
  calistir('graphify', ['hook', 'install'], 60_000);
}
console.log(guncelle.ok
  ? `graphify: kod grafiği güncel${ozet ? ` (${ozet[1]})` : ''}. Kod sorularında önce graphify komutlarını kullan.`
  : 'graphify update başarısız; grafik eski olabilir. `graphify update .` ile yeniden dene.');
