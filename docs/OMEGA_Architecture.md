# OMEGA_Architecture

Saya sudah memahami arah fitur pada screenshot O.M.E.G.A tersebut. Konsep dasarnya benar: hasil pemantauan harian harus menghasilkan dua produk berbeda, yaitu **Laporan Analisis** dan **Executive Summary**. Keduanya tidak boleh hanya berbeda panjang tulisan; fungsi, pembaca, dan cara pembentukannya memang harus berbeda.

Catatan ketelitian: file screenshot yang diterima hanya berukuran **240 × 1.536 piksel**, sehingga struktur halaman dan jenis komponennya masih terlihat, tetapi tulisan kecil serta angka metrik tidak dapat dibaca secara valid. Karena itu, saya tidak akan menebak angka atau label yang kabur. Untuk pemeriksaan setiap istilah dan angka, nanti diperlukan screenshot asli beresolusi lebih tinggi.

## 1. Struktur fitur yang terlihat

Halaman laporan harian O.M.E.G.A secara umum memuat tiga lapisan informasi:

1. **Identitas pemantauan**

   * Keyword atau entitas yang dikunci.
   * Pada contoh: **Prabowo Subianto**.
   * Periode pemantauan.
   * Waktu pembaruan atau waktu penarikan data.
   * Sumber/platform yang dipantau.

2. **Hasil pengolahan dan analisis**

   * Narasi gambaran umum.
   * Statistik atau metrik utama.
   * Analisis sentimen.
   * Insight mendalam dalam beberapa kartu analisis.
   * Isu, tema, narasi, aktor, atau kecenderungan pembicaraan.

3. **Data pendukung**

   * Filter platform, sentimen, urutan, dan pencarian.
   * Daftar postingan hasil scraping.
   * Isi atau caption.
   * Informasi akun dan platform.
   * Waktu publikasi.
   * Engagement setiap postingan.
   * Label sentimen atau klasifikasi analisis.
   * Tautan menuju sumber asli.
   * Pagination atau jumlah data yang ditampilkan.

Dengan demikian, tampilan tersebut bukan sekadar daftar hasil scraping. Ia sudah mengarah pada satu halaman analisis yang menghubungkan:

```mermaid
flowchart TD
    A["Keyword terkunci"] --> B["Scraping harian"]
    B --> C["Normalisasi dan deduplikasi"]
    C --> D["Klasifikasi data"]
    D --> E["Laporan Analisis"]
    E --> F["Executive Summary"]
    F --> G["Laporan kepada pimpinan"]
```

## 2. Perbedaan dua jenis laporan

| Aspek              | Laporan Analisis                                                    | Executive Summary                                                              |
| ------------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Fungsi             | Menjelaskan dan menginterpretasikan hasil pengumpulan data          | Memberikan pemahaman situasi dan pokok perhatian kepada pimpinan               |
| Pertanyaan utama   | “Apa yang ditemukan dalam data?”                                    | “Apa maknanya, apa dampaknya, dan apa yang perlu diperhatikan?”                |
| Pembaca            | Analis, operator, supervisor, tim monitoring                        | Pimpinan dan pengambil keputusan                                               |
| Isi                | Volume, platform, engagement, sentimen, tema, akun, postingan, tren | Situasi utama, isu strategis, penilaian, potensi dampak, proyeksi, rekomendasi |
| Tingkat detail     | Terperinci dan dapat ditelusuri ke data                             | Ringkas, selektif, dan berorientasi keputusan                                  |
| Bahasa             | Analitis, objektif, teknis                                          | Ringkas, tegas, strategis                                                      |
| Dasar pembentukan  | Data hasil scraping yang sudah dibersihkan                          | Laporan Analisis yang sudah tervalidasi                                        |
| Posisi rekomendasi | Tidak wajib; sebatas catatan analitis                               | Wajib jika ada implikasi atau kebutuhan tindakan                               |

Prinsip pentingnya:

> **Laporan Analisis menjelaskan data, sedangkan Executive Summary menjelaskan arti strategis dari data tersebut.**

## 3. Logika Laporan Analisis

Laporan Analisis tidak boleh langsung memberi kesimpulan strategis tanpa memperlihatkan dasar datanya. Sistem harus lebih dahulu menerangkan hasil pemantauan secara terukur.

### A. Identitas laporan

