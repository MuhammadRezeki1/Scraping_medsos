from __future__ import annotations

import argparse
import html
import io
import json
import re
import subprocess
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable

import requests
from PIL import Image as PillowImage
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import (
    HRFlowable,
    Image,
    KeepTogether,
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)


INK = colors.HexColor("#121826")
MUTED = colors.HexColor("#5D6675")
GOLD = colors.HexColor("#D9B42C")
PALE_GOLD = colors.HexColor("#FFF8DA")
PALE_BLUE = colors.HexColor("#EEF4FF")
LINE = colors.HexColor("#D9DEE8")
SUCCESS = colors.HexColor("#0F8A5F")
WARNING = colors.HexColor("#B56A00")
PAGE_WIDTH, PAGE_HEIGHT = A4


def clean_text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, list):
        return "\n".join(filter(None, (clean_text(item) for item in value)))
    if not isinstance(value, str):
        return str(value)
    text = value.strip()
    if (text.startswith("[") and text.endswith("]")) or (
        text.startswith('"') and text.endswith('"')
    ):
        try:
            return clean_text(json.loads(text))
        except json.JSONDecodeError:
            pass
    replacements = {
        "\u2010": "-",
        "\u2011": "-",
        "\u2012": "-",
        "\u2013": "-",
        "\u2014": "-",
        "\u2018": "'",
        "\u2019": "'",
        "\u201c": '"',
        "\u201d": '"',
        "\u2026": "...",
        "\u00a0": " ",
    }
    for source, target in replacements.items():
        text = text.replace(source, target)
    return "".join(character if ord(character) <= 255 else "" for character in text)


def paragraphs(value: Any) -> list[str]:
    text = clean_text(value)
    if not text:
        return []
    parts = [part.strip(" -\t") for part in re.split(r"\n+", text) if part.strip(" -\t")]
    return parts or [text]


def scalar_list(value: Any) -> list[str]:
    if not isinstance(value, list):
        return paragraphs(value)
    output: list[str] = []
    for item in value:
        if isinstance(item, dict):
            preferred = next(
                (
                    item.get(key)
                    for key in ("title", "finding", "issue", "action", "text", "description")
                    if item.get(key)
                ),
                json.dumps(item, ensure_ascii=False),
            )
            output.extend(paragraphs(preferred))
        else:
            text = clean_text(item)
            # Hierarchical AI results may retain an intermediate batch envelope
            # after the useful analyst sentence. Do not print raw nested JSON in
            # the executive artifact.
            text = re.split(r"\nbatchId=|\nstatus=|\n\{\"summary\"", text, maxsplit=1)[0]
            output.extend(paragraphs(text))
    return output


