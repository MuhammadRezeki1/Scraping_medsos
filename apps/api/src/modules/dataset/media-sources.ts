export interface OfficialMediaSource {
  id: string;
  name: string;
  instagram: string;
  tiktok: string;
  twitter: string;
  newsDomain: string;
}

export const OFFICIAL_MEDIA_SOURCES: OfficialMediaSource[] = [
  {
    id: "detik",
    name: "Detik",
    instagram: "detikcom",
    tiktok: "detikcom",
    twitter: "detikcom",
    newsDomain: "detik.com",
  },
  {
    id: "kompas",
    name: "Kompas",
    instagram: "kompascom",
    tiktok: "kompascom",
    twitter: "kompascom",
    newsDomain: "kompas.com",
  },
  {
    id: "cnn",
    name: "CNN Indonesia",
    instagram: "cnnindonesia",
    tiktok: "cnnindonesia",
    twitter: "CNNIndonesia",
    newsDomain: "cnnindonesia.com",
  },
  {
    id: "tempo",
    name: "Tempo",
    instagram: "tempodotco",
    tiktok: "tempodotco",
    twitter: "tempodotco",
    newsDomain: "tempo.co",
  },
  {
    id: "liputan6",
    name: "Liputan6",
    instagram: "liputan6",
    tiktok: "liputan6",
    twitter: "liputan6dotcom",
    newsDomain: "liputan6.com",
  },
  {
    id: "kumparan",
    name: "Kumparan",
    instagram: "kumparan",
    tiktok: "kumparan",
    twitter: "kumparan",
    newsDomain: "kumparan.com",
  },
  {
    id: "antara",
    name: "Antara",
    instagram: "antara.news",
    tiktok: "antaranews",
    twitter: "antaranews",
    newsDomain: "antaranews.com",
  },
  {
    id: "metrotv",
    name: "Metro TV",
    instagram: "metrotv",
    tiktok: "metrotv",
    twitter: "Metro_TV",
    newsDomain: "metrotvnews.com",
  },
  {
    id: "tvone",
    name: "TV One",
    instagram: "tvonenews",
    tiktok: "tvonenews",
    twitter: "tvOneNews",
    newsDomain: "tvonenews.com",
  },
  {
    id: "cnbc",
    name: "CNBC Indonesia",
    instagram: "cnbcindonesia",
    tiktok: "cnbcindonesia",
    twitter: "CNBCIndonesia",
    newsDomain: "cnbcindonesia.com",
  },
  {
    id: "bisnis",
    name: "Bisnis Indonesia",
    instagram: "bisniscom",
    tiktok: "bisniscom",
    twitter: "Bisniscom",
    newsDomain: "bisnis.com",
  },
  {
    id: "kontan",
    name: "Kontan",
    instagram: "kontannews",
    tiktok: "kontannews",
    twitter: "kontannews",
    newsDomain: "kontan.co.id",
  },
  {
    id: "republika",
    name: "Republika",
    instagram: "republikaonline",
    tiktok: "republikaonline",
    twitter: "republikaonline",
    newsDomain: "republika.co.id",
  },
  {
    id: "beritasatu",
    name: "Beritasatu",
    instagram: "beritasatu",
    tiktok: "beritasatu",
    twitter: "Beritasatu",
    newsDomain: "beritasatu.com",
  },
  {
    id: "sindonews",
    name: "SINDOnews",
    instagram: "sindonews",
    tiktok: "sindonews",
    twitter: "SINDOnews",
    newsDomain: "sindonews.com",
  },
  {
    id: "idx",
    name: "IDX Channel",
    instagram: "idx_channel",
    tiktok: "idx_channel",
    twitter: "idx_channel",
    newsDomain: "idxchannel.com",
  },
];

export const OFFICIAL_MEDIA_USERNAMES = new Set(
  OFFICIAL_MEDIA_SOURCES.flatMap((source) => [
    source.instagram.toLowerCase(),
    source.tiktok.toLowerCase(),
    source.twitter.toLowerCase(),
  ]).concat(["kumparancom", "antaranewscom"]),
);
