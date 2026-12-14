#!/usr/bin/env bash

set -euo pipefail

rm -rf netlify-dist
mkdir -p netlify-dist

echo "Copying school website..."
cp -r frontend/Public/. netlify-dist/

echo "Copying portal..."
mkdir -p netlify-dist/portal
cp -r frontend/Portal/. netlify-dist/portal/

echo "Netlify frontend prepared."
