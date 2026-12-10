"""参考画像（またはフォント）から書体工房の調整値を割り出す（作業環境専用。ツールには入れない）
使い方:
  python3 measure.py --ref 画像.png --text "永国書東/川三あア" --base serif --out 出力フォルダ
  python3 measure.py --ref-font 参考.ttf --text "..." --base serif --out 出力フォルダ
--text は画像に写っている文字を読む順に。行の区切りは「/」。全角文字（漢字・かな）だけを使う。
"""
import argparse, json, os, subprocess, sys, hashlib
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage
from skimage.measure import perimeter
from skimage.morphology import disk

FONT_DIR = os.environ.get('SHOTAI_FONTS', '/home/claude')  # src_fonts/ と src_sans/ がある場所
BASES = {
  'serif': {k: f'{FONT_DIR}/src_fonts/NotoSerifJP-{w}.otf' for k, w in [('xl','ExtraLight'),('l','Light'),('r','Regular'),('b','Bold'),('h','Black')]},
  'sans':  {k: f'{FONT_DIR}/src_sans/NotoSansJP-{w}.otf' for k, w in [('xl','Thin'),('l','Light'),('r','Regular'),('b','Bold'),('h','Black')]},
}
WJA = {'xl':'極細','l':'細','r':'標準','b':'太','h':'極太'}
RANGES = {'slant':(-15,15,0.5),'width':(80,120,1),'vStroke':(-15,30,1),'hStroke':(-12,30,1),'kanaScale':(80,105,1),'faceScale':(85,105,1),'round':(0,40,1),'bleed':(0,8,0.5)}
DEFAULT = {"weightDelta":0,"vStroke":0,"hStroke":0,"round":0,"width":100,"faceScale":100,"kanaScale":100,"latinScale":100,"slant":0,"deco":"none","decoWidth":12,"bleed":0,"bleedScale":40,"kasure":0,"seed":1}

def is_kana(ch): o=ord(ch); return 0x3041<=o<=0x30ff

