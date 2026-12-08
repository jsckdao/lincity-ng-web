#!/usr/bin/env python3
"""Machine-translate the LinCity-NG help documents into Simplified Chinese.

    python3 scripts/translate-help.py [options]

The help documents live in data/help/<lang>/<topic>.xml, one file per topic
(81 topics for "en").  This script reads data/help/en/, asks the MiniMax text
model (through the "mmx" command line client) to translate every visible
string into Simplified Chinese, and writes the result to data/help/zh_CN/
with exactly the same file names.

What is kept and what is translated
-----------------------------------
Only the *visible text* is translated.  Everything else is copied byte for
byte from the English original: the XML declaration, the tab indentation, the
element names, the attribute names and the attribute values (href, src,
style, halign, color).  The game resolves the topic of a link from the file
name, so neither the file names nor the attributes may change.

The file is therefore not re-serialised with xml.etree (that would reorder the
attributes and re-indent the document); instead the English text is scanned
into tags and text runs, only the text runs are replaced.

Translation units
-----------------
  * leaf unit: an element without child elements whose own text is not
    empty.  The whole text is translated as one unit.
  * mixed unit: an element that has child elements *and* own text.  Its
    content is assembled as "prefix PLACEHOLDER suffix", where the
    placeholder (⟦0⟧, ⟦1⟧ ...) stands for an already translated child
    element, and the translated string is split again at the placeholders
    afterwards.

The child elements of a mixed unit are leaves, so they are translated first
(phase A) and their final wording is handed to the model in the second
request (phase B) as the legend of that unit's placeholders ("marks").  This
keeps the wording of a link identical in the link itself and in the sentence
around it, and it keeps the model from inventing a second wording for the
same word ("not allowed" next to a link that says "不允许").

Files without mixed content need one request; the 13 files that have mixed
content need two (one for the leaves, one for the mixed sentences).

Two further checks make the result verifiable: the model must keep the
placeholders unchanged, and the translation must not contain untranslated
English words (button names and the game name excepted).  A unit that fails
a check is retried (at most three times) and, if it still fails, keeps its
English original -- an English paragraph is better than a broken file.

Every request/response pair is cached below
.opencode/tasks/help-i18n/mm-cache/, so the script can be interrupted and
restarted without paying for the same translation twice.

The script finishes with a self check of the generated files: valid XML, the
same tags and attributes as the English original, unbroken links, the same
number of text nodes and -- most important for the web build -- a list of the
characters that the shipped fonts cannot draw.

The script has no third party dependency except fontTools, which is only
needed for the glyph coverage check.
"""

import argparse
import io
import json
import os
import re
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

# --------------------------------------------------------------------------
# 默认路径
# --------------------------------------------------------------------------

SRC_DIR = os.path.join(ROOT, 'data', 'help', 'en')
DST_DIR = os.path.join(ROOT, 'data', 'help', 'zh_CN')
PO_FILE = os.path.join(ROOT, 'data', 'locale', 'zh_CN.po')
CACHE_DIR = os.path.join(ROOT, '.opencode', 'tasks', 'help-i18n', 'mm-cache')
FONT_CJK = os.path.join(ROOT, 'data', 'fonts', 'NotoSansSC-Regular.otf')
FONT_LATIN = os.path.join(ROOT, 'data', 'fonts', 'sans.ttf')

# 占位符：⟦n⟧，n 在**每个单元内部**从 0 开始编号
MARK_RE = re.compile(r'⟦(\d+)⟧')

# XML 扫描：注释、处理指令、开始/结束标签
TOKEN_RE = re.compile(r'<!--.*?-->|<\?.*?\?>|</?[A-Za-z_][^<>]*>', re.S)
# 属性：name="value"
ATTR_RE = re.compile(r'([A-Za-z_][\w:.-]*)\s*=\s*"([^"]*)"'
                     r"|([A-Za-z_][\w:.-]*)\s*=\s*'([^']*)'")

MT_COMMENT = '<!-- MT: machine translated (%s), please review. -->'


# --------------------------------------------------------------------------
# 极简 XML 扫描器
#
# 只做「切分」不做「重建」：把原文切成标签与文本片段，并记录每个片段在
# 原文中的位置，这样替换文本时其它字节一个都不会动。
# --------------------------------------------------------------------------

class Elem(object):
    """一个元素节点。"""

    __slots__ = ('tag', 'attrs', 'open_tok', 'close_tok', 'children', 'parent')

    def __init__(self, tag, attrs, open_tok):
        self.tag = tag
        self.attrs = attrs
        self.open_tok = open_tok
        self.close_tok = None
        self.children = []
        self.parent = None

    def is_elem(self, node):
        return isinstance(node, Elem)

    def texts(self):
        """元素内部的全部文本片段。"""
        return [c.text for c in self.children if isinstance(c, TextNode)]


class TextNode(object):
    """元素内部的一段文本（对应原文的一个文本片段）。"""

    __slots__ = ('tok', 'text', 'parent')

    def __init__(self, tok, text, parent):
        self.tok = tok
        self.text = text
        self.parent = parent


class RawNode(object):
    """注释之类的原样保留的片段。"""

    __slots__ = ('tok', 'parent')

    def __init__(self, tok, parent):
        self.tok = tok
        self.parent = parent


def tokenize(text):
    """把原文切成 [(kind, start, end)]，kind 为 text/comment/decl/tag。"""
    tokens = []
    pos = 0
    for m in TOKEN_RE.finditer(text):
        if m.start() > pos:
            tokens.append(('text', pos, m.start()))
        tok = m.group(0)
        if tok.startswith('<!--'):
            kind = 'comment'
        elif tok.startswith('<?'):
            kind = 'decl'
        else:
            kind = 'tag'
        tokens.append((kind, m.start(), m.end()))
        pos = m.end()
    if pos < len(text):
        tokens.append(('text', pos, len(text)))
    return tokens


