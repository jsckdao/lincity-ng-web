#!/usr/bin/env python3
"""Convert a gettext .po catalogue into the JSON the web build loads at
runtime.

    python3 scripts/po2json.py data/locale/zh_CN.po web/assets/locale/zh_CN.json

The JSON format (version 1):

    {
      "version": 1,
      "language": "zh_CN",
      "nplurals": 1,
      "plural": "0",
      "messages": { "<msgid>": "<msgstr>", ... },
      "plurals":  { "<msgid>": { "plural": "<msgid_plural>",
                                 "forms": ["<msgstr[0]>", ...] }, ... }
    }

  * "messages" holds the entries without a plural form.
  * "plurals" holds the entries that have one; "forms" always has exactly
    "nplurals" elements (a missing form is filled with the English msgid so
    that the runtime never has to deal with a hole).
  * Entries without a translation, fuzzy entries and obsolete (#~) entries
    are left out: the runtime falls back to the msgid, which is English.
  * "plural" is the gettext plural expression, evaluated by the runtime
    (src/util/gettextutil.cpp).  "nplurals" is the number of forms.

The script has no third party dependency.
"""
import io
import json
import os
import re
import sys

STR_RE = re.compile(r'"((?:[^"\\]|\\.)*)"')


def unescape(s):
    return (s.replace('\\n', '\n').replace('\\t', '\t')
             .replace('\\"', '"').replace('\\\\', '\\'))


def join_strings(text):
    return ''.join(unescape(m) for m in STR_RE.findall(text))


def parse(path):
    """Yield (msgctxt, msgid, msgid_plural, forms, flags, obsolete)."""
    text = io.open(path, encoding='utf-8').read()
    for block in re.split(r'\n\s*\n', text):
        if not block.strip():
            continue
        obsolete = bool(re.search(r'^#~', block, re.M))
        mid = re.search(r'^msgid\s+((?:"(?:[^"\\]|\\.)*"\s*)+)', block, re.M)
        if not mid:
            continue
        msgid = join_strings(mid.group(1))
        mpl = re.search(r'^msgid_plural\s+((?:"(?:[^"\\]|\\.)*"\s*)+)',
                        block, re.M)
        msgid_plural = join_strings(mpl.group(1)) if mpl else None
        forms = []
        for m in re.finditer(
                r'^msgstr(?:\[(\d+)\])?\s+((?:"(?:[^"\\]|\\.)*"\s*)+)',
                block, re.M):
            forms.append((int(m.group(1) or 0), join_strings(m.group(2))))
        forms.sort()
        flags = []
        for line in block.split('\n'):
            if line.startswith('#,'):
                flags += [f.strip() for f in line[2:].split(',')]
        yield (None, msgid, msgid_plural, [s for _, s in forms], flags,
               obsolete)


def header(text):
    """The values of the header entry (msgid "")."""
    out = {}
    for _, msgid, _, forms, _, _ in parse(text):
        if msgid == '' and forms:
            for line in forms[0].split('\n'):
                if ':' in line:
                    k, v = line.split(':', 1)
                    out[k.strip()] = v.strip()
            break
    return out


def main(argv):
    if len(argv) != 3:
        sys.stderr.write(__doc__)
        return 2
    src, dst = argv[1], argv[2]

    head = header(src)
    language = head.get('Language') or os.path.splitext(
        os.path.basename(src))[0]
    plural_forms = head.get('Plural-Forms', 'nplurals=2; plural=(n != 1);')
    m = re.search(r'nplurals\s*=\s*(\d+)', plural_forms)
    nplurals = int(m.group(1)) if m else 2
    pm = re.search(r'plural\s*=\s*([^;]+)', plural_forms)
    plural = pm.group(1).strip() if pm else '(n != 1)'

    messages = {}
    plurals = {}
    skipped = 0
    for _, msgid, msgid_plural, forms, flags, obsolete in parse(src):
        if obsolete or not msgid:
            continue
        if 'fuzzy' in flags:
            skipped += 1
            continue
        if msgid_plural is None:
            if forms and forms[0]:
                messages[msgid] = forms[0]
            else:
                skipped += 1
            continue
        # A plural entry: fill every form, so that the runtime never sees a
        # hole.  A missing form falls back to the English source.
        filled = []
        for i in range(nplurals):
            value = forms[i] if i < len(forms) else ''
            if not value:
                value = msgid_plural if i else msgid
            filled.append(value)
        plurals[msgid] = {'plural': msgid_plural, 'forms': filled}

    out = {
        'version': 1,
        'language': language,
        'nplurals': nplurals,
        'plural': plural,
        'messages': messages,
        'plurals': plurals,
    }
    os.makedirs(os.path.dirname(os.path.abspath(dst)), exist_ok=True)
    with io.open(dst, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, sort_keys=True, indent=1)
        f.write('\n')

    print('%s -> %s' % (src, dst))
    print('  language=%s nplurals=%d plural=%s' % (language, nplurals, plural))
    print('  messages=%d plurals=%d skipped=%d'
          % (len(messages), len(plurals), skipped))
    print('  %d bytes' % os.path.getsize(dst))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