* Nama keyword/entitas.
* Periode analisis.
* Waktu pengambilan data terakhir.
* Platform yang tercakup.
* Jumlah data mentah.
* Jumlah data valid setelah pembersihan.
* Metode atau versi model analisis.

### B. Ringkasan data

Sistem menjelaskan:

* Total postingan atau mention.
* Sebaran postingan berdasarkan platform.
* Jumlah akun yang membicarakan keyword.
* Total engagement.
* Jumlah like.
* Jumlah komentar.
* Jumlah share/repost.
* Jumlah view atau impression jika tersedia.
* Perubahan dibandingkan periode sebelumnya.
* Waktu aktivitas tertinggi.

Metrik yang tidak tersedia dari suatu platform harus ditulis **“data tidak tersedia”**, bukan dianggap nol.

### C. Analisis sentimen

Minimal memuat:

* Positif.
* Netral.
* Negatif.
* Persentase masing-masing sentimen.
* Perubahan sentimen dari periode sebelumnya.
* Postingan utama yang membentuk setiap sentimen.
* Tingkat keyakinan model jika tersedia.

O.M.E.G.A juga harus membedakan:

* **Sentimen terhadap objek**, misalnya sentimen terhadap Prabowo.
* **Nada emosional postingan**, misalnya marah, khawatir, bangga, atau mengejek.
* **Sikap**, misalnya mendukung, menolak, mempertanyakan, atau hanya menyampaikan informasi.

Ketiganya tidak selalu sama.

### D. Tema dan narasi utama

Laporan menjelaskan:

* Topik yang paling banyak dibicarakan.
* Narasi pendukung.
* Narasi penolak atau kontra.
* Narasi netral/informatif.
* Isu baru yang mulai muncul.
* Kata, frasa, atau hashtag dominan.
* Hubungan antarisu jika sistem memiliki graph analytics.

Setiap tema sebaiknya disertai:

* Jumlah postingan.
* Persentase terhadap keseluruhan data.
* Sentimen dominan.
* Engagement.
* Contoh postingan representatif.
* Sumber/platform utama.

### E. Konten dan akun berpengaruh

Sistem mengidentifikasi:

* Postingan dengan engagement tertinggi.
* Postingan dengan pertumbuhan tercepat.
* Akun dengan jangkauan terbesar.
* Akun yang paling aktif.
* Akun yang menjadi sumber awal narasi.
* Akun penguat atau amplifier.
* Kemungkinan koordinasi, jika ditemukan pola yang terukur.

Akun tidak boleh disebut “buzzer” atau “terkoordinasi” hanya karena sering memposting. Klaim tersebut membutuhkan indikator tambahan seperti kesamaan waktu, materi, hashtag, tautan, dan jaringan distribusi.

### F. Kesimpulan analitis

Kesimpulan Laporan Analisis cukup menjawab:

1. Bagaimana volume percakapan?
2. Sentimen apa yang dominan?
3. Isu atau narasi apa yang paling menonjol?
4. Platform dan akun mana yang paling berpengaruh?
5. Apakah terdapat perubahan atau anomali?
6. Apa keterbatasan datanya?

Kesimpulan ini belum menjadi rekomendasi kepada pimpinan.

## 4. Format baku Laporan Analisis

```text
LAPORAN ANALISIS MEDIA DIGITAL HARIAN

Keyword/Entitas :
Periode          :
Waktu Pembaruan  :
Platform         :
Jumlah Data Mentah:
Jumlah Data Valid :

I. GAMBARAN UMUM
Penjelasan objektif mengenai volume dan karakteristik percakapan.

II. STATISTIK UTAMA
1. Total postingan/mention
2. Total akun
3. Total engagement
4. Like
5. Komentar
6. Share/repost
7. View/impression
8. Perubahan dibanding periode sebelumnya

III. DISTRIBUSI PLATFORM
Sebaran jumlah data dan engagement pada masing-masing platform.

IV. ANALISIS SENTIMEN
1. Positif
2. Netral
3. Negatif
4. Perubahan sentimen
5. Faktor pembentuk sentimen

V. TEMA DAN NARASI UTAMA
1. Tema/narasi pertama
2. Tema/narasi kedua
3. Tema/narasi ketiga
4. Isu atau narasi baru

VI. KONTEN DAN AKUN BERPENGARUH
Daftar postingan, akun, jangkauan, engagement, dan perannya.

VII. POLA DAN ANOMALI
Lonjakan, penyebaran lintas platform, pola waktu, dan indikasi khusus.

VIII. KESIMPULAN ANALITIS
Rangkuman temuan yang sepenuhnya diturunkan dari data.

IX. KETERBATASAN DATA
Cakupan sumber, data privat, metrik yang tidak tersedia, dan tingkat
keyakinan klasifikasi.
```

