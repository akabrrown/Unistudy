#!/usr/bin/env python3
"""
Download all past-paper files referenced by Supabase and store a compressed archive.

Default source: Supabase `past_paper_pages.image_url` (already-ingested/downloaded bank).
This avoids re-downloading from the external KLOK API and works for papers already in DB.

Usage:
  python scripts/archive_past_papers.py --dry-run
  python scripts/archive_past_papers.py --limit 20
  python scripts/archive_past_papers.py

Outputs (gitignored):
  data/past-papers-archive/raw/<paper_id>/<page>.<ext>
  data/past-papers-archive/manifest.jsonl
  data/past-papers-archive/past-papers.tar.xz   (solid compressed archive)
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import tarfile
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ENV_PATH = ROOT / 'frontend' / '.env.local'
OUT_DIR = ROOT / 'data' / 'past-papers-archive'
RAW_DIR = OUT_DIR / 'raw'
MANIFEST = OUT_DIR / 'manifest.jsonl'
ARCHIVE = OUT_DIR / 'past-papers.tar.xz'


def load_env(path: Path) -> dict[str, str]:
    env: dict[str, str] = {}
    if not path.exists():
        return env
    for line in path.read_text(encoding='utf-8', errors='ignore').splitlines():
        line = line.strip()
        if not line or line.startswith('#') or '=' not in line:
            continue
        k, v = line.split('=', 1)
        env[k.strip()] = v.strip().strip('"').strip("'")
    return env


def sb_get(url: str, key: str, path: str, params: dict[str, str]) -> list[dict]:
    qs = urllib.parse.urlencode(params)
    req = urllib.request.Request(
        url.rstrip('/') + '/rest/v1/' + path + ('?' + qs if qs else ''),
        headers={'apikey': key, 'Authorization': f'Bearer {key}'},
    )
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode('utf-8', errors='ignore'))


def fetch_all_pages(url: str, key: str) -> list[dict]:
    rows: list[dict] = []
    offset = 0
    page_size = 1000
    select = 'id,past_paper_id,page_number,image_url'
    while True:
        batch = sb_get(url, key, 'past_paper_pages', {
            'select': select,
            'order': 'past_paper_id.asc,page_number.asc',
            'limit': str(page_size),
            'offset': str(offset),
        })
        if not batch:
            break
        rows.extend(batch)
        if len(batch) < page_size:
            break
        offset += page_size
    return rows


def guess_ext(url: str) -> str:
    path = urllib.parse.urlparse(url).path.lower()
    for ext in ('.pdf', '.png', '.jpg', '.jpeg', '.webp'):
        if path.endswith(ext):
            return ext
    # Cloudinary past paper uploads are stored as pdf in this project.
    return '.pdf'


def download(url: str, dest: Path) -> int:
    tmp = dest.with_suffix(dest.suffix + '.part')
    req = urllib.request.Request(url, headers={'User-Agent': 'UniStudy-Archive/1.0'})
    with urllib.request.urlopen(req, timeout=120) as r, open(tmp, 'wb') as f:
        total = 0
        while True:
            chunk = r.read(1024 * 256)
            if not chunk:
                break
            f.write(chunk)
            total += len(chunk)
    tmp.replace(dest)
    return total


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--dry-run', action='store_true', help='List files only')
    ap.add_argument('--limit', type=int, default=0, help='Max files to download (0 = all)')
    ap.add_argument('--no-archive', action='store_true', help='Skip creating tar.xz')
    args = ap.parse_args()

    env = load_env(ENV_PATH)
    url = os.environ.get('NEXT_PUBLIC_SUPABASE_URL') or os.environ.get('SUPABASE_URL') or env.get('NEXT_PUBLIC_SUPABASE_URL') or env.get('SUPABASE_URL')
    key = os.environ.get('SUPABASE_SERVICE_ROLE_KEY') or env.get('SUPABASE_SERVICE_ROLE_KEY')
    if not url or not key:
        print('Missing NEXT_PUBLIC_SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY (set env or frontend/.env.local).', file=sys.stderr)
        return 2

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    RAW_DIR.mkdir(parents=True, exist_ok=True)

    print('Fetching past_paper_pages from Supabase...')
    rows = fetch_all_pages(url, key)
    # keep rows with downloadable URL
    items = []
    for row in rows:
        file_url = row.get('image_url') or ((row.get('past_papers') or {}).get('file_url'))
        if not file_url:
            continue
        paper = row.get('past_papers') or {}
        paper_id = row.get('past_paper_id') or paper.get('id') or 'unknown'
        page = row.get('page_number') or 1
        ext = guess_ext(file_url)
        name = f"page-{int(page):03d}{ext}"
        dest = RAW_DIR / str(paper_id) / name
        items.append({**row, 'file_url': file_url, 'dest': str(dest), 'paper_id': str(paper_id)})

    print(f'Found {len(items)} downloadable page files across {len({i["paper_id"] for i in items})} papers.')
    if args.limit and args.limit > 0:
        items = items[:args.limit]
        print(f'Limiting to {len(items)} files.')

    if args.dry_run:
        for i in items[:20]:
            print('-', i['paper_id'], i.get('file_url'))
        if len(items) > 20:
            print(f'... and {len(items)-20} more')
        return 0

    manifest_f = open(MANIFEST, 'a', encoding='utf-8')
    downloaded = skipped = failed = bytes_total = 0
    seen_urls: dict[str, Path] = {}
    try:
        for idx, item in enumerate(items, 1):
            dest = Path(item['dest'])
            dest.parent.mkdir(parents=True, exist_ok=True)
            url_file = item['file_url']
            if dest.exists() and dest.stat().st_size > 0:
                skipped += 1
                size = dest.stat().st_size
                bytes_total += size
                status = 'skipped'
            elif url_file in seen_urls and seen_urls[url_file].exists():
                # Deduplicate identical source files (same Cloudinary URL referenced by multiple rows)
                src = seen_urls[url_file]
                try:
                    os.link(src, dest)
                except Exception:
                    import shutil
                    shutil.copy2(src, dest)
                skipped += 1
                size = dest.stat().st_size
                bytes_total += size
                status = 'deduped'
            else:
                try:
                    size = download(url_file, dest)
                    downloaded += 1
                    bytes_total += size
                    status = 'downloaded'
                    seen_urls[url_file] = dest
                except Exception as e:
                    failed += 1
                    status = f'error:{e}'
                    size = 0
                    print(f'[{idx}/{len(items)}] ERROR {item["paper_id"]}: {e}', file=sys.stderr)
            if status != 'error':
                seen_urls.setdefault(url_file, dest)
            rec = {
                'paper_id': item['paper_id'],
                'page_number': item.get('page_number'),
                'file_url': url_file,
                'dest': str(dest.relative_to(ROOT)),
                'size': size,
                'status': status,
                'title': ((item.get('past_papers') or {}) or {}).get('title'),
                'course_code': ((item.get('past_papers') or {}) or {}).get('course_code'),
                'year': ((item.get('past_papers') or {}) or {}).get('year'),
                'ts': int(time.time()),
            }
            manifest_f.write(json.dumps(rec, ensure_ascii=False) + '\n')
            manifest_f.flush()
            if idx % 25 == 0 or idx == len(items):
                print(f'[{idx}/{len(items)}] downloaded={downloaded} skipped={skipped} failed={failed} bytes={bytes_total}')
    finally:
        manifest_f.close()

    print(f'Done. downloaded={downloaded} skipped={skipped} failed={failed} bytes={bytes_total}')
    print(f'Raw files: {RAW_DIR}')

    if not args.no_archive:
        print(f'Creating compressed archive: {ARCHIVE}')
        # xz/lzma gives strong compression (smallest among common tar modes available).
        with tarfile.open(ARCHIVE, 'w:xz', preset=9) as tar:
            tar.add(RAW_DIR, arcname='past-papers')
            tar.add(MANIFEST, arcname='manifest.jsonl')
        print(f'Archive size: {ARCHIVE.stat().st_size} bytes')
    return 0 if failed == 0 else 1


if __name__ == '__main__':
    raise SystemExit(main())
