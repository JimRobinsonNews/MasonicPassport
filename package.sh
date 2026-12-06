#!/bin/sh
# Builds dist/masonic-passport-<date>.tar.gz containing only what the server needs (no data/, no private files).
set -e
cd "$(dirname "$0")"
out="dist/masonic-passport-$(date +%Y%m%d).tar.gz"
mkdir -p dist
tar --exclude='.DS_Store' -czf "$out" package.json README.md server public deploy tools/smoke_test.py
echo "Built $out ($(du -h "$out" | cut -f1))"
tar -tzf "$out" | grep -E '(\.pem|\.key|\.p12|\.pdf|passport\.json|\.secret|users\.json)$' && { echo 'REFUSING: sensitive file in package'; rm "$out"; exit 1; } || true
