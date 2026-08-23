#!/usr/bin/env python3
"""Generate the curated Haji Isam/Karhutla report, WA brief, and API payload."""

from __future__ import annotations

import argparse
import html
import json
import re
import unicodedata
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfbase import pdfmetrics
from reportlab.platypus import (
    BaseDocTemplate,
    Frame,
    HRFlowable,
    PageBreak,
    PageTemplate,
    Paragraph,
    Spacer,
    Table,
    TableStyle,
)


INK = colors.HexColor("#172033")
MUTED = colors.HexColor("#667085")
GOLD = colors.HexColor("#D8A900")
LINE = colors.HexColor("#D8DEE9")
PALE_BLUE = colors.HexColor("#EEF4FF")
PALE_GOLD = colors.HexColor("#FFF8D8")
PALE_GREEN = colors.HexColor("#EAF8F1")
PALE_RED = colors.HexColor("#FFF0F0")


def register_fonts() -> tuple[str, str]:
    candidates = [
        (
            Path("C:/Windows/Fonts/arial.ttf"),
            Path("C:/Windows/Fonts/arialbd.ttf"),
            "ArialUnicode",
            "ArialUnicodeBold",
        ),
        (
            Path("C:/Windows/Fonts/calibri.ttf"),
            Path("C:/Windows/Fonts/calibrib.ttf"),
            "CalibriUnicode",
            "CalibriUnicodeBold",
        ),
    ]
    for regular, bold, regular_name, bold_name in candidates:
        if regular.exists() and bold.exists():
            pdfmetrics.registerFont(TTFont(regular_name, str(regular)))
            pdfmetrics.registerFont(TTFont(bold_name, str(bold)))
            return regular_name, bold_name
    return "Helvetica", "Helvetica-Bold"


REGULAR_FONT, BOLD_FONT = register_fonts()


def clean(value: Any) -> str:
    if value is None:
        return ""
    text = unicodedata.normalize("NFKC", str(value)).replace("\r", "").strip()
    text = re.sub(r"[\u202a-\u202e\u2066-\u2069]", "", text)
    # The PDF font covers Latin text but not emoji/private supplementary
    # glyphs. Removing only those visual markers prevents empty square boxes
    # without changing the wording of captions or comments.
    text = re.sub(r"[\U00010000-\U0010ffff]", "", text)
    text = "".join(
        char
        for char in text
        if unicodedata.category(char) not in {"Cf", "Co", "Cs", "Mn", "Sk", "So"}
    )
    text = text.replace("⁉", "")
    return text


def esc(value: Any) -> str:
    return html.escape(clean(value)).replace("\n", "<br/>")


def number(value: Any) -> str:
    try:
        return f"{int(value or 0):,}".replace(",", ".")
    except (TypeError, ValueError):
        return "0"


def local_time(value: Any) -> str:
    text = clean(value)
    if not text:
        return "Waktu tidak tersedia"
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone(timedelta(hours=7))).strftime("%d %b %Y, %H.%M WIB")
    except ValueError:
        return text


def author_name(post: dict[str, Any]) -> str:
    author = post.get("author") or {}
    # Usernames are generally ASCII-safe and remain unambiguous when display
    # names contain decorative glyphs unsupported by the PDF font.
    name = clean(author.get("username") or author.get("displayName"))
    if name:
        return name
    host = urlparse(clean(post.get("sourceUrl"))).hostname or "Sumber berita"
    return host.replace("www.", "")


def mention_label(value: Any) -> str:
    return {
        "caption": "caption",
        "comment": "komentar",
        "caption_and_comment": "caption + komentar",
    }.get(clean(value), clean(value) or "-")


def platform_name(value: str) -> str:
    return {
        "instagram": "Instagram",
        "tiktok": "TikTok",
        "twitter": "Twitter/X",
        "news": "News",
    }.get(value, value.title())


def generated_wib_label() -> str:
    month_names = [
        "Januari",
        "Februari",
        "Maret",
        "April",
        "Mei",
        "Juni",
        "Juli",
        "Agustus",
        "September",
        "Oktober",
        "November",
        "Desember",
    ]
    current = datetime.now(timezone.utc).astimezone(timezone(timedelta(hours=7)))
    return (
        f"{current.day:02d} {month_names[current.month - 1]} {current.year} | "
        f"{current.hour:02d}.{current.minute:02d} WIB"
    )


def positive_top_comments(post: dict[str, Any]) -> list[dict[str, Any]]:
    return [
        comment
        for comment in post.get("topComments", [])
        if int(comment.get("likes") or 0) > 0
    ][:10]