def parse_attrs(raw):
    """把属性串解析成字典（保持原值，不做任何转义处理）。"""
    attrs = {}
    for m in ATTR_RE.finditer(raw):
        if m.group(1) is not None:
            attrs[m.group(1)] = m.group(2)
        else:
            attrs[m.group(3)] = m.group(4)
    return attrs


def build_tree(tokens, text):
    """由片段列表建树，返回根元素。"""
    root = None
    stack = []
    for i, (kind, start, end) in enumerate(tokens):
        if kind == 'text':
            if stack:
                stack[-1].children.append(
                    TextNode(i, text[start:end], stack[-1]))
        elif kind in ('comment', 'decl'):
            if stack:
                stack[-1].children.append(RawNode(i, stack[-1]))
        else:
            tok = text[start:end]
            if tok.startswith('</'):
                if stack:
                    stack.pop()
                continue
            inner = tok[1:-1]
            selfclose = inner.endswith('/')
            if selfclose:
                inner = inner[:-1]
            m = re.match(r'([A-Za-z_][\w:.-]*)(.*)$', inner, re.S)
            tag = m.group(1)
            attrs = parse_attrs(m.group(2))
            el = Elem(tag, attrs, i)
            if stack:
                el.parent = stack[-1]
                stack[-1].children.append(el)
            else:
                root = el
            if selfclose:
                el.close_tok = i
            else:
                stack.append(el)
    return root


def walk(el):
    """深度优先遍历（文档顺序）。"""
    yield el
    for child in el.children:
        if isinstance(child, Elem):
            for sub in walk(child):
                yield sub


def et_walk(el):
    """xml.etree 的深度优先遍历（自检时用来和英文版逐标签比较）。"""
    yield el
    for child in el:
        for sub in et_walk(child):
            yield sub


def text_pieces(el):
    """取出元素自己的文本片段。

    返回 (子元素列表, 文本片段列表)，两者一一对应：
    片段 0 是第一个子元素之前的文本，片段 i+1 是第 i 个子元素之后的文本。
    没有对应文本时片段为 None。
    """
    kids = el.children
    child_elems = []
    tails = {}
    head = None
    for idx, node in enumerate(kids):
        if isinstance(node, Elem):
            child_elems.append(node)
            for j in range(idx + 1, len(kids)):
                if isinstance(kids[j], TextNode):
                    tails[len(child_elems) - 1] = kids[j]
                    break
                if isinstance(kids[j], Elem):
                    break
        elif isinstance(node, TextNode) and idx == 0:
            head = node
    pieces = [head]
    for i in range(len(child_elems)):
        pieces.append(tails.get(i))
    return child_elems, pieces


def piece_text(node):
    """文本片段的原文（没有则为 None）。"""
    return None if node is None else node.text


def split_ws(s):
    """拆成 (前导空白, 正文, 尾部空白)。"""
    if s is None:
        return '', '', ''
    core = s.strip()
    start = len(s) - len(s.lstrip())
    lead = s[:start]
    trail = s[start + len(core):]
    return lead, core, trail


def norm_ws(s):
    """把连续的空白压成一个空格（发给模型前用）。"""
    return re.sub(r'\s+', ' ', s).strip()


def decode_entities(s):
    """把 XML 实体解成字符（发给模型前用）。"""
    return (s.replace('&lt;', '<').replace('&gt;', '>')
             .replace('&quot;', '"').replace('&apos;', "'")
             .replace('&amp;', '&'))