## 5. Logika Executive Summary

Tombol **Generate Executive Summary** tidak boleh mengolah ulang data mentah secara langsung. Sumber utamanya harus berupa Laporan Analisis yang telah selesai dan, idealnya, telah divalidasi analis.

Urutannya:

```mermaid
flowchart TD
    A["Data scraping tervalidasi"] --> B["Laporan Analisis"]
    B --> C{"Validasi analis"}
    C -->|Perlu koreksi| B
    C -->|Disetujui| D["Generate Executive Summary"]
    D --> E{"Review supervisor"}
    E -->|Revisi| D
    E -->|Final| F["Distribusi kepada pimpinan"]
```

Executive Summary harus menyaring hasil analisis menjadi:

* Apa yang terjadi.
* Mengapa hal tersebut penting.
* Siapa atau faktor apa yang mendorongnya.
* Bagaimana kecenderungannya.
* Apa dampak atau risikonya.
* Apa yang perlu dilakukan atau dipantau.

## 6. Format baku Executive Summary untuk pimpinan

### A. Identitas

* Perihal.
* Keyword/entitas.
* Periode.
* Waktu laporan.
* Tingkat perhatian atau prioritas.
* Status validasi.

### B. Intisari eksekutif

Satu sampai dua paragraf yang langsung menyebut:

* Situasi paling menonjol.
* Sentimen dominan.
* Narasi utama.
* Perubahan penting.
* Dampak awal.

### C. Fakta utama

Hanya angka yang paling penting, misalnya:

* Total percakapan.
* Perubahan volume.
* Sentimen dominan.
* Total engagement atau jangkauan.
* Platform paling dominan.
* Isu dengan pertumbuhan tertinggi.

### D. Penilaian

Bagian inilah yang membedakan Executive Summary dari laporan statistik. Isinya:

* Makna strategis dari temuan.
* Faktor pendorong.
* Tingkat pengaruh terhadap persepsi publik.
* Aktor atau kelompok penguat narasi.
* Potensi berkembang atau mereda.
* Tingkat keyakinan penilaian.

### E. Proyeksi

Contoh periode:

* 24 jam berikutnya.
* 3 hari berikutnya.
* 7 hari berikutnya.

Proyeksi harus berbentuk probabilitas atau skenario, bukan kepastian palsu:

* Kemungkinan tinggi.
* Kemungkinan sedang.
* Kemungkinan rendah.

### F. Rekomendasi

Rekomendasi harus spesifik dan proporsional, misalnya:

* Melanjutkan pemantauan intensif terhadap narasi tertentu.
* Melakukan verifikasi terhadap sumber awal.
* Menyiapkan materi komunikasi berbasis fakta.
* Memberikan klarifikasi jika indikator eskalasi terpenuhi.
* Memantau akun atau kanal penyebaran utama.
* Tidak melakukan respons terbuka apabila isu masih terbatas.

### G. Data pendukung

Berisi tautan atau referensi menuju:

* Laporan Analisis lengkap.
* Postingan utama.
* Grafik.
* Daftar sumber.
* Bukti visual.

## 7. Contoh kerangka Executive Summary

```text
EXECUTIVE SUMMARY PEMANTAUAN MEDIA DIGITAL

Perihal          :
Keyword/Entitas  :
Periode          :
Tingkat Perhatian:
Status Validasi  :

1. INTISARI
Percakapan mengenai [keyword] selama periode pemantauan menunjukkan
[kondisi utama]. Sentimen didominasi oleh [sentimen], terutama berkaitan
dengan [narasi utama]. Dibandingkan periode sebelumnya, terjadi
[kenaikan/penurunan/pergeseran] yang dipengaruhi oleh [faktor utama].

2. FAKTA UTAMA
- Total percakapan:
- Perubahan volume:
- Sentimen dominan:
- Engagement:
- Platform dominan:
- Narasi dengan pertumbuhan tertinggi:

3. ISU DAN NARASI STRATEGIS
- Narasi utama:
- Narasi pendukung:
- Narasi kontra:
- Narasi baru:

4. PENILAIAN
Berdasarkan pola volume, sentimen, engagement, sumber, dan penyebaran,
isu dinilai [meningkat/stabil/menurun]. Dampak terhadap persepsi publik
berada pada tingkat [rendah/sedang/tinggi] dengan tingkat keyakinan
[rendah/sedang/tinggi].

5. PROYEKSI
Dalam [24 jam/3 hari/7 hari], percakapan diperkirakan [arah perkembangan]
apabila [pemicu atau kondisi].

6. REKOMENDASI
- ...
- ...
- ...

7. DATA PENDUKUNG
Tautan laporan analisis, postingan utama, grafik, dan sumber.
```