def styles() -> dict[str, ParagraphStyle]:
    base = getSampleStyleSheet()
    return {
        "cover": ParagraphStyle(
            "cover",
            parent=base["Title"],
            fontName=BOLD_FONT,
            fontSize=24,
            leading=29,
            textColor=INK,
            spaceAfter=12,
        ),
        "subtitle": ParagraphStyle(
            "subtitle", parent=base["Normal"], fontName=REGULAR_FONT, fontSize=11, leading=16, textColor=MUTED
        ),
        "h1": ParagraphStyle(
            "h1",
            parent=base["Heading1"],
            fontName=BOLD_FONT,
            fontSize=16,
            leading=20,
            textColor=INK,
            spaceBefore=8,
            spaceAfter=7,
        ),
        "h2": ParagraphStyle(
            "h2",
            parent=base["Heading2"],
            fontName=BOLD_FONT,
            fontSize=12,
            leading=15,
            textColor=INK,
            spaceBefore=7,
            spaceAfter=4,
        ),
        "body": ParagraphStyle(
            "body", parent=base["BodyText"], fontName=REGULAR_FONT, fontSize=9.2, leading=13.2, textColor=INK, spaceAfter=5
        ),
        "small": ParagraphStyle(
            "small", parent=base["BodyText"], fontName=REGULAR_FONT, fontSize=7.6, leading=10.3, textColor=MUTED
        ),
        "bullet": ParagraphStyle(
            "bullet",
            parent=base["BodyText"],
            fontName=REGULAR_FONT,
            fontSize=9,
            leading=12.8,
            textColor=INK,
            leftIndent=11,
            firstLineIndent=-7,
            spaceAfter=3,
        ),
        "metric": ParagraphStyle(
            "metric", parent=base["Normal"], fontName=BOLD_FONT, fontSize=18, leading=21, alignment=TA_CENTER, textColor=INK
        ),
        "metricLabel": ParagraphStyle(
            "metricLabel", parent=base["Normal"], fontName=REGULAR_FONT, fontSize=7.5, leading=10, alignment=TA_CENTER, textColor=MUTED
        ),
        "sourceTitle": ParagraphStyle(
            "sourceTitle", parent=base["Heading2"], fontName=BOLD_FONT, fontSize=11, leading=14, textColor=INK, spaceAfter=3
        ),
        "link": ParagraphStyle(
            "link", parent=base["BodyText"], fontName=REGULAR_FONT, fontSize=7.5, leading=10, textColor=colors.HexColor("#175CD3")
        ),
    }


def page_decorator(canvas, doc) -> None:  # noqa: ANN001
    canvas.saveState()
    width, _ = A4
    canvas.setStrokeColor(LINE)
    canvas.setLineWidth(0.35)
    canvas.line(18 * mm, 14 * mm, width - 18 * mm, 14 * mm)
    canvas.setFillColor(MUTED)
    canvas.setFont(REGULAR_FONT, 7.2)
    canvas.drawString(18 * mm, 9 * mm, "O.M.E.G.A - Laporan Intelijen Media Terbuka")
    canvas.drawRightString(width - 18 * mm, 9 * mm, f"Halaman {doc.page}")
    canvas.restoreState()


def heading(story: list[Any], style: dict[str, ParagraphStyle], title: str, level: int = 1) -> None:
    story.append(Paragraph(esc(title), style["h1" if level == 1 else "h2"]))
    if level == 1:
        story.append(HRFlowable(width="100%", thickness=0.8, color=GOLD, spaceAfter=7))


def bullets(story: list[Any], style: dict[str, ParagraphStyle], values: list[str]) -> None:
    for value in values:
        if clean(value):
            story.append(Paragraph(f"- {esc(value)}", style["bullet"]))


def metric_table(style: dict[str, ParagraphStyle], values: list[tuple[str, Any]]) -> Table:
    cells = []
    for label, value in values:
        cells.append(
            Table(
                [[Paragraph(esc(number(value)), style["metric"])], [Paragraph(esc(label), style["metricLabel"])]]
            )
        )
    table = Table([cells], colWidths=[42 * mm] * len(cells))
    table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), PALE_BLUE),
                ("GRID", (0, 0), (-1, -1), 0.4, LINE),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("TOPPADDING", (0, 0), (-1, -1), 7),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
            ]
        )
    )
    return table


