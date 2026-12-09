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
#   assets/gui/options.xml             (经 xsltproc 变换，并删掉分辨率/语言/全屏三行)
#   assets/gui/dialogs/portdialog.xml  (经 xsltproc 变换)
#   assets/images/**                   (.png + .xml)
#   assets/sounds/*.wav + sounds.xml
#   assets/music/default/*.ogg + default.xml
#   assets/opening/*.scn.gz
#   assets/help/<语言>/*.xml            (所有语言的帮助文档)
#   assets/locale/<语言>.json           (消息目录，由 scripts/po2json.py 生成)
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
      # 打印文件头部的注释块（从第 2 行到第一个空行），这样注释块的长度
      # 变了也不用改这里的行号。
      awk 'NR == 1 { next } /^$/ { exit } { sub(/^# ?/, ""); print }' \
        "${BASH_SOURCE[0]}"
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
#
# 上游的每一个 .po 都转：语言下拉列表是按资源清单里的 locale/*.json 自动
# 生成的（见 src/lincity-ng/MainMenu.cpp 的 updateOptionsMenu），所以打包了
# 几个目录，选项菜单里就有几个语言（外加 en 和 autodetect）。
#
# 转不出来的（.po 格式不对）跳过并警告，不让整个构建失败：那个语言就用
# 英文 msgid 运行。
mkdir -p "$OUT_DIR/locale"
locale_count=0
locale_failed=0
for po in "$DATA_DIR"/locale/*.po; do
  [ -e "$po" ] || die "data/locale/ 里没有 .po 文件"
  base="$(basename "$po" .po)"
  if out=$(python3 "$SCRIPT_DIR/po2json.py" \
             "$po" "$OUT_DIR/locale/$base.json" 2>&1); then
    locale_count=$((locale_count + 1))
    printf '  %-8s %s\n' "$base" \
      "$(printf '%s\n' "$out" | sed -n 's/^ *messages=/messages=/p')"
  else
    echo "警告: data/locale/$base.po 转换失败，已跳过该语言：" >&2
    printf '%s\n' "$out" | sed 's/^/  /' >&2
    rm -f "$OUT_DIR/locale/$base.json"
    locale_failed=$((locale_failed + 1))
  fi
done

# 消息目录里的 "language" 字段必须是目录名（也就是语言代码）：运行期用它
# 找帮助文档（src/lincity-ng/HelpWindow.cpp 的 getHelpFile）和显示当前语
# 言（MainMenu.cpp 的 languageDisplayName）。上游 hu.po 的头部写的是
# "Language: Hungarian"，那会让匈牙利语的帮助文档找不到（help/Hungarian/
# 不存在，会回退英文），所以这里统一改成目录名。
#
# po2json.py 写 JSON 的格式（indent=1, sort_keys=True, ensure_ascii=False）
# 和这里一样，所以重写之后的文件与原来逐字节相同（除了 language 字段）。
python3 - "$OUT_DIR/locale" <<'PYEOF' || die "修正消息目录的语言名失败"
import io, json, os, sys

locale_dir = sys.argv[1]
for name in sorted(os.listdir(locale_dir)):
    if not name.endswith('.json'):
        continue
    path = os.path.join(locale_dir, name)
    with io.open(path, encoding='utf-8') as f:
        data = json.load(f)
    want = os.path.splitext(name)[0]
    have = data.get('language')
    if have == want:
        continue
    data['language'] = want
    with io.open(path, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, sort_keys=True, indent=1)
        f.write('\n')
    print('  %-8s language %s -> %s' % (name, have, want))
PYEOF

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

# 帮助文档（所有语言）
#
# 上游自带 14 种语言的翻译（ca cs de el en es fr gd gl nl pt_BR ru sv tr），
# 还有中文（zh_CN）。帮助窗口按界面语言取文档（src/lincity-ng/HelpWindow.cpp
# 的 getHelpFile），取不到就回退英文 —— 所以整棵目录树都要打包。
#
# 上游的翻译里有 3 个土耳其语的 XML 是坏的（标签不配对），它们在下面的
# 校验里被跳过：该主题回退英文，而不是让整个构建失败。
mkdir -p "$OUT_DIR/help"
rsync -a --prune-empty-dirs \
  --include='*/' --include='*.xml' --exclude='*' \
  "$DATA_DIR/help/" "$OUT_DIR/help/"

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

