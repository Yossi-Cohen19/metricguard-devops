"""Protected rulepack build tooling (factory only — never shipped).

This package lives under ``scripts/`` so it is pruned from the packaged
artifact (``MANIFEST.in`` prunes ``scripts/``; the setuptools package config
only includes ``metricguard*``). Verification/materialization/resolution ship
in :mod:`metricguard.core.rulepack`; only the signing/build CLI lives here.
"""