def analysis_content(data: dict[str, Any]) -> dict[str, Any]:
    summary = data["summary"]
    by_platform = summary["byPlatform"]
    direct_mentions = sum(item["captionMentions"] for item in by_platform.values())
    comment_only = sum(item["commentOnlyMentions"] for item in by_platform.values())
    executive_summary = [
        (
            f"Dataset Center periode 17-23 Agustus 2026 memuat {summary['allKarhutlaPosts']} postingan "
            f"Karhutla yang telah dideduplikasi. Dari korpus tersebut, {summary['entityRelevantPosts']} "
            f"postingan berkaitan dengan Haji Isam atau Andi Syamsuddin Arsyad: {direct_mentions} menyebut "
            f"entitas pada caption dan {comment_only} hanya melalui komentar pengguna."
        ),
        (
            "Percakapan terbagi dalam dua arus. Sebagian akun sosial menyebarkan narasi bahwa Haji Isam "
            "mendapat mandat atau ditunjuk memimpin penanganan Karhutla di Kalimantan Selatan. Pada saat "
            "yang sama, sejumlah media memberitakan bantahan Istana terhadap status koordinator formal, "
            "sementara ANTARA melaporkan bantuan operasional berupa 100 pompa dari Haji Isam."
        ),
        (
            "Perbedaan antara dukungan operasional, mandat informal, dan jabatan koordinator formal menjadi "
            "sumber utama kebingungan. Engagement tertinggi pada Twitter berasal dari unggahan bernada kritik, "
            "sedangkan Instagram dan TikTok menampilkan campuran pemberitaan, dukungan, kritik konflik "
            "kepentingan, dan reproduksi kabar penunjukan."
        ),
    ]
    key_judgments = [
        "Kesenjangan informasi mengenai peran formal Haji Isam memungkinkan narasi penunjukan dan bantahan resmi beredar secara bersamaan.",
        "Kritik dengan engagement tinggi terutama mempertanyakan rekam jejak bisnis, kepemilikan lahan, dan potensi konflik kepentingan dalam penanganan Karhutla.",
        "Bantuan 100 pompa yang diberitakan ANTARA merupakan fakta operasional yang berbeda dari klaim bahwa Haji Isam menjadi koordinator formal penanganan Karhutla.",
        "Dua postingan ber-engagement tinggi hanya terkait entitas melalui komentar, sehingga engagement posting tersebut tidak boleh seluruhnya dianggap sebagai engagement isu Haji Isam.",
    ]
    priority_actions = [
        "Pemerintah perlu menerbitkan penjelasan satu pintu yang membedakan jabatan formal, bentuk bantuan operasional, rantai komando, dan dasar penugasan setiap pihak, disertai pembaruan berkala mengenai titik api, wilayah terdampak, kapasitas pompa, personel, dan kebutuhan warga.",
        "Siapkan penjelasan terbuka mengenai pengelolaan konflik kepentingan, pengawasan, dan akuntabilitas ketika pelaku usaha ikut membantu operasi pemerintah.",
        "Libatkan pemerintah daerah, ahli lingkungan, komunitas terdampak, dan lembaga pengawas dalam komunikasi publik agar legitimasi penanganan tidak hanya bergantung pada tokoh tertentu.",
    ]
    situation = (
        "Instagram menyumbang 18 postingan terkait entitas, TikTok 9, Twitter/X 6, dan News 5. "
        "Sebanyak 215 komentar tersimpan pada 38 postingan terkait entitas. Korpus memperlihatkan "
        "pengulangan klaim penunjukan, kritik tata kelola, klarifikasi Istana, dan berita bantuan pompa."
    )
    threat = (
        "Risiko utama bersifat reputasional dan tata kelola: ketidakjelasan status dapat menurunkan "
        "kepercayaan, sedangkan asosiasi dengan bisnis sawit dan tambang dapat memperkuat tuduhan konflik "
        "kepentingan. Risiko meningkat bila komunikasi resmi tidak membedakan bantuan operasional dari kewenangan formal."
    )
    impact = (
        "Narasi kritik berpotensi menggeser fokus dari pemadaman dan perlindungan warga menuju perdebatan "
        "mengenai figur dan kepentingan bisnis. Sebaliknya, pelaporan hasil bantuan yang terukur dapat "
        "mengurangi spekulasi bila disertai struktur pertanggungjawaban yang jelas."
    )
    outlook = (
        "Dalam jangka pendek, percakapan akan tetap sensitif terhadap perkembangan titik api dan pernyataan "
        "pemerintah. Klarifikasi yang konsisten, bukti hasil lapangan, dan transparansi peran dapat menurunkan "
        "ambiguitas; tanpa itu, unggahan kritik ber-engagement tinggi berpeluang menjadi rujukan narasi lanjutan."
    )
    executive_conclusion = [
        (
            "Pemantauan tujuh hari menunjukkan bahwa pembicaraan mengenai Haji Isam berada di dalam isu Karhutla yang lebih luas: 38 dari 155 postingan mengaitkan Haji Isam atau Andi Syamsuddin Arsyad, dengan arus utama berupa kabar penugasan, dukungan operasional, bantahan status koordinator formal, dan kritik tata kelola."
        ),
        (
            "Bantuan 100 pompa yang diberitakan ANTARA merupakan dukungan operasional, tetapi tidak dengan sendirinya membuktikan jabatan atau kewenangan formal. Ketidakjelasan perbedaan tersebut mendorong kebingungan publik dan memperbesar kritik mengenai rekam jejak bisnis, kepemilikan lahan, serta potensi konflik kepentingan."
        ),
        (
            "Kritik paling kuat terlihat pada unggahan Twitter/X ber-engagement tinggi, sedangkan Instagram dan TikTok memperlihatkan campuran pemberitaan, dukungan, dan kritik. Dua unggahan hanya berkaitan dengan Haji Isam melalui komentar, sehingga perhatian terhadap unggahan itu tidak seluruhnya dapat dianggap sebagai perhatian terhadap isu Haji Isam."
        ),
        (
            "Klarifikasi yang konsisten, bukti hasil lapangan, transparansi peran, pengawasan konflik kepentingan, dan keterlibatan pemerintah daerah, ahli lingkungan, komunitas terdampak, serta lembaga pengawas diperlukan untuk mengembalikan fokus pada pemadaman dan perlindungan warga. Tanpa langkah tersebut, unggahan kritik ber-engagement tinggi berpeluang menjadi rujukan narasi lanjutan."
        ),
    ]
    return {
        "executiveSummary": executive_summary,
        "keyJudgments": key_judgments,
        "priorityActions": priority_actions,
        "situationOverview": situation,
        "threatAssessment": threat,
        "impactAssessment": impact,
        "outlook": outlook,
        "executiveConclusion": executive_conclusion,
    }