# --------------------------------------- web 版的选项菜单（删掉三行）--------
#
# web 版里选项菜单的「分辨率」「语言」「全屏」三行都不显示：这三项只由
# 外部（宿主页 / 组件属性）决定，见 scripts/web/README.md。
#
# 上游的 data/gui/options.xml 不能改（桌面版还要用那三行），所以这里只改
# web 产物里的那一份。删掉的是
#
#   row 5: 分辨率（标题 cell + 控件 cell）
#   row 7: 全屏（标题 cell + 控件 cell）
#   row 8: 语言（标题 cell + 控件 cell，在 <if-NLS> 块里）
#
# 剩下的行重新编号（6 -> 5，9 -> 6），表格的 rows 也跟着改（9 -> 6）。
#
# 这个步骤在 GUI XML 变换之后：它改的是已经变换过的那一份文件。桌面版不走
# 这个脚本，所以桌面版的选项菜单一个像素都不变。
#
# 语言那一行在 NLS=disabled 时已经被 XSLT 剥掉了（<if-NLS> 块），所以两种
# NLS 设置的结果是一样的：web 产物里永远没有语言选择。

OPTS="$OUT_DIR/gui/options.xml"
[ -f "$OPTS" ] || die "缺少 $OPTS"

python3 - "$OPTS" <<'PYEOF' || die "改写 web 版的选项菜单失败（见上面的输出）"
import io, re, sys

path = sys.argv[1]

# The rows of the options menu that the web build does not show.
DROP_ROWS = (5, 7, 8)

# A tag of the document.  The attribute values are quoted, so a '>' inside a
# value does not end the tag.
TAG_RE = re.compile(
    r'<(?P<close>/)?(?P<name>[A-Za-z_][-\w.]*)'
    r'(?P<attrs>(?:"[^"]*"|\'[^\']*\'|[^>"\'])*?)'
    r'(?P<selfclose>/)?>', re.S)
ROW_RE = re.compile(r'(\brow\s*=\s*")(\d+)(")')
ROWS_RE = re.compile(r'(\brows\s*=\s*")(\d+)(")')


def fail(msg):
    sys.stderr.write('错误: %s\n' % msg)
    sys.exit(1)


with io.open(path, encoding='utf-8') as f:
    text = f.read()

tags = list(TAG_RE.finditer(text))

# The table of the options menu: the first TableLayout of the document is the
# outer one (the nested ones come later).
outer = None
for m in tags:
    if (m.group('name') == 'TableLayout' and not m.group('close')
            and not m.group('selfclose')):
        outer = m
        break
if outer is None:
    fail('%s 里没有 TableLayout' % path)

rows_m = ROWS_RE.search(outer.group('attrs'))
if not rows_m:
    fail('%s 的 TableLayout 没有 rows 属性' % path)
old_rows = int(rows_m.group(2))

# The depth of the nested tables: a cell of the outer table is at depth 1.
table_depth = 0
depth_at = {}
for m in tags:
    name = m.group('name')
    if m.group('close'):
        if name == 'TableLayout':
            table_depth -= 1
        continue
    if m.group('selfclose'):
        continue
    if name == 'cell':
        depth_at[m.start()] = table_depth
    if name == 'TableLayout':
        table_depth += 1

# The extent of every cell (the nested ones included).
stack = []
spans = []
for m in tags:
    if m.group('name') != 'cell':
        continue
    if m.group('close'):
        start, row = stack.pop()
        spans.append((start, m.end(), row, depth_at[start]))
    elif not m.group('selfclose'):
        row_m = ROW_RE.search(m.group('attrs'))
        if not row_m:
            fail('%s 里有一个没有 row 属性的 cell' % path)
        stack.append((m.start(), int(row_m.group(2))))

top = [s for s in spans if s[3] == 1]
if not top:
    fail('%s 的选项菜单里没有找到 cell' % path)


def new_row(old):
    """The new number of a row: every deleted row before it shifts it up."""
    return old - len([d for d in DROP_ROWS if d < old])


kept = [s for s in top if s[2] not in DROP_ROWS]
dropped = [s for s in top if s[2] in DROP_ROWS]
if not dropped:
    fail('%s 里没有找到要删掉的行（上游的 options.xml 变了？）' % path)

