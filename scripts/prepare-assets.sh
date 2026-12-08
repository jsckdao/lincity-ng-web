#!/usr/bin/env bash
#
# scripts/prepare-assets.sh — 整理 LinCity-NG 运行期资源到 web/assets/
#
# web/assets/ 就是运行期的 appDataDir 根目录（见 src/lincity-ng/Config.cpp 的
# appDataDir 选项，以及 src/lincity-ng/Sound.cpp / HelpWindow.cpp / FontManager.cpp
# / GameView.cpp 里 "appDataDir / <子目录>" 的用法）。因此 assets 内部的相对路径
# 必须和 data/ 下保持完全一致：
#
#   assets/fonts/sans.ttf
#   assets/fonts/NotoSansSC-Regular.otf   (中文字体，回退用)
#   assets/fonts/OFL-NotoSansSC.txt        (中文字体的许可文本)
#   assets/gui/mainmenu.xml            (经 xsltproc 变换)
#   assets/gui/dialogs/portdialog.xml  (经 xsltproc 变换)
#   assets/images/**                   (.png + .xml)
#   assets/sounds/*.wav + sounds.xml
#   assets/music/default/*.ogg + default.xml
#   assets/opening/*.scn.gz
#   assets/help/en/*.xml
#   assets/locale/zh_CN.json           (消息目录，由 scripts/po2json.py 生成)
#
# 用法:
#   scripts/prepare-assets.sh                # NLS=enabled（默认）
#   scripts/prepare-assets.sh disabled       # NLS=disabled
#   NLS=disabled scripts/prepare-assets.sh   # 同上（环境变量方式）
#   scripts/prepare-assets.sh --no-manifest  # 不生成 assets.json / assets.idx
#
# 幂等: 每次运行先删除自己管理的子目录（fonts gui images sounds music opening
# help locale）再重建，重复执行结果一致（assets.json / assets.idx 内容也是确定性的，
# 不含时间戳）。assets/ 根目录下其它文件（例如 P2 自己生成的索引）不会被删除。
#
# 只读 data/，不修改任何源文件。

set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
DATA_DIR="$REPO_ROOT/data"
OUT_DIR="$REPO_ROOT/web/assets"

# ---------------------------------------------------------------- 参数 ------

NLS_VALUE="enabled"
WRITE_MANIFEST=1

for arg in "$@"; do
  case "$arg" in
    -h|--help)
      sed -n '2,32p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    --no-manifest)
      WRITE_MANIFEST=0
      ;;
    enabled|disabled)
      NLS_VALUE="$arg"
      ;;
    *)
      echo "错误: 未知参数 '$arg'（可选: enabled | disabled | --no-manifest | --help）" >&2
      exit 2
      ;;
  esac
done
# 环境变量优先级低于显式位置参数
if [ "$#" -eq 0 ] && [ -n "${NLS:-}" ]; then
  case "$NLS" in
    enabled|disabled) NLS_VALUE="$NLS" ;;
    *) echo "错误: 环境变量 NLS 必须是 enabled 或 disabled（当前: '$NLS'）" >&2; exit 2 ;;
  esac
fi

# ------------------------------------------------------------ 依赖检查 ------

die() { echo "错误: $*" >&2; exit 1; }

command -v xsltproc >/dev/null 2>&1 || die \
  "找不到 xsltproc（GUI XML 变换需要它）。macOS: brew install libxslt；Debian: apt install xsltproc。"
command -v rsync >/dev/null 2>&1 || die "找不到 rsync。"
command -v python3 >/dev/null 2>&1 || die \
  "找不到 python3（消息目录的转换和字形覆盖检查都需要它）。"
# fontTools 是字形覆盖检查需要的：缺了它就直接报错，不能静默跳过。
python3 -c "import fontTools" >/dev/null 2>&1 || die \
  "找不到 python3 的 fontTools 模块（字形覆盖检查需要它）。macOS: pip3 install fonttools；Debian: apt install python3-fonttools。"

XMLLINT=""
if command -v xmllint >/dev/null 2>&1; then
  XMLLINT="$(command -v xmllint)"
elif command -v python3 >/dev/null 2>&1; then
  XMLLINT=""   # 退回 python3 校验
else
  die "xmllint 与 python3 都找不到，无法校验生成的 XML。"
fi
HAVE_PYTHON=0
command -v python3 >/dev/null 2>&1 && HAVE_PYTHON=1

[ -d "$DATA_DIR" ] || die "找不到数据目录 '$DATA_DIR'"

# ------------------------------------------------------------- 清理 ---------

