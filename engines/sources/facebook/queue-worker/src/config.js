export const config = {
  redisUrl: process.env.REDIS_URL || "redis://redis:6379/0",
  engineBaseUrl: (process.env.FACEBOOK_ENGINE_BASE_URL || "http://127.0.0.1:8003").replace(/\/$/, ""),
  internalKey: process.env.FB_INTERNAL_KEY || process.env.FB_ADMIN_KEY || "internal_facebook_local_123456789",
  producerPort: Number(process.env.FACEBOOK_BULLMQ_PRODUCER_PORT || process.env.PORT || 8400),
  queues: {
    public: process.env.FB_DEFAULT_QUEUE || "fb_public",
    heavy: process.env.FB_HEAVY_QUEUE || "fb_heavy",
    webhooks: process.env.FB_WEBHOOK_QUEUE || "fb_webhooks",
    maintenance: process.env.FB_MAINTENANCE_QUEUE || "fb_maintenance"
  }
};

export const connection = {
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
  lazyConnect: false
};

export const internalHeaders = {
  "Content-Type": "application/json",
  "X-Facebook-Internal-Key": config.internalKey
};
