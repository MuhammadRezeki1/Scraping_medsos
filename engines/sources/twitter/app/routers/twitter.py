from fastapi import APIRouter, HTTPException

from app.schemas.twitter_schema import (
    TwitterSearchRequest,
    TwitterProfileRequest,
    TweetDetailRequest,
    TweetRepliesRequest,
)
from app.services.twitter_service import TwitterService

router = APIRouter(
    prefix="/api/v1/twitter",
    tags=["Twitter"]
)

twitter_service = TwitterService()


@router.post("/search")
async def search_tweets(payload: TwitterSearchRequest):
    data = await twitter_service.search_tweets(
        keyword=payload.keyword,
        lang=payload.lang,
        limit=payload.limit,
        product=payload.product,
    )

    return {
        "success": True,
        "actor": "twitter_search_tweets",
        "input": payload.model_dump(),
        "total": len(data),
        "data": data,
    }


@router.post("/profile")
async def get_profile(payload: TwitterProfileRequest):
    data = await twitter_service.get_profile(payload.username)

    if not data:
        raise HTTPException(
            status_code=404,
            detail="Profile not found"
        )

    return {
        "success": True,
        "actor": "twitter_profile",
        "username": payload.username,
        "data": data,
    }


@router.post("/tweet/replies")
async def get_tweet_replies(payload: TweetRepliesRequest):
    data = await twitter_service.get_tweet_replies(
        tweet_id=payload.tweet_id,
        limit=payload.limit,
    )

    return {
        "success": True,
        "actor": "twitter_tweet_replies",
        "tweet_id": payload.tweet_id,
        "total": len(data),
        "data": data,
    }


@router.get("/user/{username}/tweets")
async def get_user_tweets(username: str, limit: int = 20):
    data = await twitter_service.get_user_tweets(
        username=username,
        limit=limit,
    )

    return {
        "success": True,
        "actor": "twitter_user_tweets",
        "username": username,
        "total": len(data),
        "data": data,
    }


@router.post("/tweet/detail")
async def get_tweet_detail(payload: TweetDetailRequest):
    data = await twitter_service.get_tweet_detail(payload.tweet_id)

    if not data:
        raise HTTPException(
            status_code=404,
            detail="Tweet not found"
        )

    return {
        "success": True,
        "actor": "twitter_tweet_detail",
        "tweet_id": payload.tweet_id,
        "data": data,
    }


@router.get("/user/{username}/media")
async def get_user_media(username: str, limit: int = 20):
    data = await twitter_service.get_user_media(
        username=username,
        limit=limit,
    )

    return {
        "success": True,
        "actor": "twitter_user_media",
        "username": username,
        "total": len(data),
        "data": data,
    }
