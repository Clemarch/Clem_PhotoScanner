# Corrigé de l'essai des moteurs (étape 0, jalon 9) : tableau et image synthétiques, générés par la même formule
# qu'en TypeScript (src/engine/learning/engineBench.ts), et réponses attendues calculées ici avec onnxruntime (CPU).
# Point 86 : fichiers de la 2e version (Kumo à largeur libre, colonnes regroupées par l'app ; C-RADIO 2 à 336 × 336).
import json, math, sys, numpy as np, onnxruntime as ort
sys.path.insert(0,'.')
from myprep import standardize, clipsigma
def mulberry32(a):
    a&=0xFFFFFFFF
    def imul(x,y): return ((x&0xFFFFFFFF)*(y&0xFFFFFFFF))&0xFFFFFFFF
    def nxt():
        nonlocal a
        a=(a+0x6D2B79F5)&0xFFFFFFFF
        t=imul(a^(a>>15),1|a)
        t=((t+imul(t^(t>>7),61|t))&0xFFFFFFFF)^t
        return ((t^(t>>14))&0xFFFFFFFF)/4294967296
    return nxt
C,RT,RQ=159,800,88
def table():
    r=mulberry32(20261129); X=np.zeros((RT+RQ,C),np.float64)
    for i in range(RT+RQ):
        for c in range(C):
            u=r(); m=r()
            X[i,c]=np.nan if m<0.05 else (u*2-1)*(1+(c%5))
    a=np.nan_to_num(X[:,0]); b=np.nan_to_num(X[:,1]); y=((a+0.5*b)>0).astype(np.int64)
    return X.astype(np.float32), y
def image(S=256):
    yy,xx=np.mgrid[0:S,0:S].astype(np.float64)
    return np.stack([0.5+0.5*np.sin(0.07*xx*(c+1)+0.05*yy*(3-c)) for c in range(3)])[None].astype(np.float32)
X,y=table(); a,b=standardize(X[:RT],X[RT:]); a,b=clipsigma(a,b); x=np.concatenate([a,b]).astype(np.float32); yc=y[:RT]
K,CH,CC=4,64,16; d=sys.argv[1] if len(sys.argv)>1 else '../kx/kumo2h'; G=3
S={n:ort.InferenceSession(f'{d}/{n}.onnx',providers=['CPUExecutionProvider']) for n in ['embed','addy','head']+[f'induce{i}' for i in range(4)]+[f'layerh{i}' for i in range(4)]}
im=np.nanmean(x[:RT],0,keepdims=True); im=np.where(np.isnan(im),0,im).astype(np.float32)
miss=np.isnan(x); xi=np.where(miss,im,x).astype(np.float32); gi=np.array([[(c+(2**g-1))%C for g in range(G)] for c in range(C)])
xg=xi[:,gi]; mg=miss[:,gi].astype(np.float32)
st=np.concatenate([S['embed'].run(None,{'xg':xg[i:i+CH],'mg':mg[i:i+CH]})[0] for i in range(0,len(x),CH)])
st[:RT]=np.concatenate([S['addy'].run(None,{'st':st[i:min(i+CH,RT)],'y':yc[i:min(i+CH,RT)]})[0] for i in range(0,RT,CH)])
for l in range(4):
    ctxT=np.ascontiguousarray(st[:RT,K:].transpose(1,0,2))
    H=np.concatenate([S[f'induce{l}'].run(None,{'ctxt':ctxT[c:c+CC]})[0] for c in range(0,C,CC)])
    st=np.concatenate([S[f'layerh{l}'].run(None,{'st':st[j:j+CH],'h':H})[0] for j in range(0,len(st),CH)])
lo=S['head'].run(None,{'rows':st,'y':yc})[0][:, :2]; p=1/(1+np.exp(lo[:,0]-lo[:,1]))
rad=ort.InferenceSession(sys.argv[2] if len(sys.argv)>2 else '../radio/radio2_336_fc2.onnx',providers=['CPUExecutionProvider']).run(None,{'pixels':image(336)})[0][0]
acc=float(((p>0.5)==y[RT:]).mean())
json.dump({'kumo':[round(float(v),5) for v in p],'radio':[round(float(v),6) for v in rad],'kumoAccuracy':acc},open('reference.json','w'))
print('kumo probs',p[:4].round(3),'accuracy vs synthetic labels',acc,'radio norm',np.linalg.norm(rad))
print('first values X', X[0,:3], 'y sum', int(y.sum()))
