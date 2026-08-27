import unittest

from app.scraping.instagram.engine import InstagramScrapingEngine


class CollectionWindowContractTest(unittest.TestCase):
    def test_all_available_does_not_fall_back_to_thirty_days(self) -> None:
        date_from, date_to = InstagramScrapingEngine()._date_range(
            {"collection_window": "all_available"}
        )

        self.assertEqual(date_from, "2000-01-01")
        self.assertRegex(date_to, r"^\d{4}-\d{2}-\d{2}$")

    def test_explicit_dates_are_preserved_for_all_available(self) -> None:
        self.assertEqual(
            InstagramScrapingEngine()._date_range(
                {
                    "collection_window": "all_available",
                    "date_from": "2024-01-02",
                    "date_to": "2024-02-03",
                }
            ),
            ("2024-01-02", "2024-02-03"),
        )


if __name__ == "__main__":
    unittest.main()