def source_record(post: dict[str, Any]) -> dict[str, Any]:
    engagement = post.get("engagement") or {}
    relevance = post.get("entityRelevance") or {}
    return {
        "datasetPostId": post.get("datasetPostId"),
        "platform": post.get("platform"),
        "query": "Haji Isam, Karhutla",
        "matchedQueries": ["Haji Isam", "Karhutla"],
        "author": author_name(post),
        "caption": post.get("caption") or "",
        "url": post.get("sourceUrl") or "",
        "imageUrl": post.get("thumbnailUrl") or "",
        "postedAt": post.get("postedAt") or post.get("collectedAt") or "",
        "likesCount": int(engagement.get("likes") or 0),
        "viewsCount": int(engagement.get("views") or 0),
        "commentsCount": int(engagement.get("comments") or 0),
        "sharesCount": int(engagement.get("shares") or 0),
        "mentionLocation": relevance.get("mentionLocation"),
        "mentionedEntities": relevance.get("mentionedEntities") or [],
        "topComments": [
            {
                "author": item.get("author") or "pengguna",
                "text": item.get("text") or "",
                "likes": int(item.get("likes") or 0),
            }
            for item in positive_top_comments(post)
        ],
    }


def whatsapp_text(data: dict[str, Any], analysis: dict[str, Any], _report_url: str) -> str:
    summary = data["summary"]
    by = summary["byPlatform"]
    social_count = sum(
        by[platform]["entityRelevantPosts"] for platform in ("instagram", "tiktok", "twitter")
    )
    news_count = by["news"]["entityRelevantPosts"]
    return "\n".join(
        [
            "🛡️ *OMEGA | BRIEF INTELIJEN EKSEKUTIF*",
            "*RAHASIA*",
            "",
            "*Topik:* Analisis Haji Isam dalam Isu Karhutla",
            f"*Tanggal:* {generated_wib_label()}",
            f"*Cakupan:* {social_count} postingan media sosial | {news_count} artikel berita",
            "",
            "━━━━━━━━━━━━━━━━━━",
            "*RINGKASAN EKSEKUTIF*",
            "━━━━━━━━━━━━━━━━━━",
            "",
            " ".join(analysis["executiveSummary"]),
            analysis["impactAssessment"],
            analysis["outlook"],
            "",
            "*TEMUAN UTAMA*",
            *[f"{index}. {item}" for index, item in enumerate(analysis["keyJudgments"], 1)],
            "",
            "*FRAMING UTAMA*",
            f"Framing utama: {analysis['impactAssessment']}",
            "",
            "*TINDAKAN PRIORITAS*",
            *[f"{index}. {item}" for index, item in enumerate(analysis["priorityActions"], 1)],
            "",
            "_OMEGA - Executive Intelligence_",
        ]
    )


