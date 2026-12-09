#!/usr/bin/env bash
# Rebuilds fonts/ from the DejaVu fonts (free licence, see fonts/LICENSE-DejaVu.txt).
# Needs: python3 + fonttools (pip install fonttools). Output: hint-free TrueType subsets (Latin, Greek, Cyrillic, punctuation, currency incl. rupee,
# arrows, math operators, box drawing, geometric shapes, dingbats). The extension subsets again per PDF, so each export only embeds the glyphs it uses.
set -euo pipefail
SRC=${1:-/usr/share/fonts/truetype/dejavu}; OUT="$(dirname "$0")/../fonts"; mkdir -p "$OUT"
UNICODES="U+0020-007E,U+00A0-024F,U+0250-02FF,U+0300-036F,U+0370-03FF,U+0400-052F,U+1E00-1EFF,U+2000-206F,U+2070-209F,U+20A0-20CF,U+2100-214F,U+2150-218F,U+2190-21FF,U+2200-22FF,U+2300-23FF,U+2500-259F,U+25A0-25FF,U+2600-26FF,U+2700-27BF,U+27F0-27FF,U+2900-297F,U+2B00-2BFF,U+FB00-FB06,U+FFFD"
for f in DejaVuSans DejaVuSans-Bold DejaVuSans-Oblique DejaVuSans-BoldOblique DejaVuSansMono DejaVuSansMono-Bold; do
  pyftsubset "$SRC/$f.ttf" --unicodes="$UNICODES" --no-hinting --layout-features='' --drop-tables+=GSUB,GPOS,GDEF,kern,DSIG,hdmx,LTSH,VDMX,gasp,MATH \
    --name-IDs=1,2,4,6 --notdef-outline --output-file="$OUT/$f.ttf"
done
