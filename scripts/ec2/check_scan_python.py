#!/usr/bin/env python3
"""Refuse a round/benchmark venv with an unintended interpreter."""

from __future__ import annotations

import sys


def main() -> int:
    if sys.version_info[:2] != (3, 14) or sys.prefix == sys.base_prefix:
        print(
            f"ERROR: expected Python 3.14 virtualenv; got {sys.version} at {sys.executable}",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
