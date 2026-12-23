#!/bin/sh
# Cloudflare Pages: sh pages.sh, output directory dist. Start in a clean checkout.
set -eu
mkdir dist
cp -R _headers index.html manifest.webmanifest styles.css *.js *.png dist/
printf '%s\n' 'Not found' > dist/404.html