new_rows = max(new_row(s[2]) for s in kept)
if new_rows != old_rows - len(DROP_ROWS):
    fail('%s 的表格有 %d 行，删掉 %d 行之后应该是 %d 行，实际是 %d 行'
         % (path, old_rows, len(DROP_ROWS), old_rows - len(DROP_ROWS),
            new_rows))

# The comment in front of a deleted cell goes with it.
cuts = []
for start, end, row, depth in dropped:
    head = text[:start].rstrip()
    if head.endswith('-->'):
        c = head.rfind('<!--')
        if c >= 0:
            start = c
    cuts.append((start, end))

# The new number of the rows that are kept.
renumber = []
for start, end, row, depth in kept:
    m = TAG_RE.match(text, start)
    attrs = m.group('attrs')
    new_attrs = ROW_RE.sub(
        lambda mm: mm.group(1) + str(new_row(row)) + mm.group(3), attrs, count=1)
    if new_attrs == attrs and new_row(row) != row:
        fail('cannot renumber the row %d' % row)
    renumber.append((m.start(), m.end(), new_attrs))

# Apply the changes from the back to the front, so that the offsets of the
# changes that are still to come stay valid.
edits = [(start, end, '') for start, end in cuts]
for start, end, new_attrs in renumber:
    tag = TAG_RE.match(text, start)
    whole = tag.group(0)
    edits.append((start, end, whole.replace(tag.group('attrs'), new_attrs, 1)))

out = text
for start, end, replacement in sorted(edits, reverse=True):
    out = out[:start] + replacement + out[end:]

# The number of the rows of the table.
new_outer_attrs = ROWS_RE.sub(
    lambda mm: mm.group(1) + str(new_rows) + mm.group(3), outer.group('attrs'),
    count=1)
new_outer_tag = outer.group(0).replace(outer.group('attrs'), new_outer_attrs, 1)
out = out[:outer.start()] + new_outer_tag + out[outer.end():]

with io.open(path, 'w', encoding='utf-8') as f:
    f.write(out)

print('  options.xml: %d 行 -> %d 行（删掉了分辨率 / 全屏 / 语言三行，'
      '共 %d 个 cell）' % (old_rows, new_rows, len(dropped)))
PYEOF

# ------------------------------------------------------------ XML 校验 -------

# 校验一个 XML 文件。
# 第二个参数是 quiet：quiet=1 时不打印解析器的错误信息（调用者自己打印
# 一条更清楚的警告）。
validate_xml() {
  local f="$1" quiet="${2:-0}"
  if [ -n "$XMLLINT" ]; then
    if [ "$quiet" = "1" ]; then
      "$XMLLINT" --noout "$f" 2>/dev/null
    else
      "$XMLLINT" --noout "$f"
    fi
  else
    if [ "$quiet" = "1" ]; then
      python3 -c 'import sys, xml.etree.ElementTree as ET; ET.parse(sys.argv[1])' \
        "$f" 2>/dev/null
    else
      python3 -c 'import sys, xml.etree.ElementTree as ET; ET.parse(sys.argv[1])' \
        "$f"
    fi
  fi
}

xml_checked=0
xml_skipped=0
while IFS= read -r -d '' f; do
  case "$f" in
    "$OUT_DIR/help/"*)
      # 上游的翻译里有几个坏文件（标签不配对）。它们不能进资源清单：该
      # 主题会回退到英文文档（HelpWindow::getHelpFile 的回退链），而不是
      # 让整个构建失败。上游的文件一个字都不改。
      if validate_xml "$f" 1; then
        xml_checked=$((xml_checked + 1))
      else
        echo "警告: 跳过 data/help/${f#"$OUT_DIR/help/"}" \
          "（XML 解析失败，该主题回退英文）" >&2
        rm -f "$f"
        xml_skipped=$((xml_skipped + 1))
      fi
      ;;
    *)
      validate_xml "$f" || die "XML 校验失败: $f"
      xml_checked=$((xml_checked + 1))
      ;;
  esac
done < <(find "$OUT_DIR/gui" "$OUT_DIR/images" "$OUT_DIR/help" \
              "$OUT_DIR/sounds" "$OUT_DIR/music" -type f -name '*.xml' -print0)

# ------------------------------------------- if-NLS 剥离结果校验 -------------
#
# web 版的选项菜单没有语言选择那一行：语言只由外部（宿主页 / 组件属性）
# 决定。所以两种 NLS 设置下 web 产物里都不该有语言选择的组件（桌面版的
# data/gui/options.xml 里有，web 产物里没有）。
#
# NLS=disabled 时还要检查 <if-NLS> 本身：XSLT 把它整个换成了它的内容。

