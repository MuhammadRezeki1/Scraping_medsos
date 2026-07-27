from __future__ import annotations

import asyncio
import os
import random
from pathlib import Path
from typing import Any

from playwright.async_api import TimeoutError as PlaywrightTimeoutError

from linkedin_scraper import (
    BrowserManager,
    CompaniesSearchScraper,
    CompanyPostsScraper,
    CompanyScraper,
    CoursesSearchScraper,
    EventsSearchScraper,
    GroupsSearchScraper,
    JobScraper,
    JobSearchScraper,
    JobsSearchScraper,
    PeopleSearchScraper,
    PersonScraper,
    PostsSearchScraper,
    ProductsSearchScraper,
    SchoolsSearchScraper,
    ServicesSearchScraper,
)
from pydantic import BaseModel


class LinkedInLibraryAdapter:
    def __init__(self, session_path: Path, headless: bool = True) -> None:
        self._session_path = session_path
        self._headless = headless
        self._warmup_min_seconds = self._bounded_seconds(
            os.getenv("LINKEDIN_WARMUP_MIN_SECONDS"),
            default=3.0,
        )
        self._warmup_max_seconds = self._bounded_seconds(
            os.getenv("LINKEDIN_WARMUP_MAX_SECONDS"),
            default=5.0,
        )
        if self._warmup_max_seconds < self._warmup_min_seconds:
            self._warmup_max_seconds = self._warmup_min_seconds

    async def execute(self, actor: str, params: dict[str, Any]) -> Any:
        if not self._session_path.exists():
            raise FileNotFoundError(f"LinkedIn session not found: {self._session_path}")

        async with BrowserManager(headless=self._headless) as browser:
            await browser.load_session(str(self._session_path))
            await self._configure_resource_limits(browser.context)
            await self._warmup(browser.page)
            result = await self._dispatch(actor, params, browser.page)
            return self._serialize(result)

    async def _configure_resource_limits(self, context: Any) -> None:
        async def handle_route(route: Any) -> None:
            if route.request.resource_type in {"image", "media", "font"}:
                await route.abort()
                return
            await route.continue_()

        await context.route("**/*", handle_route)

    async def _warmup(self, page: Any) -> None:
        last_error: Exception | None = None
        for attempt in range(2):
            try:
                await page.goto(
                    "https://www.linkedin.com/feed/",
                    wait_until="domcontentloaded",
                    timeout=60_000,
                )
                last_error = None
                break
            except PlaywrightTimeoutError as error:
                last_error = error
                if attempt == 0:
                    await asyncio.sleep(1)

        if last_error is not None:
            raise RuntimeError("LinkedIn warmup gagal memuat halaman feed") from last_error

        await page.wait_for_timeout(
            int(
                random.uniform(
                    self._warmup_min_seconds,
                    self._warmup_max_seconds,
                )
                * 1000
            )
        )
        body = await page.locator("body").inner_text(timeout=15_000)
        state = f"{page.url}\n{await page.title()}\n{body[:3000]}".lower()
        if "/login" in state or "masuk ke linkedin" in state or "sign in" in state:
            raise RuntimeError(
                "Session LinkedIn tidak aktif. Perbarui cookie LinkedIn dari browser yang masih login."
            )
        if "/checkpoint/" in state or "security verification" in state:
            raise RuntimeError("LinkedIn meminta checkpoint/verifikasi keamanan.")

    @staticmethod
    def _bounded_seconds(value: str | None, default: float) -> float:
        try:
            parsed = float(value) if value is not None else default
        except ValueError:
            parsed = default
        return min(5.0, max(3.0, parsed))

    async def _dispatch(self, actor: str, params: dict[str, Any], page: Any) -> Any:
        if actor == "person":
            return await PersonScraper(page).scrape(self._required(params, "url"))
        if actor == "company":
            return await CompanyScraper(page).scrape(self._required(params, "url"))
        if actor == "company_posts":
            return await CompanyPostsScraper(page).scrape(
                self._required(params, "url"),
                limit=self._integer(params, "limit", 10),
            )
        if actor == "job":
            return await JobScraper(page).scrape(self._required(params, "url"))
        if actor == "job_search":
            return await JobSearchScraper(page).search(
                keywords=self._optional_text(params, "keywords"),
                location=self._optional_text(params, "location"),
                limit=self._integer(params, "limit", 25),
            )

        search_scrapers = {
            "search_jobs": JobsSearchScraper,
            "search_posts": PostsSearchScraper,
            "search_groups": GroupsSearchScraper,
            "search_people": PeopleSearchScraper,
            "search_companies": CompaniesSearchScraper,
            "search_products": ProductsSearchScraper,
            "search_schools": SchoolsSearchScraper,
            "search_courses": CoursesSearchScraper,
            "search_events": EventsSearchScraper,
            "search_services": ServicesSearchScraper,
        }
        scraper_type = search_scrapers.get(actor)
        if scraper_type is None:
            raise ValueError(f"Unsupported LinkedIn actor: {actor}")
        return await scraper_type(page).search(
            keyword=self._required(params, "keyword"),
            limit=self._integer(params, "limit", 10),
            max_scrolls=self._integer(params, "max_scrolls", 8),
        )

    @staticmethod
    def _serialize(value: Any) -> Any:
        if isinstance(value, BaseModel):
            return value.model_dump(mode="json")
        if isinstance(value, list):
            return [LinkedInLibraryAdapter._serialize(item) for item in value]
        return value

    @staticmethod
    def _required(params: dict[str, Any], name: str) -> str:
        value = params.get(name)
        if not isinstance(value, str) or not value.strip():
            raise ValueError(f"params.{name} is required")
        return value.strip()

    @staticmethod
    def _optional_text(params: dict[str, Any], name: str) -> str | None:
        value = params.get(name)
        return value.strip() if isinstance(value, str) and value.strip() else None

    @staticmethod
    def _integer(params: dict[str, Any], name: str, default: int) -> int:
        value = params.get(name, default)
        if not isinstance(value, int) or isinstance(value, bool):
            raise ValueError(f"params.{name} must be an integer")
        return value
