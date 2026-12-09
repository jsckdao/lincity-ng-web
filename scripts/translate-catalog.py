#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Machine-translate the LinCity-NG message catalogue into a new language.

    python3 scripts/translate-catalog.py ko
    python3 scripts/translate-catalog.py zh_TW

The catalogues live in data/locale/<lang>.po.  This script takes the *live*
entries of an existing catalogue (the msgids that the current source tree
actually uses), asks the MiniMax text model (through the "mmx" command line
client) for a translation of every msgstr, and writes a new catalogue.

Why the reference catalogue and not data/locale/ja.po:  ja.po is the file
with the most entries (445), but it dates from 2007/2008 and only 168 of its
msgids are still in the source tree (the other 277 are dead strings that
xgettext does not extract any more).  The Simplified Chinese catalogue was
regenerated on 2026-12-08 (commit a68d00e) and holds exactly the 417 msgids
the current source uses, so it is the template.  A catalogue built on
ja.po would have looked bigger and translated less of the game.

Two languages are supported:

  ko      the English msgid is translated into Korean.
  zh_TW   the Simplified Chinese msgstr of the reference catalogue is
          converted into Traditional Chinese.  The wording is kept 1:1 with
          the Simplified version so that the two catalogues use the same
          terminology; only the characters are converted.  Because the
          source of this mode is the Chinese text, the reference catalogue
          has to be the Simplified Chinese one.