MANAGED_SUBDIRS=(fonts gui images sounds music opening help locale)
for d in "${MANAGED_SUBDIRS[@]}"; do
  rm -rf "${OUT_DIR:?}/$d"
done
mkdir -p "$OUT_DIR"

# ----------------------------------------------------------- 复制资源 --------

# 字体
mkdir -p "$OUT_DIR/fonts"
rsync -a "$DATA_DIR/fonts/sans.ttf" "$OUT_DIR/fonts/"
# 中文字体：游戏只有一个字体族（sans），所以中文字体不是第二个字体族，而是
# sans 的回退字体（见 src/gui/FontManager.cpp 的 setFallbackFamily）。
# 源字体（8.3MB）故意不入库，入库的是子集化后的版本。
rsync -a "$DATA_DIR/fonts/NotoSansSC-Regular.otf" "$OUT_DIR/fonts/"
# 许可文本必须随字体一起分发（OFL 1.1）
rsync -a "$DATA_DIR/fonts/OFL-NotoSansSC.txt" "$OUT_DIR/fonts/"

# 中文字体的垂直度量必须和 sans.ttf 一致。
#
# SDL3_ttf 用「字形自己那个字体的 ascent」定位基线（CollectGlyphs() 里的
# pos->y = y + F26Dot6(pos->font->ascent)），而 src/gui/Paragraph.cpp 用主字体
# （sans）的行高来合成每一行。Noto Sans SC 的 ascent 是 1.16em、DejaVu Sans
# 只有 0.93em，于是中文整体下沉并且下半部分被裁掉。这里把输出目录里的中文字体
# 的 hhea / OS/2 垂直度量改成 sans.ttf 的（字形、cmap、name 都不动），只改
# web/assets 里的副本，不改 data/ 里的源文件。幂等，重复执行结果一致。
python3 "$SCRIPT_DIR/match-font-metrics.py" \
  "$OUT_DIR/fonts/NotoSansSC-Regular.otf" "$OUT_DIR/fonts/sans.ttf" \
  || die "对齐中文字体的垂直度量失败（见上面的输出）"

# 消息目录（po -> json）。运行期由 i18n::loadCatalog() 读入内存。
mkdir -p "$OUT_DIR/locale"
python3 "$SCRIPT_DIR/po2json.py" \
  "$DATA_DIR/locale/zh_CN.po" "$OUT_DIR/locale/zh_CN.json" \
  || die "po2json.py 转换 data/locale/zh_CN.po 失败"

# 图片（.png + .xml；.svg/.xcf 等美术源文件不要）
mkdir -p "$OUT_DIR/images"
rsync -a --prune-empty-dirs \
  --include='*/' --include='*.png' --include='*.xml' --exclude='*' \
  "$DATA_DIR/images/" "$OUT_DIR/images/"

# 音效
mkdir -p "$OUT_DIR/sounds"
rsync -a --prune-empty-dirs \
  --include='*/' --include='*.wav' --include='sounds.xml' --exclude='*' \
  "$DATA_DIR/sounds/" "$OUT_DIR/sounds/"

# 音乐（默认主题）
mkdir -p "$OUT_DIR/music/default"
rsync -a --prune-empty-dirs \
  --include='*/' --include='*.ogg' --include='default.xml' --exclude='*' \
  "$DATA_DIR/music/default/" "$OUT_DIR/music/default/"

# 新手剧本（只取 .scn.gz；.pov/.tga.gz/.fnt/.raw/text1 等是历史遗留，运行期不用）
mkdir -p "$OUT_DIR/opening"
rsync -a --prune-empty-dirs \
  --include='*/' --include='*.scn.gz' --exclude='*' \
  "$DATA_DIR/opening/" "$OUT_DIR/opening/"

# 帮助文档（本轮只发英文）
mkdir -p "$OUT_DIR/help/en"
rsync -a --prune-empty-dirs \
  --include='*/' --include='*.xml' --exclude='*' \
  "$DATA_DIR/help/en/" "$OUT_DIR/help/en/"

# ------------------------------------------------------- GUI XML 变换 -------

GUI_XSL="$DATA_DIR/gui/identity.xsl"
DIALOGS_XSL="$DATA_DIR/gui/dialogs/dialogs.xsl"
[ -f "$GUI_XSL" ] || die "找不到 XSL: $GUI_XSL"
[ -f "$DIALOGS_XSL" ] || die "找不到 XSL: $DIALOGS_XSL"

mkdir -p "$OUT_DIR/gui/dialogs"

