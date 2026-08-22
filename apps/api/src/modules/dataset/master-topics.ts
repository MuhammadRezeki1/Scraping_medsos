export interface MasterTopicDefinition {
  category: string;
  name: string;
}

const groupedTopics: Record<string, string[]> = {
  Politik: [
    "Politik",
    "Prabowo",
    "Gibran",
    "Presiden",
    "Kabinet",
    "Istana",
    "DPR",
    "MPR",
    "Pemilu",
    "Pilkada",
    "Partai",
    "Menteri",
    "Bahlil",
    "Reshuffle",
    "Kebijakan Presiden",
    "MBG",
    "Sekolah Rakyat",
    "Koperasi Merah Putih",
    "Danantara",
    "Hilirisasi",
    "Swasembada",
    "Efisiensi",
    "Deregulasi",
    "Investasi",
    "IKN",
    "Pangan",
    "Energi",
    "Air",
    "Perumahan",
  ],
  Ekonomi: [
    "Ekonomi",
    "Rupiah",
    "Inflasi",
    "PHK",
    "Pajak",
    "APBN",
    "UMKM",
    "Impor",
    "Ekspor",
    "Beras",
    "Gula",
    "Sawit",
    "Tebu",
    "BBM",
    "LPG",
    "Swasembada Pangan",
    "Efisiensi Anggaran",
  ],
  Sosial: [
    "Sosial",
    "ASN",
    "Tukin",
    "Honorer",
    "PPPK",
    "CPNS",
    "Guru",
    "Dosen",
    "Kesehatan",
    "BPJS",
    "Kemiskinan",
  ],
  Budaya: [
    "Budaya",
    "Radikalisme",
    "Intoleransi",
    "Hoaks",
    "Disinformasi",
    "Literasi",
    "Generasi Z",
  ],
  Hankam: [
    "Hankam",
    "TNI",
    "Polri",
    "Kemhan",
    "Panglima",
    "Alutsista",
    "Natuna",
    "Laut China Selatan",
    "Siber",
    "BSSN",
    "BIN",
    "Terorisme",
    "Pagar Laut",
    "Papua",
  ],
  Hukum: ["Hukum", "Korupsi", "KPK", "Kejaksaan", "Mahkamah", "Putusan", "Revisi UU"],
  Lingkungan: ["Lingkungan", "Karhutla", "Banjir", "Gempa", "Cuaca", "BMKG", "Sampah"],
  Internasional: [
    "Internasional",
    "ASEAN",
    "BRICS",
    "China",
    "Amerika",
    "Rusia",
    "Timur Tengah",
    "Palestina",
  ],
};

export const MASTER_TOPICS: MasterTopicDefinition[] = Object.entries(groupedTopics).flatMap(
  ([category, topics]) => topics.map((name) => ({ category, name })),
);

export const DAILY_PRIORITY_KEYWORDS = [
  { keyword: "Bahlil", masterTopic: "Bahlil" },
  { keyword: "Prabowo Subianto", masterTopic: "Prabowo" },
  { keyword: "Prabowo", masterTopic: "Prabowo" },
  { keyword: "Presiden Prabowo", masterTopic: "Prabowo" },
  { keyword: "Tukin", masterTopic: "Tukin" },
  { keyword: "ASN", masterTopic: "ASN" },
  { keyword: "TNI", masterTopic: "TNI" },
  { keyword: "Polri", masterTopic: "Polri" },
  { keyword: "Kemhan", masterTopic: "Kemhan" },
  { keyword: "Korupsi", masterTopic: "Korupsi" },
  { keyword: "KPK", masterTopic: "KPK" },
  { keyword: "Pangan", masterTopic: "Pangan" },
  { keyword: "Beras", masterTopic: "Beras" },
  { keyword: "Gula", masterTopic: "Gula" },
  { keyword: "Tebu", masterTopic: "Tebu" },
  { keyword: "Inflasi", masterTopic: "Inflasi" },
  { keyword: "PHK", masterTopic: "PHK" },
  { keyword: "Investasi", masterTopic: "Investasi" },
  { keyword: "Hilirisasi", masterTopic: "Hilirisasi" },
  { keyword: "Papua", masterTopic: "Papua" },
  { keyword: "Makan Bergizi Gratis", masterTopic: "MBG" },
  { keyword: "Efisiensi Anggaran", masterTopic: "Efisiensi Anggaran" },
] as const;

// These active operational keywords receive the first background turns each day.
// Their engine messages still remain below interactive work and Schedule Report.
export const AUTOMATIC_FOCUS_KEYWORDS = ["bahlil", "tni", "prabowo subianto"] as const;

export const DAILY_PRIORITY_TOPICS = new Set(
  DAILY_PRIORITY_KEYWORDS.map((item) => item.masterTopic.toLowerCase()),
);

