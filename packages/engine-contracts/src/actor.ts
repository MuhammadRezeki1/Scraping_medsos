import type { SourcePlatform } from "./platform";

export type ActorParameterType = "text" | "url" | "number" | "boolean" | "select" | "string-list";

export interface ActorParameter {
  name: string;
  label: string;
  type: ActorParameterType;
  required: boolean;
  defaultValue?: string | number | boolean;
  placeholder?: string;
  min?: number;
  max?: number;
  options?: string[];
}

export interface EngineActor {
  actorId: string;
  platform: SourcePlatform;
  name: string;
  description: string;
  category: string;
  recommendedMode: "sync" | "async";
  parameters: ActorParameter[];
  aliasFor?: string;
}

const text = (
  name: string,
  label: string,
  required = true,
  placeholder?: string,
): ActorParameter => ({
  name,
  label,
  type: "text",
  required,
  ...(placeholder ? { placeholder } : {}),
});

const url = (name: string, label: string): ActorParameter => ({
  name,
  label,
  type: "url",
  required: true,
  placeholder: "https://...",
});

const number = (
  name: string,
  label: string,
  defaultValue: number,
  max = 500,
  min = 1,
): ActorParameter => ({
  name,
  label,
  type: "number",
  required: false,
  defaultValue,
  min,
  max,
});

const boolean = (name: string, label: string, defaultValue: boolean): ActorParameter => ({
  name,
  label,
  type: "boolean",
  required: false,
  defaultValue,
});

const select = (
  name: string,
  label: string,
  options: string[],
  defaultValue: string,
): ActorParameter => ({
  name,
  label,
  type: "select",
  required: false,
  defaultValue,
  options,
});

const actor = (
  platform: SourcePlatform,
  actorId: string,
  name: string,
  category: string,
  description: string,
  parameters: ActorParameter[],
  recommendedMode: "sync" | "async" = "async",
  aliasFor?: string,
): EngineActor => ({
  platform,
  actorId,
  name,
  category,
  description,
  parameters,
  recommendedMode,
  ...(aliasFor ? { aliasFor } : {}),
});