gui_count=0
for f in "$DATA_DIR"/gui/*.xml; do
  [ -e "$f" ] || die "没有找到 data/gui/*.xml"
  base="$(basename "$f")"
  # 显式指定样式表（不依赖源文件里的 <?xml-stylesheet?> PI）
  xsltproc -o "$OUT_DIR/gui/$base" \
    --stringparam NLS "$NLS_VALUE" \
    "$GUI_XSL" "$f" || die "xsltproc 变换失败: $f"
  gui_count=$((gui_count + 1))
done

dialog_count=0
for f in "$DATA_DIR"/gui/dialogs/*.xml; do
  [ -e "$f" ] || die "没有找到 data/gui/dialogs/*.xml"
  base="$(basename "$f")"
  xsltproc -o "$OUT_DIR/gui/dialogs/$base" \
    --stringparam NLS "$NLS_VALUE" \
    "$DIALOGS_XSL" "$f" || die "xsltproc 变换失败: $f"
  dialog_count=$((dialog_count + 1))
done

# ------------------------------------------------------------ XML 校验 -------

validate_xml() {
  local f="$1"
  if [ -n "$XMLLINT" ]; then
    "$XMLLINT" --noout "$f"
  else
    python3 -c 'import sys, xml.etree.ElementTree as ET; ET.parse(sys.argv[1])' "$f"
  fi
}

xml_checked=0
while IFS= read -r -d '' f; do
  validate_xml "$f" || die "XML 校验失败: $f"
  xml_checked=$((xml_checked + 1))
done < <(find "$OUT_DIR/gui" "$OUT_DIR/images" "$OUT_DIR/help" \
              "$OUT_DIR/sounds" "$OUT_DIR/music" -type f -name '*.xml' -print0)

# ------------------------------------------- if-NLS 剥离结果校验 -------------

OPTS="$OUT_DIR/gui/options.xml"
[ -f "$OPTS" ] || die "缺少 $OPTS"
if [ "$NLS_VALUE" = "disabled" ]; then
  for marker in 'if-NLS' 'LanguagePrev' 'LanguageNext' 'languageParagraph'; do
    if grep -q -- "$marker" "$OPTS"; then
      die "NLS=disabled 但 options.xml 仍含 '$marker'（if-NLS 块未按预期剥离）"
    fi
  done
  nls_note="已剥离（未找到语言选择 UI）"
else
  for marker in 'LanguagePrev' 'LanguageNext' 'languageParagraph'; do
    if ! grep -q -- "$marker" "$OPTS"; then
      die "NLS=enabled 但 options.xml 缺少 '$marker'（if-NLS 块未按预期保留）"
    fi
  done
  nls_note="已保留（语言选择 UI 在位）"
fi

# ------------------------------------------------- 字形覆盖检查（fontTools）---
#
# 游戏中会出现的每一个字符都必须能被 sans.ttf（DejaVu Sans）或
# NotoSansSC-Regular.otf 画出来，否则界面上会出现豆腐块（tofu）。
# 检查的字符集：
#   * data/locale/zh_CN.po 的全部字符（消息目录的原文和译文）
#   * data/gui/**/*.xml 的全部字符（界面上的文字）
#
# 缺字就让脚本失败，并把缺字列出来。

python3 - "$DATA_DIR" "$OUT_DIR" <<'PYEOF' || die "字形覆盖检查失败（见上面的输出）"
import glob, io, os, sys

data_dir, out_dir = sys.argv[1], sys.argv[2]

from fontTools.ttLib import TTFont


def codepoints(path):
    font = TTFont(path, lazy=True)
    cps = set()
    for table in font['cmap'].tables:
        cps.update(table.cmap.keys())
    font.close()
    return cps


primary = codepoints(os.path.join(out_dir, 'fonts', 'sans.ttf'))
fallback = codepoints(os.path.join(out_dir, 'fonts', 'NotoSansSC-Regular.otf'))
covered = primary | fallback

# The characters of the message catalogue.
texts = []
po = os.path.join(data_dir, 'locale', 'zh_CN.po')
if os.path.exists(po):
    texts.append(io.open(po, encoding='utf-8').read())
json_path = os.path.join(out_dir, 'locale', 'zh_CN.json')
if os.path.exists(json_path):
    texts.append(io.open(json_path, encoding='utf-8').read())

# The characters of the GUI documents.
for pattern in ('gui/*.xml', 'gui/dialogs/*.xml'):
    for name in sorted(glob.glob(os.path.join(data_dir, pattern))):
        texts.append(io.open(name, encoding='utf-8').read())

