import sys, json
from playwright.sync_api import sync_playwright
URL='file:///home/claude/posture/dist/index.html'
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
    pg=b.new_page(viewport={'width':1200,'height':800})
    pg.route('**/fonts.googleapis.com/**', lambda r: r.abort())
    pg.goto(URL); pg.wait_for_function('window.__app!==undefined')
    ids = sys.argv[1:] or pg.evaluate('__app.PRESETS.map(p=>p.id)')
    for i in ids:
        r=pg.evaluate('''(id)=>{__app.loadPreset(id); const rig=__app.rig; const y=(j,o)=>+rig.worldPos(j,o).y.toFixed(3); const z=(j,o)=>+rig.worldPos(j,o).z.toFixed(3);
        const R=__app.results();
        return {rootY:y('root'), rootZ:z('root'), heelL:y('ankle_l',[0,-0.076,0]), toeL:y('ankle_l',[0,-0.07,0.17]), heelR:y('ankle_r',[0,-0.076,0]), toeR:y('ankle_r',[0,-0.07,0.17]), backZ:z('T1',[0,0.05,-0.08]), score:R.score, top:R.zones.slice(0,4).map(z=>z.key+':'+Math.round(z.v*100)).join(' ')}}''', i)
        print(i.ljust(16), json.dumps(r))
    b.close()
