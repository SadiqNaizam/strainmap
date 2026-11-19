"""Headless screenshots of presets / exercise keyframes.
usage: python3 shoot.py presets [ids...] | exercises [ids...] | page | side ids...
"""
import sys, os, json
from playwright.sync_api import sync_playwright
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
URL = 'file://' + os.path.join(HERE, 'dist', 'index.html')
OUT = os.path.join(HERE, 'shots')
os.makedirs(OUT, exist_ok=True)

def launch(p, w=1440, h=900):
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    pg = b.new_page(viewport={'width': w, 'height': h})
    errs = []
    pg.on('console', lambda m: errs.append(m.text) if m.type in ('error', 'warning') else None)
    pg.on('pageerror', lambda e: errs.append('PAGEERROR ' + str(e)))
    pg.route('**/fonts.googleapis.com/**', lambda r: r.abort())
    pg.goto(URL)
    pg.wait_for_function('window.__app !== undefined', timeout=60000)
    pg.wait_for_timeout(500)
    return b, pg, errs

def sheet(files, name, cols=4, scale=0.5):
    ims = [Image.open(f) for f in files]
    w, h = int(ims[0].width * scale), int(ims[0].height * scale)
    rows = (len(ims) + cols - 1) // cols
    S = Image.new('RGB', (w * cols, h * rows), 'white')
    for i, im in enumerate(ims):
        S.paste(im.resize((w, h)), ((i % cols) * w, (i // cols) * h))
    path = os.path.join(OUT, name)
    S.save(path)
    return path

def stage_shot(pg, path):
    pg.locator('#stage').screenshot(path=path)

mode = sys.argv[1]
args = sys.argv[2:]
with sync_playwright() as p:
    b, pg, errs = launch(p)
    if mode == 'page':
        pg.screenshot(path=os.path.join(OUT, 'page.png'))
    elif mode in ('presets', 'side', 'front', 'back', 'top'):
        ids = args or pg.evaluate('__app.PRESETS.map(p=>p.id)')
        files = []
        for i in ids:
            pg.evaluate(f'__app.loadPreset("{i}")')
            if mode != 'presets':
                pg.evaluate(f'__app.setView("{mode}")')
            pg.wait_for_timeout(150)
            f = os.path.join(OUT, f'{mode}_{i}.png')
            stage_shot(pg, f)
            files.append(f)
            r = pg.evaluate('(()=>{const r=__app.results();return {score:r.score,kg:r.headKg&&Math.round(r.headKg),disc:r.discPct,lie:r.lie,top:r.zones.slice(0,5).map(z=>z.key+":"+Math.round(z.v*100))}})()')
            print(i, json.dumps(r))
        print(sheet(files, f'sheet_{mode}.png', cols=3 if len(files) > 4 else len(files)))
    elif mode == 'exercises':
        ids = args or pg.evaluate('__app.EXERCISES.map(e=>e.id)')
        files = []
        for i in ids:
            n = pg.evaluate(f'__app.EXERCISES.find(e=>e.id=="{i}").keys.length')
            for k in range(n):
                pg.evaluate(f'__app.showKey("{i}", {k})')
                pg.wait_for_timeout(120)
                f = os.path.join(OUT, f'ex_{i}_{k}.png')
                stage_shot(pg, f)
                files.append(f)
        print(sheet(files, 'sheet_ex.png', cols=4))
    print('ERRORS:', errs[:10])
    b.close()