used = set()
for text in texts:
    used.update(ord(ch) for ch in text)

# The control characters and the space are not glyphs.
used = {cp for cp in used if cp >= 0x20 and cp != 0x7f}

missing = sorted(cp for cp in used if cp not in covered)
print('字形覆盖检查: %d 个字符, sans.ttf %d 码位, NotoSansSC %d 码位'
      % (len(used), len(primary), len(fallback)))
if missing:
    print('缺少 %d 个字形:' % len(missing))
    for cp in missing[:80]:
        print('  U+%04X  %s' % (cp, chr(cp)))
    sys.exit(1)
print('字形覆盖检查: 0 缺字')
PYEOF

# ----------------------------------------------------------- 资源清单 --------
#
# assets.json  : JSON 清单，给 JS / 调试用
# assets.idx   : 行式清单，给 C++ 用（避免在 wasm 里塞一个 JSON 解析器）
#                 每行:  path<TAB>bytes ，按 path 排序

if [ "$WRITE_MANIFEST" -eq 1 ] && [ "$HAVE_PYTHON" -eq 1 ]; then
  python3 - "$OUT_DIR" "$NLS_VALUE" <<'PYEOF'
import json, os, sys

out_dir, nls = sys.argv[1], sys.argv[2]
GROUPS = ["fonts", "gui", "images", "sounds", "music", "opening", "help",
          "locale"]
MIME = {
    ".png": "image/png", ".xml": "application/xml", ".wav": "audio/wav",
    ".ogg": "audio/ogg", ".gz": "application/gzip", ".ttf": "font/ttf",
    ".json": "application/json", ".otf": "font/otf", ".txt": "text/plain",
}

files = []
for root, dirs, names in os.walk(out_dir):
    dirs.sort()
    for name in sorted(names):
        full = os.path.join(root, name)
        rel = os.path.relpath(full, out_dir)
        if rel in ("assets.json", "assets.idx"):
            continue
        ext = os.path.splitext(name)[1].lower()
        files.append({
            "path": rel.replace(os.sep, "/"),
            "bytes": os.path.getsize(full),
            "group": rel.replace(os.sep, "/").split("/")[0],
            "mime": MIME.get(ext, "application/octet-stream"),
        })

files.sort(key=lambda f: f["path"])
groups = {g: [] for g in GROUPS}
for f in files:
    groups.setdefault(f["group"], []).append(f["path"])

manifest = {
    "version": 1,
    "nls": nls,
    "root": "assets",
    "totalBytes": sum(f["bytes"] for f in files),
    "totalFiles": len(files),
    "groups": {k: sorted(v) for k, v in sorted(groups.items())},
    "files": files,
}
with open(os.path.join(out_dir, "assets.json"), "w", encoding="utf-8") as fh:
    json.dump(manifest, fh, indent=1, sort_keys=True, ensure_ascii=False)
    fh.write("\n")

# The line based index that the C++ side reads (see src/util/AssetManager.cpp).
# It is the same list, but without any JSON: "path<TAB>bytes".
with open(os.path.join(out_dir, "assets.idx"), "w", encoding="utf-8") as fh:
    for f in files:
        fh.write("%s\t%d\n" % (f["path"], f["bytes"]))
PYEOF
fi

# ------------------------------------------------------------- 报告 ---------

echo
echo "=== web/assets 就绪 (NLS=$NLS_VALUE) ==="
printf '%-12s %8s %12s\n' "目录" "文件数" "体积"
for d in "${MANAGED_SUBDIRS[@]}"; do
  n=$(find "$OUT_DIR/$d" -type f | wc -l | tr -d ' ')
  s=$(du -sh "$OUT_DIR/$d" | awk '{print $1}')
  printf '%-12s %8s %12s\n' "$d" "$n" "$s"
done
n=$(find "$OUT_DIR" -type f | wc -l | tr -d ' ')
s=$(du -sh "$OUT_DIR" | awk '{print $1}')
printf '%-12s %8s %12s\n' "TOTAL" "$n" "$s"
echo
echo "GUI XML: $gui_count 个 data/gui/*.xml + $dialog_count 个 data/gui/dialogs/*.xml 已变换"
echo "XML 校验: $xml_checked 个文件全部通过（$( [ -n "$XMLLINT" ] && echo xmllint || echo python3 ElementTree )）"
echo "options.xml if-NLS: $nls_note"
[ "$WRITE_MANIFEST" -eq 1 ] && [ "$HAVE_PYTHON" -eq 1 ] && echo "清单: web/assets/assets.json + web/assets/assets.idx"
echo