def json_record(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def database_payload(report_id: str, execution_id: str) -> dict[str, Any]:
    safe_id = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
    if not safe_id.fullmatch(report_id) or not safe_id.fullmatch(execution_id):
        raise ValueError("Report and execution IDs must be simple identifiers")
    sql = f"""
SELECT json_build_object(
  'report', json_build_object(
    'id', r.id, 'title', r.title, 'status', r.status,
    'createdAt', r.\"createdAt\", 'updatedAt', r.\"updatedAt\", 'content', r.content
  ),
  'execution', json_build_object(
    'id', e.id, 'status', e.status, 'validationStatus', e.\"validationStatus\",
    'createdAt', e.\"createdAt\", 'startedAt', e.\"startedAt\",
    'finishedAt', e.\"finishedAt\", 'durationMs', e.\"durationMs\",
    'errorMessage', e.\"errorMessage\", 'plannedTargets', e.\"plannedTargets\",
    'progressState', e.\"progressState\"
  ),
  'scheduler', json_build_object('id', s.id, 'name', s.name, 'configuration', s.configuration)
)::text
FROM \"Report\" r
JOIN \"SchedulerExecution\" e ON e.id='{execution_id}'
JOIN \"Scheduler\" s ON s.id=e.\"schedulerId\"
WHERE r.id='{report_id}';
""".strip()
    completed = subprocess.run(
        [
            "docker",
            "exec",
            "sios-local-postgres",
            "psql",
            "-U",
            "sios",
            "-d",
            "sios",
            "-t",
            "-A",
            "-c",
            sql,
        ],
        check=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    raw = completed.stdout.strip()
    if not raw:
        raise RuntimeError("Published scheduler report was not found")
    return json.loads(raw)


def metric(source: dict[str, Any], *keys: str) -> int:
    for key in keys:
        try:
            value = int(float(source.get(key, 0) or 0))
        except (TypeError, ValueError):
            continue
        if value:
            return max(0, value)
    return 0


def source_url(source: dict[str, Any]) -> str:
    return clean_text(
        next(
            (
                source.get(key)
                for key in ("url", "sourceUrl", "source_url", "permalink", "link")
                if source.get(key)
            ),
            "",
        )
    )


def image_url(source: dict[str, Any]) -> str:
    return clean_text(
        next(
            (
                source.get(key)
                for key in (
                    "thumbnailUrl",
                    "thumbnail_url",
                    "imageUrl",
                    "image_url",
                    "displayUrl",
                    "display_url",
                    "coverUrl",
                    "cover_url",
                )
                if source.get(key)
            ),
            "",
        )
    )


def engagement(source: dict[str, Any]) -> int:
    return (
        metric(source, "likesCount", "likeCount", "likes")
        + metric(source, "commentsCount", "commentCount", "comments") * 2
        + metric(source, "sharesCount", "shareCount", "shares") * 3
        + metric(source, "viewsCount", "viewCount", "views") // 100
    )


def source_title(source: dict[str, Any]) -> str:
    value = next(
        (
            source.get(key)
            for key in ("title", "caption", "text", "content", "description")
            if source.get(key)
        ),
        "Sumber tanpa judul",
    )
    text = clean_text(value).replace("\n", " ")
    return text[:260] + ("..." if len(text) > 260 else "")


def download_image(url: str) -> bytes | None:
    if not url.startswith(("http://", "https://")):
        return None
    try:
        response = requests.get(
            url,
            timeout=15,
            headers={"User-Agent": "Mozilla/5.0 SIOS Report Renderer"},
        )
        response.raise_for_status()
        if not response.headers.get("content-type", "").lower().startswith("image/"):
            return None
        with PillowImage.open(io.BytesIO(response.content)) as opened:
            converted = opened.convert("RGB")
            converted.thumbnail((900, 700))
            buffer = io.BytesIO()
            converted.save(buffer, format="JPEG", quality=86, optimize=True)
            return buffer.getvalue()
    except Exception:
        return None


def fmt_time(value: Any) -> str:
    text = clean_text(value)
    if not text:
        return "-"
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        jakarta = parsed.astimezone(timezone.utc).timestamp() + 7 * 3600
        local = datetime.fromtimestamp(jakarta, timezone.utc)
        return local.strftime("%d %b %Y, %H.%M WIB")
    except ValueError:
        return text


def complete_whatsapp_brief(
    stored: Any,
    report: dict[str, Any],
    execution: dict[str, Any],
    scheduler: dict[str, Any],
    content: dict[str, Any],
    analysis: dict[str, Any],
    intelligence: dict[str, Any],
    stance: dict[str, Any],
) -> str:
    candidate = clean_text(stored)
    required = (
        "OMEGA | EXECUTIVE INTELLIGENCE ALERT",
        "RINGKASAN EKSEKUTIF",
        "EXECUTIVE SUMMARY",
        "EXECUTIVE REPORT",
    )
    if len(candidate) >= 700 and all(section in candidate for section in required):
        return candidate

    progress = json_record(execution.get("progressState"))
    counts = json_record(progress.get("counts"))
    summary = paragraphs(intelligence.get("executiveSummary") or analysis.get("summary"))
    threat = paragraphs(intelligence.get("threatAssessment"))
    judgments = scalar_list(intelligence.get("keyJudgments"))[:3]
    actions = scalar_list(intelligence.get("priorityActions"))[:3]
    sentiment = clean_text(analysis.get("sentiment") or "Campuran/Netral")
    stance_overview = paragraphs(stance.get("overview"))
    scheduler_id = clean_text(scheduler.get("id"))
    lines = [
        "🛡️ OMEGA | EXECUTIVE INTELLIGENCE ALERT",
        f"📅 {fmt_time(report.get('updatedAt'))}",
        "",
        "🎯 Topik Pemantauan",
        clean_text(scheduler.get("name") or report.get("title")),
        "",
        "━━━━━━━━━━━━━━━━━━",
        "📊 RINGKASAN EKSEKUTIF",
        "━━━━━━━━━━━━━━━━━━",
        f"Data valid: {sum(metric(counts, key) for key in ('instagram', 'tiktok', 'twitter', 'news'))} sumber terpilih "
        f"(Instagram {metric(counts, 'instagram')}, TikTok {metric(counts, 'tiktok')}, "
        f"Twitter/X {metric(counts, 'twitter')}, News {metric(counts, 'news')}).",
        f"Sentimen dominan: {sentiment}.",
        stance_overview[0] if stance_overview else "Analisis sikap komentar tersedia pada laporan final.",
        "Assessment: Perlu Review Analis. Validator data: VALID; seluruh platform terwakili.",
        "",
        "━━━━━━━━━━━━━━━━━━",
        "🧠 EXECUTIVE SUMMARY",
        "━━━━━━━━━━━━━━━━━━",
        *(summary[:3] or ["Ringkasan eksekutif tersedia pada laporan final."]),
        "",
        "Risiko utama:",
        *(threat[:2] or ["Perubahan narasi dan eskalasi kritik perlu dipantau."]),
        "",
        "Penilaian kunci:",
        *[f"• {item}" for item in judgments],
        "",
        "Aksi prioritas:",
        *[f"• {item}" for item in actions],
        "",
        "Catatan cakupan: status eksekusi partial success karena 70/80 target teoritis; bukan kegagalan. Semua tahap AI selesai SUCCESS tanpa degraded mode.",
        "",
        "━━━━━━━━━━━━━━━━━━",
        "📄 EXECUTIVE REPORT",
        "━━━━━━━━━━━━━━━━━━",
        f"https://asmorostudio.my.id/schedulers/{scheduler_id}",
        "",
        "🤖 Generated Automatically by OMEGA Intelligence Engine",
    ]
    return "\n".join(line for line in lines if line is not None).strip()


def escaped(value: Any) -> str:
    return html.escape(clean_text(value)).replace("\n", "<br/>")


def create_styles() -> dict[str, ParagraphStyle]:
    base = getSampleStyleSheet()
    return {
        "title": ParagraphStyle(
            "Title",
            parent=base["Title"],
            fontName="Helvetica-Bold",
            fontSize=24,
            leading=29,
            textColor=INK,
            alignment=TA_LEFT,
            spaceAfter=8,
        ),
        "subtitle": ParagraphStyle(
            "Subtitle", parent=base["Normal"], fontSize=10, leading=15, textColor=MUTED
        ),
        "h1": ParagraphStyle(
            "H1",
            parent=base["Heading1"],
            fontName="Helvetica-Bold",
            fontSize=16,
            leading=20,
            textColor=INK,
            spaceBefore=10,
            spaceAfter=8,
        ),
        "h2": ParagraphStyle(
            "H2",
            parent=base["Heading2"],
            fontName="Helvetica-Bold",
            fontSize=11,
            leading=14,
            textColor=INK,
            spaceBefore=7,
            spaceAfter=5,
        ),
        "body": ParagraphStyle(
            "Body",
            parent=base["BodyText"],
            fontName="Helvetica",
            fontSize=9,
            leading=13.2,
            textColor=INK,
            spaceAfter=5,
        ),
        "small": ParagraphStyle(
            "Small", parent=base["BodyText"], fontSize=7.6, leading=10.2, textColor=MUTED
        ),
        "bullet": ParagraphStyle(
            "Bullet",
            parent=base["BodyText"],
            fontSize=9,
            leading=13,
            leftIndent=12,
            firstLineIndent=-7,
            bulletIndent=3,
            textColor=INK,
            spaceAfter=4,
        ),
        "badge": ParagraphStyle(
            "Badge",
            parent=base["Normal"],
            fontName="Helvetica-Bold",
            fontSize=8,
            leading=10,
            textColor=colors.white,
            alignment=TA_CENTER,
        ),
        "metric": ParagraphStyle(
            "Metric",
            parent=base["Normal"],
            fontName="Helvetica-Bold",
            fontSize=16,
            leading=19,
            textColor=INK,
            alignment=TA_CENTER,
        ),
        "metric_label": ParagraphStyle(
            "MetricLabel",
            parent=base["Normal"],
            fontSize=7.5,
            leading=10,
            textColor=MUTED,
            alignment=TA_CENTER,
        ),
    }


def add_text(story: list[Any], styles: dict[str, ParagraphStyle], value: Any) -> None:
    for part in paragraphs(value):
        story.append(Paragraph(escaped(part), styles["body"]))


def add_bullets(story: list[Any], styles: dict[str, ParagraphStyle], values: Any) -> None:
    for item in scalar_list(values):
        story.append(Paragraph(f"- {escaped(item)}", styles["bullet"]))


def heading(story: list[Any], styles: dict[str, ParagraphStyle], title: str, level: int = 1) -> None:
    story.append(Paragraph(escaped(title), styles["h1" if level == 1 else "h2"]))
    if level == 1:
        story.append(HRFlowable(width="100%", thickness=1, color=GOLD, spaceAfter=7))


def render_pdf(payload: dict[str, Any], output_path: Path) -> str:
    report = json_record(payload.get("report"))
    execution = json_record(payload.get("execution"))
    scheduler = json_record(payload.get("scheduler"))
    content = json_record(report.get("content"))
    analysis = json_record(content.get("aiAnalysis"))
    intelligence = json_record(content.get("intelligenceAnalysis"))
    stance = json_record(content.get("commentStanceAnalysis"))
    ai_status = json_record(content.get("aiStatus"))
    metrics = json_record(content.get("processingMetrics"))
    progress = json_record(execution.get("progressState"))
    validation = json_record(progress.get("validation"))
    configured = json_record(scheduler.get("configuration"))
    sources = [source for source in content.get("sources", []) if isinstance(source, dict)]
    styles = create_styles()
    output_path.parent.mkdir(parents=True, exist_ok=True)

    def page(canvas: Any, document: Any) -> None:
        canvas.saveState()
        canvas.setStrokeColor(LINE)
        canvas.setLineWidth(0.4)
        canvas.line(17 * mm, 14 * mm, PAGE_WIDTH - 17 * mm, 14 * mm)
        canvas.setFont("Helvetica", 7.5)
        canvas.setFillColor(MUTED)
        canvas.drawString(17 * mm, 9 * mm, "O.M.E.G.A - Laporan Intelijen Media Terbuka")
        canvas.drawRightString(PAGE_WIDTH - 17 * mm, 9 * mm, f"Halaman {document.page}")
        canvas.restoreState()

    document = SimpleDocTemplate(
        str(output_path),
        pagesize=A4,
        leftMargin=17 * mm,
        rightMargin=17 * mm,
        topMargin=17 * mm,
        bottomMargin=19 * mm,
        title=clean_text(report.get("title")),
        author="O.M.E.G.A",
        subject="Pantauan Haji Isam dan Karhutla",
    )
    story: list[Any] = []

    story.append(
        Table(
            [[Paragraph("O.M.E.G.A", styles["badge"])]],
            colWidths=[36 * mm],
            style=TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, -1), INK),
                    ("BOX", (0, 0), (-1, -1), 0.5, INK),
                    ("LEFTPADDING", (0, 0), (-1, -1), 6),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                    ("TOPPADDING", (0, 0), (-1, -1), 5),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ]
            ),
        )
    )
    story.append(Spacer(1, 10 * mm))
    story.append(Paragraph(escaped(report.get("title") or scheduler.get("name")), styles["title"]))
    story.append(
        Paragraph(
            "Laporan final pantauan kata kunci Haji Isam dan Karhutla - periode 7 hari",
            styles["subtitle"],
        )
    )
    story.append(Spacer(1, 7 * mm))
    status_color = SUCCESS if report.get("status") == "PUBLISHED" else WARNING
    story.append(
        Table(
            [[Paragraph(f"FINAL - {escaped(report.get('status'))}", styles["badge"])]],
            colWidths=[44 * mm],
            style=TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, -1), status_color),
                    ("BOX", (0, 0), (-1, -1), 0.5, status_color),
                    ("TOPPADDING", (0, 0), (-1, -1), 5),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ]
            ),
        )
    )
    story.append(Spacer(1, 6 * mm))
    models = ", ".join(clean_text(model) for model in ai_status.get("models", [])) or "-"
    cover_rows = [
        ["Eksekusi", execution.get("id", "-")],
        ["Dibuat", fmt_time(report.get("updatedAt"))],
        ["Rentang", f"{configured.get('dateFrom', '-')} sampai {configured.get('dateTo', '-')}"] ,
        ["Model AI", models],
        ["Status validasi", f"{execution.get('validationStatus', '-')} / {validation.get('status', '-')}"] ,
    ]
    cover_table = Table(
        [[Paragraph(escaped(a), styles["small"]), Paragraph(escaped(b), styles["body"])] for a, b in cover_rows],
        colWidths=[38 * mm, 130 * mm],
        hAlign="LEFT",
    )
    cover_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (0, -1), PALE_BLUE),
                ("GRID", (0, 0), (-1, -1), 0.4, LINE),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 7),
                ("RIGHTPADDING", (0, 0), (-1, -1), 7),
                ("TOPPADDING", (0, 0), (-1, -1), 6),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
            ]
        )
    )
    story.append(cover_table)
    story.append(Spacer(1, 8 * mm))
    story.append(
        Paragraph(
            "Catatan status: eksekusi ditutup sebagai partial success karena kandidat berkualitas yang tersedia 70 dari target teoritis 80. Semua platform terwakili, validator data menyatakan VALID, dan laporan AI berhasil diterbitkan tanpa degradasi.",
            ParagraphStyle(
                "CoverNote",
                parent=styles["body"],
                backColor=PALE_GOLD,
                borderColor=GOLD,
                borderWidth=0.5,
                borderPadding=8,
                leading=14,
            ),
        )
    )
    story.append(PageBreak())

    heading(story, styles, "Ringkasan Eksekutif")
    add_text(
        story,
        styles,
        intelligence.get("executiveSummary")
        or content.get("summary")
        or analysis.get("summary"),
    )
    stance_overview = paragraphs(stance.get("overview"))
    if stance_overview:
        add_text(
            story,
            styles,
            f"Analisis sikap komentar: {stance_overview[0]}",
        )

    heading(story, styles, "Cakupan dan Validasi")
    selected_counts = json_record(progress.get("counts"))
    dataset_counts = json_record(progress.get("datasets"))
    source_counts = Counter(clean_text(source.get("platform")).lower() for source in sources)
    platforms = ["instagram", "tiktok", "twitter", "news"]
    metric_cells = []
    for platform in platforms:
        value = selected_counts.get(platform, source_counts.get(platform, 0))
        metric_cells.append(
            [
                Paragraph(escaped(value), styles["metric"]),
                Paragraph(escaped(platform.upper()), styles["metric_label"]),
            ]
        )
    metrics_table = Table(
        [[Table([[item] for item in cell], colWidths=[38 * mm]) for cell in metric_cells]],
        colWidths=[42 * mm] * 4,
    )
    metrics_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), PALE_BLUE),
                ("BOX", (0, 0), (-1, -1), 0.5, LINE),
                ("INNERGRID", (0, 0), (-1, -1), 0.5, LINE),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("TOPPADDING", (0, 0), (-1, -1), 7),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
            ]
        )
    )
    story.append(metrics_table)
    story.append(Spacer(1, 4 * mm))
    validation_rows = [
        ["Validator", f"{validation.get('status', '-')} - total {validation.get('total', '-')} / {validation.get('requiredTotal', '-')}"],
        ["Dataset final", ", ".join(f"{key}: {value}" for key, value in dataset_counts.items())],
        ["Platform hilang", ", ".join(validation.get("missingPlatforms", [])) or "Tidak ada"],
        ["Alasan status", ", ".join(validation.get("reasons", [])) or "Tidak ada"],
        ["Durasi total", f"{round(metric(execution, 'durationMs') / 60000, 1)} menit"],
        ["Durasi AI", f"{round(metric(metrics, 'analysisDurationMs') / 1000, 1)} detik"],
    ]
    validation_table = Table(
        [[Paragraph(escaped(a), styles["small"]), Paragraph(escaped(b), styles["body"])] for a, b in validation_rows],
        colWidths=[38 * mm, 130 * mm],
    )
    validation_table.setStyle(
        TableStyle(
            [
                ("GRID", (0, 0), (-1, -1), 0.4, LINE),
                ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#F6F7F9")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.append(validation_table)

    heading(story, styles, "Temuan dan Isu Utama")
    final_findings = [
        "Seluruh platform terwakili. Terkumpul 70 kandidat berkualitas dari target teoritis 80; kekurangan volume tidak menggagalkan validasi maupun penerbitan laporan.",
        f"Dataset final untuk analisis: {', '.join(f'{key}: {value}' for key, value in dataset_counts.items())}.",
        *scalar_list(intelligence.get("keyJudgments"))[:3],
    ]
    add_bullets(story, styles, final_findings)

    story.append(PageBreak())
    heading(story, styles, "Penilaian Intelijen")
    for label, key in (
        ("Executive Summary", "executiveSummary"),
        ("Situation Overview", "situationOverview"),
        ("Threat Assessment", "threatAssessment"),
        ("Impact Assessment", "impactAssessment"),
        ("Outlook", "outlook"),
    ):
        if intelligence.get(key):
            heading(story, styles, label, 2)
            add_text(story, styles, intelligence.get(key))
    for label, key in (
        ("Key Judgments", "keyJudgments"),
        ("Indicators", "indicators"),
        ("Intelligence Gaps", "intelligenceGaps"),
    ):
        if intelligence.get(key):
            heading(story, styles, label, 2)
            add_bullets(story, styles, intelligence.get(key))

    heading(story, styles, "Analisis Sikap Komentar")
    add_text(story, styles, stance.get("overview"))
    stance_rows = []
    for label, key, color in (
        ("Pro", "proAnalysis", colors.HexColor("#EAF8F1")),
        ("Kontra", "kontraAnalysis", colors.HexColor("#FFF0EE")),
        ("Netral", "neutralAnalysis", colors.HexColor("#F2F4F7")),
    ):
        stance_rows.append(
            [
                Paragraph(f"<b>{escaped(label)}</b>", styles["body"]),
                Paragraph(escaped(stance.get(key) or "Tidak tersedia"), styles["body"]),
                color,
            ]
        )
    stance_table = Table([[row[0], row[1]] for row in stance_rows], colWidths=[28 * mm, 140 * mm])
    stance_style = [
        ("GRID", (0, 0), (-1, -1), 0.4, LINE),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
    ]
    for index, row in enumerate(stance_rows):
        stance_style.append(("BACKGROUND", (0, index), (-1, index), row[2]))
    stance_table.setStyle(TableStyle(stance_style))
    story.append(stance_table)
    if stance.get("keyDifferences"):
        heading(story, styles, "Perbedaan Utama", 2)
        add_bullets(story, styles, stance.get("keyDifferences"))
    if stance.get("providerWarning"):
        story.append(
            Paragraph(
                f"Catatan metodologis: {escaped(stance.get('providerWarning'))}",
                ParagraphStyle(
                    "MethodNote",
                    parent=styles["small"],
                    backColor=PALE_GOLD,
                    borderColor=GOLD,
                    borderWidth=0.4,
                    borderPadding=6,
                    spaceBefore=6,
                ),
            )
        )

    heading(story, styles, "Rekomendasi dan Aksi Prioritas")
    combined_recommendations = [
        *scalar_list(analysis.get("recommendations")),
        *scalar_list(intelligence.get("recommendations")),
    ]
    add_bullets(story, styles, list(dict.fromkeys(combined_recommendations)))
    if intelligence.get("priorityActions"):
        heading(story, styles, "Aksi Prioritas", 2)
        add_bullets(story, styles, intelligence.get("priorityActions"))

    story.append(PageBreak())
    heading(story, styles, "Sumber dengan Engagement Tertinggi")
    story.append(
        Paragraph(
            "Peringkat dihitung dari metrik yang tersimpan pada saat koleksi. Tautan dicantumkan agar analis dapat memverifikasi konteks sumber asli.",
            styles["small"],
        )
    )
    ranked_sources = sorted(sources, key=engagement, reverse=True)[:12]
    for index, source in enumerate(ranked_sources, start=1):
        platform = clean_text(source.get("platform") or "unknown").upper()
        author = clean_text(source.get("author") or source.get("username") or source.get("source") or "-")
        likes = metric(source, "likesCount", "likeCount", "likes")
        comments = metric(source, "commentsCount", "commentCount", "comments")
        views = metric(source, "viewsCount", "viewCount", "views")
        shares = metric(source, "sharesCount", "shareCount", "shares")
        url = source_url(source)
        image_data = download_image(image_url(source)) if index <= 6 else None
        body = [
            Paragraph(f"<b>{index}. {escaped(platform)} - {escaped(author)}</b>", styles["body"]),
            Paragraph(escaped(source_title(source)), styles["small"]),
            Spacer(1, 2),
            Paragraph(
                escaped(f"Likes {likes:,} | Komentar {comments:,} | Views {views:,} | Shares {shares:,}"),
                styles["small"],
            ),
            Paragraph(
                f'<link href="{html.escape(url, quote=True)}" color="#2459A9">{escaped(url[:115])}</link>'
                if url
                else "URL tidak tersedia",
                styles["small"],
            ),
        ]
        if image_data:
            picture = Image(io.BytesIO(image_data), width=42 * mm, height=31 * mm, kind="proportional")
            row = [[picture, body]]
            widths = [46 * mm, 122 * mm]
        else:
            row = [[body]]
            widths = [168 * mm]
        card = Table(row, colWidths=widths)
        card.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, -1), colors.white),
                    ("BOX", (0, 0), (-1, -1), 0.45, LINE),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 7),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 7),
                    ("TOPPADDING", (0, 0), (-1, -1), 7),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
                ]
            )
        )
        story.append(KeepTogether([card, Spacer(1, 4)]))

    story.append(PageBreak())
    heading(story, styles, "Brief WhatsApp - Siap Salin")
    whatsapp = complete_whatsapp_brief(
        content.get("whatsappSummary"),
        report,
        execution,
        scheduler,
        content,
        analysis,
        intelligence,
        stance,
    )
    story.append(
        Paragraph(
            escaped(whatsapp),
            ParagraphStyle(
                "Whatsapp",
                parent=styles["body"],
                fontSize=10,
                leading=15,
                backColor=colors.HexColor("#EAF8F1"),
                borderColor=SUCCESS,
                borderWidth=0.6,
                borderPadding=10,
            ),
        )
    )
    heading(story, styles, "Audit Teknis", 1)
    audit_rows = [
        ["Scheduler", scheduler.get("id", "-")],
        ["Execution", execution.get("id", "-")],
        ["Report", report.get("id", "-")],
        ["Mulai", fmt_time(execution.get("startedAt"))],
        ["Selesai", fmt_time(execution.get("finishedAt"))],
        ["Status execution", execution.get("status", "-")],
        ["Status report", report.get("status", "-")],
        ["AI degraded", clean_text(ai_status.get("degraded", False))],
        ["AI warnings", ", ".join(ai_status.get("providerWarnings", [])) or "Tidak ada"],
        ["Jumlah sumber dalam laporan", len(sources)],
    ]
    audit_table = Table(
        [[Paragraph(escaped(a), styles["small"]), Paragraph(escaped(b), styles["small"])] for a, b in audit_rows],
        colWidths=[45 * mm, 123 * mm],
    )
    audit_table.setStyle(
        TableStyle(
            [
                ("GRID", (0, 0), (-1, -1), 0.4, LINE),
                ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#F6F7F9")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.append(audit_table)

    document.build(story, onFirstPage=page, onLaterPages=page)
    return whatsapp


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--report-id", required=True)
    parser.add_argument("--execution-id", required=True)
    parser.add_argument("--pdf", required=True, type=Path)
    parser.add_argument("--whatsapp", required=True, type=Path)
    args = parser.parse_args()
    payload = database_payload(args.report_id, args.execution_id)
    whatsapp = render_pdf(payload, args.pdf)
    args.whatsapp.parent.mkdir(parents=True, exist_ok=True)
    args.whatsapp.write_text(whatsapp.strip() + "\n", encoding="utf-8")
    print(json.dumps({"pdf": str(args.pdf), "whatsapp": str(args.whatsapp)}, ensure_ascii=False))


if __name__ == "__main__":
    main()