What is written

  * the msgids are copied byte for byte from the reference catalogue -- they
    are the keys of the runtime lookup and must not change;
  * the comments (#: references, #, flags) are copied as well;
  * every entry gets one "#. MT: machine translated (YYYY-MM-DD), please
    review." comment (the same convention the Simplified Chinese catalogue
    and the translated help documents use);
  * entries whose translation could not be produced are left out completely,
    so that the runtime falls back to the English msgid.  No fuzzy and no
    obsolete (#~) entries are ever written.

Every request/response pair is cached below
.opencode/tasks/add-cjk-languages/mm-cache/, so the script can be interrupted
and restarted without paying for the same translation twice.

The script has no third party dependency.
"""

import argparse
import hashlib
import io
import json
import os
import re
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

DEFAULT_TEMPLATE = os.path.join(ROOT, 'data', 'locale', 'zh_CN.po')
DEFAULT_CACHE = os.path.join(ROOT, '.opencode', 'tasks', 'add-cjk-languages',
                             'mm-cache')

# The date of the machine translation run; it is part of the "MT:" marker.
MT_DATE = '2026-12-09'
MT_COMMENT = '#. MT: machine translated (%s), please review.' % MT_DATE

# The header of a catalogue that was produced by this script.  Both languages
# have a single plural form.
HEADER_TEMPLATE = """\
# LinCity-NG message catalogue for %(language_name)s (%(language)s).
#
# This catalogue was produced by scripts/translate-catalog.py: every msgstr
# is a machine translation and has NOT been reviewed by a human yet.
# MT: machine translated (%(date)s), please review.
#
msgid ""
msgstr ""
"Project-Id-Version: lincity-ng 2.15.0\\n"
"Report-Msgid-Bugs-To: \\n"
"POT-Creation-Date: %(pot_date)s\\n"
"PO-Revision-Date: %(date)s 12:00+0800\\n"
"Last-Translator: LinCity-NG Web Port <webport@localhost>\\n"
"Language-Team: LinCity-NG Web Port\\n"
"Language: %(language)s\\n"
"MIME-Version: 1.0\\n"
"Content-Type: text/plain; charset=UTF-8\\n"
"Content-Transfer-Encoding: 8bit\\n"
"Plural-Forms: nplurals=1; plural=0;\\n"
"""

LANGUAGE_NAMES = {
    'ja': 'Japanese',
    'ko': 'Korean',
    'zh_TW': 'Traditional Chinese',
}


# --------------------------------------------------------------------------
# gettext .po parsing
# --------------------------------------------------------------------------

STR_RE = re.compile(r'"((?:[^"\\]|\\.)*)"')
FIELD_RE = re.compile(
    r'^(msgctxt|msgid_plural|msgid|msgstr(?:\[(\d+)\])?)\s*(.*)$')


def unescape(text):
    """Turn the escapes of a .po string literal into real characters."""
    return (text.replace('\\n', '\n').replace('\\t', '\t')
                .replace('\\"', '"').replace('\\\\', '\\'))


def escape(text):
    """Turn a string into the body of a .po string literal."""
    return (text.replace('\\', '\\\\').replace('"', '\\"')
                .replace('\t', '\\t').replace('\n', '\\n'))


def collect_strings(text):
    """Concatenate the string literals of a .po value."""
    return ''.join(unescape(s) for s in STR_RE.findall(text))


class Entry(object):
    """One entry of a .po file."""

    def __init__(self):
        self.references = []       # the "#: ..." lines
        self.flags = []            # the "#, ..." flags
        self.msgctxt = None
        self.msgid = ''
        self.msgid_plural = None
        self.forms = {}            # plural index -> text

    @property
    def is_plural(self):
        return self.msgid_plural is not None

    def source_text(self):
        """The text that has to be translated.

        For a plural entry the *plural* form is used: it carries the count
        ({2}) that the sentence needs, and with nplurals=1 the runtime always
        shows the first form.  This is what the Simplified Chinese catalogue
        does as well.
        """
        if self.is_plural:
            return self.msgid_plural
        return self.msgid


def parse_po(path):
    """Parse a .po file into a list of entries (obsolete ones are skipped)."""
    return parse_lines(io.open(path, encoding='utf-8').read().split('\n'))


def parse_lines(lines):
    """Parse the lines of a .po file into a list of entries (obsolete ones are
    skipped)."""
    entries = []
    current = None
    i = 0

    def flush():
        if current is not None and current.msgid != '':
            entries.append(current)

    while i < len(lines):
        line = lines[i]
        if line.strip() == '':
            flush()
            current = None
            i += 1
            continue
        if line.startswith('#~'):
            # an obsolete entry: skip it entirely
            flush()
            current = None
            while i < len(lines) and lines[i].strip() != '':
                i += 1
            continue
        if line.startswith('#'):
            if current is None:
                current = Entry()
            if line.startswith('#:'):
                current.references.append(line)
            elif line.startswith('#,'):
                current.flags = [f.strip() for f in line[2:].split(',')
                                 if f.strip()]
            # "#." (extracted) and plain "#" comments are not copied over:
            # the machine translation marker replaces them.
            i += 1
            continue
        match = FIELD_RE.match(line)
        if not match:
            i += 1
            continue
        if current is None:
            current = Entry()
        keyword, index, first = match.group(1), match.group(2), match.group(3)
        parts = [first]
        j = i + 1
        while j < len(lines) and lines[j].lstrip().startswith('"'):
            parts.append(lines[j])
            j += 1
        value = collect_strings('\n'.join(parts))
        if keyword == 'msgctxt':
            current.msgctxt = value
        elif keyword == 'msgid':
            current.msgid = value
        elif keyword == 'msgid_plural':
            current.msgid_plural = value
        else:
            current.forms[int(index or 0)] = value
        i = j
    flush()
    return entries


def po_lines(prefix, text):
    """Render a .po value as one or more lines."""
    if '\n' not in text:
        return ['%s "%s"' % (prefix, escape(text))]
    chunks = text.split('\n')
    out = []
    for i, chunk in enumerate(chunks):
        last = (i == len(chunks) - 1)
        if last and chunk == '' and len(chunks) > 1:
            continue
        body = escape(chunk) + ('' if last else '\\n')
        if i == 0:
            out.append('%s "%s"' % (prefix, body))
        else:
            out.append('"%s"' % body)
    return out


def render_entry(entry, translation):
    """Render one entry with its new translation."""
    out = [MT_COMMENT]
    out.extend(entry.references)
    if entry.flags:
        out.append('#, ' + ', '.join(entry.flags))
    if entry.msgctxt is not None:
        out.extend(po_lines('msgctxt', entry.msgctxt))
    out.extend(po_lines('msgid', entry.msgid))
    if entry.is_plural:
        out.extend(po_lines('msgid_plural', entry.msgid_plural))
        out.extend(po_lines('msgstr[0]', translation))
    else:
        out.extend(po_lines('msgstr', translation))
    return '\n'.join(out)


# --------------------------------------------------------------------------
# filling the gaps of an existing catalogue (--fill)
# --------------------------------------------------------------------------

def split_blocks(text):
    """Split the text of a .po file into its blocks.

    Returns (header, [(raw, obsolete)]): the header is the first block (the
    entry with the empty msgid), and a block whose first line starts with
    "#~" is an obsolete entry.  The raw text of every block is kept, so that
    everything this script does not touch stays byte for byte the same.
    """
    blocks = []
    current = []
    for line in text.split('\n'):
        if line.strip() == '':
            if current:
                blocks.append('\n'.join(current))
                current = []
            continue
        current.append(line)
    if current:
        blocks.append('\n'.join(current))
    if not blocks:
        return '', []
    return blocks[0], [(raw, raw.lstrip().startswith('#~')) for raw in blocks[1:]]


def entry_key(entry):
    """The key of an entry: gettext looks a message up by msgctxt and msgid."""
    return (entry.msgctxt, entry.msgid)


def is_translated(entry):
    """True when the entry has a usable translation (not empty, not fuzzy)."""
    if entry is None:
        return False
    if 'fuzzy' in entry.flags:
        return False
    return bool(entry.forms.get(0, ''))


# --------------------------------------------------------------------------
# placeholders
# --------------------------------------------------------------------------

# "{}" "{0}" "{:.1f}" and the printf conversions "%s" "%d" "%.1f" "%4d".
PLACEHOLDER_RE = re.compile(
    r'\{[^{}]*\}'
    r'|%(?:[-+ #0]*)(?:\d+|\*)?(?:\.(?:\d+|\*))?(?:hh|h|ll|l|L|j|z|t)?'
    r'[diouxXeEfFgGaAcspn%]')


def placeholders(text):
    """The placeholders of a text, in the order they appear."""
    out = []
    for match in PLACEHOLDER_RE.finditer(text or ''):
        token = match.group(0)
        if token == '%%':
            continue            # a literal percent sign
        out.append(token)
    return out


def make_placeholder_checker(sources):
    """Build the check "the translation keeps the placeholders of its source".

    The placeholders have to be the same *and in the same order*: the runtime
    substitutes them by name, but a translation that reorders them reads
    wrong ("{} 需要 {:.1f}" instead of "{:.1f} 需要 {}").
    """
    expected = dict((i, tuple(placeholders(text))) for i, text in sources)

    def check(i, text):
        want = expected.get(i, ())
        got = tuple(placeholders(text or ''))
        if want != got:
            raise ValueError(
                'unit %d: the placeholders %s do not match the source %s'
                % (i, ' '.join(got) or '(none)', ' '.join(want) or '(none)'))
    return check


# The English words that may stay in a translation: the proper names and the
# placeholders of the command line options.
LATIN_RE = re.compile(r'[A-Za-z]{2,}')
ALLOWED_LATIN = set([
    'lincity', 'ng', 'opengl', 'sdl', 'ppt',
    'width', 'height', 'file', 'dir',
    # Units and technical abbreviations: they stay as they are in every
    # language, and a translation that keeps them is not "untranslated".
    'ok', 'mw', 'kw', 'kwh', 'mwh', 'kg', 'km', 'fps', 'gui', 'xml',
    'url', 'http', 'id', 'pc', 'cpu', 'ram', 'led', 'ttf', 'otf',
    'png', 'svg', 'gz', 'scn',
])


def make_checker(sources):
    """The check every translation has to pass.

    Besides the placeholders, no English word may be left in the translation
    (except the proper names and the command line placeholders).
    """
    check_placeholders = make_placeholder_checker(sources)

    def check(i, text):
        check_placeholders(i, text)
        for match in LATIN_RE.finditer(text or ''):
            word = match.group(0)
            if word.lower() not in ALLOWED_LATIN:
                raise ValueError(
                    'unit %d still has the English word "%s" (%s)'
                    % (i, word, (text or '')[:60]))
    return check


# --------------------------------------------------------------------------
# Simplified Chinese -> Traditional Chinese
# --------------------------------------------------------------------------

# Every character of the Simplified catalogue that has a different traditional
# form.  The table is used to repair the output of the model, so that no
# simplified character can survive in the Traditional catalogue.
S2T_PAIRS = (
    '业業 东東 个個 丰豐 为為 么麼 乐樂 买買 产產 从從 会會 传傳 体體 '
    '侧側 债債 储儲 关關 养養 内內 农農 况況 准準 凭憑 击擊 则則 创創 '
    '别別 动動 劳勞 区區 医醫 单單 卖賣 厂廠 历歷 压壓 发發 变變 台臺 '
    '后後 吗嗎 启啟 员員 园園 围圍 图圖 场場 坏壞 坠墜 处處 备備 够夠 '
    '学學 尽盡 层層 带帶 帮幫 库庫 应應 废廢 开開 强強 归歸 当當 径徑 '
    '态態 总總 戏戲 户戶 拟擬 择擇 据據 换換 数數 无無 时時 显顯 暂暫 '
    '术術 机機 来來 极極 树樹 桥橋 毁毀 毕畢 气氣 济濟 泽澤 温溫 湿濕 '
    '滚滾 满滿 滩灘 灭滅 灾災 点點 烟煙 烧燒 状狀 现現 电電 画畫 疗療 '
    '盖蓋 着著 矿礦 码碼 确確 离離 积積 税稅 笔筆 篮籃 类類 级級 纪紀 '
    '纺紡 线線 细細 织織 经經 给給 统統 继繼 维維 缘緣 缩縮 网網 节節 '
    '范範 荣榮 获獲 虑慮 规規 视視 计計 认認 让讓 训訓 议議 许許 论論 '
    '设設 识識 译譯 试試 语語 误誤 请請 负負 败敗 账賬 贫貧 购購 贷貸 '
    '贸貿 费費 资資 赊賒 赢贏 车車 轨軌 轻輕 载載 输輸 边邊 达達 运運 '
    '还還 这這 进進 远遠 适適 选選 采採 里裡 钢鋼 钮鈕 钱錢 铁鐵 销銷 '
    '错錯 键鍵 问問 阳陽 隐隱 难難 雾霧 静靜 项項 顺順 须須 预預 领領 '
    '题題 额額 风風 飞飛 饥飢 饮飲 饿餓 验驗 并並 庄莊 续續 于於 没沒 '
    '游遊'
)

S2T = {}
for _pair in S2T_PAIRS.split():
    S2T[_pair[0]] = _pair[1]

# Characters whose traditional form depends on the context.  They are
# handled with whole phrases instead of single characters.
S2T_PHRASES = (
    ('干得好', '幹得好'),        # well done
    ('干旱', '乾旱'),                  # drought
    ('干', '幹'),                        # every other "干"
)

# The model sometimes writes the Taiwanese variant of a character.  The
# catalogue uses one spelling only, so the variant is normalised back.
NORMALISE = (
    ('汙', '污'),                        # 污染, not 汙染
    ('乾得好', '幹得好'),                # 幹得好, the standard form
)


# The Simplified Chinese catalogue still has an English word in it.  It is
# translated here, so that the Traditional Chinese catalogue does not inherit
# the mistake.
SOURCE_FIXES = (
    ('学会 budgeting', '学会预算管理'),
)


def to_traditional(text):
    """Convert Simplified Chinese into Traditional Chinese."""
    for simplified, traditional in NORMALISE:
        text = text.replace(simplified, traditional)
    for simplified, traditional in S2T_PHRASES:
        text = text.replace(simplified, traditional)
    return ''.join(S2T.get(c, c) for c in text)


def fix_source(text):
    """Repair the English words of the Simplified Chinese catalogue."""
    for broken, fixed in SOURCE_FIXES:
        text = text.replace(broken, fixed)
    return text


def simplified_residue(text):
    """The simplified characters that are still in a text."""
    return sorted(set(c for c in (text or '') if c in S2T))


# --------------------------------------------------------------------------
# the translation model
# --------------------------------------------------------------------------

class Translator(object):
    """A thin wrapper around the "mmx" command line client, with a cache.

    This is the same wrapper as in scripts/translate-help.py: every request
    and its answer are stored in a file below the cache directory, so the
    script can be interrupted and restarted at any time.
    """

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

    # -- cache ------------------------------------------------------------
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

    # -- calling ----------------------------------------------------------
    def call(self, messages, system):
        """Call the model once and return its raw answer."""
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
            raise RuntimeError('mmx exit code %d: %s'
                               % (proc.returncode, proc.stderr.strip()[:400]))
        try:
            resp = json.loads(proc.stdout)
        except ValueError:
            raise RuntimeError('mmx did not answer with JSON: %s'
                               % proc.stdout[:400])
        return extract_text(resp)

    def translate(self, name, key, units, system, max_retry=3, checker=None):
        """Translate a batch of units; returns ({id: text}, warnings)."""
        def check_all(got):
            if checker is None:
                return
            for i, _text in units:
                if i in got:
                    checker(i, got[i])

        cached = self.load_cache(name, key)
        if cached is not None:
            got = cached['units']
            if sorted(got.keys(), key=int) == sorted(
                    [str(i) for i, _ in units], key=int):
                self.cache_hits += 1
                result = dict((int(k), v) for k, v in got.items())
                try:
                    check_all(result)
                except ValueError:
                    pass               # the cached answer is not usable
                else:
                    return result, []

        payload = {'units': []}
        for i, text in units:
            payload['units'].append({'id': i, 'text': text})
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
                    warnings.append('the model call failed: %s' % exc)
                    break
                self.retries += 1
                messages.append('user:the last call failed (%s). '
                                'Please output all units again.' % exc)
                time.sleep(2)
                continue
            try:
                got = parse_units(raw, [i for i, _ in units])
                last_ok = got
                check_all(got)
            except ValueError as exc:
                if attempt == max_retry:
                    warnings.append('the answer was malformed: %s' % exc)
                    break
                self.retries += 1
                messages.append('assistant:' + raw)
                messages.append('user:the last answer had a problem: %s. '
                                'Please output all units again, the format '
                                'must be {"units":[{"id":0,"text":"..."}]}, '
                                'the ids are exactly the input ids.' % exc)
                continue
            self.save_cache(name, key, {'system': system,
                                        'request': payload,
                                        'response': raw},
                            dict((str(k), v) for k, v in got.items()), attempt)
            return got, warnings
        # Three failures: keep the units that are good, drop the others.
        result = {}
        broken = []
        for i, text in units:
            value = last_ok.get(i, text) if last_ok else text
            ok = True
            if checker is not None:
                try:
                    checker(i, value)
                except ValueError:
                    ok = False
            if ok:
                result[i] = value
            else:
                broken.append(i)
        if broken:
            warnings.append('%d units were not usable and are left out '
                            '(units %s)'
                            % (len(broken),
                               ' '.join(str(i) for i in broken[:20])))
        return result, warnings


def extract_text(resp):
    """Get the text of an mmx JSON answer."""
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
    raise RuntimeError('no text in the mmx answer: %s'
                       % json.dumps(resp)[:300])


def strip_fence(text):
    """Remove the code fence the model may have added."""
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
    """Parse and check the answer of the model; returns {id: text}."""
    text = strip_fence(raw)
    if not text:
        raise ValueError('the answer was empty')
    try:
        data = json.loads(text)
    except ValueError:
        start = text.find('{')
        end = text.rfind('}')
        if start < 0 or end <= start:
            raise ValueError('the answer is not JSON')
        try:
            data = json.loads(text[start:end + 1])
        except ValueError:
            raise ValueError('the answer is not valid JSON')
    if not isinstance(data, dict) or not isinstance(data.get('units'), list):
        raise ValueError('the answer has no units array')
    got = {}
    for item in data['units']:
        if not isinstance(item, dict):
            raise ValueError('the units array has a non object element')
        if 'id' not in item or 'text' not in item:
            raise ValueError('a unit has no id or text field')
        try:
            uid = int(item['id'])
        except (TypeError, ValueError):
            raise ValueError('the id is not an integer: %r' % (item['id'],))
        if uid in got:
            raise ValueError('the id %d is used twice' % uid)
        if not isinstance(item['text'], str):
            raise ValueError('the text of the unit %d is not a string' % uid)
        got[uid] = item['text']
    want = set(expected_ids)
    have = set(got.keys())
    if want != have:
        missing = sorted(want - have)
        extra = sorted(have - want)
        raise ValueError('the ids do not match (missing %s, extra %s)'
                         % (missing[:10], extra[:10]))
    return got


# --------------------------------------------------------------------------
# the system prompts
# --------------------------------------------------------------------------

OUTPUT_RULE = ('The answer must be JSON of exactly this shape: '
                '{"units":[{"id":0,"text":"..."}]}.  The id of every unit '
                'must be the id of the input unit, and every input unit must '
                'be in the answer.')

KO_RULES = """\
You are the localiser of LinCity-NG, a city building simulation.  Translate
the English user interface strings into Korean.

Rules:
1. Only output the translation of a unit, never the English original.  Do
   not add explanations, comments or quotes.
2. The placeholders ({0}, {1}, {:.1f}, ${}, ...) must be copied unchanged:
   the same placeholders, the same number of them and the same order.  Do
   not translate the text inside a placeholder.
3. Use the wording of the glossary below, do not invent a second wording
   for the same term.
4. Keep the proper names (LinCity-NG, OpenGL, SDL, PPT) and the key markers
   ([m], [F1], [h], ...) as they are.
5. Keep the punctuation of the original where it makes sense, but Korean
   uses its own sentence ending.  Do not leave English words in the answer
   (except the proper names of rule 4).
6. A unit is a whole user interface string; translate it as one piece, not
   word by word.
"""

KO_GLOSSARY = """\
Glossary (use these translations, they are the wording of the game):

requires                 -> 필요
tech level / Tech-level  -> 기술 수준
Query Tool               -> 정보 도구
Bulldozer                -> 철거기
Evacuate                 -> 대피시키기
Launchsite               -> 발사장
Population               -> 인구
Residential / Residence  -> 주거지
Market / Markets         -> 시장
Port / Ports             -> 항구
Mining                   -> 채굴
Trade                    -> 무역
Farm / Farms             -> 농장
Windmill / Windmills     -> 풍력발전소
Monument / Monuments     -> 기념물
School / Schools         -> 학교
University / Universities -> 대학교
Fire station             -> 소방서
Park / Parks             -> 공원
Sports field             -> 운동장
Health centre            -> 보건소
Tip / Tips               -> 폐기물 매립장
Shanty Town / Shanties   -> 빈민가
Substation / Substations -> 변전소
Power line / Power lines -> 송전선
Track / Tracks           -> 선로
Road / Roads             -> 도로
Rail / Rails             -> 철도
Pottery / Potteries      -> 도기 공장
Blacksmith / Blacksmiths -> 대장장이
Mill / Mills             -> 제분소
Light Industry           -> 경공업
Heavy Industry           -> 중공업
Recycling Center         -> 재활용 센터
Coal mine / Coal mines   -> 탄광
Ore mine / Ore mines     -> 광산
Forest / Forests         -> 숲
Waste                    -> 폐기물
Steel                    -> 강철
Ore                      -> 광석
Goods                    -> 물자
Coal                     -> 석탄
Food                     -> 식량
Labor                    -> 노동력
Tech                     -> 기술
Output                   -> 생산량
Production               -> 생산
Inventory                -> 재고
Coal Power Station       -> 화력발전소
Solar Power Station      -> 태양광발전소
Solar Power Plant        -> 태양광발전소
Wind Power               -> 풍력
Deposits                 -> 매장량
Fertility                -> 비옥도
Pollution                -> 오염
Basketball Court         -> 농구장
Public sports            -> 공공 체육
Hospital / Hospitals     -> 병원
Steel Works              -> 제철소
Textile Mill             -> 방직 공장
Wisdom bestowed          -> 지혜 부여
Ore Reserve              -> 광석 매장량
Coal Reserve             -> 석탄 매장량
Desireability            -> 생활 만족도
Rocket Pad               -> 발사대
Elementary School        -> 초등학교
Land Fill                -> 매립장
Water Tower              -> 급수탑
Drinkable                -> 음용 가능
Monument                 -> 기념물
Unnat. Deaths            -> 비정상 사망
Unnat. mortality         -> 비정상 사망률
Deaths p.a.              -> 연간 사망자 수
Births p.a.              -> 연간 출생자 수
Tenants                  -> 세입자
Language                 -> 언어
Resolution               -> 해상도
Map Size                 -> 지도 크기
Fullscreen               -> 전체 화면
Low Voltage              -> 저전압
High Voltage             -> 고전압
Credits                  -> 제작진
License                  -> 라이선스
Help                     -> 도움말
Options                  -> 설정
Save Game                -> 게임 저장
Load Game                -> 게임 불러오기
New Game                 -> 새 게임
Continue                 -> 계속하기
Save                     -> 저장
Load                     -> 불러오기
Quit                     -> 종료
Start                    -> 시작
Buy                      -> 구매
Sell                     -> 판매
Product                  -> 상품
Ok / Okay                -> 확인
Background Music         -> 배경 음악
Sound Effects            -> 효과음
MiniMap                  -> 미니맵
Stats                    -> 통계
Scenario                 -> 시나리오
Village                  -> 마을
Without trees            -> 나무 없는 지형
Desert                   -> 사막
Empty                    -> 비어 있음
Empty (water)            -> 비어 있음
Tree / Trees             -> 나무
Traffic                  -> 교통
Tech researched          -> 기술 연구
Lessons learned          -> 얻은 교훈
Completion               -> 완성도
Culture exchanged        ->文化交流
Empty                    -> 비어 있음
Beach                    -> 해변
Lake                     -> 호수
River                    -> 강
Pond                     -> 연못
Fertile                  -> 비옥함
Good Times               -> 호황기
Bad Times                -> 불황기
Extreme Arid             -> 극심한 건조
Extreme Wetland          -> 극심한 습지
"""

ZHTW_RULES = """\
You are the localiser of LinCity-NG, a city building simulation.  The units
below are **Simplified Chinese** user interface strings.  Convert every one
of them into **Traditional Chinese**.

Rules:
1. Only convert the characters, do not rewrite the sentences.  Keep the
   wording exactly, so that the Traditional catalogue and the Simplified
   catalogue use the same terms: do NOT replace a word by a Taiwanese or
   Hong Kong synonym (keep 软件/軟件, do not write 軟體; keep 视频/視頻,
   do not write 影片; keep 内存/記憶體, do not write 記憶體).  Do not add or
   remove words, do not change the punctuation, do not touch the numbers and
   the letters.
2. The placeholders ({0}, {1}, {:.1f}, ${}, ...) must be copied unchanged:
   the same placeholders, the same number of them and the same order.
3. Keep the proper names (LinCity-NG, OpenGL, SDL, PPT) and the key markers
   ([m], [F1], [h], ...) as they are.
4. Convert the whole unit, including the text inside the brackets.
"""


JA_RULES = """\
You are the localiser of LinCity-NG, a city building simulation.  Translate
the English user interface strings into Japanese.

Rules:
1. Only output the translation of a unit, never the English original.  Do
   not add explanations, comments or quotes.
2. The placeholders ({0}, {1}, {:.1f}, ${}, ...) must be copied unchanged:
   the same placeholders, the same number of them and the same order.  Do
   not translate the text inside a placeholder.
3. Use the wording of the glossary below: it is the wording of the existing
   Japanese translation of the game, so the strings you translate must fit
   into it.  Do not invent a second wording for a term that is in the
   glossary.
4. Keep the proper names (LinCity-NG, OpenGL, SDL, PPT) and the key markers
   ([m], [F1], [h], ...) as they are.
5. Use the punctuation of Japanese (、。「」) where the original has a
   comma, a full stop or a quotation mark.  Do not leave English words in
   the answer (except the proper names of rule 4).
6. A unit is a whole user interface string; translate it as one piece, not
   word by word.  Keep it as short as the original: these are labels and
   menu entries, not sentences.
"""


def build_ja_glossary(pairs, limit=90):
    """The wording of the human translation: English -> Japanese.

    Only short units are used, so that the glossary stays readable; it is
    what keeps the new strings consistent with the strings that were
    translated by a human in 2007.
    """
    lines = []
    for english, japanese in pairs:
        if not english or not japanese:
            continue
        if len(english) > 42 or len(japanese) > 42:
            continue
        lines.append('%-30s -> %s' % (english, japanese))
        if len(lines) >= limit:
            break
    if not lines:
        return ''
    return ('Glossary (use these translations, they are the wording of the '
            'existing Japanese translation of the game):\n\n'
            + '\n'.join(lines))


def build_system_prompt(language, glossary=''):
    if language == 'ko':
        return '\n\n'.join([KO_RULES, KO_GLOSSARY, OUTPUT_RULE])
    if language == 'zh_TW':
        return '\n\n'.join([ZHTW_RULES, OUTPUT_RULE])
    if language == 'ja':
        parts = [JA_RULES]
        if glossary:
            parts.append(glossary)
        parts.append(OUTPUT_RULE)
        return '\n\n'.join(parts)
    raise ValueError('unsupported language: %s' % language)


# --------------------------------------------------------------------------
# the main program
# --------------------------------------------------------------------------

def fill_catalog(args, language, out_path):
    """Fill the gaps of an existing catalogue.

    Only the entries of the template (the msgids the current source tree
    really uses) that have no usable translation in the target are
    translated.  Every other block of the target -- the human translations,
    the dead strings, the obsolete entries, the header -- is written back
    byte for byte, so the change of an upstream catalogue stays as small as
    possible.
    """
    template_entries = parse_po(args.template)
    text = io.open(out_path, encoding='utf-8').read()
    header, blocks = split_blocks(text)

    parsed = []          # the entry of every block (None for an obsolete one)
    index = {}           # the key of an entry -> the position of its block
    for pos, (raw, obsolete) in enumerate(blocks):
        if obsolete:
            parsed.append(None)
            continue
        entries = parse_lines(raw.split('\n'))
        entry = entries[0] if entries else None
        parsed.append(entry)
        if entry is not None:
            index[entry_key(entry)] = pos

    # The live entries that have no usable translation (empty or fuzzy).
    todo = []            # (the entry to render, the position of its block)
    kept = 0
    for entry in template_entries:
        pos = index.get(entry_key(entry))
        if pos is not None:
            existing = parsed[pos]
            if is_translated(existing):
                kept += 1
                continue
            todo.append((existing, pos))
        else:
            todo.append((entry, None))

    sys.stderr.write('%d live entries: %d already translated, %d to translate\n'
                     % (len(template_entries), kept, len(todo)))

    # The wording of the human translation goes into the system prompt, so
    # that the new strings fit into it.
    pairs = [(e.msgid, e.forms.get(0, '')) for e in parsed if is_translated(e)]
    system = build_system_prompt(language, build_ja_glossary(pairs))

    sources = [(n, entry.source_text()) for n, (entry, _) in enumerate(todo)]
    checker = make_checker(sources)
    translator = Translator(args.cache_dir, model=args.model, force=args.force)

    translations = {}
    warnings = []
    for number, batch in enumerate(chunk(sources, args.batch)):
        name = '%s.fill.%03d' % (language, number)
        key = cache_key(system, batch)
        got, batch_warnings = translator.translate(name, key, batch, system,
                                                   checker=checker)
        warnings.extend('%s: %s' % (name, w) for w in batch_warnings)
        for n, t in got.items():
            if t:
                translations[n] = t
        sys.stderr.write('  %s: %d units (%d translated so far)\n'
                         % (name, len(batch), len(translations)))

    new_blocks = [raw for raw, _ in blocks]
    appended = []
    written = 0
    dropped = []
    for n, (entry, pos) in enumerate(todo):
        t = translations.get(n)
        if not t:
            dropped.append(entry.msgid)
            continue
        # A translation replaces a fuzzy entry: the flag has to go, or the
        # runtime would ignore the new string.
        entry.flags = [f for f in entry.flags if f != 'fuzzy']
        rendered = render_entry(entry, t)
        if entry.is_plural:
            # The header of the Japanese catalogue says nplurals=2, so the
            # second form has to be there as well -- Japanese makes no
            # distinction, so it is the same text.  Without it the runtime
            # would fall back to the English msgid for that form.
            rendered += '\n' + '\n'.join(po_lines('msgstr[1]', t))
        if pos is not None:
            new_blocks[pos] = rendered
        else:
            appended.append(rendered)
        written += 1

    # The new entries go in front of the first obsolete block, so that the
    # obsolete ones stay at the end of the file.
    first_obsolete = next((p for p, (_, obsolete) in enumerate(blocks)
                           if obsolete), len(new_blocks))
    out_blocks = (new_blocks[:first_obsolete] + appended +
                  new_blocks[first_obsolete:])

    tmp = out_path + '.tmp'
    with io.open(tmp, 'w', encoding='utf-8') as f:
        f.write(header)
        f.write('\n\n')
        f.write('\n\n'.join(out_blocks))
        f.write('\n')
    os.replace(tmp, out_path)

    print('%s: %d live entries, %d already translated, %d translated now, '
          '%d left out'
          % (out_path, len(template_entries), kept, written, len(dropped)))
    print('  mmx calls: %d, cache hits: %d, retries: %d'
          % (translator.calls, translator.cache_hits, translator.retries))
    for warning in warnings:
        print('  warning: %s' % warning)
    if dropped:
        print('  the following entries were left out (the runtime falls back '
              'to the English msgid):')
        for msgid in dropped:
            print('    %s' % msgid)
    return 0


def cache_key(system, payload):
    """The key of a request: the system prompt and the payload."""
    blob = system + '\n' + json.dumps(payload, ensure_ascii=False,
                                      sort_keys=True)
    return hashlib.sha1(blob.encode('utf-8')).hexdigest()


def chunk(items, size):
    """Split a list into chunks of at most size elements."""
    return [items[i:i + size] for i in range(0, len(items), size)]


def main(argv):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('language', choices=sorted(LANGUAGE_NAMES),
                        help='the language of the new catalogue')
    parser.add_argument('--template', default=DEFAULT_TEMPLATE,
                        help='the catalogue the msgids are taken from '
                             '(default: %s)' % DEFAULT_TEMPLATE)
    parser.add_argument('--out', default=None,
                        help='the new catalogue '
                             '(default: data/locale/<lang>.po)')
    parser.add_argument('--cache-dir', default=DEFAULT_CACHE,
                        help='the directory of the request cache')
    parser.add_argument('--batch', type=int, default=20,
                        help='the number of units per request (default: 20)')
    parser.add_argument('--model', default=None,
                        help='the model to use (default: the one of mmx)')
    parser.add_argument('--force', action='store_true',
                        help='ignore the cache')
    parser.add_argument('--limit', type=int, default=0,
                        help='translate only the first N units (for testing)')
    parser.add_argument('--fill', action='store_true',
                        help='fill the gaps of an existing catalogue instead '
                             'of writing a new one: only the live entries '
                             'that have no usable translation are '
                             'translated, everything else stays as it is')
    args = parser.parse_args(argv[1:])

    language = args.language
    out_path = args.out or os.path.join(ROOT, 'data', 'locale',
                                        '%s.po' % language)

    if args.fill:
        return fill_catalog(args, language, out_path)

    entries = parse_po(args.template)
    if args.limit:
        entries = entries[:args.limit]
    sys.stderr.write('%d entries taken from %s\n'
                     % (len(entries), args.template))

    # The source of every unit: the English msgid for Korean, the Simplified
    # Chinese msgstr for Traditional Chinese.
    sources = []
    for i, entry in enumerate(entries):
        if language == 'ko':
            sources.append((i, entry.source_text()))
        else:
            text = entry.forms.get(0, '')
            if text:
                text = fix_source(text)
            sources.append((i, text))

    # A sanity check of the reference catalogue: the placeholders of the
    # Simplified translation have to be the ones of the English msgid.
    broken_source = []
    for i, entry in enumerate(entries):
        want = placeholders(entry.source_text())
        got = placeholders(entry.forms.get(0, '')) if entry.forms else []
        if language == 'zh_TW' and got != want:
            broken_source.append((i, entry.msgid))

    system = build_system_prompt(language)
    checker = make_checker(sources)
    translator = Translator(args.cache_dir, model=args.model, force=args.force)

    batches = chunk(sources, args.batch)
    translations = {}
    warnings = []
    for number, batch in enumerate(batches):
        name = '%s.%03d' % (language, number)
        key = cache_key(system, batch)
        got, batch_warnings = translator.translate(name, key, batch, system,
                                                   checker=checker)
        warnings.extend('%s: %s' % (name, w) for w in batch_warnings)
        for i, text in got.items():
            if not text:
                continue
            if language == 'zh_TW':
                # The model converts, the table makes sure that no
                # simplified character survives.
                text = to_traditional(text)
            translations[i] = text
        sys.stderr.write('  %s: %d units (%d translated so far)\n'
                         % (name, len(batch), len(translations)))

    # The entries that could not be translated are left out, so that the
    # runtime falls back to the English msgid.
    written = 0
    dropped = []
    blocks = []
    for i, entry in enumerate(entries):
        text = translations.get(i)
        if not text:
            dropped.append(entry.msgid)
            continue
        blocks.append(render_entry(entry, text))
        written += 1

    pot_date = '2026-12-08 14:16+0800'
    header = HEADER_TEMPLATE % {
        'language': language,
        'language_name': LANGUAGE_NAMES[language],
        'date': MT_DATE,
        'pot_date': pot_date,
    }
    with io.open(out_path, 'w', encoding='utf-8') as f:
        f.write(header)
        f.write('\n')
        f.write('\n\n'.join(blocks))
        f.write('\n')

    print('%s -> %s' % (args.template, out_path))
    print('  entries: %d, written: %d, left out: %d'
          % (len(entries), written, len(dropped)))
    print('  mmx calls: %d, cache hits: %d, retries: %d'
          % (translator.calls, translator.cache_hits, translator.retries))
    for warning in warnings:
        print('  warning: %s' % warning)
    if broken_source:
        print('  the reference catalogue has %d entries whose placeholders do '
              'not match the msgid:' % len(broken_source))
        for i, msgid in broken_source:
            print('    %d %s' % (i, msgid))
    if dropped:
        print('  the following entries were left out (the runtime falls back '
              'to the English msgid):')
        for msgid in dropped:
            print('    %s' % msgid)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
