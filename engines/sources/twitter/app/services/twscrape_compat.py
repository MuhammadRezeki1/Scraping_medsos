import re
from collections.abc import Callable

import twscrape.xclid as xclid


_HASH_PATTERN = re.compile(r'(\d+):"([0-9a-f]{7,32})"')
_CHUNK_PATTERN = re.compile(r'(\d+):"([^"]+)"')


def install_twscrape_xclid_compatibility() -> None:
    """Accept current 16-character responsive-web chunk hashes from X."""
    if getattr(xclid.get_scripts_list, "_sios_current_hash_compat", False):
        return

    original: Callable[[str], list[str]] = xclid.get_scripts_list

    def get_scripts_list(text: str) -> list[str]:
        try:
            return original(text)
        except Exception as original_error:
            hash_map = {match.group(1): match.group(2) for match in _HASH_PATTERN.finditer(text)}
            if not hash_map:
                raise original_error

            name_map: dict[str, str] = {}
            for match in _CHUNK_PATTERN.finditer(text):
                value = match.group(2)
                if not re.fullmatch(r"[0-9a-f]{7,32}", value):
                    name_map[match.group(1)] = value

            return [
                xclid.script_url(name_map.get(chunk_id, chunk_id), hash_value + "a")
                for chunk_id, hash_value in hash_map.items()
            ]

    get_scripts_list._sios_current_hash_compat = True  # type: ignore[attr-defined]
    xclid.get_scripts_list = get_scripts_list
