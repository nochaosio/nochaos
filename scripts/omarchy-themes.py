#!/usr/bin/env python3
"""Generates the portal's theme list from Omarchy themes.

Two sources, merged per theme:
  * every <theme>/colors.toml (Omarchy's semantic palette; plus the theme's
    hyprland.conf when the palette has no hyprland_active_border);
  * the design tokens of https://omarchy.org (the site styles itself with
    each Omarchy theme: bg, surface, brand, text...). The portal follows the
    site's look, so these win for the surfaces when present.
Writes apps/portal/src/lib/omarchy-themes.js. The output is committed, so
building the portal needs neither Omarchy nor network; rerun to refresh.

  scripts/omarchy-themes.py [--default kanagawa] [--site-css FILE | --no-site] [theme dirs...]
  default dirs: /usr/share/omarchy/themes ~/.config/omarchy/themes
"""
import argparse
import json
import pathlib
import re
import sys
import tomllib
import urllib.request

# Omarchy palettes use two spellings for the same roles.
ALIASES = {
    'bg': 'background', 'fg': 'foreground', 'lighter_bg': 'lighter_background', 'dark_bg': 'dark_background',
    'darker_bg': 'darker_background', 'dark_fg': 'dark_foreground', 'light_fg': 'light_foreground', 'bright_fg': 'bright_foreground',
}
ROLES = [
    'background', 'dark_background', 'darker_background', 'lighter_background', 'selection', 'muted',
    'foreground', 'dark_foreground', 'light_foreground', 'bright_foreground', 'accent',
    'red', 'yellow', 'orange', 'green', 'cyan', 'blue', 'magenta', 'brown',
    'bright_red', 'bright_yellow', 'bright_green', 'bright_cyan', 'bright_blue', 'bright_magenta',
]
# Older palettes only have ANSI colors: map them onto the semantic roles.
ANSI = {
    'background': 'background', 'foreground': 'foreground', 'red': 'color1', 'green': 'color2', 'yellow': 'color3',
    'blue': 'color4', 'magenta': 'color5', 'cyan': 'color6', 'muted': 'color8', 'bright_red': 'color9',
    'bright_green': 'color10', 'bright_yellow': 'color11', 'bright_blue': 'color12', 'bright_magenta': 'color13',
    'bright_cyan': 'color14', 'bright_foreground': 'color15',
}
HEX = re.compile(r'^#?([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$')
HYPR_COLOR = re.compile(r'rgba?\(\s*#?([0-9a-fA-F]{6})(?:[0-9a-fA-F]{2})?\s*\)')
HYPR_ANGLE = re.compile(r'(\d+)deg')


def hex6(value):
    m = HEX.match(str(value).strip())
    return f'#{m.group(1).lower()}' if m else None


def gradient(spec):
    colors = [f'#{c.lower()}' for c in HYPR_COLOR.findall(spec or '')]
    angle = HYPR_ANGLE.search(spec or '')
    return {'colors': colors, 'angle': int(angle.group(1)) if angle else 45} if colors else None


def load(directory):
    path = directory / 'colors.toml'
    if not path.is_file():
        return None
    raw = tomllib.loads(path.read_text())
    flat = {ALIASES.get(k, k): v for k, v in raw.items()}
    colors = {}
    for role in ROLES:
        value = hex6(flat.get(role, '')) or hex6(flat.get(ANSI.get(role, ''), ''))
        if value:
            colors[role] = value
    missing = [r for r in ('background', 'foreground', 'accent', 'red', 'green', 'yellow', 'blue') if r not in colors]
    if 'accent' in missing and 'blue' in colors:
        colors['accent'] = colors['blue']
        missing.remove('accent')
    if missing:
        print(f'skip {directory.name}: missing {", ".join(missing)}', file=sys.stderr)
        return None
    border = gradient(flat.get('hyprland_active_border'))
    if not border:
        for conf in ('hyprland.conf', 'hyprland.lua'):
            f = directory / conf
            if f.is_file():
                m = re.search(r'active_border\s*=\s*([^\n]+)', f.read_text())
                border = gradient(m.group(1)) if m else None
                if border:
                    break
    mode = str(flat.get('mode', '')).lower()
    if mode not in ('dark', 'light'):
        mode = 'light' if (directory / 'light.mode').exists() else 'dark'
    return {
        'id': directory.name,
        'name': directory.name.replace('-', ' ').title(),
        'mode': mode,
        'colors': colors,
        'border': border or {'colors': [colors['accent']], 'angle': 45},
    }


