UPDATE instagram_actor_catalog
SET name = 'Post Comments With Replies',
    description = 'Mengambil komentar postingan Instagram beserta replies.',
    optional_params = '["max_comments", "max_replies_per_comment"]'::jsonb,
    default_fields = '["post.post_id", "post.url", "post.like_count", "post.comment_count", "summary.returned_comments", "summary.returned_replies", "comments[].comment_id", "comments[].text", "comments[].author.username", "comments[].like_count", "comments[].reply_count", "comments[].replies"]'::jsonb,
    updated_at = now()
WHERE actor_id = 'post_comments';

INSERT INTO instagram_actor_catalog (
    actor_id, canonical_actor_id, name, description, category, status,
    required_params, optional_params, default_fields, output_schema,
    min_gap_seconds, max_concurrent, cache_ttl_seconds, metadata
)
VALUES
(
    'post_comments_only', 'post_comments_only', 'Post Comments Only',
    'Mengambil komentar postingan Instagram tanpa replies.', 'post', 'active',
    '["post_url"]'::jsonb, '["max_comments"]'::jsonb,
    '["post.post_id", "post.url", "post.like_count", "post.comment_count", "summary.returned_comments", "comments[].comment_id", "comments[].text", "comments[].author.username", "comments[].like_count", "comments[].reply_count"]'::jsonb,
    '{}'::jsonb, 90, 1, 600, '{}'::jsonb
),
(
    'post_comments_with_replies', 'post_comments_with_replies', 'Post Comments With Replies',
    'Mengambil komentar postingan Instagram beserta replies.', 'post', 'active',
    '["post_url"]'::jsonb, '["max_comments", "max_replies_per_comment"]'::jsonb,
    '["post.post_id", "post.url", "post.like_count", "post.comment_count", "summary.returned_comments", "summary.returned_replies", "comments[].comment_id", "comments[].text", "comments[].author.username", "comments[].like_count", "comments[].reply_count", "comments[].replies"]'::jsonb,
    '{}'::jsonb, 90, 1, 600, '{}'::jsonb
),
(
    'reels_comments', 'reels_comments', 'Reels Comments Only',
    'Mengambil komentar Reels Instagram tanpa replies.', 'reels', 'active',
    '["reel_url"]'::jsonb, '["max_comments"]'::jsonb,
    '["reel.reel_id", "reel.url", "reel.like_count", "reel.comment_count", "reel.view_count", "reel.play_count", "summary.returned_comments", "comments[].comment_id", "comments[].text", "comments[].author.username", "comments[].like_count", "comments[].reply_count"]'::jsonb,
    '{}'::jsonb, 90, 1, 600, '{}'::jsonb
),
(
    'reels_comments_with_replies', 'reels_comments_with_replies', 'Reels Comments With Replies',
    'Mengambil komentar Reels Instagram beserta replies.', 'reels', 'active',
    '["reel_url"]'::jsonb, '["max_comments", "max_replies_per_comment"]'::jsonb,
    '["reel.reel_id", "reel.url", "reel.like_count", "reel.comment_count", "reel.view_count", "reel.play_count", "summary.returned_comments", "summary.returned_replies", "comments[].comment_id", "comments[].text", "comments[].author.username", "comments[].like_count", "comments[].reply_count", "comments[].replies"]'::jsonb,
    '{}'::jsonb, 90, 1, 600, '{}'::jsonb
),
(
    'reels_detail', 'reels_stats', 'Reels Detail Alias',
    'Alias untuk reels_stats.', 'alias', 'active',
    '["reel_url"]'::jsonb, '[]'::jsonb, '[]'::jsonb,
    '{}'::jsonb, 30, 1, 300, '{}'::jsonb
)
ON CONFLICT (actor_id) DO UPDATE SET
    canonical_actor_id = EXCLUDED.canonical_actor_id,
    name = EXCLUDED.name,
    description = EXCLUDED.description,
    category = EXCLUDED.category,
    status = EXCLUDED.status,
    required_params = EXCLUDED.required_params,
    optional_params = EXCLUDED.optional_params,
    default_fields = EXCLUDED.default_fields,
    output_schema = EXCLUDED.output_schema,
    min_gap_seconds = EXCLUDED.min_gap_seconds,
    max_concurrent = EXCLUDED.max_concurrent,
    cache_ttl_seconds = EXCLUDED.cache_ttl_seconds,
    metadata = EXCLUDED.metadata,
    updated_at = now();
