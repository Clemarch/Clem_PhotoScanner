# Prototype : le cœur de Kumo exécuté par étapes et par paquets de lignes ; doit égaler l'appel d'un seul tenant.
import pickle, torch, sdm, numpy as np, time
from sdm.models.tabfm.cell_embedding import CellEmbedding as TabFM
torch.set_grad_enabled(False)
m=sdm.models.KumoTabular(task='classification',size='small',device='cpu').eval(); core=m.models['classification']
RE=core.row_embedding; K=RE.readout_token.size(0); D=RE.channels
class Embed(torch.nn.Module):          # cases d'un paquet de lignes, moyennes du contexte fournies
    def __init__(s): super().__init__(); s.ce=RE.cell_embedding
    def forward(s,x,impute_mean):
        missing=x.isnan(); x=torch.where(missing,impute_mean,x)
        cells=TabFM.forward(s.ce,x,torch.zeros(x.shape[1],dtype=torch.bool),missing=missing)
        ro=RE.readout_token.unsqueeze(0).expand(x.shape[0],K,D)
        return torch.cat([ro,cells],1)                    # [r, K+C, D]
class AddY(torch.nn.Module):
    def forward(s,st,y):                                  # ajoute l'étiquette aux cases des lignes de contexte
        return torch.cat([st[:,:K],st[:,K:]+RE.y_emb(y).unsqueeze(1)],1)
class Layer(torch.nn.Module):
    def __init__(s,i,last): super().__init__(); s.cb=RE.col_blocks[i]; s.rb=RE.row_blocks[i]; s.last=last
    def forward(s,st,ctx_cells):                          # st [r,K+C,D] ; ctx_cells [R_train,C,D]
        cells=st[:,K:].transpose(0,1); ctx=ctx_cells.transpose(0,1)
        out=s.cb(query=cells,key_value=ctx).transpose(0,1)
        x=torch.cat([st[:,:K],out],1)
        return s.rb(query=x[:,:K] if s.last else x,key_value=x)
class Head(torch.nn.Module):
    def forward(s,rows,y):                               # rows [R, K*D] (contexte d'abord) → logits des lignes à juger
        return core.icl_block(x=core.row_project(rows),y=y)
def staged(x,y,chunk=128):
    Rt=y.shape[0]; ctxx=x[:Rt]
    im=torch.nanmean(ctxx,0,keepdim=True); im=torch.where(im.isnan(),torch.zeros_like(im),im)
    E=Embed(); A=AddY(); L=len(RE.col_blocks)
    st=[E(x[i:i+chunk],im) for i in range(0,len(x),chunk)]
    st=torch.cat(st,0); st=torch.cat([A(st[:Rt],y),st[Rt:]],0)
    for i in range(L):
        lay=Layer(i,i==L-1); ctx=st[:Rt,K:].clone()
        st=torch.cat([lay(st[j:j+chunk],ctx) for j in range(0,len(st),chunk)],0)
    rows=RE.norm(st).flatten(-2)
    return Head()(rows,y)
if __name__=='__main__':
    d=pickle.load(open('cap.pkl','rb')); C=d['CAP']
    x=torch.cat([C[0]['x'],C[8]['x']],0); y=C[0]['y']
    ref=core(x,y,torch.zeros(x.shape[1],dtype=torch.bool))
    for ch in (64,256):
        t=time.time(); o=staged(x,y,ch); print('chunk',ch,'diff',(o-ref).abs().max().item(),f'{time.time()-t:.1f}s')
class LastLayer(torch.nn.Module):
    def __init__(s): super().__init__(); s.l=Layer(len(RE.col_blocks)-1,True)
    def forward(s,st,ctx_cells): return RE.norm(s.l(st,ctx_cells)).flatten(-2)
class Induce(torch.nn.Module):          # résumé du contexte d'une couche, pour un paquet de colonnes
    def __init__(s,i): super().__init__(); s.cb=RE.col_blocks[i]
    def forward(s,ctxT):                  # ctxT [c, R_train, D] → H [c, M, D]
        return s.cb.inducing_block(query=s.cb.inducing_points,key_value=ctxT)
class LayerH(torch.nn.Module):          # une couche pour un paquet de lignes, à partir du résumé H
    def __init__(s,i,last): super().__init__(); s.cb=RE.col_blocks[i]; s.rb=RE.row_blocks[i]; s.last=last
    def forward(s,st,H):
        out=s.cb.output_block(query=st[:,K:].transpose(0,1),key_value=H).transpose(0,1)
        x=torch.cat([st[:,:K],out],1); x=s.rb(query=x[:,:K] if s.last else x,key_value=x)
        return RE.norm(x).flatten(-2) if s.last else x
def staged2(x,y,chunk=64,cchunk=32):
    Rt=y.shape[0]; im=torch.nanmean(x[:Rt],0,keepdim=True); im=torch.where(im.isnan(),torch.zeros_like(im),im)
    st=torch.cat([Embed()(x[i:i+chunk],im) for i in range(0,len(x),chunk)],0)
    st=torch.cat([AddY()(st[:Rt],y),st[Rt:]],0); L=len(RE.col_blocks)
    for i in range(L):
        ctxT=st[:Rt,K:].transpose(0,1)
        H=torch.cat([Induce(i)(ctxT[c:c+cchunk]) for c in range(0,ctxT.shape[0],cchunk)],0)
        st=torch.cat([LayerH(i,i==L-1)(st[j:j+chunk],H) for j in range(0,len(st),chunk)],0)
    return Head()(st,y)
