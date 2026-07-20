"""Multiplicity-aware canonical equivalence comparator (F6).

Proves that a compiled/protected artifact's scan output is semantically
identical to the source build's output. See :mod:`compare`.
"""

from .compare import Drift, semantic_drift

__all__ = ["Drift", "semantic_drift"]