const instagram: EngineActor[] = [
  actor(
    "instagram",
    "profile_summary",
    "Profile Summary",
    "profile",
    "Ringkasan profil Instagram.",
    [text("username", "Username")],
    "sync",
  ),
  actor(
    "instagram",
    "profile_posts",
    "Profile Posts",
    "profile",
    "Posting terbaru dari profil Instagram.",
    [
      text("username", "Username"),
      number("max_posts", "Max posts", 60, 300),
      boolean("include_reels", "Include reels", true),
    ],
  ),
  actor(
    "instagram",
    "post_stats",
    "Post Stats",
    "post",
    "Statistik satu post atau reel.",
    [url("post_url", "Post URL"), boolean("include_caption", "Include caption", true)],
    "sync",
  ),
  actor("instagram", "post_comments", "Post Comments", "post", "Komentar post beserta replies.", [
    url("post_url", "Post URL"),
    number("max_comments", "Max comments", 80, 1000),
    number("max_replies_per_comment", "Max replies per comment", 20, 200),
  ]),
  actor(
    "instagram",
    "post_comments_only",
    "Post Comments Only",
    "post",
    "Komentar post tanpa replies.",
    [url("post_url", "Post URL"), number("max_comments", "Max comments", 80, 1000)],
  ),
  actor(
    "instagram",
    "post_comments_with_replies",
    "Post Comments With Replies",
    "post",
    "Komentar post lengkap dengan replies.",
    [
      url("post_url", "Post URL"),
      number("max_comments", "Max comments", 80, 1000),
      number("max_replies_per_comment", "Max replies per comment", 20, 200),
    ],
  ),
  actor("instagram", "post_likes", "Post Likes", "post", "Akun yang menyukai post.", [
    url("post_url", "Post URL"),
    number("max_likes", "Max likes", 100, 1000),
  ]),
  actor(
    "instagram",
    "reels_stats",
    "Reels Stats",
    "reels",
    "Statistik satu Instagram Reel.",
    [url("reel_url", "Reel URL"), boolean("include_caption", "Include caption", true)],
    "sync",
  ),
  actor("instagram", "reels_comments", "Reels Comments", "reels", "Komentar Reel tanpa replies.", [
    url("reel_url", "Reel URL"),
    number("max_comments", "Max comments", 80, 1000),
  ]),
  actor(
    "instagram",
    "reels_comments_with_replies",
    "Reels Comments With Replies",
    "reels",
    "Komentar Reel lengkap dengan replies.",
    [
      url("reel_url", "Reel URL"),
      number("max_comments", "Max comments", 80, 1000),
      number("max_replies_per_comment", "Max replies per comment", 20, 200),
    ],
  ),
  actor(
    "instagram",
    "hashtag_search",
    "Hashtag Search",
    "search",
    "Cari post berdasarkan hashtag.",
    [
      text("hashtag", "Hashtag", true, "politik"),
      number("max_posts", "Max posts", 60, 300),
      select("sort", "Sort", ["recent", "top"], "recent"),
      select("search_scope", "Filter hasil", ["strict", "broad"], "strict"),
    ],
  ),
  actor(
    "instagram",
    "keyword_search",
    "Keyword Search",
    "search",
    "Cari konten berdasarkan keyword.",
    [
      text("keyword", "Keyword", true, "Prabowo"),
      number("max_posts", "Max posts", 60, 300),
      number("max_hashtags", "Max hashtags", 3, 10),
      number("per_hashtag_pages", "Pages per hashtag", 1, 5),
      boolean("include_recent", "Include recent", true),
      select("search_scope", "Filter hasil", ["strict", "broad"], "strict"),
    ],
  ),
  actor(
    "instagram",
    "profile_detail",
    "Profile Detail",
    "alias",
    "Alias untuk profile_summary.",
    [text("username", "Username")],
    "sync",
    "profile_summary",
  ),
  actor(
    "instagram",
    "post_detail",
    "Post Detail",
    "alias",
    "Alias untuk post_stats.",
    [url("post_url", "Post URL")],
    "sync",
    "post_stats",
  ),
  actor(
    "instagram",
    "reels_detail",
    "Reels Detail",
    "alias",
    "Alias untuk reels_stats.",
    [url("reel_url", "Reel URL")],
    "sync",
    "reels_stats",
  ),
];

