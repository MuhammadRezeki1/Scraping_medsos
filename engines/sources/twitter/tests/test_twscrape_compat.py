import unittest
from unittest.mock import patch

import twscrape.xclid as xclid

from app.services.twscrape_compat import install_twscrape_xclid_compatibility


class TwscrapeCompatibilityTests(unittest.TestCase):
    def test_accepts_current_sixteen_character_chunk_hashes(self) -> None:
        install_twscrape_xclid_compatibility()
        html = '346:"bundle.NotABot",346:"c269b61ca302921b"'

        with patch(
            "app.services.twscrape_compat.xclid.script_url",
            return_value="https://abs.twimg.com/chunk.js",
        ) as script_url:
            scripts = xclid.get_scripts_list(html)

        self.assertEqual(scripts, ["https://abs.twimg.com/chunk.js"])
        script_url.assert_called_once_with("bundle.NotABot", "c269b61ca302921ba")


if __name__ == "__main__":
    unittest.main()
