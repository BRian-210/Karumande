#!/bin/bash

set -e

rm -rf netlify-dist

mkdir -p netlify-dist

echo "📦 Copying school website..."
cp -r Public/. netlify-dist/

echo "📦 Copying portal..."
mkdir -p netlify-dist/portal
cp -r Portal/. netlify-dist/portal/

echo "✅ Netlify frontend prepared"#!/bin/bash

rm -rf netlify-dist

mkdir -p netlify-dist

# Copy school website
cp -r Public/. netlify-dist/

# Copy portal
mkdir -p netlify-dist/portal
cp -r Portal/. netlify-dist/portal/

echo "✅ Netlify frontend prepared"