SITE = 'https://omarchy.org/'
SITE_KEYS = ['bg-deep', 'bg', 'surface', 'surface-2', 'border-subtle', 'border-strong', 'text', 'text-secondary', 'text-muted',
             'brand', 'brand-ink', 'selection', 'field-dim', 'field-mid', 'field-lit']


def fetch(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'oop-theme-generator'})
    with urllib.request.urlopen(req, timeout=20) as r:  # noqa: S310 (fixed https URLs)
        return r.read().decode('utf-8', 'replace')


def site_tokens(css):
    """{theme id: {token: #hex}} from the site's stylesheet ([data-theme=x] blocks)."""
    out = {}
    for m in re.finditer(r'(:root(?:,[^{]*)?|\[data-theme=([a-z0-9-]+)\])\{([^}]*)\}', css):
        body = m.group(3)
        if '--t-' not in body:
            continue
        ids = re.findall(r'data-theme=([a-z0-9-]+)', m.group(1)) or ([m.group(2)] if m.group(2) else [])
        tokens = {}
        for k, v in re.findall(r'--t-([a-z0-9-]+):([^;]+)', body):
            if k in SITE_KEYS and hex6(v):
                tokens[k] = hex6(v)
        for i in ids:
            if len(tokens) >= 8:
                out[i] = tokens
    return out


def load_site(path):
    if path:
        return site_tokens(pathlib.Path(path).read_text())
    html = fetch(SITE)
    css = ''.join(fetch(SITE.rstrip('/') + href) for href in sorted(set(re.findall(r'href="(/_astro/[^"]+\.css)"', html))))
    return site_tokens(css)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--default', default='kanagawa')
    ap.add_argument('--site-css', help='omarchy.org stylesheet saved locally (default: fetch it)')
    ap.add_argument('--no-site', action='store_true', help='palette only, no omarchy.org tokens')
    ap.add_argument('--out', default=str(pathlib.Path(__file__).resolve().parent.parent / 'apps/portal/src/lib/omarchy-themes.js'))
    ap.add_argument('dirs', nargs='*', default=['/usr/share/omarchy/themes', str(pathlib.Path.home() / '.config/omarchy/themes')])
    args = ap.parse_args()
    themes = {}
    for root in args.dirs:
        base = pathlib.Path(root)
        if not base.is_dir():
            continue
        for d in sorted(p for p in base.iterdir() if p.is_dir()):
            t = load(d)
            if t:
                themes[t['id']] = t  # user themes override built-ins of the same name
    site = {}
    if not args.no_site:
        try:
            site = load_site(args.site_css)
        except OSError as e:
            print(f'omarchy.org tokens unavailable ({e}); palette only', file=sys.stderr)
    for t in themes.values():
        if t['id'] in site:
            t['site'] = site[t['id']]
    # The same theme installed under two folder spellings (last-horizon and
    # lasthorizon) showed twice in the picker: keep one per name without
    # hyphens, preferring the one omarchy.org has tokens for.
    unique = {}
    for t in themes.values():
        key = t['id'].replace('-', '')
        if key not in unique or ('site' in t and 'site' not in unique[key]):
            unique[key] = t
    themes = {t['id']: t for t in unique.values()}
    print(f'omarchy.org tokens for {sum(1 for t in themes.values() if "site" in t)} themes', file=sys.stderr)
    if args.default not in themes:
        sys.exit(f'default theme {args.default!r} not found')
    ordered = sorted(themes.values(), key=lambda t: (t['id'] != args.default, t['mode'], t['name']))
    body = json.dumps(ordered, indent=1)
    out = pathlib.Path(args.out)
    out.write_text(
        '// Generated by scripts/omarchy-themes.py from Omarchy theme palettes\n'
        '// (colors.toml). Do not edit by hand: rerun the script.\n'
        f'export const DEFAULT_THEME = {json.dumps(args.default)};\n\n'
        f'export const OMARCHY_THEMES = {body};\n'
    )
    # The default theme alone, for the main bundle: the full list above is
    # loaded on demand (src/lib/themes.js), the first paint never waits on it.
    default = out.with_name('omarchy-default.js')
    default.write_text(
        '// Generated by scripts/omarchy-themes.py from Omarchy theme palettes\n'
        '// (colors.toml). Do not edit by hand: rerun the script.\n'
        f'export const DEFAULT_THEME = {json.dumps(args.default)};\n\n'
        f'export const DEFAULT_THEME_DATA = {json.dumps(ordered[0], indent=1)};\n'
    )
    print(f'{len(ordered)} themes -> {out}, default -> {default}')


if __name__ == '__main__':
    main()