## 8. Aturan penting untuk programmer

1. **Tidak boleh ada angka tanpa asal metrik.**
2. **Tidak boleh mencampur view, reach, dan impression.**
3. **Total engagement harus memiliki rumus yang transparan.**
4. **Data mentah, data valid, dan data unik harus dibedakan.**
5. **Repost atau konten duplikat harus ditandai.**
6. **Executive Summary hanya dapat dibuat setelah Laporan Analisis tersedia.**
7. **Kesimpulan AI harus dapat ditelusuri ke postingan pendukung.**
8. **Setiap klaim penting minimal memiliki evidence/reference ID.**
9. **Analis dapat mengedit, mengoreksi, dan menyetujui hasil AI.**
10. **Versi laporan harus disimpan dalam audit trail.**
11. **Perubahan manual harus mencatat pengguna dan waktu perubahan.**
12. **Konten yang sudah dihapus tetap memiliki bukti arsip jika pengumpulan datanya sah.**
13. **Sistem harus menampilkan keterbatasan data dan confidence level.**
14. **Executive Summary final tidak boleh langsung terbit tanpa review manusia.**

Jadi, nomenklatur yang paling tepat dalam O.M.E.G.A adalah:

* **Analisis Harian** untuk halaman kerja dan penjelasan seluruh data.
* **Laporan Analisis Harian** untuk hasil formal analisis.
* **Executive Summary** atau **Ringkasan Eksekutif** untuk produk ringkas kepada pimpinan.

Sementara daftar kartu postingan di bagian bawah tetap diposisikan sebagai **Data Pendukung**, bukan isi utama laporan kepada pimpinan.


---

Sekarang saya sudah bisa membaca struktur O.M.E.G.A dengan jelas. Kesimpulan utamanya: **data dan tampilan dasarnya sudah bagus, tetapi pemisahan antara “Analisis AI” dan “Laporan Eksekutif” belum tepat.** Saat ini, Analisis AI sudah berisi penilaian, risiko, proyeksi, dan tindakan prioritas. Akibatnya, Laporan Eksekutif menjadi pengulangan dengan susunan berbeda.

## 1. Data yang benar-benar tersedia

Untuk keyword **Bahlil**, eksekusi pada **3 Agustus 2026 pukul 19.05** menghasilkan **23 postingan**:

| Platform  | Jumlah |
| --------- | -----: |
| Instagram |      3 |
| TikTok    |      6 |
| X/Twitter |      8 |
| News      |      6 |
| **Total** | **23** |

Setiap kartu postingan memperlihatkan:

* Platform.
* Nama akun/media.
* Keyword atau label.
* Caption/isi berita.
* Waktu publikasi.
* Like.
* Komentar.
* View.
* Share.
* Komentar teratas, jika tersedia.
* Tombol **Detail & Analisis**.
* Tombol **Posting asli**.

Filter dataset yang tersedia:

* Periode 7 hari, 14 hari, 30 hari, atau semua.
* Rentang jam mulai dan selesai.
* Pencarian berdasarkan caption, akun, atau keyword.
* Urutan berdasarkan like, komentar, view, atau share.
* Filter platform.
* Pagination.

Ini adalah fondasi data yang baik karena pengguna dapat menelusuri kembali hasil analisis ke postingan aslinya.

## 2. Isi “Analisis AI” saat ini

Halaman **Analisis AI Pantau Harian** sekarang memuat:

1. Judul dan identitas eksekusi.
2. Kesimpulan sentimen keseluruhan.
3. Confidence dan keterbatasan.
4. Konteks Analisis.
5. Ringkasan AI.
6. Isu Utama.
7. Temuan.
8. Rekomendasi.
9. Laporan Eksekutif:

   * Ringkasan Eksekutif.
   * Gambaran Situasi.
   * Penilaian Dampak.
   * Ancaman dan Risiko.
   * Proyeksi.
   * Penilaian Kunci.
   * Tindakan Prioritas.