[ -f "$OPTS" ] || die "缺少 $OPTS"
for marker in 'LanguagePrev' 'LanguageNext' 'languageParagraph'; do
  if grep -q -- "$marker" "$OPTS"; then
    die "web 产物的 options.xml 仍含 '$marker'（语言选择那一行已被删除）"
  fi
done
if [ "$NLS_VALUE" = "disabled" ]; then
  if grep -q -- 'if-NLS' "$OPTS"; then
    die "NLS=disabled 但 options.xml 仍含 'if-NLS'（if-NLS 块未按预期剥离）"
  fi
  nls_note="已剥离（web 版没有语言选择 UI）"
else
  nls_note="已剥离（web 版没有语言选择 UI，桌面版才有）"
fi

# ------------------------------- 选项菜单里被删掉的三行（web 版的校验）--------
#
# 分辨率 / 语言 / 全屏这三行在 web 版里不存在了，所以它们的组件不许出现在
# web 产物里（上游的 data/gui/options.xml 里还有，桌面版要用）。
#
# Fullscreen 用组件名（name="Fullscreen"）来查：useFullScreen 是配置项的
# 名字，不是组件，不能误伤。

for marker in 'ResolutionPrev' 'ResolutionNext' 'resolutionParagraph' \
              'LanguagePrev' 'LanguageNext' 'languageParagraph'; do
  if grep -q -- "$marker" "$OPTS"; then
    die "web 产物的 options.xml 仍含 '$marker'（分辨率/语言/全屏三行已被删除）"
  fi
done
if grep -q -- 'name="Fullscreen"' "$OPTS"; then
  die "web 产物的 options.xml 仍含 'Fullscreen'（分辨率/语言/全屏三行已被删除）"
fi

# ------------------------------------------------- 字形覆盖检查（fontTools）---
#
# 游戏中会出现的每一个字符都必须能被游戏当时加载的字体画出来，否则界面上
# 会出现豆腐块（tofu）。
#
# 关键是**按语言**判定：CJK 字体（NotoSansSC-Regular.otf）只是 sans.ttf 的
# 回退字体，而且只在需要它的语言下才加载（见 src/lincity-ng/main.cpp 的
# needsCjkFont()）。所以不能把两套字体的码位并成一把梭：日语界面不加载
# CJK 字体时，假名必须 sans 自己有。
#
# 每种语言检查的字符集：
#   * data/locale/<语言>.po 的全部字符（消息目录的原文和译文）
#   * data/help/<语言>/*.xml 的全部字符（该语言的帮助文档）
#   * data/gui/**/*.xml 的全部字符（界面上的文字，每种语言都要显示）
#
# 判定：
#   * 不加载 CJK 字体的语言：字符必须全部被 sans.ttf 覆盖，否则是硬错误
#     （那个字符在屏幕上一定是豆腐块，而 sans.ttf 不会重新子集化）。
#   * 加载 CJK 字体的语言（zh_*/zh/ja_*/ja/ko_*/ko）：sans.ttf 没有的字符
#     由 CJK 字体补。如果连 CJK 字体也没有 —— 但完整的源字体有 —— 那只是
#     入库的子集过时了（scripts/subset-font.py 要重新跑），是警告；只有连
#     完整的源字体都没有的字符才是硬错误。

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


def read_chars(path):
    """The code points of a file.  The control characters are not glyphs."""
    with io.open(path, encoding='utf-8', errors='replace') as f:
        return {ord(c) for c in f.read() if ord(c) >= 0x20 and ord(c) != 0x7f}


# The primary font of the game (DejaVu Sans) and the CJK fallback font.
sans = codepoints(os.path.join(out_dir, 'fonts', 'sans.ttf'))
cjk = codepoints(os.path.join(out_dir, 'fonts', 'NotoSansSC-Regular.otf'))

# The complete source font of the CJK fallback is not in the repository (it is
# 13MB); the repository has a subset of it.  When the complete font is
# available, the check can tell "the subset is out of date" from "the
# character does not exist at all".
cjk_source = None
for candidate in (os.environ.get('LINCITY_CJK_SOURCE_FONT'),
                   os.path.expanduser('~/Library/Fonts/NotoSansSC.ttf'),
                   os.path.expanduser('~/.local/share/fonts/NotoSansSC.ttf')):
    if candidate and os.path.exists(candidate):
        try:
            cjk_source = codepoints(candidate)
        except Exception:
            cjk_source = None
        break


