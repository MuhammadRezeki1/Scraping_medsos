from datetime import datetime, timezone
from secrets import token_hex


def new_job_uid() -> str:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    return f"twitter_job_{stamp}_{token_hex(3)}"


def new_delivery_uid() -> str:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    return f"twitter_whd_{stamp}_{token_hex(3)}"
