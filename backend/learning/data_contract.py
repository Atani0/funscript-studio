"""Shared contract for derived training labels (old labels are not trustworthy)."""
from __future__ import annotations
import json
import os
from pathlib import Path
import re
import tempfile
import unicodedata

LABEL_VERSION = '2.0'
AXES = ('stroke', 'surge', 'sway', 'twist', 'roll', 'pitch')


def dataset_name(value: str) -> str:
    value = unicodedata.normalize('NFC', value)
    if not value or len(value) > 80 or any(not (unicodedata.category(c)[0] in 'LN' or c in '-_') for c in value):
        raise ValueError('数据集名只允许中文、字母、数字、连字符、下划线，长度 1–80；请勿使用空格或路径')
    if re.fullmatch(r'(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])', value, re.I):
        raise ValueError('数据集名称是 Windows 保留名称')
    return value


def infer_axis(script_path: str) -> str:
    suffix = Path(script_path).stem.rsplit('.', 1)[-1].lower()
    return suffix if suffix in AXES[1:] else 'stroke'


def atomic_json(path: str | Path, value) -> str:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False)
    fd, temporary = tempfile.mkstemp(prefix=path.name + '.', suffix='.tmp', dir=path.parent)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as stream:
            stream.write(text)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
    return str(path)