const facebook: EngineActor[] = [
  actor("facebook", "post_detail", "Post Detail", "post", "Detail satu posting Facebook.", [
    url("url", "Post URL"),
    number("max_comments", "Max comments", 50, 1000),
  ]),
  actor("facebook", "post_comments", "Post Comments", "post", "Komentar satu posting Facebook.", [
    url("url", "Post URL"),
    number("max_comments", "Max comments", 200, 1000),
  ]),
  actor("facebook", "post_reactors", "Post Reactors", "post", "Reaction dan like pada posting.", [
    url("url", "Post URL"),
    number("max_reactors", "Max reactors", 100, 1000),
  ]),
  actor(
    "facebook",
    "profile_detail",
    "Profile Detail",
    "profile",
    "Detail profile atau page Facebook.",
    [url("profile_url", "Profile URL")],
  ),
  actor(
    "facebook",
    "keyword_search",
    "Keyword Search",
    "search",
    "Cari post Facebook berdasarkan keyword.",
    [
      text("keyword", "Keyword"),
      number("max_posts", "Max posts", 50, 500),
      select("sort_by", "Sort", ["engagement", "recent"], "engagement"),
    ],
  ),
  actor(
    "facebook",
    "hashtag_search",
    "Hashtag Search",
    "search",
    "Cari post Facebook berdasarkan hashtag.",
    [text("hashtag", "Hashtag"), number("max_posts", "Max posts", 50, 500)],
  ),
  actor("facebook", "trending_search", "Trending Search", "search", "Ambil konten trending.", [
    number("max_posts", "Max posts", 50, 500),
    select(
      "content_mix_mode",
      "Content mix",
      ["posts_first_80_20", "balanced"],
      "posts_first_80_20",
    ),
  ]),
  actor(
    "facebook",
    "deep_keyword_search",
    "Deep Keyword Search",
    "search",
    "Cari keyword lalu enrich detail dan komentar.",
    [
      text("keyword", "Keyword"),
      number("max_total", "Max total", 300, 1000),
      number("max_comments_per_post", "Comments per post", 20, 500),
    ],
  ),
  actor(
    "facebook",
    "deep_hashtag_search",
    "Deep Hashtag Search",
    "search",
    "Cari hashtag lalu enrich detail dan komentar.",
    [
      text("hashtag", "Hashtag"),
      number("max_total", "Max total", 300, 1000),
      number("max_comments_per_post", "Comments per post", 20, 500),
    ],
  ),
  actor("facebook", "batch_posts", "Batch Posts", "batch", "Scrape beberapa post URL.", [
    {
      name: "urls",
      label: "Post URLs",
      type: "string-list",
      required: true,
      placeholder: "Satu URL per baris",
    },
    number("max_comments", "Max comments", 50, 1000),
  ]),
  actor(
    "facebook",
    "batch_profiles",
    "Batch Profiles",
    "batch",
    "Scrape beberapa profile atau page.",
    [
      {
        name: "profile_urls",
        label: "Profile URLs",
        type: "string-list",
        required: true,
        placeholder: "Satu URL per baris",
      },
    ],
  ),
];

const twitter: EngineActor[] = [
  actor(
    "twitter",
    "twitter_search_tweets",
    "Search Tweets",
    "search",
    "Cari tweet berdasarkan query.",
    [
      text("keyword", "Keyword"),
      text("lang", "Language", false, "id"),
      number("limit", "Limit", 20, 500),
      select("product", "Product", ["Latest", "Top", "Media"], "Latest"),
    ],
  ),
  actor(
    "twitter",
    "twitter_profile",
    "Profile",
    "profile",
    "Detail profile X/Twitter.",
    [text("username", "Username")],
    "sync",
  ),
  actor(
    "twitter",
    "twitter_tweet_detail",
    "Tweet Detail",
    "post",
    "Detail satu tweet.",
    [text("tweet_id", "Tweet ID")],
    "sync",
  ),
  actor("twitter", "twitter_tweet_replies", "Tweet Replies", "post", "Replies dari satu tweet.", [
    text("tweet_id", "Tweet ID"),
    number("limit", "Limit", 20, 500),
  ]),
  actor("twitter", "twitter_user_tweets", "User Tweets", "profile", "Tweet dari timeline user.", [
    text("username", "Username"),
    number("limit", "Limit", 20, 500),
  ]),
  actor("twitter", "twitter_user_media", "User Media", "profile", "Tweet media dari user.", [
    text("username", "Username"),
    number("limit", "Limit", 20, 500),
  ]),
  actor("twitter", "twitter_followers", "Followers", "network", "Daftar follower user.", [
    text("username", "Username"),
    number("limit", "Limit", 20, 500),
  ]),
  actor("twitter", "twitter_following", "Following", "network", "Daftar akun yang diikuti user.", [
    text("username", "Username"),
    number("limit", "Limit", 20, 500),
  ]),
  actor("twitter", "twitter_retweeters", "Retweeters", "network", "Akun yang me-retweet tweet.", [
    text("tweet_id", "Tweet ID"),
    number("limit", "Limit", 20, 500),
  ]),
  actor(
    "twitter",
    "twitter_trends",
    "Trends",
    "search",
    "Tren X/Twitter.",
    [
      select("category", "Category", ["trending", "news", "sport", "entertainment"], "news"),
      number("limit", "Limit", 20, 100),
    ],
    "sync",
  ),
];

