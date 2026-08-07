export interface OfficialMediaSource {
  name: string;
  instagram: string;
  tiktok: string;
  twitter: string;
  newsDomain: string;
}

export const OFFICIAL_MEDIA_SOURCES: OfficialMediaSource[] = [
  {
    name: "Detik",
    instagram: "detikcom",
    tiktok: "detikcom",
    twitter: "detikcom",
    newsDomain: "detik.com",
  },
  {
    name: "Kompas",
    instagram: "kompascom",
    tiktok: "kompascom",
    twitter: "kompascom",
    newsDomain: "kompas.com",
  },
  {
    name: "CNN Indonesia",
    instagram: "cnnindonesia",
    tiktok: "cnnindonesia",
    twitter: "CNNIndonesia",
    newsDomain: "cnnindonesia.com",
  },
  {
    name: "Tempo",
    instagram: "tempodotco",
    tiktok: "tempodotco",
    twitter: "tempodotco",
    newsDomain: "tempo.co",
  },
  {
    name: "Liputan6",
    instagram: "liputan6",
    tiktok: "liputan6",
    twitter: "liputan6dotcom",
    newsDomain: "liputan6.com",
  },
  {
    name: "Kumparan",
    instagram: "kumparan",
    tiktok: "kumparan",
    twitter: "kumparan",
    newsDomain: "kumparan.com",
  },
  {
    name: "Antara",
    instagram: "antara.news",
    tiktok: "antaranews",
    twitter: "antaranews",
    newsDomain: "antaranews.com",
  },
  {
    name: "Metro TV",
    instagram: "metrotv",
    tiktok: "metrotv",
    twitter: "Metro_TV",
    newsDomain: "metrotvnews.com",
  },
  {
    name: "TV One",
    instagram: "tvonenews",
    tiktok: "tvonenews",
    twitter: "tvOneNews",
    newsDomain: "tvonenews.com",
  },
  {
    name: "CNBC Indonesia",
    instagram: "cnbcindonesia",
    tiktok: "cnbcindonesia",
    twitter: "CNBCIndonesia",
    newsDomain: "cnbcindonesia.com",
  },
  {
    name: "Bisnis Indonesia",
    instagram: "bisniscom",
    tiktok: "bisniscom",
    twitter: "Bisniscom",
    newsDomain: "bisnis.com",
  },
  {
    name: "Kontan",
    instagram: "kontannews",
    tiktok: "kontannews",
    twitter: "kontannews",
    newsDomain: "kontan.co.id",
  },
  {
    name: "Republika",
    instagram: "republikaonline",
    tiktok: "republikaonline",
    twitter: "republikaonline",
    newsDomain: "republika.co.id",
  },
  {
    name: "Beritasatu",
    instagram: "beritasatu",
    tiktok: "beritasatu",
    twitter: "Beritasatu",
    newsDomain: "beritasatu.com",
  },
  {
    name: "SINDOnews",
    instagram: "sindonews",
    tiktok: "sindonews",
    twitter: "SINDOnews",
    newsDomain: "sindonews.com",
  },
  {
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