10. Dataset Pantau Harian.

Artinya, halaman ini sesungguhnya telah mencampurkan **tiga lapisan produk**:

* Data hasil scraping.
* Laporan analisis.
* Laporan eksekutif.

## 3. Masalah utama yang ditemukan

### A. “23 sumber” seharusnya “23 postingan”

Sistem menulis:

> “Analisis harian ini mencakup 23 sumber terstruktur lintas platform.”

Padahal tampilan dataset menunjukkan **23 postingan**, bukan 23 sumber independen. Beberapa postingan bahkan berasal dari akun/media yang sama.

Istilah yang benar:

> “Analisis ini mencakup 23 postingan dari Instagram, TikTok, X/Twitter, dan portal berita.”

Kemudian sistem harus menghitung tersendiri:

* Jumlah postingan.
* Jumlah akun unik.
* Jumlah media unik.
* Jumlah platform.
* Jumlah berita/konten unik setelah deduplikasi.

### B. Belum ada data komentar, sehingga belum dapat disebut sentimen publik

Sistem sendiri menyatakan:

> “Tidak terdapat data komentar (SOCIAL_COMMENT) dalam korpus ini.”

Ini sangat penting. Jika tidak ada komentar, sistem belum menganalisis respons masyarakat. Ia baru menganalisis:

* Nada atau framing postingan media.
* Sikap pembuat konten.
* Isi caption/artikel.
* Representasi media terhadap objek pemantauan.

Karena itu, kalimat berikut belum valid:

> “Percakapan publik didominasi...”
> “Sentimen publik bersifat positif...”
> “Diterima positif oleh publik...”

Istilah yang benar:

> **“Framing konten yang terpantau cenderung positif hingga netral terhadap Bahlil Lahadalia.”**

Tambahkan keterangan:

> **“Temuan ini menggambarkan kecenderungan isi konten yang dipublikasikan, bukan sentimen publik secara keseluruhan, karena data komentar dan respons tekstual pengguna belum tersedia.”**

Engagement seperti like, view, dan share juga tidak otomatis membuktikan dukungan. Orang dapat melihat atau membagikan konten karena berbagai alasan.

### C. Laporan Analisis sudah terlalu jauh masuk ke ranah pimpinan

Bagian berikut seharusnya tidak berada dalam Laporan Analisis dasar:

* Ancaman dan Risiko.
* Penilaian Kunci.
* Proyeksi.
* Tindakan Prioritas.
* Rekomendasi kebijakan.

Bagian tersebut merupakan materi **Executive Summary**, karena sudah menjawab implikasi dan tindakan.

Laporan Analisis cukup memuat:

* Data.
* Distribusi.
* Framing/sentimen konten.
* Topik.
* Narasi.
* Aktor/media.
* Engagement.
* Temuan.
* Keterbatasan.

### D. Executive Summary masih terlalu panjang

Executive Summary sekarang memuat banyak paragraf faktual, penilaian, risiko, proyeksi, dan lima tindakan prioritas. Secara fungsi, ini sudah menyerupai **laporan lengkap kepada pimpinan**, bukan ringkasan eksekutif.

Ringkasan eksekutif sebaiknya:

* Dapat dibaca dalam 1–2 menit.
* Menonjolkan maksimal 3–5 temuan.
* Menjelaskan tingkat perhatian.
* Membedakan fakta dan penilaian.
* Memberikan maksimal 3 rekomendasi prioritas.
* Menyediakan tautan menuju laporan analisis lengkap.

### E. Periode laporan tidak konsisten

Halaman Analisis AI tertulis:

* Eksekusi: **3 Agustus 2026 pukul 19.05**.
* Judul: **Pantau Isu Harian – Bahlil – 3 Agustus 2026, 19.04**.
* Laporan Eksekutif: **periode 28 Juli–4 Agustus 2026**.

Pada saat laporan dibuat tanggal 3 Agustus, tanggal 4 Agustus masih berada di masa depan. Ini harus dicegah sistem.

Aturan yang benar:

```text
period_end ≤ execution_time
```

Jika data berasal dari 28 Juli sampai 3 Agustus pukul 19.05, maka tampilkan:

> **Periode pemantauan: 28 Juli 2026 pukul 00.00–3 Agustus 2026 pukul 19.05 WIB.**

Selain itu, filter yang aktif terlihat **30 hari**, sedangkan narasi menggunakan periode sekitar tujuh hari. Sistem harus memastikan periode analisis berasal dari filter eksekusi, bukan dibuat sendiri oleh AI.

### F. Ada penilaian yang melampaui bukti dataset

Beberapa contoh yang perlu validasi tambahan:

* Impor minyak Rusia dapat memicu reaksi diplomatik negara Barat.
* Bahlil sedang membangun ambisi politik jangka panjang.
* Peran Menteri ESDM dan Ketua Umum Golkar menciptakan *single point of failure*.
* Konten lintas media mungkin terkoordinasi atau berasal dari satu rilis pers.
* Aktor tertentu mulai menargetkan Bahlil dengan kampanye disinformasi.
* Citra populer dapat dikonversi menjadi kapital politik.
* Program tertentu akan menentukan narasi keberhasilan pemerintahan.

Hal-hal tersebut dapat menjadi hipotesis atau penilaian, tetapi tidak boleh ditampilkan sebagai fakta. Format yang benar:

> **Penilaian AI:** Kesamaan narasi lintas media kemungkinan dipengaruhi oleh sumber informasi atau materi publikasi yang sama. Diperlukan pemeriksaan kesamaan teks, waktu publikasi, dan sumber kutipan.
> **Keyakinan:** Rendah–sedang.
> **Dasar:** [ID postingan terkait].

### G. Rekomendasi saat ini terlalu operasional dan berisiko tidak proporsional

Contohnya:

> “Aktifkan unit counter-disinformasi...”
> “Siapkan talking points diplomatik...”
> “Siapkan matriks skenario fiskal...”

Rekomendasi seperti itu tidak dapat dihasilkan hanya dari 23 postingan. Sistem tidak mengetahui:

* Kewenangan pembaca.
* Struktur organisasinya.
* Data fiskal aktual.
* Informasi diplomatik.
* Tingkat penyebaran hoaks.
* Apakah isu sudah mencapai ambang intervensi.

Rekomendasi awal yang lebih tepat:

* Verifikasi sumber dan jangkauan narasi pajak TV.
* Pantau perkembangan volume serta pola penyebarannya.
* Bandingkan narasi dengan keterangan resmi.
* Tingkatkan pengumpulan komentar untuk mengukur respons publik.
* Eskalasi kepada analis apabila volume, engagement, atau penyebaran lintas platform melewati ambang tertentu.

## 4. Pemisahan produk yang benar

### Produk 1 — Laporan Analisis Harian

Tujuannya menjelaskan **apa yang ditemukan dari data**.

Susunan yang saya sarankan:

1. Identitas pemantauan.
2. Cakupan dan kualitas data.
3. Statistik utama.
4. Distribusi platform.
5. Topik dan isu utama.
6. Analisis framing konten.
7. Narasi dominan.
8. Akun dan konten berpengaruh.
9. Pola penyebaran.
10. Fakta atau klaim yang perlu diverifikasi.
11. Temuan analitis.
12. Keterbatasan.
13. Dataset pendukung.

Bagian **Rekomendasi** pada tampilan sekarang sebaiknya diganti menjadi:

> **Kebutuhan Analisis Lanjutan**

Isinya misalnya:

* Perlu data komentar.
* Perlu deduplikasi berita.
* Perlu pemeriksaan sumber awal.
* Perlu pembanding dari media non-arus utama.
* Perlu pengamatan periode sebelumnya.

### Produk 2 — Executive Summary

Tujuannya menjelaskan **makna, tingkat perhatian, proyeksi, dan langkah yang disarankan kepada pimpinan**.

Susunan yang tepat:

1. Ringkasan Eksekutif.
2. Indikator Utama.
3. Isu Strategis.
4. Penilaian.
5. Dampak dan Risiko.
6. Proyeksi.
7. Rekomendasi Prioritas.
8. Dasar Penilaian.
9. Tautan Laporan Analisis.

## 5. Alur sistem yang benar

```mermaid
flowchart TD
    A["Scraping lintas platform"] --> B["Pembersihan dan deduplikasi"]
    B --> C["Dataset tervalidasi"]
    C --> D["Generate Laporan Analisis"]
    D --> E{"Review analis"}
    E -->|Revisi| D
    E -->|Disetujui| F["Generate Executive Summary"]
    F --> G{"Review supervisor"}
    G -->|Revisi| F
    G -->|Final| H["Distribusi kepada pimpinan"]
```