def needs_cjk(lang):
    """The languages that load the CJK font (see needsCjkFont() in
    src/lincity-ng/main.cpp).  Only they may use it to fill the gaps of the
    primary font."""
    return (lang == 'zh' or lang.startswith('zh_')
            or lang == 'ja' or lang.startswith('ja_')
            or lang == 'ko' or lang.startswith('ko_'))


# The characters of the GUI documents: they are shown in every language.
gui_chars = set()
for pattern in ('gui/*.xml', 'gui/dialogs/*.xml'):
    for name in sorted(glob.glob(os.path.join(data_dir, pattern))):
        gui_chars |= read_chars(name)

# The languages: every message catalogue and every help directory.
languages = set()
for name in sorted(glob.glob(os.path.join(data_dir, 'locale', '*.po'))):
    languages.add(os.path.splitext(os.path.basename(name))[0])
help_root = os.path.join(data_dir, 'help')
if os.path.isdir(help_root):
    for name in sorted(os.listdir(help_root)):
        if os.path.isdir(os.path.join(help_root, name)):
            languages.add(name)
languages = sorted(languages)

print('字形覆盖检查: %d 种语言, sans.ttf %d 码位, NotoSansSC %d 码位'
      % (len(languages), len(sans), len(cjk)))

errors = 0
stale = 0
for lang in languages:
    used = set(gui_chars)
    po = os.path.join(data_dir, 'locale', lang + '.po')
    if os.path.exists(po):
        used |= read_chars(po)
    helpdir = os.path.join(help_root, lang)
    if os.path.isdir(helpdir):
        for name in sorted(glob.glob(os.path.join(helpdir, '*.xml'))):
            used |= read_chars(name)

    # The characters that the primary font does not have.
    gap = used - sans
    if not gap:
        print('  %-8s %5d 个字符  sans.ttf 全覆盖' % (lang, len(used)))
        continue

    if not needs_cjk(lang):
        # The CJK font is not loaded for this language: every one of these
        # characters would be a tofu on the screen.
        print('  %-8s %5d 个字符  sans.ttf 缺 %d 个（该语言不加载 CJK 字体）'
              % (lang, len(used), len(gap)))
        for cp in sorted(gap)[:80]:
            print('      U+%04X  %s' % (cp, chr(cp)))
        errors += 1
        continue

    # The language loads the CJK font: it fills the gaps of the primary font.
    missing = gap - cjk
    if not missing:
        print('  %-8s %5d 个字符  sans.ttf 缺 %d 个，由 CJK 字体补上'
              % (lang, len(used), len(gap)))
        continue
    if cjk_source is not None and not missing <= cjk_source:
        # Not even the complete font has these characters: they are lost.
        print('  %-8s %5d 个字符  缺 %d 个（sans.ttf 和 CJK 字体都没有）'
              % (lang, len(used), len(missing)))
        for cp in sorted(missing)[:80]:
            print('      U+%04X  %s' % (cp, chr(cp)))
        errors += 1
        continue
    # The characters are in the complete font, but not in the subset that is
    # shipped: the subset has to be generated again.
    print('  %-8s %5d 个字符  CJK 字体子集缺 %d 个（需要重新子集化）'
          % (lang, len(used), len(missing)))
    stale += 1

if errors:
    print('字形覆盖检查: %d 种语言有缺字' % errors)
    sys.exit(1)
if stale:
    print('字形覆盖检查: 0 硬缺字，但 %d 种语言的 CJK 字体子集需要重新生成'
          % stale)
else:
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
[ "$xml_skipped" -gt 0 ] && \
  echo "XML 跳过: $xml_skipped 个帮助文档解析失败（上游的坏翻译，该主题回退英文）"
echo "消息目录: $locale_count 个 .po 已转换（$locale_failed 个失败）"
echo "options.xml if-NLS: $nls_note"
echo "options.xml: 分辨率 / 语言 / 全屏三行已从 web 产物里删除（桌面版不变）"
[ "$WRITE_MANIFEST" -eq 1 ] && [ "$HAVE_PYTHON" -eq 1 ] && echo "清单: web/assets/assets.json + web/assets/assets.idx"
echo