def encode_entities(s):
    """把字符编码回 XML 实体（写回文件时用）。"""
    return (s.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;'))


# 允许保留英文的词：按键名与游戏专名
ALLOWED_EN = frozenset([
    'WASD', 'SHIFT', 'ENTER', 'CTRL', 'ALT', 'ESC', 'SPACE', 'TAB',
    'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11',
    'F12', 'Lincity', 'LincityNG',
])

EN_WORD_RE = re.compile(r'[A-Za-z][A-Za-z\'\-\.]*')


def english_residue(text):
    """找出译文里没译的英文单词（按键名与游戏专名除外）。"""
    out = []
    for m in EN_WORD_RE.finditer(text or ''):
        word = m.group(0).strip("'-.")
        if len(word) < 2:
            continue           # 单个字母基本是按键名
        if word.upper() in ALLOWED_EN or word in ALLOWED_EN:
            continue
        out.append(word)
    return out


# --------------------------------------------------------------------------
# 翻译单元
# --------------------------------------------------------------------------

class LeafUnit(object):
    """叶子单元：元素内没有子元素，整段文字一起翻。"""

    kind = 'leaf'

    def __init__(self, el, node):
        self.el = el
        self.node = node
        self.text = node.text
        self.context = None      # 所在句子的原文（可选，给模型做上下文）

    def source(self):
        return norm_ws(decode_entities(self.text))


class MixedUnit(object):
    """混合内容单元：元素有子元素，自己也有文字。"""

    kind = 'mixed'

    def __init__(self, el, child_elems, pieces):
        self.el = el
        self.child_elems = child_elems
        self.pieces = pieces
        self.marks = []           # 每个子元素对应的占位符编号
        self.mark_list = []       # 本单元用到的占位符编号（按顺序）
        self.text = ''

    def build(self, marks=None):
        """用占位符拼出原文（发给模型）。

        占位符按**本单元内**从 0 开始编号（⟦0⟧、⟦1⟧……），
        这样模型不需要跨单元去记编号。
        """
        self.marks = list(range(len(self.child_elems)))
        self.mark_list = list(self.marks)
        parts = []
        for i, node in enumerate(self.pieces):
            parts.append(piece_text(node) or '')
            if i < len(self.child_elems):
                parts.append('⟦%d⟧' % self.marks[i])
        raw = ''.join(parts)
        return norm_ws(decode_entities(raw))

    def raw_source(self):
        """整句原文（子元素用自己的原文填回去），用作上下文。"""
        parts = []
        for i, node in enumerate(self.pieces):
            parts.append(piece_text(node) or '')
            if i < len(self.child_elems):
                parts.append(''.join(t for t in self.child_elems[i].texts()))
        return norm_ws(decode_entities(''.join(parts)))


def extract_units(root):
    """从文档里找出所有翻译单元（叶子 + 混合内容）。"""
    leaves = []
    mixed = []
    leaf_of = {}          # 元素 -> 叶子单元
    for el in walk(root):
        child_elems, pieces = text_pieces(el)
        if not child_elems:
            nodes = [c for c in el.children if isinstance(c, TextNode)]
            if len(nodes) == 1 and nodes[0].text.strip():
                unit = LeafUnit(el, nodes[0])
                leaves.append(unit)
                leaf_of[id(el)] = unit
            elif len(nodes) > 1:
                raise ValueError('叶子元素里有多个文本片段：%s' % el.tag)
        else:
            has_text = any(piece_text(n) and piece_text(n).strip()
                           for n in pieces)
            if has_text:
                mixed.append(MixedUnit(el, child_elems, pieces))
    # 混合内容里的子元素是叶子：把整句原文作为上下文给模型，
    # 否则「not」这种词会被单独翻译成「不允许」，句子就拼不回去了。
    for unit in mixed:
        context = unit.raw_source()
        for child in unit.child_elems:
            leaf = leaf_of.get(id(child))
            if leaf is not None and leaf.context is None:
                leaf.context = context
    return leaves, mixed


# --------------------------------------------------------------------------
# 术语表
# --------------------------------------------------------------------------

PO_STR_RE = re.compile(r'"((?:[^"\\]|\\.)*)"')


def po_entries(path):
    """从 .po 里取出 (msgid, msgstr) 列表。"""
    text = io.open(path, encoding='utf-8').read()
    out = []
    for block in re.split(r'\n\s*\n', text):
        if not block.strip() or re.search(r'^#~', block, re.M):
            continue
        mid = re.search(r'^msgid\s+((?:"(?:[^"\\]|\\.)*"\s*)+)', block, re.M)
        if not mid:
            continue
        mpl = re.search(r'^msgid_plural\s+', block, re.M)
        if mpl:
            continue
        mstr = re.search(r'^msgstr\s+((?:"(?:[^"\\]|\\.)*"\s*)+)', block, re.M)
        if not mstr:
            continue
        msgid = ''.join(unescape_po(m) for m in PO_STR_RE.findall(mid.group(1)))
        msgstr = ''.join(unescape_po(m) for m in PO_STR_RE.findall(mstr.group(1)))
        if not msgid or not msgstr:
            continue
        out.append((msgid, msgstr))
    return out


def unescape_po(s):
    return (s.replace('\\n', '\n').replace('\\t', '\t')
             .replace('\\"', '"').replace('\\\\', '\\'))


def build_glossary(path, limit=150):
    """抽取术语表：msgid 1-4 个词且译文含中文。"""
    glossary = []
    seen = set()
    for msgid, msgstr in po_entries(path):
        if msgid in seen:
            continue
        words = msgid.split()
        if not 1 <= len(words) <= 4:
            continue
        if not re.search(r'[㐀-鿿]', msgstr):
            continue
        seen.add(msgid)
        glossary.append((msgid, msgstr))
    glossary.sort(key=lambda kv: (len(kv[0].split()), kv[0]))
    return glossary[:limit]


# --------------------------------------------------------------------------
# 提示词
# --------------------------------------------------------------------------

SYSTEM_RULES = """\
你是一名游戏本地化译者，正在为城市建造模拟游戏 LinCity-NG 的「帮助文档」\
制作简体中文版本。

输入是一个 JSON 对象：{"units":[{"id":0,"text":"..."}]}。
请把每个 text 翻译成简体中文，并输出**结构完全相同**的 JSON：
{"units":[{"id":0,"text":"..."}]}

硬性规则：
1. 只输出这一个 JSON 对象。不要输出解释、前言、结语，也不要用 Markdown 代码块。
2. 每个输入单元必须恰好对应一条输出；id 必须与输入完全相同（不增、不减、不改）。
3. text 里出现的 ⟦n⟧ 是**不可删除的占位标记**（n 从 0 开始，按单元编号）。
   译文里必须原样保留每一个标记（方括号和编号都不能改），每个标记恰好出现
   一次。标记代表的内容会在后面由程序自动替换回去，所以：**不要把标记代表的
   中文另外写出来，也不要省略标记。** 标记可以在中文语序里移动位置。
   例如：输入 "They ⟦0⟧ are connected to rivers."（⟦0⟧ 代表「必须」），
   正确输出是 "它们⟦0⟧与河流相连。"——保留 ⟦0⟧ 即可，不要再写一遍「必须」。
4. 专有名词与按键名保持原样不译：F1、WASD、SHIFT、ENTER、CTRL、ALT、ESC、
   SPACE、TAB、方向键，以及形如 'v' 的单键名。游戏机制专有名词若没有公认的
   中文译名，保留英文原词。
5. 数字、百分号与运算符（+ - = * => 等）保持原样，不要改写数值，不要做单位
   换算。但算式里的**资源名要按术语表译成中文**（例如
   "13 labor + 50 lo-volt => 550 food" 译成
   "13 劳动力 + 50 低压 => 550 食品"），运算符和数值一个都不能动。
6. 译成简体中文。语气是游戏内的说明文字：准确、简洁、清楚，不要添加原文没有
   的信息，也不要漏译。
7. 不要输出英文原文（专有名词除外），不要留下未翻译的英文单词，也不要中英混排
   （例如不要写成「矿石 mines」，要么全译，要么整个术语都不译）。
8. 中文用全角标点（，。：；？！（）），公式与代码片段内部保持原样。
9. 有的单元带 "context" 字段，那是它所在的句子（英文原文）。请结合 context
   判断该词的译法——同一个词在不同句子里译法可能完全不同（例如 "not" 在
   "the trade is not allowed" 里应译成「不」）。但**只输出该单元自己的译文**，
   不要把 context 里的内容一起译出来。
10. 有的单元带 "marks" 字段，是一个数组，marks[n] 就是该单元里 ⟦n⟧ 代表的中文
   （例如 ["必须"] 表示 ⟦0⟧ 代表「必须」）。译文里必须原样保留这些标记。
"""


def build_system_prompt(glossary, marks):
    """拼出系统提示词：规则 + 术语表 + 占位符对照表。"""
    parts = [SYSTEM_RULES]
    if glossary:
        lines = ['术语表（游戏界面文案用词，请优先采用；这是软约束）：']
        for msgid, msgstr in glossary:
            lines.append('%s → %s' % (msgid, msgstr))
        parts.append('\n'.join(lines))
    if marks:
        lines = ['占位符对照表（标记在译文里必须原样保留，程序会把标记替换成'
                 '右边的中文）：']
        for mark, term in marks:
            lines.append('⟦%d⟧ = %s' % (mark, term))
        parts.append('\n'.join(lines))
    return '\n\n'.join(parts)


# --------------------------------------------------------------------------
# 调用 mmx
# --------------------------------------------------------------------------

class Translator(object):
    """对 mmx 命令行客户端的薄封装，带磁盘缓存。"""

    def __init__(self, cache_dir, model=None, max_tokens=16384, force=False):
        self.cache_dir = cache_dir
        self.model = model
        self.max_tokens = max_tokens
        self.force = force
        self.calls = 0
        self.cache_hits = 0
        self.retries = 0
        self.failures = []
        os.makedirs(cache_dir, exist_ok=True)

    # -- 缓存 ------------------------------------------------------------
    def cache_path(self, name):
        return os.path.join(self.cache_dir, name + '.json')

    def load_cache(self, name, key):
        if self.force:
            return None
        path = self.cache_path(name)
        if not os.path.exists(path):
            return None
        try:
            data = json.load(io.open(path, encoding='utf-8'))
        except (ValueError, OSError):
            return None
        if data.get('key') != key:
            return None
        units = data.get('units')
        if not isinstance(units, dict):
            return None
        return data

    def save_cache(self, name, key, payload, units, attempts):
        path = self.cache_path(name)
        data = dict(payload)
        data['key'] = key
        data['units'] = units
        data['attempts'] = attempts
        data['time'] = time.strftime('%Y-%m-%d %H:%M:%S')
        with io.open(path, 'w', encoding='utf-8') as f:
            json.dump(data, f, ensure_ascii=False, indent=1, sort_keys=True)
            f.write('\n')

    # -- 调用 ------------------------------------------------------------
    def call(self, messages, system):
        """调一次 mmx，返回模型输出的原始文本。"""
        cmd = ['mmx', 'text', 'chat']
        if self.model:
            cmd += ['--model', self.model]
        for msg in messages:
            cmd += ['--message', msg]
        cmd += ['--system', system,
                '--max-tokens', str(self.max_tokens),
                '--output', 'json']
        proc = subprocess.run(cmd, capture_output=True, text=True)
        self.calls += 1
        if proc.returncode != 0:
            raise RuntimeError('mmx 退出码 %d：%s'
                               % (proc.returncode, proc.stderr.strip()[:400]))
        try:
            resp = json.loads(proc.stdout)
        except ValueError:
            raise RuntimeError('mmx 输出不是 JSON：%s' % proc.stdout[:400])
        return extract_text(resp)

    def translate(self, name, key, units, system, max_retry=3, checker=None,
                  contexts=None, marks=None):
        """翻译一批单元，返回 {id: 译文}。

        units 是 [(id, 原文)]。contexts 是可选的 {id: 上下文}，会作为
        "context" 字段一起发给模型（用来判断单词在句子里的译法）；
        marks 是可选的 {id: [术语…]}，会作为 "marks" 字段发给模型，
        说明该单元里的 ⟦n⟧ 分别代表什么中文（编号在本单元内从 0 开始）。
        checker 是一个可选的回调 checker(id, text)，用来检查单个单元的译文
        （例如占位符有没有被保留）；它抛 ValueError 时会被当成格式错误重试。
        实在翻不出来的单元单独回退到英文原文（好过整篇退回英文）。
        """
        contexts = contexts or {}
        marks = marks or {}

        def check_all(got):
            if checker is None:
                return
            for i, _t in units:
                if i in got:
                    checker(i, got[i])

        cached = self.load_cache(name, key)
        if cached is not None:
            got = cached['units']
            if sorted(got.keys(), key=int) == sorted([str(i) for i, _ in units],
                                                     key=int):
                self.cache_hits += 1
                result = {int(k): v for k, v in got.items()}
                try:
                    check_all(result)
                except ValueError:
                    pass               # 缓存里的译文不合格 → 重新翻译
                else:
                    return result, []
        payload = {'units': []}
        for i, t in units:
            item = {'id': i, 'text': t}
            if i in contexts and contexts[i]:
                item['context'] = contexts[i]
            if i in marks:
                item['marks'] = marks[i]
            payload['units'].append(item)
        message = json.dumps(payload, ensure_ascii=False)
        messages = ['user:' + message]
        raw = ''
        warnings = []
        last_ok = None
        for attempt in range(1, max_retry + 1):
            try:
                raw = self.call(messages, system)
            except Exception as exc:                    # noqa: BLE001
                if attempt == max_retry:
                    warnings.append('mmx 调用失败：%s' % exc)
                    break
                self.retries += 1
                messages.append('user:上一次调用出错（%s）。请重新输出全部单元。'
                                % exc)
                time.sleep(2)
                continue
            try:
                got = parse_units(raw, [i for i, _ in units])
                last_ok = got
                check_all(got)
            except ValueError as exc:
                if attempt == max_retry:
                    warnings.append('译文格式错误：%s' % exc)
                    break
                self.retries += 1
                messages.append('assistant:' + raw)
                messages.append('user:上一次的输出有问题：%s。'
                                '请重新输出全部单元，格式必须是 '
                                '{"units":[{"id":0,"text":"..."}]}，'
                                'id 与输入完全一致。' % exc)
                continue
            self.save_cache(name, key, {'system': system,
                                        'request': payload,
                                        'response': raw},
                            {str(k): v for k, v in got.items()}, attempt)
            return got, warnings
        # 三次都失败：能用的单元留下，不合格的单元单独回退到英文原文
        result = {}
        broken = []
        for i, t in units:
            text = last_ok.get(i, t) if last_ok else t
            ok = True
            if checker is not None:
                try:
                    checker(i, text)
                except ValueError:
                    ok = False
            if ok:
                result[i] = text
            else:
                result[i] = t
                broken.append(i)
        if broken:
            warnings.append('%d 个单元翻译不合格，保留英文原文（单元 %s）'
                            % (len(broken),
                               ' '.join(str(i) for i in broken[:20])))
        return result, warnings


def extract_text(resp):
    """从 mmx 的 JSON 响应里取出模型正文。"""
    content = resp.get('content')
    if isinstance(content, list):
        chunks = []
        for item in content:
            if isinstance(item, dict) and item.get('type') == 'text':
                chunks.append(item.get('text') or '')
        text = ''.join(chunks)
        if text.strip():
            return text
    if isinstance(content, str):
        return content
    if isinstance(resp.get('text'), str):
        return resp['text']
    raise RuntimeError('mmx 响应里没有文本：%s' % json.dumps(resp)[:300])


def strip_fence(text):
    """剥掉模型可能加的 ```json 代码块围栏。"""
    text = text.strip()
    if text.startswith('```'):
        lines = text.split('\n')
        if lines[0].startswith('```'):
            lines = lines[1:]
        while lines and lines[-1].strip() == '':
            lines.pop()
        if lines and lines[-1].strip().startswith('```'):
            lines.pop()
        text = '\n'.join(lines)
    return text.strip()


def parse_units(raw, expected_ids):
    """解析并校验模型输出，返回 {id: 译文}。"""
    text = strip_fence(raw)
    if not text:
        raise ValueError('输出为空')
    try:
        data = json.loads(text)
    except ValueError:
        # 偶尔模型会在 JSON 前后加话，先找第一对大括号
        start = text.find('{')
        end = text.rfind('}')
        if start < 0 or end <= start:
            raise ValueError('输出不是 JSON')
        try:
            data = json.loads(text[start:end + 1])
        except ValueError:
            raise ValueError('输出不是合法 JSON')
    if not isinstance(data, dict) or not isinstance(data.get('units'), list):
        raise ValueError('输出里没有 units 数组')
    got = {}
    for item in data['units']:
        if not isinstance(item, dict):
            raise ValueError('units 里出现了非对象元素')
        if 'id' not in item or 'text' not in item:
            raise ValueError('单元缺少 id 或 text 字段')
        try:
            uid = int(item['id'])
        except (TypeError, ValueError):
            raise ValueError('id 不是整数：%r' % (item['id'],))
        if uid in got:
            raise ValueError('id %d 重复' % uid)
        if not isinstance(item['text'], str):
            raise ValueError('id %d 的 text 不是字符串' % uid)
        got[uid] = item['text']
    want = set(expected_ids)
    have = set(got.keys())
    if want != have:
        missing = sorted(want - have)
        extra = sorted(have - want)
        raise ValueError('id 集合不一致（缺少 %s，多出 %s）'
                         % (missing[:10], extra[:10]))
    return got


def make_residue_checker(units):
    """生成「译文里不许残留英文」的检查函数。

    算式（含有 => 或 "= 数字" 的行）豁免：算式里的资源名保留英文是可以接受的。
    """
    formula = {}
    for i, src in units:
        formula[i] = ('=>' in src) or bool(re.search(r'=\s*[\d.]', src))

    def check(i, text):
        if formula.get(i):
            return
        # 先把实体解成字符，免得 &gt; 里的 "gt" 被当成没译的英文
        residue = english_residue(decode_entities(text or ''))
        if residue:
            raise ValueError('单元 %d 的译文里还有没翻译的英文（%s）：%s'
                             % (i, ' '.join(residue[:8]), (text or '')[:60]))
    return check


def make_marks_checker(mixed):
    """生成「占位符必须原样保留」的检查函数。"""
    def check(i, text):
        unit = mixed[i]
        found = [int(m) for m in MARK_RE.findall(text or '')]
        if found != unit.mark_list:
            raise ValueError(
                '单元 %d 的译文没有按原样保留占位符 %s（实际是 %s）：%s'
                % (i,
                   ' '.join('⟦%d⟧' % m for m in unit.mark_list),
                   ' '.join('⟦%d⟧' % m for m in found) or '（一个都没有）',
                   (text or '')[:80]))
    return check


def verify_against_elementtree(text, root):
    """用 xml.etree 再解析一遍，核对自写的扫描器与它看到的结构一致。

    扫描器负责「只换文字、不动其它字节」，ElementTree 负责给出权威的
    标签序列与属性；两者必须完全一致，否则说明扫描器出错了。
    """
    import xml.etree.ElementTree as ET

    et_root = ET.fromstring(text)
    mine = [(el.tag, el.attrs) for el in walk(root)]
    theirs = [(el.tag, dict(el.attrib)) for el in et_walk(et_root)]
    if mine != theirs:
        for i, (a, b) in enumerate(zip(mine, theirs)):
            if a != b:
                raise ValueError('扫描器与 ElementTree 不一致（第 %d 个元素：%r / %r）'
                                 % (i, a, b))
        raise ValueError('扫描器与 ElementTree 的元素数量不一致（%d / %d）'
                         % (len(mine), len(theirs)))


# --------------------------------------------------------------------------
# 翻译一篇文档
# --------------------------------------------------------------------------

def translate_file(src_path, dst_path, translator, glossary, date_str):
    """翻译一篇文档并写出译文，返回 (警告列表, 统计)。"""
    name = os.path.splitext(os.path.basename(src_path))[0]
    src = io.open(src_path, encoding='utf-8').read()
    tokens = tokenize(src)
    root = build_tree(tokens, src)
    verify_against_elementtree(src, root)
    leaves, mixed = extract_units(root)
    warnings = []

    # ---- 第一轮：叶子单元 ----
    leaf_units = [(i, u) for i, u in enumerate(leaves)]
    leaf_trans = {}
    if leaf_units:
        payload = [(i, u.source()) for i, u in leaf_units]
        contexts = {}
        for i, u in leaf_units:
            if u.context:
                contexts[i] = u.context
        system = build_system_prompt(glossary, [])
        key = 'leaf:%d:%s' % (len(payload),
                               hashlib_md5(system + '\n'
                                           + '\n'.join(t for _, t in payload)
                                           + '\n'
                                           + '\n'.join('%s=%s' % (i, contexts[i])
                                                       for i in sorted(contexts))))
        got, warns = translator.translate('%s.leaf' % name, key, payload, system,
                                          contexts=contexts,
                                          checker=make_residue_checker(
                                              [(i, u.source())
                                               for i, u in leaf_units]))
        warnings += warns
        for i, u in leaf_units:
            leaf_trans[i] = got.get(i, u.source())

    # ---- 第二轮：混合内容单元（占位符里放已定稿的术语）----
    mixed_trans = {}
    if mixed:
        # 子元素的定稿译文 = 叶子单元的译文
        leaf_index = {}
        for i, u in enumerate(leaves):
            leaf_index[id(u.el)] = leaf_trans.get(i, u.source())
        payload = []
        marks_of = {}
        for i, unit in enumerate(mixed):
            payload.append((i, unit.build()))
            # 每个单元自己的占位符对照表（编号在本单元内从 0 开始）
            marks_of[i] = [leaf_index.get(id(child), '').strip()
                           for child in unit.child_elems]
        key = 'mixed:%d:%s' % (len(payload),
                               hashlib_md5(system + '\n'
                                           + '\n'.join(t for _, t in payload)
                                           + '\n'
                                           + '\n'.join('%s=%s' % (i, marks_of[i])
                                                       for i in sorted(marks_of))))
        system = build_system_prompt(glossary, [])

        got, warns = translator.translate('%s.mixed' % name, key, payload,
                                          system,
                                          checker=make_marks_checker(mixed),
                                          marks=marks_of)
        warnings += warns
        for i, unit in enumerate(mixed):
            text = got.get(i, '') or ''
            found = [int(m) for m in MARK_RE.findall(text)]
            if found != unit.mark_list:
                # 占位符没保住（翻译失败）：整段保留英文原文
                mixed_trans[i] = None
                warnings.append('%s: 混合内容的占位符对不上，保留英文原文' % name)
            else:
                mixed_trans[i] = text

    # ---- 组装译文 ----
    edits = []       # (start, end, replacement)
    leaf_index = {}
    for i, u in enumerate(leaves):
        leaf_index[id(u.el)] = leaf_trans.get(i, u.source())

    for i, u in enumerate(leaves):
        translated = leaf_trans.get(i, u.source())
        lead, _core, trail = split_ws(u.text)
        new = lead + encode_entities(translated.strip()) + trail
        s, e = tokens[u.node.tok][1], tokens[u.node.tok][2]
        edits.append((s, e, new))

    for i, unit in enumerate(mixed):
        translated = mixed_trans.get(i)
        if translated is None:
            # 翻译失败：整段保留英文原文
            warnings.append('%s: 混合内容翻译失败，保留英文原文' % name)
            continue
        segs = split_mixed(translated, unit)
        if segs is None:
            # 占位符对不上：整段保留英文原文
            warnings.append('%s: 混合内容的占位符对不上，保留英文原文' % name)
            continue
        assign_segments(unit, segs, edits, tokens)

    # ---- 注释：把「不要改这个文件」换成机器翻译标记 ----
    for kind, s, e in tokens:
        if kind == 'comment':
            edits.append((s, e, MT_COMMENT % date_str))
            break

    out = apply_edits(src, edits)
    os.makedirs(os.path.dirname(os.path.abspath(dst_path)), exist_ok=True)
    with io.open(dst_path, 'w', encoding='utf-8') as f:
        f.write(out)
    stats = {'leaf': len(leaves), 'mixed': len(mixed),
             'units': len(leaves) + len(mixed)}
    return warnings, stats


def split_mixed(translated, unit):
    """按占位符把译文拆成与文本片段一一对应的若干段。"""
    text = strip_fence(translated)
    marks = unit.mark_list
    # 占位符必须按顺序各出现一次
    found = [int(m) for m in MARK_RE.findall(text)]
    if found != marks:
        return None
    parts = MARK_RE.split(text)
    # parts = [段0, 编号, 段1, 编号, ...]
    segs = [parts[0]]
    for i in range(len(marks)):
        segs.append(parts[2 * i + 2])
    return segs


def assign_segments(unit, segs, edits, tokens):
    """把译文各段写回对应的文本片段。"""
    pieces = unit.pieces
    segs = list(segs)
    # 片段数应当一致（模型可能多给/少给，这里以模型给的为准）
    while len(segs) < len(pieces):
        segs.append('')
    segs = segs[:len(pieces)]
    # 没有对应文本片段的译文，挪到相邻的片段里（不丢内容，也不加文本节点）
    for i, node in enumerate(pieces):
        if node is not None:
            continue
        extra = segs[i]
        if not extra.strip():
            continue
        j = i + 1
        while j < len(pieces) and pieces[j] is None:
            j += 1
        if j < len(pieces):
            segs[j] = extra + segs[j]
        else:
            j = i - 1
            while j >= 0 and pieces[j] is None:
                j -= 1
            if j >= 0:
                segs[j] = segs[j] + extra
    for i, node in enumerate(pieces):
        if node is None:
            continue
        orig = node.text
        lead, _core, trail = split_ws(orig)
        new = lead + encode_entities(segs[i].strip()) + trail
        s, e = tokens[node.tok][1], tokens[node.tok][2]
        edits.append((s, e, new))


def apply_edits(text, edits):
    """按位置应用替换（其它字节保持不变）。"""
    out = []
    pos = 0
    for start, end, rep in sorted(edits):
        if start < pos:
            continue
        out.append(text[pos:start])
        out.append(rep)
        pos = end
    out.append(text[pos:])
    return ''.join(out)


def hashlib_md5(text):
    """小工具：内容指纹（避免与 hashlib 的命名冲突而直接引入）。"""
    import hashlib
    return hashlib.md5(text.encode('utf-8')).hexdigest()[:16]


# --------------------------------------------------------------------------
# 自检
# --------------------------------------------------------------------------

def check_structure(en_root, zh_root, path):
    """逐标签比较英文版与译文：标签名、属性集合、属性值。"""
    problems = []
    en_list = list(et_walk(en_root))
    zh_list = list(et_walk(zh_root))
    if len(en_list) != len(zh_list):
        problems.append('%s: 元素数量不同（英文 %d，中文 %d）'
                        % (path, len(en_list), len(zh_list)))
        return problems
    for i, (en, zh) in enumerate(zip(en_list, zh_list)):
        if en.tag != zh.tag:
            problems.append('%s: 第 %d 个标签不同（%s / %s）'
                            % (path, i, en.tag, zh.tag))
            continue
        if set(en.attrib.keys()) != set(zh.attrib.keys()):
            problems.append('%s: <%s> 属性集合不同（%s / %s）'
                            % (path, en.tag, sorted(en.attrib),
                               sorted(zh.attrib)))
            continue
        for key in en.attrib:
            if en.attrib[key] != zh.attrib[key]:
                problems.append('%s: <%s> 的 %s 值不同（%r / %r）'
                                % (path, en.tag, key, en.attrs[key],
                                   zh.attrs[key]))
    return problems


def count_text_nodes(root):
    """统计所有文本片段（元素内部的文本节点）的个数。"""
    total = 0
    for el in walk(root):
        total += len([c for c in el.children if isinstance(c, TextNode)])
    return total


def font_codepoints(paths):
    """读出字体里的码位集合。"""
    try:
        from fontTools.ttLib import TTFont
    except ImportError:
        return None
    cps = set()
    for path in paths:
        if not os.path.exists(path):
            continue
        font = TTFont(path, lazy=True)
        for table in font['cmap'].tables:
            cps |= set(table.cmap.keys())
        font.close()
    return cps


def run_checks(src_dir, dst_dir, font_paths, only=None):
    """对生成的译文做全部自检，返回 (报告, 问题列表, 缺字集合, 用到的字符)。"""
    import xml.etree.ElementTree as ET

    en_files = sorted(f for f in os.listdir(src_dir) if f.endswith('.xml'))
    if only:
        en_files = [f for f in en_files if f in only]
    if not os.path.isdir(dst_dir):
        return ({'a_valid_xml': [], 'b_structure': [], 'c_links': [],
                 'd_glyphs': [], 'e_textnodes': []},
                ['译文目录不存在：%s' % dst_dir], set(), set())
    zh_files = sorted(f for f in os.listdir(dst_dir) if f.endswith('.xml'))
    report = {'a_valid_xml': [], 'b_structure': [], 'c_links': [],
              'd_glyphs': [], 'e_textnodes': []}
    problems = []
    missing_targets = []
    chars = set()

    for name in en_files:
        en_path = os.path.join(src_dir, name)
        zh_path = os.path.join(dst_dir, name)
        if not os.path.exists(zh_path):
            problems.append('缺少译文文件：%s' % name)
            continue
        en_text = io.open(en_path, encoding='utf-8').read()
        zh_text = io.open(zh_path, encoding='utf-8').read()
        # a. 合法 XML
        try:
            zh_root = ET.fromstring(zh_text)
        except Exception as exc:                        # noqa: BLE001
            problems.append('%s: 不是合法 XML（%s）' % (name, exc))
            continue
        report['a_valid_xml'].append(name)
        en_root = ET.fromstring(en_text)
        # b. 逐标签比较
        bad = check_structure(en_root, zh_root, name)
        if bad:
            problems += bad
        else:
            report['b_structure'].append(name)
        # e. 文本节点数量
        en_n = count_text_nodes(build_tree(tokenize(en_text), en_text))
        zh_n = count_text_nodes(build_tree(tokenize(zh_text), zh_text))
        if en_n != zh_n:
            problems.append('%s: 文本片段数量不同（英文 %d，中文 %d）'
                            % (name, en_n, zh_n))
        else:
            report['e_textnodes'].append(name)
        # c. 链接
        for el in walk(build_tree(tokenize(zh_text), zh_text)):
            if el.tag == 'a' and 'href' in el.attrs:
                target = el.attrs['href']
                if not (os.path.exists(os.path.join(dst_dir, target + '.xml'))
                        or os.path.exists(os.path.join(src_dir, target + '.xml'))):
                    missing_targets.append((name, target))
        # d. 字形
        for ch in zh_text:
            if ord(ch) > 0x7f:
                chars.add(ch)

    if missing_targets:
        for name, target in missing_targets:
            problems.append('%s: 链接目标不存在：%s' % (name, target))
    else:
        report['c_links'] = en_files

    cps = font_codepoints(font_paths)
    if cps is None:
        problems.append('缺少 fontTools，跳过字形覆盖检查')
        report['d_glyphs'] = []
        missing_chars = set()
    else:
        missing_chars = set(ch for ch in chars if ord(ch) not in cps)
        if not missing_chars:
            report['d_glyphs'] = en_files
    return report, problems, missing_chars, chars


# --------------------------------------------------------------------------
# 主流程
# --------------------------------------------------------------------------

def main(argv=None):
    parser = argparse.ArgumentParser(
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--src', default=SRC_DIR, help='英文原文目录')
    parser.add_argument('--dst', default=DST_DIR, help='译文输出目录')
    parser.add_argument('--po', default=PO_FILE, help='术语表来源（.po）')
    parser.add_argument('--cache-dir', default=CACHE_DIR, help='缓存目录')
    parser.add_argument('--only', action='append', default=[],
                        help='只处理指定篇目（可重复）')
    parser.add_argument('--force', action='store_true',
                        help='忽略缓存，重新调用模型')
    parser.add_argument('--dry-run', action='store_true',
                        help='只做分析与自检，不调用模型')
    parser.add_argument('--check-only', action='store_true',
                        help='只对已有译文跑自检')
    parser.add_argument('--date', default=None,
                        help='机器翻译标记里的日期（默认今天）')
    parser.add_argument('--model', default=None, help='mmx 使用的模型')
    parser.add_argument('--max-tokens', type=int, default=16384,
                        help='每次调用的最大输出 token 数')
    parser.add_argument('--glossary-limit', type=int, default=150,
                        help='术语表条目上限')
    parser.add_argument('--check-font', action='append', default=[],
                        help='额外参与字形覆盖检查的字体（可重复）')
    args = parser.parse_args(argv)

    date_str = args.date or time.strftime('%Y-%m-%d')
    names = sorted(f for f in os.listdir(args.src) if f.endswith('.xml'))
    if args.only:
        wanted = set(args.only)
        names = [n for n in names
                 if os.path.splitext(n)[0] in wanted
                 or n in wanted]
    if not names:
        sys.stderr.write('error: 在 %s 下没有找到任何 .xml\n' % args.src)
        return 2

    glossary = build_glossary(args.po, args.glossary_limit)
    print('术语表：%d 条（来自 %s）' % (len(glossary), args.po))

    translator = Translator(args.cache_dir, model=args.model,
                            max_tokens=args.max_tokens, force=args.force)
    warnings = []
    stats = {'leaf': 0, 'mixed': 0, 'units': 0}
    t0 = time.time()

    if not args.check_only:
        for name in names:
            src_path = os.path.join(args.src, name)
            dst_path = os.path.join(args.dst, name)
            if args.dry_run:
                src = io.open(src_path, encoding='utf-8').read()
                root = build_tree(tokenize(src), src)
                leaves, mixed = extract_units(root)
                print('%s: 叶子 %d，混合 %d' % (name, len(leaves), len(mixed)))
                continue
            warns, st = translate_file(src_path, dst_path, translator,
                                       glossary, date_str)
            warnings += warns
            for k in stats:
                stats[k] += st.get(k, 0)
            print('%-28s 叶子 %3d  混合 %2d%s'
                  % (name, st['leaf'], st['mixed'],
                     ('  [%d 条警告]' % len(warns)) if warns else ''))
            if warns:
                for w in warns:
                    print('    ! %s' % w)
    elapsed = time.time() - t0

    # ---- 自检 ----
    font_paths = [FONT_CJK, FONT_LATIN] + list(args.check_font)
    report, problems, missing_chars, chars = run_checks(
        args.src, args.dst, font_paths, only=names if args.only else None)
    print('')
    print('=== 自检报告 ===')
    print('a. 合法 XML            : %d / %d 篇通过'
          % (len(report['a_valid_xml']), len(names)))
    print('b. 逐标签与英文版一致  : %d / %d 篇通过'
          % (len(report['b_structure']), len(names)))
    print('c. 链接目标存在        : %d / %d 篇通过'
          % (len(report['c_links']), len(names)))
    print('d. 字形覆盖            : %d / %d 篇通过'
          % (len(report['d_glyphs']), len(names)))
    print('e. 文本片段数量一致    : %d / %d 篇通过'
          % (len(report['e_textnodes']), len(names)))
    print('译文里的非 ASCII 字符  : %d 个' % len(chars))
    if missing_chars:
        print('字体里没有的字符 (%d): %s'
              % (len(missing_chars), ''.join(sorted(missing_chars))))
    else:
        print('字体里没有的字符      : 无')
    if problems:
        print('')
        print('问题 %d 条：' % len(problems))
        for p in problems[:60]:
            print('  ! %s' % p)
    if warnings:
        print('')
        print('翻译警告 %d 条：' % len(warnings))
        for w in warnings[:60]:
            print('  ! %s' % w)
    print('')
    print('mmx 调用次数：%d（命中缓存 %d 次，重试 %d 次）'
          % (translator.calls, translator.cache_hits, translator.retries))
    print('翻译单元：叶子 %d，混合 %d，合计 %d'
          % (stats['leaf'], stats['mixed'], stats['units']))
    print('耗时：%.1f 秒' % elapsed)
    return 1 if problems else 0


if __name__ == '__main__':
    sys.exit(main())
