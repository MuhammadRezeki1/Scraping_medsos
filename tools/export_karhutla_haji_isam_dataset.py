#!/usr/bin/env python3
"""Export the seven-day Karhutla corpus and Haji Isam entity subset.

The export is sourced directly from Dataset Center in PostgreSQL. It contains
every stored comment for each deduplicated post and a separate top-ten comment
list ordered by like count.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


ENTITY_PATTERN = re.compile(
    r"haji\s+isam|andi\s+syamsuddin\s+arsyad|samsudin\s+andi\s+arsyad|jhonlin",
    re.IGNORECASE,
)


def database_posts(date_from: str, date_to_exclusive: str) -> list[dict[str, Any]]:
    sql = r"""
WITH base AS (
  SELECT
    p.*,
    m.name AS topic,
    k.keyword,
    COALESCE(
      NULLIF(p."normalizedUrl", ''),
      NULLIF(p."sourceUrl", ''),
      p.platform || ':' || p."externalId"
    ) AS dedupe_key
  FROM "DatasetPost" p
  LEFT JOIN "MasterTopic" m ON m.id = p."masterTopicId"
  LEFT JOIN "DatasetKeyword" k ON k.id = p."keywordId"
  WHERE p."workspaceId" = 'primary-intel'
    AND COALESCE(p."postedAt", p."createdAt") >= TIMESTAMPTZ '__DATE_FROM__'
    AND COALESCE(p."postedAt", p."createdAt") < TIMESTAMPTZ '__DATE_TO__'
    AND (
      m.name = 'Karhutla'
      OR lower(p.text) ~ '(karhutla|kebakaran[[:space:]]+(hutan|lahan)|kebakaran hutan dan lahan)'
    )
), unique_posts AS (
  SELECT DISTINCT ON (platform, dedupe_key) *
  FROM base
  ORDER BY platform, dedupe_key, "updatedAt" DESC
)
SELECT COALESCE(json_agg(post_record ORDER BY platform, "postedAt" DESC), '[]'::json)::text
FROM (
  SELECT
    u.platform,
    u."postedAt",
    json_build_object(
      'datasetPostId', u.id,
      'platform', u.platform,
      'externalId', u."externalId",
      'topic', u.topic,
      'keyword', u.keyword,
      'sourceUrl', u."sourceUrl",
      'thumbnailUrl', u."thumbnailUrl",
      'caption', u.text,
      'author', json_build_object(
        'username', u."authorUsername",
        'displayName', u."authorDisplayName",
        'profileUrl', u."authorProfileUrl",
        'verified', u.verified,
        'official', u.official,
        'followerCount', u."followerCount"
      ),
      'postedAt', u."postedAt",
      'collectedAt', u."createdAt",
      'updatedAt', u."updatedAt",
      'engagement', json_build_object(
        'likes', u."likeCount",
        'comments', u."commentCount",
        'views', u."viewCount",
        'shares', u."shareCount",
        'bookmarks', u."bookmarkCount",
        'quotes', u."quoteCount",
        'score', u."likeCount" + (2 * u."commentCount") + (3 * u."shareCount")
      ),
      'storedCommentCount', (
        SELECT count(*) FROM "DatasetComment" c WHERE c."datasetPostId" = u.id
      ),
      'comments', COALESCE((
        SELECT json_agg(json_build_object(
          'commentId', c.id,
          'externalId', c."externalId",
          'author', COALESCE(c."authorUsername", c."authorDisplayName", 'unknown'),
          'text', c.text,
          'likes', c."likeCount",
          'replies', c."replyCount",
          'postedAt', c."postedAt",
          'sentiment', c.sentiment,
          'stance', c.stance
        ) ORDER BY c."likeCount" DESC, c."replyCount" DESC, c."postedAt" DESC NULLS LAST)
        FROM "DatasetComment" c WHERE c."datasetPostId" = u.id
      ), '[]'::json),
      'topComments', COALESCE((
        SELECT json_agg(top_comment)
        FROM (
          SELECT json_build_object(
            'commentId', c.id,
            'externalId', c."externalId",
            'author', COALESCE(c."authorUsername", c."authorDisplayName", 'unknown'),
            'text', c.text,
            'likes', c."likeCount",
            'replies', c."replyCount",
            'postedAt', c."postedAt",
            'sentiment', c.sentiment,
            'stance', c.stance
          ) AS top_comment
          FROM "DatasetComment" c
          WHERE c."datasetPostId" = u.id
          ORDER BY c."likeCount" DESC, c."replyCount" DESC, c."postedAt" DESC NULLS LAST
          LIMIT 10
        ) ranked_comments
      ), '[]'::json)
    ) AS post_record
  FROM unique_posts u
) records;
"""
    safe_date = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$")
    if not safe_date.fullmatch(date_from) or not safe_date.fullmatch(date_to_exclusive):
        raise ValueError("Date boundaries must be ISO-8601 timestamps with an explicit offset")
    sql = sql.replace("__DATE_FROM__", date_from).replace("__DATE_TO__", date_to_exclusive)
    completed = subprocess.run(
        [
            "docker",
            "exec",
            "-i",
            "sios-local-postgres",
            "psql",
            "-U",
            "sios",
            "-d",
            "sios",
            "-t",
            "-A",
        ],
        input=sql,
        text=True,
        encoding="utf-8",
        capture_output=True,
        check=True,
    )
    payload = completed.stdout.strip()
    return json.loads(payload) if payload else []


def text_of(post: dict[str, Any]) -> str:
    comments = "\n".join(str(item.get("text") or "") for item in post.get("comments", []))
    return f"{post.get('caption') or ''}\n{comments}"


def mentioned_entities(post: dict[str, Any]) -> list[str]:
    text = text_of(post).lower()
    entities: list[str] = []
    if re.search(r"haji\s+isam", text):
        entities.append("Haji Isam")
    if re.search(r"andi\s+syamsuddin\s+arsyad|samsudin\s+andi\s+arsyad", text):
        entities.append("Andi Syamsuddin Arsyad")
    if "jhonlin" in text:
        entities.append("Jhonlin")
    return entities


def engagement_score(post: dict[str, Any]) -> int:
    return int(post.get("engagement", {}).get("score") or 0)


def build_export(posts: list[dict[str, Any]], period_from: str, period_to: str) -> dict[str, Any]:
    platforms = ("instagram", "tiktok", "twitter", "news")
    entity_posts: list[dict[str, Any]] = []
    for post in posts:
        caption = str(post.get("caption") or "")
        comments = post.get("comments", [])
        entities = mentioned_entities(post)
        caption_match = bool(ENTITY_PATTERN.search(caption))
        comment_match = any(ENTITY_PATTERN.search(str(item.get("text") or "")) for item in comments)
        post["entityRelevance"] = {
            "isRelevant": bool(entities),
            "mentionedEntities": entities,
            "mentionLocation": (
                "caption_and_comment"
                if caption_match and comment_match
                else "caption"
                if caption_match
                else "comment"
                if comment_match
                else None
            ),
        }
        if entities:
            entity_posts.append(post)

    top_by_platform: dict[str, list[dict[str, Any]]] = {}
    top_entity_by_platform: dict[str, list[dict[str, Any]]] = {}
    platform_summary: dict[str, Any] = {}
    for platform in platforms:
        platform_posts = [post for post in posts if post.get("platform") == platform]
        platform_entity_posts = [post for post in entity_posts if post.get("platform") == platform]
        top_by_platform[platform] = sorted(platform_posts, key=engagement_score, reverse=True)[:10]
        top_entity_by_platform[platform] = sorted(
            platform_entity_posts, key=engagement_score, reverse=True
        )[:10]
        platform_summary[platform] = {
            "allKarhutlaPosts": len(platform_posts),
            "entityRelevantPosts": len(platform_entity_posts),
            "captionMentions": sum(
                post["entityRelevance"]["mentionLocation"] in ("caption", "caption_and_comment")
                for post in platform_entity_posts
            ),
            "commentOnlyMentions": sum(
                post["entityRelevance"]["mentionLocation"] == "comment"
                for post in platform_entity_posts
            ),
            "storedComments": sum(int(post.get("storedCommentCount") or 0) for post in platform_posts),
        }

    return {
        "schemaVersion": 1,
        "exportedAt": datetime.now(timezone.utc).isoformat(),
        "scope": {
            "workspaceId": "primary-intel",
            "period": {"from": period_from, "to": period_to, "timezone": "Asia/Jakarta"},
            "topic": "Karhutla (Kebakaran Hutan dan Lahan)",
            "entities": ["Haji Isam", "Andi Syamsuddin Arsyad", "Jhonlin"],
            "selection": (
                "Deduplicated Dataset Center posts whose master topic is Karhutla or whose caption "
                "mentions Karhutla/kebakaran hutan/kebakaran lahan during the period."
            ),
            "engagementScoreFormula": "likes + (2 * comments) + (3 * shares); views shown separately",
            "topCommentRule": "Maximum 10 stored comments per post, ordered by likes then replies.",
        },
        "summary": {
            "allKarhutlaPosts": len(posts),
            "entityRelevantPosts": len(entity_posts),
            "allStoredComments": sum(int(post.get("storedCommentCount") or 0) for post in posts),
            "entityStoredComments": sum(
                int(post.get("storedCommentCount") or 0) for post in entity_posts
            ),
            "byPlatform": platform_summary,
        },
        "rankings": {
            "topKarhutlaEngagementByPlatform": top_by_platform,
            "topEntityEngagementByPlatform": top_entity_by_platform,
        },
        "entityRelevantPosts": sorted(entity_posts, key=engagement_score, reverse=True),
        "allKarhutlaPosts": posts,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--from",
        dest="date_from",
        default="2026-08-17T00:00:00+07:00",
        help="Inclusive period boundary",
    )
    parser.add_argument(
        "--to-exclusive",
        default="2026-08-24T00:00:00+07:00",
        help="Exclusive period boundary",
    )
    parser.add_argument(
        "--output",
        default="output/dataset-center-karhutla-haji-isam-17-23-agustus-2026.json",
    )
    args = parser.parse_args()
    posts = database_posts(args.date_from, args.to_exclusive)
    export = build_export(posts, args.date_from, args.to_exclusive)
    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(export, ensure_ascii=False, indent=2), encoding="utf-8")
    print(
        json.dumps(
            {
                "output": str(output),
                "allKarhutlaPosts": export["summary"]["allKarhutlaPosts"],
                "entityRelevantPosts": export["summary"]["entityRelevantPosts"],
                "allStoredComments": export["summary"]["allStoredComments"],
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