def api_payload(data: dict[str, Any], analysis: dict[str, Any], whatsapp: str) -> dict[str, Any]:
    sources = [source_record(post) for post in data["entityRelevantPosts"]]
    summary = data["summary"]
    source_overview = [
        f"Korpus Karhutla: {summary['allKarhutlaPosts']} postingan terdeduplikasi dan {summary['allStoredComments']} komentar tersimpan.",
        f"Subset entitas: {summary['entityRelevantPosts']} postingan dan {summary['entityStoredComments']} komentar tersimpan.",
        "Cakupan platform: Instagram 18, TikTok 9, Twitter/X 6, dan News 5 postingan terkait entitas.",
    ]
    issues = [
        "Ketidakjelasan perbedaan antara dukungan operasional, mandat informal, dan posisi koordinator formal.",
        "Kritik mengenai potensi konflik kepentingan karena profil bisnis Haji Isam dikaitkan dengan sawit, tambang, dan penggunaan lahan.",
        "Risiko pergeseran fokus publik dari penanggulangan kebakaran menuju polemik figur dan tata kelola.",
    ]
    findings = analysis["keyJudgments"]
    content = {
        "summary": analysis["executiveSummary"],
        "aiAnalysis": {
            "summary": analysis["executiveSummary"],
            "sourceOverview": source_overview,
            "controversialCommentInsights": [
                "Komentar ber-like tertinggi dicantumkan per posting pada Dataset Pantau Harian dan lampiran PDF; kutipan dibaca sebagai opini pengguna, bukan fakta terverifikasi."
            ],
            "issues": issues,
            "findings": findings,
            "sentiment": "Campuran - dukungan operasional, kritik tata kelola, dan klarifikasi resmi",
            "recommendations": analysis["priorityActions"],
            "sourceCount": len(sources),
            "failedJobs": 0,
            "pendingJobs": 0,
            "model": "OMEGA curated Dataset Center analysis",
            "generatedAt": datetime.now().astimezone().isoformat(),
            "degraded": False,
            "providerWarning": None,
        },
        "intelligenceAnalysis": {
            "executiveSummary": analysis["executiveSummary"],
            "situationOverview": analysis["situationOverview"],
            "impactAssessment": analysis["impactAssessment"],
            "outlook": analysis["outlook"],
            "keyJudgments": analysis["keyJudgments"],
            "threatAssessment": analysis["threatAssessment"],
            "actorsAndNarratives": [
                "Pemerintah dan Istana: klarifikasi status serta akuntabilitas penanganan.",
                "Haji Isam/Andi Syamsuddin Arsyad: figur yang dikaitkan dengan bantuan operasional dan klaim mandat.",
                "Media dan pengguna sosial: menyebarkan klarifikasi, dukungan, serta kritik konflik kepentingan.",
            ],
            "indicators": [
                "Pernyataan resmi baru mengenai struktur komando penanganan Karhutla.",
                "Perubahan volume kritik pada unggahan Twitter/X ber-engagement tinggi.",
                "Publikasi hasil operasional bantuan pompa dan perkembangan titik api.",
            ],
            "intelligenceGaps": [
                "Dokumen penugasan formal dan pembagian kewenangan belum tampak pada korpus.",
                "Dampak bantuan operasional terhadap pengendalian titik api belum dapat diukur dari postingan saja.",
            ],
            "recommendations": analysis["priorityActions"],
            "priorityActions": analysis["priorityActions"],
            "confidence": "Sedang - kuat untuk pemetaan narasi, terbatas untuk verifikasi keputusan kelembagaan",
            "sourceCount": len(sources),
            "failedJobs": 0,
            "pendingJobs": 0,
            "model": "OMEGA curated Dataset Center analysis",
            "generatedAt": datetime.now().astimezone().isoformat(),
            "degraded": False,
            "providerWarning": None,
        },
        "whatsappSummary": whatsapp,
        "aiStatus": {
            "degraded": False,
            "models": ["OMEGA curated Dataset Center analysis"],
            "providerWarnings": [],
        },
        "processingMetrics": {
            "queuedAt": None,
            "reportStartedAt": datetime.now().astimezone().isoformat(),
            "reportFinishedAt": datetime.now().astimezone().isoformat(),
            "analysisDurationMs": 0,
            "totalDurationMs": 0,
        },
        "scraping": {
            "source": "scheduler",
            "schedulerId": "cmt5yts7b00ykpq0nqt78jrkj",
            "schedulerExecutionId": "cmt5yu7tr00ywpq0n419il760",
            "mode": "keyword",
            "context": "Analisis Haji Isam (Andi Syamsuddin Arsyad) dalam topik Karhutla, 17-23 Agustus 2026.",
            "queries": ["Haji Isam", "Andi Syamsuddin Arsyad", "Jhonlin", "Karhutla"],
            "dateFrom": "2026-08-17",
            "dateTo": "2026-08-23",
        },
        "datasetAudit": data["summary"],
        "sources": sources,
    }
    return {
        "investigationId": "cmsa2l9e600zf9zwgrmmeue7p",
        "title": "Analisis Haji Isam dalam Isu Karhutla - 17-23 Agustus 2026",
        "content": content,
    }


