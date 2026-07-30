import asyncio

from twscrape import API, gather


async def main():
    api = API("data/twitter_accounts.db")

    tweets = await gather(
        api.search("prabowo lang:id", limit=10)
    )

    print(f"Total tweets: {len(tweets)}")

    for tweet in tweets:
        print("=" * 80)
        print("Tweet ID:", tweet.id)
        print("Username:", tweet.user.username if tweet.user else None)
        print("Content:", tweet.rawContent)
        print("Likes:", getattr(tweet, "likeCount", None))
        print("Replies:", getattr(tweet, "replyCount", None))
        print("Retweets:", getattr(tweet, "retweetCount", None))


if __name__ == "__main__":
    asyncio.run(main())