const tiktok: EngineActor[] = [
  actor(
    "tiktok",
    "discover_search",
    "Discover Search",
    "search",
    "Temukan hashtag terkait dari query TikTok.",
    [text("query", "Query")],
  ),
  actor(
    "tiktok",
    "keyword_search",
    "Keyword Search",
    "search",
    "Cari video TikTok berdasarkan keyword.",
    [
      text("keyword", "Keyword"),
      number("max_posts", "Max posts", 60, 300),
      number("max_hashtags", "Max hashtags", 5, 10),
      select("search_scope", "Filter hasil", ["strict", "broad"], "strict"),
    ],
  ),
  actor(
    "tiktok",
    "hashtag_search",
    "Hashtag Search",
    "search",
    "Cari video TikTok berdasarkan hashtag.",
    [
      text("hashtag", "Hashtag"),
      number("max_posts", "Max posts", 60, 300),
      select("search_scope", "Filter hasil", ["strict", "broad"], "strict"),
    ],
  ),
  actor(
    "tiktok",
    "deep_keyword_search",
    "Deep Keyword Search",
    "search",
    "Pencarian keyword bertahap melalui hashtag terkait.",
    [text("keyword", "Keyword"), number("max_hashtags", "Max hashtags", 8, 10)],
  ),
  actor(
    "tiktok",
    "deep_hashtag_search",
    "Deep Hashtag Search",
    "search",
    "Pencarian hashtag mendalam dan related hashtag.",
    [
      text("hashtag", "Hashtag"),
      number("max_related_hashtags", "Max related hashtags", 10, 30),
      boolean("include_top", "Include top posts", true),
    ],
  ),
  actor(
    "tiktok",
    "profile_summary",
    "Profile Summary",
    "profile",
    "Ringkasan profile creator.",
    [text("username", "Username")],
    "sync",
  ),
  actor(
    "tiktok",
    "video_detail",
    "Video Detail",
    "post",
    "Metadata video dengan sampel komentar minimum.",
    [url("post_url", "Video URL")],
  ),
  actor("tiktok", "video_comments", "Video Comments", "post", "Detail video dan komentar.", [
    url("post_url", "Video URL"),
    number("max_comments", "Max comments", 100, 500),
  ]),
  actor(
    "tiktok",
    "video_comments_replies_likers",
    "Video Comments, Replies & Likers",
    "post",
    "Detail video, komentar, replies, dan akun yang menyukai.",
    [
      url("post_url", "Video URL"),
      number("max_comments", "Max comments", 100, 500),
      boolean("include_replies", "Include replies", true),
      number("max_replies_per_comment", "Max replies per comment", 20, 200, 0),
      boolean("scrape_likers", "Scrape likers", true),
      number("max_likers", "Max likers", 500, 2000, 0),
    ],
  ),
  actor(
    "tiktok",
    "video_checkpoint",
    "Video Checkpoint",
    "post",
    "Scrape komentar besar secara checkpoint.",
    [
      url("post_url", "Video URL"),
      number("batch_size", "Batch size", 300, 1000, 20),
      number("max_total", "Max total", 2000, 20000, 20),
      number("sort_type", "Sort type", 0, 5, 0),
      number("cooldown_min", "Cooldown min", 10, 300, 0),
      number("cooldown_max", "Cooldown max", 20, 600, 0),
      boolean("analyze_sentiment", "Analyze sentiment", true),
    ],
  ),
  actor("tiktok", "batch_videos", "Batch Videos", "batch", "Scrape beberapa URL video.", [
    {
      name: "urls",
      label: "Video URLs",
      type: "string-list",
      required: true,
      placeholder: "Satu URL per baris",
    },
    number("max_comments", "Max comments", 100, 500),
  ]),
];