def write_markdown(data: dict[str, Any], analysis: dict[str, Any], output: Path) -> None:
    summary = data["summary"]
    lines = [
        "# LAPORAN OSINT",
        "",
        "## Analisis Haji Isam (Andi Syamsuddin Arsyad) dalam Isu Karhutla",
        "",
        "| | |",
        "| --- | --- |",
        "| **Periode** | 17-23 Agustus 2026 |",
        f"| **Korpus Karhutla** | {summary['allKarhutlaPosts']} postingan terdeduplikasi |",
        f"| **Terkait entitas** | {summary['entityRelevantPosts']} postingan |",
        f"| **Komentar tersimpan** | {summary['entityStoredComments']} pada sumber entitas |",
        "| **Klasifikasi** | Analitis internal - klaim sumber dibedakan dari fakta terverifikasi |",
        "",
        "## 1. Ringkasan Eksekutif",
        "",
        *analysis["executiveSummary"],
        "",
        "## 2. Penilaian Kunci",
        "",
        *[f"- {item}" for item in analysis["keyJudgments"]],
        "",
        "## 3. Tindakan Prioritas",
        "",
        *[f"{index}. {item}" for index, item in enumerate(analysis["priorityActions"], 1)],
        "",
        "## 4. Daftar Sumber Terkait Entitas",
        "",
    ]
    for index, post in enumerate(data["entityRelevantPosts"], 1):
        eng = post["engagement"]
        lines.extend(
            [
                f"### S-{index:02d} - {platform_name(post['platform'])} - {author_name(post)}",
                "",
                f"- **URL:** {post.get('sourceUrl') or '-'}",
                f"- **Waktu:** {local_time(post.get('postedAt'))}",
                f"- **Lokasi penyebutan:** {post['entityRelevance']['mentionLocation']}",
                f"- **Engagement:** {number(eng['likes'])} likes; {number(eng['comments'])} komentar; {number(eng['views'])} views; {number(eng['shares'])} shares",
                f"- **Caption:** {clean(post.get('caption'))}",
                "",
                "**Komentar teratas berdasarkan like:**",
                "",
            ]
        )
        top_comments = positive_top_comments(post)
        if top_comments:
            lines.extend(
                [
                    f"- {item.get('author') or 'pengguna'} ({number(item.get('likes'))} likes): {clean(item.get('text'))}"
                    for item in top_comments
                ]
            )
        else:
            lines.pop()
            lines.pop()
        lines.append("")
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text("\n".join(lines).strip() + "\n", encoding="utf-8")