const specialExpansions: Record<string, string[]> = {
  prabowo: [
    "Prabowo",
    "Presiden Prabowo",
    "Prabowo Subianto",
    "pemerintahan Prabowo",
    "kebijakan Prabowo",
    "agenda Presiden Prabowo",
  ],
  tukin: [
    "tukin",
    "tunjangan kinerja",
    "tukin ASN",
    "tukin kementerian",
    "tukin Kemhan",
    "tukin TNI",
    "tukin Polri",
    "tukin guru",
    "tukin dosen",
    "remunerasi ASN",
    "insentif pegawai",
  ],
  asn: ["ASN", "aparatur sipil negara", "pegawai ASN", "kebijakan ASN", "kesejahteraan ASN"],
  tni: ["TNI", "Tentara Nasional Indonesia", "Panglima TNI", "prajurit TNI", "kebijakan TNI"],
  polri: ["Polri", "Kepolisian RI", "Kapolri", "anggota Polri", "kebijakan Polri"],
  kemhan: [
    "Kemhan",
    "Kementerian Pertahanan",
    "Menteri Pertahanan",
    "kebijakan pertahanan",
    "anggaran pertahanan",
  ],
  korupsi: ["Korupsi", "kasus korupsi", "tersangka korupsi", "tipikor", "pemberantasan korupsi"],
  kpk: [
    "KPK",
    "Komisi Pemberantasan Korupsi",
    "penyidikan KPK",
    "operasi tangkap tangan",
    "OTT KPK",
  ],
  pangan: ["Pangan", "ketahanan pangan", "harga pangan", "stok pangan", "produksi pangan"],
  beras: ["Beras", "harga beras", "stok beras", "impor beras", "produksi beras"],
  gula: ["Gula", "harga gula", "impor gula", "produksi gula", "swasembada gula"],
  tebu: ["Tebu", "petani tebu", "produksi tebu", "pabrik gula", "swasembada gula"],
  inflasi: [
    "Inflasi",
    "inflasi Indonesia",
    "pengendalian inflasi",
    "harga kebutuhan pokok",
    "daya beli",
  ],
  phk: ["PHK", "pemutusan hubungan kerja", "korban PHK", "gelombang PHK", "tenaga kerja"],
  investasi: [
    "Investasi",
    "investasi Indonesia",
    "realisasi investasi",
    "investor asing",
    "iklim investasi",
  ],
  hilirisasi: [
    "Hilirisasi",
    "hilirisasi industri",
    "hilirisasi mineral",
    "hilirisasi nikel",
    "nilai tambah industri",
  ],
  papua: ["Papua", "Papua Tengah", "Papua Pegunungan", "keamanan Papua", "pembangunan Papua"],
  siber: [
    "Siber",
    "keamanan siber",
    "serangan siber",
    "peretas",
    "hacker",
    "Bjorka",
    "kebocoran data",
    "data bocor",
    "peretasan data",
  ],
  mbg: [
    "MBG",
    "Makan Bergizi Gratis",
    "Program MBG",
    "program gizi sekolah",
    "dapur MBG",
    "Badan Gizi Nasional",
    "BGN",
    "Satuan Pelayanan Pemenuhan Gizi",
    "SPPG",
  ],
  "efisiensi anggaran": [
    "Efisiensi Anggaran",
    "penghematan anggaran",
    "pemangkasan anggaran",
    "efisiensi APBN",
    "Instruksi Presiden efisiensi",
  ],
  danantara: [
    "Danantara",
    "BPI Danantara",
    "Badan Pengelola Investasi Danantara",
    "investasi Danantara",
    "dividen BUMN Danantara",
  ],
  "sekolah rakyat": [
    "Sekolah Rakyat",
    "program Sekolah Rakyat",
    "Sekolah Rakyat Kemensos",
    "siswa Sekolah Rakyat",
  ],
  "koperasi merah putih": [
    "Koperasi Merah Putih",
    "Kopdes Merah Putih",
    "Koperasi Desa Merah Putih",
    "Koperasi Kelurahan Merah Putih",
  ],
  swasembada: ["swasembada", "swasembada pangan", "ketahanan pangan", "produksi pangan nasional"],
  efisiensi: ["efisiensi", "efisiensi anggaran", "penghematan APBN", "pemangkasan anggaran"],
};

export function slugifyTopic(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
}

export function deterministicExpansions(topic: string): string[] {
  const normalized = topic.trim().toLowerCase();
  const specific = specialExpansions[normalized];
  const base = specific ?? [
    topic,
    `${topic} Indonesia`,
    `${topic} pemerintah`,
    `${topic} terbaru`,
    `kebijakan ${topic}`,
  ];
  return [...new Map(base.map((item) => [item.trim().toLowerCase(), item.trim()])).values()];
}