Tombol yang ideal:

* **Generate Laporan Analisis**
* **Edit Analisis**
* **Validasi Analisis**
* **Generate Executive Summary**
* **Review**
* **Tetapkan Final**
* **Unduh PDF**
* **Salin Format WhatsApp**

Tombol **Generate Executive Summary** baru aktif setelah laporan analisis berstatus **Tervalidasi**.

## 6. Logika pembentukan Laporan Analisis

AI hanya diperbolehkan menggunakan:

* Metadata postingan.
* Caption atau isi artikel.
* Engagement.
* Komentar jika tersedia.
* Hasil klasifikasi.
* Hubungan antarpostingan.
* Perbandingan periode.
* Data sumber asli.

Setiap paragraf analisis harus mempunyai:

```json
{
  "statement": "Framing mengenai stabilitas harga energi cenderung positif.",
  "statement_type": "analytical_finding",
  "evidence_post_ids": ["post_01", "post_06", "post_14"],
  "confidence": "high",
  "limitations": "Tidak tersedia data komentar pengguna."
}
```

Kategori pernyataannya:

| Jenis               | Pengertian                                  |
| ------------------- | ------------------------------------------- |
| Fakta data          | Langsung terbaca dari dataset               |
| Temuan analitis     | Hasil pengelompokan atau interpretasi pola  |
| Penilaian           | Makna yang disimpulkan dari beberapa temuan |
| Proyeksi            | Kemungkinan perkembangan berikutnya         |
| Rekomendasi         | Langkah yang disarankan                     |
| Belum terverifikasi | Klaim yang memerlukan pemeriksaan tambahan  |

AI tidak boleh menyamarkan penilaian sebagai fakta.

## 7. Format Laporan Analisis yang tepat untuk halaman sekarang

### A. Cakupan Pemantauan

> Pemantauan keyword “Bahlil” pada periode 28 Juli–3 Agustus 2026 menghasilkan 23 postingan: 3 Instagram, 6 TikTok, 8 X/Twitter, dan 6 berita daring. Jumlah akun serta konten unik perlu dihitung setelah proses deduplikasi.

### B. Ringkasan Data

Tampilkan kartu angka:

* Total postingan.
* Konten unik.
* Akun unik.
* Total engagement.
* Total view.
* Platform dominan berdasarkan volume.
* Platform dominan berdasarkan engagement.
* Perubahan terhadap periode sebelumnya.

### C. Topik Utama

Berdasarkan tampilan, topik yang teridentifikasi antara lain:

* Stabilitas harga BBM dan LPG subsidi.
* Penurunan harga BBM non-subsidi.
* Impor minyak dari Rusia.
* Pengujian tabung CNG 3 kg.
* Elektrifikasi desa.
* Penataan tambang.
* Peresmian pabrik baterai CATL.
* Konsolidasi Partai Golkar.
* Lagu viral “MBG”.
* Klarifikasi hoaks pajak TV.

Untuk setiap topik tampilkan:

* Jumlah postingan.
* Persentase.
* Total engagement.
* Platform utama.
* Framing dominan.
* Postingan pendukung.

### D. Analisis Framing

> Konten yang terpantau cenderung memberikan framing positif hingga netral terhadap Bahlil Lahadalia. Framing positif terutama berkaitan dengan stabilitas harga energi, kedekatan dengan Presiden, konsolidasi politik, dan popularitas personal. Tidak ditemukan kritik eksplisit dalam 23 postingan yang dianalisis.

Lalu wajib diberi catatan:

> Temuan tersebut menggambarkan framing konten terpantau, bukan sentimen publik, karena data komentar belum tersedia.

### E. Temuan

Temuan sebaiknya fokus pada bukti:

* Narasi stabilitas harga energi muncul lintas platform.
* Materi mengenai lagu MBG memperluas eksposur dari kebijakan menuju citra personal.
* Konten mengenai kegiatan Golkar memperlihatkan dua peran Bahlil: pejabat publik dan ketua partai.
* Artikel klarifikasi pajak TV menunjukkan adanya informasi keliru yang telah dibantah.
* Kesamaan narasi lintas media memerlukan pemeriksaan sumber awal dan kemiripan teks.