def build_pdf(data: dict[str, Any], analysis: dict[str, Any], output: Path) -> None:
    style = styles()
    output.parent.mkdir(parents=True, exist_ok=True)
    doc = BaseDocTemplate(
        str(output),
        pagesize=A4,
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        topMargin=17 * mm,
        bottomMargin=19 * mm,
        title="Analisis Haji Isam dalam Isu Karhutla",
        author="O.M.E.G.A",
    )
    frame = Frame(doc.leftMargin, doc.bottomMargin, doc.width, doc.height, id="normal")
    doc.addPageTemplates([PageTemplate(id="report", frames=[frame], onPage=page_decorator)])
    story: list[Any] = []
    summary = data["summary"]

    story.append(Spacer(1, 12 * mm))
    story.append(Paragraph("O.M.E.G.A", ParagraphStyle("badge", parent=style["body"], fontName=BOLD_FONT, fontSize=10, textColor=colors.white, backColor=INK, borderPadding=6, alignment=TA_CENTER)))
    story.append(Spacer(1, 12 * mm))
    story.append(Paragraph("Analisis Haji Isam dalam Isu Karhutla", style["cover"]))
    story.append(Paragraph("Andi Syamsuddin Arsyad - Kebakaran Hutan dan Lahan", style["subtitle"]))
    story.append(Spacer(1, 8 * mm))
    cover_rows = [
        ["Periode", "17-23 Agustus 2026 (WIB)"],
        ["Korpus", f"{summary['allKarhutlaPosts']} postingan Karhutla terdeduplikasi"],
        ["Subset entitas", f"{summary['entityRelevantPosts']} postingan; {summary['entityStoredComments']} komentar tersimpan"],
        ["Platform", "Instagram, TikTok, Twitter/X, News"],
        ["Sumber data", "Dataset Center O.M.E.G.A"],
    ]
    table = Table([[Paragraph(esc(a), style["small"]), Paragraph(esc(b), style["body"])] for a, b in cover_rows], colWidths=[38 * mm, 130 * mm])
    table.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.4, LINE), ("BACKGROUND", (0, 0), (0, -1), PALE_BLUE), ("VALIGN", (0, 0), (-1, -1), "TOP"), ("PADDING", (0, 0), (-1, -1), 6)]))
    story.append(table)
    story.append(PageBreak())

    heading(story, style, "Ringkasan Eksekutif")
    for paragraph in analysis["executiveSummary"]:
        story.append(Paragraph(esc(paragraph), style["body"]))
    heading(story, style, "Cakupan Dataset")
    story.append(metric_table(style, [("KARHUTLA", summary["allKarhutlaPosts"]), ("ENTITAS", summary["entityRelevantPosts"]), ("KOMENTAR", summary["entityStoredComments"]), ("PLATFORM", 4)]))
    story.append(Spacer(1, 5 * mm))
    platform_rows = [["Platform", "Karhutla", "Terkait entitas", "Caption", "Komentar saja", "Komentar tersimpan"]]
    for platform in ("instagram", "tiktok", "twitter", "news"):
        item = summary["byPlatform"][platform]
        platform_rows.append([platform_name(platform), item["allKarhutlaPosts"], item["entityRelevantPosts"], item["captionMentions"], item["commentOnlyMentions"], item["storedComments"]])
    pt = Table([[Paragraph(esc(cell), style["small"]) for cell in row] for row in platform_rows], colWidths=[28 * mm, 24 * mm, 27 * mm, 22 * mm, 27 * mm, 34 * mm], repeatRows=1)
    pt.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), INK), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white), ("GRID", (0, 0), (-1, -1), 0.35, LINE), ("VALIGN", (0, 0), (-1, -1), "TOP"), ("PADDING", (0, 0), (-1, -1), 5)]))
    story.append(pt)

    heading(story, style, "Penilaian Intelijen")
    heading(story, style, "Gambaran Situasi", 2)
    story.append(Paragraph(esc(analysis["situationOverview"]), style["body"]))
    heading(story, style, "Penilaian Kunci", 2)
    bullets(story, style, analysis["keyJudgments"])
    heading(story, style, "Ancaman dan Dampak", 2)
    story.append(Paragraph(esc(analysis["threatAssessment"]), style["body"]))
    story.append(Paragraph(esc(analysis["impactAssessment"]), style["body"]))
    heading(story, style, "Proyeksi", 2)
    story.append(Paragraph(esc(analysis["outlook"]), style["body"]))

    heading(story, style, "Tindakan Prioritas")
    for index, action in enumerate(analysis["priorityActions"], 1):
        story.append(Paragraph(f"<b>{index}.</b> {esc(action)}", style["body"]))
    story.append(PageBreak())

    heading(story, style, "Postingan Terkait Entitas dengan Engagement Tertinggi")
    story.append(Paragraph("Ranking menggunakan likes + 2 x komentar + 3 x shares. Views ditampilkan terpisah. News tidak memiliki metrik engagement tersimpan dan diurutkan menurut relevansi/kemutakhiran.", style["small"]))
    rank_rows = [["Platform", "Akun/Sumber", "Lokasi sebutan", "Likes", "Komentar", "Views", "Shares"]]
    for platform in ("instagram", "tiktok", "twitter", "news"):
        for post in data["rankings"]["topEntityEngagementByPlatform"][platform][:10]:
            eng = post["engagement"]
            rank_rows.append([platform_name(platform), author_name(post), mention_label(post["entityRelevance"]["mentionLocation"]), number(eng["likes"]), number(eng["comments"]), number(eng["views"]), number(eng["shares"])])
    rt = Table([[Paragraph(esc(cell), style["small"]) for cell in row] for row in rank_rows], colWidths=[20 * mm, 39 * mm, 27 * mm, 19 * mm, 20 * mm, 22 * mm, 19 * mm], repeatRows=1)
    rt.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), INK), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white), ("GRID", (0, 0), (-1, -1), 0.3, LINE), ("VALIGN", (0, 0), (-1, -1), "TOP"), ("PADDING", (0, 0), (-1, -1), 4), ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")])]))
    story.append(rt)

    for platform in ("instagram", "tiktok", "twitter", "news"):
        platform_posts = [post for post in data["entityRelevantPosts"] if post["platform"] == platform]
        story.append(PageBreak())
        heading(story, style, f"Lampiran Sumber - {platform_name(platform)}")
        story.append(Paragraph(f"{len(platform_posts)} postingan terkait entitas. Caption ditampilkan lengkap; komentar maksimum 10 per posting berdasarkan like tersimpan.", style["small"]))
        for index, post in enumerate(platform_posts, 1):
            eng = post["engagement"]
            relevance = post["entityRelevance"]
            story.append(Spacer(1, 3 * mm))
            story.append(Paragraph(f"{platform_name(platform)[:3].upper()}-{index:02d} - {esc(author_name(post))}", style["sourceTitle"]))
            meta = (
                f"Waktu: {local_time(post.get('postedAt'))} | Lokasi penyebutan: {mention_label(relevance.get('mentionLocation'))} | "
                f"Likes {number(eng['likes'])} | Komentar {number(eng['comments'])} | Views {number(eng['views'])} | Shares {number(eng['shares'])}"
            )
            story.append(Paragraph(esc(meta), style["small"]))
            url = clean(post.get("sourceUrl"))
            if url:
                safe_url = html.escape(url, quote=True)
                story.append(Paragraph(f'<link href="{safe_url}" color="#175CD3">Buka sumber asli</link>', style["link"]))
            story.append(Paragraph("<b>Caption</b>", style["body"]))
            story.append(Paragraph(esc(post.get("caption") or "Caption tidak tersedia"), style["body"]))
            top_comments = positive_top_comments(post)
            if top_comments:
                story.append(Paragraph("<b>Komentar teratas berdasarkan like</b>", style["body"]))
                for rank, comment in enumerate(top_comments, 1):
                    story.append(Paragraph(f"{rank}. <b>{esc(comment.get('author') or 'pengguna')}</b> ({number(comment.get('likes'))} likes): {esc(comment.get('text'))}", style["small"]))
            story.append(HRFlowable(width="100%", thickness=0.35, color=LINE, spaceBefore=5, spaceAfter=3))

    story.append(PageBreak())
    heading(story, style, "Metodologi dan Batas Interpretasi")
    bullets(story, style, [
        "Periode data 17-23 Agustus 2026 dalam zona waktu Asia/Jakarta.",
        "Posting dideduplikasi berdasarkan platform dan URL ternormalisasi/ID eksternal.",
        "Korpus utama mencakup master topic Karhutla atau caption yang menyebut Karhutla, kebakaran hutan, atau kebakaran lahan.",
        "Subset entitas mencakup penyebutan Haji Isam, Andi Syamsuddin Arsyad/varian nama, atau Jhonlin pada caption maupun komentar.",
        "Top komentar dibatasi maksimum 10 per posting, hanya menampilkan komentar dengan like di atas 0, dan diurutkan berdasarkan like lalu replies.",
        "Metrik adalah nilai terakhir yang tersimpan saat pengumpulan; angka dapat berubah pada platform sumber.",
        "Kutipan dan klaim pengguna diperlakukan sebagai narasi publik, bukan penetapan fakta hukum atau keputusan kelembagaan.",
    ])
    heading(story, style, "Kesimpulan Eksekutif")
    for paragraph in analysis["executiveConclusion"]:
        story.append(Paragraph(esc(paragraph), style["body"]))
    doc.build(story)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dataset", default="output/dataset-center-karhutla-haji-isam-17-23-agustus-2026.json")
    parser.add_argument("--pdf", default="output/pdf/laporan-final-haji-isam-karhutla-17-23-agustus-2026.pdf")
    parser.add_argument("--markdown", default="output/laporan-haji-isam-karhutla-17-23-agustus-2026.md")
    parser.add_argument("--whatsapp", default="output/pdf/whatsapp-haji-isam-karhutla-17-23-agustus-2026.txt")
    parser.add_argument("--api-payload", default="output/report-haji-isam-karhutla-asmorostudio.json")
    parser.add_argument("--report-url", default="https://asmorostudio.my.id/schedulers/cmt5yts7b00ykpq0nqt78jrkj/analysis?execution=cmt5yu7tr00ywpq0n419il760")
    args = parser.parse_args()
    data = json.loads(Path(args.dataset).read_text(encoding="utf-8"))
    analysis = analysis_content(data)
    whatsapp = whatsapp_text(data, analysis, args.report_url)
    payload = api_payload(data, analysis, whatsapp)
    build_pdf(data, analysis, Path(args.pdf))
    write_markdown(data, analysis, Path(args.markdown))
    Path(args.whatsapp).parent.mkdir(parents=True, exist_ok=True)
    Path(args.whatsapp).write_text(whatsapp + "\n", encoding="utf-8")
    Path(args.api_payload).write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"pdf": args.pdf, "markdown": args.markdown, "whatsapp": args.whatsapp, "apiPayload": args.api_payload}, ensure_ascii=False))


if __name__ == "__main__":
    main()
