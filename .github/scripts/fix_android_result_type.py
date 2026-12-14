#!/usr/bin/env python3
"""Fix Kotlin `Result` shadowing in older LocalCloud Android ZIP builds.

Inside `CoroutineWorker`, unqualified `Result` refers to
`androidx.work.ListenableWorker.Result`, so `Result.failure(IllegalStateException(...))`
does not compile. This script qualifies the intended `kotlin.Result` usage.

Usage:
    python3 .github/scripts/fix_android_result_type.py <path-to-WifiSyncWorker.kt>
"""

from __future__ import annotations

import sys
from pathlib import Path

DEFAULT_PATH = (
    "build-input/app/src/main/java/com/localcloud/mobile/sync/WifiSyncWorker.kt"
)
OLD_DECL = "var handshake = if (config.pcHostUrl.isNotBlank()) {"
NEW_DECL = (
    "var handshake: kotlin.Result<HandshakeResponse> = "
    "if (config.pcHostUrl.isNotBlank()) {"
)
OLD_FALLBACK = 'Result.failure(IllegalStateException("Нет адреса ПК"))'
NEW_FALLBACK = 'kotlin.Result.failure(IllegalStateException("Нет адреса ПК"))'


def main() -> int:
    path = Path(sys.argv[1] if len(sys.argv) > 1 else DEFAULT_PATH)
    if not path.is_file():
        raise SystemExit(f"Source file not found: {path}")

    code = path.read_text(encoding="utf-8")
    if NEW_DECL in code:
        print(f"Already patched: {path}")
        return 0
    if OLD_DECL not in code:
        raise SystemExit(f"Expected handshake declaration not found in {path}")
    if OLD_FALLBACK not in code:
        raise SystemExit(f"Expected kotlin Result fallback not found in {path}")

    code = code.replace(OLD_DECL, NEW_DECL, 1)
    code = code.replace(OLD_FALLBACK, NEW_FALLBACK, 1)
    path.write_text(code, encoding="utf-8")
    print(f"Patched {path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