### F. Keterbatasan

* Tidak tersedia data komentar.
* Belum diketahui jumlah akun unik.
* Belum ditampilkan hasil deduplikasi.
* Tidak semua platform menyediakan metrik yang sama.
* Dataset didominasi media terverifikasi.
* Framing media tidak mewakili seluruh opini publik.
* Belum ada perbandingan dengan periode sebelumnya.
* Belum ada baseline untuk menentukan lonjakan.

## 8. Format Executive Summary yang benar

```text
LAPORAN EKSEKUTIF PEMANTAUAN MEDIA DIGITAL

Keyword        : Bahlil
Periode        : 28 Juli–3 Agustus 2026
Cakupan        : 23 postingan pada 4 platform
Tingkat Atensi : Rendah/Sedang/Tinggi
Status         : Tervalidasi Analis

RINGKASAN EKSEKUTIF
Pemantauan terhadap 23 postingan menunjukkan bahwa eksposur Bahlil
Lahadalia didominasi framing positif hingga netral. Isu utama berkaitan
dengan stabilitas harga energi, agenda kebijakan ESDM, konsolidasi
Golkar, dan penguatan citra personal melalui fenomena lagu MBG.
Belum ditemukan kritik eksplisit dalam dataset, tetapi hasil ini belum
dapat dianggap mewakili sentimen publik karena data komentar tidak
tersedia.

INDIKATOR UTAMA
- Volume:
- Perubahan dibanding periode sebelumnya:
- Engagement:
- Platform dominan:
- Framing dominan:
- Isu dengan pertumbuhan tertinggi:

PENILAIAN
Eksposur yang terpantau sementara memperkuat citra Bahlil sebagai
pengelola kebijakan energi sekaligus aktor politik. Namun, dominasi
sumber media terverifikasi dan tidak tersedianya komentar membuat
tingkat representasi opini publik masih terbatas.

RISIKO/POKOK PERHATIAN
1. Perkembangan informasi keliru mengenai pajak TV.
2. Respons publik terhadap impor minyak Rusia.
3. Respons terhadap keamanan dan penerimaan tabung CNG 3 kg.

PROYEKSI
Eksposur diperkirakan tetap meningkat apabila peluncuran CNG,
penyesuaian harga BBM, atau agenda politik Golkar menghasilkan
pemberitaan lanjutan. Tingkat keyakinan: sedang.

REKOMENDASI PRIORITAS
1. Lengkapi pengumpulan komentar untuk mengukur sentimen publik.
2. Verifikasi sumber awal dan pola penyebaran informasi pajak TV.
3. Pantau perubahan volume, engagement, dan framing pada isu energi.
```

## 9. Perbaikan istilah UI

| Sekarang                                 | Perbaikan                        |
| ---------------------------------------- | -------------------------------- |
| Pantau Issue Harian                      | Pantau Isu Harian                |
| Analisa harian                           | Analisis harian                  |
| 23 sumber                                | 23 postingan                     |
| Sentimen publik                          | Framing/sentimen konten          |
| Sumber terstruktur                       | Postingan terhimpun              |
| Scrape → laporan                         | Pengumpulan → analisis           |
| Copy Summary WA                          | Salin Ringkasan WhatsApp         |
| Buka Analisis AI                         | Buka Laporan Analisis            |
| Rekomendasi dalam Analisis AI            | Kebutuhan Analisis Lanjutan      |
| Laporan Eksekutif pada halaman yang sama | Produk terpisah setelah validasi |

## Kesimpulan final

O.M.E.G.A sebaiknya membentuk dua keluaran berjenjang:

1. **Laporan Analisis Harian** menjelaskan hasil scraping secara objektif, terukur, dan dapat ditelusuri ke setiap postingan.
2. **Executive Summary** mengubah laporan analisis yang telah divalidasi menjadi penilaian singkat untuk pimpinan.

Koreksi paling krusial pada implementasi sekarang adalah:

* Jangan menyebut 23 postingan sebagai 23 sumber.
* Jangan menyebut framing media sebagai sentimen publik.
* Jangan membuat periode berakhir setelah waktu eksekusi.
* Jangan menampilkan hipotesis sebagai fakta.
* Jangan memasukkan rekomendasi strategis ke Laporan Analisis.
* Jangan membuat Executive Summary langsung dari data mentah.
* Wajib ada validasi manusia dan dasar bukti pada setiap penilaian penting.