const linkedinSearchActors = [
  "search_jobs",
  "search_posts",
  "search_groups",
  "search_people",
  "search_companies",
  "search_products",
  "search_schools",
  "search_courses",
  "search_events",
  "search_services",
] as const;

const linkedin: EngineActor[] = [
  actor("linkedin", "person", "Person", "profile", "Detail profil LinkedIn.", [
    url("url", "Profile URL"),
  ]),
  actor("linkedin", "company", "Company", "company", "Detail perusahaan LinkedIn.", [
    url("url", "Company URL"),
  ]),
  actor("linkedin", "company_posts", "Company Posts", "company", "Post dari halaman perusahaan.", [
    url("url", "Company URL"),
    number("limit", "Limit", 10, 200),
  ]),
  actor("linkedin", "job", "Job", "job", "Detail satu lowongan LinkedIn.", [url("url", "Job URL")]),
  actor("linkedin", "job_search", "Job Search", "search", "Cari lowongan dengan filter.", [
    text("keywords", "Keywords", false),
    text("location", "Location", false),
    number("limit", "Limit", 25, 200),
  ]),
  ...linkedinSearchActors.map((actorId) =>
    actor(
      "linkedin",
      actorId,
      actorId
        .split("_")
        .map((part) => part[0]?.toUpperCase() + part.slice(1))
        .join(" "),
      "search",
      `LinkedIn ${actorId.replaceAll("_", " ")}.`,
      [
        text("keyword", "Keyword"),
        number("limit", "Limit", 10, 200),
        number("max_scrolls", "Max scrolls", 8, 50),
      ],
    ),
  ),
];

const youtube: EngineActor[] = [
  actor("youtube", "video", "Video", "video", "Detail video dan komentar.", [
    text("target", "Video URL or ID"),
    number("commentLimit", "Comment limit", 100, 1000),
    select("commentMode", "Comment mode", ["top", "recent"], "top"),
    number("repliesPerComment", "Replies per comment", 10, 200),
  ]),
  actor("youtube", "channel", "Channel", "channel", "Video dari satu channel.", [
    text("target", "Channel URL or ID"),
    number("limit", "Video limit", 20, 500),
    number("commentsPerVideo", "Comments per video", 0, 1000, 0),
    select("commentMode", "Comment mode", ["top", "recent"], "top"),
    number("repliesPerComment", "Replies per comment", 0, 200, 0),
  ]),
  actor("youtube", "search", "Search", "search", "Cari video YouTube berdasarkan keyword.", [
    text("target", "Keyword"),
    number("limit", "Video limit", 20, 500),
    number("commentsPerVideo", "Comments per video", 0, 1000, 0),
    select("commentMode", "Comment mode", ["top", "recent"], "top"),
    number("repliesPerComment", "Replies per comment", 0, 200, 0),
  ]),
];

const news: EngineActor[] = [
  actor(
    "news",
    "keyword_search",
    "Keyword Search",
    "search",
    "Cari artikel berita dari berbagai sumber berdasarkan keyword.",
    [
      text("keyword", "Keyword"),
      number("max_articles", "Max articles", 20, 500),
      boolean("fetch_full_text", "Fetch full text", false),
      boolean("use_playwright", "Use browser fallback", false),
    ],
  ),
];

export const ENGINE_ACTOR_CATALOG: Record<SourcePlatform, EngineActor[]> = {
  twitter,
  instagram,
  tiktok,
  facebook,
  linkedin,
  youtube,
  news,
};

export function getEngineActors(platform: SourcePlatform): EngineActor[] {
  return ENGINE_ACTOR_CATALOG[platform];
}

export function getEngineActor(platform: SourcePlatform, actorId: string): EngineActor | undefined {
  return ENGINE_ACTOR_CATALOG[platform].find((item) => item.actorId === actorId);
}