class Renderer:
    def __init__(self, tmp):
        self.tmp=tmp; os.makedirs(tmp, exist_ok=True)
        self.p=subprocess.Popen(['node',os.path.join(os.path.dirname(os.path.abspath(__file__)),'fontserver.js')],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
        self.cache={}
    def font(self, src, params, text):
        key=hashlib.md5(json.dumps([src,params,text],sort_keys=True).encode()).hexdigest()
        out=os.path.join(self.tmp,key+'.ttf')
        if not os.path.exists(out):
            self.p.stdin.write(json.dumps({'src':src,'params':params,'text':text,'out':out})+'\n'); self.p.stdin.flush()
            r=self.p.stdout.readline().strip()
            if r!='ok': raise RuntimeError(r)
        return out

def render_lines(fontpath, lines, em):
    f=ImageFont.truetype(fontpath, int(round(em)))
    W=int(em*(max(len(l) for l in lines)+2)); H=int(em*1.8*len(lines)+em)
    img=Image.new('L',(W,H),255); d=ImageDraw.Draw(img)
    for i,l in enumerate(lines): d.text((em*0.5, em*0.4+i*em*1.8), l, font=f, fill=0)
    return 1.0-np.asarray(img,dtype=float)/255.0

def preprocess(D):
    """紙の明るさむらを取り、インクを0〜1にそろえる"""
    B=1.0-D; k=max(15,min(B.shape)//8)
    bg=ndimage.grey_closing(ndimage.median_filter(B,3), size=(k,k))
    bg=ndimage.uniform_filter(bg, k)
    norm=np.clip(B/np.maximum(bg,1e-3),0,1)
    ink=np.percentile(norm,1.0)
    out=np.clip((1-norm)/max(1e-3,1-ink),0,1)
    out[out<0.12]=0
    return out

def segment(D, lines):
    """行→文字の切り出し。全角の等間隔を前提に、期待位置の近くでいちばん空いている列で切る"""
    rows=(D>0.15).any(axis=1)
    # 行のまとまり
    runs=[]; i=0; n=len(rows)
    while i<n:
        if rows[i]:
            j=i
            while j<n and rows[j]: j+=1
            runs.append([i,j]); i=j
        else: i+=1
    # 行数に合わせて、間の狭いものから結合
    while len(runs)>len(lines):
        gaps=[runs[k+1][0]-runs[k][1] for k in range(len(runs)-1)]
        k=int(np.argmin(gaps)); runs[k]=[runs[k][0],runs[k+1][1]]; del runs[k+1]
    if len(runs)!=len(lines): raise RuntimeError(f'行の数が合いません（画像 {len(runs)} 行／文字 {len(lines)} 行）')
    crops=[]; pitches=[]
    for (y0,y1),line in zip(runs,lines):
        band=D[y0:y1]; cols=band.sum(axis=0); ink=np.where(cols>0.15)[0]
        L,R=ink[0],ink[-1]+1; n=len(line); ext=R-L; pitch=ext/n
        bounds=[L]
        for k in range(1,n):
            e=L+k*ext/n; a=int(e-0.3*pitch); b=int(e+0.3*pitch)
            seg=cols[a:b]; bounds.append(a+int(np.argmin(seg)))
        bounds.append(R)
        centers=[]
        for k,ch in enumerate(line):
            c=band[:,bounds[k]:bounds[k+1]]
            ys=np.where((c>0.15).any(axis=1))[0]; xs=np.where((c>0.15).any(axis=0))[0]
            if len(ys)==0: continue
            cc=c[ys[0]:ys[-1]+1, xs[0]:xs[-1]+1]
            crops.append((ch, cc)); centers.append(bounds[k]+(xs[0]+xs[-1])/2)
        if len(centers)>1: pitches.append(float(np.median(np.diff(centers))))
    return crops, (float(np.median(pitches)) if pitches else None)

def shear(c, t):
    """行ごとに横へずらす（上の行ほど右へ t×高さ ずれる＝傾きを付ける）"""
    h,w=c.shape; pad=int(abs(t)*h)+2; yc=h/2
    big=np.zeros((h,w+2*pad)); big[:,pad:pad+w]=c
    # 出力(y,x) ← 入力(y, x + (y-yc)*t)
    return ndimage.affine_transform(big, np.array([[1,0],[t,1]]), offset=(0,-yc*t), order=1, mode='constant')

def est_slant(crops):
    cs=[c for ch,c in crops if not is_kana(ch)]
    def energy(deg):
        t=np.tan(np.radians(deg)); e=0
        for c in cs:
            p=shear(c,t).sum(axis=0); e+=float((p**2).sum())/(c.shape[0]**3)
        return e
    coarse=max(np.arange(-16,16.01,1.0), key=energy)
    return float(max(np.arange(coarse-1,coarse+1.001,0.1), key=energy))

def runs1d(v):
    out=[]; cur=0; on=False
    for x in v:
        if x>0.15: cur+=x; on=True
        elif on: out.append(cur); cur=0; on=False
    if on: out.append(cur)
    return out

def features(crops, pitch):
    kan=[c for ch,c in crops if not is_kana(ch)]; kana=[c for ch,c in crops if is_kana(ch)]
    hk=np.mean([c.shape[0] for c in kan])
    bd=est_slant(crops); sl=-bd; t=np.tan(np.radians(bd))
    ds=[(ch,shear(c,t)) for ch,c in crops]
    def bbox(c):
        ys=np.where((c>0.15).any(axis=1))[0]; xs=np.where((c>0.15).any(axis=0))[0]; return c[ys[0]:ys[-1]+1, xs[0]:xs[-1]+1]
    ds=[(ch,bbox(c)) for ch,c in ds]
    dk=[c for ch,c in ds if not is_kana(ch)]
    vr=[]; hr=[]
    for c in dk:
        for row in c: vr+= [r for r in runs1d(row) if 0.5<=r<=0.2*hk]
        for col in c.T: hr+= [r for r in runs1d(col) if 0.5<=r<=0.2*hk]
    vpx=float(np.median(vr)); hpx=float(np.median(hr))
    v=vpx/hk*1000; hh=hpx/hk*1000
    # 字幅：50%の濃さで外形を取り、線の太さを差し引いた「線の中心どうし」の縦横比（線の太さやぼけに左右されにくい）
    def wh50(c):
        ys=np.where((c>0.5).any(axis=1))[0]; xs=np.where((c>0.5).any(axis=0))[0]
        return (xs[-1]-xs[0]+1-vpx)/max(1,(ys[-1]-ys[0]+1-hpx))
    wh=float(np.mean([wh50(c) for c in dk]))
    corner=[]; rough=[]; stroke=[]
    for c in dk:
        b=c>0.5; r=max(1,int(round(0.035*c.shape[0])))
        op=ndimage.binary_opening(b, structure=disk(r))
        corner.append((b.sum()-op.sum())/max(1,b.sum()))
        p=perimeter(b); sm=ndimage.gaussian_filter(c, 0.02*c.shape[0])>0.5; ps=perimeter(sm)
        rough.append(p/max(1,ps)); stroke.append(2*c.sum()/max(1,p)/c.shape[0]*1000)
    f={'slant':sl,'width':wh,'vStroke':v,'hStroke':hh,'round':float(np.mean(corner)),'bleed':float(np.mean(rough)),'stroke':float(np.mean(stroke)),'hk':float(hk)}
    if kana: f['kanaScale']=float(np.mean([c.shape[0] for c in kana])/hk)
    if pitch: f['faceScale']=float(hk/pitch)
    return f

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('--ref'); ap.add_argument('--ref-font'); ap.add_argument('--text',required=True)
    ap.add_argument('--base',default='serif'); ap.add_argument('--out',required=True); ap.add_argument('--solid',action='store_true',help='ベタ組み（字間なし）の画像なら字面の大きさも測る')
    ap.add_argument('--name',default='参考')
    a=ap.parse_args(); os.makedirs(a.out,exist_ok=True)
    lines=a.text.split('/'); text=''.join(lines)
    R=Renderer(os.path.join(a.out,'_tmp'))
    if a.ref_font: D=render_lines(a.ref_font, lines, 200); solid=True
    else:
        img=Image.open(a.ref).convert('L'); D=1.0-np.asarray(img,dtype=float)/255.0; solid=a.solid
        if np.median(D)>0.5: D=1-D   # 黒地に白なら反転
        D=preprocess(D)
    crops,pitch=segment(D,lines)
    # ぼけ具合をそろえるため、参考と候補の両方を同じ量だけぼかす
    SIG=max(0.6, 0.012*float(np.mean([c.shape[0] for ch,c in crops if not is_kana(ch)])))
    D=ndimage.gaussian_filter(D,SIG)
    crops,pitch=segment(D,lines)
    F=features(crops, pitch if solid else None)
    # 元書体の5段階から、線の平均の太さがいちばん近いものを選ぶ
    em=200
    def feat_for(src, params):
        fp=R.font(src, params, text)
        D2=ndimage.gaussian_filter(render_lines(fp, lines, em),SIG); c2,p2=segment(D2,lines); return features(c2, p2 if solid else None), D2
    base=BASES[a.base]
    f0,_=feat_for(base['r'],DEFAULT); em=200*F['hk']/f0['hk']
    # 明朝もゴシックも、太さの段階の差はおもに縦画に出るので、字幅の違いを割り戻した縦画の太さで段階を選ぶ
    pf={k:feat_for(s_,DEFAULT)[0] for k,s_ in base.items()}
    wk=min(pf,key=lambda k:abs(F['vStroke']*pf[k]['width']/F['width']-pf[k]['vStroke'])); src=base[wk]
    params=dict(DEFAULT); plain,_=feat_for(src,params)
    fcache={}
    def fv_of(p):
        key=json.dumps(p,sort_keys=True)
        if key not in fcache: fcache[key]=feat_for(src,p)[0]
        return fcache[key]
    order=['slant','width','vStroke','hStroke']+(['kanaScale'] if 'kanaScale' in F else [])+(['faceScale'] if 'faceScale' in F else [])
    sign={'round':-1}
    def fit_one(k):
        lo,hi,step=RANGES[k]; s=sign.get(k,1)
        for _ in range(7):
            mid=(lo+hi)/2; p=dict(params); p[k]=round(mid/step)*step
            fv=fv_of(p)
            if os.environ.get('MDEBUG'): print(k,p[k],round(fv[k],3),round(F[k],3),file=sys.stderr)
            if (fv[k]-F[k])*s < 0: lo=mid
            else: hi=mid
        cands=set()
        for v in (lo,hi,(lo+hi)/2):
            b=round(v/step)*step
            for d in (-step,0,step): cands.add(min(RANGES[k][1],max(RANGES[k][0],round((b+d)/step)*step)))
        best=None
        for v in sorted(cands, key=lambda v: abs(v-DEFAULT[k])):
            p=dict(params); p[k]=v; e=abs(fv_of(p)[k]-F[k])
            if best is None or e<best[0]-1e-9: best=(e,v)
        params[k]=best[1]
    for k in order: fit_one(k)
    # 丸み・にじみは、ここまで合わせた状態より明らかに差があるときだけ合わせる
    cur=fv_of(params)
    if F['round'] < cur['round']*0.8: order.append('round')
    if F['bleed'] > cur['bleed']*1.06: order.append('bleed')
    for _pass in range(2):
        for k in order: fit_one(k)
    fit,Dfit=feat_for(src,params)
    rep={'参考に近い太さの段階':WJA[wk],'推定値':{k:params[k] for k in order},'特徴(参考)':F,'特徴(合わせた結果)':fit,'特徴(元のまま)':plain}
    json.dump(rep,open(os.path.join(a.out,'report.json'),'w'),ensure_ascii=False,indent=1,default=float)
    # 案：A=いちばん近い、B=線の太さ（縦横）だけ合わせる、C=違いを1.3倍に強める
    A=dict(params)
    B=dict(DEFAULT); B['vStroke']=params['vStroke']; B['hStroke']=params['hStroke']
    Cc=dict(DEFAULT)
    for k in order:
        lo,hi,step=RANGES[k]; v=DEFAULT[k]+(params[k]-DEFAULT[k])*1.3; Cc[k]=min(hi,max(lo,round(v/step)*step))
    designs=[{'name':a.name+'風 案A（いちばん近い）','note':'参考を「'+WJA[wk]+'」に合わせて測定','params':A},
             {'name':a.name+'風 案B（線の太さだけ）','note':'縦画・横画の太さだけを合わせ、形の比率は元書体のまま','params':B},
             {'name':a.name+'風 案C（特徴を強める）','note':'元書体との違いを1.3倍に強調','params':Cc}]
    json.dump({'kind':'shotai-kobo-designs','version':1,'designs':designs},open(os.path.join(a.out,'設計書_'+a.name+'風.json'),'w'),ensure_ascii=False,indent=1)
    # 比較画像
    rows=[('参考',D)]+[(d['name'],feat_for(src,d['params'])[1]) for d in designs]
    def tight(X):
        ys=np.where((X>0.15).any(axis=1))[0]; xs=np.where((X>0.15).any(axis=0))[0]; return X[ys[0]:ys[-1]+1, xs[0]:xs[-1]+1]
    ims=[]
    for nm,X in rows:
        t=tight(X); im=Image.fromarray((255-np.clip(t,0,1)*255).astype('uint8')); im=im.resize((int(im.width*300/im.height),300)) if im.height>300 else im
        ims.append((nm,im))
    W=max(im.width for _,im in ims)+40; H=sum(im.height+60 for _,im in ims)+20
    sheet=Image.new('L',(W,H),255); d=ImageDraw.Draw(sheet); y=10
    lab=ImageFont.truetype(f'{FONT_DIR}/src_sans/NotoSansJP-Regular.otf',24)
    for nm,im in ims:
        d.text((20,y),nm,font=lab,fill=90); sheet.paste(im,(20,y+36)); y+=im.height+60
    sheet.save(os.path.join(a.out,'比較_'+a.name+'風.png'))
    print(json.dumps(rep['推定値'],ensure_ascii=False), '段階:',WJA[wk])
    R.p.terminate()
if __name__=='__main__': main()
