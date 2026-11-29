# Préparation des colonnes réécrite à la main (portable en JavaScript), puis cœur de Kumo.
import sys; sys.path.insert(0,'../kt')
import numpy as np, torch, sdm, math
from scipy.special import erfinv
torch.set_grad_enabled(False)
_core=None
def core():
    global _core
    if _core is None: _core=sdm.models.KumoTabular(task='classification',size='small',device='cpu').eval().models['classification']
    return _core
def standardize(ctx,X):
    mu=np.nanmean(ctx,0); sd=np.nanstd(ctx,0); mu=np.nan_to_num(mu); sd=np.where((sd<1e-6)|np.isnan(sd),1,sd)
    return np.clip((ctx-mu)/sd,-100,100), np.clip((X-mu)/sd,-100,100)
def robust(ctx,X):
    q1,med,q3=np.nanpercentile(ctx,[25,50,75],0); iqr=np.where(np.isnan(q3-q1)|((q3-q1)<1e-6),1,q3-q1); med=np.nan_to_num(med)
    f=lambda A: 3*np.tanh(((A-med)/iqr)/3)    # « saturate » : écrêtage doux à ±3
    return f(ctx),f(X)
def rankgauss(ctx,X):
    out=[]
    for A in (ctx,X):
        B=np.empty_like(A)
        for j in range(A.shape[1]):
            c=np.sort(ctx[:,j][~np.isnan(ctx[:,j])])
            if len(c)<2: B[:,j]=0; continue
            r=np.searchsorted(c,A[:,j],side='left')+np.searchsorted(c,A[:,j],side='right')
            p=np.clip((r/2+0.5)/(len(c)+1),1e-4,1-1e-4); B[:,j]=np.where(np.isnan(A[:,j]),np.nan,math.sqrt(2)*erfinv(2*p-1))
        out.append(B)
    return out
def clipsigma(ctx,X,th=4.0):
    mu=np.nanmean(ctx,0); sd=np.nanstd(ctx,0,ddof=1); sd=np.where(np.isnan(sd)|(sd<1e-6),1e-6,sd); mu=np.nan_to_num(mu)
    lo,hi=mu-th*sd,mu+th*sd
    def f(A):
        e=np.log1p(np.abs(A)); return np.clip(A,lo-e,hi+e)
    return f(ctx),f(X)
def predict(Xctx,yctx,Xq,est=8,seed=0,transforms=('id','robust','rank'),flip=True,shuffle=True,labelshift=True):
    rng=np.random.default_rng(seed); C=Xctx.shape[1]; P=np.zeros(len(Xq))
    base=rng.permutation(C); rows=rng.permutation(C)
    for e in range(est):
        a,b=standardize(Xctx,Xq)
        t=transforms[e%len(transforms)]
        if t=='robust': a,b=robust(a,b)
        elif t=='rank': a,b=rankgauss(a,b)
        a,b=clipsigma(a,b)
        if flip:
            s=np.where(rng.random(C)<0.5,-1.0,1.0); a,b=a*s,b*s
        if shuffle:
            perm=base[((e%C)-rows)%C]; a,b=a[:,perm],b[:,perm]
        y=yctx.copy(); sh=(e%2) if labelshift else 0
        if sh: y=1-y
        x=torch.tensor(np.concatenate([a,b]),dtype=torch.float32)
        lo=core()(x,torch.tensor(y,dtype=torch.int64),torch.zeros(C,dtype=torch.bool))[:, :2].numpy()
        pr=np.exp(lo-lo.max(1,keepdims=True)); pr/=pr.sum(1,keepdims=True)
        P+=pr[:,0] if sh else pr[:,1]
    return P/est
