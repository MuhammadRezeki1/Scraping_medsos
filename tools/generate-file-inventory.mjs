/* eslint-disable no-console */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, extname } from "node:path";

const outputPath = "docs/FILE_INVENTORY.md";
const raw = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
  encoding: "utf8",
});
const files = raw
  .split("\0")
  .filter(Boolean)
  .filter((file) => file !== outputPath)
  .sort((a, b) => a.localeCompare(b));
files.push(outputPath);

function title(file) {
  if (extname(file).toLowerCase() !== ".md") return "";
  try {
    return (
      readFileSync(file, "utf8")
        .match(/^#\s+(.+)$/m)?.[1]
        ?.trim() ?? ""
    );
  } catch {
    return "";
  }
}

function purpose(file) {
  const name = basename(file);
  const lower = file.toLowerCase();
  const stem = name.replace(/\.[^.]+$/, "").replace(/[-_]/g, " ");
  if (file === ".env")
    return "Konfigurasi runtime lokal/produksi yang terlacak; akses harus dibatasi dan secret wajib dirotasi saat deployment.";
  if (/\.env\.example/.test(lower))
    return `Template variabel environment untuk ${file.includes("/") ? file.split("/").slice(0, -1).join("/") : "root project"}.`;
  if (name === "package.json")
    return `Manifest dependency dan script untuk workspace ${file.includes("/") ? file.split("/").slice(0, -1).join("/") : "root"}.`;
  if (/pnpm-lock\.yaml$/.test(lower))
    return "Lockfile dependency pnpm agar instalasi reproducible.";
  if (/pnpm-workspace\.yaml$/.test(lower))
    return "Daftar package yang menjadi anggota monorepo pnpm.";
  if (/turbo\.json$/.test(lower))
    return "Konfigurasi pipeline build, test, lint, dan typecheck Turborepo.";
  if (/dockerfile$/.test(lower))
    return `Definisi image container untuk ${file.split("/").slice(0, -1).join("/")}.`;
  if (/compose.*\.ya?ml$|docker-compose.*\.ya?ml$/.test(lower))
    return `Definisi service, network, healthcheck, dan volume Docker untuk ${file.split("/").slice(0, -1).join("/") || "root"}.`;
  if (/schema\.prisma$/.test(lower))
    return "Schema canonical Prisma untuk model, relasi, index, dan datasource PostgreSQL.";
  if (/prisma\/migrations\/.+\.sql$/.test(lower))
    return "Migration database berurutan; membentuk atau mengubah schema produksi.";
  if (/dataset-snapshot\.seed\.json$/.test(lower))
    return "Snapshot Dataset Center nyata untuk bootstrap seed database.";
  if (/seed\.(cjs|js|ts)$/.test(lower))
    return "Program seed idempotent untuk membuat data awal aplikasi dan memuat snapshot dataset.";
  if (/\.spec\.|\.test\.|(^|\/)test_/.test(lower)) return `Test otomatis untuk ${stem}.`;
  if (/\.controller\.ts$/.test(lower))
    return `Controller HTTP untuk endpoint modul ${stem.replace(" controller", "")}.`;
  if (/\.service\.ts$/.test(lower))
    return `Logika aplikasi/domain untuk ${stem.replace(" service", "")}.`;
  if (/\.repository\.ts$/.test(lower))
    return `Akses dan query persistence untuk ${stem.replace(" repository", "")}.`;
  if (/\.module\.ts$/.test(lower))
    return `Wiring dependency NestJS untuk modul ${stem.replace(" module", "")}.`;
  if (/\/dto\/.+\.ts$/.test(lower)) return `Kontrak input dan validasi request untuk ${stem}.`;
  if (/\/types?\/.+\.ts$|\.types\.ts$/.test(lower))
    return `Tipe data TypeScript untuk ${stem.replace(" types", "")}.`;
  if (/\/app\/.+\/page\.tsx$|\/app\/page\.tsx$/.test(lower))
    return `Entry halaman Next.js untuk route ${file.replace(/^apps\/web\/src\/app/, "").replace(/\/page\.tsx$/, "") || "/"}.`;
  if (/\/app\/.+\/layout\.tsx$|\/app\/layout\.tsx$/.test(lower))
    return `Layout Next.js untuk segmen route ${file.replace(/^apps\/web\/src\/app/, "").replace(/\/layout\.tsx$/, "") || "/"}.`;
  if (/\.tsx$/.test(lower)) return `Komponen React untuk ${stem}.`;
  if (/\.ts$/.test(lower)) return `Modul TypeScript untuk ${stem}.`;
  if (/\.py$/.test(lower)) return `Modul Python engine untuk ${stem}.`;
  if (/\.sql$/.test(lower)) return `SQL untuk ${stem}.`;
  if (/\.ya?ml$/.test(lower)) return `Konfigurasi YAML untuk ${stem}.`;
  if (/\.json$/.test(lower)) return `Konfigurasi atau data terstruktur untuk ${stem}.`;
  if (/\.mjs$|\.cjs$|\.js$/.test(lower)) return `Script/modul Node.js untuk ${stem}.`;
  if (/\.ps1$|\.cmd$|\.bat$|\.sh$/.test(lower)) return `Script operasional untuk ${stem}.`;
  if (/\.md$/.test(lower)) return `Dokumentasi: ${title(file) || stem}.`;
  if (/\.pdf$/.test(lower)) return `Artefak laporan PDF final untuk ${stem}.`;
  if (/\.png$|\.jpg$|\.jpeg$|\.ico$|\.svg$/.test(lower)) return `Aset visual untuk ${stem}.`;
  if (/\.gitignore$/.test(lower))
    return "Aturan file generated/rahasia yang tidak boleh dilacak Git pada scope direktori ini.";
  if (/\.gitmodules$/.test(lower))
    return "Daftar repository engine eksternal yang dipin sebagai Git submodule.";
  return `Berkas repository untuk ${stem || name}.`;
}

const grouped = new Map();
for (const file of files) {
  const group = file.includes("/") ? file.split("/")[0] : "root";
  const rows = grouped.get(group) ?? [];
  rows.push(file);
  grouped.set(group, rows);
}

const lines = [
  "# Inventaris File O.M.E.G.A",
  "",
  `Inventaris ini mencatat ${files.length} file repository-owned. Dependency, build output, cache, log, dan isi .git tidak disertakan. Generated by \`node tools/generate-file-inventory.mjs\`.`,
  "",
];
for (const [group, rows] of grouped) {
  lines.push(`## ${group}`, "", "| File | Fungsi |", "| --- | --- |");
  for (const file of rows)
    lines.push(`| \`${file.replace(/\|/g, "\\|")}\` | ${purpose(file).replace(/\|/g, "\\|")} |`);
  lines.push("");
}
while (lines.at(-1) === "") lines.pop();
writeFileSync(outputPath, `${lines.join("\n")}\n`, "utf8");
console.log(`File inventory generated: ${outputPath} (${files.length} files)`);
