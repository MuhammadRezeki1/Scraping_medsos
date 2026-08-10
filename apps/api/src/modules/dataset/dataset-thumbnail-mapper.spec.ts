import { DatasetService } from "./dataset.service";

describe("Dataset stored thumbnail mapper", () => {
  const service = new DatasetService({} as never, {} as never, {} as never, {} as never);
  const thumbnailFromStoredMetadata = (
    service as unknown as {
      thumbnailFromStoredMetadata(value: unknown): string | null;
    }
  ).thumbnailFromStoredMetadata.bind(service);

  it("recovers Instagram, Twitter, and News thumbnails from stored metadata", () => {
    expect(
      thumbnailFromStoredMetadata({
        image_versions2: { candidates: [{ url: "https://instagram.test/post.jpg" }] },
      }),
    ).toBe("https://instagram.test/post.jpg");
    expect(
      thumbnailFromStoredMetadata({
        raw: {
          url: "https://x.com/account/status/1",
          media: [{ media_url_https: "https://pbs.twimg.com/media/post.jpg" }],
        },
      }),
    ).toBe("https://pbs.twimg.com/media/post.jpg");
    expect(
      thumbnailFromStoredMetadata({
        raw: {
          card: { photo: { url: "https://pbs.twimg.com/card_img/article.jpg" } },
        },
      }),
    ).toBe("https://pbs.twimg.com/card_img/article.jpg");
    expect(thumbnailFromStoredMetadata({ urlToImage: "https://news.test/lead.jpg" })).toBe(
      "https://news.test/lead.jpg",
    );
  });

  it("does not mistake the original post URL for a thumbnail", () => {
    expect(
      thumbnailFromStoredMetadata({ raw: { url: "https://x.com/account/status/1" } }),
    ).toBeNull();
  });
});
