#!/usr/bin/env python3
"""Prepare author profile images for Hugo Blox from the Decap image field.

Runs on disposable GitHub Actions checkout before Hugo. It does not push changes.
Keep existing avatars unchanged when profile_photo is absent.
"""
from pathlib import Path
import re
import shutil
import sys

ROOT = Path(__file__).resolve().parents[1]
AUTHORS = ROOT / 'content' / 'authors'
EXTENSIONS = {'.jpg', '.jpeg', '.png', '.webp'}


def photo_setting(markdown: str):
    if not markdown.startswith('---'):
        return None
    sections = re.split(r'^---\s*$', markdown, maxsplit=2, flags=re.M)
    if len(sections) < 3:
        return None
    m = re.search(r'^profile_photo:\s*(.*?)\s*(?:#.*)?$', sections[1], re.M)
    if not m:
        return None
    value = m.group(1).strip().strip('"\'')
    return value or None


def main():
    updated = 0
    for md in sorted(AUTHORS.glob('*/_index.md')):
        author_dir = md.parent
        choice = photo_setting(md.read_text(encoding='utf-8-sig'))
        if not choice:
            continue
        # Decap usually writes just the filename; optionally support the repo path.
        choice = choice.replace('\\', '/')
        file_name = choice.split('/')[-1]
        if not file_name or file_name in {'.', '..'} or file_name != Path(file_name).name:
            raise ValueError(f'Invalid image name for {author_dir.name}: {choice}')
        if ('/' in choice and choice.lstrip('/') not in {
            f'content/authors/{author_dir.name}/{file_name}', file_name
        }):
            raise ValueError(f'Unexpected image path in {author_dir.name}: {choice}')
        source = author_dir/file_name
        if source.suffix.lower() not in EXTENSIONS:
            raise ValueError(f'Unsupported image format in {author_dir.name}: {file_name}')
        if not source.is_file() or source.is_symlink():
            raise FileNotFoundError(f'Profile photo not found: {source.relative_to(ROOT)}')
        # Hugo Blox matches *avatar* among page bundle images. Ensure it sees one.
        target = author_dir/f'avatar{source.suffix.lower()}'
        if source != target:
            shutil.copyfile(source, target)
        for old in author_dir.iterdir():
            if old.is_file() and re.fullmatch(r'avatar\.(jpg|jpeg|png|webp)', old.name, re.I) and old != target:
                old.unlink()
        updated += 1
        print(f'{author_dir.name}: {file_name} -> {target.name}')
    print(f'Prepared {updated} profile photo(s).')


if __name__ == '__main__':
    try:
        main()
    except (ValueError, FileNotFoundError) as error:
        sys.exit(f'ERROR: {error}')
